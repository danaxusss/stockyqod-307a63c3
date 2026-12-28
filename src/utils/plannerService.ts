import { supabase } from './supabaseClient';
import { getToken } from './session';
import { describeEdgeError } from './edgeError';

const FUNCTION_NAME = 'planner';

/** Printed on the walls, the pictures and the document: always the plan's own company. */
export interface PlannerBrand { n: string; site: string; tel: string; logo: string }
export interface PlannerCompany { id: string; name: string; brand: PlannerBrand }
export interface PlannerCustomer { name: string; phone: string; email: string; city: string; note: string }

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
export interface PlannerRequest { id: string; request_number: string; quoted: boolean }
export interface PlannerCatalogue { needs: unknown[]; ai: string }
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
  save: (input: { id?: string; version?: number; companyId: string; name: string; customer: PlannerCustomer; state: string; plan: unknown }) =>
    invoke<PlannerSaved>({
      action: 'save', id: input.id, version: input.version, company_id: input.companyId,
      name: input.name, customer: input.customer, state: input.state, plan: input.plan,
      site: window.location.origin,
    }),
  remove: (id: string) => invoke<{ success: boolean }>({ action: 'delete', id }),
  publicPlan: (key: string) => invoke<{ brand: PlannerBrand; plan: unknown }>({ action: 'public_plan', key }, false),
};
