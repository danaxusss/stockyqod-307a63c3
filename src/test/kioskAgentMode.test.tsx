import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import KioskPage, { type KioskAgentMode } from '../pages/kiosk/KioskPage';
import { KioskService } from '../utils/kioskService';
import { SupabaseClientsService } from '../utils/supabaseClients';
import { computeAccess, buildModules, KIOSK_AGENT_PATH, type AccessFlags } from '../lib/navigation';

vi.mock('../utils/kioskService', () => ({
  KioskRequestError: class KioskRequestError extends Error {
    constructor(message: string, readonly status: number | null, readonly serverMessage: string | null) { super(message); }
  },
  KioskService: {
    loadPublic: vi.fn(),
    listPublicProducts: vi.fn(),
    listPublicBrands: vi.fn(),
    submit: vi.fn(),
    agentProductInfo: vi.fn(),
    agentSubmit: vi.fn(),
    imageUrl: vi.fn(() => null),
    productImages: vi.fn(async () => []),
  },
}));

vi.mock('../utils/supabaseClients', () => ({
  SupabaseClientsService: { searchClients: vi.fn() },
}));

const service = vi.mocked(KioskService);
const clients = vi.mocked(SupabaseClientsService);
const TOKEN = '00000000-0000-4000-8000-000000000000';

afterEach(() => { vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); });

const DRILL = {
  barcode: '611000000001', name: 'Perceuse de test', brand: 'Stocky', image: null,
  kiosk_category: 'equipment' as const, price: null, available: true,
};

const CLIENT = {
  id: '11111111-1111-4111-8111-111111111111', full_name: 'Café Atlas', phone_number: '0600000000',
  address: '1 rue X', city: 'Rabat', ice: '', email: 'atlas@example.com', client_code: 'C0042',
  created_at: '', updated_at: '',
};

function mockKiosk() {
  service.loadPublic.mockResolvedValue({
    profile: {
      id: 'profile-1', name: 'Accueil', company_name: 'Stocky Test',
      greeting_title: 'Bienvenue chez Stocky', greeting_message: 'Préparez votre demande.',
      logo_url: null, accent_color: '#2563eb', language: 'fr', customer_languages: ['fr'],
      allow_deferred_contact: true, success_screen_seconds: 20, grid_columns: 0,
      // The kiosk hides prices from clients: staff still see them.
      show_prices: false, price_mode: 'retail', require_email: false, show_availability: false,
      inactivity_timeout_seconds: 60, showcase_enabled: true,
    },
    brands: ['Stocky'],
    sectors: [],
  } as never);
  service.listPublicProducts.mockImplementation(async (_token, options = {}) => (
    options.featuredOnly
      ? { products: [], total: 0, page: 0, page_size: 24 }
      : { products: [DRILL], total: 1, page: 0, page_size: 48 }
  ));
  service.listPublicBrands.mockResolvedValue({ brands: ['Stocky'], brand_series: {} });
  service.agentProductInfo.mockResolvedValue([{ barcode: DRILL.barcode, retail_price: 799, reseller_price: 650, stock: 12 }]);
}

function renderAgent(overrides: Partial<KioskAgentMode> = {}) {
  const agent: KioskAgentMode = {
    token: TOKEN, userName: 'Sara', onExit: vi.fn(), onOpenQuote: vi.fn(), onOpenRequests: vi.fn(), ...overrides,
  };
  render(<MemoryRouter><KioskPage agent={agent} /></MemoryRouter>);
  return agent;
}

async function addDrillAndReview() {
  expect(await screen.findByText('Perceuse de test')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Ajouter/i }));
  fireEvent.click(screen.getByRole('button', { name: /Voir ma demande/i }));
  expect(screen.getByRole('heading', { name: 'Vérifier la demande' })).toBeInTheDocument();
}

describe('Kiosk sales mode', () => {
  it('opens on the products with stock and both prices, without welcome screen or showcase', async () => {
    mockKiosk();
    renderAgent();
    expect(await screen.findByText('Perceuse de test')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Bienvenue chez Stocky' })).not.toBeInTheDocument();
    expect(await screen.findByText(/Stock 12/)).toBeInTheDocument();
    expect(screen.getByText(/Rev\. 650,00 DH/)).toBeInTheDocument();
    // Retail price shown to staff although the kiosk hides prices from clients.
    expect(screen.getAllByText(/799,00 DH/).length).toBeGreaterThan(0);
    expect(service.agentProductInfo).toHaveBeenCalledWith([DRILL.barcode]);
  });

  it('switches to a compact list view, remembered on the device', async () => {
    mockKiosk();
    renderAgent();
    expect(await screen.findByTestId('kiosk-grid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Liste' }));
    expect(screen.getByTestId('kiosk-list')).toBeInTheDocument();
    expect(localStorage.getItem('stocky-kiosk-agent-view')).toBe('list');
  });

  it('picks an existing client and creates the quote at once', async () => {
    mockKiosk();
    clients.searchClients.mockResolvedValue([CLIENT]);
    service.agentSubmit.mockResolvedValue({ request_id: 'r1', request_number: 'KSK-1', quote: { quote_id: 'q1', quote_number: 'DV-1' } });
    const agent = renderAgent();
    await addDrillAndReview();

    fireEvent.change(screen.getByPlaceholderText('Nom, téléphone ou code client'), { target: { value: 'atlas' } });
    fireEvent.click(await screen.findByRole('button', { name: /Café Atlas/ }));
    expect(screen.getByText('0600000000 · C0042')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Créer le devis/ }));
    await waitFor(() => expect(agent.onOpenQuote).toHaveBeenCalledWith('q1'));
    expect(service.agentSubmit).toHaveBeenCalledWith(
      TOKEN,
      expect.objectContaining({ name: 'Café Atlas', phone: '0600000000', email: 'atlas@example.com' }),
      [{ barcode: DRILL.barcode, quantity: 1 }],
      { deferContact: false, clientId: CLIENT.id, convert: true },
    );
    expect(service.submit).not.toHaveBeenCalled();
  });

  it('saves the request for the agent, with no countdown back to the start', async () => {
    mockKiosk();
    service.agentSubmit.mockResolvedValue({ request_id: 'r1', request_number: 'KSK-2', quote: null });
    const agent = renderAgent();
    await addDrillAndReview();
    fireEvent.change(screen.getByLabelText(/Nom complet/), { target: { value: 'Nouveau Client' } });
    fireEvent.change(screen.getByLabelText(/Téléphone/), { target: { value: '0611111111' } });
    fireEvent.click(screen.getByRole('button', { name: /Enregistrer la demande/ }));

    expect(await screen.findByText('KSK-2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Demande enregistrée' })).toBeInTheDocument();
    expect(screen.queryByText(/Nouvelle demande dans/)).not.toBeInTheDocument();
    expect(service.agentSubmit).toHaveBeenCalledWith(TOKEN, expect.objectContaining({ name: 'Nouveau Client' }), expect.any(Array),
      { deferContact: false, clientId: undefined, convert: false, offline: { ref: expect.any(String) } });
    fireEvent.click(screen.getByRole('button', { name: /Mes demandes/ }));
    expect(agent.onOpenRequests).toHaveBeenCalled();
  });

  it('needs the client details before creating a quote', async () => {
    mockKiosk();
    renderAgent();
    await addDrillAndReview();
    fireEvent.click(screen.getByLabelText(/plus tard/i));
    expect(screen.getByRole('button', { name: /Créer le devis/ })).toBeDisabled();
  });

  it('shows the search as a removable filter, cleared by "clear all"', async () => {
    mockKiosk();
    renderAgent();
    expect(await screen.findByText('Perceuse de test')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Rechercher/i), { target: { value: 'perceuse' } });
    expect(await screen.findByText('« perceuse »')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Réinitialiser les filtres/i }));
    await waitFor(() => expect(screen.queryByText('« perceuse »')).not.toBeInTheDocument());
    expect(screen.getByPlaceholderText(/Rechercher/i)).toHaveValue('');
  });

  it('is in the Ventes menu for staff who handle kiosk requests', () => {
    const flags = { canCreateQuote: true } as AccessFlags;
    const ventes = buildModules(computeAccess(flags)).find(module => module.id === 'ventes');
    expect(ventes?.items).toContainEqual({ to: KIOSK_AGENT_PATH, label: 'Kiosque vendeur' });
    const none = buildModules(computeAccess({ canCreateQuote: false } as AccessFlags)).find(module => module.id === 'ventes');
    expect(none?.items.some(item => item.to === KIOSK_AGENT_PATH)).toBe(false);
  });
});
