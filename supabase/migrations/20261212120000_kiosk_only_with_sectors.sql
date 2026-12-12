-- Kiosk: "only products with a business sector" (kiosk_profiles.only_with_sectors).
--
-- When a kiosk has the setting on, a product with no sector (products.sector_ids
-- NULL or empty) is hidden everywhere on that kiosk until it gets one:
-- catalogue list and total, search, featured list ("Sélection"), brand and
-- series filters, and a request naming it is refused like any other product
-- the kiosk does not offer.
--
-- ON by default, including for existing kiosks (the column default backfills
-- them): without it the "all products" list shows the whole database, most of
-- it unclassified.
--
-- "Has a sector" (kiosk_has_sector): sector_ids holds at least one element.
--
-- The functions read the setting from the kiosk profile they already load, so
-- the public functions keep their signatures: an older edge function keeps
-- working against this database. Each function below is its latest definition
-- (20261130120000) plus the sector rule, with its SECURITY DEFINER,
-- search_path and grants kept. Only kiosk_missing_image_count changes
-- signature (new optional third argument), so its old version is dropped.
--
-- kiosk_product_sectors needs no change: it only lists sectors that at least
-- one product carries, so products without a sector never contribute to it.
--
-- Run in the Supabase SQL editor, then redeploy the "kiosk" edge function
-- (it saves the setting and passes it to the missing-photo count). Safe to run
-- more than once.

ALTER TABLE public.kiosk_profiles
  ADD COLUMN IF NOT EXISTS only_with_sectors boolean NOT NULL DEFAULT true;

-- The one definition of "has a sector", used by every kiosk function below.
CREATE OR REPLACE FUNCTION public.kiosk_has_sector(p_sector_ids uuid[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT coalesce(cardinality(p_sector_ids), 0) > 0
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_has_sector(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_has_sector(uuid[]) TO service_role;

-- Products without a photo in a kiosk's catalogue, for the settings page.
-- The extra argument applies the sector rule as it is being edited, so the
-- count matches what the kiosk will offer. The signature changes, hence the
-- DROP of the previous two-argument version.
DROP FUNCTION IF EXISTS public.kiosk_missing_image_count(text[], boolean);

CREATE OR REPLACE FUNCTION public.kiosk_missing_image_count(
  p_visible_brands text[] DEFAULT '{}',
  p_show_out_of_stock boolean DEFAULT true,
  p_only_with_sectors boolean DEFAULT false
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT count(*)
  FROM public.products p
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(
      CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
    ), 0) AS total_stock
    FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
  ) stock ON true
  WHERE (coalesce(cardinality(p_visible_brands), 0) = 0 OR p.brand = ANY(p_visible_brands))
    AND (coalesce(p_show_out_of_stock, true) OR stock.total_stock > 0)
    AND (NOT coalesce(p_only_with_sectors, false) OR public.kiosk_has_sector(p.sector_ids))
    AND NOT public.kiosk_has_image(p.image)
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_missing_image_count(text[], boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_missing_image_count(text[], boolean, boolean) TO service_role;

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
      AND (
        v_search = '' OR
        p.barcode ILIKE '%' || v_search || '%' OR
        p.name ILIKE '%' || v_search || '%' OR
        p.brand ILIKE '%' || v_search || '%'
      )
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

-- ── Series offered under each brand ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.kiosk_product_brand_series(p_profile_id uuid)
RETURNS TABLE(brand text, series text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE kiosk_profiles.id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  RETURN QUERY
  SELECT DISTINCT p.brand, btrim(p.series)
  FROM public.products p
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(
      CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
    ), 0) AS total_stock
    FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
  ) stock ON true
  WHERE btrim(coalesce(p.series, '')) <> ''
    AND btrim(coalesce(p.brand, '')) <> ''
    AND (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
    AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
    AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
    AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
  ORDER BY 1, 2;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_product_brand_series(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_product_brand_series(uuid) TO service_role;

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
    AND (
      v_search = '' OR
      p.barcode ILIKE '%' || v_search || '%' OR
      p.name ILIKE '%' || v_search || '%' OR
      p.brand ILIKE '%' || v_search || '%'
    )
  ORDER BY 1, 2;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_filter_brands(uuid, text, text, uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_filter_brands(uuid, text, text, uuid, boolean, boolean) TO service_role;

-- ── Brands of the kiosk (first screen) ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.kiosk_product_brands(p_profile_id uuid)
RETURNS TABLE(brand text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  RETURN QUERY
  SELECT DISTINCT p.brand
  FROM public.products p
  WHERE btrim(p.brand) <> ''
    AND (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
    -- A brand whose every product lacks a photo or a sector disappears.
    AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
    AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
  ORDER BY p.brand;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_product_brands(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_product_brands(uuid)
  TO service_role;

-- ── Request submission ──────────────────────────────────────────────────
-- A product the kiosk hides (here: no sector while the setting is on) is
-- refused with "One or more products are unavailable", like the other rules.
CREATE OR REPLACE FUNCTION public.create_kiosk_request(
  p_profile_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text DEFAULT NULL,
  p_customer_note text DEFAULT NULL,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_contact_details_pending boolean DEFAULT false
)
RETURNS TABLE(request_id uuid, request_number text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
  v_request_id uuid := gen_random_uuid();
  v_number text := 'KSK-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  v_requested integer;
  v_inserted integer;
BEGIN
  SELECT * INTO v_profile FROM public.kiosk_profiles WHERE id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  IF NOT coalesce(p_contact_details_pending, false) THEN
    IF length(btrim(coalesce(p_customer_name, ''))) < 2 THEN
      RAISE EXCEPTION 'Customer name is required';
    END IF;
    IF btrim(coalesce(p_customer_phone, '')) !~ '^\+?[0-9 ()\.-]{7,24}$'
      OR length(regexp_replace(coalesce(p_customer_phone, ''), '[^0-9]', '', 'g')) NOT BETWEEN 7 AND 15 THEN
      RAISE EXCEPTION 'Invalid customer phone';
    END IF;
    IF v_profile.require_email AND btrim(coalesce(p_customer_email, '')) = '' THEN
      RAISE EXCEPTION 'Customer email is required';
    END IF;
    IF btrim(coalesce(p_customer_email, '')) <> ''
      AND btrim(p_customer_email) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$' THEN
      RAISE EXCEPTION 'Invalid customer email';
    END IF;
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'A request must contain 1 to 100 products';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_items) x(barcode text, quantity integer)
    WHERE btrim(coalesce(x.barcode, '')) = '' OR x.quantity NOT BETWEEN 1 AND 999
  ) THEN RAISE EXCEPTION 'Invalid product quantity'; END IF;

  INSERT INTO public.kiosk_requests (
    id, request_number, kiosk_profile_id, company_id, assigned_company_id,
    assigned_user_id, customer_name, customer_phone, customer_email,
    customer_note, contact_details_pending, status
  ) VALUES (
    v_request_id, v_number, v_profile.id, v_profile.company_id, v_profile.company_id,
    v_profile.default_assignee_id, btrim(coalesce(p_customer_name, '')),
    btrim(coalesce(p_customer_phone, '')), nullif(btrim(coalesce(p_customer_email, '')), ''),
    nullif(btrim(coalesce(p_customer_note, '')), ''), coalesce(p_contact_details_pending, false),
    CASE WHEN v_profile.default_assignee_id IS NULL THEN 'new' ELSE 'assigned' END
  );

  WITH requested AS (
    SELECT
      btrim(x.item ->> 'barcode') AS barcode,
      sum((x.item ->> 'quantity')::integer)::integer AS quantity,
      min(x.ord)::integer AS sort_order
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, ord)
    GROUP BY btrim(x.item ->> 'barcode')
  ), eligible AS (
    SELECT
      r.barcode, least(r.quantity, 999) AS quantity, r.sort_order,
      p.name, p.brand, p.image,
      CASE v_profile.price_mode WHEN 'reseller' THEN p.reseller_price ELSE p.price END AS unit_price
    FROM requested r
    JOIN public.products p ON p.barcode = r.barcode
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(
        CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
      ), 0) AS total_stock
      FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
    ) stock ON true
    WHERE (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
      AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
      AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
      AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
  )
  INSERT INTO public.kiosk_request_items (
    request_id, product_barcode, product_name, product_brand, product_image,
    quantity, unit_price, customer_unit_price, price_mode, subtotal, sort_order
  )
  SELECT
    v_request_id, e.barcode, e.name, e.brand, e.image, e.quantity, e.unit_price,
    CASE WHEN v_profile.show_prices THEN e.unit_price ELSE NULL END,
    v_profile.price_mode, e.unit_price * e.quantity, e.sort_order
  FROM eligible e;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT count(DISTINCT btrim(x.barcode)) INTO v_requested
  FROM jsonb_to_recordset(p_items) x(barcode text, quantity integer);
  IF v_inserted <> v_requested THEN RAISE EXCEPTION 'One or more products are unavailable'; END IF;

  UPDATE public.kiosk_requests kr
  SET total_amount = totals.total,
      original_submission = jsonb_build_object(
        'customer', jsonb_build_object(
          'name', kr.customer_name, 'phone', kr.customer_phone,
          'email', kr.customer_email, 'note', kr.customer_note
        ),
        'contact_details_pending', kr.contact_details_pending,
        'items', totals.items,
        'prices_shown', v_profile.show_prices,
        'price_mode', v_profile.price_mode,
        'submitted_at', kr.submitted_at
      )
  FROM (
    SELECT coalesce(sum(i.subtotal), 0) AS total,
      coalesce(jsonb_agg(jsonb_build_object(
        'barcode', i.product_barcode, 'name', i.product_name, 'brand', i.product_brand,
        'image', i.product_image, 'quantity', i.quantity,
        'unit_price', i.customer_unit_price, 'subtotal',
        CASE WHEN i.customer_unit_price IS NULL THEN NULL ELSE i.customer_unit_price * i.quantity END
      ) ORDER BY i.sort_order), '[]'::jsonb) AS items
    FROM public.kiosk_request_items i WHERE i.request_id = v_request_id
  ) totals
  WHERE kr.id = v_request_id;

  INSERT INTO public.kiosk_request_events(request_id, event_type, details)
  VALUES (v_request_id, 'submitted', jsonb_build_object(
    'profile_id', v_profile.id,
    'contact_details_pending', coalesce(p_contact_details_pending, false)
  ));

  RETURN QUERY SELECT v_request_id, v_number;
END;
$fn$;

REVOKE ALL ON FUNCTION public.create_kiosk_request(uuid, text, text, text, text, jsonb, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_kiosk_request(uuid, text, text, text, text, jsonb, boolean)
  TO service_role;
