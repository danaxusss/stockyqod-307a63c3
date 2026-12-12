// Free OpenRouter models for the chat assistant.
//
// Free ids get retired without notice (that is what broke the assistant in
// Dec 2026: every hard-coded id had disappeared). So the preferred list below
// is only an ordering hint: at runtime we ask OpenRouter which free models
// exist right now, keep the preferred ones that are still live, then add
// the `openrouter/free` router and any other live free model as a safety net.

// Preferred order — strong multilingual (FR / AR / EN) instruction followers.
export const PREFERRED_FREE_MODELS = [
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "particle-ai/particle-1:free",
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
];

// Router that picks any free model able to serve the request.
export const FREE_ROUTER = "openrouter/free";

// Models too small or too specialised to answer customers.
const EXCLUDE = [/lfm-.*1\.7b/i, /toolcall/i, /guard/i, /embed/i];

type LiveModel = { id: string; input: string[]; output: string[]; free: boolean };

let cache: { at: number; models: LiveModel[] } | null = null;
const CACHE_MS = 10 * 60 * 1000;

export async function liveModels(apiKey: string): Promise<LiveModel[] | null> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.models;
  try {
    const resp = await fetch("https://openrouter.ai/api/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!resp.ok) return cache?.models ?? null;
    const out = await resp.json();
    const models: LiveModel[] = (out?.data || []).map((m: any) => ({
      id: String(m.id),
      input: m?.architecture?.input_modalities || [],
      output: m?.architecture?.output_modalities || ["text"],
      free: String(m.id).endsWith(":free")
        || (Number(m?.pricing?.prompt ?? 1) === 0 && Number(m?.pricing?.completion ?? 1) === 0),
    }));
    cache = { at: Date.now(), models };
    return models;
  } catch {
    return cache?.models ?? null;
  }
}

/**
 * Ordered list of models to try for a text chat. `configured` (the company's
 * choice) goes first when it still exists (or is a paid model, which we
 * cannot check for "free"), then the preferred free models, the router, and
 * the rest of the live free text models.
 */
export async function chatModelChain(apiKey: string, configured?: string | null): Promise<string[]> {
  const live = await liveModels(apiKey);
  const liveIds = new Set((live || []).map((m) => m.id));
  const exists = (id: string) => !live || liveIds.has(id) || id === FREE_ROUTER;

  const otherFree = (live || [])
    .filter((m) => m.free && m.output.includes("text") && m.id !== FREE_ROUTER)
    .filter((m) => !EXCLUDE.some((re) => re.test(m.id)))
    .map((m) => m.id);

  const chain = [
    ...(configured ? [configured] : []),
    ...PREFERRED_FREE_MODELS,
    FREE_ROUTER,
    ...otherFree,
  ].filter(exists);
  return [...new Set(chain)];
}

/** Free models that accept audio input (used to transcribe voice notes). */
export async function audioModelChain(apiKey: string): Promise<string[]> {
  const live = await liveModels(apiKey);
  const fromEnv = (Deno.env.get("AUDIO_MODELS") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const freeAudio = (live || [])
    .filter((m) => m.free && m.input.includes("audio") && m.output.includes("text"))
    .map((m) => m.id);
  const fallback = ["nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"];
  return [...new Set([...fromEnv, ...freeAudio, ...(live ? [] : fallback)])];
}

/**
 * True when OpenRouter says the account's daily free quota is used up — no
 * point trying another free model then.
 */
export function isDailyFreeQuota(status: number, body: string): boolean {
  return status === 429 && /free-models-per-day|per day/i.test(body);
}
