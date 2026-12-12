import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// "Only products with a photo" kiosk setting: what the service sends, and
// the settings page (toggle, count, featured warnings). The filtering itself
// is done by the database functions (validated separately in PGlite).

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

import { KioskService, kioskHasImage, type KioskAdminProfile } from '../utils/kioskService';
import KioskAdminPage from '../pages/kiosk/KioskAdminPage';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const TOKEN = '00000000-0000-4000-8000-000000000000';

beforeEach(() => { state.invoke.mockReset(); showToast.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); });

const bodyOf = (call: number) => state.invoke.mock.calls[call][1].body as Record<string, unknown>;

describe('has an image', () => {
  it('treats empty and blank image names as no photo, on the tablet too', () => {
    expect(kioskHasImage('a.jpg')).toBe(true);
    expect(kioskHasImage('folder/a.png')).toBe(true);
    for (const blank of [null, undefined, '', '  ', '\t\n']) expect(kioskHasImage(blank)).toBe(false);
    // The tablet shows its placeholder instead of a broken picture.
    expect(KioskService.imageUrl('   ')).toBeNull();
    expect(KioskService.imageUrl('')).toBeNull();
    expect(KioskService.imageUrl('folder/a.png')).toBe('https://cdn.test/folder/a.png');
  });
});

describe('KioskService and the photo setting', () => {
  it('never sends the setting with catalogue calls: the server reads it from the kiosk', async () => {
    state.invoke.mockResolvedValue({ data: { products: [], total: 0, page: 0, page_size: 30, brands: [], brand_series: {} }, error: null });
    await KioskService.listPublicProducts(TOKEN, { search: 'four', featuredOnly: true });
    await KioskService.listPublicBrands(TOKEN, { search: 'four' });
    for (const call of [0, 1]) expect(Object.keys(bodyOf(call)).some(key => /image|photo/.test(key))).toBe(false);
  });

  it('saves the setting with the profile and says when the server could not keep it', async () => {
    const profile = { id: 'p1', company_id: COMPANY, only_with_images: true, showcase_enabled: false } as KioskAdminProfile;
    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1', only_with_images: true } }, error: null });
    await expect(KioskService.saveProfile(profile)).resolves.toMatchObject({ only_with_images: true });
    expect(bodyOf(0)).toMatchObject({ action: 'admin_save_profile', profile: { only_with_images: true } });

    // Older kiosk function: the column exists but the value was ignored.
    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1', only_with_images: false } }, error: null });
    await expect(KioskService.saveProfile(profile)).rejects.toThrow(/ancienne version/);
    // Database without the migration: no such column at all.
    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1' } }, error: null });
    await expect(KioskService.saveProfile(profile)).rejects.toThrow(/migration 20261130120000/);
    // Turning it off never complains, whatever the server.
    await expect(KioskService.saveProfile({ ...profile, only_with_images: false })).resolves.toMatchObject({ id: 'p1' });
  });

  it('counts products without a photo for the brands and stock rule being edited', async () => {
    state.invoke.mockResolvedValue({ data: { missing: 42 }, error: null });
    await expect(KioskService.missingImageCount(COMPANY, ['Alpha'], false, false)).resolves.toBe(42);
    expect(bodyOf(0)).toEqual({
      action: 'admin_missing_images', company_id: COMPANY, visible_brands: ['Alpha'], show_out_of_stock: false, only_with_sectors: false, session_token: 'tok',
    });
    // Database not migrated yet.
    state.invoke.mockResolvedValue({ data: { missing: null }, error: null });
    await expect(KioskService.missingImageCount(COMPANY, [], true, false)).resolves.toBeNull();
    // Older kiosk function: unknown action.
    state.invoke.mockResolvedValue({ data: { error: 'Invalid action' }, error: null });
    await expect(KioskService.missingImageCount(COMPANY, [], true, false)).resolves.toBeNull();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.invoke.mockResolvedValue({ data: null, error: new Error('Edge Function returned a non-2xx status code') });
    await expect(KioskService.missingImageCount(COMPANY, [], true, false)).resolves.toBeNull();
  });
});

describe('kiosk settings page', () => {
  const PROFILE = {
    id: 'p1', company_id: COMPANY, name: 'Accueil', public_token: TOKEN, enabled: true,
    greeting_title: 'Bienvenue', greeting_message: 'Bonjour', logo_url: null, accent_color: '#2563eb',
    language: 'fr', customer_languages: ['fr'], allow_deferred_contact: true, success_screen_seconds: 20, grid_columns: 0,
    show_prices: true, price_mode: 'retail', require_email: false, show_out_of_stock: true, show_availability: false,
    inactivity_timeout_seconds: 180, default_assignee_id: null, visible_family_ids: [], visible_brands: [],
    featured_barcodes: ['F1', 'F2'], showcase_enabled: false, showcase_idle_seconds: 45, showcase_slide_seconds: 8,
    showcase_builtin: true, showcase_slides: [], google_review_url: null,
  };

  function mockServer({ profile, missing }: { profile: Record<string, unknown>; missing: number | null }) {
    const saved: Array<Record<string, unknown>> = [];
    let current = profile;
    state.invoke.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      switch (body.action) {
        case 'admin_bootstrap':
          return { data: { profiles: [current], companies: [{ id: COMPANY, name: 'Cuisimat' }], users: [], permissions: { can_manage_profiles: true, can_assign_requests: true, is_superadmin: false } }, error: null };
        case 'admin_list_requests': return { data: { requests: [], total: 0, page: 0, page_size: 50 }, error: null };
        case 'admin_company_options': return { data: { brands: ['Alpha', 'Beta'] }, error: null };
        case 'admin_featured_products':
          return { data: { products: [{ barcode: 'F1', name: 'Four photo', brand: 'Alpha', image: 'f1.jpg' }, { barcode: 'F2', name: 'Batteur sans photo', brand: 'Alpha', image: '  ' }] }, error: null };
        case 'admin_missing_images':
          return missing === null ? { data: { error: 'Invalid action' }, error: null } : { data: { missing, args: body }, error: null };
        case 'admin_save_profile': {
          const input = body.profile as Record<string, unknown>;
          saved.push(input);
          current = { ...current, ...input };
          return { data: { profile: current }, error: null };
        }
        default: return { data: { error: `unexpected ${String(body.action)}` }, error: null };
      }
    });
    return saved;
  }

  async function openSettings() {
    render(<MemoryRouter><KioskAdminPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Liens & réglages/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Régler/ }));
    return screen.findByRole('checkbox', { name: /N’afficher que les produits avec photo/ });
  }

  it('shows the count, saves the toggle and shows it again when reopened', async () => {
    const saved = mockServer({ profile: PROFILE, missing: 42 });
    const toggle = await openSettings();
    expect(toggle).not.toBeChecked();
    expect(screen.getByText('Les produits sans photo sont masqués du kiosque jusqu’à ce qu’ils en aient une.')).toBeInTheDocument();
    // Off: the count is information only, with the image finder one click away.
    expect(await screen.findByText('42 produits n’ont pas de photo')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ajouter des photos/ })).toHaveAttribute('href', '/photos/finder');
    // Featured products are only flagged while the setting is on.
    expect(await screen.findByText('Batteur sans photo')).toBeInTheDocument();
    expect(screen.queryByText('Sans photo : masqué sur le kiosque')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.getByText('42 produits sans photo sont masqués')).toBeInTheDocument();
    const hidden = screen.getByText('Sans photo : masqué sur le kiosque');
    expect(within(hidden.closest('li') as HTMLElement).getByText('Batteur sans photo')).toBeInTheDocument();
    expect(screen.getByText('1 produit mis en avant n’a pas de photo : il n’apparaît pas sur le kiosque.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer$/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ id: 'p1', only_with_images: true });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: /N’afficher que les produits avec photo/ })).not.toBeInTheDocument());

    // Reopened from the saved profile: still on.
    fireEvent.click(screen.getByRole('button', { name: /Régler/ }));
    expect(await screen.findByRole('checkbox', { name: /N’afficher que les produits avec photo/ })).toBeChecked();
    expect(await screen.findByText('42 produits sans photo sont masqués')).toBeInTheDocument();
  });

  it('recounts for the brands chosen in the form', async () => {
    mockServer({ profile: PROFILE, missing: 7 });
    await openSettings();
    expect(await screen.findByText('7 produits n’ont pas de photo')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Beta' }));
    await waitFor(() => expect(state.invoke.mock.calls.some(([, { body }]) => body.action === 'admin_missing_images'
      && JSON.stringify(body.visible_brands) === '["Beta"]')).toBe(true));
  });

  it('works with an older kiosk function: setting off, no count, other settings still saved', async () => {
    const legacy: Record<string, unknown> = { ...PROFILE };
    delete legacy.only_with_images;
    const saved = mockServer({ profile: legacy, missing: null });
    const toggle = await openSettings();
    expect(toggle).not.toBeChecked();
    await waitFor(() => expect(state.invoke.mock.calls.some(([, { body }]) => body.action === 'admin_missing_images')).toBe(true));
    expect(screen.queryByTestId('kiosk-missing-photos')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer$/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ only_with_images: false });
  });
});
