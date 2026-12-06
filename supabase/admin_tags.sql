-- ==============================================================================
-- VERSO: Admin — manage catalog themes (tags) across all poems
-- ==============================================================================
-- Run in Supabase → SQL Editor after admin_schema.sql. Safe to re-run.
-- Themes aren't a separate table: they live in catalog_poems.tags, so renaming
-- or deleting a theme rewrites the tags of every poem that has it.
-- ==============================================================================

-- Removes a theme from every catalog poem. Returns how many poems changed.
CREATE OR REPLACE FUNCTION public.admin_delete_tag(p_tag text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  tag text := trim(p_tag);
  n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  IF tag = '' THEN
    RETURN 0;
  END IF;

  UPDATE catalog_poems
  SET tags = ARRAY(SELECT t FROM unnest(tags) WITH ORDINALITY AS u(t, ord) WHERE trim(t) <> tag ORDER BY ord)
  WHERE EXISTS (SELECT 1 FROM unnest(tags) AS t WHERE trim(t) = tag);

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

-- Renames (or merges) a theme in every catalog poem. Returns how many poems changed.
CREATE OR REPLACE FUNCTION public.admin_rename_tag(p_old text, p_new text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  old_tag text := trim(p_old);
  new_tag text := lower(trim(p_new));
  n integer;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  IF old_tag = '' OR new_tag = '' OR length(new_tag) > 40 THEN
    RAISE EXCEPTION 'Invalid tag' USING ERRCODE = '22023';
  END IF;

  -- Replace, then drop duplicates (when merging into an existing theme), keeping order
  UPDATE catalog_poems
  SET tags = ARRAY(
    SELECT x FROM (
      SELECT CASE WHEN trim(t) = old_tag THEN new_tag ELSE t END AS x, ord
      FROM unnest(tags) WITH ORDINALITY AS u(t, ord)
    ) s
    GROUP BY x
    ORDER BY min(ord)
  )
  WHERE EXISTS (SELECT 1 FROM unnest(tags) AS t WHERE trim(t) = old_tag);

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_tag(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_rename_tag(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_tag(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_rename_tag(text, text) TO authenticated;
