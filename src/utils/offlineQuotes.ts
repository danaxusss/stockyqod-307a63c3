import type { Quote, QuoteItem } from '../types';
import { offlineStore, type PendingQuote } from './offlineStore';
import { ActivityLogger } from './activityLogger';
import { SupabaseClientsService } from './supabaseClients';
import { SupabaseQuotesService, type QuoteServerState } from './supabaseQuotes';
import { readSession } from './session';

/**
 * Quotes saved without internet. They wait in the device's own database and
 * are sent when the connection is back (startPendingQuotesSync). A quote only
 * leaves the queue once the server has it.
 */

/** A connection that is up but does not answer counts as no connection. */
const SAVE_TIMEOUT_MS = 15_000;
const RETRY_EVERY_MS = 60_000;

class NoAnswerError extends Error {}

export function isNetworkError(error: unknown): boolean {
  if (error instanceof NoAnswerError) return true;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error);
  // Chrome, Safari and Firefox each word it their own way.
  return /failed to fetch|load failed|networkerror|network request failed|network connection was lost|appears to be offline|fetch failed/i.test(message);
}

function answered<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new NoAnswerError('Le serveur ne répond pas')), SAVE_TIMEOUT_MS); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

// ── Listeners (menu counter, quotes list) ────────────────────────────────────
const listeners = new Set<() => void>();
export function onPendingQuotesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const changed = () => listeners.forEach(listener => listener());

const currentUserId = () => readSession()?.user?.id ?? null;

/** Quotes of the signed-in user still waiting on this device, newest first. */
export async function pendingQuotes(): Promise<PendingQuote[]> {
  const userId = currentUserId();
  if (!userId) return [];
  const all = await offlineStore.allQuotes();
  return all.filter(entry => entry.userId === userId).sort((a, b) => b.queuedAt - a.queuedAt);
}

export async function pendingQuote(id: string): Promise<PendingQuote | undefined> {
  const entry = await offlineStore.getQuote(id);
  return entry && entry.userId === currentUserId() ? entry : undefined;
}

export async function discardPendingQuote(id: string): Promise<void> {
  await offlineStore.deleteQuote(id);
  changed();
}

export type SaveResult = { where: 'server' | 'device'; /** To pass to the next save of the same quote. */ base: string | null };

/**
 * Save a quote on the server, or on this device when there is no connection.
 * `base`: the server copy's last change when the quote was opened (null for a
 * new quote). Errors other than a missing connection are thrown as before.
 */
export async function saveQuoteAnywhere(quote: Quote, base: string | null): Promise<SaveResult> {
  if (navigator.onLine) {
    try {
      await answered(SupabaseQuotesService.saveQuote(quote));
      // An earlier version still waiting must not overwrite this one.
      await offlineStore.deleteQuote(quote.id).catch(() => undefined);
      changed();
      const server = await answered(SupabaseQuotesService.getServerState(quote.id)).catch(() => null);
      return { where: 'server', base: server?.updated_at ?? new Date().toISOString() };
    } catch (error) {
      if (!isNetworkError(error)) throw error;
    }
  }
  const session = readSession();
  if (!session?.user?.id) throw new Error('Session expirée : reconnectez-vous pour enregistrer ce devis');
  const earlier = await pendingQuote(quote.id);
  const entry: PendingQuote = {
    id: quote.id,
    quote: { ...quote, createdBy: quote.createdBy || session.user.username },
    userId: session.user.id,
    base: earlier ? earlier.base : base,
    queuedAt: Math.max(Date.now(), (earlier?.queuedAt ?? 0) + 1),
  };
  await offlineStore.putQuote(entry);
  changed();
  return { where: 'device', base: entry.base };
}

// ── Sending ──────────────────────────────────────────────────────────────────

const line = (item: QuoteItem) => [item.product?.barcode ?? '', Number(item.quantity), Number(item.unitPrice), Number(item.discount ?? 0)];

/** The server already has this very version (an answer lost on the way back). */
function sameContent(server: QuoteServerState, quote: Quote): boolean {
  const items = (Array.isArray(server.items) ? server.items : []) as QuoteItem[];
  const customer = (server.customer_info || {}) as Quote['customer'];
  return server.status === quote.status
    && Math.abs(Number(server.total_amount) - quote.totalAmount) < 0.005
    && (server.notes || '') === (quote.notes || '')
    && (customer.fullName || '') === (quote.customer.fullName || '')
    && (customer.phoneNumber || '') === (quote.customer.phoneNumber || '')
    && JSON.stringify(items.map(line)) === JSON.stringify(quote.items.map(line));
}

/**
 * The quote changed on the server after this device opened it. Neither
 * version is lost: the device's one becomes a separate draft.
 */
function asCopy(entry: PendingQuote): PendingQuote {
  const id = crypto.randomUUID();
  const quote: Quote = { ...entry.quote, id, quoteNumber: `${entry.quote.quoteNumber}-HL${id.slice(0, 3).toUpperCase()}`, status: 'draft', commandNumber: undefined };
  return { ...entry, id, quote, base: null, queuedAt: entry.queuedAt + 1, error: undefined };
}

/** The client file, as the quote page does online. Never blocks the quote. */
async function saveClientOf(quote: Quote): Promise<void> {
  const phone = quote.customer.phoneNumber?.trim();
  const name = quote.customer.fullName?.trim();
  if (!phone || !name) return;
  // A new number under a known name: the page would ask which client it is.
  // Nobody is there to answer, so no second client file is created.
  if (!(await SupabaseClientsService.getClientByPhone(phone)) && (await SupabaseClientsService.findSimilarByName(name, phone)).length) return;
  await SupabaseClientsService.smartUpsertClient({
    full_name: name, phone_number: phone,
    address: quote.customer.address?.trim() || '', city: quote.customer.city?.trim() || '', ice: quote.customer.ice?.trim() || '',
  });
}

export interface SendReport { sent: number; copies: string[]; failed: number }

async function sendOne(entry: PendingQuote, report: SendReport): Promise<void> {
  const server = await answered(SupabaseQuotesService.getServerState(entry.id));
  if (server && !sameContent(server, entry.quote)) {
    const changedSince = entry.base === null
      ? server.status !== 'draft' // ours, from a save whose answer was lost
      : new Date(server.updated_at).getTime() > new Date(entry.base).getTime();
    if (changedSince) {
      const copy = asCopy(entry);
      if (!(await offlineStore.settleQuote(entry, copy))) return; // edited meanwhile: next round
      await sendOne(copy, report);
      report.copies.push(copy.quote.quoteNumber);
      return;
    }
  }
  if (!server || !sameContent(server, entry.quote)) await answered(SupabaseQuotesService.saveQuote(entry.quote));
  if (!(await offlineStore.settleQuote(entry, null))) {
    // Saved again on the device while it was being sent: that version now
    // starts from what the server just received.
    const newer = await offlineStore.getQuote(entry.id);
    const now = await answered(SupabaseQuotesService.getServerState(entry.id)).catch(() => null);
    if (newer && now) await offlineStore.settleQuote(newer, { ...newer, base: now.updated_at });
    return;
  }
  report.sent += 1;
  await saveClientOf(entry.quote).catch(error => console.warn('[offline] client not saved:', error));
  await ActivityLogger.log('quote_created', `Quote ${entry.quote.quoteNumber} saved (offline)`, 'quote', entry.id).catch(() => undefined);
}

async function sendAll(): Promise<SendReport> {
  const report: SendReport = { sent: 0, copies: [], failed: 0 };
  for (const entry of (await pendingQuotes()).reverse()) {
    try {
      await sendOne(entry, report);
    } catch (error) {
      if (isNetworkError(error)) break;
      report.failed += 1;
      const message = error instanceof Error ? error.message : 'Erreur inconnue';
      await offlineStore.settleQuote(entry, { ...entry, error: message });
      console.warn(`[offline] quote ${entry.quote.quoteNumber} refused:`, error);
    }
  }
  return report;
}

let sending: Promise<SendReport> | null = null;

/** Send every waiting quote. Calls made while it runs share the same run. */
export function sendPendingQuotes(): Promise<SendReport> {
  if (!navigator.onLine) return Promise.resolve({ sent: 0, copies: [], failed: 0 });
  sending ??= (async () => {
    // One window at a time: two would each send the same quote.
    const report = navigator.locks
      ? await navigator.locks.request('stocky-send-quotes', sendAll)
      : await sendAll();
    if (report.sent || report.failed || report.copies.length) changed();
    return report;
  })().finally(() => { sending = null; });
  return sending;
}

/** Send at start, when the connection returns, when the app comes back to the front, and every minute. */
export function startPendingQuotesSync(onReport: (report: SendReport) => void): () => void {
  const run = () => {
    if (document.visibilityState === 'hidden') return;
    sendPendingQuotes().then(onReport).catch(error => console.warn('[offline] quotes not sent:', error));
  };
  run();
  const timer = setInterval(run, RETRY_EVERY_MS);
  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', run);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', run);
    document.removeEventListener('visibilitychange', run);
  };
}
