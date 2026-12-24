import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, guard } from "../_shared/security.ts";
import { verifySessionLive } from "../_shared/session.ts";
import { audioModelChain, chatModelChain, liveModels } from "../_shared/freeModels.ts";
import { canUsePaid, chainErrorMessage, complete, dailyBudget, openStream, runChain } from "../_shared/aiChain.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Every message re-sends the conversation, so cap what one request can cost.
const MAX_HISTORY = 30;
const MAX_CHARS = 4000;
const MAX_ANSWER_TOKENS = 2500;

const ARABIC_RE = /[\u0600-\u06FF]/;

function removeAccents(str: string): string {
  return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Product names in the catalogue are in French. When the user writes in
 * Arabic / Darija (or the literal words matched nothing), ask a model
 * for French search keywords.
 */
async function frenchKeywords(models: string[], paidOk: boolean, text: string, apiKey: string): Promise<string[]> {
  const res = await runChain(models, paidOk, (model, signal) => complete(apiKey, model, [
    { role: "system", content: "Tu convertis une demande client (français, arabe, darija marocaine ou anglais) en mots-clés de recherche produit EN FRANÇAIS, tels qu'ils apparaissent dans les noms d'un catalogue de matériel professionnel CHR (restaurants, hôtels, cafés, boulangeries : armoires et vitrines réfrigérées, fours, friteuses, machines à café, vaisselle, inox…). Réponds UNIQUEMENT par 1 à 4 mots-clés séparés par des espaces, sans ponctuation, au singulier. Exemples: \"bghit chi frigo\" → \"refrigere armoire\" ; \"عندكم فران ديال البيتزا\" → \"four pizza\" ; \"coffee machine\" → \"machine cafe\"." },
    { role: "user", content: text },
  ], 1000, signal));
  if ("error" in res) return [];
  return removeAccents(res.value.split("\n")[0]).toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 4);
}

// Chat costs AI credits per message — cap per-IP usage.
const LIMITS = {
  burst: { max: 15,   window: 60 },
  hour:  { max: 150,  window: 60 * 60 },
  day:   { max: 1000, window: 24 * 60 * 60 },
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const ip = clientIp(req);
    const blocked = await guard(req, [
      { bucket: "ai-chat:burst", id: ip, max: LIMITS.burst.max, window: LIMITS.burst.window,
        message: "Vous écrivez trop vite. Patientez quelques secondes." },
      { bucket: "ai-chat:hour", id: ip, max: LIMITS.hour.max, window: LIMITS.hour.window,
        message: "Quota horaire de l'assistant atteint." },
      { bucket: "ai-chat:day", id: ip, max: LIMITS.day.max, window: LIMITS.day.window,
        message: "Quota journalier de l'assistant atteint." },
    ]);
    if (blocked) return blocked;

    const body = await req.json();
    const { messages, company_id, username } = body;

    // Only signed-in Stocky users may spend the AI budget.
    const sessionCheck = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    if (!(await verifySessionLive(sessionCheck, body?.session_token))) {
      return new Response(JSON.stringify({ error: "Session expirée : reconnectez-vous." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (body?.mode !== "transcribe" && (!messages || !Array.isArray(messages))) {
      return new Response(JSON.stringify({ error: "messages array required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const OPENROUTER_API_KEY = Deno.env.get("OPENROUTER_API_KEY");
    if (!OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY not configured");

    // Paid models while there is credit and today's budget is not spent.
    const [live, paidOk] = await Promise.all([
      liveModels(OPENROUTER_API_KEY),
      canUsePaid(OPENROUTER_API_KEY, dailyBudget(Deno.env.get("AI_DAILY_BUDGET_USD"))),
    ]);

    // ── Voice note → text ──────────────────────────────────────────────
    if (body?.mode === "transcribe") {
      const audio = typeof body.audio === "string" ? body.audio : "";
      if (!audio || audio.length > 4_000_000) {
        return new Response(JSON.stringify({ error: "Enregistrement vide ou trop long." }), {
          status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const res = await runChain(
        audioModelChain(live, Deno.env.get("AUDIO_MODELS")), paidOk,
        (model, signal) => complete(OPENROUTER_API_KEY, model, [{
          role: "user",
          content: [
            { type: "text", text: "Transcris exactement ce message vocal dans sa langue d'origine (français, arabe, darija marocaine ou anglais ; garde le darija tel quel). Réponds UNIQUEMENT par la transcription, sans commentaire. Si rien n'est audible, réponds exactement : INAUDIBLE" },
            { type: "input_audio", input_audio: { data: audio, format: "wav" } },
          ],
        }], 2000, signal),
      );
      if ("error" in res) {
        const { status, message } = chainErrorMessage(res.error);
        return new Response(JSON.stringify({ error: `Transcription indisponible. ${message}` }), {
          status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const heard = res.value.replace(/<think>[\s\S]*?<\/think>/g, "").trim().replace(/^["«]\s*|\s*["»]$/g, "").trim();
      const cleaned = /^\W*inaudible\W*$/i.test(heard) ? "" : heard;
      return new Response(JSON.stringify({ text: cleaned }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Load company AI settings if company_id provided
    let aiModel = Deno.env.get("AI_MODEL") || "";
    let customSystemPrompt = "";

    if (company_id) {
      const { data: company } = await supabase
        .from("companies")
        .select("ai_model, ai_system_prompt, ai_enabled")
        .eq("id", company_id)
        .maybeSingle();

      if (company) {
        if (company.ai_enabled === false) {
          return new Response(JSON.stringify({ error: "L'assistant IA est désactivé." }), {
            status: 403,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (company.ai_model) aiModel = company.ai_model;
        if (company.ai_system_prompt) customSystemPrompt = company.ai_system_prompt;
      }
    }

    // Extract the last user message for product search
    const history = messages
      .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
      .slice(-MAX_HISTORY)
      .map((m: any) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
    const lastUserMsg = [...history].reverse().find((m: any) => m.role === "user")?.content || "";
    const normalized = removeAccents(lastUserMsg).toLowerCase();

    const stopWords = new Set([
      "les", "des", "une", "pour", "avec", "dans", "sur", "par", "que", "qui",
      "est", "sont", "pas", "plus", "mon", "ton", "son", "nos", "vos", "cette",
      "ces", "tout", "tous", "quel", "quels", "quelle", "quelles", "cherche",
      "besoin", "voudrais", "veux", "faut", "client", "produit", "produits",
      "article", "articles", "avez", "vous", "nous", "ils", "elle", "elles",
      "aussi", "mais", "donc", "comme", "bien", "tres", "peu", "trop", "prix",
      "cher", "gamme", "oui", "non", "merci", "bonjour", "monsieur", "madame",
      "nom", "prenom", "telephone", "tel", "adresse", "ville", "devis", "creer",
      "faire", "etablir", "preparer", "client", "ok", "parfait", "super",
    ]);

    const keywords = normalized
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .filter((w: string) => w.length > 2 && !stopWords.has(w))
      .map((w: string) => w.replace(/s$/, ""));

    const modelChain = chatModelChain(live, aiModel);

    console.log("Search keywords:", keywords);

    let products: any[] = [];

    if (keywords.length > 0) {
      let query = supabase
        .from("products")
        .select("barcode, name, brand, price, reseller_price, stock_levels");

      for (const kw of keywords) {
        query = query.ilike("name", `%${kw}%`);
      }

      const { data, error } = await query.limit(15);
      if (!error && data) products = data;

      // Fallback: longest keyword alone
      if (products.length === 0 && keywords.length > 0) {
        const mainKw = [...keywords].sort((a, b) => b.length - a.length)[0];
        const { data: fallbackData } = await supabase
          .from("products")
          .select("barcode, name, brand, price, reseller_price, stock_levels")
          .ilike("name", `%${mainKw}%`)
          .limit(15);
        if (fallbackData) products = fallbackData;
      }
    }

    // Arabic / Darija / English: the catalogue is in French. When the literal
    // words found nothing, ask a model for French keywords and retry.
    if (products.length === 0 && (ARABIC_RE.test(lastUserMsg) || keywords.length > 0)) {
      const fr = await frenchKeywords(modelChain, paidOk, lastUserMsg, OPENROUTER_API_KEY);
      console.log("Translated keywords:", fr);
      const frKw = fr.filter((w) => !stopWords.has(w)).map((w) => w.replace(/s$/, ""));
      if (frKw.length) {
        let q = supabase.from("products").select("barcode, name, brand, price, reseller_price, stock_levels");
        for (const kw of frKw) q = q.ilike("name", `%${kw}%`);
        const { data } = await q.limit(15);
        if (data?.length) products = data;
        else {
          // Any of the word stems ("refrigere" → "refrig") — names vary in form.
          const stems = [...new Set(frKw.map((w) => w.slice(0, 6)))];
          const { data: d2 } = await supabase.from("products")
            .select("barcode, name, brand, price, reseller_price, stock_levels")
            .or(stems.map((st) => `name.ilike.%${st}%`).join(",")).limit(15);
          if (d2) products = d2;
        }
      }
    }

    console.log(`Found ${products.length} products`);

    const productCatalog = products.length > 0
      ? products.map((p: any, i: number) => {
          const totalStock = Object.values(p.stock_levels || {}).reduce(
            (sum: number, v: any) => sum + (Number(v) || 0), 0
          );
          return `${i + 1}. [BARCODE:${p.barcode}] ${p.name} | ${p.brand || "N/A"} | ${p.price} DH (rev: ${p.reseller_price} DH) | Stock: ${totalStock}`;
        }).join("\n")
      : "Aucun produit trouvé pour cette recherche.";

    const systemPrompt = `Tu es un assistant commercial expert intégré à un logiciel de gestion de stock et de devis.
Tu DOIS UNIQUEMENT travailler avec les produits présents dans la base de données ci-dessous.
Tu ne consultes JAMAIS Internet, Google, ou une source externe. Tu n'inventes JAMAIS de produits, de barcodes ou de prix.
LANGUE : réponds TOUJOURS dans la langue du dernier message de l'utilisateur (français, anglais, arabe ou darija marocaine — si l'utilisateur écrit en darija, réponds en darija, avec le même alphabet que lui). Les noms de produits restent tels qu'ils sont dans le catalogue. Le bloc QUOTE_DRAFT reste toujours identique (JSON).
Réponses courtes et claires : elles peuvent être lues à voix haute.
${username ? `L'utilisateur connecté est : ${username}.` : ""}

═══════════════════════════════════════════════
CATALOGUE ACTUEL (${products.length} produit(s) trouvé(s) pour cette requête) :
${productCatalog}
═══════════════════════════════════════════════

━━━ PRÉSENTATION DES PRODUITS ━━━
Pour chaque produit trouvé, utilise ce format :

**Nom du produit**
- Code : [BARCODE:xxxxx]
- Marque : ...
- Prix public : X DH | Prix revendeur : Y DH
- Stock : Z unités

Si plus de 10 résultats → demande de préciser : gamme de prix, usage (pro/domestique), marque préférée, taille/capacité.
Si aucun résultat → dis-le clairement et propose des termes de recherche alternatifs.
Ne montre JAMAIS le prix d'achat (buyprice).

━━━ MODE DEVIS ━━━
Active ce mode quand l'utilisateur demande à créer un devis ou fournit une liste de produits.

ÉTAPE 1 — IDENTIFICATION ET CONFIRMATION DES PRODUITS :
- Pour chaque article demandé, recherche dans le catalogue et présente ce qui correspond
- Si plusieurs variantes → demande laquelle
- Confirme la quantité pour chaque produit confirmé
- Note les articles introuvables dans le catalogue (ne les invente pas, ne les cherche pas ailleurs)

ÉTAPE 2 — INFORMATIONS CLIENT :
Une fois tous les produits confirmés, demande en UN SEUL message :
"Parfait ! Pour finaliser le devis, j'ai besoin des informations du client :
• Nom complet ?
• Numéro de téléphone ?
• Adresse ?
• Ville ?"

ÉTAPE 3 — GÉNÉRATION DU DEVIS :
Quand tu as confirmé : ✅ les produits + quantités ET ✅ les infos client :

1. Annonce que le devis est prêt
2. Si des produits étaient introuvables, mentionne-les brièvement
3. Place EXACTEMENT à la fin de ta réponse, sur une seule ligne continue, ce bloc JSON :

[QUOTE_DRAFT:{"customer":{"fullName":"NOM COMPLET","phoneNumber":"TELEPHONE","address":"ADRESSE","city":"VILLE","salesPerson":"IA"},"items":[{"barcode":"CODE_BARCODE","quantity":1,"priceType":"normal"}],"missing_products":["produit manquant 1","produit manquant 2"],"notes":"Devis créé par IA. Articles ajoutés: X. Produits non trouvés dans le catalogue: Y, Z."}]

Règles STRICTES pour le QUOTE_DRAFT :
- "items" : uniquement les produits CONFIRMÉS avec leurs vrais barcodes du catalogue
- "missing_products" : liste des articles demandés mais absents du catalogue (tableau vide [] si aucun)
- "notes" : résumé court (ex: "Devis IA: 3 articles. Introuvable dans catalogue: TV Samsung 65'")
- Si aucun produit manquant : "missing_products":[] et ne mentionne pas les manquants dans les notes
- "salesPerson" : toujours "IA"
${customSystemPrompt ? `\n━━━ INSTRUCTIONS SPÉCIALES DU SUPERADMIN ━━━\n${customSystemPrompt}` : ""}`;

    const chat = [{ role: "system", content: systemPrompt }, ...history];
    const res = await runChain(modelChain, paidOk, (model, signal, started) =>
      openStream(OPENROUTER_API_KEY, model, chat, MAX_ANSWER_TOKENS, signal, started));
    if ("error" in res) {
      const { status, message } = chainErrorMessage(res.error);
      return new Response(JSON.stringify({ error: message }), {
        status, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(res.value, {
      headers: { ...corsHeaders, "Content-Type": "text/event-stream" },
    });
  } catch (e) {
    console.error("ai-product-suggest error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
