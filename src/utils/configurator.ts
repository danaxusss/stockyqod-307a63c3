import type { ConfiguratorNeed, ConfiguratorOption, KioskCustomItem, KioskPlanDetails, KioskRequestItem } from './kioskService';

/** Business types, in the order of the letters of ConfiguratorNeed.sec. */
export const CONFIGURATOR_SECTORS = [
  'Restaurant', 'Coffee shop', 'Hôtel', 'Pâtisserie', 'Boucherie', 'Pizzeria', 'Snack', 'Boulangerie',
];

export const ZONE_LABELS = { k: 'Cuisine', s: 'Salle' } as const;

/** Width, depth and height in cm written in a product name ("1200*700*850 mm"), or null. */
export function sizeFromName(name: string): { w: number; d: number; h: number } | null {
  const match = name.match(/(\d{2,4}(?:[.,]\d+)?)\s*(?:mm|cm)?\s*[x*×]\s*(\d{2,4}(?:[.,]\d+)?)\s*(?:mm|cm)?\s*[x*×]\s*(\d{2,4}(?:[.,]\d+)?)/i);
  if (!match) return null;
  const values = match.slice(1, 4).map(value => parseFloat(value.replace(',', '.')));
  // No kitchen equipment is over 4 m on a side: such a number is in millimetres.
  const divisor = Math.max(...values) > 400 ? 10 : 1;
  const [w, d, h] = values.map(value => Math.round(value / divisor));
  return { w, d, h };
}

export function newOption(product: { barcode: string; name: string }, need: ConfiguratorNeed): ConfiguratorOption {
  const size = sizeFromName(product.name);
  return {
    id: '', ref: product.barcode, n: need.n, ...(size || { w: 100, d: 70, h: 85 }),
    src: size ? 'Nom Stocky' : 'À saisir', on: true, stk: 'ok', sn: product.name,
  };
}

/** First reason the list can't be saved, or null. */
export function catalogueProblem(needs: ConfiguratorNeed[]): string | null {
  for (const need of needs) {
    if (!need.n.trim()) return 'Chaque besoin doit avoir un nom.';
    for (const option of need.opts) {
      if (!option.n.trim()) return `Donnez un nom à chaque produit (${need.n}).`;
      if ([option.w, option.d, option.h].some(value => !(value >= 5 && value <= 600))) {
        return `Dimensions à corriger pour « ${option.n} » (5 à 600 cm).`;
      }
    }
  }
  return null;
}

export interface PlanZone {
  floor: string;
  zone: string;
  lines: Array<{ name: string; quantity: number; unitPrice: number | null }>;
  /** Sum of the priced lines. */
  total: number;
  unpriced: number;
}

/**
 * What the client placed on each floor and zone, at the prices now on the
 * request. Quantities are those of the plan: staff may have changed the
 * request's own since.
 */
export function planByZone(plan: KioskPlanDetails, items: KioskRequestItem[], custom: KioskCustomItem[]): PlanZone[] {
  const byBarcode = new Map(items.map(item => [item.product_barcode, item]));
  const zones = new Map<string, PlanZone>();
  const add = (floor: string, zone: '' | 'k' | 's', name: string, quantity: number, unitPrice: number | null) => {
    const label = zone ? ZONE_LABELS[zone] : '';
    const key = `${floor}\n${label}`;
    const entry = zones.get(key) || { floor, zone: label, lines: [], total: 0, unpriced: 0 };
    entry.lines.push({ name, quantity, unitPrice });
    if (unitPrice === null) entry.unpriced += quantity;
    else entry.total += unitPrice * quantity;
    zones.set(key, entry);
  };
  plan.floors.forEach((floor, index) => {
    for (const zone of ['k', 's'] as const) {
      for (const placement of plan.placements) {
        if (placement.floor !== index || placement.zone !== zone) continue;
        const item = byBarcode.get(placement.barcode);
        // Removed from the request by staff: no longer part of the quote.
        if (item) add(floor.name, zone, item.product_name, placement.quantity, item.unit_price);
      }
    }
  });
  for (const item of custom) add(item.floor_name || plan.floors[0]?.name || '', item.zone, item.name, item.quantity, item.unit_price);
  return [...zones.values()];
}

export const customSize = (item: Pick<KioskCustomItem, 'width_cm' | 'depth_cm' | 'height_cm'>) =>
  item.width_cm && item.depth_cm && item.height_cm ? `${item.width_cm} × ${item.depth_cm} × ${item.height_cm} cm` : '';
