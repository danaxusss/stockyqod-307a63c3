import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuoteCartPage } from '../pages/QuoteCartPage';
import { SupabaseClientsService } from '../utils/supabaseClients';
import { SupabaseQuotesService } from '../utils/supabaseQuotes';
import { saveQuoteAnywhere } from '../utils/offlineQuotes';

const showToast = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => ({ username: 'vendeur', custom_seller_name: 'Vendeur' }));
const auth = vi.hoisted(() => ({
  currentUser: user, authenticatedUser: user, isAdmin: false, companyId: 'co-1', isCompta: false, isSuperAdmin: false,
  canAccessStockLocation: () => true, getDisplayPrice: () => 0,
}));
// The page's effects depend on these: the same objects on every render, as in the app.
const app = vi.hoisted(() => ({ state: { products: [] } }));
const overrides = vi.hoisted(() => ({ getOriginalName: () => '', overrides: {} }));
const cart = vi.hoisted(() => ({ cart: { items: [], totalItems: 0 }, emptyCart: vi.fn() }));

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../context/AppContext', () => ({ useAppContext: () => app }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../hooks/useAccess', () => ({ useAccess: () => ({ access: { ownQuotesOnly: false } }) }));
vi.mock('../hooks/useQuoteCart', () => ({ useQuoteCart: () => cart }));
vi.mock('../hooks/useProductOverrides', () => ({ useProductOverrides: () => overrides }));
vi.mock('../utils/activityLogger', () => ({ ActivityLogger: { log: vi.fn(async () => undefined) } }));
vi.mock('../utils/companySettings', async original => ({
  ...(await original<object>()), CompanySettingsService: { getSettings: vi.fn(async () => null) },
}));
vi.mock('../utils/supabaseStockLocations', () => ({ StockLocationsService: { getProviders: vi.fn(async () => []) } }));
vi.mock('../utils/supabaseUsers', () => ({ SupabaseUsersService: { getAllUsers: vi.fn(async () => []), updateOwnSellerName: vi.fn() } }));
vi.mock('../utils/quoteAttachments', () => {
  const none = { sheetIds: [], images: [] };
  return { NO_ATTACHMENTS: none, findQuoteAttachments: vi.fn(async () => none), attachmentsSummary: () => '', createAttachmentsLink: vi.fn(), quoteBundleSections: vi.fn() };
});
vi.mock('../utils/offlineQuotes', () => ({ pendingQuote: vi.fn(async () => undefined), saveQuoteAnywhere: vi.fn() }));

const existing = {
  id: 'c1', full_name: 'Nouredine Harchi', phone_number: '0600000001', address: '', city: 'Fès', ice: '', email: '',
  client_code: 'N8', created_at: '', updated_at: '',
};
const product = { barcode: 'P1', name: 'Four', brand: '', price: 120, buyprice: 100, reseller_price: 110, provider: '', stock_levels: {} };
const save = vi.mocked(saveQuoteAnywhere);
const upsert = vi.spyOn(SupabaseClientsService, 'smartUpsertClient');

beforeEach(() => {
  vi.spyOn(SupabaseQuotesService, 'getQuote').mockImplementation(async () => ({
    id: 'q1', quoteNumber: 'D-1', status: 'draft', createdAt: new Date(), updatedAt: new Date(), totalAmount: 120, notes: '',
    customer: { fullName: 'nouredine', phoneNumber: '0699999999', address: 'Rue 1', city: '', salesPerson: 'Vendeur' },
    items: [{ id: 'l1', product, quantity: 1, unitPrice: 120, marginPercentage: 20, subtotal: 120, finalPrice: 120, addedAt: new Date() }],
  }) as never);
  vi.spyOn(SupabaseClientsService, 'getClientByPhone').mockResolvedValue(null);
  vi.spyOn(SupabaseClientsService, 'findSimilarByName').mockResolvedValue([existing]);
  upsert.mockResolvedValue({ ...existing, id: 'c2', client_code: 'N9' });
  save.mockResolvedValue({ where: 'server', base: 'b1' });
});
afterEach(() => { vi.clearAllMocks(); });

const saveButtons = () => screen.getAllByRole('button', { name: /Enregistrer|Sauvegarder/ });
async function openQuestion() {
  render(<MemoryRouter initialEntries={['/quote-cart/q1']}><Routes><Route path="/quote-cart/:quoteId" element={<QuoteCartPage />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(saveButtons().length).toBeGreaterThan(0));
  fireEvent.click(saveButtons()[0]);
  await screen.findByText('Client similaire détecté');
}
const saved = () => waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));

describe('a quote for a name that already has a client file', () => {
  it('is saved under the existing client when it is chosen', async () => {
    await openQuestion();
    fireEvent.click(screen.getByRole('button', { name: /Nouredine Harchi/ }));
    await saved();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0]).toMatchObject({
      id: 'q1',
      customer: { fullName: 'Nouredine Harchi', phoneNumber: '0600000001', city: 'Fès', address: 'Rue 1', clientCode: 'N8', salesPerson: 'Vendeur' },
    });
    expect(save.mock.calls[1][1]).toBe('b1');
    expect(upsert).not.toHaveBeenCalled();
    expect(screen.queryByText('Client similaire détecté')).not.toBeInTheDocument();
    await waitFor(() => expect(saveButtons()[0]).toBeEnabled());
  });

  it('shows an error when saving under the chosen client fails', async () => {
    await openQuestion();
    save.mockRejectedValueOnce(new Error('refusé'));
    fireEvent.click(screen.getByRole('button', { name: /Nouredine Harchi/ }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'refusé' })));
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
  });

  it('creates a new client file when asked to', async () => {
    await openQuestion();
    fireEvent.click(screen.getByRole('button', { name: 'Créer nouveau client' }));
    await saved();
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ phone_number: '0699999999' }));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('can be saved again after Annuler', async () => {
    await openQuestion();
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(saveButtons()[0]).toBeEnabled());
    expect(upsert).not.toHaveBeenCalled();
    fireEvent.click(saveButtons()[0]);
    expect(await screen.findByText('Client similaire détecté')).toBeInTheDocument();
  });
});
