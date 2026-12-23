-- Kitchen configurator (websites) ↔ Stocky.
--
-- The group's websites let a client compose a kitchen and send it to a kiosk
-- profile as a quote request. This migration adds what the kiosk tables could
-- not hold:
--
--   • configurator_catalogues: the selection of products offered by the
--     configurator, editable in Stocky and on the website. One list shared by
--     all the sites, with a version number so that two people editing at the
--     same time never overwrite each other.
--   • configurator_sync_keys: the secret (stored hashed) a website needs to
--     change that list. The kiosk link alone only reads it.
--   • kiosk_requests.plan_details: link to the client's plan, floors, and
--     where each product stands (floor, kitchen or dining room).
--   • kiosk_request_custom_items: products the client added that are not in
--     the catalogue, with their dimensions. They arrive without a price, and
--     the quote can't be created until each one has a price.
--
-- convert_kiosk_request is its latest definition (20260827150000) plus the
-- custom lines. create_kiosk_request and update_kiosk_request are unchanged:
-- the edge function saves the extras right after them.
--
-- Run in the Supabase SQL editor, then redeploy the "kiosk" edge function.
-- The app and the function keep working without it: the configurator tab says
-- that the update is missing. Safe to run more than once.

CREATE TABLE IF NOT EXISTS public.configurator_catalogues (
  id text PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  needs jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(needs) = 'array'),
  version integer NOT NULL DEFAULT 1,
  updated_by text,
  updated_source text NOT NULL DEFAULT 'stocky',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.configurator_sync_keys (
  kiosk_profile_id uuid PRIMARY KEY REFERENCES public.kiosk_profiles(id) ON DELETE CASCADE,
  key_hash text NOT NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.kiosk_requests ADD COLUMN IF NOT EXISTS plan_details jsonb;

CREATE TABLE IF NOT EXISTS public.kiosk_request_custom_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES public.kiosk_requests(id) ON DELETE CASCADE,
  name text NOT NULL,
  width_cm integer CHECK (width_cm BETWEEN 1 AND 2000),
  depth_cm integer CHECK (depth_cm BETWEEN 1 AND 2000),
  height_cm integer CHECK (height_cm BETWEEN 1 AND 2000),
  floor_name text NOT NULL DEFAULT '',
  zone text NOT NULL DEFAULT '' CHECK (zone IN ('', 'k', 's')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  -- NULL = still to be priced.
  unit_price numeric CHECK (unit_price >= 0 AND unit_price <= 1000000000),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kiosk_request_custom_items_request
  ON public.kiosk_request_custom_items(request_id, sort_order);

ALTER TABLE public.configurator_catalogues ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.configurator_sync_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kiosk_request_custom_items ENABLE ROW LEVEL SECURITY;
-- Only the edge function (service role) reads or writes them.
REVOKE ALL ON TABLE public.configurator_catalogues, public.configurator_sync_keys, public.kiosk_request_custom_items
  FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.configurator_catalogues, public.configurator_sync_keys, public.kiosk_request_custom_items
  TO service_role;

-- Saves the list only if nobody changed it since p_base_version (0 = no list
-- yet). Returns the new version, or NULL when the list changed meanwhile.
CREATE OR REPLACE FUNCTION public.save_configurator_catalogue(
  p_needs jsonb,
  p_base_version integer,
  p_updated_by text,
  p_source text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version integer;
BEGIN
  IF p_base_version = 0 THEN
    INSERT INTO public.configurator_catalogues(id, needs, version, updated_by, updated_source)
    VALUES ('main', p_needs, 1, p_updated_by, p_source)
    ON CONFLICT (id) DO NOTHING
    RETURNING version INTO v_version;
  ELSE
    UPDATE public.configurator_catalogues
    SET needs = p_needs, version = version + 1, updated_by = p_updated_by,
        updated_source = p_source, updated_at = now()
    WHERE id = 'main' AND version = p_base_version
    RETURNING version INTO v_version;
  END IF;
  RETURN v_version;
END;
$$;

-- Replaces a request's custom lines and brings its total up to date. A quote
-- already created is never touched.
CREATE OR REPLACE FUNCTION public.save_kiosk_request_custom_items(p_request_id uuid, p_items jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM 1 FROM public.kiosk_requests WHERE id = p_request_id AND quote_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Editable kiosk request not found'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'Invalid custom products';
  END IF;

  DELETE FROM public.kiosk_request_custom_items WHERE request_id = p_request_id;
  INSERT INTO public.kiosk_request_custom_items (
    request_id, name, width_cm, depth_cm, height_cm, floor_name, zone, quantity, unit_price, sort_order
  )
  SELECT p_request_id, btrim(x.item ->> 'name'),
    (x.item ->> 'width_cm')::integer, (x.item ->> 'depth_cm')::integer, (x.item ->> 'height_cm')::integer,
    coalesce(x.item ->> 'floor_name', ''), coalesce(x.item ->> 'zone', ''),
    (x.item ->> 'quantity')::integer, (x.item ->> 'unit_price')::numeric, x.ord::integer
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, ord);

  UPDATE public.kiosk_requests SET total_amount =
    (SELECT coalesce(sum(i.subtotal), 0) FROM public.kiosk_request_items i WHERE i.request_id = p_request_id)
    + (SELECT coalesce(sum(c.unit_price * c.quantity), 0) FROM public.kiosk_request_custom_items c WHERE c.request_id = p_request_id)
  WHERE id = p_request_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.convert_kiosk_request(
  p_request_id uuid,
  p_actor_user_id uuid,
  p_actor_name text
)
RETURNS TABLE(quote_id text, quote_number text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_request public.kiosk_requests%ROWTYPE;
  v_quote_id uuid := gen_random_uuid();
  v_quote_number text := 'QT-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_items jsonb;
  v_custom jsonb;
  v_salesperson text;
BEGIN
  SELECT * INTO v_request FROM public.kiosk_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk request not found'; END IF;
  IF v_request.quote_id IS NOT NULL OR v_request.status = 'converted' THEN RAISE EXCEPTION 'Request already converted'; END IF;
  IF v_request.status = 'rejected' THEN RAISE EXCEPTION 'Rejected request cannot be converted'; END IF;
  IF v_request.contact_details_pending THEN
    RAISE EXCEPTION 'Complete customer details before creating the quote';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.kiosk_request_custom_items c WHERE c.request_id = p_request_id AND c.unit_price IS NULL
  ) THEN
    RAISE EXCEPTION 'Price every product outside the catalogue before creating the quote';
  END IF;

  SELECT coalesce(nullif(u.custom_seller_name, ''), nullif(u.username, ''), p_actor_name)
  INTO v_salesperson
  FROM public.app_users u WHERE u.id = v_request.assigned_user_id;
  v_salesperson := coalesce(v_salesperson, p_actor_name, '');

  SELECT jsonb_agg(jsonb_build_object(
    'id', i.id::text,
    'product', jsonb_build_object(
      'barcode', p.barcode, 'name', p.name, 'brand', p.brand, 'image', p.image,
      'techsheet', p.techsheet, 'price', p.price, 'buyprice', p.buyprice,
      'reseller_price', p.reseller_price, 'provider', p.provider,
      'stock_levels', p.stock_levels
    ),
    'priceType', CASE WHEN i.price_mode = 'reseller' THEN 'reseller' ELSE 'normal' END,
    'marginPercentage', 0,
    'finalPrice', i.unit_price,
    'unitPrice', i.unit_price,
    'quantity', i.quantity,
    'subtotal', i.subtotal,
    'quoteName', i.product_name,
    'quoteBrand', i.product_brand,
    'quoteBarcode', i.product_barcode,
    'addedAt', now()
  ) ORDER BY i.sort_order)
  INTO v_items
  FROM public.kiosk_request_items i
  JOIN public.products p ON p.barcode = i.product_barcode
  WHERE i.request_id = p_request_id;

  -- Same shape as "Produit hors catalogue" on the quote page. The purchase
  -- price is unknown, so it stays at 0.
  SELECT jsonb_agg(jsonb_build_object(
    'id', 'custom-' || c.id::text,
    'product', jsonb_build_object(
      'barcode', '', 'name', c.label, 'brand', '', 'image', NULL, 'techsheet', '',
      'price', c.unit_price, 'buyprice', 0, 'reseller_price', c.unit_price,
      'provider', 'Manuel', 'stock_levels', '{}'::jsonb
    ),
    'priceType', 'normal',
    'marginPercentage', 0,
    'finalPrice', c.unit_price,
    'unitPrice', c.unit_price,
    'quantity', c.quantity,
    'subtotal', c.unit_price * c.quantity,
    'quoteName', c.label,
    'quoteBrand', '',
    'quoteBarcode', '',
    'addedAt', now()
  ) ORDER BY c.sort_order)
  INTO v_custom
  FROM (
    SELECT ci.*, ci.name || CASE
      WHEN ci.width_cm IS NULL OR ci.depth_cm IS NULL OR ci.height_cm IS NULL THEN ''
      ELSE format(' (%s × %s × %s cm)', ci.width_cm, ci.depth_cm, ci.height_cm) END AS label
    FROM public.kiosk_request_custom_items ci WHERE ci.request_id = p_request_id
  ) c;
  v_items := nullif(coalesce(v_items, '[]'::jsonb) || coalesce(v_custom, '[]'::jsonb), '[]'::jsonb);
  IF v_items IS NULL THEN RAISE EXCEPTION 'Request has no products'; END IF;

  INSERT INTO public.quotes (
    id, quote_number, status, customer_info, items, total_amount, notes,
    created_by, document_type, company_id, issuing_company_id, source_kiosk_request_id
  ) VALUES (
    v_quote_id, v_quote_number, 'draft',
    jsonb_build_object(
      'fullName', v_request.customer_name,
      'phoneNumber', v_request.customer_phone,
      'email', v_request.customer_email,
      'address', '', 'city', '', 'salesPerson', v_salesperson
    ),
    v_items, v_request.total_amount,
    concat_ws(E'\n', 'Demande kiosque ' || v_request.request_number, v_request.customer_note, v_request.internal_notes),
    p_actor_name, 'quote', v_request.assigned_company_id, v_request.assigned_company_id, p_request_id
  );

  UPDATE public.kiosk_requests
  SET quote_id = v_quote_id::text, status = 'converted'
  WHERE id = p_request_id;

  INSERT INTO public.kiosk_request_events(request_id, event_type, actor_user_id, actor_name, details)
  VALUES (p_request_id, 'converted', p_actor_user_id, p_actor_name,
    jsonb_build_object('quote_id', v_quote_id, 'quote_number', v_quote_number));

  RETURN QUERY SELECT v_quote_id::text, v_quote_number;
END;
$$;

REVOKE ALL ON FUNCTION public.save_configurator_catalogue(jsonb, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_kiosk_request_custom_items(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.convert_kiosk_request(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_configurator_catalogue(jsonb, integer, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_kiosk_request_custom_items(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.convert_kiosk_request(uuid, uuid, text) TO service_role;
