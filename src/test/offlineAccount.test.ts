import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product, Quote } from '../types';

const h = vi.hoisted(() => ({
  lists: new Map<string, unknown>(), rows: { clients: new Map<string, never>(), copies: new Map<string, never>() } as Record<string, Map<string, unknown>>,
  requests: new Map<string, { id: string }>(),
  products: [] as unknown[], saved: [] as unknown[],
  changedClients: vi.fn(), clientIds: vi.fn(), changedQuotes: vi.fn(), quoteIds: vi.fn(),
}));

vi.mock('../utils/offlineStore', () => ({
  PHOTO_CACHE: 'x',
  offlineStore: {
    getList: async (name: string) => h.lists.get(name),
    putList: async (name: string, value: unknown) => { h.lists.set(name, value); },
    copies: async (store: string, user: string) => [...h.rows[store]].filter(([key]) => key.startsWith(`${user}:`)).map(([, row]) => row),
    copy: async (store: string, user: string, id: string) => h.rows[store].get(`${user}:${id}`),
    saveCopies: async (store: string, user: string, rows: Array<{ id: string }>, ids: string[]) => {
      rows.forEach(row => h.rows[store].set(`${user}:${row.id}`, row));
      const keep = new Set([...ids, ...rows.map(r => r.id)]);
      for (const key of [...h.rows[store].keys()]) if (!keep.has(key.split(':')[1])) h.rows[store].delete(key);
    },
    forgetCopies: async () => { h.rows.clients.clear(); h.rows.copies.clear(); },
    forgetOthers: async () => undefined,
    allRequests: async () => [...h.requests.values()],
    putRequest: async (entry: { id: string }) => { h.requests.set(entry.id, entry); },
    deleteRequest: async (id: string) => { h.requests.delete(id); },
  },
}));
vi.mock('../utils/session', () => ({ readSession: () => ({ user: { id: 'u1', username: 'ali' } }), getToken: () => 'tok' }));
vi.mock('../utils/database', () => ({ getProducts: async () => h.products }));
vi.mock('../utils/supabaseClients', () => ({ SupabaseClientsService: { changedClients: h.changedClients, clientIds: h.clientIds } }));
vi.mock('../utils/supabaseQuotes', () => ({ SupabaseQuotesService: { changedQuotes: h.changedQuotes, quoteIds: h.quoteIds } }));
vi.mock('../utils/companySettings', () => ({ keepLetterhead: async () => undefined }));
vi.mock('../utils/offlineQuotes', () => ({ saveQuoteAnywhere: async (quote: unknown) => { h.saved.push(quote); return { where: 'device', base: null }; } }));
vi.mock('../utils/supabaseClient', () => ({ supabase: { functions: { invoke: vi.fn(async () => { throw new Error('no network'); }) } } }));

import { syncAccount } from '../utils/accountSync';
import { copiedClients, copiedQuotes, kioskKey } from '../utils/accountCopy';
import { createQuoteOffline, eligibleProducts, sortCatalog } from '../utils/kioskOffline';
import { KioskRequestError, KioskService } from '../utils/kioskService';
import { kioskPhotoSource, refreshKioskCopy, type KioskDeviceCopy } from '../utils/kioskDeviceCopy';
import { keepRequest, pendingRequests, sendPendingRequests } from '../utils/offlineRequests';

const online = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
const client = (id: string, updated: string) => ({ id, full_name: `Client ${id}`, phone_number: id, created_at: updated, updated_at: updated });
const quote = (id: string, day: string) => ({ id, createdAt: new Date(day), updatedAt: new Date(day) }) as Quote;
const product = (over: Partial<Product>): Product => ({ barcode: 'A', name: 'Four électrique', brand: 'Unox', price: 100, reseller_price: 80, buyprice: 50, provider: 'P', stock_levels: { D: 2 }, image: 'a.jpg', kiosk_category: 'equipment', sector_ids: ['s1'], ...over } as Product);

beforeEach(() => {
  h.lists.clear(); h.requests.clear(); h.rows.clients.clear(); h.rows.copies.clear(); h.saved.length = 0;
  for (const mock of [h.changedClients, h.clientIds, h.changedQuotes, h.quoteIds]) mock.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('copy of the account', () => {
  const options = { user: { id: 'u1', company_id: 'c1' }, quotes: 'all' as const, scope: 's', kiosk: false };

  it('takes everything first, then only changes, and drops what was deleted', async () => {
    online(true);
    h.changedClients.mockResolvedValueOnce([client('1', '2026-12-01T10:00:00Z'), client('2', '2026-12-02T10:00:00Z')]);
    h.clientIds.mockResolvedValueOnce(['1', '2']);
    h.changedQuotes.mockResolvedValueOnce([quote('q1', '2026-12-03T10:00:00Z')]);
    h.quoteIds.mockResolvedValueOnce(['q1']);
    await syncAccount(options);
    expect(h.changedClients).toHaveBeenLastCalledWith(null);
    expect((await copiedClients())?.map(c => c.id)).toEqual(['2', '1']);

    h.changedClients.mockResolvedValueOnce([]);
    h.clientIds.mockResolvedValueOnce(['2']);
    h.changedQuotes.mockResolvedValueOnce([quote('q2', '2026-12-04T10:00:00Z')]);
    h.quoteIds.mockResolvedValueOnce(['q1', 'q2']);
    await syncAccount(options);
    expect(h.changedClients).toHaveBeenLastCalledWith('2026-12-02T09:58:00.000Z');
    expect((await copiedClients())?.map(c => c.id)).toEqual(['2']);
    expect((await copiedQuotes())?.map(q => q.id)).toEqual(['q2', 'q1']);
  });

  it('starts over when the rights change, and leaves the quotes out without access', async () => {
    online(true);
    h.changedClients.mockResolvedValue([]); h.clientIds.mockResolvedValue([]);
    h.changedQuotes.mockResolvedValue([quote('q1', '2026-12-03T10:00:00Z')]); h.quoteIds.mockResolvedValue(['q1']);
    await syncAccount(options);
    await syncAccount({ ...options, scope: 'other', quotes: 'none' });
    expect(h.changedQuotes).toHaveBeenCalledTimes(1);
    expect(await copiedQuotes()).toEqual([]);
  });
});

describe('sales kiosk without internet', () => {
  const settings = { visible_brands: [], show_out_of_stock: true, only_with_images: false, only_with_sectors: false, featured_barcodes: ['C'], price_mode: 'reseller' as const, show_prices: true };
  const list = [product({}), product({ barcode: 'B', name: 'Four gaz', brand: 'Rational', stock_levels: {}, image: ' ', sector_ids: [] }), product({ barcode: 'C', name: 'Table', kiosk_category: 'furniture', reseller_price: 20 })];
  const codes = (products: Product[]) => products.map(p => p.barcode);

  it('follows the kiosk settings and filters', () => {
    expect(codes(eligibleProducts(list, settings, { search: 'UNOX electrique' }))).toEqual(['A']);
    expect(codes(eligibleProducts(list, { ...settings, show_out_of_stock: false }))).toEqual(['A', 'C']);
    expect(codes(eligibleProducts(list, { ...settings, only_with_images: true }))).toEqual(['A', 'C']);
    expect(codes(eligibleProducts(list, { ...settings, visible_brands: ['Rational'] }))).toEqual(['B']);
    expect(codes(eligibleProducts(list, settings, { featuredOnly: true }))).toEqual(['C']);
    expect(codes(sortCatalog(list, settings))[0]).toBe('C');
    expect(codes(sortCatalog(list, settings, '', 'price_desc'))[2]).toBe('C');
  });

  it('answers from the device for staff, and makes the quote with the kiosk price', async () => {
    online(false);
    h.products = list;
    await expect(KioskService.listPublicProducts('t1', {})).rejects.toThrow();
    h.lists.set(kioskKey('u1'), { profiles: [{ ...settings, public_token: 't1', company_id: 'c9' }], kiosks: { t1: { profile: { id: 'p' }, sectors: [] } } });
    expect(await KioskService.listPublicProducts('t1', { search: 'four' })).toMatchObject({ total: 2 });
    expect((await KioskService.loadPublic('t1')).brands).toEqual(['Rational', 'Unox']);

    const id = await createQuoteOffline('t1', 'Sara', { name: 'Hotel', phone: '0600' }, [{ barcode: 'A', quantity: 3 }]);
    expect(h.saved[0]).toMatchObject({ id, company_id: 'c9', totalAmount: 240, status: 'draft', customer: { fullName: 'Hotel', salesPerson: 'Sara' }, items: [{ quantity: 3, unitPrice: 80, priceType: 'reseller' }] });
  });
});

describe('client kiosk tablet without internet', () => {
  const profile = { name: 'K', price_mode: 'retail', show_prices: true, logo_url: '/logo.png', showcase_enabled: true, showcase_builtin: true, showcase_slides: [] } as never;
  const row = (barcode: string, over = {}) => ({ barcode, name: `Four ${barcode}`, brand: 'Unox', image: `c/${barcode}.jpg`, kiosk_category: 'equipment' as const, price: 10, available: true, sector_ids: ['s1'], series: null, subcategory: null, created_at: null, ...over });

  it('keeps every page of the catalogue, then only asks again when something changed', async () => {
    const page = vi.fn()
      .mockResolvedValueOnce({ version: 'v1', featured: ['B'], products: [row('A')], photos: { A: ['c/A2.jpg'] }, next: 'A' })
      .mockResolvedValueOnce({ products: [row('B', { available: false })], photos: {}, next: null });
    await refreshKioskCopy('t9', profile, [], page);
    await refreshKioskCopy('t9', profile, [], page);
    expect(page.mock.calls).toEqual([['t9', { version: undefined }], ['t9', { after: 'A' }]]);

    online(false);
    expect((await KioskService.listPublicProducts('t9', {})).products).toMatchObject([{ barcode: 'B', price: 10, available: false, featured: true }, { barcode: 'A', available: true }]);
    expect(await KioskService.listPublicProducts('t9', { onlyAvailable: true })).toMatchObject({ total: 1 });
    expect(await KioskService.productImages('t9', 'A', 'c/A.jpg')).toEqual(['c/A.jpg', 'c/A2.jpg']);
    const copy = h.lists.get('kiosk-copy:t9') as KioskDeviceCopy;
    expect(kioskPhotoSource(copy).files).toEqual(expect.arrayContaining(['/logo.png', '/kiosk-showcase/intro.mp4']));

    h.lists.set('kiosk-copy:t9', { ...copy, at: 0 });
    page.mockResolvedValueOnce({ unchanged: true, version: 'v1' });
    await refreshKioskCopy('t9', profile, [], page);
    expect(page).toHaveBeenLastCalledWith('t9', { version: 'v1' });
    expect((h.lists.get('kiosk-copy:t9') as KioskDeviceCopy).products).toHaveLength(2);
  });

  it('keeps nothing from a kiosk function without the snapshot', async () => {
    await refreshKioskCopy('t8', profile, [], async () => ({}));
    expect(h.lists.has('kiosk-copy:t8')).toBe(false);
  });

  it('sends waiting requests once each, and keeps those it could not send', async () => {
    const entry = (id: string) => ({ id, token: 't9', customer: { name: 'Sara', phone: '0600000000' }, items: [{ barcode: 'A', quantity: 1 }], deferContact: false });
    await keepRequest(entry('r1'), false);
    await keepRequest(entry('r2'), true);
    h.requests.set('r3', { ...entry('r3'), userId: 'someone else', savedAt: 'x' } as never);
    expect((await pendingRequests()).map(r => r.id)).toEqual(['r1', 'r2']);

    online(true);
    const submit = vi.spyOn(KioskService, 'submit').mockRejectedValueOnce(new KioskRequestError('down', null, null));
    const agent = vi.spyOn(KioskService, 'agentSubmit').mockRejectedValueOnce(new KioskRequestError('no', 400, 'no'));
    await sendPendingRequests();
    expect(agent).not.toHaveBeenCalled();
    expect(await pendingRequests()).toHaveLength(2);

    submit.mockResolvedValueOnce({ request_id: 'x', request_number: 'KSK-1' });
    await sendPendingRequests();
    expect(submit.mock.lastCall?.[4]).toMatchObject({ ref: 'r1' });
    expect(await pendingRequests()).toMatchObject([{ id: 'r2', error: 'no' }]);

    agent.mockResolvedValueOnce({ request_id: 'y', request_number: 'KSK-2', quote: null });
    await sendPendingRequests();
    expect([...h.requests.keys()]).toEqual(['r3']);
  });
});
