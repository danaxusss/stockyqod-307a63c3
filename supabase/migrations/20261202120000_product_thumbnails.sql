-- Thumbnails of the product photos: the queue of the image-automation
-- "thumbnails" action, which makes the missing ones in small batches.
--
-- Every photo in the product-photos bucket gets a small copy next to it,
-- <path without extension>.thumb.jpg (480 px, JPEG): product cards, lists,
-- quote lines and PDFs show it instead of the photo itself (see
-- supabase/functions/_shared/productThumbs.ts). New photos get theirs when
-- they are stored (app upload, image-automation attach and ingest_photo);
-- this queue is for the photos stored before.
--
--   image_automation_thumbnail_missing()   photos without a thumbnail
--   image_automation_thumbnail_queue(after, limit)
--                                          the next ones in name order
--   image_automation_thumbnail_remaining(after)
--                                          how many are left after `after`
--
-- A photo counts when products.image or product_photos.storage_path names
-- it, it exists in storage, it is a JPEG, PNG or GIF (what the edge decoder
-- reads; bundled catalogue files, site assets and thumbnails themselves are
-- left out) and no object holds its thumbnail path. Same rule as wantsThumb
-- and thumbPathFor in productThumbs.ts.
--
-- Who: the edge function, with the service role. Read-only. Safe to run more
-- than once. (No nested $-quotes: the Supabase SQL editor rejects them.)

CREATE OR REPLACE FUNCTION public.image_automation_thumbnail_missing()
RETURNS TABLE (image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT w.image
  FROM (
    SELECT btrim(p.image) AS image FROM public.products p WHERE p.image LIKE '%/%'
    UNION
    SELECT btrim(ph.storage_path) FROM public.product_photos ph WHERE ph.storage_path LIKE '%/%'
  ) w
  WHERE w.image ~* '\.(jpe?g|png|gif)$'
    AND w.image !~* '\.thumb\.jpg$'
    AND NOT starts_with(w.image, '_assets/')
    AND EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'product-photos' AND o.name = w.image)
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects t
      WHERE t.bucket_id = 'product-photos'
        AND t.name = regexp_replace(w.image, '\.[^./]*$', '') || '.thumb.jpg'
    )
$fn$;

-- Byte order ("C") so that `after` works the same whatever the database collation.
CREATE OR REPLACE FUNCTION public.image_automation_thumbnail_queue(p_after text DEFAULT NULL, p_limit integer DEFAULT 4)
RETURNS TABLE (image text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT m.image
  FROM public.image_automation_thumbnail_missing() m
  WHERE p_after IS NULL OR m.image COLLATE "C" > p_after COLLATE "C"
  ORDER BY m.image COLLATE "C"
  LIMIT greatest(1, least(coalesce(p_limit, 4), 50))
$fn$;

CREATE OR REPLACE FUNCTION public.image_automation_thumbnail_remaining(p_after text DEFAULT NULL)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
  SELECT count(*)::integer
  FROM public.image_automation_thumbnail_missing() m
  WHERE p_after IS NULL OR m.image COLLATE "C" > p_after COLLATE "C"
$fn$;

REVOKE ALL ON FUNCTION public.image_automation_thumbnail_missing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.image_automation_thumbnail_queue(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.image_automation_thumbnail_remaining(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.image_automation_thumbnail_missing() TO service_role;
GRANT EXECUTE ON FUNCTION public.image_automation_thumbnail_queue(text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.image_automation_thumbnail_remaining(text) TO service_role;

-- PostgREST picks up the new functions without a restart.
NOTIFY pgrst, 'reload schema';
