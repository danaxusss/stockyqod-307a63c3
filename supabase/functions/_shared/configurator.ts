// Kitchen configurator (websites): checks on what the sites and the back
// office send. No Deno or network code here, so the app's tests can import it.

/** One product offered for a need. `id` is what the website's pages refer to. */
export type ConfiguratorOption = {
  id: string;
  ref: string;
  n: string;
  w: number;
  d: number;
  h: number;
  src: string;
  on: boolean;
};

/** A need of the kitchen ("Four mixte"), its zone, 3D shape and rule per business type. */
export type ConfiguratorNeed = {
  id: string;
  n: string;
  z: string;
  m: string;
  f: string;
  /** One letter per business type: E essential, O optional, - not offered. */
  sec: string;
  opts: ConfiguratorOption[];
};

export type CustomItem = {
  name: string;
  width_cm: number | null;
  depth_cm: number | null;
  height_cm: number | null;
  floor_name: string;
  zone: "" | "k" | "s";
  quantity: number;
  unit_price: number | null;
};

export type PlanDetails = {
  url: string | null;
  source: string;
  floors: Array<{ name: string; kitchen: number; dining: number }>;
  placements: Array<{ barcode: string; floor: number; zone: "k" | "s"; quantity: number }>;
};

const MAX_NEEDS = 200;
const MAX_OPTIONS = 60;
const OPTION_ID = /^[ps][0-9a-z]{1,20}$/;

function str(value: unknown, max: number): string {
  // Control characters would break the note, the quote and the PDF.
  return typeof value === "string" ? value.replace(/\p{Cc}+/gu, " ").trim().slice(0, max) : "";
}

function whole(value: unknown): number {
  return typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? Math.round(Number(value)) : NaN;
}

function between(value: unknown, min: number, max: number): number | null {
  const n = whole(value);
  return n >= min && n <= max ? n : null;
}

/**
 * Checks the whole list. An option keeps its id only while it names the same
 * product: a page still open on a phone can then never order another one.
 */
export function parseNeeds(
  value: unknown, previous: ConfiguratorNeed[], newId: () => string,
): { needs: ConfiguratorNeed[] } | { error: string } {
  if (!Array.isArray(value) || !value.length || value.length > MAX_NEEDS) return { error: "Invalid product list" };
  const known = new Map<string, string>();
  for (const need of previous) for (const option of need.opts) known.set(option.id, option.ref);
  const needIds = new Set<string>();
  const optionIds = new Set<string>();
  const needs: ConfiguratorNeed[] = [];
  for (const raw of value) {
    const input = (raw || {}) as Record<string, unknown>;
    const id = str(input.id, 80);
    const name = str(input.n, 90);
    const zone = str(input.z, 20);
    const shape = str(input.m, 20);
    const flag = str(input.f, 20);
    const sec = str(input.sec, 8);
    if (!/^[a-z0-9-]+$/.test(id) || needIds.has(id) || !name || !/^[a-z0-9]+$/.test(zone) || !/^[a-z0-9]+$/.test(shape)
      || !/^[a-z0-9 ]*$/.test(flag) || !/^[EO-]{8}$/.test(sec) || !Array.isArray(input.opts) || input.opts.length > MAX_OPTIONS) {
      return { error: `Invalid need: ${name || id || "?"}` };
    }
    needIds.add(id);
    const opts: ConfiguratorOption[] = [];
    for (const rawOption of input.opts) {
      const o = (rawOption || {}) as Record<string, unknown>;
      const ref = str(o.ref, 200);
      const label = str(o.n, 90);
      const w = between(o.w, 5, 600);
      const d = between(o.d, 5, 600);
      const h = between(o.h, 5, 600);
      if (!ref || !label) return { error: `Each product needs a reference and a name (${name})` };
      if (w === null || d === null || h === null) return { error: `Dimensions to correct for "${label}" (5 to 600 cm)` };
      let optionId = str(o.id, 24);
      if (!OPTION_ID.test(optionId) || optionIds.has(optionId) || (known.has(optionId) && known.get(optionId) !== ref)) optionId = newId();
      optionIds.add(optionId);
      opts.push({ id: optionId, ref, n: label, w, d, h, src: str(o.src, 40), on: o.on === true });
    }
    needs.push({ id, n: name, z: zone, m: shape, f: flag, sec, opts });
  }
  return { needs };
}

/** Products outside the catalogue. The price is only read for staff (`priced`). */
export function parseCustomItems(value: unknown, priced: boolean): CustomItem[] | { error: string } {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100) return { error: "Invalid custom products" };
  const items: CustomItem[] = [];
  for (const raw of value) {
    const input = (raw || {}) as Record<string, unknown>;
    const name = str(input.name, 120);
    const quantity = between(input.quantity, 1, 999);
    if (!name || quantity === null) return { error: "Invalid custom products" };
    let price: number | null = null;
    if (priced && input.unit_price !== null && input.unit_price !== undefined && input.unit_price !== "") {
      price = Number(input.unit_price);
      if (!Number.isFinite(price) || price < 0 || price > 1_000_000_000) return { error: "Invalid custom products" };
    }
    items.push({
      name,
      width_cm: between(input.width_cm, 1, 2000),
      depth_cm: between(input.depth_cm, 1, 2000),
      height_cm: between(input.height_cm, 1, 2000),
      floor_name: str(input.floor_name, 40),
      zone: input.zone === "k" || input.zone === "s" ? input.zone : "",
      quantity,
      unit_price: price,
    });
  }
  return items;
}

/** Floors and placements sent with a request; null when there is nothing usable. */
export function parsePlan(value: unknown): PlanDetails | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  let url: string | null = null;
  try {
    const parsed = new URL(str(input.url, 500));
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) url = parsed.toString();
  } catch { /* no link */ }
  const floors = (Array.isArray(input.floors) ? input.floors : []).slice(0, 10).map((raw, index) => {
    const floor = (raw || {}) as Record<string, unknown>;
    return {
      name: str(floor.name, 40) || (index ? `Niveau ${index + 1}` : "Rez-de-chaussée"),
      kitchen: between(floor.kitchen, 0, 100_000) ?? 0,
      dining: between(floor.dining, 0, 100_000) ?? 0,
    };
  });
  const placements: PlanDetails["placements"] = [];
  for (const raw of (Array.isArray(input.placements) ? input.placements : []).slice(0, 600)) {
    const p = (raw || {}) as Record<string, unknown>;
    const barcode = str(p.barcode, 200);
    const floor = between(p.floor, 0, floors.length - 1);
    const quantity = between(p.quantity, 1, 999);
    if (!barcode || floor === null || quantity === null) continue;
    placements.push({ barcode, floor, zone: p.zone === "s" ? "s" : "k", quantity });
  }
  if (!url && !floors.length) return null;
  return { url, source: str(input.source, 100), floors, placements };
}

/**
 * The site of a kiosk link, as stored: "https://www.Cuisimat-Groupe.ma/contact"
 * → "cuisimat-groupe.ma". null when it isn't a site address.
 */
export function websiteHost(value: unknown): string | null {
  const host = str(value, 300).toLowerCase().replace(/^https?:\/\//, "").replace(/[/?#].*$/, "").replace(/^www\./, "");
  return host.length <= 100 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : null;
}
