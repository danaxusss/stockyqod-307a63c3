-- Subcategories for Ustensiles and Mobilier, and a sector for each.
--
-- 1. products.subcategory: a finer group inside the kiosk type, e.g.
--    Ustensiles › Coutelerie, Mobilier › Chaises. Used only for utensils and
--    furniture for now; NULL elsewhere and when the name gives no clue.
-- 2. product_subcategory_guess(name, type): picks a subcategory from the
--    product name (the first word wins, then the list order below).
-- 3. Two new business sectors, "Ustensiles" and "Mobilier". Kiosks hide
--    products without a sector, so utensils and furniture were missing there.
-- 4. Trigger: when a product is created or its kiosk type changes, it gets the
--    matching sector and a guessed subcategory (an existing valid one is
--    kept). Editing sectors or the subcategory by hand is never overridden.
-- 5. Backfill of every existing utensil and furniture product.
-- 6. Kiosk: kiosk_product_search gets p_subcategory, and
--    kiosk_filter_subcategories lists the subcategories for the filters in use.
--
-- Run in the Supabase SQL editor, then redeploy the "kiosk" edge function.
-- Safe to run more than once (the backfill only fills what is empty).

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS subcategory text;

CREATE INDEX IF NOT EXISTS idx_products_kiosk_subcategory
  ON public.products (kiosk_category, subcategory)
  WHERE subcategory IS NOT NULL;

-- ── The subcategory list ────────────────────────────────────────────────
-- Same list as src/utils/productSubcategories.ts: change both together.
-- words: lower case without accents (kiosk_fold), whole words.
CREATE OR REPLACE FUNCTION public.product_subcategory_rules()
RETURNS TABLE(kind text, pos integer, subcategory text, words text)
LANGUAGE sql
IMMUTABLE
AS $fn$
  VALUES
    ('utensils', 1, 'Coutelerie', 'couteaux?|hachoirs?|fusils?|ciseaux?|econome|economes|eplucheurs?|mandolines?|aiguiseurs?|affuteuses?|couperets?|tranchelard'),
    ('utensils', 2, 'Couverts', 'fourchettes?|cuilleres?|cuillers?|couverts?|menageres?|menagere/4'),
    ('utensils', 3, 'Assiettes', 'assiettes?'),
    ('utensils', 4, 'Batterie de cuisine', 'poeles?|faitouts?|casseroles?|mini-casseroles?|marmites?|sauteuses?|sautoires?|sautoirs?|braisieres?|woks?|cocottes?|crepieres?|poissonnieres?|couscoussiers?|bain-marie|bain marie|couvercles?|bouilloires?'),
    ('utensils', 5, 'Verrerie', 'verres?|coupes?|carafes?|caraf|pichets?|flutes?|chopes?|gobelets?|bouteilles?|shooters?|decanteurs?|brocs?|huilieres?'),
    ('utensils', 6, 'Vaisselle de service', 'plats?|bols?|saladiers?|coupelles?|raviers?|ramequins?|tasses?|sous-tasses?|mugs?|saucieres?|theieres?|sucriers?|tajines?|cafetieres?|soupieres?|plateaux?|cremiers?|cremieres?|beurriers?|coquetiers?|bateaux?|ardoises?'),
    ('utensils', 7, 'Pâtisserie', 'moules?|cercles?|poches?|douilles?|rouleaux?|tapis|pinceaux?|emporte-pieces?|cadres?|stencils?|chocolate|tamis|gratoirs?|siphons?'),
    ('utensils', 8, 'Ustensiles de préparation', 'spatules?|pinces?|louches?|ecumoires?|fouets?|passoires?|passoir|rapes?|presse|pelles?|planches?|thermometres?|entonnoirs?|chinois|bassines?|grilles?|plaques?|brochettes?|pilons?|mortiers?|essoreuses?|balances?|moulins?|araignees?|araigne|poussoirs?|shakers?|ouvre|tire-bouchons?|brosses?|gants?|tabliers?|berceuses?'),
    ('utensils', 9, 'Stockage et bacs GN', 'bacs?|boites?|pots?|seaux?|polycarbonate|conteneurs?|contenaires?|caisses?|jerricans?|gn|gastro|cubes?|poubelles?'),
    ('utensils', 10, 'Buffet et salle', 'chaffing|cloches?|distributeurs?|paniers?|supports?|presentoirs?|salieres?|poivrieres?|saupoudreuses?|cendriers?|porte|huiliers?|corbeilles?|serviteurs?|nids?|etageres?|crochets?'),
    ('furniture', 1, 'Chaises', 'chaises?'),
    ('furniture', 2, 'Fauteuils', 'fauteuils?|relax'),
    ('furniture', 3, 'Tabourets', 'tabourets?|taborets?'),
    ('furniture', 4, 'Banquettes et salons', 'banquettes?|salons?|canapes?|sofas?|poufs?'),
    ('furniture', 5, 'Dessus de table', 'dessus'),
    ('furniture', 6, 'Pieds de table', 'pieds?|pied/4|pietements?'),
    ('furniture', 7, 'Tables', 'tables?|salle a manger')
$fn$;

CREATE OR REPLACE FUNCTION public.product_subcategory_guess(p_name text, p_category text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
  SELECT r.subcategory
  FROM public.product_subcategory_rules() r
  WHERE r.kind = p_category
    AND public.kiosk_fold(p_name) ~ ('\m(' || r.words || ')\M')
  -- The first word says what the product is ("PORTE COUTEAUX" is a holder,
  -- "CHAISES ALANYA PIED EN BOIS" a chair); otherwise the list order decides.
  ORDER BY (public.kiosk_fold(btrim(p_name)) ~ ('^(' || r.words || ')\M')) DESC, r.pos
  LIMIT 1
$fn$;

-- ── The two sectors ─────────────────────────────────────────────────────
INSERT INTO public.business_sectors (name, name_en, name_ar, sort_order) VALUES
  ('Ustensiles', 'Utensils', 'أدوات', 60),
  ('Mobilier', 'Furniture', 'أثاث', 70)
ON CONFLICT DO NOTHING;

-- Sector id of a kiosk type that has one (utensils → Ustensiles, …).
CREATE OR REPLACE FUNCTION public.product_type_sector(p_category text)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  SELECT s.id FROM public.business_sectors s
  WHERE lower(btrim(s.name)) = CASE p_category WHEN 'utensils' THEN 'ustensiles' WHEN 'furniture' THEN 'mobilier' END
  LIMIT 1
$fn$;

-- ── Trigger: new products and kiosk type changes ────────────────────────
CREATE OR REPLACE FUNCTION public.products_classify_subcategory()
RETURNS trigger
LANGUAGE plpgsql
-- Definer: kiosk_fold (used by the guess) is not granted to signed-in users.
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_old_sector uuid;
  v_new_sector uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.kiosk_category IS NOT DISTINCT FROM OLD.kiosk_category THEN RETURN NEW; END IF;
    -- Moving out of a type takes its sector away.
    v_old_sector := public.product_type_sector(OLD.kiosk_category);
    IF v_old_sector IS NOT NULL THEN
      NEW.sector_ids := array_remove(coalesce(NEW.sector_ids, '{}'), v_old_sector);
    END IF;
  END IF;

  v_new_sector := public.product_type_sector(NEW.kiosk_category);
  IF v_new_sector IS NOT NULL AND NOT (v_new_sector = ANY(coalesce(NEW.sector_ids, '{}'))) THEN
    NEW.sector_ids := coalesce(NEW.sector_ids, '{}') || v_new_sector;
  END IF;

  IF NEW.kiosk_category IN ('utensils', 'furniture') THEN
    -- Keep a subcategory that belongs to the new type; otherwise guess one.
    IF NEW.subcategory IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.product_subcategory_rules() r
      WHERE r.kind = NEW.kiosk_category AND r.subcategory = NEW.subcategory
    ) THEN
      NEW.subcategory := public.product_subcategory_guess(NEW.name, NEW.kiosk_category);
    END IF;
  ELSE
    NEW.subcategory := NULL;
  END IF;
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS products_classify_subcategory ON public.products;
CREATE TRIGGER products_classify_subcategory
  BEFORE INSERT OR UPDATE OF kiosk_category ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.products_classify_subcategory();

-- ── Backfill ────────────────────────────────────────────────────────────
UPDATE public.products p
SET subcategory = public.product_subcategory_guess(p.name, p.kiosk_category)
WHERE p.kiosk_category IN ('utensils', 'furniture')
  AND p.subcategory IS NULL
  AND public.product_subcategory_guess(p.name, p.kiosk_category) IS NOT NULL;

UPDATE public.products p
SET sector_ids = coalesce(p.sector_ids, '{}') || public.product_type_sector(p.kiosk_category)
WHERE p.kiosk_category IN ('utensils', 'furniture')
  AND public.product_type_sector(p.kiosk_category) IS NOT NULL
  AND NOT (public.product_type_sector(p.kiosk_category) = ANY(coalesce(p.sector_ids, '{}')));

-- ── Kiosk: catalogue with the subcategory filter ────────────────────────
-- The signature changes: drop the previous one so calls stay unambiguous.
DROP FUNCTION IF EXISTS public.kiosk_product_search(uuid, text, text, text, boolean, integer, integer, boolean, uuid, text, text);

CREATE OR REPLACE FUNCTION public.kiosk_product_search(
  p_profile_id uuid,
  p_search text DEFAULT '',
  p_category text DEFAULT NULL,
  p_brand text DEFAULT NULL,
  p_only_available boolean DEFAULT false,
  p_offset integer DEFAULT 0,
  p_limit integer DEFAULT 48,
  p_featured_only boolean DEFAULT false,
  p_sector uuid DEFAULT NULL,
  p_series text DEFAULT NULL,
  p_sort text DEFAULT 'relevance',
  p_subcategory text DEFAULT NULL
)
RETURNS TABLE(
  barcode text,
  name text,
  brand text,
  image text,
  kiosk_category text,
  display_price numeric,
  available boolean,
  featured boolean,
  total_count bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
  v_search text := btrim(coalesce(p_search, ''));
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
  v_brand text := nullif(btrim(coalesce(p_brand, '')), '');
  v_limit integer := least(greatest(coalesce(p_limit, 48), 1), 72);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_series text := nullif(btrim(coalesce(p_series, '')), '');
  v_sort text := coalesce(nullif(btrim(p_sort), ''), 'relevance');
  v_subcategory text := nullif(btrim(coalesce(p_subcategory, '')), '');
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  IF v_category IS NOT NULL
    AND v_category NOT IN ('utensils', 'furniture', 'equipment', 'decoration', 'raw_materials') THEN
    RAISE EXCEPTION 'Invalid kiosk category';
  END IF;

  IF v_sort NOT IN ('relevance', 'price_asc', 'price_desc', 'name', 'available', 'newest') THEN
    v_sort := 'relevance';
  END IF;
  -- Sorting by price would reveal the order of prices a kiosk does not show.
  IF v_sort IN ('price_asc', 'price_desc') AND NOT v_profile.show_prices THEN
    v_sort := 'relevance';
  END IF;

  RETURN QUERY
  WITH eligible AS (
    SELECT
      p.barcode,
      p.name,
      p.brand,
      p.image,
      p.kiosk_category,
      p.created_at,
      CASE v_profile.price_mode WHEN 'reseller' THEN p.reseller_price ELSE p.price END AS internal_price,
      stock.total_stock > 0 AS available,
      array_position(v_profile.featured_barcodes, p.barcode) AS featured_order
    FROM public.products p
    LEFT JOIN LATERAL (
      SELECT coalesce(sum(
        CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
      ), 0) AS total_stock
      FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
    ) stock ON true
    WHERE (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
      AND (v_brand IS NULL OR p.brand = v_brand)
      AND (v_category IS NULL OR p.kiosk_category = v_category)
      AND (p_sector IS NULL OR p_sector = ANY(p.sector_ids))
      AND (v_series IS NULL OR btrim(p.series) = v_series)
      AND (v_subcategory IS NULL OR p.subcategory = v_subcategory)
      AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
      AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
      AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
      AND (NOT coalesce(p_only_available, false) OR stock.total_stock > 0)
      AND (NOT coalesce(p_featured_only, false) OR p.barcode = ANY(v_profile.featured_barcodes))
      AND public.kiosk_search_match(v_search, p.barcode, p.name, p.brand, p.series, p.provider)
  )
  SELECT
    e.barcode,
    e.name,
    e.brand,
    e.image,
    e.kiosk_category,
    CASE WHEN v_profile.show_prices THEN e.internal_price ELSE NULL END,
    e.available,
    e.featured_order IS NOT NULL,
    count(*) OVER ()
  FROM eligible e
  ORDER BY
    CASE WHEN v_sort = 'price_asc' THEN e.internal_price END ASC NULLS LAST,
    CASE WHEN v_sort = 'price_desc' THEN e.internal_price END DESC NULLS LAST,
    CASE WHEN v_sort = 'name' THEN lower(e.name) END ASC,
    CASE WHEN v_sort = 'available' THEN e.available END DESC,
    CASE WHEN v_sort = 'newest' THEN e.created_at END DESC NULLS LAST,
    CASE WHEN v_search = '' THEN 0
      WHEN lower(e.barcode) = lower(v_search) THEN 0
      WHEN public.kiosk_fold(e.name) LIKE public.kiosk_fold(v_search) || '%' THEN 1
      ELSE 2 END,
    e.featured_order NULLS LAST,
    e.kiosk_category NULLS LAST,
    e.brand,
    e.name,
    e.barcode
  OFFSET v_offset LIMIT v_limit;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_product_search(uuid, text, text, text, boolean, integer, integer, boolean, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_product_search(uuid, text, text, text, boolean, integer, integer, boolean, uuid, text, text, text)
  TO service_role;

-- ── Kiosk: subcategories for the filters in use ─────────────────────────
-- Same eligibility as kiosk_filter_brands (all filters but brand, series and
-- subcategory), with how many products each subcategory has.
CREATE OR REPLACE FUNCTION public.kiosk_filter_subcategories(
  p_profile_id uuid,
  p_search text DEFAULT '',
  p_category text DEFAULT NULL,
  p_sector uuid DEFAULT NULL,
  p_only_available boolean DEFAULT false,
  p_featured_only boolean DEFAULT false
)
RETURNS TABLE(kiosk_category text, subcategory text, product_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_profile public.kiosk_profiles%ROWTYPE;
  v_search text := btrim(coalesce(p_search, ''));
  v_category text := nullif(btrim(coalesce(p_category, '')), '');
BEGIN
  SELECT * INTO v_profile
  FROM public.kiosk_profiles
  WHERE kiosk_profiles.id = p_profile_id AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kiosk unavailable'; END IF;

  IF v_category IS NOT NULL
    AND v_category NOT IN ('utensils', 'furniture', 'equipment', 'decoration', 'raw_materials') THEN
    RAISE EXCEPTION 'Invalid kiosk category';
  END IF;

  RETURN QUERY
  SELECT p.kiosk_category, p.subcategory, count(*)
  FROM public.products p
  LEFT JOIN LATERAL (
    SELECT coalesce(sum(
      CASE WHEN e.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN e.value::numeric ELSE 0 END
    ), 0) AS total_stock
    FROM jsonb_each_text(coalesce(p.stock_levels, '{}'::jsonb)) e
  ) stock ON true
  WHERE p.subcategory IS NOT NULL
    AND (coalesce(cardinality(v_profile.visible_brands), 0) = 0 OR p.brand = ANY(v_profile.visible_brands))
    AND (v_category IS NULL OR p.kiosk_category = v_category)
    AND (p_sector IS NULL OR p_sector = ANY(p.sector_ids))
    AND (v_profile.show_out_of_stock OR stock.total_stock > 0)
    AND (NOT v_profile.only_with_images OR public.kiosk_has_image(p.image))
    AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))
    AND (NOT coalesce(p_only_available, false) OR stock.total_stock > 0)
    AND (NOT coalesce(p_featured_only, false) OR p.barcode = ANY(v_profile.featured_barcodes))
    AND public.kiosk_search_match(v_search, p.barcode, p.name, p.brand, p.series, p.provider)
  GROUP BY p.kiosk_category, p.subcategory
  ORDER BY p.kiosk_category, p.subcategory;
END;
$fn$;

REVOKE ALL ON FUNCTION public.kiosk_filter_subcategories(uuid, text, text, uuid, boolean, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.kiosk_filter_subcategories(uuid, text, text, uuid, boolean, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.product_subcategory_rules() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.product_subcategory_guess(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.product_type_sector(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.product_subcategory_rules() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.product_subcategory_guess(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.product_type_sector(text) TO authenticated, service_role;
