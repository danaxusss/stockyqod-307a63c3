-- UNDO of 20261224120000_kiosk_website.sql.
--
-- Put the previous app and "kiosk" function back first: the "Demandes en
-- ligne" page needs this column. Only the link between a kiosk and its website
-- is lost; requests, quotes and links are untouched. Safe to run more than once.

ALTER TABLE public.kiosk_profiles DROP COLUMN IF EXISTS website;
NOTIFY pgrst, 'reload schema';
