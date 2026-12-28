// Kitchen planner: turns what the planner sends into the plan shown to the
// client (without references or contact details), the products to price and
// the note. Same rules for a website's request and for a plan drawn in Stocky.
// No Deno or network code here, so the app's tests can import it.

import type { ConfiguratorNeed, ConfiguratorOption, CustomItem, PlanDetails } from "./configurator.ts";

type Json = Record<string, unknown>;
type Range = "e" | "m" | "l";

export type PlanItem = {
  x: number; y: number; a: number; zo: string;
  id?: string; nk?: string; nn?: string; z?: string; m?: string; f?: string;
  n: string; w: number; d: number; h: number;
  x0?: 1; fx?: string; g?: Range; cg?: Range; rd?: 1; c?: number; b?: -1 | 1;
};
export type PlanZone = { m: string; a?: number[]; b?: number[]; t?: number; w?: number; ka?: number };
export type PlanFloor = {
  name: string; lv: number; mz?: 1;
  room: { poly: number[][]; door: { e: number; t: number }; dw?: number };
  zn: PlanZone; ob: Json[]; items: PlanItem[]; vue?: Json; vin?: Json[];
};
/** What the planner shows; safe to give to anyone who holds the link. */
export type PlanView = {
  con: string; seats: number; meals: number; sty: number | null; inf: Record<string, string>; floors: PlanFloor[];
};
export type ReadPlan = {
  view: PlanView;
  /** m² of all levels. */
  area: number;
  items: Array<{ barcode: string; quantity: number }>;
  custom: CustomItem[];
  floors: PlanDetails["floors"];
  placements: PlanDetails["placements"];
};

export const PLAN_BUSINESS: Record<string, string> = {
  resto: "Restaurant", cafe: "Coffee shop", hotel: "Hôtel", pat: "Pâtisserie",
  bouch: "Boucherie", pizza: "Pizzeria", snack: "Snack", boul: "Boulangerie",
};
const RANGES: Record<Range, string> = { e: "économique", m: "milieu de gamme", l: "luxe" };
const DRAWN = new Set(["st", "li", "pi", "wa", "wi", "do", "pp", "rv", "ea", "ev", "ga", "tr", "to", "ur", "la", "sm", "ds", "pb", "bq", "bs", "pl", "ar", "jd", "cl", "tb", "cs", "ct", "mp", "cg", "ht", "hu"]);
const FURNISHED = new Set(["tr", "to", "ur", "la", "sm", "ds", "pb", "bq", "bs", "pl", "ar", "jd", "cl", "tb", "cs", "ct", "mp", "cg", "ht", "hu"]);
const VIEWS = new Set(["cook", "wash", "sal", "bar", "prep", "stock", "in", "all"]);
const ANSWERS: Record<string, [string, Record<string, string>]> = {
  ex: ["Conduit d’extraction", { o: "oui", n: "non", x: "ne sait pas" }],
  en: ["Énergie", { g: "gaz", e: "électricité", d: "gaz et électricité", x: "ne sait pas" }],
  cf: ["Chambre froide en réserve", { p: "oui, positive", g: "oui, négative", n: "non", x: "ne sait pas" }],
  ht: ["Hauteur sous plafond", { b: "moins de 2,20 m", m: "de 2,20 à 2,50 m", h: "plus de 2,50 m", x: "ne sait pas" }],
  lf: ["Liaison entre niveaux", { m: "monte-plats existant", p: "monte-plats à prévoir", s: "escalier seulement", x: "ne sait pas" }],
};
const MAX_FLOORS = 5;
const MAX_ITEMS = 600;
const MAX_VIEWS = 5;

const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);
const obj = (value: unknown): Json => (isObject(value) ? value : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const numeric = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const num = (value: unknown, min: number, max: number) => (numeric(value) ? Math.max(min, Math.min(max, Math.round((value as number) * 100) / 100)) : min);
const whole = (value: unknown, min: number, max: number) => Math.round(num(value, min, max));
const str = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[\p{Cc}\s<>]+/gu, " ").trim().slice(0, max) : "");
const point = (value: unknown) => [num(list(value)[0], 0, 5000), num(list(value)[1], 0, 5000)];

function squareMetres(poly: number[][]): number {
  const twice = poly.reduce((sum, p, i) => { const q = poly[(i + 1) % poly.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
  return Math.round(Math.abs(twice) / 20000);
}

function readRoom(value: unknown): PlanFloor["room"] | null {
  const room = obj(value);
  const poly = list(room.poly).slice(0, 40).filter(p => Array.isArray(p) && p.length > 1).map(point);
  if (poly.length < 3) return null;
  const door = obj(room.door);
  return {
    poly, door: { e: whole(door.e, 0, poly.length - 1), t: num(door.t ?? 48, 0, 5000) },
    ...(numeric(room.dw) ? { dw: whole(room.dw, 70, 400) } : {}),
  };
}

function readZones(value: unknown, area: number): PlanZone {
  const zone = obj(value);
  const m = ["k", "s", "ks", "r"].includes(zone.m as string) ? zone.m as string : "k";
  if (m !== "ks") return { m };
  if (list(zone.a).length < 2 || list(zone.b).length < 2) return { m: "k" };
  return { m, a: point(zone.a), b: point(zone.b), t: numeric(zone.t) ? num(zone.t, 0, 1) : 0.5, w: zone.w ? 1 : 0, ka: whole(zone.ka, 0, area) };
}

function readDrawn(value: unknown): Json[] {
  return list(value).slice(0, 80).map(obj).filter(o => DRAWN.has(o.t as string)).map(o => ({
    ...(numeric(o.lo) ? { lo: whole(o.lo, 0, 99) } : {}), ...(numeric(o.hi) ? { hi: whole(o.hi, 0, 99) } : {}),
    t: o.t, x: num(o.x, -500, 5500), y: num(o.y, -500, 5500), a: num(o.a, -3600, 3600),
    w: num(o.w, 10, o.t === "wa" ? 5000 : 900), d: num(o.d, 5, 900),
  }));
}

const angle = (value: unknown) => Math.round((Number(value) % (2 * Math.PI)) * 1000) / 1000;
const decimal = (value: unknown, min: number, max: number, fallback: number) => (numeric(value) ? Math.max(min, Math.min(max, value as number)) : fallback);

function readOutside(value: unknown): Json | null {
  const v = obj(value);
  return numeric(v.a) ? { a: angle(v.a), p: decimal(v.p, 0.12, 1.52, 0.8), z: decimal(v.z, 0.35, 1.6, 1) } : null;
}

function readViews(value: unknown, left: number): Json[] {
  const views: Json[] = [];
  for (const raw of list(value)) {
    if (views.length >= left) break;
    const v = obj(raw);
    if (!VIEWS.has(v.k as string) || !numeric(v.a)) continue;
    if (v.k === "all") views.push({ k: "all", ...readOutside(v) });
    else if (numeric(v.x) && numeric(v.y)) {
      views.push({ k: v.k, x: whole(v.x, -5000, 10000), y: whole(v.y, -5000, 10000), a: angle(v.a), p: decimal(v.p, -1.1, 0.45, -0.2), z: decimal(v.z, 0.45, 1.25, 1) });
    }
  }
  return views;
}

/** Chairs around a table: seats on a bench need none on that side. */
function chairs(count: number, bench: number): number {
  const front = Math.floor((count + 1) / 2);
  return bench > 0 ? count - front : bench < 0 ? front : count;
}

function toilets(floor: PlanFloor): number {
  return floor.ob.filter(o => o.t === "tr").reduce((sum, o) => sum + Number(o.w) * Number(o.d) / 1e4, 0);
}

/** Reads a plan; an error text (in French, for the planner) when it can't be used. */
export function readPlan(value: unknown, needs: ConfiguratorNeed[]): ReadPlan | { error: string } {
  const input = obj(value);
  const products = new Map<string, [ConfiguratorNeed, ConfiguratorOption]>();
  for (const need of needs) for (const option of need.opts) products.set(option.id, [need, option]);
  const range = (v: unknown): Range | "" => (v === "e" || v === "m" || v === "l" ? v : "");
  const roomRange = range(input.rg);
  const rawFloors = list(input.floors).slice(0, MAX_FLOORS).map(obj);
  if (!rawFloors.length) return { error: "Le plan est vide." };

  const floors: PlanFloor[] = [];
  const quantities = new Map<string, number>();
  const furniture = new Map<string, number>();
  const placements = new Map<string, PlanDetails["placements"][number]>();
  const lines = new Map<string, CustomItem>();
  let itemsLeft = MAX_ITEMS;
  let viewsLeft = MAX_VIEWS - rawFloors.length;
  let area = 0;

  for (const [index, raw] of rawFloors.entries()) {
    const room = readRoom(raw.room);
    if (!room) return { error: "Le plan de la pièce est incomplet." };
    const surface = squareMetres(room.poly);
    area += surface;
    const zn = readZones(raw.zn, surface);
    const name = rawFloors.length > 1 ? str(raw.name, 30) || `Niveau ${index + 1}` : "";
    const lineFloor = zn.m === "r" ? `${name || "Niveau"} (réserve)`.slice(0, 40) : name;
    const items: PlanItem[] = [];

    const addLine = (zone: "k" | "s", label: string, size: [number, number, number], quantity: number) => {
      const key = [index, zone, label, ...size].join("|");
      const line = lines.get(key);
      if (line) line.quantity += quantity;
      else lines.set(key, { name: label, width_cm: size[0], depth_cm: size[1], height_cm: size[2], floor_name: lineFloor, zone, quantity, unit_price: null });
    };
    const addProduct = (zone: "k" | "s", ref: string, quantity: number) => {
      quantities.set(ref, (quantities.get(ref) || 0) + quantity);
      const key = [index, zone, ref].join("|");
      const placed = placements.get(key);
      if (placed) placed.quantity += quantity;
      else placements.set(key, { barcode: ref, floor: index, zone, quantity });
    };

    for (const rawItem of list(raw.items).slice(0, itemsLeft)) {
      const i = obj(rawItem);
      itemsLeft--;
      const at = {
        x: num(i.x, -500, 5500), y: num(i.y, -500, 5500), a: num(i.a, -3600, 3600),
        zo: zn.m === "ks" ? (i.zo === "s" ? "s" : "k") : zn.m,
      };
      const zone = at.zo === "s" ? "s" : "k";
      const id = str(i.id, 24);
      if (!id) {
        const own: PlanItem = { ...at, x0: 1, n: str(i.n, 60) || "Produit", w: whole(i.w, 10, 400), d: whole(i.d, 10, 400), h: whole(i.h, 10, 400) };
        if (FURNISHED.has(i.fx as string)) own.fx = i.fx as string;
        const chosen = own.fx === "bq" || own.fx === "bs" ? range(i.g) || roomRange : "";
        if (chosen) own.g = chosen;
        items.push(own);
        addLine(zone, chosen ? `${own.n}, ${RANGES[chosen]}` : own.n, [own.w, own.d, own.h], 1);
        continue;
      }
      const found = products.get(id);
      if (!found) return { error: "Un produit n’est plus proposé. Rechargez la page." };
      const [need, option] = found;
      const item: PlanItem = { ...at, id, nk: need.id, nn: need.n, n: option.n, w: option.w, d: option.d, h: option.h, z: need.z, m: need.m, f: need.f };
      // Tables and chairs are chosen by range: the sales team picks the product.
      const chosen = need.m === "dtable" || need.m === "chair" ? range(i.g) || roomRange : "";
      if (chosen) {
        item.g = chosen;
        const round = need.m === "dtable" && !!i.rd && Math.abs(option.w - option.d) <= 10 && option.w < 110;
        if (round) item.rd = 1;
        item.n = need.m === "chair" ? "Chaise" : round ? `Table ronde Ø ${option.w}` : `Table ${option.w} × ${option.d}`;
        addLine(zone, `${item.n}, ${RANGES[chosen]}`, [option.w, option.d, option.h], 1);
        furniture.set(option.ref, (furniture.get(option.ref) || 0) + 1);
      } else addProduct(zone, option.ref, 1);

      const seats = whole(i.c, 0, 8);
      if (seats && need.m === "dtable") {
        const chair = products.get(str(i.cid, 24));
        if (!chair || chair[0].m !== "chair") return { error: "Un produit n’est plus proposé. Rechargez la page." };
        item.c = seats;
        if (i.b === 1 || i.b === -1) item.b = i.b;
        const count = chairs(seats, item.b || 0);
        const chairRange = chosen ? range(i.cg) || roomRange || chosen : "";
        if (chairRange) {
          item.cg = chairRange;
          if (count) {
            addLine(zone, `Chaise, ${RANGES[chairRange]}`, [chair[1].w, chair[1].d, chair[1].h], count);
            furniture.set(chair[1].ref, (furniture.get(chair[1].ref) || 0) + count);
          }
        } else if (count) addProduct(zone, chair[1].ref, count);
      }
      items.push(item);
    }

    const outside = readOutside(raw.vue);
    const views = Array.isArray(raw.vin) ? readViews(raw.vin, Math.max(0, viewsLeft)) : null;
    viewsLeft -= views?.length || 0;
    floors.push({
      name, lv: whole(raw.lv ?? index, -5, 5), room, zn, ...(raw.mz ? { mz: 1 as const } : {}),
      ob: readDrawn(raw.ob), items, ...(outside ? { vue: outside } : {}), ...(views ? { vin: views } : {}),
    });
  }

  const inf: Record<string, string> = {};
  for (const [key, [, answers]] of Object.entries(ANSWERS)) {
    const answer = obj(input.inf)[key];
    if (typeof answer === "string" && Object.prototype.hasOwnProperty.call(answers, answer)) inf[key] = answer;
  }
  const con = typeof input.con === "string" && Object.prototype.hasOwnProperty.call(PLAN_BUSINESS, input.con) ? input.con : "resto";
  // A request needs one real product: a dining room alone names the usual tables and chairs.
  const named = quantities.size ? quantities : furniture;
  const custom = [...lines.values()].filter(line => quantities.size || !Object.values(RANGES).some(r => /^(Table|Chaise)/.test(line.name) && line.name.endsWith(`, ${r}`)));
  return {
    view: {
      con, seats: whole(input.seats, 0, 999), meals: whole(input.meals, 0, 2000),
      sty: numeric(input.sty) ? whole(input.sty, 0, 99999) : null, inf, floors,
    },
    area,
    items: [...named].map(([barcode, quantity]) => ({ barcode, quantity: Math.min(999, quantity) })),
    custom: custom.slice(0, 100).map(line => ({ ...line, quantity: Math.min(999, line.quantity) })),
    floors: floors.map((floor, index) => {
      const surface = Math.max(1, Math.round(squareMetres(floor.room.poly) - toilets(floor)));
      const { m, ka = 0 } = floor.zn;
      return {
        // Stocky knows kitchen and dining only: a storage level says so in its name.
        name: m === "r" ? `${floor.name || "Niveau"} (réserve ${surface} m²)` : floor.name || (index ? `Niveau ${index + 1}` : "Rez-de-chaussée"),
        kitchen: m === "ks" ? ka : m === "k" ? surface : 0,
        dining: m === "ks" ? Math.max(0, surface - ka) : m === "s" ? surface : 0,
      };
    }),
    placements: [...placements.values()].map(p => ({ ...p, quantity: Math.min(999, p.quantity) })),
  };
}

/** "Restaurant, 90 m², 40 places" */
export function planSummary(view: PlanView, area: number): string {
  const dining = view.floors.some(floor => floor.zn.m.includes("s"));
  return [PLAN_BUSINESS[view.con], `${area} m²`, dining && view.seats ? `${view.seats} places` : "", view.meals ? `environ ${view.meals} repas par service` : ""].filter(Boolean).join(", ");
}

/** The client's answers that change the quote, one per line. */
export function planAnswers(view: PlanView): string {
  return Object.entries(view.inf).map(([key, answer]) => `${ANSWERS[key][0]} : ${ANSWERS[key][1][answer]}`).join("\n");
}

type Line = { quantity: number };

/** What makes two lines of a request the same product, or the same product outside the catalogue. */
export const productKey = (line: unknown) => String((line as Json).barcode);
export const lineKey = (line: unknown) => {
  const l = line as Json;
  return JSON.stringify([l.name, Number(l.width_cm), Number(l.depth_cm), Number(l.height_cm), l.floor_name || "", l.zone || ""]);
};

/** Prices typed in the planner: by reference, or by line (`lineKey`) outside the catalogue. */
export type PlanPrices = { items: Record<string, number>; custom: Record<string, number> };

export function readPrices(value: unknown): PlanPrices {
  const read = (part: unknown) => Object.fromEntries(Object.entries(obj(part)).slice(0, 200)
    .filter(([, price]) => numeric(price) && (price as number) >= 0 && (price as number) <= 1_000_000_000)
    .map(([key, price]) => [key, Math.round((price as number) * 100) / 100]));
  return { items: read(obj(value).items), custom: read(obj(value).custom) };
}

/**
 * A request brought up to date with its plan. `sent` is what the plan gave last
 * time: only what changed since then is applied, so products, quantities and
 * prices the team set in the request itself stay.
 */
export function mergeLines<T extends Line, S extends T>(sent: Line[], drawn: T[], stored: S[], keyOf: (line: Line) => string): Array<T | S> {
  const before = new Map(sent.map(line => [keyOf(line), line.quantity]));
  const now = new Map(drawn.map(line => [keyOf(line), line]));
  const have = new Set(stored.map(keyOf));
  const kept = stored.filter(line => now.has(keyOf(line)) || !before.has(keyOf(line))).map(line => {
    const wanted = now.get(keyOf(line));
    return wanted && before.get(keyOf(line)) !== wanted.quantity ? { ...line, quantity: wanted.quantity } : line;
  });
  return [...kept, ...drawn.filter(line => !have.has(keyOf(line)) && before.get(keyOf(line)) !== line.quantity)];
}

export type PlannerSettings = {
  /** Clients can send requests. */
  open: boolean;
  /** The client receives the plan by email; otherwise only a request code. */
  doc: boolean;
  /** WhatsApp number clients write to; empty = the site's phone. */
  wa: string;
  /** Plans per email address, 0 = no limit. */
  max: number;
};

/** Settings of a website's planner; null = the website keeps its own. */
export function readPlannerSettings(value: unknown): PlannerSettings | null | { error: string } {
  if (!isObject(value)) return null;
  const wa = str(value.wa, 30);
  const digits = wa.replace(/\D/g, "").length;
  if (wa && (digits < 9 || digits > 15 || !/^\+?[0-9\s().-]+$/.test(wa))) return { error: "Numéro WhatsApp invalide." };
  return { open: value.open !== false, doc: value.doc !== false, wa, max: whole(value.max ?? 5, 0, 999) };
}
