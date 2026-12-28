-- The kitchen planner inside Stocky.
--
-- planner_plans keeps each plan: drawn by the sales team in Stocky, or sent by
-- a website with a request. `view` is what the client may see through the
-- link (/plan/<public_key>): never a price, a reference or a contact detail.
-- `state` is the planner's own copy, to go on drawing; NULL for a plan that
-- only came from a website.
--
-- kiosk_profiles.planner: settings of the website's planner (requests open,
-- plan sent to the client or kept, WhatsApp number, plans per address).
-- NULL = the website keeps the settings made in WordPress.
--
-- app_users.can_use_planner: who may use the planner in Stocky, chosen by a
-- super admin in User Management. Off by default; super admins always can.
--
-- kiosk_requests.planner_author: the salesperson who drew the plan in Stocky.
-- NULL = sent by a client, from a website or a kiosk.
--
-- Run in the Supabase SQL editor, then deploy the "planner", "kiosk" and
-- "admin-users" edge functions, then put the app online. Safe to run more than once.
-- Undo: undo/20261228150000_planner_UNDO.sql

CREATE TABLE IF NOT EXISTS public.planner_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  request_id uuid UNIQUE REFERENCES public.kiosk_requests(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  -- The website it came from; NULL = drawn in Stocky.
  source text,
  name text NOT NULL DEFAULT '',
  customer jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(customer) = 'object'),
  summary text NOT NULL DEFAULT '',
  view jsonb NOT NULL,
  state text CHECK (length(state) <= 400000),
  -- Products and lines last sent to the request, to tell the plan's changes
  -- from those the team made in the request.
  sent jsonb,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (length(view::text) <= 400000)
);
CREATE INDEX IF NOT EXISTS idx_planner_plans_company ON public.planner_plans(company_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_planner_plans_author ON public.planner_plans(created_by, updated_at DESC);

ALTER TABLE public.planner_plans ENABLE ROW LEVEL SECURITY;
-- Only the edge functions (service role) read or write it.
REVOKE ALL ON TABLE public.planner_plans FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.planner_plans TO service_role;

ALTER TABLE public.kiosk_profiles ADD COLUMN IF NOT EXISTS planner jsonb;
ALTER TABLE public.app_users ADD COLUMN IF NOT EXISTS can_use_planner boolean NOT NULL DEFAULT false;
ALTER TABLE public.kiosk_requests ADD COLUMN IF NOT EXISTS planner_author text;

NOTIFY pgrst, 'reload schema';
