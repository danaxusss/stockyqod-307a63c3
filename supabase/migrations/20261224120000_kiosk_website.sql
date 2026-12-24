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

-- PostgREST learns about the new column at once.
NOTIFY pgrst, 'reload schema';
