import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, corsHeaders, guard, json, rateLimit } from "../_shared/security.ts";
import { verifySessionLive } from "../_shared/session.ts";
import {
  parseCustomItems, parseNeeds, parsePlan, websiteHost,
  type ConfiguratorNeed, type CustomItem, type PlanDetails,
} from "../_shared/configurator.ts";

type StaffUser = {
  id: string;
  username: string;
  custom_seller_name?: string | null;
  is_admin: boolean;
  is_superadmin: boolean;
  new_role?: string | null;
  company_id?: string | null;
  can_create_quote?: boolean;
};

type KioskProfile = {
  id: string;
  company_id: string;
  public_token: string;
  enabled: boolean;
  visible_brands: string[];
  featured_barcodes: string[];
  [key: string]: unknown;
};

const COMPANY_REVIEW_ROLES = new Set(["admin", "manager", "facturation", "senior_sales"]);
const PROFILE_ROLES = new Set(["admin", "manager"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const LANGUAGES = ["fr", "en", "ar"];

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return /^\+?[0-9\s().-]{7,24}$/.test(value) && digits >= 7 && digits <= 15;
}

function stringArray(value: unknown, maxItems = 500): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.map(v => text(v, 200)).filter(Boolean))).slice(0, maxItems);
}

/** Customer-selectable languages, always including the kiosk's default language first. */
function customerLanguages(value: unknown, defaultLanguage: string): string[] {
  const chosen = Array.isArray(value) ? value.filter((v): v is string => LANGUAGES.includes(v as string)) : LANGUAGES;
  return Array.from(new Set([defaultLanguage, ...chosen]));
}

/** Products per row on the tablet: 2–6, or 0 for the automatic layout. */
function gridColumns(value: unknown): number {
  const columns = Math.floor(Number(value) || 0);
  return columns >= 2 && columns <= 6 ? columns : 0;
}

function boundedInt(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** An https link (Google review page, uploaded slide media); anything else is dropped. */
function httpsUrl(value: unknown, max = 500): string | null {
  // Too long is invalid, never cut short: a truncated link makes a broken QR code.
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw || raw.length > max) return null;
  try {
    const url = new URL(raw);
    const normalized = url.toString();
    return url.protocol === "https:" && !url.username && !url.password && normalized.length <= max ? normalized : null;
  } catch {
    return null;
  }
}

/** Database not yet updated with the showcase migration. */
function missingShowcaseColumns(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST204" || error.code === "42703") && /showcase|google_review_url/.test(error.message || "");
}

/** Database not yet updated with the "only products with a photo" migration. */
function missingImageRuleColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST204" || error.code === "42703") && /only_with_images/.test(error.message || "");
}

/** Database not yet updated with the "only products with a sector" migration. */
function missingSectorRuleColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST204" || error.code === "42703") && /only_with_sectors/.test(error.message || "");
}

/** Database not yet updated with the "Demandes en ligne" migration. */
function missingWebsiteColumn(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "PGRST204" || error.code === "42703") && /website/.test(error.message || "");
}

/** SQL function absent (migration not run yet): PostgREST or Postgres "function not found". */
function missingFunction(error: { code?: string; message?: string } | null, name: string): boolean {
  return !!error && (error.code === "PGRST202" || error.code === "42883") && (error.message || "").includes(name);
}

/** Database not yet updated with the kitchen configurator migration. */
function missingConfigurator(error: { code?: string; message?: string } | null): boolean {
  return !!error && ["PGRST202", "PGRST204", "PGRST205", "42P01", "42703", "42883"].includes(error.code || "")
    && /configurator|custom_items|plan_details/.test(error.message || "");
}

type ShowcaseSlide = { id: string; media_url: string; media_type: "image" | "video"; kicker: string; title: string; text: string };

/** Extra showcase slides: at most 20, each with an https image or video. */
function showcaseSlides(value: unknown): ShowcaseSlide[] {
  if (!Array.isArray(value)) return [];
  const slides: ShowcaseSlide[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const input = item as Record<string, unknown>;
    const mediaUrl = httpsUrl(input.media_url, 1000);
    const title = text(input.title, 120);
    if (!mediaUrl && !title) continue;
    slides.push({
      id: text(input.id, 60).replace(/[^a-zA-Z0-9_-]/g, "") || crypto.randomUUID(),
      media_url: mediaUrl || "",
      media_type: input.media_type === "video" ? "video" : "image",
      kicker: text(input.kicker, 60),
      title,
      text: text(input.text, 300),
    });
    if (slides.length === 20) break;
  }
  return slides;
}

function isCompanyReviewer(user: StaffUser): boolean {
  return user.is_superadmin || user.is_admin || COMPANY_REVIEW_ROLES.has(user.new_role || "");
}

function canManageProfiles(user: StaffUser): boolean {
  return user.is_superadmin || user.is_admin || PROFILE_ROLES.has(user.new_role || "");
}

function canUseCompany(user: StaffUser, companyId: string): boolean {
  return user.is_superadmin || (!!user.company_id && user.company_id === companyId);
}

function canAccessRequest(user: StaffUser, request: Record<string, unknown>): boolean {
  if (user.is_superadmin) return true;
  if (isCompanyReviewer(user)) {
    return request.assigned_company_id === user.company_id;
  }
  return request.assigned_user_id === user.id;
}

function publicProfile(row: Record<string, unknown>) {
  const company = row.company as Record<string, unknown> | null;
  return {
    id: row.id,
    name: row.name,
    company_name: company?.name || "Stocky",
    greeting_title: row.greeting_title,
    greeting_message: row.greeting_message,
    logo_url: row.logo_url || company?.logo_url || null,
    accent_color: row.accent_color || company?.accent_color || "#2563eb",
    language: row.language,
    customer_languages: customerLanguages(row.customer_languages, String(row.language || "fr")),
    allow_deferred_contact: row.allow_deferred_contact !== false,
    success_screen_seconds: Number(row.success_screen_seconds) || 20,
    grid_columns: gridColumns(row.grid_columns),
    show_prices: row.show_prices,
    price_mode: row.price_mode,
    require_email: row.require_email,
    show_availability: row.show_availability,
    inactivity_timeout_seconds: row.inactivity_timeout_seconds,
    showcase_enabled: row.showcase_enabled === true,
    showcase_idle_seconds: boundedInt(row.showcase_idle_seconds, 10, 600, 45),
    showcase_slide_seconds: boundedInt(row.showcase_slide_seconds, 4, 30, 8),
    showcase_builtin: row.showcase_builtin !== false,
    showcase_slides: showcaseSlides(row.showcase_slides),
    google_review_url: httpsUrl(row.google_review_url),
  };
}

type Submission = {
  name: string;
  phone: string;
  email: string;
  note: string;
  deferContact: boolean;
  items: Array<{ barcode: string; quantity: number }>;
};

/** Customer details and products of a kiosk request, checked like the database does. */
function parseSubmission(body: Record<string, unknown>, kiosk: Record<string, unknown>): Submission | { error: string } {
  const customer = (body.customer || {}) as Record<string, unknown>;
  const name = text(customer.name, 120);
  const phone = text(customer.phone, 40);
  const email = text(customer.email, 160);
  const note = text(customer.note, 500);
  const deferContact = body.defer_contact === true;
  if (deferContact && kiosk.allow_deferred_contact === false) return { error: "Name and phone are required" };
  if (!deferContact) {
    if (name.length < 2 || !phone) return { error: "Name and phone are required" };
    if (!isValidPhone(phone)) return { error: "Invalid phone number" };
    if (kiosk.require_email === true && !email) return { error: "Email is required" };
    if (email && !isValidEmail(email)) return { error: "Invalid email address" };
  }
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 100) {
    return { error: "A request must contain 1 to 100 products" };
  }
  const items = body.items.map((item: Record<string, unknown>) => ({
    barcode: text(item?.barcode, 200),
    quantity: Math.floor(Number(item?.quantity)),
  }));
  if (items.some(item => !item.barcode || item.quantity < 1 || item.quantity > 999)) {
    return { error: "Invalid product quantity" };
  }
  return { name, phone, email, note, deferContact, items };
}

// deno-lint-ignore no-explicit-any
async function createRequest(supabase: any, profileId: string, s: Submission): Promise<{ request_id: string; request_number: string }> {
  const { data, error } = await supabase.rpc("create_kiosk_request", {
    p_profile_id: profileId,
    p_customer_name: s.deferContact ? "" : s.name,
    p_customer_phone: s.deferContact ? "" : s.phone,
    p_customer_email: s.deferContact ? null : s.email || null,
    p_customer_note: s.note || null,
    p_items: s.items,
    p_contact_details_pending: s.deferContact,
  });
  if (error) throw error;
  return Array.isArray(data) ? data[0] : data;
}

type OfflineRef = { ref: string; savedAt: string | null };

/** The device's own id for a request it may send twice (answer lost, or sent after a time offline). */
function offlineRef(body: Record<string, unknown>): OfflineRef | null {
  const ref = text(body.offline_ref, 80);
  if (!UUID_RE.test(ref)) return null;
  const saved = new Date(text(body.saved_at, 40));
  return { ref, savedAt: Number.isNaN(saved.getTime()) ? null : saved.toISOString() };
}

/** Whether a kiosk shows this product: the rules of kiosk_product_search. */
function kioskShows(kiosk: Record<string, unknown>, product: Record<string, unknown>): boolean {
  const brands = (kiosk.visible_brands || []) as string[];
  if (brands.length && !brands.includes(product.brand as string)) return false;
  if (!kiosk.show_out_of_stock && totalStock(product.stock_levels) <= 0) return false;
  if (kiosk.only_with_images && !/\S/.test(String(product.image ?? ""))) return false;
  if (kiosk.only_with_sectors && !((product.sector_ids || []) as string[]).length) return false;
  return true;
}

/**
 * createRequest for a device that can work offline. The same `ref` gives the
 * request created the first time. For one taken offline, products gone since
 * are named in the note instead of losing the whole request.
 */
async function createRequestOnce(
  // deno-lint-ignore no-explicit-any
  supabase: any, kiosk: Record<string, unknown>, s: Submission, offline: OfflineRef | null,
): Promise<{ request_id: string; request_number: string; repeated?: boolean }> {
  const profileId = String(kiosk.id);
  if (!offline) return createRequest(supabase, profileId, s);
  const { data: earlier, error } = await supabase.from("kiosk_request_events")
    .select("request_id, request:kiosk_requests!inner(request_number, kiosk_profile_id)")
    .eq("details->>offline_ref", offline.ref).eq("request.kiosk_profile_id", profileId).limit(1);
  if (error) throw error;
  if (earlier?.length) return { request_id: earlier[0].request_id, request_number: earlier[0].request.request_number, repeated: true };

  let submission = s;
  if (offline.savedAt) {
    const { data: rows, error: productsError } = await supabase.from("products")
      .select("barcode, brand, image, stock_levels, sector_ids").in("barcode", s.items.map(item => item.barcode));
    if (productsError) throw productsError;
    const shown = new Set(((rows || []) as Array<Record<string, unknown>>).filter(row => kioskShows(kiosk, row)).map(row => row.barcode));
    const gone = s.items.filter(item => !shown.has(item.barcode));
    if (gone.length && gone.length < s.items.length) {
      const lost = `Plus disponible à l'envoi : ${gone.map(item => `${item.barcode} x${item.quantity}`).join(", ")}`;
      submission = { ...s, items: s.items.filter(item => shown.has(item.barcode)), note: [s.note, lost].filter(Boolean).join(" · ") };
    }
  }
  const created = await createRequest(supabase, profileId, submission);
  const { error: eventError } = await supabase.from("kiosk_request_events").insert({
    request_id: created.request_id, event_type: "updated",
    details: { offline_ref: offline.ref, ...(offline.savedAt ? { saved_at: offline.savedAt } : {}) },
  });
  if (eventError) console.warn("offline reference not kept:", eventError.message);
  return created;
}

/**
 * What a website's configurator sends with a request: the plan, and products
 * outside the catalogue. The request itself is already saved, and its note
 * names them too, so a failure here never loses it.
 */
async function saveConfiguratorExtras(
  // deno-lint-ignore no-explicit-any
  supabase: any, requestId: string, plan: PlanDetails | null, custom: CustomItem[],
): Promise<void> {
  if (plan) {
    const { error } = await supabase.from("kiosk_requests").update({ plan_details: plan }).eq("id", requestId);
    if (error) console.error("configurator plan not saved:", error.message);
  }
  if (custom.length) {
    const { error } = await supabase.rpc("save_kiosk_request_custom_items", { p_request_id: requestId, p_items: custom });
    if (error) console.error("custom products not saved:", error.message);
  }
}

type StoredCatalogue = { needs: ConfiguratorNeed[]; version: number; updated_by: string | null; updated_source: string; updated_at: string | null };

/** The configurator's list, or version 0 when none was saved yet. */
// deno-lint-ignore no-explicit-any
async function loadConfigurator(supabase: any): Promise<StoredCatalogue> {
  const { data, error } = await supabase.from("configurator_catalogues")
    .select("needs, version, updated_by, updated_source, updated_at").eq("id", "main").maybeSingle();
  if (error) throw error;
  return data || { needs: [], version: 0, updated_by: null, updated_source: "", updated_at: null };
}

/** Adds to each product its name in Stocky and whether it can be offered (by this kiosk, when given). */
async function withStockyState(
  // deno-lint-ignore no-explicit-any
  supabase: any, needs: ConfiguratorNeed[], kiosk: Record<string, unknown> | null,
) {
  const refs = Array.from(new Set(needs.flatMap(need => need.opts.map(option => option.ref))));
  const found = new Map<string, Record<string, unknown>>();
  for (let start = 0; start < refs.length; start += 100) {
    const { data, error } = await supabase.from("products")
      .select("barcode, name, brand, image, stock_levels, sector_ids").in("barcode", refs.slice(start, start + 100));
    if (error) throw error;
    for (const row of data || []) found.set(row.barcode, row);
  }
  return needs.map(need => ({
    ...need,
    opts: need.opts.map(option => {
      const row = found.get(option.ref);
      const shown = !!row && (!kiosk || kioskShows(kiosk, row));
      return { ...option, stk: shown ? "ok" : "missing", sn: String(row?.name || "").slice(0, 200) };
    }),
  }));
}

/** Checks and saves the list; a conflict means someone else saved it first. */
async function saveConfigurator(
  // deno-lint-ignore no-explicit-any
  supabase: any, value: unknown, baseVersion: unknown, by: string, source: string,
): Promise<{ status: number; error: string } | { version: number; needs: ConfiguratorNeed[] }> {
  const current = await loadConfigurator(supabase);
  if (Number(baseVersion) !== current.version) return { status: 409, error: "The product list was changed meanwhile" };
  const parsed = parseNeeds(value, current.needs, () => `s${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`);
  if ("error" in parsed) return { status: 400, error: parsed.error };
  const { data, error } = await supabase.rpc("save_configurator_catalogue", {
    p_needs: parsed.needs, p_base_version: current.version, p_updated_by: by, p_source: source,
  });
  if (error) throw error;
  if (!data) return { status: 409, error: "The product list was changed meanwhile" };
  return { version: Number(data), needs: parsed.needs };
}

/** Total of a product's stock_levels ({ depot: quantity }). */
function totalStock(levels: unknown): number {
  if (!levels || typeof levels !== "object") return 0;
  return Object.values(levels as Record<string, unknown>).reduce<number>((sum, value) => {
    const n = Number(value);
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);
}

/** Sales mode of the kiosk: staff who make quotes, or review a company's requests. */
function canUseAgentMode(user: StaffUser): boolean {
  return !!user.can_create_quote || isCompanyReviewer(user);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "POST required" }, 405);

  const declaredSize = Number(req.headers.get("content-length") || 0);
  if (declaredSize > 250_000) return json(req, { error: "Request too large" }, 413);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const ip = clientIp(req);

  try {
    const body = await req.json();
    const action = text(body?.action, 50);
    if (!action) return json(req, { error: "action is required" }, 400);

    // ── Public tablet endpoints ─────────────────────────────────────────────
    if (action === "public_profile" || action === "public_catalog" || action === "public_brands" || action === "public_product_images" || action === "public_submit" || action === "public_snapshot" || action === "public_configurator") {
      const token = text(body.token, 80);
      if (!UUID_RE.test(token)) return json(req, { error: "Kiosk unavailable" }, 404);

      // A shop's tablets usually share one public IP and every search,
      // filter change or "show more" is a catalogue call, so the per-IP cap
      // must cover a busy hour across several tablets. The per-token cap is
      // the real bound: the token is an unguessable UUID per kiosk.
      const submit = action === "public_submit";
      const blocked = await guard(req, [
        { bucket: `kiosk:${action}:ip`, id: ip, max: submit ? 60 : 3000, window: 60 * 60 },
        { bucket: `kiosk:${action}:token`, id: token, max: submit ? 300 : 6000, window: 60 * 60 },
      ]);
      if (blocked) return blocked;

      const { data: profile, error: profileError } = await supabase
        .from("kiosk_profiles")
        .select("*, company:companies!kiosk_profiles_company_id_fkey(name, logo_url, accent_color)")
        .eq("public_token", token)
        .eq("enabled", true)
        .maybeSingle();
      if (profileError) throw profileError;
      if (!profile) return json(req, { error: "Kiosk unavailable" }, 404);
      const kiosk = profile as KioskProfile & Record<string, unknown>;

      // The website's configurator reads its product list with the kiosk link.
      // It can't change it: Stocky is the only source of products.
      if (action === "public_configurator") {
        try {
          const list = await loadConfigurator(supabase);
          return json(req, { version: list.version, needs: await withStockyState(supabase, list.needs, kiosk) });
        } catch (error) {
          if (missingConfigurator(error as { code?: string })) return json(req, { error: "Configurator not installed" }, 501);
          throw error;
        }
      }

      if (action === "public_profile") {
        const [brandsResult, sectorsResult, seriesResult] = await Promise.all([
          supabase.rpc("kiosk_product_brands", { p_profile_id: kiosk.id }),
          supabase.rpc("kiosk_product_sectors", { p_profile_id: kiosk.id }),
          supabase.rpc("kiosk_product_brand_series", { p_profile_id: kiosk.id }),
        ]);
        if (brandsResult.error) throw brandsResult.error;
        // Sectors and series are optional filters: a database without their
        // migration yet must not take the kiosk down.
        if (sectorsResult.error) console.warn("kiosk sectors unavailable:", sectorsResult.error.message);
        if (seriesResult.error) console.warn("kiosk series unavailable:", seriesResult.error.message);
        const brandSeries: Record<string, string[]> = {};
        for (const row of (seriesResult.error ? [] : seriesResult.data || []) as Array<{ brand: string; series: string }>) {
          if (!row.brand || !row.series) continue;
          (brandSeries[row.brand] ||= []).push(row.series);
        }
        return json(req, {
          profile: publicProfile(kiosk),
          brands: (brandsResult.data || []).map((row: Record<string, unknown>) => row.brand),
          sectors: sectorsResult.error ? [] : (sectorsResult.data || []).map((row: Record<string, unknown>) => ({
            id: row.id, name: row.name, name_en: row.name_en || null, name_ar: row.name_ar || null,
          })),
          brand_series: brandSeries,
        });
      }

      // Brands and their series for the filters in use (all but brand/series).
      if (action === "public_brands") {
        const search = text(body.search, 100);
        const category = ["utensils", "furniture", "equipment", "decoration", "raw_materials"].includes(body.category) ? body.category : null;
        const sector = UUID_RE.test(text(body.sector, 80)) ? text(body.sector, 80) : null;
        const filterArgs = {
          p_profile_id: kiosk.id,
          p_search: search,
          p_category: category,
          p_sector: sector,
          p_only_available: body.only_available === true,
          p_featured_only: body.featured_only === true,
        };
        const [{ data, error }, subcategoriesResult] = await Promise.all([
          supabase.rpc("kiosk_filter_brands", filterArgs),
          supabase.rpc("kiosk_filter_subcategories", filterArgs),
        ]);
        if (error) throw error;
        // Subcategories are optional: a database without their migration yet
        // keeps the brand filter working.
        if (subcategoriesResult.error) console.warn("kiosk subcategories unavailable:", subcategoriesResult.error.message);
        const subcategories = (subcategoriesResult.error ? [] : subcategoriesResult.data || []) as Array<{ kiosk_category: string | null; subcategory: string; product_count: number }>;
        const brands: string[] = [];
        const brandSeries: Record<string, string[]> = {};
        for (const row of (data || []) as Array<{ brand: string; series: string | null }>) {
          if (!row.brand) continue;
          if (!brands.includes(row.brand)) brands.push(row.brand);
          if (row.series) (brandSeries[row.brand] ||= []).push(row.series);
        }
        return json(req, {
          brands,
          brand_series: brandSeries,
          subcategories: subcategories
            .filter(row => row.subcategory)
            .map(row => ({ kiosk_category: row.kiosk_category, name: row.subcategory, count: Number(row.product_count) || 0 })),
        });
      }

      if (action === "public_product_images") {
        // Every image of one product, main image (products.image) first: the
        // product dialog shows the others as extra views.
        const barcode = text(body.barcode, 120);
        if (!barcode) return json(req, { images: [] });
        const [productResult, linksResult] = await Promise.all([
          supabase.from("products").select("image").eq("barcode", barcode).maybeSingle(),
          supabase.from("product_photo_products").select("photo:product_photos(storage_path, created_at)").eq("barcode", barcode).limit(30),
        ]);
        if (productResult.error) throw productResult.error;
        if (linksResult.error) throw linksResult.error;
        const main = typeof productResult.data?.image === "string" ? productResult.data.image.trim() : "";
        const photos = ((linksResult.data || []) as Array<{ photo: { storage_path: string; created_at: string | null } | null }>)
          .map(row => row.photo)
          .filter((photo): photo is { storage_path: string; created_at: string | null } => !!photo?.storage_path)
          .sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""))
          .map(photo => photo.storage_path);
        const images = Array.from(new Set([...(main ? [main] : []), ...photos]));
        return json(req, { images });
      }

      // Everything this kiosk shows, page by page, for a kiosk tablet to keep.
      // Same rules and same fields as public_catalog, plus what its filters
      // need; stock levels, suppliers and hidden prices are never sent.
      if (action === "public_snapshot") {
        const after = text(body.after, 200);
        let version: string | undefined;
        if (!after) {
          const [latest, total, links] = await Promise.all([
            supabase.from("products").select("updated_at").order("updated_at", { ascending: false, nullsFirst: false }).limit(1),
            supabase.from("products").select("barcode", { count: "exact", head: true }),
            supabase.from("product_photo_products").select("barcode", { count: "exact", head: true }),
          ]);
          if (latest.error) throw latest.error;
          version = [latest.data?.[0]?.updated_at, total.count, links.count, kiosk.updated_at].join("|");
          if (text(body.version, 300) === version) return json(req, { unchanged: true, version });
        }
        let productsQuery = supabase.from("products")
          .select("barcode, name, brand, image, kiosk_category, price, reseller_price, stock_levels, sector_ids, series, subcategory, created_at")
          .order("barcode").limit(1000);
        if (after) productsQuery = productsQuery.gt("barcode", after);
        const { data: rows, error } = await productsQuery;
        if (error) throw error;
        const page = (rows || []) as Array<Record<string, unknown>>;
        const shown = page.filter(row => kioskShows(kiosk, row));

        const photos: Record<string, string[]> = {};
        if (page.length) {
          const wanted = new Set(shown.map(row => row.barcode));
          for (let from = 0; ; from += 1000) {
            const { data: linked, error: linksError } = await supabase.from("product_photo_products")
              .select("barcode, photo_id, photo:product_photos(storage_path)")
              .gte("barcode", page[0].barcode).lte("barcode", page[page.length - 1].barcode)
              .order("barcode").order("photo_id").range(from, from + 999);
            if (linksError) throw linksError;
            for (const link of (linked || []) as Array<{ barcode: string; photo: { storage_path: string } | null }>) {
              if (link.photo?.storage_path && wanted.has(link.barcode)) (photos[link.barcode] ||= []).push(link.photo.storage_path);
            }
            if ((linked || []).length < 1000) break;
          }
        }
        return json(req, {
          ...(after ? {} : { version, featured: kiosk.featured_barcodes || [] }),
          products: shown.map(row => ({
            barcode: row.barcode, name: row.name, brand: row.brand, image: row.image, kiosk_category: row.kiosk_category,
            price: kiosk.show_prices ? Number(kiosk.price_mode === "reseller" ? row.reseller_price : row.price) || 0 : null,
            available: totalStock(row.stock_levels) > 0,
            sector_ids: row.sector_ids || [], series: row.series || null, subcategory: row.subcategory || null, created_at: row.created_at,
          })),
          photos,
          next: page.length ? page[page.length - 1].barcode : null,
        });
      }

      if (action === "public_catalog") {
        const search = text(body.search, 100);
        const category = ["utensils", "furniture", "equipment", "decoration", "raw_materials"].includes(body.category) ? body.category : null;
        const brand = text(body.brand, 200) || null;
        const sector = UUID_RE.test(text(body.sector, 80)) ? text(body.sector, 80) : null;
        const series = text(body.series, 40) || null;
        const subcategory = text(body.subcategory, 60) || null;
        const sort = ["price_asc", "price_desc", "name", "available", "newest"].includes(body.sort) ? body.sort : null;
        const page = Math.max(0, Math.floor(Number(body.page) || 0));
        const pageSize = Math.min(72, Math.max(12, Math.floor(Number(body.page_size) || 48)));
        const { data, error } = await supabase.rpc("kiosk_product_search", {
          p_profile_id: kiosk.id,
          p_search: search,
          p_category: category,
          p_brand: brand,
          p_only_available: body.only_available === true,
          p_offset: page * pageSize,
          p_limit: pageSize,
          p_featured_only: body.featured_only === true,
          // Only sent when used, so the call still matches the function
          // signature of a database that has not run the sectors migration.
          ...(sector ? { p_sector: sector } : {}),
          // Same for series and sort (kiosk sort/series migration).
          ...(series ? { p_series: series } : {}),
          ...(sort ? { p_sort: sort } : {}),
          // Same for the subcategory (product subcategories migration).
          ...(subcategory ? { p_subcategory: subcategory } : {}),
        });
        if (error) throw error;
        const rows = data || [];
        return json(req, {
          products: rows.map((row: Record<string, unknown>) => ({
            barcode: row.barcode,
            name: row.name,
            brand: row.brand,
            image: row.image,
            kiosk_category: row.kiosk_category,
            price: row.display_price,
            available: row.available,
            featured: row.featured === true,
          })),
          total: Number(rows[0]?.total_count || 0),
          page,
          page_size: pageSize,
        });
      }

      const parsed = parseSubmission(body, kiosk);
      if ("error" in parsed) return json(req, { error: parsed.error }, 400);
      const custom = parseCustomItems(body.custom_items, false);
      if ("error" in custom) return json(req, { error: custom.error }, 400);
      const created = await createRequestOnce(supabase, kiosk, parsed, offlineRef(body));
      if (!created.repeated) await saveConfiguratorExtras(supabase, created.request_id, parsePlan(body.plan), custom);
      return json(req, { success: true, request_id: created.request_id, request_number: created.request_number });
    }
    // ── Staff endpoints ────────────────────────────────────────────────────
    const live = await verifySessionLive(supabase, body.session_token);
    if (!live) {
      const verdict = await rateLimit("kiosk:admin:authfail", ip, 10, 15 * 60, true);
      return json(req, { error: verdict.allowed ? "Authentication required" : "Too many attempts" }, verdict.allowed ? 401 : 429);
    }
    const staff = live.user as StaffUser;
    const actorName = text(staff.custom_seller_name, 120) || staff.username;

    const adminBlocked = await guard(req, [
      { bucket: "kiosk:admin:ip", id: ip, max: 600, window: 60 * 60 },
      { bucket: "kiosk:admin:user", id: staff.id, max: 1200, window: 60 * 60 },
    ]);
    if (adminBlocked) return adminBlocked;

    if (action === "admin_bootstrap") {
      if (!staff.can_create_quote && !isCompanyReviewer(staff)) return json(req, { error: "Quote access required" }, 403);
      let profilesQuery = supabase.from("kiosk_profiles")
        .select("*, company:companies!kiosk_profiles_company_id_fkey(name)")
        .order("created_at", { ascending: false });
      let companiesQuery = supabase.from("companies").select("id, name, logo_url, accent_color").order("name");
      let usersQuery = supabase.from("app_users")
        .select("id, username, custom_seller_name, company_id, can_create_quote, new_role")
        .order("username");
      if (!staff.is_superadmin) {
        if (!staff.company_id) return json(req, { error: "No company assigned" }, 403);
        profilesQuery = profilesQuery.eq("company_id", staff.company_id);
        companiesQuery = companiesQuery.eq("id", staff.company_id);
        usersQuery = usersQuery.eq("company_id", staff.company_id);
      }
      const [profilesResult, companiesResult, usersResult] = await Promise.all([
        profilesQuery, companiesQuery, usersQuery,
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (companiesResult.error) throw companiesResult.error;
      if (usersResult.error) throw usersResult.error;
      return json(req, {
        profiles: profilesResult.data || [],
        companies: companiesResult.data || [],
        users: usersResult.data || [],
        permissions: {
          can_manage_profiles: canManageProfiles(staff),
          can_assign_requests: isCompanyReviewer(staff),
          is_superadmin: staff.is_superadmin,
        },
      });
    }

    // ── Sales mode (staff using the kiosk with a client) ───────────────────
    if (action === "agent_product_info") {
      if (!canUseAgentMode(staff)) return json(req, { error: "Quote access required" }, 403);
      const barcodes = stringArray(body.barcodes, 100);
      if (!barcodes.length) return json(req, { products: [] });
      const { data, error } = await supabase.from("products")
        .select("barcode, price, reseller_price, stock_levels")
        .in("barcode", barcodes);
      if (error) throw error;
      return json(req, {
        products: (data || []).map((row: Record<string, unknown>) => ({
          barcode: row.barcode,
          retail_price: Number(row.price) || 0,
          reseller_price: Number(row.reseller_price) || 0,
          stock: totalStock(row.stock_levels),
        })),
      });
    }

    if (action === "agent_submit") {
      if (!canUseAgentMode(staff)) return json(req, { error: "Quote access required" }, 403);
      const token = text(body.token, 80);
      if (!UUID_RE.test(token)) return json(req, { error: "Kiosk unavailable" }, 404);
      const { data: profile, error: profileError } = await supabase.from("kiosk_profiles")
        .select("*").eq("public_token", token).eq("enabled", true).maybeSingle();
      if (profileError) throw profileError;
      if (!profile || !canUseCompany(staff, profile.company_id)) return json(req, { error: "Kiosk unavailable" }, 404);

      const parsed = parseSubmission(body, profile);
      if ("error" in parsed) return json(req, { error: parsed.error }, 400);
      const convert = body.convert === true;
      if (convert && parsed.deferContact) return json(req, { error: "Complete customer details before creating the quote" }, 400);

      const clientId = text(body.client_id, 80);
      let client: Record<string, unknown> | null = null;
      if (clientId) {
        if (!UUID_RE.test(clientId)) return json(req, { error: "Client not found" }, 404);
        const { data, error } = await supabase.from("clients")
          .select("id, full_name, phone_number, email, address, city, ice, client_code, is_individual")
          .eq("id", clientId).maybeSingle();
        if (error) throw error;
        if (!data) return json(req, { error: "Client not found" }, 404);
        client = data;
      }

      const created = await createRequestOnce(supabase, profile, parsed, convert ? null : offlineRef(body));
      if (created.repeated) return json(req, { success: true, request_id: created.request_id, request_number: created.request_number, quote: null });
      // The request goes straight to the agent who took it, not the shared queue.
      const clientLabel = client ? text(client.client_code, 40) || text(client.full_name, 120) : "";
      const note = `Saisie par ${actorName} (mode vendeur)${clientLabel ? ` · Client ${clientLabel}` : ""}`;
      const { error: assignError } = await supabase.from("kiosk_requests")
        .update({ assigned_user_id: staff.id, status: "assigned", internal_notes: note })
        .eq("id", created.request_id);
      if (assignError) throw assignError;
      await supabase.from("kiosk_request_events").insert({
        request_id: created.request_id, event_type: "updated", actor_user_id: staff.id, actor_name: actorName,
        details: { assigned_user_id: staff.id, agent_mode: true, ...(client ? { client_id: client.id } : {}) },
      });

      let quote: { quote_id: string; quote_number: string } | null = null;
      if (convert) {
        const { data, error } = await supabase.rpc("convert_kiosk_request", {
          p_request_id: created.request_id,
          p_actor_user_id: staff.id,
          p_actor_name: actorName,
        });
        if (error) throw error;
        quote = Array.isArray(data) ? data[0] : data;
        // The chosen client's full card (address, ICE, code) on the quote.
        if (client && quote?.quote_id) {
          const { data: row } = await supabase.from("quotes").select("customer_info").eq("id", quote.quote_id).maybeSingle();
          const info = (row?.customer_info || {}) as Record<string, unknown>;
          await supabase.from("quotes").update({
            customer_info: {
              ...info,
              address: client.address || info.address || "",
              city: client.city || info.city || "",
              ice: client.ice || "",
              clientCode: client.client_code || undefined,
              isIndividual: client.is_individual === true,
              email: info.email || client.email || null,
            },
          }).eq("id", quote.quote_id);
        }
      }
      return json(req, { success: true, request_id: created.request_id, request_number: created.request_number, quote });
    }

    if (action === "admin_company_options") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      const companyId = text(body.company_id, 80);
      if (!UUID_RE.test(companyId) || !canUseCompany(staff, companyId)) return json(req, { error: "Company access denied" }, 403);
      const brandsResult = await supabase.rpc("kiosk_company_brands", { p_company_id: companyId });
      if (brandsResult.error) throw brandsResult.error;
      return json(req, {
        brands: (brandsResult.data || []).map((row: Record<string, unknown>) => row.brand),
      });
    }

    if (action === "admin_save_profile") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      const input = body.profile || {};
      const profileId = text(input.id, 80);
      let companyId = text(input.company_id, 80);
      if (profileId) {
        const { data: existing, error } = await supabase.from("kiosk_profiles").select("id, company_id").eq("id", profileId).maybeSingle();
        if (error) throw error;
        if (!existing || !canUseCompany(staff, existing.company_id)) return json(req, { error: "Kiosk profile not found" }, 404);
        if (!staff.is_superadmin) companyId = existing.company_id;
      }
      if (!UUID_RE.test(companyId) || !canUseCompany(staff, companyId)) return json(req, { error: "Company access denied" }, 403);
      const assigneeId = UUID_RE.test(text(input.default_assignee_id, 80)) ? text(input.default_assignee_id, 80) : null;
      if (assigneeId) {
        const { data: assignee } = await supabase.from("app_users").select("id, company_id, is_superadmin").eq("id", assigneeId).maybeSingle();
        if (!assignee || (assignee.company_id !== companyId && !assignee.is_superadmin)) {
          return json(req, { error: "Default assignee does not belong to this company" }, 400);
        }
      }
      const timeout = Math.min(1800, Math.max(60, Math.floor(Number(input.inactivity_timeout_seconds) || 180)));
      const language = LANGUAGES.includes(input.language) ? input.language : "fr";
      const priceMode = input.price_mode === "reseller" ? "reseller" : "retail";
      const accent = /^#[0-9a-f]{6}$/i.test(text(input.accent_color, 20)) ? text(input.accent_color, 20) : null;
      const values = {
        company_id: companyId,
        name: text(input.name, 100) || "Kiosque principal",
        enabled: input.enabled !== false,
        greeting_title: text(input.greeting_title, 120) || "Bienvenue",
        greeting_message: text(input.greeting_message, 500) || "Créez votre demande de devis en quelques étapes.",
        logo_url: text(input.logo_url, 500) || null,
        accent_color: accent,
        language,
        customer_languages: customerLanguages(input.customer_languages, language),
        allow_deferred_contact: input.allow_deferred_contact !== false,
        success_screen_seconds: Math.min(120, Math.max(5, Math.floor(Number(input.success_screen_seconds) || 20))),
        grid_columns: gridColumns(input.grid_columns),
        show_prices: input.show_prices !== false,
        price_mode: priceMode,
        require_email: input.require_email === true,
        show_out_of_stock: input.show_out_of_stock !== false,
        show_availability: input.show_availability === true,
        inactivity_timeout_seconds: timeout,
        default_assignee_id: assigneeId,
        visible_family_ids: [],
        visible_brands: stringArray(input.visible_brands),
        featured_barcodes: stringArray(input.featured_barcodes, 24),
      };
      // Showcase settings are only written when the page sends them, so an
      // admin tab still on the previous version cannot wipe them.
      const sendsShowcase = typeof input.showcase_enabled === "boolean";
      const reviewInput = text(input.google_review_url, 2000);
      const reviewUrl = httpsUrl(reviewInput);
      if (sendsShowcase && reviewInput && !reviewUrl) {
        return json(req, { error: "Lien d’avis Google invalide : il doit commencer par https:// (500 caractères maximum)." }, 400);
      }
      const showcase = sendsShowcase ? {
        showcase_enabled: input.showcase_enabled === true,
        showcase_idle_seconds: boundedInt(input.showcase_idle_seconds, 10, 600, 45),
        showcase_slide_seconds: boundedInt(input.showcase_slide_seconds, 4, 30, 8),
        showcase_builtin: input.showcase_builtin !== false,
        showcase_slides: showcaseSlides(input.showcase_slides),
        google_review_url: reviewUrl,
      } : {};
      const write = (row: Record<string, unknown>) => (profileId
        ? supabase.from("kiosk_profiles").update(row).eq("id", profileId)
        : supabase.from("kiosk_profiles").insert({ ...row, created_by: staff.id })
      ).select("*, company:companies!kiosk_profiles_company_id_fkey(name)").single();
      // Same for "only products with a photo": written only when sent, so an
      // older admin page cannot switch it off by saving other settings.
      const imageRule: { only_with_images?: boolean } = typeof input.only_with_images === "boolean"
        ? { only_with_images: input.only_with_images === true }
        : {};
      // Same for "only products with a sector".
      const sectorRule: { only_with_sectors?: boolean } = typeof input.only_with_sectors === "boolean"
        ? { only_with_sectors: input.only_with_sectors === true }
        : {};
      // Same for the website a link is used by; empty = a showroom kiosk.
      const websiteRule: { website?: string | null } = typeof input.website === "string" || input.website === null
        ? { website: websiteHost(input.website) }
        : {};
      if (text(input.website, 300) && !websiteRule.website) {
        return json(req, { error: "Adresse du site invalide : indiquez par exemple cuisimat-groupe.ma." }, 400);
      }
      // Everything beyond the base settings is written in the first attempt;
      // each retry drops only the piece the database reports as missing, so a
      // database lacking several migrations still saves the rest.
      const extras: Record<string, unknown> = { ...showcase, ...imageRule, ...sectorRule, ...websiteRule };
      let { data, error } = await write({ ...values, ...extras });
      for (let attempt = 0; error && attempt < 4; attempt++) {
        if (missingSectorRuleColumn(error) && "only_with_sectors" in extras) {
          // Migration 20261212120000 not run yet: the kiosk then shows every
          // product, i.e. behaves as "off". Refuse to turn the rule on (it
          // could not be stored nor applied); otherwise save the rest.
          if (extras.only_with_sectors === true) {
            return json(req, { error: "La base de données n’a pas encore le réglage « produits avec secteur » : exécutez la migration 20261212120000_kiosk_only_with_sectors.sql dans Supabase, puis réessayez." }, 409);
          }
          delete extras.only_with_sectors;
        } else if (missingImageRuleColumn(error) && "only_with_images" in extras) {
          // Migration 20261130120000 not run yet, same reasoning.
          if (extras.only_with_images === true) {
            return json(req, { error: "La base de données n’a pas encore le réglage « produits avec photo » : exécutez la migration 20261130120000_kiosk_only_with_images.sql dans Supabase, puis réessayez." }, 409);
          }
          delete extras.only_with_images;
        } else if (missingWebsiteColumn(error) && "website" in extras) {
          if (extras.website) {
            return json(req, { error: "La base de données n’a pas encore les demandes en ligne : exécutez la migration 20261224120000_kiosk_website.sql dans Supabase, puis réessayez." }, 409);
          }
          delete extras.website;
        } else if (missingShowcaseColumns(error) && "showcase_enabled" in extras) {
          // Migration 20261028120000 not run yet: other settings still save,
          // but showcase settings cannot be stored.
          const usesShowcase = showcase.showcase_enabled === true || !!showcase.google_review_url || !!(showcase.showcase_slides as unknown[] | undefined)?.length;
          if (usesShowcase) {
            return json(req, { error: "La base de données n’a pas encore la vitrine : exécutez la migration 20261028120000_kiosk_showcase.sql dans Supabase, puis réessayez." }, 409);
          }
          for (const key of Object.keys(showcase)) delete extras[key];
        } else {
          break;
        }
        ({ data, error } = await write({ ...values, ...extras }));
      }
      if (error) throw error;
      return json(req, { profile: data });
    }

    if (action === "admin_featured_products") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      const barcodes = stringArray(body.barcodes, 24);
      if (!barcodes.length) return json(req, { products: [] });
      const { data, error } = await supabase.from("products")
        .select("barcode, name, brand, image, sector_ids")
        .in("barcode", barcodes);
      if (error) throw error;
      return json(req, { products: data || [] });
    }

    // Products without a photo in the catalogue of the kiosk being edited
    // (its brands and out-of-stock rule as currently set in the form).
    if (action === "admin_missing_images") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      const companyId = text(body.company_id, 80);
      if (!UUID_RE.test(companyId) || !canUseCompany(staff, companyId)) return json(req, { error: "Company access denied" }, 403);
      const countArgs = {
        p_visible_brands: stringArray(body.visible_brands),
        p_show_out_of_stock: body.show_out_of_stock !== false,
      };
      // The sector argument is only sent when on, so a database still on the
      // 2-argument function keeps working while the rule is off.
      const withSectors = body.only_with_sectors === true;
      let { data, error } = await supabase.rpc("kiosk_missing_image_count", withSectors ? { ...countArgs, p_only_with_sectors: true } : countArgs);
      if (withSectors && missingFunction(error, "kiosk_missing_image_count")) {
        ({ data, error } = await supabase.rpc("kiosk_missing_image_count", countArgs));
      }
      // Before the migration there is nothing to count with: the page then
      // shows no count rather than an error.
      if (missingFunction(error, "kiosk_missing_image_count")) return json(req, { missing: null });
      if (error) throw error;
      return json(req, { missing: Number(data) || 0 });
    }

    if (action === "admin_rotate_token") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      const profileId = text(body.profile_id, 80);
      const { data: existing } = await supabase.from("kiosk_profiles").select("id, company_id").eq("id", profileId).maybeSingle();
      if (!existing || !canUseCompany(staff, existing.company_id)) return json(req, { error: "Kiosk profile not found" }, 404);
      const { data, error } = await supabase.from("kiosk_profiles")
        .update({ public_token: crypto.randomUUID() })
        .eq("id", profileId)
        .select("id, public_token")
        .single();
      if (error) throw error;
      return json(req, { profile: data });
    }

    // ── Kitchen configurator of the websites ───────────────────────────────
    if (action === "admin_configurator" || action === "admin_configurator_save") {
      if (!canManageProfiles(staff)) return json(req, { error: "Profile management access required" }, 403);
      try {
        if (action === "admin_configurator_save") {
          const saved = await saveConfigurator(supabase, body.needs, body.base_version, actorName, "stocky");
          if ("error" in saved) return json(req, { error: saved.error }, saved.status);
        }
        const list = await loadConfigurator(supabase);
        return json(req, { ...list, needs: await withStockyState(supabase, list.needs, null) });
      } catch (error) {
        if (missingConfigurator(error as { code?: string })) return json(req, { error: "Configurator not installed" }, 501);
        throw error;
      }
    }

    if (action === "admin_list_requests") {
      if (!staff.can_create_quote && !isCompanyReviewer(staff)) return json(req, { error: "Quote access required" }, 403);
      const page = Math.max(0, Math.floor(Number(body.page) || 0));
      const pageSize = Math.min(100, Math.max(20, Math.floor(Number(body.page_size) || 50)));
      const status = text(body.status, 30);
      const search = text(body.search, 100).replace(/[,%_]/g, " ");
      // Showroom requests or the websites' own, by the link they came through.
      // Without a channel (an app page not reloaded yet), both, as before.
      const channel = body.channel === "website" || body.channel === "kiosk" ? body.channel : null;
      const profileColumns = channel
        ? "kiosk_profiles!kiosk_requests_kiosk_profile_id_fkey!inner(name, require_email, website)"
        : "kiosk_profiles!kiosk_requests_kiosk_profile_id_fkey(name, require_email)";
      let query = supabase.from("kiosk_requests").select(
        `*, kiosk_profile:${profileColumns}, assigned_company:companies!kiosk_requests_assigned_company_id_fkey(name), assigned_user:app_users!kiosk_requests_assigned_user_id_fkey(username, custom_seller_name), kiosk_request_items(count)`,
        { count: "exact" },
      );
      if (!staff.is_superadmin) {
        if (isCompanyReviewer(staff)) {
          if (!staff.company_id) return json(req, { error: "No company assigned" }, 403);
          query = query.eq("assigned_company_id", staff.company_id);
        } else {
          query = query.eq("assigned_user_id", staff.id);
        }
      }
      if (channel === "kiosk") query = query.is("kiosk_profile.website", null);
      if (channel === "website") {
        const site = websiteHost(body.website);
        query = site ? query.eq("kiosk_profile.website", site) : query.not("kiosk_profile.website", "is", null);
      }
      if (status && status !== "all") query = query.eq("status", status);
      if (search) query = query.or(`request_number.ilike.%${search}%,customer_name.ilike.%${search}%,customer_phone.ilike.%${search}%`);
      const { data, error, count } = await query
        .order("created_at", { ascending: false })
        .range(page * pageSize, page * pageSize + pageSize - 1);
      if (channel && missingWebsiteColumn(error)) return json(req, { error: "Online requests not installed" }, 501);
      if (error) throw error;
      // `channel` tells the page that the filter was applied.
      return json(req, { requests: data || [], total: count || 0, page, page_size: pageSize, channel });
    }

    const requestId = text(body.request_id, 80);
    let currentRequest: Record<string, unknown> | null = null;
    if (["admin_get_request", "admin_update_request", "admin_convert_request"].includes(action)) {
      if (!UUID_RE.test(requestId)) return json(req, { error: "Invalid request" }, 400);
      const { data, error } = await supabase.from("kiosk_requests")
        .select("*, kiosk_profile:kiosk_profiles!kiosk_requests_kiosk_profile_id_fkey(name, require_email)")
        .eq("id", requestId)
        .maybeSingle();
      if (error) throw error;
      if (!data || !canAccessRequest(staff, data)) return json(req, { error: "Kiosk request not found" }, 404);
      currentRequest = data;
    }

    if (action === "admin_get_request") {
      const [itemsResult, eventsResult] = await Promise.all([
        supabase.from("kiosk_request_items").select("*").eq("request_id", requestId).order("sort_order"),
        supabase.from("kiosk_request_events").select("*").eq("request_id", requestId).order("created_at", { ascending: false }),
      ]);
      if (itemsResult.error) throw itemsResult.error;
      if (eventsResult.error) throw eventsResult.error;
      const { data: customItems, error: customError } = await supabase.from("kiosk_request_custom_items")
        .select("*").eq("request_id", requestId).order("sort_order");
      if (customError && !missingConfigurator(customError)) throw customError;
      return json(req, { request: { ...currentRequest, items: itemsResult.data || [], custom_items: customItems || [], events: eventsResult.data || [] } });
    }

    if (action === "admin_product_search") {
      const companyId = text(body.company_id, 80);
      if (!UUID_RE.test(companyId) || !canUseCompany(staff, companyId)) return json(req, { error: "Company access denied" }, 403);
      // Straight from the products table: the companies' own catalogue lists
      // (catalog_products), which the old SQL search joins, can be empty.
      const words = text(body.search, 100).replace(/[%_\\"*(),]/g, " ").split(/\s+/).filter(Boolean).slice(0, 6);
      if (!words.length) return json(req, { products: [] });
      let productQuery = supabase.from("products").select("barcode, name, brand, image, price, reseller_price");
      for (const word of words) {
        productQuery = productQuery.or(["barcode", "name", "brand"].map(column => `${column}.ilike."%${word}%"`).join(","));
      }
      const { data, error } = await productQuery.order("name").order("barcode").limit(30);
      if (error) throw error;
      return json(req, {
        products: ((data || []) as Array<Record<string, unknown>>).map(({ price, ...product }) => ({ ...product, retail_price: price })),
      });
    }

    if (action === "admin_update_request") {
      if (currentRequest?.quote_id) return json(req, { error: "Converted requests cannot be edited" }, 409);
      const input = body.request || {};
      let assignedCompanyId = text(input.assigned_company_id, 80) || String(currentRequest?.assigned_company_id || "");
      if (!staff.is_superadmin) assignedCompanyId = String(currentRequest?.assigned_company_id || staff.company_id || "");
      if (!UUID_RE.test(assignedCompanyId)) return json(req, { error: "Assigned company is required" }, 400);
      let assignedUserId = UUID_RE.test(text(input.assigned_user_id, 80)) ? text(input.assigned_user_id, 80) : null;
      if (!isCompanyReviewer(staff)) {
        assignedCompanyId = String(currentRequest?.assigned_company_id || staff.company_id || "");
        assignedUserId = String(currentRequest?.assigned_user_id || "") || null;
      }
      if (!Array.isArray(input.items)) return json(req, { error: "Request products are required" }, 400);
      const items = input.items.slice(0, 200).map((item: Record<string, unknown>) => ({
        barcode: text(item.product_barcode || item.barcode, 200),
        quantity: Math.floor(Number(item.quantity)),
        unit_price: Number(item.unit_price),
        price_mode: item.price_mode === "reseller" ? "reseller" : "retail",
      }));
      const custom = parseCustomItems(input.custom_items, true);
      if ("error" in custom) return json(req, { error: custom.error }, 400);
      const { data: storedCustom, error: storedError } = await supabase.from("kiosk_request_custom_items")
        .select("*").eq("request_id", requestId).order("sort_order");
      if (storedError && !missingConfigurator(storedError)) throw storedError;
      const { error } = await supabase.rpc("update_kiosk_request", {
        p_request_id: requestId,
        p_customer_name: text(input.customer_name, 120),
        p_customer_phone: text(input.customer_phone, 40),
        p_customer_email: text(input.customer_email, 160) || null,
        p_customer_note: text(input.customer_note, 500) || null,
        p_status: text(input.status, 30) || "reviewing",
        p_assigned_company_id: assignedCompanyId,
        p_assigned_user_id: assignedUserId,
        p_internal_notes: text(input.internal_notes, 2000) || null,
        p_items: items,
        p_actor_user_id: staff.id,
        p_actor_name: actorName,
      });
      if (error) throw error;
      // update_kiosk_request counts catalogue products only: the custom lines
      // are saved after it, which also puts them back in the total. A page
      // open since before this update doesn't send them: they stay as stored.
      const customToSave = input.custom_items === undefined ? storedCustom || [] : custom;
      if (customToSave.length || storedCustom?.length) {
        const { error: customError } = await supabase.rpc("save_kiosk_request_custom_items", { p_request_id: requestId, p_items: customToSave });
        if (customError) throw customError;
      }
      return json(req, { success: true });
    }

    if (action === "admin_convert_request") {
      if (!staff.can_create_quote && !isCompanyReviewer(staff)) return json(req, { error: "Quote creation access required" }, 403);
      if (currentRequest?.contact_details_pending === true) {
        return json(req, { error: "Complete customer details before creating the quote" }, 400);
      }
      const { data, error } = await supabase.rpc("convert_kiosk_request", {
        p_request_id: requestId,
        p_actor_user_id: staff.id,
        p_actor_name: actorName,
      });
      if (error) throw error;
      const quote = Array.isArray(data) ? data[0] : data;
      return json(req, { success: true, quote });
    }

    return json(req, { error: "Invalid action" }, 400);
  } catch (error) {
    console.error("kiosk error:", error);
    const message = error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown })?.message === "string"
        ? String((error as { message: string }).message)
        : "Unexpected kiosk error";
    return json(req, { error: message }, 500);
  }
});
