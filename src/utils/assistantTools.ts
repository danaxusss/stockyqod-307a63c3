// The assistant's tools, run on the device with the signed-in user's own
// rights: products come from the catalogue already loaded, documents and
// clients from the same scoped reads as the pages. What a tool returns is
// what the model may know, so purchase prices are never in it.
// Their descriptions for the model are in supabase/functions/_shared/assistant.ts.

import type { Product, CustomerInfo, Quote, QuoteItem } from '../types';
import type { Access, NavModule } from '../lib/navigation';
import { accentLoosePattern, compact, documentNumberPattern, ilikePattern, nameMatches, normalize, searchPages, searchProducts } from './commandSearch';
import { DOC_LABEL, docStatus, loadHomeData, looseDb, type DocType, type HomeDoc } from './homeData';
import { getCompanyContext } from './supabaseCompanyFilter';
import { ownedQuotesFilter, quoteOwnerOf } from './quoteOwnership';
import { readAll, type Pageable } from './readAll';
import { ExcelExportService } from './excelExport';

export interface AssistantScope {
  access: Access;
  modules: NavModule[];
  products: Product[];
  /** Is this product one the user may see (brand rights)? */
  allowed: (p: Product) => boolean;
  /** Other names the product is searched by (renamed brand, supplier). */
  extraText: (p: Product) => string;
  canSeeLocation: (location: string) => boolean;
  /** Resellers are shown their own price only. */
  reseller: boolean;
  user: { id?: string | null; username?: string | null; custom_seller_name?: string | null } | null;
}

export interface ProposalLine { barcode: string; quantity: number; priceType: 'normal' | 'reseller' }
export interface Proposal {
  lines: ProposalLine[];
  customer: { name?: string; phone?: string; address?: string; city?: string; ice?: string; client_code?: string };
  missing: string[];
  notes?: string;
  /** Set once the user has created the quote from it. */
  created?: { id: string; number: string };
}

/** What a tool shows the user besides what it tells the model. */
export interface ToolOutcome {
  result: unknown;
  docs?: HomeDoc[];
  proposal?: Proposal;
  /** The sentence that goes with a proposal. */
  message?: string;
}

export function toolNames(access: Access): string[] {
  return [
    ...(access.catalogue ? ['search_products', 'search_clients'] : []),
    ...(access.quotes || access.billing ? ['search_documents'] : []),
    ...(access.quotes || access.billing || access.tasks ? ['my_work'] : []),
    ...(access.catalogue && access.quotes ? ['propose_quote'] : []),
    'find_page',
  ];
}

// ── Products ─────────────────────────────────────────────────────────────────

export const priceOf = (p: Product, type: 'normal' | 'reseller') =>
  Number(type === 'reseller' ? p.reseller_price || p.price : p.price) || 0;

export const stockOf = (p: Product, canSeeLocation: (location: string) => boolean = () => true) =>
  Object.entries(p.stock_levels || {}).reduce((s, [loc, v]) => s + (canSeeLocation(loc) ? Number(v) || 0 : 0), 0);

const FILLER = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'et', 'a', 'au', 'aux', 'en', 'pour', 'avec', 'sur', 'dans', 'd', 'l']);

/** "Armoires réfrigérées 700L" → ["armoire", "refrigeree", "700"]: the forms names are written in vary. */
export function searchTerms(query: string): string[] {
  return normalize(query)
    .replace(/(\d)(?=[a-z])|([a-z])(?=\d)/g, '$& ')
    .split(/[^a-z0-9]+/)
    .filter(w => w && !FILLER.has(w) && (w.length > 1 || /\d/.test(w)))
    .map(w => (w.length > 3 ? w.replace(/[sx]$/, '') : w));
}

const stem = (w: string) => (/\d/.test(w) || w.length <= 5 ? w : w.slice(0, Math.max(5, w.length - 3)));

interface ProductFilter { allowed: (p: Product) => boolean; extraText?: (p: Product) => string; }

/**
 * Products for what someone said, not typed: as the search field finds them
 * first, else those sharing most of the words (`partial`).
 */
export function findProducts(products: Product[], queries: string[], { allowed, extraText }: ProductFilter): { found: Product[]; partial: boolean } {
  const all = { limit: Infinity, allowed, extraText };
  for (const q of queries) {
    // A reference is searched as written, before its digits are split off.
    if (/\d/.test(q) && compact(q).length >= 4) {
      const byCode = searchProducts(products, q, all).filter(p => compact(p.barcode).includes(compact(q)));
      if (byCode.length) return { found: byCode, partial: false };
    }
  }
  const found = new Map<string, Product>();
  for (const q of queries) {
    const terms = searchTerms(q);
    if (terms.length) for (const p of searchProducts(products, terms.join(' '), all)) if (!found.has(p.barcode)) found.set(p.barcode, p);
  }
  if (found.size) return { found: [...found.values()], partial: false };

  const wanted = queries.map(q => searchTerms(q).map(stem)).filter(t => t.length);
  const scored: { p: Product; score: number }[] = [];
  for (const p of products) {
    const hay = normalize(`${p.name} ${p.brand || ''} ${extraText?.(p) || ''}`);
    const score = Math.max(0, ...wanted.map(terms => terms.filter(t => hay.includes(t)).length / terms.length));
    if (score >= 0.5 && allowed(p)) scored.push({ p, score });
  }
  return { found: scored.sort((a, b) => b.score - a.score).map(s => s.p), partial: true };
}

const MAX_SEARCHES = 15;

function runProductSearch(args: Record<string, any>, scope: AssistantScope): ToolOutcome {
  const searches = (Array.isArray(args.searches) ? args.searches : [args]).slice(0, MAX_SEARCHES);
  const perSearch = searches.length > 4 ? 5 : 10;
  const type = scope.reseller ? 'reseller' : 'normal';
  const results = searches.map((s: Record<string, any>) => {
    const queries = [s?.query, ...(Array.isArray(s?.alternatives) ? s.alternatives.slice(0, 3) : [])].map(q => String(q || '').trim()).filter(Boolean);
    const brand = String(s?.brand || '').trim();
    if (!queries.length && brand) queries.push(brand);
    const min = Number(s?.min_price) || 0;
    const max = Number(s?.max_price) || Infinity;
    const { found, partial } = findProducts(scope.products, queries, {
      extraText: scope.extraText,
      allowed: p => scope.allowed(p)
        && (!brand || normalize(`${p.brand || ''} ${scope.extraText(p)} ${p.name}`).includes(normalize(brand)))
        && priceOf(p, type) >= min && priceOf(p, type) <= max
        && (!s?.in_stock_only || stockOf(p, scope.canSeeLocation) > 0),
    });
    // What can be sold today first; the order inside each half is kept.
    const inStock = found.filter(p => stockOf(p, scope.canSeeLocation) > 0);
    const listed = [...inStock, ...found.filter(p => !inStock.includes(p))].slice(0, perSearch);
    return {
      query: queries[0] || '',
      total: found.length,
      in_stock: inStock.length,
      ...(partial && found.length ? { partial: true } : {}),
      products: listed.map(p => ({
        barcode: p.barcode, name: p.name, brand: p.brand || undefined,
        price_dh: priceOf(p, type),
        ...(scope.reseller ? {} : { reseller_price_dh: Number(p.reseller_price) || undefined }),
        stock: stockOf(p, scope.canSeeLocation),
        stock_by_location: Object.fromEntries(Object.entries(p.stock_levels || {}).filter(([loc, v]) => scope.canSeeLocation(loc) && Number(v) > 0)),
      })),
    };
  });
  return { result: scope.products.length ? { results } : { error: 'Le catalogue n’est pas encore chargé sur cet appareil.' } };
}

// ── Documents ────────────────────────────────────────────────────────────────

interface DocRow {
  id: string; quote_number: string; document_type: string | null; status: string | null;
  customer_info: { fullName?: string; phoneNumber?: string } | null;
  total_amount: number | string | null; paid_amount: number | string | null; created_at: string; updated_at: string | null;
}
const DOC_FIELDS = 'id, quote_number, document_type, customer_info, total_amount, paid_amount, status, created_at, updated_at';
const DOC_TYPES: DocType[] = ['quote', 'invoice', 'bl', 'proforma', 'avoir', 'bon_commande'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const digitsOf = (v: unknown) => String(v || '').replace(/\D/g, '');
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The documents this user's lists show: their company, their own quotes for sales staff. */
function documentsInScope({ access, user }: AssistantScope) {
  const { companyId, bypassFilter } = getCompanyContext();
  let q = looseDb().from('quotes').select(DOC_FIELDS);
  if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
  if (!access.billing) {
    q = q.or('document_type.eq.quote,document_type.is.null');
    if (access.ownQuotesOnly) {
      const owner = quoteOwnerOf(user);
      q = owner ? q.or(ownedQuotesFilter(owner)) : q.eq('id', '00000000-0000-0000-0000-000000000000');
    }
  } else if (!access.quotes) {
    q = q.not('document_type', 'is', null).neq('document_type', 'quote');
  }
  return q;
}

/** Local midnight as the database stores times. */
const dayStart = (day: string, plusDays = 0) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + plusDays).toISOString();
};

async function runDocumentSearch(args: Record<string, any>, scope: AssistantScope): Promise<ToolOutcome> {
  const query = String(args.query || '').trim();
  const status = args.status === 'unpaid' || args.status === 'waiting' ? args.status as 'unpaid' | 'waiting' : null;
  const type = status === 'unpaid' ? 'invoice' : status === 'waiting' ? 'quote' : DOC_TYPES.find(t => t === args.type) ?? null;
  const from = DAY.test(args.date_from || '') ? args.date_from as string : null;
  const to = DAY.test(args.date_to || '') ? args.date_to as string : null;
  if (type && type !== 'quote' && !scope.access.billing) return { result: { error: 'Cet utilisateur n’a pas accès aux documents de facturation.' } };
  if (type === 'quote' && !scope.access.quotes) return { result: { error: 'Cet utilisateur n’a pas accès aux devis.' } };

  const base = () => {
    let q = documentsInScope(scope);
    if (type === 'quote') q = q.or('document_type.eq.quote,document_type.is.null');
    else if (type) q = q.eq('document_type', type);
    if (status === 'waiting') q = q.eq('status', 'pending');
    if (from) q = q.gte('created_at', dayStart(from));
    if (to) q = q.lt('created_at', dayStart(to, 1));
    return q;
  };

  let rows: DocRow[];
  if (query) {
    const digits = digitsOf(query);
    const number = documentNumberPattern(query);
    const names = normalize(query).split(/[\s,;]+/).filter(w => w.length >= 2).slice(0, 4);
    const reads: Promise<DocRow[]>[] = [];
    if (number && digits) reads.push(readAll<DocRow>(() => base().ilike('quote_number', number) as Pageable<DocRow>));
    if (names.length) {
      reads.push(readAll<DocRow>(() => names.reduce((q, w) => q.ilike('customer_info->>fullName', accentLoosePattern(w)), base()) as Pageable<DocRow>)
        .then(list => list.filter(r => nameMatches(r.customer_info?.fullName || '', query))));
    }
    if (digits.length >= 6) reads.push(readAll<DocRow>(() => base().ilike('customer_info->>phoneNumber', `%${digits.split('').join('%')}%`) as Pageable<DocRow>));
    rows = [...new Map((await Promise.all(reads)).flat().map(r => [r.id, r])).values()];
  } else if (from || to || status) {
    rows = await readAll<DocRow>(() => base() as Pageable<DocRow>);
  } else {
    // "The last invoices": no need to read them all.
    const { data, error } = await base().order('created_at', { ascending: false }).limit(10);
    if (error) throw new Error(error.message);
    rows = data || [];
  }

  let docs = rows.map((r): HomeDoc => ({
    id: r.id, number: r.quote_number, type: (r.document_type || 'quote') as DocType,
    client: r.customer_info?.fullName || 'Client sans nom', phone: r.customer_info?.phoneNumber || '',
    total: Number(r.total_amount) || 0, paid: Number(r.paid_amount) || 0, status: r.status || 'draft',
    createdAt: r.created_at, updatedAt: r.updated_at || r.created_at,
  }));
  if (status === 'unpaid') docs = docs.filter(d => d.total - d.paid > 0.005 && d.status !== 'solde');
  docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const totals: Record<string, { count: number; total_dh: number; left_to_pay_dh?: number }> = {};
  for (const d of docs) {
    const t = totals[DOC_LABEL[d.type]] ??= { count: 0, total_dh: 0 };
    t.count += 1;
    t.total_dh = round2(t.total_dh + d.total);
    if (d.type === 'invoice') t.left_to_pay_dh = round2((t.left_to_pay_dh || 0) + (d.status === 'solde' ? 0 : Math.max(0, d.total - d.paid)));
  }
  const listed = docs.slice(0, 12);
  const complete = !!(query || from || to || status);
  return {
    docs: listed,
    result: {
      // Without a filter only the latest were read: no totals to be mistaken for the whole.
      ...(complete ? { totals } : { note: 'Seulement les plus récents. Ajoute des dates pour avoir des totaux.' }),
      documents: listed.map(d => ({
        number: d.number, type: DOC_LABEL[d.type], client: d.client, total_dh: d.total,
        ...(d.type === 'invoice' ? { left_to_pay_dh: d.status === 'solde' ? 0 : round2(Math.max(0, d.total - d.paid)) } : {}),
        status: docStatus(d).label, created: d.createdAt.slice(0, 10),
      })),
    },
  };
}

// ── Clients ──────────────────────────────────────────────────────────────────

async function runClientSearch(args: Record<string, any>): Promise<ToolOutcome> {
  const query = String(args.query || '').trim();
  if (query.length < 2) return { result: { error: 'Donne au moins deux lettres du nom.' } };
  const { companyId, bypassFilter } = getCompanyContext();
  const digits = digitsOf(query);
  const pattern = ilikePattern(query);
  const first = normalize(query).split(/[\s,;]+/).find(w => w.length >= 2);
  const filters = [
    `full_name.ilike.${first ? accentLoosePattern(first) : pattern}`,
    `phone_number.ilike.${digits.length >= 6 ? `%${digits.split('').join('%')}%` : pattern}`,
    `client_code.ilike.${pattern}`, `ice.ilike.${pattern}`, `city.ilike.${pattern}`,
  ];
  let q = looseDb().from('clients').select('id, full_name, phone_number, address, city, client_code, ice').or(filters.join(','));
  if (!bypassFilter && companyId) q = q.eq('company_id', companyId);
  const { data, error } = await q.order('full_name').limit(100);
  if (error) throw new Error(error.message);
  const rows = ((data || []) as Record<string, string | null>[]).filter(r =>
    (digits.length >= 6 && digitsOf(r.phone_number).includes(digits))
    || nameMatches(`${r.full_name || ''} ${r.city || ''} ${r.client_code || ''} ${r.ice || ''}`, query));
  return {
    result: {
      total: rows.length,
      clients: rows.slice(0, 8).map(r => ({
        name: r.full_name, phone: r.phone_number || undefined, address: r.address || undefined, city: r.city || undefined,
        ice: r.ice || undefined, client_code: r.client_code || undefined,
      })),
    },
  };
}

// ── The user's day ───────────────────────────────────────────────────────────

async function runMyWork(scope: AssistantScope): Promise<ToolOutcome> {
  const home = await loadHomeData({
    access: scope.access, username: scope.user?.username ?? null,
    sellerName: scope.user?.custom_seller_name?.trim() || null, userId: scope.user?.id ?? null,
  });
  const docs = (list: HomeDoc[] | null) => list && {
    count: list.length,
    oldest: list.slice(0, 6).map(d => ({
      number: d.number, client: d.client, total_dh: d.total,
      ...(d.type === 'invoice' ? { left_to_pay_dh: round2(d.total - d.paid) } : {}), since: d.updatedAt.slice(0, 10),
    })),
  };
  return {
    docs: [...(home.followUps || []).slice(0, 6), ...(home.unpaid || []).slice(0, 6)],
    result: {
      quotes_waiting_for_an_answer: docs(home.followUps) ?? undefined,
      unpaid_invoices: home.unpaid
        ? { ...docs(home.unpaid), left_to_pay_dh: round2(home.unpaid.reduce((s, d) => s + d.total - d.paid, 0)) } : undefined,
      open_tasks: home.tasks
        ? { count: home.tasks.length, first: home.tasks.slice(0, 8).map(t => ({ kind: t.type === 'delivery' ? 'livraison' : 'intervention', client: t.client, address: t.address, details: t.details, priority: t.priority, due: t.dueDate, status: t.status })) } : undefined,
    },
  };
}

// ── Quote proposal ───────────────────────────────────────────────────────────

function runProposal(args: Record<string, any>, scope: AssistantScope): ToolOutcome {
  const byCode = new Map(scope.products.filter(scope.allowed).map(p => [p.barcode, p]));
  const unknown: string[] = [];
  const lines: ProposalLine[] = [];
  for (const item of Array.isArray(args.items) ? args.items : []) {
    const barcode = String(item?.barcode || '').trim();
    if (!byCode.has(barcode)) { unknown.push(barcode); continue; }
    lines.push({
      barcode, quantity: Math.max(1, Math.round(Number(item.quantity)) || 1),
      priceType: scope.reseller || item.price_type === 'reseller' ? 'reseller' : 'normal',
    });
  }
  // A reference the model made up must not quietly disappear from the quote.
  if (unknown.length || !lines.length) {
    return { result: { error: `Références inconnues : ${unknown.join(', ') || 'aucun article'}. Utilise celles de search_products puis recommence avec la liste complète.` } };
  }
  const customer: Proposal['customer'] = {};
  for (const key of ['name', 'phone', 'address', 'city', 'ice', 'client_code'] as const) {
    const value = String(args.customer?.[key] ?? '').trim();
    if (value) customer[key] = value;
  }
  const total = lines.reduce((s, l) => s + priceOf(byCode.get(l.barcode)!, l.priceType) * l.quantity, 0);
  return {
    message: String(args.message || '').trim() || undefined,
    proposal: {
      lines, customer, notes: String(args.notes || '').trim() || undefined,
      missing: (Array.isArray(args.missing) ? args.missing : []).map(String).filter(Boolean),
    },
    result: { shown: true, total_dh: round2(total), note: 'Proposition affichée ; l’utilisateur la valide avec le bouton « Créer le devis ».' },
  };
}

/** The draft quote behind « Créer le devis ». */
export function quoteFromProposal(proposal: Proposal, products: Product[], sellerName: string): Quote {
  const now = new Date();
  const byCode = new Map(products.map(p => [p.barcode, p]));
  const items = proposal.lines.flatMap((l, i): QuoteItem[] => {
    const product = byCode.get(l.barcode);
    if (!product) return [];
    const price = priceOf(product, l.priceType);
    return [{
      id: `${l.barcode}-${now.getTime()}-${i}`, product, priceType: l.priceType, marginPercentage: 0,
      finalPrice: price, unitPrice: price, quantity: l.quantity, subtotal: round2(price * l.quantity), discount: 0, addedAt: now,
    }];
  });
  const c = proposal.customer;
  const customer: CustomerInfo = {
    fullName: c.name || '', phoneNumber: c.phone || '', address: c.address || '', city: c.city || '', ice: c.ice || '',
    clientCode: c.client_code || undefined, salesPerson: sellerName,
  };
  return {
    id: crypto.randomUUID(), quoteNumber: ExcelExportService.generateQuoteNumber(), createdAt: now, updatedAt: now, status: 'draft',
    customer, items, totalAmount: round2(items.reduce((s, i) => s + i.subtotal, 0)), notes: proposal.notes,
  };
}

// ── Running a tool the model asked for ───────────────────────────────────────

export async function runTool(name: string, rawArgs: string, scope: AssistantScope): Promise<ToolOutcome> {
  if (!toolNames(scope.access).includes(name)) return { result: { error: 'Outil indisponible pour cet utilisateur.' } };
  let args: Record<string, any>;
  try { args = JSON.parse(rawArgs || '{}') || {}; } catch { return { result: { error: 'Arguments illisibles (JSON attendu).' } }; }
  try {
    switch (name) {
      case 'search_products': return runProductSearch(args, scope);
      case 'search_documents': return await runDocumentSearch(args, scope);
      case 'search_clients': return await runClientSearch(args);
      case 'my_work': return await runMyWork(scope);
      case 'propose_quote': return runProposal(args, scope);
      default: return { result: { pages: searchPages(scope.modules, String(args.query || ''), 5).map(p => ({ path: p.to, name: p.label, menu: p.module })) } };
    }
  } catch (error) {
    console.warn(`[assistant] ${name} failed`, error);
    return { result: { error: navigator.onLine ? 'La lecture a échoué. Dis-le à l’utilisateur.' : 'Pas de connexion internet.' } };
  }
}
