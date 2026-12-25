-- UNDO of 20261225120000_leads.sql.
--
-- DELETES every lead, its messages and the connected mailboxes. The quotes
-- already created stay. Put the previous app online first and stop the reader
-- (leads-reader/). Safe to run more than once.

DROP FUNCTION IF EXISTS public.convert_lead(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.lead_product_search(text, integer);
DROP FUNCTION IF EXISTS public.file_lead_email(uuid, text, text, jsonb, jsonb);
DROP TABLE IF EXISTS public.lead_mail_log;
DROP TABLE IF EXISTS public.lead_messages;
DROP TABLE IF EXISTS public.leads;
DROP TABLE IF EXISTS public.lead_mailboxes;
DROP TABLE IF EXISTS public.lead_settings;
DROP SEQUENCE IF EXISTS public.lead_number_seq;
DROP FUNCTION IF EXISTS public.lead_phone_key(text);

NOTIFY pgrst, 'reload schema';
