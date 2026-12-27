// What the Leads pages work out from the leads: what to do today, amounts and
// ready-made messages.
import type { MailboxIssue } from '../../supabase/functions/_shared/leads';
import type { Lead, LeadAgent, LeadItem, LeadMailbox, LeadProducts, LeadSettings } from './leadsService';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const time = (value: string | null) => (value ? new Date(value).getTime() : 0);

export const STATUS_LABELS: Record<Lead['status'], string> = {
  nouveau: 'À traiter', discussion: 'En discussion', devis: 'Devis envoyé', gagne: 'Gagné', perdu: 'Perdu',
};
export const LOST_REASONS = ['Prix trop élevé', 'Délai trop long', 'Produit indisponible', 'Acheté ailleurs', 'Ne répond plus', 'Autre'];

export const isOpen = (l: Lead) => l.box === 'leads' && ['nouveau', 'discussion', 'devis'].includes(l.status);
/** The client wrote last. */
export const hasReplied = (l: Lead) => isOpen(l) && l.status !== 'nouveau' && time(l.last_inbound_at) > time(l.last_outbound_at);
export const isLate = (l: Lead, settings: Pick<LeadSettings, 'response_hours'>, now = Date.now()) =>
  l.box === 'leads' && l.status === 'nouveau' && now - time(l.last_inbound_at || l.received_at) > settings.response_hours * HOUR;
export const isSnoozed = (l: Lead, now = Date.now()) => time(l.snoozed_until) > now;

export function since(value: string | null, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - time(value)) / 60_000));
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} j`;
}

/** Everything to repair on a mailbox, the most serious first. */
export function mailboxProblems(m: Pick<LeadMailbox, 'enabled' | 'last_error' | 'health'>): MailboxIssue[] {
  if (!m.enabled) return [];
  const reading: MailboxIssue[] = m.last_error ? [{ code: 'read', level: 'error', text: m.last_error, fix: '' }] : [];
  return [...reading, ...(m.health.issues || [])].sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'));
}

/** The reader calls every minute, even with nothing new. */
export const readerActive = (seen: string | null, now = Date.now()) => !!seen && now - time(seen) < 5 * 60_000;

export interface Task {
  lead: Lead; why: string; urgent: boolean; action: string;
  /** The moment the row speaks of ("Attend depuis…"), in ms. */
  from: number;
}

/** What waits for the super admin, most urgent first. */
export function todayQueue(leads: Lead[], settings: Pick<LeadSettings, 'response_hours' | 'followup_days'>, now = Date.now()): Task[] {
  const tasks: Array<Task & { rank: number; at: number }> = [];
  for (const lead of leads) {
    if (isSnoozed(lead, now)) continue;
    const at = time(lead.last_inbound_at || lead.received_at);
    const add = (rank: number, why: string, urgent: boolean, action: string, from = at) => tasks.push({ lead, why, urgent, action, from, rank, at });
    if (isLate(lead, settings, now)) add(0, `Attend depuis ${since(lead.last_inbound_at || lead.received_at, now)}`, true, 'Répondre');
    else if (hasReplied(lead)) add(1, 'Le client a répondu', true, 'Lire');
    else if (lead.box === 'leads' && lead.status === 'nouveau') add(lead.hot ? 2 : 3, `Reçu il y a ${since(lead.received_at, now)}`, false, 'Répondre', time(lead.received_at));
    else if (lead.box === 'leads' && lead.status === 'devis' && now - time(lead.last_outbound_at) > settings.followup_days * DAY) {
      add(4, `Devis sans réponse depuis ${since(lead.last_outbound_at, now)}`, false, 'Relancer', time(lead.last_outbound_at));
    } else if (lead.box === 'verifier') add(5, 'L’IA hésite, à vous de décider', false, 'Décider');
  }
  // Late clients: hot ones first, then the longest wait.
  return tasks.sort((a, b) => a.rank - b.rank || (a.rank === 0 ? Number(b.lead.hot) - Number(a.lead.hot) : 0) || a.at - b.at);
}

/** The client wrote to this site, first or among others. */
export const fromSite = (l: Lead, site: string) => l.site === site || l.other_sites.includes(site);

export const PERIODS = { jour: 'Aujourd’hui', semaine: '7 derniers jours', mois: '30 derniers jours', ancien: 'Plus de 30 jours' };
export const SORTS = { urgent: 'Plus urgent', recent: 'Plus récent', ancien: 'Plus ancien', site: 'Site (A à Z)', montant: 'Montant' };
export interface QueueView { site: string; period: string; sort: string }

/** The day's list as asked for on screen. Ties, and any unknown value, keep the order of urgency. */
export function viewQueue(tasks: Task[], { site, period, sort }: QueueView, value: (l: Lead) => number, now = Date.now()): Task[] {
  const kept = tasks.filter(({ lead, from }) => {
    if (site && !fromSite(lead, site)) return false;
    if (period === 'jour') return from >= new Date(now).setHours(0, 0, 0, 0);
    if (period === 'semaine') return now - from <= 7 * DAY;
    if (period === 'mois') return now - from <= 30 * DAY;
    if (period === 'ancien') return now - from > 30 * DAY;
    return true;
  });
  if (sort === 'recent') return kept.sort((a, b) => b.from - a.from);
  if (sort === 'ancien') return kept.sort((a, b) => a.from - b.from);
  if (sort === 'site') return kept.sort((a, b) => a.lead.site.localeCompare(b.lead.site));
  if (sort === 'montant') return kept.sort((a, b) => value(b.lead) - value(a.lead));
  return kept;
}

export interface Amounts { total: number; cost: number; margin: number | null; unknown: number }

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** A line as the quote will show it: what was typed, else the catalogue. */
export function lineView(item: LeadItem, discount: number, products: LeadProducts) {
  const product = item.barcode ? products[item.barcode] : undefined;
  const price = item.price ?? product?.price ?? 0;
  const rate = item.discount ?? discount;
  return {
    product, price, rate,
    name: item.name || product?.name || item.label,
    brand: item.brand ?? product?.brand ?? '',
    code: item.code ?? product?.barcode ?? '',
    buyprice: item.buyprice ?? product?.buyprice ?? 0,
    /** Ready for the quote: in the catalogue, or named and priced by hand. */
    known: !!product || (!!item.name && price > 0),
    total: cents(price * (1 - rate / 100) * item.quantity),
  };
}

/** Same rounding as the quote made from it (convert_lead). */
export function amounts(items: LeadItem[], discount: number, products: LeadProducts): Amounts {
  let total = 0, cost = 0, unknown = 0, uncosted = false;
  for (const item of items) {
    const line = lineView(item, discount, products);
    if (!line.known) { unknown++; continue; }
    total += line.total;
    cost += line.buyprice * item.quantity;
    if (!line.buyprice) uncosted = true;
  }
  // A missing purchase price would show a margin that is too good.
  return { total: cents(total), cost: cents(cost), margin: total && !uncosted ? Math.round(((total - cost) / total) * 100) : null, unknown };
}

export const leadValue = (l: Lead, products: LeadProducts, quoteTotals: Record<string, number>) =>
  (l.quote_id && quoteTotals[l.quote_id] !== undefined ? quoteTotals[l.quote_id] : amounts(l.items, Number(l.discount) || 0, products).total);

// ── Ready-made messages ─────────────────────────────────────────────────
export type Template = 'accuse' | 'infos' | 'devis' | 'relance' | 'libre';
export const TEMPLATE_LABELS: Record<Template, string> = {
  accuse: 'Accusé de réception', infos: 'Demander les infos', devis: 'Envoyer le devis', relance: 'Relancer', libre: 'Message libre',
};

export function suggestedTemplate(l: Lead): Template {
  if (hasReplied(l)) return 'libre';
  if (l.status === 'devis') return 'relance';
  if (l.quote_id) return 'devis';
  return l.missing.length ? 'infos' : 'accuse';
}

export function draftMessage(l: Lead, template: Template, arabic: boolean, channel: 'whatsapp' | 'email'): string {
  if (template === 'libre') return '';
  const name = l.name ? ` ${l.name}` : '';
  const quote = l.quote_number || '';
  const text = arabic ? {
    accuse: `السلام عليكم${name}، شكراً على طلبكم. نحن نحضّره وسنعود إليكم قريباً.`,
    infos: `السلام عليكم${name}، شكراً على طلبكم. لتحضير عرض الثمن، المرجو إخبارنا بالمدينة والتاريخ المطلوب.`,
    devis: `السلام عليكم${name}، تجدون عرض الثمن مرفقاً. نحن رهن إشارتكم لأي سؤال.`,
    relance: `السلام عليكم${name}، هل اطلعتم على عرض الثمن؟ يمكننا تعديله حسب حاجتكم.`,
  }[template] : {
    accuse: `Bonjour${name}, merci pour votre demande. Nous la préparons et revenons vers vous rapidement.`,
    infos: `Bonjour${name}, merci pour votre demande. Pour préparer votre devis, pouvez-vous nous indiquer :\n${(l.missing.length ? l.missing : ['Votre ville et la date souhaitée']).map(m => `- ${m}`).join('\n')}`,
    devis: `Bonjour${name}, voici votre devis${quote ? ` ${quote}` : ''} en pièce jointe. Je reste disponible pour toute question.`,
    relance: `Bonjour${name}, avez-vous pu regarder notre devis${quote ? ` ${quote}` : ''} ? Nous pouvons l’adapter si besoin.`,
  }[template];
  if (channel === 'whatsapp') return text;
  return arabic ? `${text}\n\n${l.site}` : `${text}\n\nCordialement,\n${l.site}`;
}

/** What an agent receives on WhatsApp: they have no access to the leads. */
export function handOffMessage(l: Lead, products: LeadProducts): string {
  return [
    `Nouveau client à contacter : ${l.name || 'sans nom'}${l.city ? ` (${l.city})` : ''}`,
    l.phone && `Téléphone : ${l.phone}`,
    l.email && `Email : ${l.email}`,
    `Besoin : ${l.need}`,
    l.items.length > 0 && `Produits :\n${l.items.map(i => `- ${i.quantity} x ${lineView(i, 0, products).name}`).join('\n')}`,
    l.missing.length > 0 && `À demander : ${l.missing.join(', ')}`,
    l.quote_number && l.quote_id && `Devis dans Stocky : ${l.quote_number}`,
  ].filter(Boolean).join('\n');
}

export const mailtoUrl = (email: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`;

export const agentName = (a: LeadAgent | undefined) => a?.custom_seller_name?.trim() || a?.username || '';

// ── Results ─────────────────────────────────────────────────────────────
export interface SiteResult { site: string; received: number; quoted: number; won: number; amount: number }

export function resultsBySite(leads: Lead[], value: (l: Lead) => number): SiteResult[] {
  const sites = new Map<string, SiteResult>();
  for (const l of leads) {
    if (l.box !== 'leads') continue;
    const row = sites.get(l.site) || { site: l.site, received: 0, quoted: 0, won: 0, amount: 0 };
    row.received++;
    if (l.quote_id) row.quoted++;
    if (l.status === 'gagne') { row.won++; row.amount += value(l); }
    sites.set(l.site, row);
  }
  return [...sites.values()].sort((a, b) => b.received - a.received || a.site.localeCompare(b.site));
}
