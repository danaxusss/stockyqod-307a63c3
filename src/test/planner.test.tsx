import { describe, expect, it } from 'vitest';
import { planContent, planMessage, publicPlanUrl } from '../utils/planner';
import { NO_PRICES, planQuote } from '../utils/planPrices';
import type { ConfiguratorNeed } from '../../supabase/functions/_shared/configurator';
import { parseCustomItems, parsePlan } from '../../supabase/functions/_shared/configurator';
import { mergeLines, planAnswers, planSummary, readPlan, readPlannerSettings, readPrices, type ReadPlan } from '../../supabase/functions/_shared/planner';

// The kitchen planner in Stocky: what is read from a drawn plan, and what the client receives.

const need = (id: string, m: string, opt: { id: string; ref: string; n: string; w: number; d: number; h: number }): ConfiguratorNeed => ({
  id, n: id, z: 'cook', m, f: '', sec: 'EEEEEEEE', opts: [{ ...opt, src: '', on: true }],
});
const NEEDS = [
  need('four', 'oven', { id: 'p1', ref: 'F-10', n: 'Four 10 niveaux', w: 90, d: 80, h: 100 }),
  need('table', 'dtable', { id: 'p2', ref: 'T-1', n: 'Table X', w: 70, d: 70, h: 75 }),
  need('chaise', 'chair', { id: 'p3', ref: 'C-1', n: 'Chaise X', w: 45, d: 45, h: 85 }),
];
const ROOM = { poly: [[0, 0], [1000, 0], [1000, 600], [0, 600]], door: { e: 0, t: 100 } };
const floor = (items: unknown[], extra = {}) => ({ name: 'RDC', room: ROOM, zn: { m: 'ks', a: [500, 0], b: [500, 600], t: 0.5, ka: 30 }, ob: [], items, ...extra });
const read = (plan: unknown) => {
  const result = readPlan(plan, NEEDS);
  if ('error' in result) throw new Error(result.error);
  return result as ReadPlan;
};

describe('a plan read by Stocky', () => {
  it('counts products per zone and keeps the furniture ranges as lines to price', () => {
    const plan = read({
      con: 'cafe', seats: 4, rg: 'm', floors: [floor([
        { id: 'p1', x: 10, y: 10, a: 0, zo: 'k' }, { id: 'p1', x: 200, y: 10, a: 0, zo: 'k' },
        { id: 'p2', x: 700, y: 300, a: 0, zo: 's', c: 2, cid: 'p3', rd: 1 },
        { n: 'Bac <b>à glace', w: 60, d: 70, h: 85, x: 1, y: 1, a: 0, zo: 'k' },
      ])],
    });
    expect(plan.items).toEqual([{ barcode: 'F-10', quantity: 2 }]);
    expect(plan.placements).toEqual([{ barcode: 'F-10', floor: 0, zone: 'k', quantity: 2 }]);
    expect(plan.custom.map(line => [line.name, line.quantity, line.unit_price])).toEqual([
      ['Table ronde Ø 70, milieu de gamme', 1, null], ['Chaise, milieu de gamme', 2, null], ['Bac b à glace', 1, null],
    ]);
    expect(plan.floors).toEqual([{ name: 'Rez-de-chaussée', kitchen: 30, dining: 30 }]);
    expect(planSummary(plan.view, plan.area)).toBe('Coffee shop, 60 m², 4 places');
    // What the request keeps passes the same checks as a website's.
    expect(parseCustomItems(plan.custom, false)).toEqual(plan.custom);
    expect(parsePlan({ url: null, source: 'Stocky', floors: plan.floors, placements: plan.placements })?.placements).toEqual(plan.placements);
  });

  it('names real tables and chairs when a dining room is all there is', () => {
    const plan = read({ rg: 'e', floors: [floor([{ id: 'p2', x: 1, y: 1, a: 0, zo: 's', c: 4, cid: 'p3', b: 1 }], { zn: { m: 's' } })] });
    expect(plan.items).toEqual([{ barcode: 'T-1', quantity: 1 }, { barcode: 'C-1', quantity: 2 }]);
    expect(plan.custom).toEqual([]);
  });

  it('gives the client no reference, price or contact detail', () => {
    const plan = read({ name: 'Mme Test', phone: '0600112233', floors: [floor([{ id: 'p1', x: 10, y: 10, a: 0, unit_price: 5 }])] });
    expect(JSON.stringify(plan.view)).not.toMatch(/F-10|unit_price|Mme Test|0600112233/);
  });

  it('allows five 3D views in all', () => {
    const view = { k: 'in', x: 10, y: 10, a: 0 };
    const plan = read({ floors: [floor([], { vin: Array(4).fill(view) }), floor([], { vin: Array(4).fill(view) })] });
    expect(plan.view.floors.map(f => f.vin?.length)).toEqual([3, 0]);
  });

  it('refuses an unusable plan', () => {
    for (const bad of [null, {}, { floors: [] }, { floors: [{ room: { poly: [[0, 0]] } }] }, { floors: [floor([{ id: 'gone', x: 0, y: 0, a: 0 }])] }]) {
      expect(readPlan(bad, NEEDS)).toHaveProperty('error');
    }
  });

  it('writes only the answers it knows', () => {
    const plan = read({ inf: { en: 'g', ex: 'zz', toString: 'x' }, floors: [floor([])] });
    expect(planAnswers(plan.view)).toBe('Énergie : gaz');
  });
});

describe('a request that follows its plan', () => {
  const key = (line: unknown) => (line as { id: string }).id;
  const line = (id: string, quantity: number, price = 0) => ({ id, quantity, price });

  it('applies what changed in the plan and keeps what the team changed in the request', () => {
    const sent = [line('same', 2), line('more', 1), line('gone', 1), line('refused', 1)];
    const drawn = [line('same', 2, 10), line('more', 3, 10), line('refused', 1, 10), line('new', 1, 10)];
    // The team set prices, took 5 of "same", removed "refused" and added its own product.
    const stored = [line('same', 5, 99), line('more', 1, 88), line('gone', 1, 77), line('team', 1, 66)];
    expect(mergeLines(sent, drawn, stored, key)).toEqual([line('same', 5, 99), line('more', 3, 88), line('team', 1, 66), line('new', 1, 10)]);
  });

  it('changes nothing when the plan did not change', () => {
    const stored = [line('a', 4, 9)];
    expect(mergeLines([line('a', 1)], [line('a', 1, 1)], stored, key)).toEqual(stored);
  });
});

describe('sending a plan', () => {
  it('signs the message with the company and its link', () => {
    const url = publicPlanUrl('k1', 'https://stocky.test');
    const text = planMessage('Sara', { n: 'Société A', tel: '0522', site: 'a.ma', logo: '' }, url);
    expect(text).toContain('Bonjour Sara,');
    expect(text).toContain('https://stocky.test/plan/k1');
    expect(text).toContain('Société A\n0522\na.ma');
  });

  it('does not take looking at another floor for a change', () => {
    expect(planContent('{"fl":[1],"cur":0}')).toBe(planContent('{"fl":[1],"cur":1}'));
    expect(planContent('{"fl":[1]}')).not.toBe(planContent('{"fl":[2]}'));
  });
});

describe('settings of a website', () => {
  it('leaves them to the website, or checks them', () => {
    expect(readPlannerSettings(null)).toBeNull();
    expect(readPlannerSettings({ open: true, doc: false, wa: '06 61 00 00 00', max: 5 })).toEqual({ open: true, doc: false, wa: '06 61 00 00 00', max: 5 });
    expect(readPlannerSettings({ wa: 'abc' })).toHaveProperty('error');
  });
});

describe('the products and prices beside a plan', () => {
  const needs = NEEDS.map(({ opts, ...rest }) => ({ ...rest, opts: opts.map(({ id, n, w, d, h }) => ({ id, n, w, d, h })) }));
  const products = {
    p1: { ref: 'F-10', name: 'Four Stocky', price: 12000, stock: 1 }, p2: { ref: 'T-1', name: 'Table', price: 900, stock: 0 }, p3: { ref: 'C-1', name: 'Chaise', price: 300, stock: 9 },
  };
  const plan = { con: 'cafe', rg: 'm', floors: [floor([{ id: 'p1', x: 10, y: 10, a: 0, zo: 'k' }, { n: 'Bac à glace', w: 60, d: 70, h: 85, x: 1, y: 1, a: 0, zo: 'k' }])] };

  it('says what the quote will hold, and what still needs a price', () => {
    const quote = planQuote(plan, { needs, products, ai: '' }, null, NO_PRICES)!;
    expect(quote.lines.map(l => [l.name, l.quantity, l.price, l.stock])).toEqual([['Four Stocky', 1, 12000, 1], ['Bac à glace', 1, null, null]]);
    expect([quote.total, quote.missing]).toEqual([12000, 1]);
    // What a client may be shown.
    expect(JSON.stringify(quote.view)).not.toMatch(/12000|F-10|Four Stocky/);
    const priced = planQuote(plan, { needs, products, ai: '' }, null, { items: { 'F-10': 11500 }, custom: { [quote.lines[1].key]: 400.5 } })!;
    expect([priced.total, priced.missing]).toEqual([11900.5, 0]);
  });

  it('keeps the quantities and prices set in the request', () => {
    const request = { id: 'r', request_number: 'P-1', quoted: false, sent: { items: [{ barcode: 'F-10', quantity: 1 }], custom: [] }, custom: [], items: [
      { barcode: 'F-10', name: 'Four', quantity: 2, unit_price: 10000 }, { barcode: 'HAND', name: 'Ajouté à la main', quantity: 1, unit_price: 50 },
    ] };
    expect(planQuote(plan, { needs, products, ai: '' }, request, NO_PRICES)!.total).toBe(20050);
  });

  it('shows nothing to a user who makes no quotes', () => {
    expect(planQuote(plan, { needs, products: null, ai: '' }, null, NO_PRICES)).toBeNull();
  });

  it('reads only usable prices', () => {
    expect(readPrices({ items: { a: 10.555, b: -1, c: 'x', d: Infinity }, custom: null })).toEqual({ items: { a: 10.56 }, custom: {} });
  });
});
