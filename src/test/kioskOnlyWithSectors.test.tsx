import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// "Only products with a sector" kiosk setting: what the service sends, the
// settings page (default on, toggle, featured warnings) and the migration.
// The filtering itself is done by the database functions.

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

import { KioskService, type KioskAdminProfile } from '../utils/kioskService';
import KioskAdminPage from '../pages/kiosk/KioskAdminPage';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const TOKEN = '00000000-0000-4000-8000-000000000000';
const LABEL = /Seulement les produits avec un secteur/;

beforeEach(() => { state.invoke.mockReset(); showToast.mockReset(); });
afterEach(() => { vi.restoreAllMocks(); });

const bodyOf = (call: number) => state.invoke.mock.calls[call][1].body as Record<string, unknown>;

describe('KioskService and the sector setting', () => {
  it('saves the setting with the profile and says when the server could not keep it', async () => {
    const profile = { id: 'p1', company_id: COMPANY, only_with_sectors: true, showcase_enabled: false } as KioskAdminProfile;
    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1', only_with_sectors: true } }, error: null });
    await expect(KioskService.saveProfile(profile)).resolves.toMatchObject({ only_with_sectors: true });
    expect(bodyOf(0)).toMatchObject({ action: 'admin_save_profile', profile: { only_with_sectors: true } });

    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1', only_with_sectors: false } }, error: null });
    await expect(KioskService.saveProfile(profile)).rejects.toThrow(/ancienne version/);
    state.invoke.mockResolvedValue({ data: { profile: { id: 'p1' } }, error: null });
    await expect(KioskService.saveProfile(profile)).rejects.toThrow(/migration 20261212120000_kiosk_only_with_sectors/);
    await expect(KioskService.saveProfile({ ...profile, only_with_sectors: false })).resolves.toMatchObject({ id: 'p1' });
  });

  it('sends the sector rule with the missing-photo count', async () => {
    state.invoke.mockResolvedValue({ data: { missing: 5 }, error: null });
    await expect(KioskService.missingImageCount(COMPANY, ['Alpha'], false, true)).resolves.toBe(5);
    expect(bodyOf(0)).toEqual({
      action: 'admin_missing_images', company_id: COMPANY, visible_brands: ['Alpha'], show_out_of_stock: false, only_with_sectors: true, session_token: 'tok',
    });
  });
});

describe('kiosk settings page and the sector setting', () => {
  const PROFILE = {
    id: 'p1', company_id: COMPANY, name: 'Accueil', public_token: TOKEN, enabled: true,
    greeting_title: 'Bienvenue', greeting_message: 'Bonjour', logo_url: null, accent_color: '#2563eb',
    language: 'fr', customer_languages: ['fr'], allow_deferred_contact: true, success_screen_seconds: 20, grid_columns: 0,
    show_prices: true, price_mode: 'retail', require_email: false, show_out_of_stock: true, show_availability: false,
    inactivity_timeout_seconds: 180, default_assignee_id: null, visible_family_ids: [], visible_brands: [],
    featured_barcodes: ['F1', 'F2', 'F3'], only_with_images: false, showcase_enabled: false, showcase_idle_seconds: 45,
    showcase_slide_seconds: 8, showcase_builtin: true, showcase_slides: [], google_review_url: null,
  };

  function mockServer(profiles: Array<Record<string, unknown>>) {
    const saved: Array<Record<string, unknown>> = [];
    state.invoke.mockImplementation(async (_fn: string, { body }: { body: Record<string, unknown> }) => {
      switch (body.action) {
        case 'admin_bootstrap':
          return { data: { profiles, companies: [{ id: COMPANY, name: 'Cuisimat' }], users: [], permissions: { can_manage_profiles: true, can_assign_requests: true, is_superadmin: false } }, error: null };
        case 'admin_list_requests': return { data: { requests: [], total: 0, page: 0, page_size: 50 }, error: null };
        case 'admin_company_options': return { data: { brands: ['Alpha'] }, error: null };
        case 'admin_featured_products':
          return { data: { products: [
            { barcode: 'F1', name: 'Four classé', brand: 'Alpha', image: 'f1.jpg', sector_ids: ['s1'] },
            { barcode: 'F2', name: 'Batteur sans secteur', brand: 'Alpha', image: 'f2.jpg', sector_ids: [] },
            { barcode: 'F3', name: 'Mixeur secteur nul', brand: 'Alpha', image: 'f3.jpg', sector_ids: null },
          ] }, error: null };
        case 'admin_missing_images': return { data: { missing: 3 }, error: null };
        case 'admin_save_profile': saved.push(body.profile as Record<string, unknown>); return { data: { profile: { ...PROFILE, ...(body.profile as object) } }, error: null };
        default: return { data: { error: `unexpected ${String(body.action)}` }, error: null };
      }
    });
    return saved;
  }

  async function openSettings() {
    render(<MemoryRouter><KioskAdminPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Liens & réglages/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Régler/ }));
    return screen.findByRole('checkbox', { name: LABEL });
  }

  it('is on by default for a new kiosk', async () => {
    mockServer([]);
    render(<MemoryRouter><KioskAdminPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Liens & réglages/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Nouveau/ }));
    expect(await screen.findByRole('checkbox', { name: LABEL })).toBeChecked();
    expect(screen.getByText('Masque les produits sans secteur d’activité (liste, recherche, sélection, marques).')).toBeInTheDocument();
  });

  it('shows a saved setting, warns about featured products without sector, saves and recounts', async () => {
    const saved = mockServer([{ ...PROFILE, only_with_sectors: false }]);
    const toggle = await openSettings();
    expect(toggle).not.toBeChecked();
    expect(await screen.findByText('Batteur sans secteur')).toBeInTheDocument();
    expect(screen.queryByText('Sans secteur : masqué sur le kiosque')).not.toBeInTheDocument();

    fireEvent.click(toggle);
    // Empty and null sector lists are both flagged; the classified product is not.
    expect(screen.getAllByText('Sans secteur : masqué sur le kiosque')).toHaveLength(2);
    const row = screen.getByText('Batteur sans secteur').closest('li') as HTMLElement;
    expect(within(row).getByText('Sans secteur : masqué sur le kiosque')).toBeInTheDocument();
    expect(within(screen.getByText('Four classé').closest('li') as HTMLElement).queryByText(/Sans secteur/)).not.toBeInTheDocument();
    expect(screen.getByText('2 produits mis en avant n’ont pas de secteur : ils n’apparaissent pas sur le kiosque.')).toBeInTheDocument();
    await waitFor(() => expect(state.invoke.mock.calls.some(([, { body }]) => body.action === 'admin_missing_images' && body.only_with_sectors === true)).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer$/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ id: 'p1', only_with_sectors: true });
  });

  it('treats a profile from a database without the migration as off, and saves it as off', async () => {
    const saved = mockServer([PROFILE]); // no only_with_sectors field
    const toggle = await openSettings();
    expect(toggle).not.toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer$/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ only_with_sectors: false });
  });
});

describe('migration 20261212120000_kiosk_only_with_sectors.sql', () => {
  const sql = readFileSync(join(__dirname, '../../supabase/migrations/20261212120000_kiosk_only_with_sectors.sql'), 'utf8');
  const bodyOfFunction = (name: string) => {
    const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    const end = sql.indexOf('\n$fn$;', start);
    return sql.slice(start, end);
  };

  it('adds the column on by default for existing kiosks and is re-runnable', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS only_with_sectors boolean NOT NULL DEFAULT true/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.kiosk_missing_image_count\(text\[\], boolean\);/);
    expect(sql).not.toMatch(/CREATE FUNCTION/);
  });

  it.each([
    'kiosk_product_search', 'kiosk_product_brand_series', 'kiosk_filter_brands', 'kiosk_product_brands', 'create_kiosk_request',
  ])('%s hides products without a sector', name => {
    const body = bodyOfFunction(name);
    expect(body).toContain('AND (NOT v_profile.only_with_sectors OR public.kiosk_has_sector(p.sector_ids))');
    expect(body).toContain('SECURITY DEFINER');
  });

  it('drops the two-argument photo count and creates the three-argument one with an off default', () => {
    expect(sql.indexOf('DROP FUNCTION IF EXISTS public.kiosk_missing_image_count')).toBeLessThan(sql.indexOf('CREATE OR REPLACE FUNCTION public.kiosk_missing_image_count('));
    const body = bodyOfFunction('kiosk_missing_image_count');
    expect(body).toContain('p_only_with_sectors boolean DEFAULT false');
    expect(body).toContain('NOT coalesce(p_only_with_sectors, false) OR public.kiosk_has_sector(p.sector_ids)');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.kiosk_missing_image_count(text[], boolean, boolean) TO service_role;');
  });

  it('defines the helper as empty-safe and private to the service role', () => {
    expect(sql).toContain('SELECT coalesce(cardinality(p_sector_ids), 0) > 0');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.kiosk_has_sector(uuid[]) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.kiosk_has_sector(uuid[]) TO service_role;');
  });
});
