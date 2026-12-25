-- "Leads": quote requests caught in the sales mailboxes.
--
-- A small program (leads-reader/) reads the mailboxes and hands each new email
-- to the "leads" edge function. AI sorts it: a client request becomes a lead,
-- a doubtful one waits in "À vérifier", and everything else only leaves one
-- line (sender, subject, reason) that is deleted after 30 days.
--
-- Super admin only. The tables have row level security and NO policy, and the
-- rights of anon/authenticated are revoked: nothing is readable from the
-- browser, whoever is signed in. Only the "leads" function (service_role)
-- reads them, after checking the signed session and the user's current role.
--
-- Mailbox passwords arrive already encrypted (RSA, in the browser) with the
-- reader's public key. The private key never leaves the reader's server, so
-- neither this database nor the edge function can read a password.
--
-- Run in the Supabase SQL editor, then deploy the "leads" edge function, then
-- put the app online. Needs 20261213120000 (kiosk_search_match). Safe to run
-- more than once. Undo: undo/20261225120000_leads_UNDO.sql

CREATE TABLE IF NOT EXISTS public.lead_settings (
  id text PRIMARY KEY DEFAULT 'main' CHECK (id = 'main'),
  -- Hours a client may wait before the lead is shown as late.
  response_hours integer NOT NULL DEFAULT 2 CHECK (response_hours BETWEEN 1 AND 72),
  -- Days without an answer before a sent quote comes back in "Aujourd'hui".
  followup_days integer NOT NULL DEFAULT 2 CHECK (followup_days BETWEEN 1 AND 30),
  reader_public_key text,
  reader_seen_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.lead_settings (id) VALUES ('main') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.lead_mailboxes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  provider text NOT NULL,
  imap_host text NOT NULL,
  imap_port integer NOT NULL DEFAULT 993 CHECK (imap_port BETWEEN 1 AND 65535),
  username text NOT NULL,
  -- RSA-OAEP, base64. Only the reader can open it.
  secret text NOT NULL,
  -- The business or website these emails belong to ("restonet.ma").
  site text NOT NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  enabled boolean NOT NULL DEFAULT true,
  -- Past days to read when the mailbox is first connected.
  scan_days integer NOT NULL DEFAULT 0 CHECK (scan_days BETWEEN 0 AND 365),
  uid_validity bigint,
  last_uid bigint,
  last_checked_at timestamptz,
  last_error text,
  failing_since timestamptz,
  -- Last check: { checked_at, storage: { used, limit }, issues: [{ code, level, text, fix }] }
  health jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(health) = 'object'),
  -- Problems already sent to the super admin's phone.
  alerted text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS public.lead_number_seq START WITH 1001;

CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_number text NOT NULL UNIQUE DEFAULT 'L-' || nextval('public.lead_number_seq'),
  -- "verifier": the AI was not sure, a person decides.
  box text NOT NULL DEFAULT 'leads' CHECK (box IN ('leads', 'verifier')),
  status text NOT NULL DEFAULT 'nouveau' CHECK (status IN ('nouveau', 'discussion', 'devis', 'gagne', 'perdu')),
  lost_reason text,
  hot boolean NOT NULL DEFAULT false,
  confidence integer NOT NULL DEFAULT 0 CHECK (confidence BETWEEN 0 AND 100),
  reason text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  language text NOT NULL DEFAULT 'fr' CHECK (language IN ('fr', 'ar', 'en')),
  site text NOT NULL DEFAULT '',
  other_sites text[] NOT NULL DEFAULT '{}',
  mailbox_id uuid REFERENCES public.lead_mailboxes(id) ON DELETE SET NULL,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  need text NOT NULL DEFAULT '',
  missing text[] NOT NULL DEFAULT '{}',
  -- [{ "barcode": text|null, "label": text, "quantity": int }]
  items jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items) = 'array'),
  discount numeric(5,2) NOT NULL DEFAULT 0 CHECK (discount BETWEEN 0 AND 50),
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now(),
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  assigned_user_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  snoozed_until timestamptz,
  quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  quote_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leads_received ON public.leads (received_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_email ON public.leads (lower(email)) WHERE email <> '';

CREATE TABLE IF NOT EXISTS public.lead_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('email', 'whatsapp', 'note')),
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  subject text NOT NULL DEFAULT '',
  body text NOT NULL,
  author text NOT NULL DEFAULT '',
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_messages_lead ON public.lead_messages (lead_id, sent_at);

-- One line per email read: what was decided, never the content. It also keeps
-- an email from being counted twice.
CREATE TABLE IF NOT EXISTS public.lead_mail_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mailbox_id uuid NOT NULL REFERENCES public.lead_mailboxes(id) ON DELETE CASCADE,
  message_key text NOT NULL,
  verdict text NOT NULL CHECK (verdict IN ('lead', 'verifier', 'reply', 'ignored', 'rescued')),
  category text NOT NULL DEFAULT '',
  reason text NOT NULL DEFAULT '',
  sender text NOT NULL DEFAULT '',
  subject text NOT NULL DEFAULT '',
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mailbox_id, message_key)
);
CREATE INDEX IF NOT EXISTS idx_lead_mail_log_created ON public.lead_mail_log (created_at);

-- ── Closed tables ───────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_settings', 'lead_mailboxes', 'leads', 'lead_messages', 'lead_mail_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.lead_number_seq FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.lead_number_seq TO service_role;

-- Last nine digits: the same phone however it was typed (06…, +212 6…).
CREATE OR REPLACE FUNCTION public.lead_phone_key(p_phone text)
RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT CASE WHEN length(d) >= 9 THEN right(d, 9) ELSE '' END
  FROM (SELECT regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') AS d) x
$fn$;

-- ── One email, filed in one go ──────────────────────────────────────────
-- p_verdict: lead | verifier | ignored. A client who already has an open lead
-- gets a new message on it instead of a second lead. Returns NULL lead for an
-- ignored email; outcome "duplicate" when this email was already filed.
CREATE OR REPLACE FUNCTION public.file_lead_email(
  p_mailbox_id uuid, p_message_key text, p_verdict text, p_email jsonb, p_lead jsonb
)
RETURNS TABLE(outcome text, lead_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
#variable_conflict use_column
DECLARE
  v_box public.lead_mailboxes%ROWTYPE;
  v_log uuid;
  v_lead uuid;
  v_site text;
  v_client text := lower(btrim(coalesce(p_lead ->> 'email', '')));
  v_phone text := public.lead_phone_key(p_lead ->> 'phone');
  v_at timestamptz := coalesce((p_email ->> 'received_at')::timestamptz, now());
  v_answered timestamptz := (p_email ->> 'answered_at')::timestamptz;
BEGIN
  IF p_verdict NOT IN ('lead', 'verifier', 'ignored') THEN RAISE EXCEPTION 'Unknown verdict'; END IF;
  SELECT * INTO v_box FROM public.lead_mailboxes WHERE id = p_mailbox_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown mailbox'; END IF;
  v_site := v_box.site;

  -- Two emails of one client filed at the same moment must meet here.
  PERFORM pg_advisory_xact_lock(hashtext('stocky_leads'));

  INSERT INTO public.lead_mail_log (mailbox_id, message_key, verdict, category, reason, sender, subject, received_at)
  VALUES (p_mailbox_id, p_message_key, p_verdict, coalesce(p_lead ->> 'category', ''), coalesce(p_lead ->> 'reason', ''),
    coalesce(p_email ->> 'sender', ''), coalesce(p_email ->> 'subject', ''), v_at)
  ON CONFLICT (mailbox_id, message_key) DO NOTHING
  RETURNING id INTO v_log;
  IF v_log IS NULL THEN RETURN QUERY SELECT 'duplicate'::text, NULL::uuid; RETURN; END IF;
  IF p_verdict = 'ignored' THEN RETURN QUERY SELECT 'ignored'::text, NULL::uuid; RETURN; END IF;

  -- The same email sent to several of our mailboxes, or a client already open.
  SELECT l.id INTO v_lead FROM public.lead_mail_log g JOIN public.leads l ON l.id = g.lead_id
  WHERE g.message_key = p_message_key AND g.id <> v_log LIMIT 1;
  IF v_lead IS NOT NULL THEN
    UPDATE public.leads l SET other_sites = CASE
      WHEN v_site = l.site OR v_site = ANY(l.other_sites) THEN l.other_sites ELSE l.other_sites || v_site END, updated_at = now()
    WHERE l.id = v_lead;
    UPDATE public.lead_mail_log SET verdict = 'reply', lead_id = v_lead WHERE id = v_log;
    RETURN QUERY SELECT 'merged'::text, v_lead; RETURN;
  END IF;

  SELECT l.id INTO v_lead FROM public.leads l
  WHERE l.status IN ('nouveau', 'discussion', 'devis')
    AND abs(extract(epoch FROM v_at - greatest(l.received_at, l.last_inbound_at, l.last_outbound_at))) < 60 * 86400
    AND ((v_client <> '' AND lower(l.email) = v_client) OR (v_phone <> '' AND public.lead_phone_key(l.phone) = v_phone))
  ORDER BY l.received_at DESC LIMIT 1;
  IF v_lead IS NOT NULL THEN
    INSERT INTO public.lead_messages (lead_id, channel, direction, subject, body, author, sent_at)
    VALUES (v_lead, 'email', 'in', coalesce(p_email ->> 'subject', ''), coalesce(p_email ->> 'body', ''), coalesce(p_email ->> 'sender', ''), v_at);
    UPDATE public.leads l SET
      last_inbound_at = greatest(l.last_inbound_at, v_at),
      last_outbound_at = greatest(l.last_outbound_at, v_answered),
      status = CASE WHEN l.status = 'nouveau' AND v_answered IS NOT NULL THEN 'discussion' ELSE l.status END,
      box = CASE WHEN p_verdict = 'lead' THEN 'leads' ELSE l.box END,
      snoozed_until = NULL,
      other_sites = CASE WHEN v_site = l.site OR v_site = ANY(l.other_sites) THEN l.other_sites ELSE l.other_sites || v_site END,
      updated_at = now()
    WHERE l.id = v_lead;
    UPDATE public.lead_mail_log SET verdict = 'reply', lead_id = v_lead WHERE id = v_log;
    RETURN QUERY SELECT 'reply'::text, v_lead; RETURN;
  END IF;

  INSERT INTO public.leads (box, status, hot, confidence, reason, name, phone, email, city, language, site, mailbox_id, company_id,
    need, missing, items, subject, body, received_at, last_inbound_at, last_outbound_at)
  VALUES (
    CASE WHEN p_verdict = 'lead' THEN 'leads' ELSE 'verifier' END,
    CASE WHEN v_answered IS NULL THEN 'nouveau' ELSE 'discussion' END,
    coalesce((p_lead ->> 'hot')::boolean, false), coalesce((p_lead ->> 'confidence')::integer, 0), coalesce(p_lead ->> 'reason', ''),
    coalesce(p_lead ->> 'name', ''), coalesce(p_lead ->> 'phone', ''), v_client, coalesce(p_lead ->> 'city', ''),
    coalesce(p_lead ->> 'language', 'fr'), v_site, v_box.id, v_box.company_id, coalesce(p_lead ->> 'need', ''),
    ARRAY(SELECT jsonb_array_elements_text(coalesce(p_lead -> 'missing', '[]'::jsonb))),
    coalesce(p_lead -> 'items', '[]'::jsonb), coalesce(p_email ->> 'subject', ''), coalesce(p_email ->> 'body', ''),
    v_at, v_at, v_answered)
  RETURNING id INTO v_lead;
  UPDATE public.lead_mail_log SET lead_id = v_lead WHERE id = v_log;
  RETURN QUERY SELECT p_verdict, v_lead;
END $fn$;

-- ── Catalogue search with what the super admin may see ──────────────────
CREATE OR REPLACE FUNCTION public.lead_product_search(p_search text, p_limit integer DEFAULT 20)
RETURNS TABLE(barcode text, name text, brand text, image text, price numeric, buyprice numeric, stock numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $fn$
  SELECT p.barcode, p.name, p.brand, p.image, p.price::numeric, p.buyprice::numeric, (
    SELECT coalesce(sum(CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END), 0)
    FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e)
  FROM public.products p
  WHERE btrim(coalesce(p_search, '')) <> ''
    AND public.kiosk_search_match(p_search, p.barcode, p.name, p.brand, p.series, p.provider)
  ORDER BY (lower(p.barcode) = lower(btrim(p_search))) DESC, p.name, p.barcode
  LIMIT least(greatest(p_limit, 1), 50)
$fn$;

-- ── Lead → draft quote ──────────────────────────────────────────────────
-- Prices come from the catalogue at this moment, never from the email or the
-- AI. Same line shape as convert_kiosk_request. The agent is named as the
-- seller, so the quote shows among their own.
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

REVOKE ALL ON FUNCTION public.lead_phone_key(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.file_lead_email(uuid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_product_search(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.convert_lead(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lead_phone_key(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.file_lead_email(uuid, text, text, jsonb, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.lead_product_search(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.convert_lead(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
