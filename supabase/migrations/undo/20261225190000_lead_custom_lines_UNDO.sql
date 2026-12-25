-- Undo of 20261225190000_lead_custom_lines.sql: convert_lead as it was first
-- written. Put the previous "leads" function and app online first. Lines outside
-- the catalogue then have to be matched again before a quote is made.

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

  WITH lines AS (
    SELECT p.*, x.ord, (x.item ->> 'quantity')::integer AS quantity,
      round(p.price::numeric * (1 - v_lead.discount / 100), 2) AS unit
    FROM jsonb_array_elements(v_lead.items) WITH ORDINALITY AS x(item, ord)
    JOIN public.products p ON p.barcode = x.item ->> 'barcode'
  )
  SELECT jsonb_agg(jsonb_build_object(
    'id', gen_random_uuid()::text,
    'product', jsonb_build_object(
      'barcode', l.barcode, 'name', l.name, 'brand', l.brand, 'image', l.image, 'techsheet', l.techsheet,
      'price', l.price, 'buyprice', l.buyprice, 'reseller_price', l.reseller_price, 'provider', l.provider,
      'stock_levels', l.stock_levels),
    'priceType', 'normal', 'marginPercentage', 0, 'finalPrice', l.unit, 'unitPrice', l.unit,
    'quantity', l.quantity, 'subtotal', l.unit * l.quantity,
    'quoteName', l.name, 'quoteBrand', l.brand, 'quoteBarcode', l.barcode, 'addedAt', now()
  ) ORDER BY l.ord), sum(l.unit * l.quantity), count(*)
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

NOTIFY pgrst, 'reload schema';
