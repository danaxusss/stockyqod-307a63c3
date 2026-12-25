// The assistant's server side: it keeps the OpenRouter key, picks the model
// and streams its answer. Three modes:
//   warm        called when the assistant opens, so the first question does
//               not wait for the start-up reads
//   transcribe  a voice note → text
//   (chat)      one step of a conversation: an answer, or the tools to run.
//               The app runs them and calls again with the results.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, guard } from "../_shared/security.ts";
import { verifySessionLive } from "../_shared/session.ts";
import { chatModelChain, isFree, liveModels, speechModelChain } from "../_shared/freeModels.ts";
import { canUsePaid, chainErrorMessage, dailyBudget, openStream, runChain, transcribe } from "../_shared/aiChain.ts";
import { cleanConversation, conversationFor, systemPrompt, toolsFor } from "../_shared/assistant.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Expose-Headers": "x-ai-model",
};

const MAX_ANSWER_TOKENS = 2500;
/** 60 s of the recorder's audio is about 0.5 MB; WAV from an old phone 2.6 MB. */
const MAX_AUDIO_BASE64 = 4_000_000;
const AUDIO_FORMATS = new Set(["webm", "m4a", "ogg", "mp3", "wav", "aac"]);

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const apiKey = Deno.env.get("OPENROUTER_API_KEY");
    if (!apiKey) return reply({ error: "OPENROUTER_API_KEY n'est pas configurée." }, 500);

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const ip = clientIp(req);
    const body = await req.json();
    const warm = body?.mode === "warm";
    const received = Date.now();

    // Everything that does not depend on the answer of another runs together.
    // One question takes two or three calls (tools), hence the limits.
    const [session, blocked, live, paidOk] = await Promise.all([
      verifySessionLive(db, body?.session_token),
      warm ? null : guard(req, [
        { bucket: "assistant:burst", id: ip, max: 60, window: 60, message: "Trop de messages d'un coup. Patientez quelques secondes." },
        { bucket: "assistant:day", id: ip, max: 3000, window: 24 * 60 * 60, message: "Quota journalier de l'assistant atteint." },
      ]),
      liveModels(apiKey),
      canUsePaid(apiKey, dailyBudget(Deno.env.get("AI_DAILY_BUDGET_USD"))),
    ]);
    // Only signed-in Stocky users may spend the AI budget.
    if (!session) return reply({ error: "Session expirée : reconnectez-vous." }, 401);
    if (blocked) return new Response(blocked.body, { status: blocked.status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    if (warm) return reply({ ok: true });

    // The user's own company, not the one the request names (a superadmin has none).
    const companyId = session.user.company_id || body?.company_id;
    const { data: company } = companyId
      ? await db.from("companies").select("ai_model, ai_system_prompt, ai_enabled").eq("id", companyId).maybeSingle()
      : { data: null };
    if (company?.ai_enabled === false) return reply({ error: "L'assistant IA est désactivé." }, 403);

    // ── Voice note → text ────────────────────────────────────────────────
    if (body?.mode === "transcribe") {
      const audio = typeof body.audio === "string" ? body.audio : "";
      const format = String(body.format || "");
      if (!audio || audio.length > MAX_AUDIO_BASE64 || !AUDIO_FORMATS.has(format)) {
        return reply({ error: "Enregistrement vide ou trop long." }, 400);
      }
      const started = Date.now();
      const res = await runChain(speechModelChain(Deno.env.get("SPEECH_MODELS")), paidOk,
        (model, signal) => transcribe(apiKey, model, audio, format, signal), { attemptMs: 12_000, totalMs: 40_000 });
      if ("error" in res) {
        const { status, message } = chainErrorMessage(res.error);
        return reply({ error: `Transcription indisponible. ${message}` }, status);
      }
      console.log(`[assistant] voice ${Math.round(audio.length * 0.75 / 1024)} KB in ${Date.now() - started} ms`);
      return reply({ text: res.value, model: res.model });
    }

    // ── One step of the conversation ─────────────────────────────────────
    const messages = cleanConversation(body?.messages);
    if (!messages.length) return reply({ error: "Message vide." }, 400);

    const today = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Casablanca", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date())
      + ` (${new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Casablanca" }).format(new Date())})`;

    const question = messages.filter((m) => m.role === "user").pop()?.content || undefined;
    const asked = Date.now();
    const res = await runChain(
      chatModelChain(live, company?.ai_model || Deno.env.get("AI_MODEL")), paidOk,
      (model, signal, started) => {
        const free = isFree(model);
        const tools = toolsFor(body?.tools, free);
        const system = systemPrompt({
          userName: session.user.custom_seller_name || session.user.username,
          today,
          page: typeof body?.page === "string" ? body.page.slice(0, 80) : undefined,
          tools: tools.map((t) => t.function.name),
          extra: company?.ai_system_prompt || undefined,
          question,
        });
        const chat = [{ role: "system", content: system }, ...conversationFor(messages, { free, sameModel: body?.last_model === model })];
        return openStream(apiKey, model, chat, MAX_ANSWER_TOKENS, signal, started, {
          ...(tools.length ? { tools } : {}),
          temperature: 0.3,
          // The notes must come back to the app: some models refuse tool
          // results that arrive without them.
          reasoning: { effort: "low" },
        });
      },
      { attemptMs: 15_000 },
    );
    if ("error" in res) {
      const { status, message } = chainErrorMessage(res.error);
      return reply({ error: message }, status);
    }
    console.log(`[assistant] step: checks ${asked - received} ms, first words ${Date.now() - asked} ms`);
    return new Response(res.value, { headers: { ...corsHeaders, "Content-Type": "text/event-stream", "x-ai-model": res.model } });
  } catch (e) {
    console.error("assistant error:", e);
    return reply({ error: "L'assistant a rencontré une erreur. Réessayez." }, 500);
  }
});
