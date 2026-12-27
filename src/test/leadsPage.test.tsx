import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LeadsPage from '../pages/leads/LeadsPage';
import { ToastProvider } from '../context/ToastContext';
import * as pushLib from '../tasks/lib/push';
import { LeadsService, type Lead, type LeadsData } from '../utils/leadsService';

const user = vi.hoisted(() => ({ superAdmin: true }));
vi.mock('../hooks/useAccess', () => ({ useAccess: () => ({ access: user }) }));
const CATALOGUE = vi.hoisted(() => [
  { barcode: 'T1', name: 'TABLE INOX 180 CM', brand: 'X', provider: 'P', price: 100, buyprice: 50, stock_levels: {} },
  { barcode: 'CAFE2', name: 'MACHINE A CAFE 2 GR', brand: 'Expobar', provider: 'P', price: 30000, buyprice: 20000, stock_levels: { a: 2 } },
]);
vi.mock('../context/AppContext', () => ({ useAppContext: () => ({ state: { products: CATALOGUE } }) }));
vi.mock('../hooks/useProductOverrides', () => { const overrides: never[] = []; return { useProductOverrides: () => ({ overrides }) }; });
vi.mock('../utils/leadsService', () => ({
  encryptPassword: vi.fn(async (password: string) => `chiffré(${password.length})`),
  LeadsService: {
    load: vi.fn(), get: vi.fn(), update: vi.fn(), reread: vi.fn(), addMessage: vi.fn(), deleteMessage: vi.fn(), ignore: vi.fn(), rescue: vi.fn(), convert: vi.fn(),
    rewrite: vi.fn(), tryEmail: vi.fn(), detectProvider: vi.fn(), saveMailbox: vi.fn(), deleteMailbox: vi.fn(), saveSettings: vi.fn(), resetReader: vi.fn(), testAlert: vi.fn(),
  },
}));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ currentUser: { id: 'u1' } }) }));
vi.mock('../tasks/lib/push', () => ({
  pushSupported: vi.fn(() => true), pushPermission: vi.fn(() => 'default'), isPushEnabled: vi.fn(async () => false),
  enablePush: vi.fn(async () => true), pushEndpoint: vi.fn(async () => 'https://push.test/1'),
}));
const push = vi.mocked(pushLib);
const service = vi.mocked(LeadsService);

const LEAD: Lead = {
  id: 'l1', lead_number: 'L-1001', box: 'leads', status: 'nouveau', lost_reason: null, hot: true, confidence: 93, reason: '', name: 'Salma Berrada', phone: '0612345678', email: '',
  city: 'Casablanca', language: 'fr', site: 'restonet.ma', other_sites: [], company_id: 'c1', need: 'Une machine à café et des tables', missing: [],
  items: [{ barcode: 'MC-2G', label: 'machine à café', quantity: 1 }, { barcode: null, label: 'tables inox', quantity: 3 }], discount: 0, subject: 'Devis',
  received_at: '2026-12-01T10:00:00Z', last_inbound_at: '2026-12-01T10:00:00Z', last_outbound_at: null, assigned_user_id: null, snoozed_until: null, quote_id: null, quote_number: null,
};
const MACHINE = { barcode: 'MC-2G', name: 'Machine à café 2 groupes', brand: '', image: null, price: 28500, buyprice: 21400, stock: 3 };
const DATA: LeadsData = {
  leads: [LEAD], ignored: [], mailboxes: [], settings: { response_hours: 2, followup_days: 2, reader_public_key: 'PUB', reader_seen_at: new Date().toISOString() },
  agents: [], companies: [{ id: 'c1', name: 'Restonet' }], products: { 'MC-2G': MACHINE }, quote_totals: {},
};
const detail = (values: Partial<Lead> = {}) => ({ lead: { ...LEAD, ...values, body: 'Texte <b>brut</b>' }, messages: [], products: { 'MC-2G': MACHINE } });

function open(path: string, values: Record<string, unknown> = {}) {
  service.load.mockResolvedValue({ ...DATA, ...values });
  service.get.mockResolvedValue(detail());
  render(<ToastProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="/leads/:view?" element={<LeadsPage />} /></Routes></MemoryRouter></ToastProvider>);
}
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals(); user.superAdmin = true; localStorage.clear(); });

describe('Leads', () => {
  it('shows nothing to anyone but the super admin, and asks the server nothing', () => {
    user.superAdmin = false;
    open('/leads');
    expect(screen.queryByRole('heading')).toBeNull();
    expect(service.load).not.toHaveBeenCalled();
  });

  it('shows who waits today', async () => {
    open('/leads');
    expect(await screen.findByText('1 client attend une réponse')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Répondre : Salma Berrada' })).toHaveAttribute('href', '/leads/liste?lead=l1');
  });

  it('makes the quote only once every line has a catalogue product', async () => {
    open('/leads/liste?lead=l1');
    const create = await screen.findByRole('button', { name: 'Créer le devis' });
    expect(create).toBeDisabled();
    // "tables inox" is not written so in the catalogue: the closest comes up.
    fireEvent.click(screen.getByRole('button', { name: 'Chercher' }));
    fireEvent.click(await screen.findByRole('button', { name: /TABLE INOX 180 CM/ }));
    expect(create).toBeEnabled();
    const items = [LEAD.items[0], { barcode: 'T1', label: 'tables inox', quantity: 3 }];
    service.update.mockResolvedValue(detail({ items }));
    service.convert.mockResolvedValue({ ...detail({ items, quote_id: 'q1', quote_number: 'QT-1' }), quote: { quote_id: 'q1', quote_number: 'QT-1' } });
    fireEvent.click(create);
    expect(await screen.findByRole('link', { name: 'Ouvrir le devis' })).toHaveAttribute('href', '/quote-cart/q1');
    expect(service.update).toHaveBeenCalledWith('l1', { items, discount: 0 });
    expect(service.convert).toHaveBeenCalledWith('l1', 'c1');
  });

  it('adds products found in the catalogue, as the quote editor does', async () => {
    open('/leads/liste?lead=l1');
    const search = await screen.findByLabelText('Ajouter un produit');
    fireEvent.change(search, { target: { value: 'Machine à café espresso professionnelle à 2 groupes' } });
    expect(await screen.findByText('Rien d’exact. Les produits les plus proches :')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'cafe2' } });
    await waitFor(() => expect(screen.queryByText(/Rien d’exact/)).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /MACHINE A CAFE 2 GR/ }));
    expect(search).toHaveValue('');
    expect(screen.getByLabelText('Prix unitaire TTC, MACHINE A CAFE 2 GR')).toHaveValue(30000);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(await screen.findByText(/Aucun produit/)).toBeInTheDocument();
  });

  it('edits every line and adds a product outside the catalogue', async () => {
    open('/leads/liste?lead=l1');
    const create = await screen.findByRole('button', { name: 'Créer le devis' });
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Machine à café 2 groupes' }));
    type('Nom du produit sur le devis', 'Machine pro');
    fireEvent.click(screen.getByRole('button', { name: 'Terminé' }));
    type('Prix unitaire TTC, Machine pro', '27000');
    type('Remise (%), Machine pro', '10');
    // The line the catalogue does not have only needs a price.
    type('Prix unitaire TTC, tables inox', '900');
    expect(create).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Produit hors catalogue' }));
    type('Désignation *', 'Hotte sur mesure');
    type('Prix unitaire TTC *', '4200');
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter au devis' }));
    service.update.mockResolvedValue(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(service.update).toHaveBeenCalledWith('l1', { discount: 0, items: [
      { barcode: 'MC-2G', label: 'machine à café', quantity: 1, name: 'Machine pro', price: 27000, discount: 10 },
      { barcode: null, label: 'tables inox', quantity: 3, name: 'tables inox', price: 900 },
      { barcode: null, label: 'Hotte sur mesure', quantity: 1, name: 'Hotte sur mesure', brand: '', code: '', price: 4200, added: true },
    ] }));
  });

  it('has the AI read again an email it could not sort', async () => {
    open('/leads/liste?lead=l1');
    service.get.mockResolvedValue(detail({ items: [], need: 'Devis' }));
    service.reread.mockResolvedValue(detail());
    fireEvent.click(await screen.findByRole('button', { name: 'Relire l’email avec l’IA' }));
    expect(await screen.findByText('Une machine à café et des tables', { selector: 'article p' })).toBeInTheDocument();
    expect(service.reread).toHaveBeenCalledWith('l1');
    expect(await screen.findByText('Machine à café 2 groupes')).toBeInTheDocument();
    expect(screen.getByText('Demandé : machine à café')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Relire l’email avec l’IA' })).toBeNull();
  });

  it('opens WhatsApp with the message and notes it', async () => {
    const opened = vi.fn();
    vi.stubGlobal('open', opened);
    open('/leads/liste?lead=l1');
    fireEvent.click(await screen.findByRole('tab', { name: 'Messages' }));
    service.addMessage.mockResolvedValue(detail({ status: 'discussion' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir dans WhatsApp' }));
    expect(opened.mock.calls[0][0]).toContain('phone=212612345678');
    await waitFor(() => expect(service.addMessage).toHaveBeenCalledWith('l1', expect.objectContaining({ channel: 'whatsapp', direction: 'out' })));
  });

  it('shows the email as plain text', async () => {
    open('/leads/liste?lead=l1');
    expect(await screen.findByText('Texte <b>brut</b>')).toBeInTheDocument();
  });

  it('turns phone alerts on from the first page, and proves it with a test', async () => {
    open('/leads');
    fireEvent.click(await screen.findByRole('button', { name: 'Activer' }));
    await waitFor(() => expect(service.testAlert).toHaveBeenCalledWith('https://push.test/1'));
    expect(push.enablePush).toHaveBeenCalledWith('u1');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Activer' })).toBeNull());
  });

  it('says why a test alert did not leave', async () => {
    push.isPushEnabled.mockResolvedValueOnce(true);
    service.testAlert.mockRejectedValueOnce(new Error('Clés VAPID absentes'));
    open('/leads/reglages');
    fireEvent.click(await screen.findByRole('button', { name: 'Tester' }));
    expect(await screen.findByText('Clés VAPID absentes')).toBeInTheDocument();
  });

  it('registers again a device that already receives alerts, and does not ask', async () => {
    push.isPushEnabled.mockResolvedValueOnce(true);
    open('/leads');
    await waitFor(() => expect(push.enablePush).toHaveBeenCalledWith('u1'));
    expect(screen.queryByRole('button', { name: 'Activer' })).toBeNull();
    expect(service.testAlert).not.toHaveBeenCalled();
  });

  it('stops asking on this device after "Plus tard"', async () => {
    open('/leads');
    fireEvent.click(await screen.findByRole('button', { name: 'Plus tard' }));
    expect(screen.queryByRole('button', { name: 'Activer' })).toBeNull();
    expect(localStorage.getItem('stocky_leads_alerts_later')).toBe('1');
  });

  it('says which mailbox to repair, and how', async () => {
    const mailbox = { id: 'm1', email: 'contact@restonet.ma', provider: 'titan', imap_host: 'imap.titan.email', username: 'contact@restonet.ma', site: 'restonet.ma', company_id: null, enabled: true, scan_days: 0, last_checked_at: null, last_error: null,
      health: { storage: { used: 99, limit: 100 }, issues: [{ code: 'storage', level: 'error', text: 'Boîte pleine (99 %).', fix: 'Videz la corbeille.' }] } };
    open('/leads', { mailboxes: [mailbox] });
    fireEvent.click(await screen.findByRole('link', { name: /contact@restonet.ma : Boîte pleine/ }));
    expect(await screen.findByText('À réparer')).toBeInTheDocument();
    expect(screen.getByText('Videz la corbeille.', { exact: false })).toBeInTheDocument();
  });

  it('never sends a mailbox password as typed', async () => {
    open('/leads/reglages');
    fireEvent.click(await screen.findByRole('button', { name: 'Relier une boîte' }));
    fireEvent.change(screen.getByLabelText('Adresse email'), { target: { value: 'ventes@gmail.com' } });
    fireEvent.blur(screen.getByLabelText('Adresse email'));
    await waitFor(() => expect(screen.getByLabelText('Fournisseur')).toHaveValue('gmail'));
    fireEvent.change(screen.getByLabelText('Site ou activité'), { target: { value: 'restonet.ma' } });
    fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'abcd efgh ijkl mnop' } });
    service.saveMailbox.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole('button', { name: 'Relier' }));
    await waitFor(() => expect(service.saveMailbox).toHaveBeenCalled());
    expect(service.saveMailbox.mock.calls[0][0].secret).toBe('chiffré(16)');
    expect(JSON.stringify(service.saveMailbox.mock.calls)).not.toContain('abcd');
  });
});
