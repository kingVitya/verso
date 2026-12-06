-- ==============================================================================
-- VERSO: Admin — catalog editing, catalog tabs (collections), app statistics
-- ==============================================================================
-- Run once in Supabase → SQL Editor, AFTER catalog_schema.sql and accounts_schema.sql.
-- Safe to re-run.
--
-- Security model:
-- * Admins are listed in `app_admins`. That table has RLS with NO policies, so it
--   can't be read or changed through the API at all — only here, in the SQL Editor.
-- * Every write to the catalog is checked by the database (`is_admin()` in RLS),
--   so a modified app or a stolen anon key can't change the catalog.
-- * Usage statistics are anonymous: a random device ID, seconds and practice
--   counts per day. No names, emails, IPs or poem texts.
--
-- After running this file, make yourself an admin (sign in to the app once first):
--   INSERT INTO public.app_admins (user_id)
--   SELECT id FROM auth.users WHERE email = 'YOUR_EMAIL_HERE'
--   ON CONFLICT DO NOTHING;
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. Admins
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_admins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_admins FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.app_admins WHERE user_id = auth.uid());
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- ------------------------------------------------------------------------------
-- 2. Catalog: admins may add, edit and delete poems
-- ------------------------------------------------------------------------------
ALTER TABLE public.catalog_poems ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.catalog_poems DROP CONSTRAINT IF EXISTS catalog_poems_lengths;
ALTER TABLE public.catalog_poems ADD CONSTRAINT catalog_poems_lengths CHECK (
  length(title) BETWEEN 1 AND 300
  AND length(author) BETWEEN 1 AND 200
  AND length(text) BETWEEN 1 AND 30000
) NOT VALID; -- old rows are not re-checked

GRANT INSERT, UPDATE, DELETE ON public.catalog_poems TO authenticated;

DROP POLICY IF EXISTS "Admins insert catalog_poems" ON public.catalog_poems;
CREATE POLICY "Admins insert catalog_poems" ON public.catalog_poems
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admins update catalog_poems" ON public.catalog_poems;
CREATE POLICY "Admins update catalog_poems" ON public.catalog_poems
  FOR UPDATE TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Admins delete catalog_poems" ON public.catalog_poems;
CREATE POLICY "Admins delete catalog_poems" ON public.catalog_poems
  FOR DELETE TO authenticated USING ((SELECT public.is_admin()));

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS catalog_poems_touch ON public.catalog_poems;
CREATE TRIGGER catalog_poems_touch
  BEFORE UPDATE ON public.catalog_poems
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ------------------------------------------------------------------------------
-- 3. Catalog tabs (collections): "5 класс", "К ЕГЭ", "О зиме"…
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.catalog_collections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.catalog_collection_poems (
  collection_id bigint NOT NULL REFERENCES public.catalog_collections (id) ON DELETE CASCADE,
  poem_id bigint NOT NULL REFERENCES public.catalog_poems (id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, poem_id)
);
CREATE INDEX IF NOT EXISTS idx_collection_poems_poem ON public.catalog_collection_poems (poem_id);

ALTER TABLE public.catalog_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.catalog_collection_poems ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.catalog_collections, public.catalog_collection_poems TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.catalog_collections, public.catalog_collection_poems TO authenticated;

DROP POLICY IF EXISTS "Public read collections" ON public.catalog_collections;
CREATE POLICY "Public read collections" ON public.catalog_collections
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Admins write collections" ON public.catalog_collections;
CREATE POLICY "Admins write collections" ON public.catalog_collections
  FOR ALL TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

DROP POLICY IF EXISTS "Public read collection poems" ON public.catalog_collection_poems;
CREATE POLICY "Public read collection poems" ON public.catalog_collection_poems
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Admins write collection poems" ON public.catalog_collection_poems;
CREATE POLICY "Admins write collection poems" ON public.catalog_collection_poems
  FOR ALL TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()));

-- ------------------------------------------------------------------------------
-- 4. Anonymous usage statistics
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_usage_daily (
  device_id uuid NOT NULL,
  day date NOT NULL,
  seconds integer NOT NULL DEFAULT 0,
  practice_sessions integer NOT NULL DEFAULT 0,
  signed_in boolean NOT NULL DEFAULT false,
  PRIMARY KEY (device_id, day)
);
CREATE INDEX IF NOT EXISTS idx_app_usage_day ON public.app_usage_daily (day);

-- Nobody reads or writes the table directly: only through the functions below
ALTER TABLE public.app_usage_daily ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_usage_daily FROM anon, authenticated;

-- Called by the app about once a minute while it's actively used
CREATE OR REPLACE FUNCTION public.track_usage(p_device uuid, p_seconds integer, p_sessions integer DEFAULT 0)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  -- Clamp each report so a broken or hostile client can't inflate the numbers much
  secs integer := LEAST(GREATEST(COALESCE(p_seconds, 0), 0), 300);
  sess integer := LEAST(GREATEST(COALESCE(p_sessions, 0), 0), 20);
  today date := (now() AT TIME ZONE 'Europe/Moscow')::date;
BEGIN
  IF p_device IS NULL
     OR p_device = '00000000-0000-0000-0000-000000000000'::uuid
     OR (secs = 0 AND sess = 0) THEN
    RETURN;
  END IF;

  -- Guard against anonymous UUID flooding for brand-new device rows on a given day
  IF NOT EXISTS (SELECT 1 FROM public.app_usage_daily WHERE device_id = p_device AND day = today)
     AND (SELECT count(*) FROM public.app_usage_daily WHERE day = today) >= 50000 THEN
    RETURN;
  END IF;

  INSERT INTO public.app_usage_daily AS u (device_id, day, seconds, practice_sessions, signed_in)
  VALUES (p_device, today, secs, sess, auth.uid() IS NOT NULL)
  ON CONFLICT (device_id, day) DO UPDATE
    SET seconds = LEAST(u.seconds + EXCLUDED.seconds, 86400),
        practice_sessions = LEAST(u.practice_sessions + EXCLUDED.practice_sessions, 1000),
        signed_in = u.signed_in OR EXCLUDED.signed_in;
END;
$$;

REVOKE ALL ON FUNCTION public.track_usage(uuid, integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.track_usage(uuid, integer, integer) TO anon, authenticated;

-- Dashboard numbers: admins only
CREATE OR REPLACE FUNCTION public.admin_stats()
RETURNS json
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Europe/Moscow')::date;
  result json;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;

  SELECT json_build_object(
    'accounts', json_build_object(
      'total',      (SELECT count(*) FROM auth.users),
      'new_7d',     (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '7 days'),
      'new_30d',    (SELECT count(*) FROM auth.users WHERE created_at > now() - interval '30 days'),
      'active_7d',  (SELECT count(*) FROM auth.users WHERE last_sign_in_at > now() - interval '7 days'),
      'google',     (SELECT count(DISTINCT user_id) FROM auth.identities WHERE provider = 'google'),
      'email',      (SELECT count(DISTINCT user_id) FROM auth.identities WHERE provider = 'email')
    ),
    'poems', json_build_object(
      'catalog',     (SELECT count(*) FROM catalog_poems),
      'collections', (SELECT count(*) FROM catalog_collections),
      'cloud',       (SELECT count(*) FROM user_poems WHERE NOT deleted),
      'cloud_avg',   (SELECT round(avg(c), 1) FROM (SELECT count(*) AS c FROM user_poems WHERE NOT deleted GROUP BY user_id) t),
      'shared',      (SELECT count(*) FROM shared_poems),
      'shared_7d',   (SELECT count(*) FROM shared_poems WHERE created_at > now() - interval '7 days')
    ),
    'usage', json_build_object(
      'devices_today', (SELECT count(*) FROM app_usage_daily WHERE day = today),
      'devices_7d',    (SELECT count(DISTINCT device_id) FROM app_usage_daily WHERE day > today - 7),
      'devices_30d',   (SELECT count(DISTINCT device_id) FROM app_usage_daily WHERE day > today - 30),
      'devices_all',   (SELECT count(DISTINCT device_id) FROM app_usage_daily),
      'minutes_today', (SELECT coalesce(sum(seconds), 0) / 60 FROM app_usage_daily WHERE day = today),
      'minutes_7d',    (SELECT coalesce(sum(seconds), 0) / 60 FROM app_usage_daily WHERE day > today - 7),
      'minutes_30d',   (SELECT coalesce(sum(seconds), 0) / 60 FROM app_usage_daily WHERE day > today - 30),
      'minutes_all',   (SELECT coalesce(sum(seconds), 0) / 60 FROM app_usage_daily),
      'practice_7d',   (SELECT coalesce(sum(practice_sessions), 0) FROM app_usage_daily WHERE day > today - 7),
      'practice_all',  (SELECT coalesce(sum(practice_sessions), 0) FROM app_usage_daily)
    ),
    'daily', COALESCE((
      SELECT json_agg(json_build_object(
        'day', d.day::date,
        'devices', coalesce(u.devices, 0),
        'minutes', coalesce(u.minutes, 0),
        'practice', coalesce(u.practice, 0)
      ) ORDER BY d.day)
      FROM generate_series(today - 29, today, interval '1 day') AS d(day)
      LEFT JOIN (
        SELECT day, count(*) AS devices, sum(seconds) / 60 AS minutes, sum(practice_sessions) AS practice
        FROM app_usage_daily WHERE day > today - 30 GROUP BY day
      ) u ON u.day = d.day::date
    ), '[]'::json),
    'top_catalog', COALESCE((
      SELECT json_agg(t) FROM (
        SELECT cp.author, cp.title, count(*) AS added
        FROM user_poems up
        JOIN catalog_poems cp ON up.title = cp.author || ' — ' || cp.title
        WHERE NOT up.deleted
        GROUP BY cp.author, cp.title
        ORDER BY added DESC
        LIMIT 10
      ) t
    ), '[]'::json)
  ) INTO result;

  RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_stats() TO authenticated;

CREATE OR REPLACE FUNCTION public.cleanup_old_usage(p_keep_days integer DEFAULT 365)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  keep_days integer := LEAST(GREATEST(COALESCE(p_keep_days, 365), 30), 3650);
  cutoff date := ((now() AT TIME ZONE 'Europe/Moscow')::date - keep_days);
  n integer;
BEGIN
  DELETE FROM public.app_usage_daily
  WHERE day < cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_usage(integer) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('verso_cleanup_old_usage', '45 3 * * 0', 'SELECT public.cleanup_old_usage();');
  END IF;
EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
  NULL;
END $$;
