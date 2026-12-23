import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PendingQuote } from '../utils/offlineStore';
import type { Quote } from '../types';

const h = vi.hoisted(() => ({
  queue: new Map<string, PendingQuote>(),
  server: new Map<string, Record<string, unknown>>(),
  user: { id: 'u1', username: 'ali' } as { id: string; username: string } | null,
  saveQuote: vi.fn(), smartUpsert: vi.fn(), similar: vi.fn(), byPhone: vi.fn(),
}));

vi.mock('../utils/offlineStore', () => ({
  PHOTO_CACHE: 'stocky-photos-v1',
  offlineStore: {
    allQuotes: async () => [...h.queue.values()],
    getQuote: async (id: string) => h.queue.get(id),
    putQuote: async (entry: PendingQuote) => { h.queue.set(entry.id, entry); },
    deleteQuote: async (id: string) => { h.queue.delete(id); },
    settleQuote: async (read: PendingQuote, next: PendingQuote | null) => {
      if (h.queue.get(read.id)?.queuedAt !== read.queuedAt) return false;
      h.queue.delete(read.id);
      if (next) h.queue.set(next.id, next);
      return true;
    },
  },
}));
vi.mock('../utils/supabaseQuotes', () => ({
  SupabaseQuotesService: { saveQuote: h.saveQuote, getServerState: async (id: string) => h.server.get(id) ?? null },
}));
vi.mock('../utils/supabaseClients', () => ({
  SupabaseClientsService: { getClientByPhone: h.byPhone, findSimilarByName: h.similar, smartUpsertClient: h.smartUpsert },
}));
vi.mock('../utils/activityLogger', () => ({ ActivityLogger: { log: vi.fn(async () => undefined) } }));
vi.mock('../utils/session', () => ({ readSession: () => (h.user ? { user: h.user } : null) }));
vi.mock('../integrations/supabase/client', () => ({
  supabase: { storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: `https://sb.test/${path}` } }) }) } },
}));

import { pendingQuotes, saveQuoteAnywhere, sendPendingQuotes } from '../utils/offlineQuotes';
import { wantedPhotoUrls } from '../utils/offlinePhotos';
import { offlineFiles, withBuildFiles } from '../../offline-build';

const quote = (over: Partial<Quote> = {}): Quote => ({
  id: 'q1', quoteNumber: 'QT-1', status: 'draft', createdAt: new Date(), updatedAt: new Date(), totalAmount: 100,
  customer: { fullName: 'Hotel A', phoneNumber: '0600', address: '', city: '', salesPerson: 'ali' }, items: [], ...over,
} as Quote);
const online = (value: boolean) => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value);
const stamp = (day: number) => `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`;

beforeEach(() => {
  h.queue.clear(); h.server.clear(); h.user = { id: 'u1', username: 'ali' };
  for (const mock of [h.saveQuote, h.smartUpsert, h.similar, h.byPhone]) mock.mockReset();
  h.saveQuote.mockImplementation(async (q: Quote) => {
    h.server.set(q.id, { updated_at: stamp(20), status: q.status, customer_info: q.customer, items: q.items, total_amount: q.totalAmount, notes: q.notes ?? null });
  });
  h.similar.mockResolvedValue([]);
  h.byPhone.mockResolvedValue(null);
});
afterEach(() => vi.restoreAllMocks());

describe('quotes saved without internet', () => {
  it('stay on the device, then are sent once with their client', async () => {
    online(false);
    expect((await saveQuoteAnywhere(quote(), null)).where).toBe('device');
    expect(h.saveQuote).not.toHaveBeenCalled();
    expect(await pendingQuotes()).toHaveLength(1);

    online(true);
    const [first, second] = await Promise.all([sendPendingQuotes(), sendPendingQuotes()]);
    expect(first).toBe(second);
    expect(first).toEqual({ sent: 1, copies: [], failed: 0 });
    expect(h.saveQuote).toHaveBeenCalledTimes(1);
    expect(h.saveQuote.mock.calls[0][0]).toMatchObject({ id: 'q1', createdBy: 'ali' });
    expect(h.smartUpsert).toHaveBeenCalledTimes(1);
    expect(await pendingQuotes()).toHaveLength(0);
  });

  it('are kept when the request fails on the way, but a refusal by the server is shown', async () => {
    online(true);
    h.saveQuote.mockRejectedValueOnce(new Error('Failed to save quote: TypeError: Failed to fetch'));
    expect((await saveQuoteAnywhere(quote(), null)).where).toBe('device');
    h.saveQuote.mockRejectedValueOnce(new Error('Failed to save quote: row-level security'));
    await expect(saveQuoteAnywhere(quote({ id: 'q2' }), null)).rejects.toThrow('row-level security');
  });

  it('wait in the queue with the reason when the server refuses them', async () => {
    online(false);
    await saveQuoteAnywhere(quote(), null);
    online(true);
    h.saveQuote.mockRejectedValueOnce(new Error('duplicate quote number'));
    expect((await sendPendingQuotes()).failed).toBe(1);
    expect((await pendingQuotes())[0].error).toContain('duplicate');
    expect((await sendPendingQuotes()).sent).toBe(1);
  });

  it('are only sent by the person who saved them', async () => {
    online(false);
    await saveQuoteAnywhere(quote(), null);
    h.user = { id: 'u2', username: 'sara' };
    online(true);
    expect((await sendPendingQuotes()).sent).toBe(0);
    expect(h.queue.size).toBe(1);
  });

  it('replace the server copy when nobody changed it, else become a separate draft', async () => {
    h.server.set('q1', { updated_at: stamp(10), status: 'draft', customer_info: {}, items: [], total_amount: 50, notes: null });
    online(false);
    await saveQuoteAnywhere(quote(), stamp(10));
    online(true);
    expect(await sendPendingQuotes()).toEqual({ sent: 1, copies: [], failed: 0 });
    expect(h.saveQuote.mock.calls[0][0].id).toBe('q1');

    h.server.set('q1', { updated_at: stamp(22), status: 'final', customer_info: {}, items: [], total_amount: 70, notes: null });
    online(false);
    await saveQuoteAnywhere(quote({ totalAmount: 90 }), stamp(20));
    online(true);
    const report = await sendPendingQuotes();
    expect(report.sent).toBe(1);
    expect(report.copies[0]).toMatch(/^QT-1-HL/);
    expect(h.server.get('q1')).toMatchObject({ total_amount: 70, status: 'final' });
    expect(h.saveQuote.mock.calls[1][0]).toMatchObject({ status: 'draft', totalAmount: 90 });
    expect(h.queue.size).toBe(0);
  });

  it('are not sent twice when only the answer was lost', async () => {
    online(true);
    h.saveQuote.mockImplementationOnce(async (q: Quote) => {
      h.server.set(q.id, { updated_at: stamp(20), status: q.status, customer_info: q.customer, items: q.items, total_amount: q.totalAmount, notes: null });
      throw new TypeError('Load failed');
    });
    await saveQuoteAnywhere(quote(), null);
    expect((await sendPendingQuotes()).sent).toBe(1);
    expect(h.saveQuote).toHaveBeenCalledTimes(1);
  });
});

describe('files kept on the device', () => {
  it('lists small photos first, then the large ones, each once', () => {
    const origin = window.location.origin;
    expect(wantedPhotoUrls(['c1/a.jpg', 'c1/a.jpg', 'b.jpg', null, 'c1/z.webp'])).toEqual([
      'https://sb.test/c1/a.thumb.jpg', 'https://sb.test/c1/a.jpg', `${origin}/catalogue-images/b.jpg`, 'https://sb.test/c1/z.webp',
    ]);
  });

  it('writes the build files into the service worker, with a version that follows them', () => {
    const source = "const BUILD = { version: 'dev', files: [] };";
    const files = offlineFiles(['assets/b.js', 'assets/a.css', 'index.html', 'assets/logo.png']);
    expect(files).toEqual(['/assets/a.css', '/assets/b.js']);
    expect(withBuildFiles(source, files)).toContain(JSON.stringify(files));
    expect(withBuildFiles(source, files)).not.toBe(withBuildFiles(source, ['/assets/c.js']));
    expect(() => withBuildFiles('nothing', files)).toThrow();
  });
});
