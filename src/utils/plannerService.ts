import { supabase } from './supabaseClient';
import { getToken } from './session';
import { describeEdgeError } from './edgeError';
import type { ConfiguratorNeed, CustomItem } from '../../supabase/functions/_shared/configurator';
import type { PlanPrices } from '../../supabase/functions/_shared/planner';

const FUNCTION_NAME = 'planner';

/** Printed on the walls, the pictures and the document: always the plan's own company. */
export interface PlannerBrand { n: string; site: string; tel: string; logo: string }
export interface PlannerCompany { id: string; name: string; brand: PlannerBrand }
export interface PlannerCustomer {
  name: string; phone: string; email: string; city: string; note: string;
  /** Their card in Stocky's client base; '' when typed by hand. */
  client_id: string;
  /** From here on, for the team only: never sent to the client. Dates are "YYYY-MM-DD" or ''. */
  budget: number | null; opening: string; follow_up: string; private_note: string;
}

export interface PlannerPlan {
  id: string;
  public_key: string;
  company_id: string;
  request_id: string | null;
  /** The website it came from; null for a plan drawn in Stocky. */
  source: string | null;
  name: string;
  customer: Partial<PlannerCustomer>;
  summary: string;
  version: number;
  updated_at: string;
}
export interface PlannerPlanRow extends PlannerPlan {
  company?: { name: string } | null;
  author?: { username: string; custom_seller_name: string | null } | null;
  request?: { request_number: string; status: string } | null;
}
/** `state` is the planner's own copy; a plan just sent by a website only has its `view`. */
export interface PlannerPlanDetail extends PlannerPlan { state: string | null; view: unknown }
export interface PlannerProduct { ref: string; name: string; price: number; stock: number }
export interface PlannerRequestItem { barcode: string; name: string; quantity: number; unit_price: number }
export interface PlannerRequest {
  id: string; request_number: string; quoted: boolean;
  /** Only for staff who make quotes. `sent` is what the plan gave at its last save. */
  quote_id?: string | null;
  items?: PlannerRequestItem[];
  custom?: CustomItem[];
  sent?: { items?: Array<{ barcode: string; quantity: number }>; custom?: CustomItem[] };
}
/** `products`, by option id, stays out of the planner's own page; null when the user makes no quotes. */
export interface PlannerCatalogue {
  needs: Array<Omit<ConfiguratorNeed, 'opts'> & { opts: Array<{ id: string; n: string; w: number; d: number; h: number }> }>;
  products?: Record<string, PlannerProduct> | null;
  ai: string;
}
/** `notice` says why the request did not follow the plan; empty when it did. */
export interface PlannerSaved { plan: PlannerPlan; request: PlannerRequest | null; notice: string }

export class PlannerError extends Error {
  constructor(message: string, readonly status: number | null) { super(message); }
}

async function invoke<T>(body: Record<string, unknown>, staff = true): Promise<T> {
  const payload = staff ? { ...body, session_token: getToken() } : body;
  const { data, error } = await supabase.functions.invoke(FUNCTION_NAME, { body: payload });
  if (error) {
    const failure = await describeEdgeError(error, FUNCTION_NAME);
    throw new PlannerError(failure.serverMessage || failure.message, failure.status);
  }
  return data as T;
}

export const PlannerService = {
  companies: () => invoke<{ companies: PlannerCompany[]; own: string | null }>({ action: 'companies' }),
  catalogue: (companyId: string) => invoke<PlannerCatalogue>({ action: 'catalogue', company_id: companyId }),
  list: async () => (await invoke<{ plans: PlannerPlanRow[] }>({ action: 'list' })).plans,
  get: (ref: { id?: string; requestId?: string }) => invoke<{ plan: PlannerPlanDetail; request: PlannerRequest | null }>({ action: 'get', id: ref.id, request_id: ref.requestId }),
  /** Saves the plan and its request in "Demandes en ligne". */
  save: (input: { id?: string; version?: number; companyId: string; name: string; customer: PlannerCustomer; state: string; plan: unknown; prices: PlanPrices }) =>
    invoke<PlannerSaved>({
      action: 'save', id: input.id, version: input.version, company_id: input.companyId,
      name: input.name, customer: input.customer, state: input.state, plan: input.plan, prices: input.prices,
      site: window.location.origin,
    }),
  /** The quote of a plan just saved. */
  quote: (id: string) => invoke<{ quote_id: string }>({ action: 'quote', id }),
  remove: (id: string) => invoke<{ success: boolean }>({ action: 'delete', id }),
  publicPlan: (key: string) => invoke<{ brand: PlannerBrand; plan: unknown }>({ action: 'public_plan', key }, false),
};
