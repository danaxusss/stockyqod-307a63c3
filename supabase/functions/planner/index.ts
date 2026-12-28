// The kitchen planner inside Stocky: plans drawn by the sales team, plans sent
// by the websites, the page a client opens from the link, and the request made
// from a plan. Table: planner_plans (migration 20261228150000).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, corsHeaders, guard, json, rateLimit } from "../_shared/security.ts";
import { verifySessionLive } from "../_shared/session.ts";
import {
  canAccessRequest, canUseAgentMode, canUseCompany, convertRequest, createRequest, findClient, isCompanyReviewer, isValidEmail, isValidPhone,
  loadConfigurator, missingConfigurator, saveConfiguratorExtras, text, totalStock, UUID_RE, withStockyState,
  type StaffUser,
} from "../_shared/kioskRequests.ts";
import { lineKey, mergeLines, planAnswers, type PlanPrices, planSummary, productKey, readPlan, type ReadPlan, readPrices } from "../_shared/planner.ts";
import type { CustomItem, PlanDetails } from "../_shared/configurator.ts";

type Row = Record<string, unknown>;
/** From `budget` on, for the team only: never in the request, the quote or the client's page. */
type Customer = {
  name: string; phone: string; email: string; city: string; note: string; client_id: string;
  budget: number | null; opening: string; follow_up: string; private_note: string;
};

const COMPANY_FIELDS = "id, name, logo_url, phone, phone2, email, website";
const PLAN_FIELDS = "id, public_key, company_id, request_id, created_by, source, name, customer, summary, version, created_at, updated_at";

/** Database not yet updated with the planner migration. */
function missingPlanner(error: { code?: string; message?: string } | null): boolean {
  return !!error && ["PGRST204", "PGRST205", "42P01", "42703"].includes(error.code || "") && /planner/.test(error.message || "");
}

/** What the planner prints on the walls, the pictures and the document. */
function brandOf(company: Row | null) {
  return {
    n: text(company?.name, 80),
    site: text(company?.website, 120).replace(/^https?:\/\//i, "").replace(/\/+$/, ""),
    tel: text(company?.phone, 40) || text(company?.phone2, 40),
    logo: text(company?.logo_url, 1000),
  };
}

function readCustomer(value: unknown): Customer {
  const c = (value && typeof value === "object" ? value : {}) as Row;
  const day = (date: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(text(date, 10)) ? text(date, 10) : "");
  const budget = Math.round(Number(c.budget));
  return {
    name: text(c.name, 120), phone: text(c.phone, 40), email: text(c.email, 160), city: text(c.city, 60), note: text(c.note, 300),
    client_id: UUID_RE.test(text(c.client_id, 80)) ? text(c.client_id, 80) : "",
    budget: budget > 0 && budget <= 1_000_000_000 ? budget : null,
    opening: day(c.opening), follow_up: day(c.follow_up), private_note: text(c.private_note, 1000),
  };
}

/** Own plans; a reviewer also sees those of the company. */
function canOpenPlan(staff: StaffUser, plan: Row, request: Row | null): boolean {
  if (staff.is_superadmin || (plan.created_by && plan.created_by === staff.id)) return true;
  if (isCompanyReviewer(staff) && plan.company_id === staff.company_id) return true;
  return !!request && canAccessRequest(staff, request);
}

/** The link used for a company's requests: its website when it has one, else the kiosk that hides the fewest products. */
// deno-lint-ignore no-explicit-any
async function companyProfile(supabase: any, companyId: string): Promise<Row | null> {
  const { data, error } = await supabase.from("kiosk_profiles").select("*")
    .eq("company_id", companyId).eq("enabled", true).order("created_at");
  if (error) throw error;
  const filters = (p: Row) => Number(!!p.only_with_sectors) + Number(!!p.only_with_images) + Number(!p.show_out_of_stock) + Number(!!(p.visible_brands as string[] | null)?.length);
  const rank = (p: Row) => (p.website ? 0 : 10) + filters(p);
  return ((data || []) as Row[]).sort((a, b) => rank(a) - rank(b))[0] || null;
}

// deno-lint-ignore no-explicit-any
async function requestOf(supabase: any, id: unknown): Promise<Row | null> {
  if (!id) return null;
  const { data, error } = await supabase.from("kiosk_requests").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data;
}

/** The request as the planner shows it. Prices only for staff who make quotes. */
// deno-lint-ignore no-explicit-any
async function requestView(supabase: any, staff: StaffUser, request: Row | null, sent: unknown) {
  if (!request) return null;
  const view = { id: request.id, request_number: request.request_number, quoted: !!request.quote_id };
  if (!canUseAgentMode(staff)) return view;
  const [items, custom] = await Promise.all([
    supabase.from("kiosk_request_items").select("product_barcode, product_name, quantity, unit_price").eq("request_id", request.id).order("sort_order"),
    supabase.from("kiosk_request_custom_items").select("name, width_cm, depth_cm, height_cm, floor_name, zone, quantity, unit_price").eq("request_id", request.id).order("sort_order"),
  ]);
  if (items.error) throw items.error;
  if (custom.error) throw custom.error;
  return {
    ...view, quote_id: request.quote_id || null, sent: sent || {}, custom: custom.data || [],
    items: (items.data || []).map((row: Row) => ({
      barcode: row.product_barcode, name: row.product_name, quantity: Number(row.quantity), unit_price: Number(row.unit_price) || 0,
    })),
  };
}

/** Reference, price and stock of each product the planner offers. */
// deno-lint-ignore no-explicit-any
async function productFacts(supabase: any, options: Array<{ id: string; ref: string; sn: string }>, reseller: boolean) {
  const refs = [...new Set(options.map(option => option.ref))];
  const found = new Map<string, Row>();
  for (let start = 0; start < refs.length; start += 100) {
    const { data, error } = await supabase.from("products").select("barcode, price, reseller_price, stock_levels").in("barcode", refs.slice(start, start + 100));
    if (error) throw error;
    for (const row of data || []) found.set(String(row.barcode), row);
  }
  return Object.fromEntries(options.map(({ id, ref, sn }) => {
    const row = found.get(ref);
    return [id, { ref, name: sn, price: Number(reseller ? row?.reseller_price : row?.price) || 0, stock: totalStock(row?.stock_levels) }];
  }));
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "POST required" }, 405);
  if (Number(req.headers.get("content-length") || 0) > 900_000) return json(req, { error: "Plan trop volumineux" }, 413);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const ip = clientIp(req);

  try {
    const body = await req.json();
    const action = text(body?.action, 50);

    // ── The client's page ──────────────────────────────────────────────────
    if (action === "public_plan") {
      const blocked = await guard(req, [{ bucket: "planner:public:ip", id: ip, max: 300, window: 60 * 60 }]);
      if (blocked) return blocked;
      const key = text(body.key, 80);
      if (!UUID_RE.test(key)) return json(req, { error: "Plan introuvable" }, 404);
      const { data, error } = await supabase.from("planner_plans")
        .select(`view, company:companies(${COMPANY_FIELDS}), request:kiosk_requests(request_number)`).eq("public_key", key).maybeSingle();
      if (error) throw error;
      if (!data) return json(req, { error: "Plan introuvable" }, 404);
      return json(req, { brand: brandOf(data.company), plan: { ...data.view, number: data.request?.request_number || "" } });
    }

    // ── The sales team ─────────────────────────────────────────────────────
    const live = await verifySessionLive(supabase, body.session_token);
    if (!live) {
      const verdict = await rateLimit("planner:authfail", ip, 10, 15 * 60, true);
      return json(req, { error: verdict.allowed ? "Authentication required" : "Too many attempts" }, verdict.allowed ? 401 : 429);
    }
    const staff = live.user as StaffUser;
    const actorName = text(staff.custom_seller_name, 120) || staff.username;
    const blocked = await guard(req, [{ bucket: "planner:user", id: staff.id, max: 1200, window: 60 * 60 }]);
    if (blocked) return blocked;
    if (!(await canUsePlanner(supabase, staff))) {
      return json(req, { error: "Votre compte n’a pas accès au planificateur. Demandez-le à l’administrateur.", code: "no_access" }, 403);
    }

    if (action === "companies") {
      let query = supabase.from("companies").select(COMPANY_FIELDS).order("name");
      if (!staff.is_superadmin) {
        if (!staff.company_id) return json(req, { error: "No company assigned" }, 403);
        query = query.eq("id", staff.company_id);
      }
      const { data, error } = await query;
      if (error) throw error;
      return json(req, {
        companies: (data || []).map((company: Row) => ({ id: company.id, name: company.name, brand: brandOf(company) })),
        own: staff.company_id || null,
      });
    }

    if (action === "catalogue") {
      const companyId = text(body.company_id, 80);
      if (!UUID_RE.test(companyId) || !canUseCompany(staff, companyId)) return json(req, { error: "Company access denied" }, 403);
      // Only what a request of this company may contain.
      const [stored, profile] = await Promise.all([loadConfigurator(supabase), companyProfile(supabase, companyId)]);
      const needs = await withStockyState(supabase, stored.needs, profile);
      // Reading a client's plan with AI goes through a website's planner, which holds the key and the daily limit.
      let site = profile?.website;
      if (!site) {
        const { data } = await supabase.from("kiosk_profiles").select("website").eq("enabled", true).not("website", "is", null).order("created_at").limit(1);
        site = data?.[0]?.website;
      }
      const offered = needs.flatMap(need => need.opts.filter(o => o.on && o.stk === "ok"));
      return json(req, {
        // Kept by Stocky's page, never given to the planner that a client may look at.
        products: canUseAgentMode(staff) ? await productFacts(supabase, offered, profile?.price_mode === "reseller") : null,
        ai: site ? `https://${site}/wp-json/cgk/v1/lire` : "",
        needs: needs.map(({ opts, ...need }) => ({
          ...need, opts: opts.filter(o => o.on && o.stk === "ok").map(o => ({ id: o.id, n: o.n, w: o.w, d: o.d, h: o.h })),
        })).filter(need => need.opts.length),
      });
    }

    if (action === "list") {
      let query = supabase.from("planner_plans")
        .select(`${PLAN_FIELDS}, company:companies(name), author:app_users(username, custom_seller_name), request:kiosk_requests(request_number, status)`)
        .order("updated_at", { ascending: false }).limit(200);
      if (!staff.is_superadmin) {
        query = isCompanyReviewer(staff) && staff.company_id
          ? query.or(`company_id.eq.${staff.company_id},created_by.eq.${staff.id}`)
          : query.eq("created_by", staff.id);
      }
      const { data, error } = await query;
      if (error) throw error;
      return json(req, { plans: data || [] });
    }

    // ── One plan ───────────────────────────────────────────────────────────
    const planId = text(body.id, 80);
    const requestId = text(body.request_id, 80);
    let plan: Row | null = null;
    let request: Row | null = null;
    if (planId || requestId) {
      if (!UUID_RE.test(planId || requestId)) return json(req, { error: "Plan introuvable" }, 404);
      const { data, error } = await supabase.from("planner_plans").select("*").eq(planId ? "id" : "request_id", planId || requestId).maybeSingle();
      if (error) throw error;
      plan = data;
      request = await requestOf(supabase, plan?.request_id || (planId ? null : requestId));
      if (plan ? !canOpenPlan(staff, plan, request) : !request || !canAccessRequest(staff, request)) return json(req, { error: "Plan introuvable" }, 404);
      if (!plan) return json(req, { error: "Le plan de cette demande n’est pas dans Stocky : ouvrez-le avec son lien.", code: "no_plan" }, 404);
    }

    if (action === "get" && plan) {
      return json(req, { plan, request: await requestView(supabase, staff, request, plan.sent) });
    }

    // The plan is saved just before: its request holds the products and prices.
    if (action === "quote" && plan) {
      if (!canUseAgentMode(staff)) return json(req, { error: "Votre compte ne peut pas créer de devis." }, 403);
      if (!request) return json(req, { error: "Enregistrez d’abord le plan." }, 409);
      if (request.quote_id) return json(req, { quote_id: request.quote_id });
      if (request.contact_details_pending) return json(req, { error: "Complétez le nom et le téléphone du client.", code: "contact" }, 409);
      const { count, error } = await supabase.from("kiosk_request_custom_items")
        .select("id", { count: "exact", head: true }).eq("request_id", request.id).is("unit_price", null);
      if (error) throw error;
      if (count) return json(req, { error: `Fixez le prix des produits hors catalogue (${count}).`, code: "prices" }, 409);
      const quote = await convertRequest(supabase, String(request.id), staff.id, actorName, await findClient(supabase, readCustomer(plan.customer).client_id));
      return json(req, quote);
    }

    if (action === "delete" && plan) {
      if (plan.request_id) return json(req, { error: "Ce plan appartient à une demande : il est gardé avec elle." }, 409);
      const { error } = await supabase.from("planner_plans").delete().eq("id", plan.id);
      if (error) throw error;
      return json(req, { success: true });
    }

    if (action === "save") {
      const companyId = text(body.company_id, 80);
      if (!UUID_RE.test(companyId) || (!canUseCompany(staff, companyId) && companyId !== plan?.company_id)) return json(req, { error: "Company access denied" }, 403);
      const state = typeof body.state === "string" ? body.state : "";
      if (!state || state.length > 400_000) return json(req, { error: "Plan trop volumineux" }, 413);
      const read = readPlan(body.plan, (await loadConfigurator(supabase)).needs);
      if ("error" in read) return json(req, { error: read.error }, 400);
      const customer = readCustomer(body.customer);
      const summary = planSummary(read.view, read.area);
      const row = {
        company_id: companyId, name: text(body.name, 120) || customer.name || summary, customer, summary,
        view: read.view, state, updated_at: new Date().toISOString(),
      };
      const saving = plan
        // Someone else saved it since it was opened: say so rather than erase their work.
        ? supabase.from("planner_plans").update({ ...row, version: Number(plan.version) + 1 })
          .eq("id", plan.id).eq("version", Math.floor(Number(body.version)) || 0)
        : supabase.from("planner_plans").insert({ ...row, created_by: staff.id });
      const { data: saved, error } = await saving.select(PLAN_FIELDS).maybeSingle();
      if (error) throw error;
      if (!saved) return json(req, { error: "Ce plan a été modifié entre-temps. Rouvrez-le pour voir la dernière version.", code: "conflict" }, 409);

      // Every plan has its request in "Demandes en ligne". The plan is already
      // saved: a problem here is told, and never loses it.
      let result: { request: Row | null; notice: string };
      try {
        result = await syncRequest(supabase, {
          plan: saved, before: plan, request, read, staff, actorName, site: text(body.site, 200),
          prices: canUseAgentMode(staff) ? readPrices(body.prices) : { items: {}, custom: {} },
        });
      } catch (failure) {
        console.error("request of a plan not saved:", failure);
        result = { request, notice: `La demande n’a pas pu être mise à jour : ${(failure as { message?: string })?.message || "erreur inconnue"}` };
      }
      return json(req, {
        plan: { ...saved, request_id: result.request?.id || null }, notice: result.notice,
        request: await requestView(supabase, staff, result.request, result.notice ? plan?.sent : { items: read.items, custom: read.custom }),
      });
    }

    return json(req, { error: "Invalid action" }, 400);
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    if (missingPlanner(failure) || missingConfigurator(failure)) return json(req, { error: "Le planificateur n’est pas encore installé dans la base de données.", code: "not_installed" }, 501);
    console.error("planner error:", error);
    return json(req, { error: failure?.message || "Unexpected planner error" }, 500);
  }
});

/** Chosen by a super admin in User Management; super admins always can. */
// deno-lint-ignore no-explicit-any
async function canUsePlanner(supabase: any, staff: StaffUser): Promise<boolean> {
  if (staff.is_superadmin) return true;
  const { data, error } = await supabase.from("app_users").select("can_use_planner").eq("id", staff.id).maybeSingle();
  if (error) throw error;
  return data?.can_use_planner === true;
}

type Sync = { plan: Row; before: Row | null; request: Row | null; read: ReadPlan; staff: StaffUser; actorName: string; site: string; prices: PlanPrices };

/** Creates the request of a plan just saved, or brings it up to date. */
// deno-lint-ignore no-explicit-any
async function syncRequest(supabase: any, sync: Sync): Promise<{ request: Row | null; notice: string }> {
  const { plan, read, staff, actorName, request } = sync;
  if (request?.quote_id) return { request, notice: "Le devis est déjà fait : la demande ne change plus." };
  if (!read.items.length) return { request, notice: "Ajoutez un équipement du catalogue pour que la demande suive ce plan." };
  if (read.items.length > 100) return { request, notice: "Une demande contient 100 produits différents au maximum." };
  const details: PlanDetails = {
    url: /^https:\/\/[a-z0-9.-]+$/i.test(sync.site) ? `${sync.site}/plan/${plan.public_key}` : null,
    source: text(plan.source, 100) || "Stocky", floors: read.floors, placements: read.placements,
  };
  // A new request takes Stocky's prices; those typed in the planner come right after.
  let saved = request || await newRequest(supabase, details, sync);
  if (request || Object.keys(sync.prices.items).length || Object.keys(sync.prices.custom).length) {
    saved = await updateRequest(supabase, saved, details, request ? sync : { ...sync, before: { ...plan, sent: { items: read.items, custom: read.custom } } });
  }
  const { error } = await supabase.from("planner_plans")
    .update({ request_id: saved.id, sent: { items: read.items, custom: read.custom } }).eq("id", plan.id);
  if (error) throw error;
  if (!request) {
    await supabase.from("kiosk_request_events").insert({
      request_id: saved.id, event_type: "updated", actor_user_id: staff.id, actor_name: actorName,
      details: { assigned_user_id: staff.id, planner_plan_id: plan.id },
    });
  }
  return { request: saved, notice: "" };
}

/** What the plan knows of its client and is fit for a request. */
function contactOf(value: unknown): { customer_name?: string; customer_phone?: string; customer_email?: string } {
  const c = readCustomer(value);
  return {
    ...(c.name.length >= 2 ? { customer_name: c.name } : {}),
    ...(isValidPhone(c.phone) ? { customer_phone: c.phone } : {}),
    ...(isValidEmail(c.email) ? { customer_email: c.email } : {}),
  };
}

// deno-lint-ignore no-explicit-any
async function newRequest(supabase: any, details: PlanDetails, { plan, read, staff, actorName }: Sync): Promise<Row> {
  const profile = await companyProfile(supabase, String(plan.company_id)) || await plannerProfile(supabase, String(plan.company_id));
  const customer = readCustomer(plan.customer);
  const note = [planSummary(read.view, read.area), customer.city && `Ville : ${customer.city}`, customer.note, planAnswers(read.view)].filter(Boolean).join("\n").slice(0, 500);
  // The client's details may come later: the request says so until then.
  const created = await createRequest(supabase, String(profile.id), { name: "", phone: "", email: "", note, deferContact: true, items: read.items });
  await saveConfiguratorExtras(supabase, created.request_id, details, read.custom);
  const contact = contactOf(customer);
  const { data, error } = await supabase.from("kiosk_requests").update({
    // P = drawn by the team; W and K are the clients' own requests.
    request_number: created.request_number.replace(/^[A-Z]+-/, "P-"), planner_author: actorName,
    ...contact, contact_details_pending: !contact.customer_name || !contact.customer_phone || (!!profile.require_email && !contact.customer_email),
    assigned_user_id: staff.id, status: "assigned", internal_notes: `Plan dessiné par ${actorName} dans Stocky`,
  }).eq("id", created.request_id).select("*").single();
  if (error) throw error;
  return data;
}

/** The link of a company that has neither a website nor a kiosk: a request always goes through one. */
// deno-lint-ignore no-explicit-any
async function plannerProfile(supabase: any, companyId: string): Promise<Row> {
  const { data, error } = await supabase.from("kiosk_profiles").insert({
    company_id: companyId, name: "Planificateur Stocky", enabled: true, show_prices: false,
    show_out_of_stock: true, only_with_images: false, only_with_sectors: false,
  }).select("*").single();
  if (error) throw error;
  return data;
}

/** Applies the plan's changes to a request; what the team set in it stays. */
// deno-lint-ignore no-explicit-any
async function updateRequest(supabase: any, request: Row, details: PlanDetails, { plan, before, read, staff, actorName, prices: typed }: Sync): Promise<Row> {
  const [storedItems, storedCustom, products, profile] = await Promise.all([
    supabase.from("kiosk_request_items").select("product_barcode, quantity, unit_price, price_mode").eq("request_id", request.id).order("sort_order"),
    supabase.from("kiosk_request_custom_items").select("name, width_cm, depth_cm, height_cm, floor_name, zone, quantity, unit_price").eq("request_id", request.id).order("sort_order"),
    supabase.from("products").select("barcode, price, reseller_price").in("barcode", read.items.map(item => item.barcode)),
    supabase.from("kiosk_profiles").select("price_mode").eq("id", request.kiosk_profile_id).maybeSingle(),
  ]);
  for (const result of [storedItems, storedCustom, products, profile]) if (result.error) throw result.error;
  const mode = profile.data?.price_mode === "reseller" ? "reseller" : "retail";
  const prices = new Map<string, Row>((products.data || []).map((row: Row) => [String(row.barcode), row]));
  const sent = (before?.sent || {}) as { items?: ReadPlan["items"]; custom?: CustomItem[] };

  type Item = { barcode: string; quantity: number; unit_price: number; price_mode: string };
  const oldItems: Item[] = (storedItems.data || []).map((row: Row) => ({
    barcode: String(row.product_barcode), quantity: Number(row.quantity), unit_price: Number(row.unit_price) || 0, price_mode: String(row.price_mode || mode),
  }));
  const drawn: Item[] = read.items.map(item => {
    const product = prices.get(item.barcode);
    return { ...item, price_mode: mode, unit_price: Number(mode === "reseller" ? product?.reseller_price : product?.price) || 0 };
  });
  const items = mergeLines(sent.items || [], drawn, oldItems, productKey)
    .map(line => ({ ...line, unit_price: typed.items[productKey(line)] ?? line.unit_price }));
  const oldCustom = (storedCustom.data || []) as CustomItem[];
  const custom = mergeLines(sent.custom || [], read.custom, oldCustom, lineKey)
    .map(line => ({ ...line, unit_price: typed.custom[lineKey(line)] ?? line.unit_price }));

  // Only what was typed in the plan since its last save.
  const [then, now] = [contactOf(before?.customer), contactOf(plan.customer)];
  const contact = Object.fromEntries(Object.entries(now).filter(([key, value]) => value !== then[key as keyof typeof then]));
  const moved = !!before && before.company_id !== plan.company_id;
  const itemsChanged = items.length > 0 && (moved || Object.keys(contact).length || JSON.stringify(items) !== JSON.stringify(oldItems));
  if (itemsChanged) {
    const next = { ...request, ...contact };
    const { error } = await supabase.rpc("update_kiosk_request", {
      p_request_id: request.id,
      p_customer_name: next.customer_name, p_customer_phone: next.customer_phone, p_customer_email: next.customer_email,
      p_customer_note: request.customer_note, p_status: request.status, p_internal_notes: request.internal_notes,
      p_assigned_company_id: moved ? plan.company_id : request.assigned_company_id,
      p_assigned_user_id: moved ? staff.id : request.assigned_user_id,
      p_items: items, p_actor_user_id: staff.id, p_actor_name: actorName,
    });
    if (error) throw error;
  }
  // Saving the products sets the total to theirs alone: these lines add their part again.
  if ((itemsChanged && custom.length) || JSON.stringify(custom) !== JSON.stringify(oldCustom)) {
    const { error } = await supabase.rpc("save_kiosk_request_custom_items", { p_request_id: request.id, p_items: custom });
    if (error) throw error;
  }
  // A website's request keeps the link its client received.
  const kept = plan.source ? (request.plan_details as PlanDetails | null)?.url : null;
  const { data, error } = await supabase.from("kiosk_requests")
    .update({ plan_details: kept ? { ...details, url: kept } : details }).eq("id", request.id).select("*").single();
  if (error) throw error;
  return data;
}
