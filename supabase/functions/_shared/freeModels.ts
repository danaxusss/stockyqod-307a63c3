// Which OpenRouter models the assistant uses, and in what order.
//
// Low-cost paid models go first while there is credit; free models take over
// when it runs out. Ids get retired without notice (that is what broke the
// assistant in Dec 2026), so these lists are only an ordering hint: at runtime
// we ask OpenRouter which models exist right now and keep those.

/** Low-cost paid models that understand FR / AR / darija / EN, text and audio. */
export const PAID_MODELS = [
  "google/gemini-3.1-flash-lite",
  "google/gemini-3.5-flash-lite",
];

// Preferred order — strong multilingual (FR / AR / EN) instruction followers.
export const PREFERRED_FREE_MODELS = [
  "particle-ai/particle-1:free",
  "z-ai/glm-5.3:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3.5-lightning:free",
];

export const FREE_AUDIO_FALLBACK = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free";

// Router that picks any free model able to serve the request.
export const FREE_ROUTER = "openrouter/free";

/** Company setting meaning "let Stocky choose". The old default counts as it. */
const AUTO_MODELS = new Set(["", "auto", "google/gemma-4-31b-it:free"]);

// Models too small or too specialised to answer customers.
const EXCLUDE = [/lfm-/i, /toolcall/i, /guard/i, /embed/i, /rerank/i, /decider/i, /raven/i, /span-/i, /lyria/i];

export type LiveModel = { id: string; input: string[]; output: string[] };

/**
 * Only the ":free" ids and the free router are free. Never infer it from the
 * token prices: a model can show 0 per token and still bill each request
 * (google/lyria-4 costs $0.10 per call).
 */
export function isFree(id: string): boolean {
  return id === FREE_ROUTER || id.endsWith(":free");
}

let cache: { at: number; models: LiveModel[] } | null = null;
const CACHE_MS = 10 * 60 * 1000;

export async function liveModels(apiKey: string): Promise<LiveModel[] | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.models;
  try {
    const resp = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return cache?.models ?? null;
    const out = await resp.json();
    const models: LiveModel[] = (out?.data || []).map((m: any) => ({
      id: String(m.id),
      input: m?.architecture?.input_modalities || [],
      output: m?.architecture?.output_modalities || ["text"],
    }));
    if (!models.length) return cache?.models ?? null;
    cache = { at: Date.now(), models };
    return models;
  } catch {
    return cache?.models ?? null;
  }
}

/**
 * Models to try for a text chat. A model picked in the settings goes first;
 * then the low-cost paid ones, the preferred free ones, the free router and
 * any other live free text model.
 */
export function chatModelChain(live: LiveModel[] | null, configured?: string | null): string[] {
  const ids = new Set((live || []).map((m) => m.id));
  const exists = (id: string) => !live || ids.has(id) || id === FREE_ROUTER;
  const picked = (configured || "").trim();
  const otherFree = (live || [])
    .filter((m) => m.id.endsWith(":free") && !m.id.startsWith("~") && m.output.includes("text"))
    .map((m) => m.id)
    .filter((id) => !EXCLUDE.some((re) => re.test(id)));
  return [...new Set([
    ...(AUTO_MODELS.has(picked) ? [] : [picked]),
    ...PAID_MODELS,
    ...PREFERRED_FREE_MODELS,
    FREE_ROUTER,
    ...otherFree,
  ].filter(exists))];
}

/**
 * Models to try for a voice note. `override` is the AUDIO_MODELS secret. Few
 * free models accept audio and they are often busy, so when there is only one
 * it is tried twice.
 */
export function audioModelChain(live: LiveModel[] | null, override = ""): string[] {
  const hears = new Set((live || []).filter((m) => m.input.includes("audio") && m.output.includes("text")).map((m) => m.id));
  const fromEnv = override.split(",").map((s) => s.trim()).filter(Boolean);
  const paid = PAID_MODELS.filter((id) => !live || hears.has(id));
  const free = live
    ? [...hears].filter((id) => isFree(id) && !id.startsWith("~") && !EXCLUDE.some((re) => re.test(id)))
    : [FREE_AUDIO_FALLBACK];
  const chain = [...new Set([...fromEnv, ...paid, ...free])];
  const freeOnes = chain.filter(isFree);
  return freeOnes.length === 1 ? [...chain, freeOnes[0]] : chain;
}
