import type { PlannerBrand } from './plannerService';

/** The page opened by the client: the plan in 2D and 3D, its document and its video. */
export const publicPlanUrl = (key: string, origin = window.location.origin) => `${origin}/plan/${key}`;

/** The message sent with the plan, signed by the plan's company. */
export function planMessage(clientName: string, brand: PlannerBrand, url: string): string {
  return [
    `Bonjour${clientName ? ` ${clientName}` : ''},`,
    `Voici le plan de votre projet, en 2D et en 3D :\n${url}`,
    [brand.n, brand.tel, brand.site].filter(Boolean).join('\n'),
  ].join('\n\n');
}

/** A plan without the floor being looked at, which isn't a change to save. */
export function planContent(state: string): string {
  try {
    const { cur: _cur, ...plan } = JSON.parse(state) as Record<string, unknown>;
    return JSON.stringify(plan);
  } catch {
    return state;
  }
}
