import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Kitchen configurator: checks on what the websites send, the product list
// editor, and the plan and "hors catalogue" lines on a request.

const state = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('../utils/supabaseClient', () => ({
  supabase: {
    functions: { invoke: state.invoke },
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }) }) },
  },
}));
vi.mock('../utils/session', async importOriginal => ({ ...(await importOriginal<typeof import('../utils/session')>()), getToken: () => 'tok' }));
const showToast = vi.fn();
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ logout: vi.fn() }) }));
vi.mock('../hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('../hooks/useQrCode', () => ({ useQrCode: () => '' }));

import KioskAdminPage from '../pages/kiosk/KioskAdminPage';
import { KioskCustomItems, KioskRequestPlan } from '../pages/kiosk/KioskRequestPlan';
import { catalogueProblem, planByZone, rangePrice, sizeFromName } from '../utils/configurator';
import type { ConfiguratorNeed, KioskCustomItem, KioskPlanDetails, KioskRequestItem } from '../utils/kioskService';
import { parseCustomItems, parseNeeds, parsePlan, websiteHost } from '../../supabase/functions/_shared/configurator';

const need = (values: Partial<ConfiguratorNeed> = {}): ConfiguratorNeed => ({
  id: 'four', n: 'Four mixte', z: 'cook', m: 'oven', f: '', sec: 'EO-EEEEE',
  opts: [{ id: 'p1', ref: 'F-10', n: 'Four 10 niveaux', w: 90, d: 80, h: 100, src: 'Nom Stocky', on: true }],
  ...values,
});
const CUSTOM: KioskCustomItem = { name: 'Bac à glace', width_cm: 60, depth_cm: 70, height_cm: 85, floor_name: 'Étage 1', zone: 's', quantity: 2, unit_price: null };
const PLAN: KioskPlanDetails = {
  url: 'https://cuisimat-groupe.ma/composer-test/?plan=abc', source: 'cuisimat-groupe.ma',
  floors: [{ name: 'Rez-de-chaussée', kitchen: 30, dining: 0 }, { name: 'Étage 1', kitchen: 0, dining: 50 }],
  placements: [{ barcode: 'F-10', floor: 0, zone: 'k', quantity: 1 }, { barcode: 'F-10', floor: 1, zone: 's', quantity: 2 }, { barcode: 'GONE', floor: 0, zone: 'k', quantity: 1 }],
};
const ITEM: KioskRequestItem = { product_barcode: 'F-10', product_name: 'Four', product_brand: 'M', product_image: null, quantity: 3, unit_price: 100, price_mode: 'retail', subtotal: 300 };

describe('what the edge function accepts', () => {
  it('keeps an id only while it names the same product', () => {
    let count = 0;
    const newId = () => `snew${++count}`;
    const same = parseNeeds([need()], [need()], newId);
    expect(same).toMatchObject({ needs: [{ opts: [{ id: 'p1' }] }] });
    const swapped = parseNeeds([need({ opts: [{ ...need().opts[0], ref: 'F-20' }] })], [need()], newId);
    expect(swapped).toMatchObject({ needs: [{ opts: [{ id: 'snew1', ref: 'F-20' }] }] });
    const twice = parseNeeds([need({ opts: [need().opts[0], need().opts[0]] })], [], newId);
    expect(twice).toMatchObject({ needs: [{ opts: [{ id: 'p1' }, { id: 'snew2' }] }] });
  });

  it('refuses an unusable list', () => {
    for (const bad of [[], 'x', [need({ sec: 'EE' })], [need(), need()], [need({ opts: [{ ...need().opts[0], w: 2 }] })], [need({ opts: [{ ...need().opts[0], ref: '' }] })]]) {
      expect(parseNeeds(bad, [], () => 's1')).toHaveProperty('error');
    }
  });

  it('never takes a price from the public side', () => {
    expect(parseCustomItems([{ ...CUSTOM, unit_price: 5 }], false)).toMatchObject([{ unit_price: null }]);
    expect(parseCustomItems([{ ...CUSTOM, unit_price: 5 }], true)).toMatchObject([{ unit_price: 5 }]);
    expect(parseCustomItems([{ ...CUSTOM, unit_price: null }], true)).toMatchObject([{ unit_price: null }]);
    expect(parseCustomItems([{ ...CUSTOM, unit_price: -1 }], true)).toHaveProperty('error');
    expect(parseCustomItems(undefined, false)).toEqual([]);
  });

  it('keeps only https links and placements on a real floor', () => {
    expect(parsePlan(PLAN)).toEqual(PLAN);
    expect(parsePlan({ ...PLAN, url: 'javascript:alert(1)' })?.url).toBeNull();
    expect(parsePlan({ ...PLAN, placements: [{ barcode: 'F-10', floor: 9, zone: 'k', quantity: 1 }] })?.placements).toEqual([]);
    expect(parsePlan('x')).toBeNull();
  });
});

describe('website of a link', () => {
  it('keeps the bare host', () => {
    for (const value of ['cuisimat-groupe.ma', ' https://www.Cuisimat-Groupe.ma/contact?x=1 ', 'www.cuisimat-groupe.ma']) expect(websiteHost(value)).toBe('cuisimat-groupe.ma');
    for (const value of ['', null, 'cuisimat', 'a b.ma', 'javascript:alert(1)', 'x@y.ma']) expect(websiteHost(value)).toBeNull();
  });
});

describe('configurator helpers', () => {
  it('reads sizes in cm or mm', () => {
    expect(sizeFromName('TABLE 1200*700*850 MM')).toEqual({ w: 120, d: 70, h: 85 });
    expect(sizeFromName('Four 90 x 80 x 100')).toEqual({ w: 90, d: 80, h: 100 });
    expect(sizeFromName('Four 10 niveaux')).toBeNull();
  });

  it('splits a request by floor and zone', () => {
    const zones = planByZone(PLAN, [ITEM], [CUSTOM]);
    expect(zones.map(zone => [zone.floor, zone.zone, zone.total, zone.unpriced])).toEqual([
      ['Rez-de-chaussée', 'Cuisine', 100, 0], ['Étage 1', 'Salle', 200, 2],
    ]);
  });

  it('names the product to correct', () => {
    expect(catalogueProblem([need()])).toBeNull();
    expect(catalogueProblem([need({ opts: [{ ...need().opts[0], h: 0 }] })])).toMatch(/Four 10 niveaux/);
  });
});

describe('furniture ranges', () => {
  it('gives the usual price of a range', () => {
    expect(rangePrice('Chaise, économique')).toBe("jusqu'à 550 DH");
    expect(rangePrice('Table 70 × 70, milieu de gamme')).toBe('de 950 à 1 500 DH');
    expect(rangePrice('Table ronde Ø 70, milieu de gamme')).toBe('de 950 à 1 500 DH');
    expect(rangePrice('Table 120 × 70, luxe')).toBe('à partir de 2 200 DH');
    for (const name of ['Banquette, luxe', 'Table 200 × 76, luxe', 'Chaise', 'Bac à glace']) expect(rangePrice(name)).toBe('');
  });

  it('shows it beside the line to price only', () => {
    render(<KioskCustomItems items={[{ ...CUSTOM, name: 'Chaise, luxe' }, CUSTOM]} onChange={() => {}} />);
    expect(screen.getAllByText(/Prix habituel de cette gamme/)).toHaveLength(1);
  });
});

describe('client plan', () => {
  it('keeps the product detail folded until it is opened', () => {
    render(<KioskRequestPlan plan={PLAN} items={[ITEM]} custom={[CUSTOM]} />);
    const details = screen.getByText('Détail des produits par zone').closest('details')!;
    expect(details.open).toBe(false);
    expect(details.contains(screen.getByText('Bac à glace'))).toBe(true);
    expect(details.contains(screen.getByText('Voir le plan 2D et 3D'))).toBe(false);
    fireEvent.click(screen.getByText('Détail des produits par zone'));
    expect(details.open).toBe(true);
  });
});

describe('kiosk page', () => {
  const REQUEST = {
    id: 'r1', request_number: 'KSK-1', customer_name: 'Client Test', customer_phone: '0612345678', customer_email: null, customer_note: null,
    internal_notes: null, contact_details_pending: false, status: 'new', total_amount: 300, quote_id: null, submitted_at: '2026-12-23T10:00:00Z',
    assigned_company_id: 'c1', assigned_user_id: null, items: [ITEM], custom_items: [CUSTOM], plan_details: PLAN, events: [],
    kiosk_profile: { name: 'Configurateur', website: 'cuisimat-groupe.ma' },
  };
  const PROFILES = [
    { id: 'k1', company_id: 'c1', name: 'Tablette accueil', enabled: true, public_token: 't1', website: null },
    { id: 'w1', company_id: 'c1', name: 'Configurateur', enabled: true, public_token: 't2', website: 'cuisimat-groupe.ma' },
  ];
  let failure: { status: number; error: string } | null = null;
  let ignoresChannel = false;

  beforeEach(() => {
    failure = null;
    ignoresChannel = false;
    showToast.mockReset();
    state.invoke.mockReset();
    state.invoke.mockImplementation(async (_name: string, { body }: { body: Record<string, unknown> }) => {
      const answer = (data: unknown) => ({ data, error: null });
      switch (body.action) {
        case 'admin_bootstrap': return answer({ profiles: PROFILES, companies: [{ id: 'c1', name: 'Société' }], users: [], permissions: { can_manage_profiles: true, can_assign_requests: true, is_superadmin: true } });
        case 'admin_list_requests': return answer({ requests: [REQUEST], total: 1, channel: ignoresChannel ? undefined : body.channel });
        case 'admin_get_request': return answer({ request: REQUEST });
        case 'admin_configurator':
        case 'admin_configurator_save':
          if (failure) return { data: null, error: { context: new Response(JSON.stringify({ error: failure.error }), { status: failure.status }) } };
          return answer({ needs: body.needs || [need()], version: body.needs ? 5 : 4, updated_by: 'Nour', updated_source: 'stocky', updated_at: null });
        default: return answer({});
      }
    });
  });
  const open = (channel: 'kiosk' | 'website' = 'website') => render(<MemoryRouter><KioskAdminPage channel={channel} /></MemoryRouter>);
  const calls = (action: string) => state.invoke.mock.calls.map(call => call[1].body).filter(body => body.action === action);

  it('saves the product list with the version it was read at', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Configurateur' }));
    fireEvent.click(await screen.findByRole('button', { name: /Four mixte/ }));
    fireEvent.change(screen.getByLabelText('Nom par défaut sur les sites'), { target: { value: 'Four pro' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls('admin_configurator_save')).toHaveLength(1));
    expect(calls('admin_configurator_save')[0]).toMatchObject({ base_version: 4, needs: [{ opts: [{ id: 'p1', n: 'Four pro' }] }] });
  });

  it('says so when the server is not updated yet', async () => {
    failure = { status: 400, error: 'Invalid action' };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Configurateur' }));
    expect(await screen.findByText('Configurateur pas encore activé')).toBeInTheDocument();
  });

  it('asks for the missing price before making the quote', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    open();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Ouvrir' }))[0]);
    expect(await screen.findByText('Rez-de-chaussée · Cuisine')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Voir le plan/ })).toHaveAttribute('href', PLAN.url);
    fireEvent.click(screen.getByRole('button', { name: /Créer le devis/ }));
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Prix à compléter' }));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByPlaceholderText('À chiffrer'), { target: { value: '50' } });
    expect(screen.getByText(/Total : 400,00 DH/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Créer le devis/ }));
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
  });

  it('shows the websites and their requests, filtered by site', async () => {
    open();
    expect(await screen.findByRole('heading', { name: 'Demandes en ligne' })).toBeInTheDocument();
    expect(calls('admin_list_requests')[0]).toMatchObject({ channel: 'website', website: null });
    expect(screen.getByText('Plan')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Origine'), { target: { value: 'cuisimat-groupe.ma' } });
    await waitFor(() => expect(calls('admin_list_requests').at(-1)).toMatchObject({ channel: 'website', website: 'cuisimat-groupe.ma', page: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'Sites reliés' }));
    expect(screen.getByRole('heading', { name: 'cuisimat-groupe.ma' })).toBeInTheDocument();
    expect(screen.queryByText('Tablette accueil')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'QR code' })).not.toBeInTheDocument();
  });

  it('keeps only the showroom on the kiosk page', async () => {
    open('kiosk');
    expect(await screen.findByRole('heading', { name: 'Demandes Kiosque' })).toBeInTheDocument();
    expect(calls('admin_list_requests')[0]).toMatchObject({ channel: 'kiosk' });
    expect(screen.queryByRole('button', { name: 'Configurateur' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Site')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Liens & réglages' }));
    expect(screen.getByText('Tablette accueil')).toBeInTheDocument();
    expect(screen.queryByText('Configurateur')).not.toBeInTheDocument();
  });

  it('never passes kiosk requests off as online ones on an older server', async () => {
    ignoresChannel = true;
    open();
    expect(await screen.findByText(/Mise à jour à terminer/)).toBeInTheDocument();
    expect(screen.queryByText('KSK-1')).not.toBeInTheDocument();
  });

  it('asks for the address of a new site', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Sites reliés' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nouveau site' }));
    fireEvent.change(screen.getByLabelText('Nom interne'), { target: { value: 'Restonet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText(/Indiquez l’adresse du site/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Site web/), { target: { value: 'restonet.ma' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(calls('admin_save_profile')).toHaveLength(1));
    expect(calls('admin_save_profile')[0].profile).toMatchObject({ website: 'restonet.ma', show_prices: false, only_with_sectors: false });
  });
});
