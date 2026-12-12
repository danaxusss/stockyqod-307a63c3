-- Kiosk: smarter product search (catalogue list and brand filter).
--
-- Before: the whole typed text had to appear as-is in the reference, the name
-- or the brand, so "câble rouge 2.5" found nothing when the name reads
-- "Câble 2.5 mm² rouge", and "cable" missed "Câble".
-- Now: the text is split into words; every word must appear (in any order) in
-- the reference, name, brand, series or supplier. Case and French accents
-- are ignored. While searching, the exact reference comes first, then names
-- starting with the text.
--
-- Signatures are unchanged: the kiosk edge function works before and after
-- this migration. Each function below is its 20261212120000 definition with
-- only the search clause (and the search ordering) changed, grants kept.
--
-- Run in the Supabase SQL editor. Safe to run more than once. To undo, run
-- 20261212120000_kiosk_only_with_sectors.sql again (the two helpers can stay).

-- Lower case without French accents, for accent-blind matching.
CREATE OR REPLACE FUNCTION public.kiosk_fold(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT translate(lower(coalesce(p_text, '')),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœæ',
    'aaaaaaceeeeiiiinooooouuuuyyoa')
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_fold(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_fold(text) TO service_role;

-- True when every word of the search appears in one of the product fields.
CREATE OR REPLACE FUNCTION public.kiosk_search_match(
  p_search text, p_barcode text, p_name text, p_brand text, p_series text, p_provider text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT btrim(coalesce(p_search, '')) = '' OR NOT EXISTS (
    SELECT 1
    FROM regexp_split_to_table(public.kiosk_fold(btrim(p_search)), '\s+') AS w(word)
    WHERE w.word <> ''
      AND strpos(public.kiosk_fold(concat_ws(' ', p_barcode, p_name, p_brand, p_series, p_provider)), w.word) = 0
  )
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_search_match(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_search_match(text, text, text, text, text, text) TO service_role;

-- ── Catalogue list, total, search and featured list ─────────────────────
CREATE OR REPLACE FUNCTION public.kiosk_product_search(
  p_profile_id uuid,
  p_search text DEFAULT '',
  p_category text DEFAULT NULL,
  p_brand text DEFAULT NULL,
  p_only_available boolean DEFAULT false,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 48,
  p_featured_only boolean DEFAULT false,
  p_sector uuid DEFAULT NULL,
  p_series text DEFAULT NULL,
  p_sort text DEFAULT 'relevance'
)
RETURNS TABLE(
  barcode text,
  name text,
  brand text,
  image text,
  kiosk_category text,
  display_price numeric,
  available boolean,
  featured boolean,
  total_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
  v_search text := btrim(coalesce(p_search, ''));
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
  v_brand text := nullif(btrim(coalesce(p_brand, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 48), 1), 72);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_series text := nullif(btrim(coalesce(p_series, '')), '');
  v_sort text := coalesce(nullif(btrim(p_sort), ''), 'relevance');
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  IF v_category IS NOT NULL
    AND v_category NOT IN ('utensils', 'furniture', 'equipment', 'decoration', 'raw_materials') THEN
    RAISE EXCEPTION 'Invalid kiosk category';
  END IF;

  IF v_sort NOT IN ('relevance', 'price_asc', 'price_desc', 'name', 'available', 'newest') THEN
    v_sort := 'relevance';
  END IF;
  -- Sorting by price would reveal the order of prices a kiosk does not show.
  IF v_sort IN ('price_asc', 'price_desc') AND NOT v_profile.show_prices THEN
    v_sort := 'relevance';
  END IF;

  RETURN QUERY
  WITH eligible AS (
    SELECT
      p.barcode,
      p.name,
      p.brand,
      p.image,
      p.kiosk_category,
      p.created_at,
      CASE v_profile.price_mode WHEN 'reseller' THEN p.reseller_price ELSE p.price END AS internal_price,
      stock.total_stock > 0 AS available,
      array_position(v_profile.featured_barcodes, p.barcode) AS featured_order
    FROM public.products p
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(
        CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
      ), 0) AS total_stock
      FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
    ) stock ON true
    WHERE (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
      AND (v_brand IS NULL OR p.brand = v_brand)
      AND (v_category IS NULL OR p.kiosk_category = v_category)
      AND (p_sector IS NULL OR p_sector = ANY(p.sector_ids))
      AND (v_series IS NULL OR btrim(p.series) = v_series)
      AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
      AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
      AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
      AND (NOT coalesce(p_only_available, false) OR stock.total_stock > 0)
      AND (NOT coalesce(p_featured_only, false) OR p.barcode = ANY(v_profile.featured_barcodes))
      AND public.kiosk_search_match(v_search, p.barcode, p.name, p.brand, p.series, p.provider)
  )
  SELECT
    e.barcode,
    e.name,
    e.brand,
    e.image,
    e.kiosk_category,
    CASE WHEN v_profile.show_prices THEN e.internal_price ELSE NULL END,
    e.available,
    e.featured_order IS NOT NULL,
    count(*) OVER ()
  FROM eligible e
  ORDER BY
    -- The chosen sort first; the usual order then breaks ties.
    CASE WHEN v_sort = 'price_asc' THEN e.internal_price END ASC NULLS LAST,
    CASE WHEN v_sort = 'price_desc' THEN e.internal_price END DESC NULLS LAST,
    CASE WHEN v_sort = 'name' THEN lower(e.name) END ASC,
    CASE WHEN v_sort = 'available' THEN e.available END DESC,
    CASE WHEN v_sort = 'newest' THEN e.created_at END DESC NULLS LAST,
    -- While searching: the exact reference, then names starting with the text.
    CASE WHEN v_search = '' THEN 0
      WHEN lower(e.barcode) = lower(v_search) THEN 0
      WHEN public.kiosk_fold(e.name) LIKE public.kiosk_fold(v_search) || '%' THEN 1
      ELSE 2 END,
    e.featured_order NULLS LAST,
    e.kiosk_category NULLS LAST,
    e.brand,
    e.name,
    e.barcode
  OFFSET v_offset LIMIT v_limit;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_product_search(uuid, text, text, text, boolean, integer, integer, boolean, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_product_search(uuid, text, text, text, boolean, integer, integer, boolean, uuid, text, text)
  TO service_role;


-- ── Brands and series for the filters in use ────────────────────────────
CREATE OR REPLACE FUNCTION public.kiosk_filter_brands(
  p_profile_id uuid,
  p_search text DEFAULT '',
  p_category text DEFAULT NULL,
  p_sector uuid DEFAULT NULL,
  p_only_available boolean DEFAULT false,
  p_featured_only boolean DEFAULT false
)
RETURNS TABLE(brand text, series text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
  v_search text := btrim(coalesce(p_search, ''));
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE kiosk_profiles.id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  IF v_category IS NOT NULL
    AND v_category NOT IN ('utensils', 'furniture', 'equipment', 'decoration', 'raw_materials') THEN
    RAISE EXCEPTION 'Invalid kiosk category';
  END IF;

  RETURN QUERY
  SELECT DISTINCT p.brand, nullif(btrim(coalesce(p.series, '')), '')
  FROM public.products p
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(
      CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
    ), 0) AS total_stock
    FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
  ) stock ON true
  WHERE btrim(coalesce(p.brand, '')) <> ''
    AND (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
    AND (v_category IS NULL OR p.kiosk_category = v_category)
    AND (p_sector IS NULL OR p_sector = ANY(p.sector_ids))
    AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
    AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
    AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
    AND (NOT coalesce(p_only_available, false) OR stock.total_stock > 0)
    AND (NOT coalesce(p_featured_only, false) OR p.barcode = ANY(v_profile.featured_barcodes))
    AND public.kiosk_search_match(v_search, p.barcode, p.name, p.brand, p.series, p.provider)
  ORDER BY 1, 2;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_filter_brands(uuid, text, text, uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_filter_brands(uuid, text, text, uuid, boolean, boolean) TO service_role;

