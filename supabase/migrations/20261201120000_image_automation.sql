-- Image automation: queue and journal for the n8n server that gives products
-- a branded poster as their main image (edge function "image-automation").
--
-- Two lanes:
--   poster  a product whose main image is a plain photo (product alone on
--           white, big enough) gets a poster made from it;
--   search  a product without an image, or with a plain photo too small for
--           a poster, gets a photo found on the web (it then joins the
--           poster lane).
-- Nobody approves the changes, so every one is journaled with the previous
-- image (product_image_jobs) and the previous file and rows are never
-- deleted: putting an image back is setting products.image to prev_image.
--
-- 1. product_image_meta: what the function measured on each image (size,
--    white border, sharpness, plain / poster / other). Keyed by the image
--    value as stored in products.image (storage path, or bundled file name).
-- 2. product_image_jobs: one row per decision (done, skipped, failed).
-- 3. image_automation_next(lane, limit, category, min_side),
--    image_automation_counts() and image_automation_unclassified(limit):
--    the queues, for the edge function only (service role).
--    A product leaves a queue once a done/skipped job recorded its current
--    image as prev_image (it comes back only when its image changes), and
--    for 24 hours after a failed job.
--
-- Who: the edge function writes with the service role. Signed-in super
-- admins and admins can read both tables (to follow and undo what the
-- automation did); nobody else, and never anonymous visitors.
-- Needs the secure-login helpers (20261119130000_role_company_rules.sql).
-- Safe to run more than once. (No nested $-quotes: the Supabase SQL editor
-- rejects them.)

DO $$
BEGIN
  IF to_regprocedure('public.stocky_role()') IS NULL OR to_regprocedure('public.stocky_is_user()') IS NULL THEN
    RAISE EXCEPTION 'Exécutez d''abord 20261119130000_role_company_rules.sql.';
  END IF;
END $$;

-- ── Tables ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.product_image_meta (
  image text PRIMARY KEY,
  width integer,
  height integer,
  border_white numeric,
  sharpness numeric,
  kind text CHECK (kind IN ('plain', 'poster', 'other')),
  checked_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.product_image_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  barcode text NOT NULL,
  lane text CHECK (lane IN ('poster', 'search')),
  status text CHECK (status IN ('done', 'skipped', 'failed')),
  prev_image text,
  new_image text,
  source_url text,
  reason text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_product_image_jobs_barcode_lane ON public.product_image_jobs(barcode, lane);
CREATE INDEX IF NOT EXISTS idx_product_image_jobs_created_at ON public.product_image_jobs(created_at);

-- ── Who may touch them ───────────────────────────────────────────────────
ALTER TABLE public.product_image_meta ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_image_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS stocky_signed_in_only ON public.product_image_meta;
DROP POLICY IF EXISTS stocky_admin_select ON public.product_image_meta;
-- Restrictive: whatever permissive policy is added later, a request without
-- a known Stocky user gets nothing.
CREATE POLICY stocky_signed_in_only ON public.product_image_meta AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.stocky_is_user())) WITH CHECK ((SELECT public.stocky_is_user()));
CREATE POLICY stocky_admin_select ON public.product_image_meta FOR SELECT TO authenticated
  USING ((SELECT coalesce(public.stocky_role() IN ('super_admin', 'admin'), false)));

DROP POLICY IF EXISTS stocky_signed_in_only ON public.product_image_jobs;
DROP POLICY IF EXISTS stocky_admin_select ON public.product_image_jobs;
CREATE POLICY stocky_signed_in_only ON public.product_image_jobs AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.stocky_is_user())) WITH CHECK ((SELECT public.stocky_is_user()));
CREATE POLICY stocky_admin_select ON public.product_image_jobs FOR SELECT TO authenticated
  USING ((SELECT coalesce(public.stocky_role() IN ('super_admin', 'admin'), false)));

-- Reading only for signed-in users (the policies above pick the rows);
-- every write goes through the edge function's service role.
REVOKE ALL ON public.product_image_meta, public.product_image_jobs FROM anon, authenticated, PUBLIC;
GRANT SELECT ON public.product_image_meta, public.product_image_jobs TO authenticated;
GRANT ALL ON public.product_image_meta, public.product_image_jobs TO service_role;

-- ── Queues ───────────────────────────────────────────────────────────────
-- The products a lane would work on now. p_category: a
-- kiosk_category value, or NULL / '' / 'all' for every product.
CREATE OR REPLACE FUNCTION public.image_automation_candidates(p_lane text, p_category text, p_min_side integer)
RETURNS TABLE (barcode text, image text, width integer, height integer, kind text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT p.barcode, nullif(btrim(p.image), ''), m.width, m.height, m.kind
  FROM public.products p
  LEFT JOIN public.product_image_meta m ON m.image = nullif(btrim(p.image), '')
  WHERE (coalesce(p_category, '') IN ('', 'all') OR p.kiosk_category = p_category)
    AND CASE p_lane
      WHEN 'poster' THEN m.kind = 'plain' AND least(m.width, m.height) >= coalesce(p_min_side, 800)
      WHEN 'search' THEN nullif(btrim(p.image), '') IS NULL
        OR (m.kind = 'plain' AND least(m.width, m.height) < coalesce(p_min_side, 800))
      ELSE false
    END
    -- Already handled for this very image (done, or skipped on purpose).
    AND NOT EXISTS (
      SELECT 1 FROM public.product_image_jobs j
      WHERE j.barcode = p.barcode AND j.lane = p_lane AND j.status IN ('done', 'skipped')
        AND j.prev_image IS NOT DISTINCT FROM nullif(btrim(p.image), '')
    )
    -- Failed recently: give the source sites a day before trying again.
    AND NOT EXISTS (
      SELECT 1 FROM public.product_image_jobs j
      WHERE j.barcode = p.barcode AND j.lane = p_lane AND j.status = 'failed'
        AND j.created_at > now() - interval '24 hours'
    )
$fn$;

REVOKE ALL ON FUNCTION public.image_automation_candidates(text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.image_automation_candidates(text, text, integer) TO service_role;

-- The next products of a lane, with what the poster and the search need.
CREATE OR REPLACE FUNCTION public.image_automation_next(
  p_lane text,
  p_limit integer DEFAULT 10,
  p_category text DEFAULT 'equipment',
  p_min_side integer DEFAULT 800
)
RETURNS TABLE (
  barcode text, name text, brand text, series text, kiosk_category text,
  sector_names text[], image text, width integer, height integer, kind text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT c.barcode, p.name, p.brand, p.series, p.kiosk_category,
         coalesce((SELECT array_agg(s.name ORDER BY s.sort_order, s.name)
                   FROM public.business_sectors s WHERE s.id = ANY (p.sector_ids)), ARRAY[]::text[]),
         c.image, c.width, c.height, c.kind
  FROM public.image_automation_candidates(p_lane, p_category, p_min_side) c
  JOIN public.products p ON p.barcode = c.barcode
  -- Search lane: products without any image before small photos.
  ORDER BY CASE WHEN c.image IS NULL THEN 0 ELSE 1 END, c.barcode
  LIMIT greatest(1, least(coalesce(p_limit, 10), 50))
$fn$;

REVOKE ALL ON FUNCTION public.image_automation_next(text, integer, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.image_automation_next(text, integer, text, integer) TO service_role;

-- Product images not measured yet (classify action). An image shared by
-- several products is measured once.
CREATE OR REPLACE FUNCTION public.image_automation_unclassified(p_limit integer DEFAULT 15)
RETURNS TABLE (image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT DISTINCT btrim(p.image)
  FROM public.products p
  WHERE nullif(btrim(p.image), '') IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.product_image_meta m WHERE m.image = btrim(p.image))
  ORDER BY 1
  LIMIT greatest(1, least(coalesce(p_limit, 15), 100))
$fn$;

REVOKE ALL ON FUNCTION public.image_automation_unclassified(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.image_automation_unclassified(integer) TO service_role;

-- Queue sizes and the last day's journal, for the status action.
CREATE OR REPLACE FUNCTION public.image_automation_counts(p_category text DEFAULT 'equipment', p_min_side integer DEFAULT 800)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT jsonb_build_object(
    'products', (SELECT count(*) FROM public.products),
    'without_image', (SELECT count(*) FROM public.products WHERE nullif(btrim(image), '') IS NULL),
    'unclassified', (SELECT count(DISTINCT btrim(p.image)) FROM public.products p
                      WHERE nullif(btrim(p.image), '') IS NOT NULL
                        AND NOT EXISTS (SELECT 1 FROM public.product_image_meta m WHERE m.image = btrim(p.image))),
    'kinds', (SELECT coalesce(jsonb_object_agg(k.kind, k.n), '{}'::jsonb) FROM (
               SELECT m.kind, count(*) AS n FROM public.products p
               JOIN public.product_image_meta m ON m.image = btrim(p.image)
               GROUP BY m.kind) k),
    'poster_queue', (SELECT count(*) FROM public.image_automation_candidates('poster', p_category, p_min_side)),
    'search_queue', (SELECT count(*) FROM public.image_automation_candidates('search', p_category, p_min_side)),
    'jobs_24h', (SELECT coalesce(jsonb_object_agg(j.status, j.n), '{}'::jsonb) FROM (
                  SELECT status, count(*) AS n FROM public.product_image_jobs
                  WHERE created_at > now() - interval '24 hours' GROUP BY status) j)
  )
$fn$;

REVOKE ALL ON FUNCTION public.image_automation_counts(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.image_automation_counts(text, integer) TO service_role;

-- PostgREST picks up the new tables and functions without a restart.
NOTIFY pgrst, 'reload schema';
