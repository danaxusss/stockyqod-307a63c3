-- Leads: lines edited by hand before the quote is made.
--
-- A lead line can now carry its own name, brand, code, price, purchase price
-- and discount, and can be a product outside the catalogue (a name and a
-- price, no barcode). Only convert_lead changes; no table is touched, and
-- leads saved before this one convert as before.
--
-- Two differences in the quote it makes: the discount is written on each line,
-- as the quote editor does, instead of being hidden in a lower price; and the
-- line total is rounded once, like the lead's own screen.
--
-- Run in the Supabase SQL editor BEFORE deploying the "leads" edge function.
-- Safe to run more than once. Undo: undo/20261225190000_lead_custom_lines_UNDO.sql

CREATE OR REPLACE FUNCTION public.convert_lead(p_lead_id uuid, p_company_id uuid, p_actor_name text)
RETURNS TABLE(quote_id uuid, quote_number text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
#variable_conflict use_column
DECLARE
  v_lead public.leads%ROWTYPE;
  v_quote_id uuid := gen_random_uuid();
  v_number text := 'QT-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_items jsonb;
  v_total numeric;
  v_count integer;
  v_seller text;
BEGIN
  SELECT * INTO v_lead FROM public.leads WHERE id = p_lead_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lead not found'; END IF;
  IF v_lead.quote_id IS NOT NULL THEN RAISE EXCEPTION 'Lead already has a quote'; END IF;
  IF v_lead.box <> 'leads' THEN RAISE EXCEPTION 'Confirm the lead first'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN RAISE EXCEPTION 'Company not found'; END IF;

  WITH typed AS (
    SELECT x.ord, x.item ->> 'barcode' AS barcode, (x.item ->> 'quantity')::integer AS quantity,
      nullif(x.item ->> 'name', '') AS name, x.item ->> 'brand' AS brand, x.item ->> 'code' AS code,
      (x.item ->> 'price')::numeric AS price, (x.item ->> 'buyprice')::numeric AS buyprice,
      coalesce((x.item ->> 'discount')::numeric, v_lead.discount) AS discount
    FROM jsonb_array_elements(v_lead.items) WITH ORDINALITY AS x(item, ord)
  ), lines AS (
    SELECT t.ord, t.quantity, t.discount, p.barcode IS NOT NULL AS in_catalogue,
      coalesce(t.name, p.name) AS shown_name, coalesce(t.brand, p.brand, '') AS shown_brand, coalesce(t.code, p.barcode, '') AS shown_code,
      coalesce(t.price, p.price::numeric) AS unit, coalesce(t.buyprice, p.buyprice::numeric, 0) AS cost,
      round(coalesce(t.price, p.price::numeric) * (1 - t.discount / 100) * t.quantity, 2) AS subtotal,
      p.barcode, p.name, p.brand, p.image, p.techsheet, p.price, p.reseller_price, p.provider, p.stock_levels
    FROM typed t LEFT JOIN public.products p ON p.barcode = t.barcode
    -- Outside the catalogue, a line needs its own name and price.
    WHERE p.barcode IS NOT NULL OR (t.name IS NOT NULL AND t.price > 0)
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', CASE WHEN l.in_catalogue THEN '' ELSE 'custom-' END || gen_random_uuid()::text,
    'product', CASE WHEN l.in_catalogue THEN jsonb_build_object(
      'barcode', l.barcode, 'name', l.name, 'brand', l.brand, 'image', l.image, 'techsheet', l.techsheet,
      'price', l.price, 'buyprice', l.cost, 'reseller_price', l.reseller_price, 'provider', l.provider,
      'stock_levels', l.stock_levels)
    ELSE jsonb_build_object(
      'barcode', l.shown_code, 'name', l.shown_name, 'brand', l.shown_brand, 'techsheet', '',
      'price', l.unit, 'buyprice', l.cost, 'reseller_price', l.unit, 'provider', 'Manuel',
      'stock_levels', '{}'::jsonb) END,
    'priceType', 'normal', 'marginPercentage', 0, 'finalPrice', l.unit, 'unitPrice', l.unit,
    'quantity', l.quantity, 'discount', l.discount, 'subtotal', l.subtotal,
    'quoteName', l.shown_name, 'quoteBrand', l.shown_brand, 'quoteBarcode', l.shown_code, 'addedAt', now()
  ) ORDER BY l.ord), sum(l.subtotal), count(*)
  INTO v_items, v_total, v_count FROM lines l;
  IF coalesce(v_count, 0) = 0 THEN RAISE EXCEPTION 'Lead has no products'; END IF;
  IF v_count <> jsonb_array_length(v_lead.items) THEN RAISE EXCEPTION 'Choose a catalogue product for every line'; END IF;

  SELECT coalesce(nullif(u.custom_seller_name, ''), nullif(u.username, '')) INTO v_seller
  FROM public.app_users u WHERE u.id = v_lead.assigned_user_id;

  INSERT INTO public.quotes (id, quote_number, status, customer_info, items, total_amount, notes,
    created_by, document_type, company_id, issuing_company_id)
  VALUES (v_quote_id, v_number, 'draft',
    jsonb_build_object('fullName', v_lead.name, 'phoneNumber', v_lead.phone, 'email', v_lead.email,
      'address', '', 'city', v_lead.city, 'salesPerson', coalesce(v_seller, p_actor_name, '')),
    v_items, v_total, 'Demande ' || v_lead.lead_number || ' (' || v_lead.site || ')',
    p_actor_name, 'quote', p_company_id, p_company_id);

  -- The quote exists but was not sent yet: the status moves when it is.
  UPDATE public.leads SET quote_id = v_quote_id, quote_number = v_number, company_id = p_company_id, updated_at = now()
  WHERE id = p_lead_id;
  RETURN QUERY SELECT v_quote_id, v_number;
END $fn$;

REVOKE ALL ON FUNCTION public.convert_lead(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.convert_lead(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
