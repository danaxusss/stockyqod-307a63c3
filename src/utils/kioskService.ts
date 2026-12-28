import { supabase } from './supabaseClient';
import { getToken } from './session';
import { describeEdgeError } from './edgeError';
import { isNetworkError } from './network';

const FUNCTION_NAME = 'kiosk';
const KIOSK_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
const KIOSK_LOGO_MAX_BYTES = 2 * 1024 * 1024;
const SHOWCASE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const SHOWCASE_VIDEO_TYPES = ['video/mp4', 'video/webm'];
const SHOWCASE_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const SHOWCASE_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Keeps the HTTP status of a failed kiosk call so the tablet can tell a
 * kiosk that is gone (404) from a transient failure (network, 429, 5xx) and
 * react differently: the first ends the session, the others offer a retry.
 */
export class KioskRequestError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly serverMessage: string | null,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = 'KioskRequestError';
  }
}

/**
 * Whether the kiosk shows a photo for this product: products.image holds at
 * least one non-whitespace character (no other photo source is used). Same
 * rule as kiosk_has_image in the database, which hides products without a
 * photo on kiosks set to "only products with a photo".
 */
export function kioskHasImage(image: string | null | undefined): boolean {
  return typeof image === 'string' && /\S/.test(image);
}

export type KioskLanguage = 'fr' | 'en' | 'ar';
export type KioskPriceMode = 'retail' | 'reseller';
export type { KioskCategory } from './kioskCategories';

import type { KioskSnapshotPage } from './kioskDeviceCopy';
import type { KioskSort } from './kioskSort';
export type { KioskSort } from './kioskSort';
import type { KioskCategory } from './kioskCategories';
export type KioskRequestStatus = 'new' | 'assigned' | 'reviewing' | 'prepared' | 'contacted' | 'converted' | 'rejected';

/** An extra showcase slide set from the kiosk settings. */
export interface KioskShowcaseSlide {
  id: string;
  media_url: string;
  media_type: 'image' | 'video';
  kicker: string;
  title: string;
  text: string;
}

/** Showcase ("vitrine") settings; absent until the showcase migration has run. */
export interface KioskShowcaseSettings {
  showcase_enabled: boolean;
  /** Idle seconds on the welcome screen before the showcase starts. */
  showcase_idle_seconds: number;
  /** Seconds per slide. */
  showcase_slide_seconds: number;
  /** Include the built-in Cuisimat Groupe presentation. */
  showcase_builtin: boolean;
  showcase_slides: KioskShowcaseSlide[];
  google_review_url: string | null;
}

export interface KioskPublicProfile extends Partial<KioskShowcaseSettings> {
  id: string;
  name: string;
  company_name: string;
  greeting_title: string;
  greeting_message: string;
  logo_url: string | null;
  accent_color: string;
  language: KioskLanguage;
  /** Languages the customer can switch to; the first is the default. */
  customer_languages: KioskLanguage[];
  allow_deferred_contact: boolean;
  success_screen_seconds: number;
  /** Products per row on a tablet; 0 = automatic. */
  grid_columns: number;
  show_prices: boolean;
  price_mode: KioskPriceMode;
  require_email: boolean;
  show_availability: boolean;
  inactivity_timeout_seconds: number;
}

/** A subcategory with products for the filters in use (Ustensiles › Coutelerie…). */
export interface KioskSubcategory {
  kiosk_category: KioskCategory | null;
  name: string;
  count: number;
}

export interface KioskSector {
  id: string;
  name: string;
  name_en: string | null;
  name_ar: string | null;
}

export interface KioskProduct {
  barcode: string;
  name: string;
  brand: string;
  image: string | null;
  kiosk_category: KioskCategory | null;
  price: number | null;
  available: boolean;
  featured?: boolean;
}

export interface KioskAdminProfile extends KioskShowcaseSettings {
  id?: string;
  company_id: string;
  name: string;
  public_token?: string;
  enabled: boolean;
  greeting_title: string;
  greeting_message: string;
  logo_url: string | null;
  accent_color: string | null;
  language: KioskLanguage;
  customer_languages: KioskLanguage[];
  allow_deferred_contact: boolean;
  success_screen_seconds: number;
  grid_columns: number;
  show_prices: boolean;
  price_mode: KioskPriceMode;
  require_email: boolean;
  show_out_of_stock: boolean;
  show_availability: boolean;
  inactivity_timeout_seconds: number;
  default_assignee_id: string | null;
  visible_family_ids: string[];
  visible_brands: string[];
  featured_barcodes: string[];
  /**
   * Hide products without a photo from this kiosk. Absent from profiles
   * served before migration 20261130120000; the page then treats it as off.
   */
  only_with_images: boolean;
  /**
   * Hide products without a business sector from this kiosk. Absent from
   * profiles served before migration 20261212120000; the page then treats it
   * as off (the kiosk shows every product until the migration is run).
   */
  only_with_sectors: boolean;
  /**
   * The website that sends requests through this link; empty for a showroom
   * tablet. Absent before migration 20261224120000.
   */
  website?: string | null;
  /** The website's kitchen planner; null = set in WordPress. Absent before migration 20261228150000. */
  planner?: KioskPlannerSettings | null;
  company?: { name: string };
}

export interface KioskPlannerSettings {
  open: boolean;
  /** The client receives the plan by email; otherwise a request code and a WhatsApp link. */
  doc: boolean;
  wa: string;
  max: number;
}

export interface KioskCompanyOption {
  id: string;
  name: string;
  logo_url?: string | null;
  accent_color?: string | null;
}

export interface KioskUserOption {
  id: string;
  username: string;
  custom_seller_name: string | null;
  company_id: string | null;
  can_create_quote: boolean;
  new_role: string | null;
}

export interface KioskRequestItem {
  id?: string;
  product_barcode: string;
  product_name: string;
  product_brand: string;
  product_image: string | null;
  quantity: number;
  unit_price: number;
  customer_unit_price?: number | null;
  price_mode: KioskPriceMode;
  subtotal: number;
  sort_order?: number;
}

/** A product the client added that isn't in the catalogue; no price until staff set one. */
export interface KioskCustomItem {
  id?: string;
  name: string;
  width_cm: number | null;
  depth_cm: number | null;
  height_cm: number | null;
  floor_name: string;
  zone: '' | 'k' | 's';
  quantity: number;
  unit_price: number | null;
}

/** Plan sent by a website's kitchen configurator. Surfaces in m². */
export interface KioskPlanDetails {
  url: string | null;
  source: string;
  floors: Array<{ name: string; kitchen: number; dining: number }>;
  placements: Array<{ barcode: string; floor: number; zone: 'k' | 's'; quantity: number }>;
}

/** A product offered by the websites' configurator, as edited in Stocky. */
export interface ConfiguratorOption {
  /** Empty for a product just added: the server gives it one. */
  id: string;
  ref: string;
  n: string;
  w: number;
  d: number;
  h: number;
  src: string;
  on: boolean;
  stk?: 'ok' | 'missing';
  sn?: string;
}

export interface ConfiguratorNeed {
  id: string;
  n: string;
  z: string;
  m: string;
  f: string;
  /** One letter per business type: E essential, O optional, - not offered. */
  sec: string;
  opts: ConfiguratorOption[];
}

export interface ConfiguratorCatalogue {
  needs: ConfiguratorNeed[];
  /** 0 = no list saved yet. */
  version: number;
  updated_by: string | null;
  updated_source: string;
  updated_at: string | null;
}

/** Requests of the showroom kiosks, or those sent by the websites. */
export type KioskChannel = 'kiosk' | 'website';

export interface KioskRequestSummary {
  id: string;
  request_number: string;
  kiosk_profile_id: string;
  company_id: string;
  assigned_company_id: string;
  assigned_user_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  contact_details_pending: boolean;
  status: KioskRequestStatus;
  total_amount: number;
  quote_id: string | null;
  submitted_at: string;
  created_at: string;
  kiosk_profile?: { name: string; require_email?: boolean; website?: string | null };
  /** The salesperson who drew the plan in Stocky; empty for a client's own request. */
  planner_author?: string | null;
  /** Set when a website's configurator sent a plan. */
  plan_details?: KioskPlanDetails | null;
  assigned_company?: { name: string };
  assigned_user?: { username: string; custom_seller_name: string | null } | null;
  kiosk_request_items?: Array<{ count: number }>;
}

export interface KioskRequestDetail extends KioskRequestSummary {
  customer_note: string | null;
  internal_notes: string | null;
  original_submission: Record<string, unknown>;
  items: KioskRequestItem[];
  /** Absent from a kiosk function that doesn't know the configurator yet. */
  custom_items?: KioskCustomItem[];
  events: Array<{
    id: string;
    event_type: string;
    actor_name: string | null;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

/** What staff see on a product in the kiosk's sales mode. */
export interface KioskAgentProductInfo {
  barcode: string;
  retail_price: number;
  reseller_price: number;
  stock: number;
}

export interface KioskAdminProduct {
  barcode: string;
  name: string;
  brand: string;
  image: string | null;
  retail_price: number;
  reseller_price: number;
}

/**
 * Without internet, the answer comes from this device (kioskOffline.ts).
 * A visitor's own browser keeps no copy, so its error stands.
 */
async function orOffline<T>(server: () => Promise<T>, copy: (offline: typeof import('./kioskOffline')) => Promise<T | undefined>): Promise<T> {
  const kept = async () => {
    try { return await copy(await import('./kioskOffline')); } catch { return undefined; }
  };
  if (!navigator.onLine) {
    const found = await kept();
    if (found !== undefined) return found;
  }
  try {
    return await server();
  } catch (error) {
    const unreachable = error instanceof KioskRequestError ? error.status === null : isNetworkError(error);
    const found = unreachable ? await kept() : undefined;
    if (found === undefined) throw error;
    return found;
  }
}

/** Names a request made by a device that can keep it: sent twice, it is created once. */
export interface OfflineRef {
  ref: string;
  /** When it was taken, for one sent later. */
  savedAt?: string;
}
const offlineFields = (offline?: OfflineRef) => (offline ? { offline_ref: offline.ref, ...(offline.savedAt ? { saved_at: offline.savedAt } : {}) } : {});

async function invoke<T>(body: Record<string, unknown>, staff = false): Promise<T> {
  const payload = staff ? { ...body, session_token: getToken() } : body;
  if (staff && !payload.session_token) throw new Error('Reconnectez-vous pour accéder aux demandes kiosque.');
  const { data, error } = await supabase.functions.invoke(FUNCTION_NAME, { body: payload });
  if (error) {
    const failure = await describeEdgeError(error, FUNCTION_NAME);
    console.error(`[edge:${FUNCTION_NAME}] status=${failure.status ?? '?'} — ${failure.serverMessage ?? failure.message}`);
    throw new KioskRequestError(failure.message, failure.status, failure.serverMessage, failure.retryAfter);
  }
  if (data?.error) throw new KioskRequestError(data.error, 200, data.error);
  return data as T;
}

export class KioskService {
  static imageUrl(image: string | null): string | null {
    // A blank name ('', '  ') is no photo: the placeholder is shown.
    if (!image || !kioskHasImage(image)) return null;
    if (!image.includes('/')) return `${import.meta.env.BASE_URL || '/'}catalogue-images/${image}`;
    return supabase.storage.from('product-photos').getPublicUrl(image).data.publicUrl;
  }

  static publicUrl(token: string): string {
    const base = new URL(import.meta.env.BASE_URL || '/', window.location.origin);
    return new URL(`kiosk/${token}`, base).toString();
  }

  /** Link that installs this kiosk as a full-screen app on a tablet. */
  static installUrl(token: string): string {
    return `${KioskService.publicUrl(token)}/install`;
  }

  static async loadPublic(token: string): Promise<{ profile: KioskPublicProfile; brands: string[]; sectors?: KioskSector[]; brand_series?: Record<string, string[]> }> {
    return orOffline(() => invoke({ action: 'public_profile', token }), offline => offline.offlineKiosk(token));
  }

  /** Brands (and their series) that still have products for these filters. */
  static async listPublicBrands(token: string, options: {
    search?: string;
    category?: KioskCategory | null;
    onlyAvailable?: boolean;
    featuredOnly?: boolean;
    sector?: string | null;
  } = {}): Promise<{ brands: string[]; brand_series: Record<string, string[]>; subcategories?: KioskSubcategory[] }> {
    return orOffline(() => invoke({
      action: 'public_brands', token,
      search: options.search || '', category: options.category || null,
      only_available: options.onlyAvailable === true, featured_only: options.featuredOnly === true,
      sector: options.sector || null,
    }), offline => offline.offlineBrands(token, options));
  }

  static async listPublicProducts(token: string, options: {
    search?: string;
    category?: KioskCategory | null;
    brand?: string | null;
    onlyAvailable?: boolean;
    featuredOnly?: boolean;
    sector?: string | null;
    series?: string | null;
    subcategory?: string | null;
    sort?: KioskSort;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{ products: KioskProduct[]; total: number; page: number; page_size: number }> {
    return orOffline(() => invoke({
      action: 'public_catalog', token,
      search: options.search || '', category: options.category || null,
      brand: options.brand || null, only_available: options.onlyAvailable === true,
      featured_only: options.featuredOnly === true,
      sector: options.sector || null,
      // Sent only when used, like the sector, for older kiosk functions.
      ...(options.series ? { series: options.series } : {}),
      ...(options.subcategory ? { subcategory: options.subcategory } : {}),
      ...(options.sort && options.sort !== 'relevance' ? { sort: options.sort } : {}),
      page: options.page || 0, page_size: options.pageSize || 30,
    }), offline => offline.offlineCatalog(token, options));
  }

  /**
   * Every image of a product, main image first. Falls back to the main image
   * alone when the kiosk function has not been redeployed with this action.
   */
  static async productImages(token: string, barcode: string, main: string | null): Promise<string[]> {
    const fallback = main && kioskHasImage(main) ? [main] : [];
    try {
      const result = await invoke<{ images?: unknown }>({ action: 'public_product_images', token, barcode });
      const images = Array.isArray(result?.images) ? result.images.filter((image): image is string => typeof image === 'string' && kioskHasImage(image)) : [];
      return images.length ? images : fallback;
    } catch {
      try {
        const kept = await (await import('./kioskOffline')).offlineProductImages(token, barcode, fallback[0] ?? null);
        return kept.length ? kept : fallback;
      } catch { return fallback; }
    }
  }

  /** One page of everything this kiosk shows, for a tablet to keep (kioskDeviceCopy.ts). */
  static async snapshot(token: string, options: { version?: string; after?: string }): Promise<KioskSnapshotPage> {
    return invoke({ action: 'public_snapshot', token, ...options });
  }

  static async submit(token: string, customer: {
    name: string;
    phone: string;
    email?: string;
    note?: string;
  }, items: Array<{ barcode: string; quantity: number }>, deferContact = false, offline?: OfflineRef): Promise<{ request_id: string; request_number: string }> {
    return invoke({ action: 'public_submit', token, customer, items, defer_contact: deferContact, ...offlineFields(offline) });
  }

  /** Sales mode: stock and both prices of catalogue products, for staff only. */
  static async agentProductInfo(barcodes: string[]): Promise<KioskAgentProductInfo[]> {
    if (!barcodes.length) return [];
    return orOffline(async () => (
      (await invoke<{ products: KioskAgentProductInfo[] }>({ action: 'agent_product_info', barcodes: barcodes.slice(0, 100) }, true)).products || []
    ), offline => offline.offlineProductInfo(barcodes));
  }

  /**
   * Sales mode: send a request taken by a staff member with a client. It is
   * assigned to them at once; with `convert`, it also becomes a quote.
   */
  static async agentSubmit(token: string, customer: { name: string; phone: string; email?: string; note?: string },
    items: Array<{ barcode: string; quantity: number }>,
    options: { deferContact?: boolean; clientId?: string | null; convert?: boolean; offline?: OfflineRef } = {},
  ): Promise<{ request_id: string; request_number: string; quote: { quote_id: string; quote_number: string } | null }> {
    return invoke({
      action: 'agent_submit', token, customer, items,
      defer_contact: options.deferContact === true,
      client_id: options.clientId || null,
      convert: options.convert === true,
      ...offlineFields(options.offline),
    }, true);
  }

  static async adminBootstrap(): Promise<{
    profiles: KioskAdminProfile[];
    companies: KioskCompanyOption[];
    users: KioskUserOption[];
    permissions: { can_manage_profiles: boolean; can_assign_requests: boolean; is_superadmin: boolean };
  }> {
    return invoke({ action: 'admin_bootstrap' }, true);
  }

  static async companyOptions(companyId: string): Promise<{ brands: string[] }> {
    return invoke({ action: 'admin_company_options', company_id: companyId }, true);
  }

  static async saveProfile(profile: KioskAdminProfile): Promise<KioskAdminProfile> {
    const result = await invoke<{ profile: KioskAdminProfile }>({ action: 'admin_save_profile', profile }, true);
    const saved = result.profile;
    // A server without the showcase saves the rest and silently drops it.
    // Say so, instead of the switch quietly turning itself off.
    if (profile.showcase_enabled && saved && saved.showcase_enabled !== true) {
      throw new Error(!('showcase_enabled' in saved)
        ? 'Les autres réglages sont enregistrés, mais pas la vitrine : la base de données n’a pas encore ses colonnes. Exécutez la migration 20261028120000_kiosk_showcase.sql dans Supabase, puis déployez la fonction kiosk (GitHub → Actions → Deploy Supabase functions → kiosk).'
        : 'Les autres réglages sont enregistrés, mais pas la vitrine : la fonction kiosk déployée sur Supabase est une ancienne version. Déployez-la (GitHub → Actions → Deploy Supabase functions → kiosk), puis enregistrez à nouveau.');
    }
    // Same for "only products with a photo".
    if (profile.only_with_images && saved && saved.only_with_images !== true) {
      throw new Error(!('only_with_images' in saved)
        ? 'Les autres réglages sont enregistrés, mais pas « produits avec photo » : la base de données n’a pas encore ce réglage. Exécutez la migration 20261130120000_kiosk_only_with_images.sql dans Supabase, puis déployez la fonction kiosk.'
        : 'Les autres réglages sont enregistrés, mais pas « produits avec photo » : la fonction kiosk déployée sur Supabase est une ancienne version. Déployez-la, puis enregistrez à nouveau.');
    }
    // Same for "only products with a sector".
    if (profile.only_with_sectors && saved && saved.only_with_sectors !== true) {
      throw new Error(!('only_with_sectors' in saved)
        ? 'Les autres réglages sont enregistrés, mais pas « produits avec secteur » : la base de données n’a pas encore ce réglage. Exécutez la migration 20261212120000_kiosk_only_with_sectors.sql dans Supabase, puis déployez la fonction kiosk.'
        : 'Les autres réglages sont enregistrés, mais pas « produits avec secteur » : la fonction kiosk déployée sur Supabase est une ancienne version. Déployez-la, puis enregistrez à nouveau.');
    }
    return saved;
  }

  /**
   * Products without a photo in the catalogue of the kiosk being edited
   * (its brands and out-of-stock rule as set in the form). null when it
   * cannot be counted yet (kiosk function or database not updated), so the
   * settings page simply shows no count.
   */
  static async missingImageCount(companyId: string, visibleBrands: string[], showOutOfStock: boolean, onlyWithSectors: boolean): Promise<number | null> {
    try {
      const result = await invoke<{ missing: number | null }>({
        action: 'admin_missing_images', company_id: companyId,
        visible_brands: visibleBrands, show_out_of_stock: showOutOfStock, only_with_sectors: onlyWithSectors,
      }, true);
      return typeof result?.missing === 'number' ? result.missing : null;
    } catch {
      return null;
    }
  }

  static async featuredProducts(barcodes: string[]): Promise<Array<Pick<KioskAdminProduct, 'barcode' | 'name' | 'brand' | 'image'> & { sector_ids?: string[] | null }>> {
    if (!barcodes.length) return [];
    const result = await invoke<{ products: Array<Pick<KioskAdminProduct, 'barcode' | 'name' | 'brand' | 'image'> & { sector_ids?: string[] | null }> }>({
      action: 'admin_featured_products', barcodes,
    }, true);
    return result.products;
  }

  /** Store a kiosk logo next to the product photos and return its public URL. */
  static async uploadLogo(companyId: string, file: File): Promise<string> {
    if (!KIOSK_LOGO_TYPES.includes(file.type)) throw new Error('Format accepté : PNG, JPG, WEBP ou SVG.');
    if (file.size > KIOSK_LOGO_MAX_BYTES) throw new Error('Logo trop volumineux (2 Mo maximum).');
    const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
    const path = `${companyId}/kiosk/logo-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
    const { error } = await supabase.storage.from('product-photos').upload(path, file, { upsert: false, contentType: file.type });
    if (error) throw error;
    return supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl;
  }

  /** Upload a showcase image or video; returns its public address. */
  static async uploadShowcaseMedia(companyId: string, file: File): Promise<{ url: string; type: KioskShowcaseSlide['media_type'] }> {
    const video = SHOWCASE_VIDEO_TYPES.includes(file.type);
    if (!video && !SHOWCASE_IMAGE_TYPES.includes(file.type)) throw new Error('Format accepté : JPG, PNG, WEBP, MP4 ou WEBM.');
    if (file.size > (video ? SHOWCASE_VIDEO_MAX_BYTES : SHOWCASE_IMAGE_MAX_BYTES)) {
      throw new Error(video ? 'Vidéo trop volumineuse (50 Mo maximum).' : 'Image trop volumineuse (8 Mo maximum).');
    }
    const extension = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || (video ? 'mp4' : 'jpg');
    const path = `${companyId}/kiosk/showcase-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${extension}`;
    const { error } = await supabase.storage.from('product-photos').upload(path, file, { upsert: false, contentType: file.type });
    if (error) throw error;
    return { url: supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl, type: video ? 'video' : 'image' };
  }

  static async rotateToken(profileId: string): Promise<string> {
    const result = await invoke<{ profile: { public_token: string } }>({ action: 'admin_rotate_token', profile_id: profileId }, true);
    return result.profile.public_token;
  }

  static async listRequests(options: {
    search?: string;
    status?: KioskRequestStatus | 'all';
    channel?: KioskChannel;
    /** One website only, or 'team' for the plans drawn in Stocky. */
    website?: string | null;
    page?: number;
    pageSize?: number;
  } = {}): Promise<{ requests: KioskRequestSummary[]; total: number; page: number; page_size: number; channel?: KioskChannel | null }> {
    return invoke({
      action: 'admin_list_requests', ...(options.channel ? { channel: options.channel, website: options.website || null } : {}), search: options.search || '', status: options.status || 'all',
      page: options.page || 0, page_size: options.pageSize || 50,
    }, true);
  }

  static async getRequest(requestId: string): Promise<KioskRequestDetail> {
    const result = await invoke<{ request: KioskRequestDetail }>({ action: 'admin_get_request', request_id: requestId }, true);
    return result.request;
  }

  static async updateRequest(requestId: string, request: Partial<KioskRequestDetail> & { items: KioskRequestItem[] }): Promise<void> {
    await invoke({ action: 'admin_update_request', request_id: requestId, request }, true);
  }

  static async searchProducts(companyId: string, search: string): Promise<KioskAdminProduct[]> {
    const result = await invoke<{ products: KioskAdminProduct[] }>({
      action: 'admin_product_search', company_id: companyId, search,
    }, true);
    return result.products;
  }

  static async convertRequest(requestId: string): Promise<{ quote_id: string; quote_number: string }> {
    const result = await invoke<{ quote: { quote_id: string; quote_number: string } }>({
      action: 'admin_convert_request', request_id: requestId,
    }, true);
    return result.quote;
  }

  static async configurator(): Promise<ConfiguratorCatalogue> {
    return invoke<ConfiguratorCatalogue>({ action: 'admin_configurator' }, true);
  }

  static async saveConfigurator(needs: ConfiguratorNeed[], baseVersion: number): Promise<ConfiguratorCatalogue> {
    return invoke<ConfiguratorCatalogue>({ action: 'admin_configurator_save', needs, base_version: baseVersion }, true);
  }
}
