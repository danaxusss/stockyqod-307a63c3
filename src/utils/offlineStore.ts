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

/** A kiosk request taken without internet and not yet sent. */
export interface PendingRequest {
  /** Sent along, so the server creates it once. */
  id: string;
  token: string;
  /** The staff member in sales mode; null for a client on a kiosk. */
  userId: string | null;
  customer: { name: string; phone: string; email?: string; note?: string };
  items: Array<{ barcode: string; quantity: number }>;
  deferContact: boolean;
  clientId?: string | null;
  savedAt: string;
  /** Why the server refused it, when it did. */
  error?: string;
}

interface OfflineDB extends DBSchema {
  requests: { key: string; value: PendingRequest };
  quotes: { key: string; value: PendingQuote };
  /** Small lists read back offline, by name. */
  lists: { key: string; value: unknown };
  /** The account's clients and server quotes, keyed "<user id>:<row id>". */
  clients: { key: string; value: { key: string; row: unknown } };
  copies: { key: string; value: { key: string; row: unknown } };
}

type CopyStore = 'clients' | 'copies';
const ofUser = (userId: string) => IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`);

// Apart from 'inventory-db', whose quotes store is a cache that may be cleared.
let opening: Promise<IDBPDatabase<OfflineDB>> | null = null;
function open(): Promise<IDBPDatabase<OfflineDB>> {
  opening ??= openDB<OfflineDB>('stocky-offline', 1, {
    upgrade(db) {
      db.createObjectStore('quotes', { keyPath: 'id' });
      db.createObjectStore('requests', { keyPath: 'id' });
      db.createObjectStore('lists');
      db.createObjectStore('clients', { keyPath: 'key' });
      db.createObjectStore('copies', { keyPath: 'key' });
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
  async allRequests(): Promise<PendingRequest[]> { return (await open()).getAll('requests'); },
  async putRequest(entry: PendingRequest): Promise<void> { await (await open()).put('requests', entry); },
  async deleteRequest(id: string): Promise<void> { await (await open()).delete('requests', id); },
  async getList<T>(name: string): Promise<T | undefined> { return (await (await open()).get('lists', name)) as T | undefined; },
  async putList(name: string, value: unknown): Promise<void> { await (await open()).put('lists', value, name); },
  async copies<T>(store: CopyStore, userId: string): Promise<T[]> {
    return (await (await open()).getAll(store, ofUser(userId))).map(entry => entry.row as T);
  },
  async copy<T>(store: CopyStore, userId: string, id: string): Promise<T | undefined> {
    return (await (await open()).get(store, `${userId}:${id}`))?.row as T | undefined;
  },
  async copyCount(store: CopyStore, userId: string): Promise<number> { return (await open()).count(store, ofUser(userId)); },
  /** Add or replace rows, and drop those the server no longer lists. */
  async saveCopies(store: CopyStore, userId: string, rows: Array<{ id: string }>, existing: string[]): Promise<void> {
    const tx = (await open()).transaction(store, 'readwrite');
    const keep = new Set([...existing, ...rows.map(row => row.id)].map(id => `${userId}:${id}`));
    const writes: Promise<unknown>[] = rows.map(row => tx.store.put({ key: `${userId}:${row.id}`, row }));
    for (const key of await tx.store.getAllKeys(ofUser(userId))) if (!keep.has(key)) writes.push(tx.store.delete(key));
    await Promise.all([...writes, tx.done]);
  },
  async forgetCopies(userId: string): Promise<void> {
    const tx = (await open()).transaction(['clients', 'copies', 'lists'], 'readwrite');
    await Promise.all([
      tx.objectStore('clients').delete(ofUser(userId)), tx.objectStore('copies').delete(ofUser(userId)),
      tx.objectStore('lists').delete(`account:${userId}`), tx.objectStore('lists').delete(`kiosk:${userId}`), tx.done,
    ]);
  },
  /** Drop the copies of every other account. */
  async forgetOthers(userId: string): Promise<void> {
    const owners = (await (await open()).getAllKeys('lists')).map(key => /^(?:account|kiosk):(.+)$/.exec(key)?.[1]);
    for (const owner of new Set(owners)) if (owner && owner !== userId) await this.forgetCopies(owner);
  },
};
