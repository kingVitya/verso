-- ==============================================================================
-- VERSO: User accounts — cloud copy of the personal library
-- ==============================================================================
-- Run once in Supabase → SQL Editor. Safe to re-run.
--
-- Security model:
-- 1. Only signed-in users (role `authenticated`) can touch this table; `anon` has no access.
-- 2. RLS: every row belongs to exactly one user (user_id = auth.uid()); nobody can
--    read, change or delete another user's poems, even knowing their IDs.
-- 3. Size limits (title/text length, poems per user) stop the table from being
--    used as free storage.
-- 4. Last-writer-wins is enforced on the server too: an older edit from a stale
--    device can never overwrite a newer one.
-- 5. Deleting the auth user deletes all their poems (ON DELETE CASCADE).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.user_poems (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  id text NOT NULL,
  title text NOT NULL DEFAULT '',
  text text NOT NULL DEFAULT '',
  created_at bigint NOT NULL DEFAULT 0,          -- ms since epoch, set by the client
  last_practiced_at bigint,                      -- ms since epoch
  practice_count integer NOT NULL DEFAULT 0,
  modified_at bigint NOT NULL,                   -- ms since epoch, client edit time (LWW)
  deleted boolean NOT NULL DEFAULT false,        -- tombstone, so deletions sync too
  server_updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), -- sync cursor, set by trigger

  PRIMARY KEY (user_id, id),
  CONSTRAINT user_poems_id_format CHECK (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  CONSTRAINT user_poems_title_len CHECK (length(title) <= 150),
  CONSTRAINT user_poems_text_len CHECK (length(text) <= 30000 AND (deleted OR length(text) > 0)),
  CONSTRAINT user_poems_tombstone_empty CHECK (NOT deleted OR (text = '' AND title = '')),
  CONSTRAINT user_poems_practice_count CHECK (practice_count BETWEEN 0 AND 1000000)
);

CREATE INDEX IF NOT EXISTS idx_user_poems_sync
  ON public.user_poems (user_id, server_updated_at);

ALTER TABLE public.user_poems DROP CONSTRAINT IF EXISTS user_poems_id_not_reserved;
ALTER TABLE public.user_poems ADD CONSTRAINT user_poems_id_not_reserved
  CHECK (id NOT IN ('__proto__', 'constructor', 'prototype', 'toString', 'valueOf', 'hasOwnProperty')) NOT VALID;

-- ------------------------------------------------------------------------------
-- Row Level Security
-- ------------------------------------------------------------------------------
ALTER TABLE public.user_poems ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_poems FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_poems TO authenticated;

DROP POLICY IF EXISTS "user_poems: read own" ON public.user_poems;
CREATE POLICY "user_poems: read own" ON public.user_poems
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_poems: insert own" ON public.user_poems;
CREATE POLICY "user_poems: insert own" ON public.user_poems
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_poems: update own" ON public.user_poems;
CREATE POLICY "user_poems: update own" ON public.user_poems
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id)
  WITH CHECK ((SELECT auth.uid()) = user_id);

DROP POLICY IF EXISTS "user_poems: delete own" ON public.user_poems;
CREATE POLICY "user_poems: delete own" ON public.user_poems
  FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

-- ------------------------------------------------------------------------------
-- Triggers: sync cursor, last-writer-wins, per-user limit
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.user_poems_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- A stale device must not overwrite a newer edit: keep the row as it is
    IF NEW.modified_at < OLD.modified_at THEN
      RETURN OLD;
    END IF;
    NEW.user_id := OLD.user_id;
  END IF;
  NEW.server_updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_poems_before_write ON public.user_poems;
CREATE TRIGGER user_poems_before_write
  BEFORE INSERT OR UPDATE ON public.user_poems
  FOR EACH ROW EXECUTE FUNCTION public.user_poems_before_write();

-- At most 1000 active (non-deleted) poems and 2000 total rows (including tombstones) per user,
-- guarded against concurrent inserts
CREATE OR REPLACE FUNCTION public.user_poems_enforce_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row_exists boolean;
BEGIN
  IF TG_OP = 'UPDATE' AND (OLD.deleted = NEW.deleted OR NEW.deleted) THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id::text));

  SELECT EXISTS (
    SELECT 1 FROM public.user_poems WHERE user_id = NEW.user_id AND id = NEW.id
  ) INTO v_row_exists;

  -- Cap total stored rows (including deleted tombstones) to prevent tombstone flooding
  IF TG_OP = 'INSERT' AND NOT v_row_exists THEN
    IF (SELECT count(*) FROM public.user_poems WHERE user_id = NEW.user_id) >= 2000 THEN
      RAISE EXCEPTION 'Library storage limit reached (2000 rows)' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NEW.deleted THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.user_poems WHERE user_id = NEW.user_id AND id = NEW.id AND NOT deleted) THEN
    RETURN NEW; -- upsert of an existing active row
  END IF;
  IF (SELECT count(*) FROM public.user_poems WHERE user_id = NEW.user_id AND NOT deleted) >= 1000 THEN
    RAISE EXCEPTION 'Library limit reached (1000 poems)' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.user_poems_enforce_limit() FROM PUBLIC;

DROP TRIGGER IF EXISTS user_poems_enforce_limit ON public.user_poems;
CREATE TRIGGER user_poems_enforce_limit
  BEFORE INSERT OR UPDATE ON public.user_poems
  FOR EACH ROW EXECUTE FUNCTION public.user_poems_enforce_limit();

CREATE OR REPLACE FUNCTION public.cleanup_old_tombstones(p_older_than interval DEFAULT interval '90 days')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM public.user_poems
  WHERE deleted AND server_updated_at < now() - p_older_than;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_old_tombstones(interval) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('verso_cleanup_old_tombstones', '30 3 * * *', 'SELECT public.cleanup_old_tombstones();');
  END IF;
EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
  NULL;
END $$;

-- ------------------------------------------------------------------------------
-- "Delete my account": removes the auth user; their poems go with it (CASCADE)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_my_account()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  DELETE FROM auth.users WHERE id = uid;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_my_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_my_account() TO authenticated;
