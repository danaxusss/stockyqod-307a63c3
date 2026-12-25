// Runs a request through a list of OpenRouter models until one answers, and
// decides when paid models may be used.

import { isFree } from "./freeModels.ts";

const BASE = "https://openrouter.ai/api/v1";
/** Stop paid models a little before the key's own limit: a key that has
 *  reached its limit may be refused for free models too. */
const KEY_RESERVE_USD = 0.05;

const ATTEMPT_MS = 25_000;   // until the first words of an answer
const TOTAL_MS = 100_000;    // Supabase closes the request at 150 s
const MAX_PAID = 3;
const MAX_FREE = 6;

export type FailKind = "key" | "credit" | "free-quota" | "other";
export type ChainError = { kind: FailKind; detail: string };

/** What an OpenRouter error means for the models still to be tried. */
export function classify(status: number, body: string): FailKind {
  if (status === 401) return "key";
  if (status === 402) return "credit";
  if (status === 403 && /limit|credit|budget/i.test(body)) return "credit";
  if (status === 429 && /free-models-per-day|per day/i.test(body)) return "free-quota";
  return "other";
}

/** May paid models be used, given GET /key and the daily budget? */
export function paidAllowed(key: { limit_remaining?: number | null; usage_daily?: number } | null, dailyBudget: number): boolean {
  if (dailyBudget <= 0) return false;
  // Unknown: the limit set on the key itself still protects the credit.
  if (!key) return true;
  if (typeof key.limit_remaining === "number" && key.limit_remaining <= KEY_RESERVE_USD) return false;
  if (typeof key.usage_daily === "number" && key.usage_daily >= dailyBudget) return false;
  return true;
}

/** AI_DAILY_BUDGET_USD secret: dollars per day (UTC), 0 = free models only. */
export function dailyBudget(raw: string | undefined): number {
  const n = Number((raw || "").trim().replace(",", "."));
  return raw?.trim() && Number.isFinite(n) && n >= 0 ? n : 0.5;
}

let keyCache: { at: number; ok: boolean } | null = null;

export async function canUsePaid(apiKey: string, budget: number): Promise<boolean> {
  if (keyCache && Date.now() - keyCache.at < 30_000) return keyCache.ok;
  let key = null;
  try {
    const r = await fetch(`${BASE}/key`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok) key = (await r.json())?.data ?? null;
  } catch { /* unknown */ }
  const ok = paidAllowed(key, budget);
  keyCache = { at: Date.now(), ok };
  return ok;
}

class AttemptError extends Error {
  constructor(readonly kind: FailKind, detail: string) { super(detail); }
}

function errorOf(status: number, body: string): AttemptError {
  let detail = "";
  try {
    const p = JSON.parse(body);
    detail = p?.error?.message || p?.message || "";
  } catch { /* not JSON */ }
  return new AttemptError(classify(status, body), detail || `HTTP ${status}`);
}

/**
 * Try each model in turn. Running out of credit skips the remaining paid
 * models, the free daily quota skips the remaining free ones.
 */
export async function runChain<T>(
  models: string[],
  paidOk: boolean,
  attempt: (model: string, signal: AbortSignal, started: () => void) => Promise<T>,
  { attemptMs = ATTEMPT_MS, totalMs = TOTAL_MS }: { attemptMs?: number; totalMs?: number } = {},
): Promise<{ value: T; model: string } | { error: ChainError }> {
  const deadline = Date.now() + totalMs;
  let paid = paidOk, free = true, nPaid = 0, nFree = 0;
  let last: ChainError = { kind: paidOk ? "other" : "credit", detail: "" };

  for (const model of models) {
    const isFreeModel = isFree(model);
    if (isFreeModel ? (!free || nFree >= MAX_FREE) : (!paid || nPaid >= MAX_PAID)) continue;
    const left = deadline - Date.now();
    if (left < 3000) break;
    if (isFreeModel) nFree++; else nPaid++;

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.min(attemptMs, left));
    try {
      const value = await attempt(model, ctl.signal, () => clearTimeout(timer));
      console.log(`[ai] answered by ${model}`);
      return { value, model };
    } catch (e) {
      const kind: FailKind = e instanceof AttemptError ? e.kind : "other";
      const detail = e instanceof AttemptError ? e.message : ctl.signal.aborted ? "trop lent" : "connexion impossible";
      console.log(`[ai] ${model} failed (${kind}): ${detail.slice(0, 200)}`);
      last = { kind, detail };
      if (kind === "key") break;
      if (kind === "credit") {
        paid = false;
        keyCache = { at: Date.now(), ok: false };
        // Refused for credit on a free model: the others will be as well.
        if (isFreeModel) free = false;
      }
      if (kind === "free-quota") free = false;
    } finally {
      clearTimeout(timer);
    }
  }
  return { error: last };
}

function send(apiKey: string, path: string, payload: Record<string, unknown>, signal: AbortSignal) {
  return fetch(`${BASE}${path}`, {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://stockyqod.app",
      "X-Title": "Stocky QOD",
    },
    body: JSON.stringify({
      // Paid calls only go to hosts that do not reuse the data.
      ...(isFree(String(payload.model)) ? {} : { provider: { data_collection: "deny" } }),
      ...payload,
    }),
  });
}

/**
 * A voice note → text, by a model made for it. No language is given: these
 * models detect it, also when it changes inside a sentence (darija + French).
 * An empty text is an answer (nothing was said), not a failure.
 */
export async function transcribe(
  apiKey: string, model: string, audioBase64: string, format: string, signal: AbortSignal,
): Promise<string> {
  const r = await send(apiKey, "/audio/transcriptions", { model, input_audio: { data: audioBase64, format } }, signal);
  const raw = await r.text();
  if (!r.ok) throw errorOf(r.status, raw);
  let out: any;
  try { out = JSON.parse(raw); } catch { throw new AttemptError("other", "réponse illisible"); }
  if (out?.error) throw errorOf(Number(out.error.code) || 500, raw);
  if (typeof out?.text !== "string") throw new AttemptError("other", "réponse vide");
  return out.text.trim();
}

/** A whole answer at once, for work done in the background (sorting an email). */
export async function complete(
  apiKey: string, model: string, messages: unknown[], maxTokens: number,
  signal: AbortSignal, extra: Record<string, unknown> = {},
): Promise<string> {
  const r = await send(apiKey, "/chat/completions", { model, messages, max_tokens: maxTokens, ...extra }, signal);
  const raw = await r.text();
  if (!r.ok) throw errorOf(r.status, raw);
  let out: any;
  try { out = JSON.parse(raw); } catch { throw new AttemptError("other", "réponse illisible"); }
  if (out?.error) throw errorOf(Number(out.error.code) || 500, raw);
  const content = out?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new AttemptError("other", "réponse vide");
  return content.trim();
}

/**
 * A streamed answer, returned only once its first words (or tool calls) have arrived: a model
 * can accept the request (HTTP 200) and then fail or say nothing, and that
 * must move on to the next model instead of leaving the user without a reply.
 */
export async function openStream(
  apiKey: string, model: string, messages: unknown[], maxTokens: number,
  signal: AbortSignal, started: () => void, extra: Record<string, unknown> = {},
): Promise<ReadableStream<Uint8Array>> {
  const r = await send(apiKey, "/chat/completions", { model, messages, max_tokens: maxTokens, stream: true, ...extra }, signal);
  if (!r.ok || !r.body) throw errorOf(r.status, await r.text());

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  const held: Uint8Array[] = [];
  let buffer = "";
  let ready = false;

  while (!ready) {
    const { done, value } = await reader.read();
    if (done) throw new AttemptError("other", "réponse vide");
    held.push(value);
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      let p: any;
      try { p = JSON.parse(line.slice(5).trim()); } catch { continue; }
      if (p?.error) {
        reader.cancel().catch(() => {});
        throw errorOf(Number(p.error.code) || 500, JSON.stringify(p));
      }
      const delta = p?.choices?.[0]?.delta;
      if (delta?.content?.trim?.() || delta?.tool_calls?.length) { ready = true; break; }
    }
  }
  started();

  return new ReadableStream<Uint8Array>({
    start(c) { for (const chunk of held) c.enqueue(chunk); },
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) c.close(); else c.enqueue(value);
      } catch (e) { c.error(e); }
    },
    cancel(reason) { return reader.cancel(reason); },
  });
}

/** What to tell the user when no model answered. */
export function chainErrorMessage(e: ChainError): { status: number; message: string } {
  switch (e.kind) {
    case "key":
      return { status: 500, message: "Clé OpenRouter refusée : vérifiez le secret OPENROUTER_API_KEY." };
    case "credit":
      return { status: 503, message: "Crédit OpenRouter épuisé et aucun modèle gratuit ne répond. Ajoutez du crédit ou réessayez plus tard." };
    case "free-quota":
      return { status: 429, message: "Quota gratuit OpenRouter du jour atteint. Réessayez demain ou ajoutez du crédit OpenRouter." };
    default:
      return { status: 503, message: "Aucun modèle IA ne répond pour le moment. Réessayez dans une minute." };
  }
}
