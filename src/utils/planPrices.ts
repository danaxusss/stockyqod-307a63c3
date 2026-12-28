import type { ConfiguratorNeed, CustomItem } from '../../supabase/functions/_shared/configurator';
import { lineKey, mergeLines, productKey, readPlan, type PlanPrices, type PlanView } from '../../supabase/functions/_shared/planner';
import { customSize, rangePrice } from './configurator';
import type { PlannerCatalogue, PlannerRequest } from './plannerService';

export const NO_PRICES: PlanPrices = { items: {}, custom: {} };

/** Another product for the same need. */
export interface PriceChoice { id: string; name: string; price: number; stock: number }
export interface PriceLine {
  key: string;
  kind: 'items' | 'custom';
  name: string;
  /** Reference, or the size and place of a product outside the catalogue. */
  detail: string;
  /** Usual price of a furniture range; '' when unknown. */
  hint: string;
  quantity: number;
  /** null = still to set, which blocks the quote. */
  price: number | null;
  stock: number | null;
  /** The product's option in the planner; '' for a line that isn't on the plan. */
  option: string;
  choices: PriceChoice[];
}
export interface PlanQuote { lines: PriceLine[]; total: number; missing: number; view: PlanView }

export const money = (value: number) => `${value.toLocaleString('fr-FR', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 }).replace(/\s/g, ' ')} DH`;

/** What the quote will hold once this plan is saved: same rules as the server. */
export function planQuote(plan: unknown, { needs, products }: PlannerCatalogue, request: PlannerRequest | null, typed: PlanPrices): PlanQuote | null {
  if (!products) return null;
  const full: ConfiguratorNeed[] = needs.map(need => ({
    ...need, opts: need.opts.map(option => ({ ...option, ref: products[option.id]?.ref || '', src: '', on: true })),
  }));
  const read = readPlan(plan, full);
  if ('error' in read) return null;

  const byRef = new Map(Object.values(products).map(product => [product.ref, product]));
  const placed = new Map<string, string>();
  for (const item of read.view.floors.flatMap(floor => floor.items)) {
    if (item.id && !item.g && !placed.has(products[item.id]?.ref)) placed.set(products[item.id]?.ref, item.id);
  }

  type Item = { barcode: string; quantity: number; name: string; unit_price: number };
  const drawn: Item[] = read.items.map(item => ({ ...item, name: byRef.get(item.barcode)?.name || item.barcode, unit_price: byRef.get(item.barcode)?.price || 0 }));
  const items = mergeLines(request?.sent?.items || [], drawn, request?.items || [], productKey).map((item): PriceLine => {
    const option = placed.get(item.barcode) || '';
    const need = option ? needs.find(entry => entry.opts.some(o => o.id === option)) : undefined;
    return {
      key: item.barcode, kind: 'items', name: item.name, detail: item.barcode, hint: '', quantity: item.quantity,
      price: typed.items[item.barcode] ?? item.unit_price, stock: byRef.get(item.barcode)?.stock ?? null, option,
      choices: (need?.opts || []).filter(o => o.id !== option && products[o.id])
        .map(o => ({ id: o.id, name: products[o.id].name || o.n, price: products[o.id].price, stock: products[o.id].stock })),
    };
  });
  const custom = mergeLines<CustomItem, CustomItem>(request?.sent?.custom || [], read.custom, request?.custom || [], lineKey).map((line): PriceLine => {
    const key = lineKey(line);
    return {
      key, kind: 'custom', name: line.name, detail: [customSize(line), line.floor_name].filter(Boolean).join(' · '), hint: rangePrice(line.name),
      quantity: line.quantity, price: typed.custom[key] ?? line.unit_price, stock: null, option: '', choices: [],
    };
  });
  const lines = [...items, ...custom];
  return {
    lines, view: read.view, missing: custom.filter(line => line.price === null).length,
    total: Math.round(lines.reduce((sum, line) => sum + (line.price || 0) * line.quantity, 0) * 100) / 100,
  };
}
