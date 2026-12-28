// Requests and the configurator's product list, shared by the "kiosk" and
// "planner" functions: who may do what, creating a request, reading the list.

import type { ConfiguratorNeed, CustomItem, PlanDetails } from "./configurator.ts";

export type StaffUser = {
  id: string;
  username: string;
  custom_seller_name?: string | null;
  is_admin: boolean;
  is_superadmin: boolean;
  new_role?: string | null;
  company_id?: string | null;
  can_create_quote?: boolean;
};

export type KioskProfile = {
  id: string;
  company_id: string;
  public_token: string;
  enabled: boolean;
  visible_brands: string[];
  featured_barcodes: string[];
  [key: string]: unknown;
};

export const COMPANY_REVIEW_ROLES = new Set(["admin", "manager", "facturation", "senior_sales"]);
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

export function isValidPhone(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return /^\+?[0-9\s().-]{7,24}$/.test(value) && digits >= 7 && digits <= 15;
}

/** Database not yet updated with the kitchen configurator migration. */
export function missingConfigurator(error: { code?: string; message?: string } | null): boolean {
  return !!error && ["PGRST202", "PGRST204", "PGRST205", "42P01", "42703", "42883"].includes(error.code || "")
    && /configurator|custom_items|plan_details/.test(error.message || "");
}

export function isCompanyReviewer(user: StaffUser): boolean {
  return user.is_superadmin || user.is_admin || COMPANY_REVIEW_ROLES.has(user.new_role || "");
}

export function canUseCompany(user: StaffUser, companyId: string): boolean {
  return user.is_superadmin || (!!user.company_id && user.company_id === companyId);
}

export function canAccessRequest(user: StaffUser, request: Record<string, unknown>): boolean {
  if (user.is_superadmin) return true;
  if (isCompanyReviewer(user)) {
    return request.assigned_company_id === user.company_id;
  }
  return request.assigned_user_id === user.id;
}

export type Submission = {
  name: string;
  phone: string;
  email: string;
  note: string;
  deferContact: boolean;
  items: Array<{ barcode: string; quantity: number }>;
};

// deno-lint-ignore no-explicit-any
export async function createRequest(supabase: any, profileId: string, s: Submission): Promise<{ request_id: string; request_number: string }> {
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

/** Whether a kiosk shows this product: the rules of kiosk_product_search. */
export function kioskShows(kiosk: Record<string, unknown>, product: Record<string, unknown>): boolean {
  const brands = (kiosk.visible_brands || []) as string[];
  if (brands.length && !brands.includes(product.brand as string)) return false;
  if (!kiosk.show_out_of_stock && totalStock(product.stock_levels) <= 0) return false;
  if (kiosk.only_with_images && !/\S/.test(String(product.image ?? ""))) return false;
  if (kiosk.only_with_sectors && !((product.sector_ids || []) as string[]).length) return false;
  return true;
}

/**
 * What a website's configurator sends with a request: the plan, and products
 * outside the catalogue. The request itself is already saved, and its note
 * names them too, so a failure here never loses it.
 */
export async function saveConfiguratorExtras(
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

export type StoredCatalogue = { needs: ConfiguratorNeed[]; version: number; updated_by: string | null; updated_source: string; updated_at: string | null };

/** The configurator's list, or version 0 when none was saved yet. */
// deno-lint-ignore no-explicit-any
export async function loadConfigurator(supabase: any): Promise<StoredCatalogue> {
  const { data, error } = await supabase.from("configurator_catalogues")
    .select("needs, version, updated_by, updated_source, updated_at").eq("id", "main").maybeSingle();
  if (error) throw error;
  return data || { needs: [], version: 0, updated_by: null, updated_source: "", updated_at: null };
}

/** Adds to each product its name in Stocky and whether it can be offered (by this kiosk, when given). */
export async function withStockyState(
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

/** Total of a product's stock_levels ({ depot: quantity }). */
export function totalStock(levels: unknown): number {
  if (!levels || typeof levels !== "object") return 0;
  return Object.values(levels as Record<string, unknown>).reduce<number>((sum, value) => {
    const n = Number(value);
    return Number.isFinite(n) ? sum + n : sum;
  }, 0);
}

/** Sales mode of the kiosk: staff who make quotes, or review a company's requests. */
export function canUseAgentMode(user: StaffUser): boolean {
  return !!user.can_create_quote || isCompanyReviewer(user);
}

/** A client's full card, to put on a quote; null when it no longer exists. */
// deno-lint-ignore no-explicit-any
export async function findClient(supabase: any, id: string): Promise<Record<string, unknown> | null> {
  if (!UUID_RE.test(id)) return null;
  const { data, error } = await supabase.from("clients")
    .select("id, full_name, phone_number, email, address, city, ice, client_code, is_individual")
    .eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Makes the quote of a request, with the chosen client's address, ICE and code. */
export async function convertRequest(
  // deno-lint-ignore no-explicit-any
  supabase: any, requestId: string, actorId: string, actorName: string, client: Record<string, unknown> | null,
): Promise<{ quote_id: string; quote_number: string }> {
  const { data, error } = await supabase.rpc("convert_kiosk_request", {
    p_request_id: requestId, p_actor_user_id: actorId, p_actor_name: actorName,
  });
  if (error) throw error;
  const quote = Array.isArray(data) ? data[0] : data;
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
  return quote;
}
