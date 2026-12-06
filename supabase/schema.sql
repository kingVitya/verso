-- ==============================================================================
-- VERSO: Supabase Database Schema & Security Matrix
-- ==============================================================================
-- Architecture:
-- 1. Shared poems are created exclusively via `create_shared_poem(p_title, p_text)`,
--    which generates a cryptographic random ID server-side and sets an expiration.
-- 2. Direct table SELECT, INSERT, UPDATE, and DELETE are DENIED for anon/authenticated.
-- 3. Anyone can fetch a non-expired poem only if they know its exact ID via
--    the SECURITY DEFINER RPC function `get_shared_poem(p_id)`.
-- 4. Authenticated owners can revoke their own links via `delete_shared_poem(p_id)`.
-- ==============================================================================

-- 1. Table Definition with Strong Integrity Constraints
CREATE TABLE IF NOT EXISTS public.shared_poems (
  id text PRIMARY KEY,
  title text DEFAULT '',
  text text NOT NULL,
  owner_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT timezone('utc'::text, now()) NOT NULL,
  expires_at timestamptz DEFAULT (timezone('utc'::text, now()) + interval '90 days'),

  -- Constraints:
  -- - ID: 6 to 16 alphanumeric / underscore / hyphen characters
  -- - Title: max 150 characters
  -- - Text: between 1 and 30,000 characters (~5,000 words, prevents spam / bloating)
  CONSTRAINT valid_id_format CHECK (id ~ '^[a-zA-Z0-9_-]{6,16}$'),
  CONSTRAINT title_length_limit CHECK (length(title) <= 150),
  CONSTRAINT text_length_limit CHECK (length(text) > 0 AND length(text) <= 30000)
);

-- Safe migrations for existing deployments
ALTER TABLE public.shared_poems
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users (id) ON DELETE CASCADE;
ALTER TABLE public.shared_poems
  ADD COLUMN IF NOT EXISTS expires_at timestamptz DEFAULT (timezone('utc'::text, now()) + interval '90 days');

CREATE INDEX IF NOT EXISTS idx_shared_poems_expires_at
  ON public.shared_poems (expires_at);
CREATE INDEX IF NOT EXISTS idx_shared_poems_created_at
  ON public.shared_poems (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shared_poems_owner_created
  ON public.shared_poems (owner_id, created_at DESC) WHERE owner_id IS NOT NULL;

-- 2. Enable Row Level Security (RLS)
ALTER TABLE public.shared_poems ENABLE ROW LEVEL SECURITY;

-- 3. Security Policies:
-- Direct inserts/reads/updates/deletes are denied; mutations go through RPCs below.
DROP POLICY IF EXISTS "Allow anonymous insert on shared_poems" ON public.shared_poems;
REVOKE ALL ON public.shared_poems FROM anon, authenticated;

-- 4. Secure RPC Functions
CREATE OR REPLACE FUNCTION public.create_shared_poem(p_title text DEFAULT '', p_text text DEFAULT '')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_title text := left(trim(COALESCE(p_title, '')), 150);
  v_text text := trim(COALESCE(p_text, ''));
  v_id text;
  v_attempt integer := 0;
BEGIN
  IF length(v_text) = 0 OR length(v_text) > 30000 THEN
    RAISE EXCEPTION 'Invalid poem text length' USING ERRCODE = '22023';
  END IF;

  -- Opportunistically purge a small batch of expired shares
  DELETE FROM public.shared_poems
  WHERE id IN (
    SELECT id FROM public.shared_poems
    WHERE expires_at IS NOT NULL AND expires_at <= now()
    LIMIT 20
  );

  -- Global burst and capacity guard against anonymous table flooding
  IF (SELECT count(*) FROM public.shared_poems WHERE created_at > now() - interval '1 hour') >= 500
     OR (SELECT count(*) FROM public.shared_poems) >= 100000 THEN
    RAISE EXCEPTION 'Share rate limit exceeded' USING ERRCODE = 'P0001';
  END IF;

  -- Per-account quotas for signed-in users
  IF v_uid IS NOT NULL THEN
    IF (SELECT count(*) FROM public.shared_poems WHERE owner_id = v_uid AND created_at > now() - interval '1 hour') >= 30
       OR (SELECT count(*) FROM public.shared_poems WHERE owner_id = v_uid AND (expires_at IS NULL OR expires_at > now())) >= 200 THEN
      RAISE EXCEPTION 'Share limit reached' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_id := substr(translate(encode(extensions.gen_random_bytes(8), 'base64'), '+/=', '_-'), 1, 10);
    BEGIN
      INSERT INTO public.shared_poems (id, title, text, owner_id, expires_at)
      VALUES (
        v_id,
        v_title,
        v_text,
        v_uid,
        timezone('utc'::text, now()) + interval '90 days'
      );
      RETURN v_id;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 5 THEN
        RAISE;
      END IF;
    END;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.create_shared_poem(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_shared_poem(text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_shared_poem(p_id text)
RETURNS TABLE (
  id text,
  title text,
  text text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT 
    sp.id,
    sp.title,
    sp.text
  FROM public.shared_poems sp
  WHERE sp.id = p_id
    AND (sp.expires_at IS NULL OR sp.expires_at > now())
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_shared_poem(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_poem(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.delete_shared_poem(p_id text)
RETURNS boolean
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
  DELETE FROM public.shared_poems
  WHERE id = p_id AND owner_id = uid;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_shared_poem(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_shared_poem(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_my_shared_poems()
RETURNS TABLE (
  id text,
  title text,
  created_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT sp.id, sp.title, sp.created_at, sp.expires_at
  FROM public.shared_poems sp
  WHERE sp.owner_id = uid
    AND (sp.expires_at IS NULL OR sp.expires_at > now())
  ORDER BY sp.created_at DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_shared_poems() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_shared_poems() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cleanup_expired_shared_poems()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  DELETE FROM public.shared_poems
  WHERE expires_at IS NOT NULL AND expires_at <= now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_expired_shared_poems() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    PERFORM cron.schedule('verso_cleanup_expired_shared_poems', '15 3 * * *', 'SELECT public.cleanup_expired_shared_poems();');
  END IF;
EXCEPTION WHEN insufficient_privilege OR undefined_table THEN
  NULL;
END $$;
