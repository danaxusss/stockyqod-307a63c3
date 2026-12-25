// Which OpenRouter models the assistant uses, and in what order.
//
// Low-cost paid models go first while there is credit; free models take over
// when it runs out. Ids get retired without notice (that is what broke the
// assistant in Dec 2026), so these lists are only an ordering hint: at runtime
// we ask OpenRouter which models exist right now and keep those.

/** Low-cost paid models that understand FR / AR / darija / EN and use tools. */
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

// Router that picks any free model able to serve the request.
export const FREE_ROUTER = "openrouter/free";

/** Company setting meaning "let Stocky choose". The old default counts as it. */
const AUTO_MODELS = new Set(["", "auto", "google/gemma-4-31b-it:free"]);

// Models too small or too specialised to answer customers.
const EXCLUDE = [/lfm-/i, /toolcall/i, /guard/i, /embed/i, /rerank/i, /decider/i, /raven/i, /span-/i, /lyria/i];

export type LiveModel = { id: string; output: string[]; /** Can it call tools? Unknown counts as yes. */ tools?: boolean };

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
      output: m?.architecture?.output_modalities || ["text"],
      ...(Array.isArray(m?.supported_parameters) ? { tools: m.supported_parameters.includes("tools") } : {}),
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
  // The assistant works through tools: a model without them would only guess.
  const ids = new Set((live || []).filter((m) => m.tools !== false).map((m) => m.id));
  const exists = (id: string) => !live || ids.has(id) || id === FREE_ROUTER;
  const picked = (configured || "").trim();
  const otherFree = (live || [])
    .filter((m) => ids.has(m.id) && m.id.endsWith(":free") && !m.id.startsWith("~") && m.output.includes("text"))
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
 * Models made for transcription, best on Moroccan speech first. Gemini leads
 * the published darija comparisons (arXiv 2612.11785) and answers in about a
 * second; about $0.001 for a ten-second note. They are not in the list of
 * chat models, so a retired id is only found out by asking (a quick refusal).
 */
export const SPEECH_MODELS = [
  "google/gemini-3.5-transcribe",
  "elevenlabs/scribe-v3",
  "openai/whisper-large-v3",
  "fish-audio/transcribe-2-pro:free",
];

/** Models to try for a voice note. `override` is the SPEECH_MODELS secret (ids separated by commas). */
export function speechModelChain(override = ""): string[] {
  const chosen = override.split(",").map((s) => s.trim()).filter(Boolean);
  return [...new Set([...chosen, ...SPEECH_MODELS])];
}
