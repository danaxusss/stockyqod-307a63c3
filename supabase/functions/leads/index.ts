// Leads: quote requests caught in the sales mailboxes. Two callers only:
//   - the app, for the SUPER ADMIN: signed session, user re-read every time;
//   - the mailbox reader (leads-reader/), with the LEADS_READER_KEY secret.
// The tables behind it are closed to everyone else (20261225120000_leads.sql).

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, corsHeaders, guard, json, rateLimit, timingSafeEqual, tooMany } from "../_shared/security.ts";
import { verifySessionLive } from "../_shared/session.ts";
import { liveModels, PAID_MODELS } from "../_shared/freeModels.ts";
import { canUsePaid, chainErrorMessage, complete, dailyBudget, runChain, type ChainError } from "../_shared/aiChain.ts";
import { pushTo } from "../_shared/push.ts";
import {
  catalogueWords, detectProvider, isEmail, isMailHost, mailboxIssues, parseFacts, parseIncoming, parseItems, parseSorting, provider, sortQuestion, SORT_PROMPT, unsorted, worthAlert,
  type IncomingEmail, type LeadItem, type MailboxIssue, type SortedEmail,
} from "../_shared/leads.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64_RE = /^[A-Za-z0-9+/]{100,1400}={0,2}$/;
const STATUSES = ["nouveau", "discussion", "devis", "gagne", "perdu"];
const LEAD_COLUMNS = "id, lead_number, box, status, lost_reason, hot, confidence, reason, name, phone, email, city, language, site, other_sites, company_id, need, missing, items, discount, subject, received_at, last_inbound_at, last_outbound_at, assigned_user_id, snoozed_until, quote_id, quote_number";
// Without the encrypted password, which has no use in the browser.
const MAILBOX_COLUMNS = "id, email, provider, imap_host, imap_port, username, site, company_id, enabled, scan_days, last_checked_at, last_error, health, created_at";
const IGNORED_KEPT_DAYS = 30;
/** A mailbox that stops answering for a minute is not worth an alert. */
const ALERT_AFTER_MS = 10 * 60_000;
const NEWS_MS = 6 * 3_600_000;

/** Client emails never go to free models, which may keep what they read. */
const SORT_MODELS = ["anthropic/claude-haiku-5.5", ...PAID_MODELS];

const REWRITES: Record<string, string> = {
  court: "Raccourcis le message, garde la même langue.",
  poli: "Rends le message plus chaleureux et professionnel, garde la même langue.",
  francais: "Traduis le message en français.",
  arabe: "Traduis le message en arabe standard simple.",
  darija: "Traduis le message en darija marocaine, en lettres arabes.",
};

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const uuid = (value: unknown) => (UUID_RE.test(text(value, 60)) ? text(value, 60) : null);

class Refused extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

type AiFailure = { failure: ChainError };

async function askAi(system: string, question: string, maxTokens: number, extra: Record<string, unknown> = {}): Promise<string | AiFailure> {
  const apiKey = Deno.env.get("OPENROUTER_API_KEY");
  if (!apiKey) return { failure: { kind: "key", detail: "OPENROUTER_API_KEY" } };
  const [live, paidOk] = await Promise.all([
    liveModels(apiKey), canUsePaid(apiKey, dailyBudget(Deno.env.get("AI_DAILY_BUDGET_USD"))),
  ]);
  const chosen = text(Deno.env.get("LEADS_MODEL"), 100);
  const known = new Set((live || []).map(m => m.id));
  const models = [...new Set([...(chosen && !chosen.endsWith(":free") ? [chosen] : []), ...SORT_MODELS])].filter(m => !live || known.has(m));
  const res = await runChain(models, paidOk, (model, signal) =>
    complete(apiKey, model, [{ role: "system", content: system }, { role: "user", content: question }], maxTokens, signal, { temperature: 0, ...extra }),
  { attemptMs: 40_000, totalMs: 90_000 });
  return "error" in res ? { failure: res.error } : res.value;
}

// deno-lint-ignore no-explicit-any
type Db = any;

/** Our own mailboxes: never the client's address. */
async function ownAddresses(db: Db): Promise<string[]> {
  const { data, error } = await db.from("lead_mailboxes").select("email");
  if (error) throw error;
  return (data || []).map((m: { email: string }) => m.email);
}

/** A catalogue product only when there is no doubt: its exact reference, or the one product that matches. */
async function matchItems(db: Db, sorted: SortedEmail): Promise<LeadItem[]> {
  return await Promise.all(sorted.items.map(async item => {
    if (item.reference) {
      const { data } = await db.from("products").select("barcode").in("barcode", [item.reference, item.reference.toUpperCase()]).limit(1);
      // An unknown reference is another product than the one with a close name.
      return { barcode: data?.[0]?.barcode ?? null, label: item.label, quantity: item.quantity };
    }
    const words = catalogueWords(item.label);
    if (words) {
      const { data, error } = await db.rpc("lead_product_search", { p_search: words, p_limit: 2 });
      if (error) throw error;
      if (data?.length === 1) return { barcode: data[0].barcode, label: item.label, quantity: item.quantity };
    }
    return { barcode: null, label: item.label, quantity: item.quantity };
  }));
}

/**
 * Sorts one email. When no model can be reached the failure is returned and
 * the email must be tried again later; an answer that makes no sense sends
 * it to "À vérifier" instead, so that one odd email never blocks the others.
 */
async function sortEmail(db: Db, email: IncomingEmail, own: string[]): Promise<{ sorted: SortedEmail; items: LeadItem[] } | AiFailure> {
  // Room for the 30 products of a big order: an answer cut short is lost.
  const answer = await askAi(SORT_PROMPT, sortQuestion(email), 5000, { response_format: { type: "json_object" } });
  if (typeof answer !== "string") return answer;
  const sorted = parseSorting(answer, email, own) || unsorted(email, own);
  return { sorted, items: sorted.verdict === "ignored" ? [] : await matchItems(db, sorted) };
}

const aiRefusal = (failure: ChainError) => {
  const { status, message } = failure.kind === "credit"
    ? { status: 503, message: "Budget IA du jour atteint ou crédit OpenRouter épuisé. Les emails seront triés dès que possible." }
    : chainErrorMessage(failure);
  return new Refused(status, message);
};

async function productsOf(db: Db, leads: Array<{ items: LeadItem[] }>) {
  const barcodes = [...new Set(leads.flatMap(l => (l.items || []).map(i => i.barcode)).filter((b): b is string => !!b))];
  const products: Record<string, unknown> = {};
  for (let start = 0; start < barcodes.length; start += 100) {
    const { data, error } = await db.from("products").select("barcode, name, brand, image, price, buyprice, stock_levels").in("barcode", barcodes.slice(start, start + 100));
    if (error) throw error;
    for (const p of data || []) {
      const stock = Object.values(p.stock_levels || {}).reduce((sum: number, v) => sum + (Number(v) || 0), 0);
      products[p.barcode] = { barcode: p.barcode, name: p.name, brand: p.brand, image: p.image, price: Number(p.price) || 0, buyprice: Number(p.buyprice) || 0, stock };
    }
  }
  return products;
}

/** An agent finds a draft quote among their own when it names them as the seller. */
async function nameSeller(db: Db, quoteId: string, userId: string) {
  const [{ data: quote, error }, { data: user, error: userError }] = await Promise.all([
    db.from("quotes").select("status, customer_info").eq("id", quoteId).maybeSingle(),
    db.from("app_users").select("username, custom_seller_name").eq("id", userId).maybeSingle(),
  ]);
  if (error || userError) throw error || userError;
  if (quote?.status !== "draft" || !user) return;
  const { error: saveError } = await db.from("quotes")
    .update({ customer_info: { ...quote.customer_info, salesPerson: user.custom_seller_name || user.username } }).eq("id", quoteId);
  if (saveError) throw saveError;
}

async function mailServers(domain: string): Promise<string[]> {
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=MX`, {
      headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return [];
    const out = await r.json();
    return (out?.Answer || []).filter((a: { type: number }) => a.type === 15).map((a: { data: string }) => String(a.data).split(/\s+/).pop() || "");
  } catch { return []; }
}

// ── The mailbox reader ──────────────────────────────────────────────────
/** On the phones where the super admin turned notifications on. Never blocks the work in progress. */
async function notify(db: Db, note: Parameters<typeof pushTo>[2]) {
  try {
    const { data, error } = await db.from("app_users").select("id").eq("is_superadmin", true);
    if (error) throw error;
    await pushTo(db, data.map((a: { id: string }) => a.id), note);
  } catch (e) { console.warn("[leads] notification not sent:", (e as Error).message); }
}

/** Sends each lasting problem once to the super admin's phone. A solved one can alert again later. */
async function alertOnce(db: Db, box: { id: string; email: string; alerted: string[] }, scope: (code: string) => boolean, issues: MailboxIssue[]) {
  const fresh = issues.filter(i => !box.alerted.includes(i.code));
  const alerted = [...box.alerted.filter(c => !scope(c) || issues.some(i => i.code === c)), ...fresh.map(i => i.code)];
  if (!fresh.length && alerted.length === box.alerted.length) return;
  const { error } = await db.from("lead_mailboxes").update({ alerted }).eq("id", box.id);
  if (error) throw error;
  if (fresh.length) await notify(db, { title: `Boîte mail à réparer : ${box.email}`, body: fresh.map(i => i.text).join(" "), url: "/leads/reglages", tag: `lead-mailbox-${box.id}` });
}

async function readerAction(db: Db, action: string, body: Record<string, unknown>): Promise<unknown> {
  if (action === "reader_mailboxes") {
    const key = text(body.public_key, 1000);
    if (!BASE64_RE.test(key)) throw new Refused(400, "Invalid public key");
    const { data: settings, error: settingsError } = await db.from("lead_settings").select("reader_public_key").eq("id", "main").single();
    if (settingsError) throw settingsError;
    // The first reader is trusted; replacing it takes the super admin, so that
    // a stolen reader key alone cannot receive the next passwords.
    if (settings.reader_public_key && settings.reader_public_key !== key) throw new Refused(409, "Another reader is registered. Reset it in Stocky, Leads, Réglages.");
    const now = new Date();
    const { error: seenError } = await db.from("lead_settings").update({ reader_public_key: key, reader_seen_at: now.toISOString() }).eq("id", "main");
    if (seenError) throw seenError;
    const { error: purgeError } = await db.from("lead_mail_log").delete().eq("verdict", "ignored")
      .lt("created_at", new Date(now.getTime() - IGNORED_KEPT_DAYS * 86_400_000).toISOString());
    if (purgeError) console.warn("[leads] old lines not deleted:", purgeError.message);
    const { data, error } = await db.from("lead_mailboxes")
      .select("id, email, imap_host, imap_port, username, secret, scan_days, uid_validity, last_uid, last_checked_at").eq("enabled", true).order("created_at");
    if (error) throw error;
    return { mailboxes: data || [] };
  }

  const mailboxId = uuid(body.mailbox_id);
  if (!mailboxId) throw new Refused(400, "mailbox_id is required");

  if (action === "reader_email") {
    const messageKey = text(body.message_key, 500);
    if (!messageKey) throw new Refused(400, "message_key is required");
    const { data: seen, error: seenError } = await db.from("lead_mail_log").select("id").eq("mailbox_id", mailboxId).eq("message_key", messageKey).maybeSingle();
    if (seenError) throw seenError;
    if (seen) return { outcome: "duplicate" };
    const email = parseIncoming(body.email);
    if (!email) return { outcome: "empty" };
    const result = await sortEmail(db, email, await ownAddresses(db));
    if ("failure" in result) throw aiRefusal(result.failure);
    const { sorted, items } = result;
    const { data, error } = await db.rpc("file_lead_email", {
      p_mailbox_id: mailboxId, p_message_key: messageKey, p_verdict: sorted.verdict,
      p_email: { subject: email.subject, body: email.text, received_at: email.received_at, answered_at: email.answered_at, sender: email.from_name ? `${email.from_name} <${email.from_email}>` : email.from_email },
      p_lead: { ...sorted, items },
    });
    if (error) throw error;
    const filed = Array.isArray(data) ? data[0] : data;
    // A scan of the past weeks must not ring for each old request.
    // "merged": the same request sent to another site, already announced.
    if (sorted.verdict === "lead" && filed?.lead_id && filed.outcome !== "merged" && Date.now() - new Date(email.received_at).getTime() < NEWS_MS) {
      await notify(db, { title: `${filed.outcome === "reply" ? "Réponse de" : "Demande de prix :"} ${sorted.name || email.from_name || email.from_email}`, body: sorted.need || email.subject, url: `/leads/liste?lead=${filed.lead_id}`, tag: `lead-${filed.lead_id}` });
    }
    return { outcome: filed?.outcome };
  }

  if (action === "reader_progress") {
    const number = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) >= 0 && v !== null ? Number(v) : null);
    const failed = text(body.error, 300);
    const uid = number(body.last_uid), validity = number(body.uid_validity);
    const { data: box, error: boxError } = await db.from("lead_mailboxes").select("id, email, failing_since, alerted").eq("id", mailboxId).maybeSingle();
    if (boxError) throw boxError;
    if (!box) return { ok: true };
    const since = failed ? box.failing_since || new Date().toISOString() : null;
    const { error } = await db.from("lead_mailboxes").update({
      last_error: failed || null, failing_since: since,
      ...(failed ? {} : { last_checked_at: new Date().toISOString() }),
      ...(uid !== null && validity !== null ? { last_uid: uid, uid_validity: validity } : {}),
    }).eq("id", mailboxId);
    if (error) throw error;
    const lasting = since && Date.now() - new Date(since).getTime() >= ALERT_AFTER_MS;
    if (!failed || lasting) await alertOnce(db, box, c => c === "read", failed ? [{ code: "read", level: "error", text: failed, fix: "" }] : []);
    return { ok: true };
  }

  if (action === "reader_health") {
    const { data: box, error: boxError } = await db.from("lead_mailboxes").select("id, email, provider, health, alerted").eq("id", mailboxId).maybeSingle();
    if (boxError) throw boxError;
    if (!box) return { issues: 0 };
    const facts = parseFacts(body), issues = mailboxIssues(box, facts);
    const { error } = await db.from("lead_mailboxes").update({ health: { checked_at: new Date().toISOString(), storage: facts.storage, issues } }).eq("id", mailboxId);
    if (error) throw error;
    // Seen by two checks in a row (5 minutes apart): not a passing glitch.
    const before = ((box.health.issues || []) as MailboxIssue[]).map(i => i.code);
    await alertOnce(db, box, c => c !== "read", issues.filter(i => worthAlert(i) && before.includes(i.code)));
    return { issues: issues.length };
  }
  throw new Refused(400, "Unknown action");
}

// ── The super admin ─────────────────────────────────────────────────────
async function adminAction(db: Db, action: string, body: Record<string, unknown>, actor: { id: string; name: string }): Promise<unknown> {
  const actorName = actor.name;
  if (action === "list") {
    const [leads, ignored, mailboxes, settings, users, companies] = await Promise.all([
      db.from("leads").select(LEAD_COLUMNS).order("received_at", { ascending: false }).limit(1000),
      db.from("lead_mail_log").select("id, category, reason, sender, subject, received_at, mailbox:lead_mailboxes(site, email)").eq("verdict", "ignored").order("received_at", { ascending: false }).limit(200),
      db.from("lead_mailboxes").select(MAILBOX_COLUMNS).order("created_at"),
      db.from("lead_settings").select("response_hours, followup_days, reader_public_key, reader_seen_at").eq("id", "main").single(),
      db.from("app_users").select("id, username, custom_seller_name, phone, company_id").eq("can_create_quote", true).order("username"),
      db.from("companies").select("id, name").order("name"),
    ]);
    for (const r of [leads, ignored, mailboxes, settings, users, companies]) if (r.error) throw r.error;
    // The quote's own total: it may have been changed since.
    const quoteIds: string[] = leads.data.map((l: { quote_id: string | null }) => l.quote_id).filter(Boolean);
    const quoteTotals: Record<string, number> = {};
    for (let start = 0; start < quoteIds.length; start += 100) {
      const { data, error } = await db.from("quotes").select("id, total_amount").in("id", quoteIds.slice(start, start + 100));
      if (error) throw error;
      for (const q of data || []) quoteTotals[q.id] = Number(q.total_amount) || 0;
    }
    return {
      quote_totals: quoteTotals,
      leads: leads.data, ignored: ignored.data, mailboxes: mailboxes.data, settings: settings.data,
      agents: users.data, companies: companies.data, products: await productsOf(db, leads.data),
    };
  }

  // The app now searches its own catalogue; pages opened before that still ask here.
  if (action === "product_search") {
    const { data, error } = await db.rpc("lead_product_search", { p_search: text(body.search, 100), p_limit: 20 });
    if (error) throw error;
    return { products: (data || []).map((p: Record<string, unknown>) => ({ ...p, price: Number(p.price) || 0, buyprice: Number(p.buyprice) || 0, stock: Number(p.stock) || 0 })) };
  }

  if (action === "try_email") {
    const email = parseIncoming({ text: body.text, to: "", subject: text(body.subject, 300) });
    if (!email?.text) throw new Refused(400, "Collez le texte d'un email.");
    const result = await sortEmail(db, email, await ownAddresses(db));
    if ("failure" in result) throw aiRefusal(result.failure);
    return { ...result.sorted, items: result.items };
  }

  if (action === "rewrite") {
    const message = text(body.message, 3000), mode = REWRITES[text(body.mode, 20)];
    if (!message || !mode) throw new Refused(400, "Message vide.");
    const answer = await askAi(
      `Tu réécris un message commercial destiné à un client. ${mode} N'ajoute ni prix, ni promesse, ni information. Garde les noms, chiffres et liens. Réponds avec le message seul.`,
      message, 1200);
    if (typeof answer !== "string") throw aiRefusal(answer.failure);
    return { message: answer.slice(0, 4000) };
  }

  if (action === "detect_provider") {
    const email = text(body.email, 200).toLowerCase();
    if (!isEmail(email)) throw new Refused(400, "Adresse email invalide.");
    const known = detectProvider(email);
    return { provider: (known.id !== "autre" ? known : detectProvider(email, await mailServers(email.split("@")[1]))).id };
  }

  if (action === "save_mailbox") {
    const m = (body.mailbox || {}) as Record<string, unknown>;
    const id = uuid(m.id), email = text(m.email, 200).toLowerCase(), chosen = provider(text(m.provider, 30));
    const host = chosen.host || text(m.imap_host, 200).toLowerCase(), secret = text(m.secret, 1500), site = text(m.site, 100).toLowerCase();
    if (!isEmail(email)) throw new Refused(400, "Adresse email invalide.");
    if (!chosen.imap) throw new Refused(400, chosen.help);
    if (!isMailHost(host)) throw new Refused(400, "Serveur IMAP invalide.");
    if (!site) throw new Refused(400, "Indiquez le site ou l'activité de cette boîte.");
    if (secret ? !BASE64_RE.test(secret) : !id) throw new Refused(400, "Mot de passe manquant.");
    const scan = [0, 30, 90].includes(Number(m.scan_days)) ? Number(m.scan_days) : 0;
    const values = {
      email, provider: chosen.id, imap_host: host, imap_port: 993, username: text(m.username, 200) || email, site,
      company_id: uuid(m.company_id), enabled: m.enabled !== false, last_error: null, failing_since: null, ...(secret ? { secret } : {}),
    };
    if (!id) {
      const { error } = await db.from("lead_mailboxes").insert({ ...values, scan_days: scan });
      if (error?.code === "23505") throw new Refused(409, "Cette boîte est déjà reliée.");
      if (error) throw error;
      return { ok: true };
    }
    const { data: before, error: beforeError } = await db.from("lead_mailboxes").select("email, imap_host").eq("id", id).maybeSingle();
    if (beforeError) throw beforeError;
    if (!before) throw new Refused(404, "Boîte introuvable.");
    // The position is only valid for the mailbox it was read from.
    const moved = before.email !== email || before.imap_host !== host;
    if (moved && !secret) throw new Refused(400, "Saisissez le mot de passe de cette boîte.");
    const { error } = await db.from("lead_mailboxes").update({ ...values, ...(moved ? { scan_days: scan, uid_validity: null, last_uid: null, last_checked_at: null, health: {}, alerted: [] } : {}) }).eq("id", id);
    if (error?.code === "23505") throw new Refused(409, "Cette boîte est déjà reliée.");
    if (error) throw error;
    return { ok: true };
  }

  if (action === "delete_mailbox") {
    const id = uuid(body.id);
    if (!id) throw new Refused(400, "Boîte introuvable.");
    const { error } = await db.from("lead_mailboxes").delete().eq("id", id);
    if (error) throw error;
    return { ok: true };
  }

  if (action === "save_settings") {
    const hours = Math.floor(Number(body.response_hours)), days = Math.floor(Number(body.followup_days));
    if (!(hours >= 1 && hours <= 72) || !(days >= 1 && days <= 30)) throw new Refused(400, "Délai invalide.");
    const { error } = await db.from("lead_settings").update({ response_hours: hours, followup_days: days, updated_at: new Date().toISOString() }).eq("id", "main");
    if (error) throw error;
    return { ok: true };
  }

  if (action === "test_alert") {
    const endpoint = text(body.endpoint, 1000);
    if (!endpoint) throw new Refused(400, "Appareil inconnu.");
    const result = await pushTo(db, [actor.id], { title: "Alertes activées", body: "Les nouvelles demandes de prix arriveront ici.", url: "/leads", tag: "lead-test" }, endpoint);
    if (!result.configured) throw new Refused(503, "Les notifications ne sont pas configurées sur le serveur (clés VAPID).");
    if (!result.devices) throw new Refused(409, "Cet appareil n'est pas enregistré. Réactivez les alertes.");
    if (!result.sent) throw new Refused(502, "Le service de notifications de cet appareil a refusé l'envoi.");
    return { ok: true };
  }

  if (action === "reset_reader") {
    const { error } = await db.from("lead_settings").update({ reader_public_key: null, reader_seen_at: null }).eq("id", "main");
    if (error) throw error;
    return { ok: true };
  }

  if (action === "rescue") {
    // The content was not kept: the lead starts with the sender and subject.
    const id = uuid(body.id);
    if (!id) throw new Refused(400, "Email introuvable.");
    const { data: row, error } = await db.from("lead_mail_log").update({ verdict: "rescued" }).eq("id", id).eq("verdict", "ignored")
      .select("sender, subject, received_at, mailbox:lead_mailboxes(id, site, email, company_id)").maybeSingle();
    if (error) throw error;
    if (!row) throw new Refused(404, "Email introuvable.");
    const [, name, address] = /^(.*?)\s*<([^<>]*)>$/.exec(row.sender) || [null, "", row.sender];
    const { data: lead, error: leadError } = await db.from("leads").insert({
      name: name || address, email: isEmail(address || "") ? address!.toLowerCase() : "", subject: row.subject, need: row.subject, site: row.mailbox.site,
      mailbox_id: row.mailbox.id, company_id: row.mailbox.company_id, received_at: row.received_at, last_inbound_at: row.received_at, confidence: 100,
      reason: "Récupéré à la main", body: `Le texte de cet email n'a pas été gardé. Il est dans la boîte ${row.mailbox.email}.`,
    }).select("id").single();
    if (leadError) {
      await db.from("lead_mail_log").update({ verdict: "ignored" }).eq("id", id);
      throw leadError;
    }
    await db.from("lead_mail_log").update({ lead_id: lead.id }).eq("id", id);
    return { id: lead.id };
  }

  // Everything below is about one lead.
  const id = uuid(body.id);
  if (!id) throw new Refused(400, "Lead introuvable.");
  const { data: lead, error: leadError } = await db.from("leads").select(`${LEAD_COLUMNS}, body`).eq("id", id).maybeSingle();
  if (leadError) throw leadError;
  if (!lead) throw new Refused(404, "Lead introuvable.");
  const save = async (values: Record<string, unknown>) => {
    const { error } = await db.from("leads").update({ ...values, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw error;
  };
  const reply = async () => {
    const [{ data: fresh, error }, { data: messages, error: messagesError }] = await Promise.all([
      db.from("leads").select(`${LEAD_COLUMNS}, body`).eq("id", id).single(),
      db.from("lead_messages").select("id, channel, direction, subject, body, author, sent_at").eq("lead_id", id).order("sent_at"),
    ]);
    if (error || messagesError) throw error || messagesError;
    return { lead: fresh, messages, products: await productsOf(db, [fresh]) };
  };

  if (action === "get") return await reply();

  if (action === "update") {
    const v = (body.values || {}) as Record<string, unknown>;
    const values: Record<string, unknown> = {};
    for (const [field, max] of [["name", 120], ["phone", 40], ["city", 80], ["need", 500]] as const) if (field in v) values[field] = text(v[field], max);
    if ("email" in v) {
      const email = text(v.email, 200).toLowerCase();
      if (email && !isEmail(email)) throw new Refused(400, "Adresse email invalide.");
      values.email = email;
    }
    if ("status" in v) {
      if (!STATUSES.includes(String(v.status))) throw new Refused(400, "Statut inconnu.");
      values.status = v.status;
      values.lost_reason = v.status === "perdu" ? text(v.lost_reason, 120) || null : null;
      values.snoozed_until = null;
    }
    if (v.box === "leads") values.box = "leads";
    if ("items" in v || "discount" in v) {
      if (lead.quote_id) throw new Refused(409, "Le devis existe déjà : modifiez-le dans Devis.");
      if ("items" in v) {
        const items = parseItems(v.items);
        if (!items) throw new Refused(400, "Quantité, prix ou produit invalide.");
        values.items = items;
      }
      if ("discount" in v) {
        const discount = Number(v.discount);
        if (!(discount >= 0 && discount <= 50)) throw new Refused(400, "La remise va de 0 à 50 %.");
        values.discount = discount;
      }
    }
    if ("assigned_user_id" in v) values.assigned_user_id = uuid(v.assigned_user_id);
    if ("snoozed_until" in v) {
      const until = v.snoozed_until ? new Date(text(v.snoozed_until, 40)) : null;
      if (until && Number.isNaN(until.getTime())) throw new Refused(400, "Date invalide.");
      values.snoozed_until = until ? until.toISOString() : null;
    }
    if (!Object.keys(values).length) throw new Refused(400, "Rien à enregistrer.");
    if (values.assigned_user_id && lead.quote_id) await nameSeller(db, lead.quote_id, String(values.assigned_user_id));
    await save(values);
    return await reply();
  }

  if (action === "reread") {
    if (lead.quote_id || lead.items.some((i: LeadItem) => i.barcode || i.name)) throw new Refused(409, "Ce lead a déjà ses produits.");
    const email = parseIncoming({ from_name: lead.name, from_email: lead.email, to: "", subject: lead.subject, text: lead.body, received_at: lead.received_at });
    if (!email) throw new Refused(400, "Cet email est vide.");
    const result = await sortEmail(db, email, await ownAddresses(db));
    if ("failure" in result) throw aiRefusal(result.failure);
    const { sorted, items } = result;
    if (!sorted.confidence) throw new Refused(422, "L'IA n'a pas pu lire cet email. Ajoutez les produits à la main.");
    // A person already chose to keep this lead: only its content changes.
    await save({
      items, hot: sorted.hot, need: sorted.need || lead.need, missing: sorted.missing, name: sorted.name || lead.name,
      phone: sorted.phone || lead.phone, email: sorted.email || lead.email, city: sorted.city || lead.city, language: sorted.language,
    });
    return await reply();
  }

  if (action === "add_message") {
    const channel = text(body.channel, 20), direction = body.direction === "in" ? "in" : "out", message = text(body.message, 5000);
    if (!["email", "whatsapp", "note"].includes(channel) || !message) throw new Refused(400, "Message vide.");
    const now = new Date().toISOString();
    const { error } = await db.from("lead_messages").insert({ lead_id: id, channel, direction, body: message, author: direction === "out" ? actorName : lead.name, sent_at: now });
    if (error) throw error;
    if (channel !== "note") {
      await save(direction === "in" ? { last_inbound_at: now, snoozed_until: null } : {
        last_outbound_at: now, box: "leads",
        ...(body.with_quote === true && lead.quote_id && ["nouveau", "discussion"].includes(lead.status) ? { status: "devis" } : lead.status === "nouveau" ? { status: "discussion" } : {}),
      });
    }
    return await reply();
  }

  if (action === "delete_message") {
    // WhatsApp and the mail app open outside Stocky: a message noted as sent
    // may not have been. Taking it back also takes back what it changed.
    const { data: gone, error } = await db.from("lead_messages").delete().eq("id", uuid(body.message_id)).eq("lead_id", id).eq("direction", "out").select("id");
    if (error) throw error;
    if (!gone?.length) throw new Refused(404, "Message introuvable.");
    const { data: last, error: lastError } = await db.from("lead_messages").select("sent_at").eq("lead_id", id).eq("direction", "out").neq("channel", "note").order("sent_at", { ascending: false }).limit(1);
    if (lastError) throw lastError;
    await save({ last_outbound_at: last?.[0]?.sent_at ?? null, ...(!last?.length && ["discussion", "devis"].includes(lead.status) ? { status: "nouveau" } : {}) });
    return await reply();
  }

  if (action === "ignore") {
    if (lead.quote_id) throw new Refused(409, "Ce lead a un devis : marquez-le perdu.");
    // Its content goes, its line stays in "Ignorés" for 30 days.
    const { error: logError } = await db.from("lead_mail_log").update({ verdict: "ignored", reason: "Écarté à la main", created_at: new Date().toISOString() }).eq("lead_id", id);
    if (logError) throw logError;
    const { error } = await db.from("leads").delete().eq("id", id).is("quote_id", null);
    if (error) throw error;
    return { ok: true };
  }

  if (action === "convert") {
    const company = uuid(body.company_id);
    if (!company) throw new Refused(400, "Choisissez la société du devis.");
    const { data, error } = await db.rpc("convert_lead", { p_lead_id: id, p_company_id: company, p_actor_name: actorName });
    if (error) {
      const known: Record<string, string> = {
        "Lead already has a quote": "Ce lead a déjà un devis.", "Confirm the lead first": "Confirmez d'abord que c'est un client.",
        "Company not found": "Société introuvable.", "Lead has no products": "Ajoutez au moins un produit.",
        "Choose a catalogue product for every line": "Choisissez un produit ou donnez un prix pour chaque ligne.",
      };
      if (known[error.message]) throw new Refused(409, known[error.message]);
      throw error;
    }
    return { ...(await reply() as object), quote: Array.isArray(data) ? data[0] : data };
  }

  throw new Refused(400, "Action inconnue.");
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { error: "POST required" }, 405);
  if (Number(req.headers.get("content-length") || 0) > 250_000) return json(req, { error: "Request too large" }, 413);

  const ip = clientIp(req);
  try {
    const body = await req.json().catch(() => null);
    const action = text(body?.action, 40);
    if (!action) return json(req, { error: "action is required" }, 400);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const refuse = async () => {
      // Only refused calls use this budget, and it fails closed.
      const v = await rateLimit("leads:denied", ip, 10, 15 * 60, true);
      console.warn(`[leads] refused action=${action} ip=${ip}`);
      return v.allowed ? json(req, { error: "Accès réservé au super administrateur." }, 403) : tooMany(req, v);
    };

    if (action.startsWith("reader_")) {
      const expected = Deno.env.get("LEADS_READER_KEY") || "";
      if (expected.length < 32 || !timingSafeEqual(req.headers.get("x-leads-reader-key") || "", expected)) return await refuse();
      const blocked = await guard(req, [{ bucket: "leads:reader", id: "reader", max: 300, window: 60 }]);
      return blocked || json(req, await readerAction(db, action, body));
    }

    const session = await verifySessionLive(db, body.session_token);
    if (!session) return json(req, { error: "Session expirée : reconnectez-vous." }, 401);
    if (!session.user.is_superadmin) return await refuse();
    const blocked = await guard(req, [{ bucket: "leads:admin", id: session.user.id, max: 240, window: 60 }]);
    if (blocked) return blocked;
    return json(req, await adminAction(db, action, body, { id: session.user.id, name: session.user.custom_seller_name || session.user.username }));
  } catch (e) {
    if (e instanceof Refused) return json(req, { error: e.message }, e.status);
    // Never log what an email says.
    console.error("[leads] error:", (e as { code?: string })?.code || "", (e as Error)?.message || e);
    return json(req, { error: "Erreur du serveur Leads. Réessayez." }, 500);
  }
});
