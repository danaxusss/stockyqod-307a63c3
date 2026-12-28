-- UNDO of 20261228150000_planner.sql.
--
-- Put the previous app, "kiosk" and "admin-users" functions back first. This deletes every
-- plan saved in Stocky (links sent to clients stop working) and the websites'
-- planner settings, which go back to those made in WordPress. Requests and
-- quotes stay; those made from a plan then show with the other requests. Safe to run more than once.

ALTER TABLE public.kiosk_profiles DROP COLUMN IF EXISTS planner;
ALTER TABLE public.app_users DROP COLUMN IF EXISTS can_use_planner;
ALTER TABLE public.kiosk_requests DROP COLUMN IF EXISTS planner_author;
DROP TABLE IF EXISTS public.planner_plans;

NOTIFY pgrst, 'reload schema';
