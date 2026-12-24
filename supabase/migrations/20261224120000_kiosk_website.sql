-- "Demandes en ligne": requests sent by the group's websites, shown apart from
-- the showroom kiosks.
--
-- kiosk_profiles.website is the site a link is used by ("cuisimat-groupe.ma").
-- NULL = a showroom tablet, as before. The page of a request follows its link:
-- with a website, "Demandes en ligne"; without, "Demandes kiosque". Requests,
-- quotes and links themselves don't change, so the websites keep sending with
-- the link they already have.
--
-- The first run fills the column for the links the websites already use: from
-- the plans they sent, else from a name such as "Configurateur
-- cuisimat-groupe.ma (test)". Later runs leave the staff's own choices alone.
--
-- Request numbers become short: K-1001 for a kiosk, W-1002 for a website, one
-- count for both, instead of KSK-20261224-EA2D59201A. Requests already made keep
-- the number their customer was given. A refused request can leave a gap.
--
-- Run in the Supabase SQL editor, then redeploy the "kiosk" edge function,
-- then put the app online. Safe to run more than once.
-- Undo: undo/20261224120000_kiosk_website_UNDO.sql

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'kiosk_profiles' AND column_name = 'website'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE public.kiosk_profiles ADD COLUMN website text
    CONSTRAINT kiosk_profiles_website_check
    CHECK (website ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' AND length(website) <= 100);

  UPDATE public.kiosk_profiles p
  SET website = s.website
  FROM (
    SELECT DISTINCT ON (r.kiosk_profile_id) r.kiosk_profile_id,
      regexp_replace(lower(btrim(r.plan_details ->> 'source')), '^www\.', '') AS website
    FROM public.kiosk_requests r
    WHERE r.plan_details IS NOT NULL
    ORDER BY r.kiosk_profile_id, r.created_at DESC
  ) s
  WHERE p.id = s.kiosk_profile_id
    AND s.website ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$' AND length(s.website) <= 100;

  UPDATE public.kiosk_profiles
  SET website = substring(lower(name) FROM '^configurateur (?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)')
  WHERE website IS NULL
    AND name ~* '^configurateur (www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+';
END
$$;

-- ── Short request numbers ───────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS public.kiosk_request_number_seq START WITH 1001;
REVOKE ALL ON SEQUENCE public.kiosk_request_number_seq FROM PUBLIC, anon, authenticated;

-- Its latest definition (20261212120000) with the new number.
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
  v_number text;
  v_requested integer;
  v_inserted integer;
BEGIN
  SELECT * INTO v_profile FROM public.kiosk_profiles WHERE id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;
  -- W = sent by a website, K = taken on a kiosk.
  v_number := CASE WHEN v_profile.website IS NULL THEN 'K-' ELSE 'W-' END
    || nextval('public.kiosk_request_number_seq');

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

-- PostgREST learns about the new column at once.
NOTIFY pgrst, 'reload schema';
