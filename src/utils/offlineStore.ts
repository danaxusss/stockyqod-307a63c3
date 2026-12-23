import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Quote } from '../types';

/** Browser cache holding the downloaded product photos. Same name in public/sw.js. */
export const PHOTO_CACHE = 'stocky-photos-v1';

/** A quote saved on this device and not yet sent to the server. */
export interface PendingQuote {
  id: string;
  quote: Quote;
  /** The Stocky user who saved it: only that person's session sends it. */
  userId: string;
  /**
   * When the server's copy this quote was edited from was last changed;
   * null for a quote created on this device.
   */
  base: string | null;
  queuedAt: number;
  /** Why the server refused it, when it did. */
  error?: string;
}

interface OfflineDB extends DBSchema {
  quotes: { key: string; value: PendingQuote };
  /** Small lists read back offline, by name. */
  lists: { key: string; value: unknown };
}

// Apart from 'inventory-db', whose quotes store is a cache that may be cleared.
let opening: Promise<IDBPDatabase<OfflineDB>> | null = null;
function open(): Promise<IDBPDatabase<OfflineDB>> {
  opening ??= openDB<OfflineDB>('stocky-offline', 1, {
    upgrade(db) {
      db.createObjectStore('quotes', { keyPath: 'id' });
      db.createObjectStore('lists');
    },
    terminated() { opening = null; },
  }).catch(error => { opening = null; throw error; });
  return opening;
}

export const offlineStore = {
  async allQuotes(): Promise<PendingQuote[]> { return (await open()).getAll('quotes'); },
  async getQuote(id: string): Promise<PendingQuote | undefined> { return (await open()).get('quotes', id); },
  async putQuote(entry: PendingQuote): Promise<void> { await (await open()).put('quotes', entry); },
  async deleteQuote(id: string): Promise<void> { await (await open()).delete('quotes', id); },
  /**
   * Replace (or delete, with null) an entry only if it was not saved again
   * since it was read. Returns false when it was.
   */
  async settleQuote(read: PendingQuote, next: PendingQuote | null): Promise<boolean> {
    const tx = (await open()).transaction('quotes', 'readwrite');
    const current = await tx.store.get(read.id);
    const same = current?.queuedAt === read.queuedAt;
    if (same) {
      if (!next || next.id !== read.id) await tx.store.delete(read.id);
      if (next) await tx.store.put(next);
    }
    await tx.done;
    return same;
  },
  async getList<T>(name: string): Promise<T | undefined> { return (await (await open()).get('lists', name)) as T | undefined; },
  async putList(name: string, value: unknown): Promise<void> { await (await open()).put('lists', value, name); },
};
