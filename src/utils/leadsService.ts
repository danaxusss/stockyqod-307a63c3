import { supabase } from './supabaseClient';
import { getToken } from './session';
import { describeEdgeError } from './edgeError';
import type { MailboxHealth } from '../../supabase/functions/_shared/leads';

const FUNCTION_NAME = 'leads';

export type LeadStatus = 'nouveau' | 'discussion' | 'devis' | 'gagne' | 'perdu';
export type LeadLanguage = 'fr' | 'ar' | 'en';
export type LeadChannel = 'email' | 'whatsapp' | 'note';

/** One product asked for. What was changed by hand is kept beside the
 *  catalogue: a line with a name and a price but no barcode is off-catalogue. */
export interface LeadItem {
  barcode: string | null;
  label: string;
  quantity: number;
  name?: string;
  brand?: string;
  code?: string;
  price?: number;
  buyprice?: number;
  /** Of this line, in %. Without it, the lead's own discount applies. */
  discount?: number;
  /** Added by hand: the client did not write it. */
  added?: boolean;
}

export interface Lead {
  id: string;
  lead_number: string;
  /** "verifier": the AI was not sure, a person decides. */
  box: 'leads' | 'verifier';
  status: LeadStatus;
  lost_reason: string | null;
  hot: boolean;
  confidence: number;
  reason: string;
  name: string;
  phone: string;
  email: string;
  city: string;
  language: LeadLanguage;
  site: string;
  /** Other sites this client wrote to. */
  other_sites: string[];
  company_id: string | null;
  need: string;
  missing: string[];
  items: LeadItem[];
  discount: number;
  subject: string;
  received_at: string;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  assigned_user_id: string | null;
  snoozed_until: string | null;
  quote_id: string | null;
  quote_number: string | null;
}

export interface LeadMessage {
  id: string;
  channel: LeadChannel;
  direction: 'in' | 'out';
  subject: string;
  body: string;
  author: string;
  sent_at: string;
}

export interface LeadProduct {
  barcode: string;
  name: string;
  brand: string;
  image: string | null;
  price: number;
  buyprice: number;
  stock: number;
}
export type LeadProducts = Record<string, LeadProduct>;

export interface IgnoredEmail {
  id: string;
  category: string;
  reason: string;
  sender: string;
  subject: string;
  received_at: string;
  mailbox: { site: string; email: string } | null;
}

export interface LeadMailbox {
  id: string;
  email: string;
  provider: string;
  imap_host: string;
  username: string;
  site: string;
  company_id: string | null;
  enabled: boolean;
  scan_days: number;
  last_checked_at: string | null;
  last_error: string | null;
  health: MailboxHealth;
}

export interface LeadSettings {
  response_hours: number;
  followup_days: number;
  reader_public_key: string | null;
  reader_seen_at: string | null;
}

export interface LeadAgent { id: string; username: string; custom_seller_name: string | null; phone: string | null; company_id: string | null }

export interface LeadsData {
  leads: Lead[];
  ignored: IgnoredEmail[];
  mailboxes: LeadMailbox[];
  settings: LeadSettings;
  agents: LeadAgent[];
  companies: Array<{ id: string; name: string }>;
  products: LeadProducts;
  quote_totals: Record<string, number>;
}

export interface LeadDetail { lead: Lead & { body: string }; messages: LeadMessage[]; products: LeadProducts }

export interface SortedPreview {
  verdict: 'lead' | 'verifier' | 'ignored';
  category: string;
  confidence: number;
  hot: boolean;
  reason: string;
  name: string;
  phone: string;
  city: string;
  need: string;
  missing: string[];
  items: LeadItem[];
}

export type RewriteMode = 'court' | 'poli' | 'francais' | 'arabe' | 'darija';

export type LeadChanges = Partial<Pick<Lead, 'name' | 'phone' | 'email' | 'city' | 'need' | 'status' | 'lost_reason' | 'box' | 'items' | 'discount' | 'assigned_user_id' | 'snoozed_until'>>;

export interface MailboxInput {
  id?: string;
  email: string;
  provider: string;
  imap_host: string;
  username: string;
  site: string;
  company_id: string | null;
  enabled: boolean;
  scan_days: number;
  /** Already encrypted (encryptPassword); absent = unchanged. */
  secret?: string;
}

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const session_token = getToken();
  if (!session_token) throw new Error('Reconnectez-vous pour accéder aux leads.');
  const { data, error } = await supabase.functions.invoke(FUNCTION_NAME, { body: { ...body, session_token } });
  if (error) throw new Error((await describeEdgeError(error, FUNCTION_NAME)).message);
  if (data?.error) throw new Error(data.error);
  return data as T;
}

/**
 * Encrypts a mailbox password in the browser, for the mailbox reader alone:
 * neither Stocky's server nor its database can read it afterwards.
 */
export async function encryptPassword(password: string, publicKey: string): Promise<string> {
  const der = Uint8Array.from(atob(publicKey), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('spki', der, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const encrypted = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(password));
  return btoa(String.fromCharCode(...new Uint8Array(encrypted)));
}

export class LeadsService {
  static load() { return invoke<LeadsData>({ action: 'list' }); }
  static get(id: string) { return invoke<LeadDetail>({ action: 'get', id }); }
  static update(id: string, values: LeadChanges) { return invoke<LeadDetail>({ action: 'update', id, values }); }
  static reread(id: string) { return invoke<LeadDetail>({ action: 'reread', id }); }
  static addMessage(id: string, message: { channel: LeadChannel; direction: 'in' | 'out'; message: string; with_quote?: boolean }) {
    return invoke<LeadDetail>({ action: 'add_message', id, ...message });
  }
  static deleteMessage(id: string, messageId: string) { return invoke<LeadDetail>({ action: 'delete_message', id, message_id: messageId }); }
  static ignore(id: string) { return invoke<{ ok: true }>({ action: 'ignore', id }); }
  static rescue(id: string) { return invoke<{ id: string }>({ action: 'rescue', id }); }
  static convert(id: string, companyId: string) {
    return invoke<LeadDetail & { quote: { quote_id: string; quote_number: string } }>({ action: 'convert', id, company_id: companyId });
  }
  static async searchProducts(search: string) { return (await invoke<{ products: LeadProduct[] }>({ action: 'product_search', search })).products; }
  static async rewrite(message: string, mode: RewriteMode) { return (await invoke<{ message: string }>({ action: 'rewrite', message, mode })).message; }
  static tryEmail(text: string) { return invoke<SortedPreview>({ action: 'try_email', text }); }
  static async detectProvider(email: string) { return (await invoke<{ provider: string }>({ action: 'detect_provider', email })).provider; }
  static saveMailbox(mailbox: MailboxInput) { return invoke<{ ok: true }>({ action: 'save_mailbox', mailbox }); }
  static deleteMailbox(id: string) { return invoke<{ ok: true }>({ action: 'delete_mailbox', id }); }
  static saveSettings(settings: Pick<LeadSettings, 'response_hours' | 'followup_days'>) { return invoke<{ ok: true }>({ action: 'save_settings', ...settings }); }
  static resetReader() { return invoke<{ ok: true }>({ action: 'reset_reader' }); }
}
