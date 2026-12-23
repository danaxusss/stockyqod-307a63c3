import type { Product, Quote } from '../types';
import type { Client } from './supabaseClients';
import type { KioskAdminProfile, KioskPublicProfile, KioskSector } from './kioskService';
import { offlineStore } from './offlineStore';
import { readSession } from './session';

/**
 * Reads of the account's copy kept on this device (written by accountSync.ts).
 * Everything answers undefined when the signed-in user has no copy here.
 */

export interface AccountCopyInfo {
  userId: string;
  /** When the copy was last brought up to date (ms). */
  at: number;
  /** Latest server change received, per list. */
  clientsSince: string | null;
  quotesSince: string | null;
  /** The rights the quotes were read with: a change starts them over. */
  scope: string;
}

export interface KioskCopy {
  profiles: KioskAdminProfile[];
  /** What the public kiosk call answers, by kiosk link. */
  kiosks: Record<string, { profile: KioskPublicProfile; sectors: KioskSector[] }>;
}

export const infoKey = (userId: string) => `account:${userId}`;
export const kioskKey = (userId: string) => `kiosk:${userId}`;

export async function accountCopyInfo(): Promise<AccountCopyInfo | undefined> {
  const userId = readSession()?.user?.id;
  return userId ? offlineStore.getList<AccountCopyInfo>(infoKey(userId)) : undefined;
}

async function ownerWithCopy(): Promise<string | undefined> {
  return (await accountCopyInfo())?.userId;
}

export async function copiedClients(): Promise<Client[] | undefined> {
  const userId = await ownerWithCopy();
  if (!userId) return undefined;
  const clients = await offlineStore.copies<Client>('clients', userId);
  return clients.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

/** Quotes of the account, newest first. */
export async function copiedQuotes(): Promise<Quote[] | undefined> {
  const userId = await ownerWithCopy();
  if (!userId) return undefined;
  const quotes = await offlineStore.copies<Quote>('copies', userId);
  return quotes.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function copiedQuote(id: string): Promise<Quote | undefined> {
  const userId = await ownerWithCopy();
  return userId ? offlineStore.copy<Quote>('copies', userId, id) : undefined;
}

export async function copiedKiosk(): Promise<KioskCopy | undefined> {
  const userId = readSession()?.user?.id;
  return userId ? offlineStore.getList<KioskCopy>(kioskKey(userId)) : undefined;
}

/** The product list kept by the app (utils/database.ts). */
export async function keptProducts(): Promise<Product[]> {
  return (await import('./database')).getProducts();
}

/** Lower case, without accents. */
export const fold = (value: string | null | undefined) => (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae');
