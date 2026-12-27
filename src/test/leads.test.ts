import { describe, expect, it } from 'vitest';
import {
  catalogueWords, clientAddress, detectProvider, isMailHost, mailboxIssues, parseFacts, parseIncoming, parseItems, parseSorting, sortQuestion, unsorted, worthAlert, type IncomingEmail,
} from '../../supabase/functions/_shared/leads';
import { amounts, draftMessage, handOffMessage, leadValue, mailboxProblems, mailtoUrl, resultsBySite, suggestedTemplate, todayQueue, viewQueue } from '../utils/leadLogic';
import type { Lead, LeadProducts } from '../utils/leadsService';

const OWN = ['contact@restonet.ma', 'ventes.exemple@gmail.com'];
const email = (values: Partial<IncomingEmail> = {}): IncomingEmail => ({
  from_name: 'Salma', from_email: 'salma@example.com', reply_to: '', to: 'contact@restonet.ma', subject: 'Devis',
  text: 'Bonjour, une machine réf MC-2G svp. Tél 06 12 34 56 78', attachments: [], bulk: false, received_at: '2026-12-25T10:00:00.000Z', answered_at: null, ...values,
});
const answer = (values: Record<string, unknown>) => JSON.stringify({ verdict: 'client', confidence: 90, category: 'demande', ...values });

describe('sorting an email', () => {
  it('keeps a request, drops the rest, and leaves every doubt to a person', () => {
    const verdict = (values: Record<string, unknown>) => parseSorting(answer(values), email(), OWN)?.verdict;
    expect(verdict({})).toBe('lead');
    expect(verdict({ confidence: 60 })).toBe('verifier');
    expect(verdict({ verdict: 'doute', confidence: 95 })).toBe('verifier');
    expect(verdict({ verdict: 'autre', confidence: 95 })).toBe('ignored');
    // Never thrown away without being sure.
    expect(verdict({ verdict: 'autre', confidence: 40 })).toBe('verifier');
    expect(verdict({ verdict: 'autre', confidence: undefined })).toBe('verifier');
  });

  it('refuses an answer it cannot read, which then goes to a person', () => {
    expect(parseSorting('désolé', email(), OWN)).toBeNull();
    expect(parseSorting('{"verdict":"achete"}', email(), OWN)).toBeNull();
    expect(unsorted(email(), OWN)).toMatchObject({ verdict: 'verifier', email: 'salma@example.com' });
    expect(parseSorting(`\`\`\`json\n${answer({})}\n\`\`\``, email(), OWN)?.verdict).toBe('lead');
  });

  it('keeps only a phone and a reference written in the email', () => {
    const sorted = (values: Record<string, unknown>) => parseSorting(answer(values), email(), OWN)!;
    expect(sorted({ phone: '0612345678' }).phone).toBe('0612345678');
    expect(sorted({ phone: '0699999999' }).phone).toBe('');
    expect(sorted({ items: [{ label: 'machine', reference: 'MC-2G', quantity: '2' }, { label: 'four', reference: 'FOUR-9', quantity: -4 }, { reference: 'x' }] }).items)
      .toEqual([{ label: 'machine', reference: 'MC-2G', quantity: 2 }, { label: 'four', reference: '', quantity: 1 }]);
  });

  it('never answers one of our own addresses or a no-reply one', () => {
    const form = email({ from_email: 'contact@restonet.ma', text: 'Email : client@example.com' });
    expect(clientAddress('client@example.com', form, OWN)).toBe('client@example.com');
    expect(clientAddress('invente@example.com', form, OWN)).toBe('');
    expect(clientAddress('', email({ from_email: 'noreply@site.com', reply_to: 'client@example.com' }), OWN)).toBe('client@example.com');
    expect(clientAddress('', email({ from_email: 'autre@restonet.ma' }), OWN)).toBe('');
    // Owning one Gmail address does not make every Gmail user one of us.
    expect(clientAddress('', email({ from_email: 'client@gmail.com' }), OWN)).toBe('client@gmail.com');
  });

  it('bounds what the reader sends', () => {
    expect(parseIncoming({})).toBeNull();
    const parsed = parseIncoming({ subject: 'a\nb', text: `x\u0000${'y'.repeat(30_000)}`, received_at: '2999-01-01', bulk: 'yes' })!;
    expect(parsed.subject).toBe('a b');
    expect(parsed.text).toHaveLength(20_000);
    expect(new Date(parsed.received_at).getTime()).toBeLessThanOrEqual(Date.now());
    expect(parsed.bulk).toBe(false);
    expect(sortQuestion(email({ bulk: true }))).toContain('liste de diffusion');
  });

  it('searches the catalogue without plurals and small words', () => {
    expect(catalogueWords('2 friteuses doubles')).toBe('2 friteuse double');
    expect(catalogueWords('Lave-vaisselle professionnel à panier')).toBe('lave-vaisselle panier');
  });
});

describe('mailboxes', () => {
  it('finds the provider from the address or the mail servers', () => {
    expect(detectProvider('x@gmail.com').id).toBe('gmail');
    expect(detectProvider('x@restonet.ma', ['mx1.titan.email.']).id).toBe('titan');
    expect(detectProvider('x@qodpos.com', ['mx1.hostinger.com']).id).toBe('hostinger');
    expect(detectProvider('x@y.ma', ['y-ma.mail.protection.outlook.com']).imap).toBe(false);
    expect(detectProvider('x@y.ma', ['mail.y.ma']).id).toBe('autre');
  });
  it('accepts public mail servers only', () => {
    expect(isMailHost('mail.exemple.ma')).toBe(true);
    for (const host of ['127.0.0.1', 'localhost', 'db.internal', 'a.ma/x', '']) expect(isMailHost(host)).toBe(false);
  });
  it('refuses lines with an impossible quantity', () => {
    expect(parseItems([{ barcode: '', label: 'four', quantity: 2 }])).toEqual([{ barcode: null, label: 'four', quantity: 2 }]);
    expect(parseItems([{ label: 'four', quantity: 1.5 }])).toBeNull();
    expect(parseItems([{ label: '', quantity: 1 }])).toBeNull();
  });
  it('keeps what was edited on a line, and refuses an impossible price or discount', () => {
    const custom = { barcode: null, label: 'Hotte', quantity: 1, name: 'Hotte sur mesure', brand: '', price: 4200.5, buyprice: 3000, discount: 5, added: true };
    expect(parseItems([{ ...custom, price: 4200.501, extra: 'x' }])).toEqual([custom]);
    expect(parseItems([{ barcode: 'A', label: 'four', quantity: 1, name: '' }])).toEqual([{ barcode: 'A', label: 'four', quantity: 1 }]);
    for (const wrong of [{ price: -1 }, { price: '12' }, { price: NaN }, { discount: 101 }, { buyprice: 1e9 }]) expect(parseItems([{ ...custom, ...wrong }])).toBeNull();
  });
});

const NOW = Date.parse('2026-12-25T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const lead = (values: Partial<Lead>): Lead => ({
  id: 'l', lead_number: 'L-1001', box: 'leads', status: 'nouveau', lost_reason: null, hot: false, confidence: 90, reason: '', name: 'Salma', phone: '0612345678',
  email: 's@example.com', city: 'Casablanca', language: 'fr', site: 'restonet.ma', other_sites: [], company_id: null, need: 'Un four', missing: [], items: [], discount: 0,
  subject: 'Devis', received_at: ago(1), last_inbound_at: ago(1), last_outbound_at: null, assigned_user_id: null, snoozed_until: null, quote_id: null, quote_number: null, ...values,
});
const PRODUCTS: LeadProducts = {
  A: { barcode: 'A', name: 'Four', brand: '', image: null, price: 100.55, buyprice: 50, stock: 1 },
  B: { barcode: 'B', name: 'Table', brand: '', image: null, price: 10, buyprice: 0, stock: 0 },
};

describe('the day', () => {
  it('orders what waits, most urgent first', () => {
    const queue = todayQueue([
      lead({ id: 'doubt', box: 'verifier' }),
      lead({ id: 'new' }), lead({ id: 'hot', hot: true }),
      lead({ id: 'late', last_inbound_at: ago(3) }), lead({ id: 'latest', last_inbound_at: ago(9) }),
      lead({ id: 'replied', status: 'devis', last_outbound_at: ago(5), last_inbound_at: ago(4) }),
      lead({ id: 'silent', status: 'devis', last_outbound_at: ago(72), last_inbound_at: ago(80) }),
      lead({ id: 'waiting', status: 'devis', last_outbound_at: ago(5), last_inbound_at: ago(8) }),
      lead({ id: 'snoozed', last_inbound_at: ago(9), snoozed_until: ago(-5) }),
      lead({ id: 'won', status: 'gagne' }),
    ], { response_hours: 2, followup_days: 2 }, NOW);
    expect(queue.map(t => t.lead.id)).toEqual(['latest', 'late', 'replied', 'hot', 'new', 'silent', 'doubt']);
  });

  it('filters and sorts what waits by site and time', () => {
    const DAYS = 24;
    const queue = todayQueue([
      lead({ id: 'old', site: 'b.ma', other_sites: ['c.ma'], received_at: ago(40 * DAYS), last_inbound_at: ago(40 * DAYS) }),
      lead({ id: 'week', site: 'a.ma', received_at: ago(5 * DAYS), last_inbound_at: ago(5 * DAYS) }),
      lead({ id: 'month', site: 'b.ma', received_at: ago(20 * DAYS), last_inbound_at: ago(20 * DAYS) }),
      // An old request, but the quote left 3 days ago: the row says 3 days.
      lead({ id: 'quoted', site: 'c.ma', status: 'devis', received_at: ago(50 * DAYS), last_inbound_at: ago(50 * DAYS), last_outbound_at: ago(3 * DAYS) }),
    ], { response_hours: 2, followup_days: 2 }, NOW);
    const ids = (view: Partial<Parameters<typeof viewQueue>[1]>) =>
      viewQueue(queue, { site: '', period: '', sort: '', ...view }, l => (l.id === 'week' ? 10 : 0), NOW).map(t => t.lead.id);
    expect(ids({})).toEqual(['old', 'month', 'week', 'quoted']);
    expect(ids({ site: 'c.ma' })).toEqual(['old', 'quoted']);
    expect(ids({ period: 'jour' })).toEqual([]);
    expect(ids({ period: 'semaine' })).toEqual(['week', 'quoted']);
    expect(ids({ period: 'mois', site: 'b.ma' })).toEqual(['month']);
    expect(ids({ period: 'ancien' })).toEqual(['old']);
    expect(ids({ sort: 'recent' })).toEqual(['quoted', 'week', 'month', 'old']);
    expect(ids({ sort: 'ancien' })).toEqual(['old', 'month', 'week', 'quoted']);
    expect(ids({ sort: 'site' })).toEqual(['week', 'old', 'month', 'quoted']);
    expect(ids({ sort: 'montant' })[0]).toBe('week');
  });

  it('counts like the quote does, and never shows a margin it cannot know', () => {
    expect(amounts([{ barcode: 'A', label: '', quantity: 3 }], 10, PRODUCTS)).toEqual({ total: 271.49, cost: 150, margin: 45, unknown: 0 });
    expect(amounts([{ barcode: 'A', label: '', quantity: 1 }, { barcode: 'B', label: '', quantity: 1 }], 0, PRODUCTS).margin).toBeNull();
    expect(amounts([{ barcode: null, label: 'x', quantity: 1 }], 0, PRODUCTS).unknown).toBe(1);
    // Edited lines: their own price and discount win, and a named, priced line needs no catalogue.
    expect(amounts([{ barcode: 'A', label: '', quantity: 2, price: 200, discount: 0 }, { barcode: null, label: 'x', name: 'Hotte', quantity: 1, price: 100, buyprice: 60 }], 10, PRODUCTS))
      .toEqual({ total: 490, cost: 160, margin: 67, unknown: 0 });
    expect(leadValue(lead({ quote_id: 'q', items: [{ barcode: 'A', label: '', quantity: 1 }] }), PRODUCTS, { q: 500 })).toBe(500);
  });

  it('prepares the right message', () => {
    expect(suggestedTemplate(lead({ missing: ['Ville'] }))).toBe('infos');
    expect(suggestedTemplate(lead({ quote_id: 'q' }))).toBe('devis');
    expect(suggestedTemplate(lead({ status: 'devis', last_outbound_at: ago(0.5) }))).toBe('relance');
    expect(suggestedTemplate(lead({ status: 'devis', last_outbound_at: ago(3) }))).toBe('libre');
    expect(draftMessage(lead({ missing: ['Ville'] }), 'infos', false, 'whatsapp')).toContain('- Ville');
    expect(draftMessage(lead({}), 'accuse', false, 'email')).toContain('Cordialement');
    expect(mailtoUrl('a@b.ma', 'Prix & délai', 'x\ny')).toBe('mailto:a@b.ma?subject=Prix%20%26%20d%C3%A9lai&body=x%0D%0Ay');
  });

  it('gives an agent the client, not the margin', () => {
    const text = handOffMessage(lead({ items: [{ barcode: 'A', label: 'four', quantity: 2 }] }), PRODUCTS);
    expect(text).toContain('2 x Four');
    expect(text).not.toMatch(/50|marge/i);
  });

  it('adds up results by site, without the doubtful ones', () => {
    expect(resultsBySite([lead({ status: 'gagne', quote_id: 'q' }), lead({}), lead({ box: 'verifier' })], () => 100))
      .toEqual([{ site: 'restonet.ma', received: 2, quoted: 1, won: 1, amount: 100 }]);
  });
});

describe('checking a mailbox', () => {
  const NOW = Date.parse('2026-12-25T12:00:00Z');
  const FINE = { dns: 'ok', mx: ['mx1.titan.email'], spf: true, storage: { used: 40, limit: 100 }, last_received_at: '2026-12-25T10:00:00Z' };
  const check = (facts: Record<string, unknown>, box = { email: 'contact@restonet.ma', provider: 'titan' }) => mailboxIssues(box, parseFacts({ ...FINE, ...facts }), NOW);
  const codes = (...args: Parameters<typeof check>) => check(...args).map(i => i.code);

  it('says nothing when all is well, or when a fact is unknown', () => {
    expect(check({})).toEqual([]);
    expect(check({ dns: 'unknown', mx: 'x', spf: null, storage: null, last_received_at: null })).toEqual([]);
  });

  it('names what to repair', () => {
    expect(codes({ dns: 'missing', mx: [], spf: null })).toEqual(['domain']);
    expect(codes({ dns: 'broken', mx: [], spf: null })).toEqual(['dns']);
    expect(codes({ dns: 'no_mail', mx: [], spf: null })).toEqual(['mx']);
    expect(check({ mx: ['mx1.hostinger.com'] })[0].text).toContain('arrivent chez Hostinger');
    expect(check({ storage: { used: 99, limit: 100 } })[0]).toMatchObject({ code: 'storage', level: 'error' });
    expect(check({ storage: { used: 90, limit: 100 } })[0]).toMatchObject({ code: 'storage', level: 'warning' });
    expect(codes({ last_received_at: '2026-12-15T10:00:00Z' })).toEqual(['silent']);
    expect(codes({ spf: false })).toEqual(['spf']);
  });

  it('leaves unknown mail servers and public domains alone', () => {
    expect(codes({ mx: ['filtre.antispam.example'] })).toEqual([]);
    expect(codes({ mx: ['mx1.titan.email'] }, { email: 'contact@restonet.ma', provider: 'autre' })).toEqual([]);
    expect(codes({ dns: 'no_mail', mx: [], spf: false }, { email: 'ventes.exemple@gmail.com', provider: 'gmail' })).toEqual([]);
  });

  it('alerts the phone for what loses clients, not for advice', () => {
    expect(check({ dns: 'missing', spf: false, storage: { used: 90, limit: 100 }, last_received_at: '2026-12-01T10:00:00Z' }).filter(worthAlert).map(i => i.code)).toEqual(['domain', 'storage']);
  });

  it('lists the most serious first, and nothing for a paused mailbox', () => {
    const mailbox = { enabled: true, last_error: 'Mot de passe refusé', health: { issues: check({ spf: false, storage: { used: 99, limit: 100 } }) } };
    expect(mailboxProblems(mailbox).map(p => p.code)).toEqual(['read', 'storage', 'spf']);
    expect(mailboxProblems({ ...mailbox, enabled: false })).toEqual([]);
  });
});
