import type { AppUser } from '../types';
import { infoKey, kioskKey, type AccountCopyInfo, type KioskCopy } from './accountCopy';
import { keepLetterhead } from './companySettings';
import { KioskService } from './kioskService';
import { offlineStore } from './offlineStore';
import type { QuoteOwner } from './quoteOwnership';
import { SupabaseClientsService } from './supabaseClients';
import { SupabaseQuotesService } from './supabaseQuotes';

/**
 * Keeps the signed-in account's clients, quotes and sales kiosk on this
 * device, so they open without internet. The first run after a login takes
 * everything; later runs only what changed. (Products are kept by useApp;
 * photos only from the "Mode hors ligne" button.)
 */

/** Quotes older than this stay on the server only. */
const QUOTE_MONTHS = 12;
/** Re-read a little before the last change: saves ending together can land out of order. */
const OVERLAP_MS = 2 * 60 * 1000;

const listeners = new Set<() => void>();
export function onAccountSync(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const latest = (previous: string | null, rows: Array<{ updated: string }>) =>
  rows.reduce<string | null>((max, { updated }) => (!max || new Date(updated) > new Date(max) ? updated : max), previous);
const withOverlap = (since: string | null) => (since ? new Date(new Date(since).getTime() - OVERLAP_MS).toISOString() : null);

export interface AccountSyncOptions {
  user: Pick<AppUser, 'id' | 'company_id'>;
  /** Who may see which quotes, as in the quotes list. */
  quotes: 'none' | 'all' | { ownedBy: QuoteOwner };
  /** Everything that decides which rows the account sees. */
  scope: string;
  kiosk: boolean;
}

async function sync({ user, quotes, scope, kiosk }: AccountSyncOptions): Promise<void> {
  // A shared tablet keeps one account's data at a time. Quotes waiting to be
  // sent are apart, and stay for the person who made them.
  await offlineStore.forgetOthers(user.id);
  const known = await offlineStore.getList<AccountCopyInfo>(infoKey(user.id));
  const before = known?.scope === scope ? known : undefined;
  if (known && !before) await offlineStore.forgetCopies(user.id);

  const oldest = new Date();
  oldest.setMonth(oldest.getMonth() - QUOTE_MONTHS);
  const from = oldest.toISOString().slice(0, 10);
  const owned = typeof quotes === 'object' ? quotes.ownedBy : undefined;

  const [clients, clientIds, changed, quoteIds] = await Promise.all([
    SupabaseClientsService.changedClients(withOverlap(before?.clientsSince ?? null)),
    SupabaseClientsService.clientIds(),
    quotes === 'none' ? [] : SupabaseQuotesService.changedQuotes({ from, since: withOverlap(before?.quotesSince ?? null), ownedBy: owned }),
    quotes === 'none' ? [] : SupabaseQuotesService.quoteIds({ from, ownedBy: owned }),
  ]);
  await offlineStore.saveCopies('clients', user.id, clients, clientIds);
  await offlineStore.saveCopies('copies', user.id, changed, quoteIds);
  await offlineStore.putList(infoKey(user.id), {
    userId: user.id, at: Date.now(), scope,
    clientsSince: latest(before?.clientsSince ?? null, clients.map(client => ({ updated: client.updated_at }))),
    quotesSince: latest(before?.quotesSince ?? null, changed.map(quote => ({ updated: quote.updatedAt.toISOString() }))),
  } satisfies AccountCopyInfo);

  await keepLetterhead(user.company_id).catch(error => console.warn('[offline] letterhead not kept:', error));
  if (kiosk) await keepKiosk(user.id).catch(error => console.warn('[offline] kiosk not kept:', error));
}

async function keepKiosk(userId: string): Promise<void> {
  const { profiles } = await KioskService.adminBootstrap();
  const usable = profiles.filter(profile => profile.enabled && profile.public_token && !profile.website);
  const kiosks: KioskCopy['kiosks'] = {};
  for (const { public_token: token } of usable) {
    const { profile, sectors } = await KioskService.loadPublic(token as string);
    kiosks[token as string] = { profile, sectors: sectors || [] };
  }
  await offlineStore.putList(kioskKey(userId), { profiles: usable, kiosks } satisfies KioskCopy);
}

let running: Promise<void> | null = null;

/** Bring the copy up to date. Calls made while it runs share the same run. */
export function syncAccount(options: AccountSyncOptions): Promise<void> {
  if (!navigator.onLine) return Promise.resolve();
  running ??= sync(options).finally(() => { running = null; listeners.forEach(listener => listener()); });
  return running;
}
