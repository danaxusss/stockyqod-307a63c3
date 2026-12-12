import { afterEach, describe, expect, it, vi } from 'vitest';

// Product galleries: several images per product, products.image is the main one.

type Call = { table: string; op: string; filters: Array<[string, unknown]>; payload?: unknown };
const db = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; filters: Array<[string, unknown]>; payload?: unknown }>,
  links: [] as Array<{ photo_id: string; barcode: string }>,
  photos: [] as Array<{ id: string; storage_path: string; created_at: string }>,
  products: [] as Array<{ barcode: string; image: string | null }>,
  removed: [] as string[][],
}));

vi.mock('@/integrations/supabase/client', () => {
  const query = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    const q: Record<string, unknown> = {};
    let head = false;
    q.select = (_cols?: string, opts?: { head?: boolean }) => { if (call.op === 'select') head = !!opts?.head; return q; };
    q.update = (payload: unknown) => { call.op = 'update'; call.payload = payload; return q; };
    q.delete = () => { call.op = 'delete'; return q; };
    q.insert = async (payload: unknown) => { db.calls.push({ table, op: 'insert', filters: [], payload }); return { error: null }; };
    q.eq = (column: string, value: unknown) => { call.filters.push([column, value]); return q; };
    q.in = (column: string, value: unknown) => { call.filters.push([column, value]); return q; };
    const match = (row: Record<string, unknown>) => call.filters.every(([c, v]) => Array.isArray(v) ? v.includes(row[c]) : row[c] === v);
    const run = () => {
      db.calls.push(call);
      const rows = (table === 'product_photo_products' ? db.links : table === 'product_photos' ? db.photos : db.products) as Array<Record<string, unknown>>;
      if (call.op === 'delete') {
        const keep = rows.filter(row => !match(row));
        rows.splice(0, rows.length, ...keep);
        return { data: null, error: null };
      }
      if (call.op === 'update') {
        rows.filter(match).forEach(row => Object.assign(row, call.payload));
        return { data: rows.find(match) || null, error: null };
      }
      const found = rows.filter(match);
      return head ? { count: found.length, error: null } : { data: found, error: null };
    };
    q.maybeSingle = async () => run();
    q.then = (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve);
    return q;
  };
  return {
    supabase: {
      from: query,
      storage: { from: () => ({ remove: async (paths: string[]) => { db.removed.push(paths); return { error: null }; }, getPublicUrl: (p: string) => ({ data: { publicUrl: p } }) }) },
    },
  };
});

import { buildProductGallery, deleteProductPhoto, removeProductImage } from '../utils/productImages';

const A = 'c1/primary/A-1.jpg';
const B = 'c1/primary/A-2.jpg';
const C = 'c1/primary/A-3.jpg';

function seed() {
  db.photos.splice(0, db.photos.length,
    { id: 'pa', storage_path: A, created_at: '2026-01-01' },
    { id: 'pb', storage_path: B, created_at: '2026-01-02' },
    { id: 'pc', storage_path: C, created_at: '2026-01-03' });
  db.links.splice(0, db.links.length,
    { photo_id: 'pa', barcode: 'P1' }, { photo_id: 'pb', barcode: 'P1' }, { photo_id: 'pc', barcode: 'P1' }, { photo_id: 'pc', barcode: 'P2' });
  db.products.splice(0, db.products.length, { barcode: 'P1', image: B }, { barcode: 'P2', image: C });
}

afterEach(() => { db.calls.length = 0; db.removed.length = 0; });

describe('buildProductGallery', () => {
  it('puts the main image first, then the others oldest first, once each', () => {
    const gallery = buildProductGallery(B, [
      { id: 'pc', storage_path: C, created_at: '2026-01-03' },
      { id: 'pa', storage_path: A, created_at: '2026-01-01' },
      { id: 'pb', storage_path: B, created_at: '2026-01-02' },
    ]);
    expect(gallery.map(entry => [entry.image, entry.photoId, entry.isMain])).toEqual([[B, 'pb', true], [A, 'pa', false], [C, 'pc', false]]);
  });

  it('keeps a bundled main image that has no photo row', () => {
    const gallery = buildProductGallery('old.jpg', [{ id: 'pa', storage_path: A }]);
    expect(gallery[0]).toMatchObject({ image: 'old.jpg', photoId: null, isMain: true });
    expect(gallery).toHaveLength(2);
  });
});

describe('removeProductImage', () => {
  it('deletes a non-main image and its file when nothing else uses it', async () => {
    seed();
    const main = await removeProductImage({ barcode: 'P1', image: A, photoId: 'pa', currentMain: B });
    expect(main).toBe(B);
    expect(db.photos.map(p => p.id)).toEqual(['pb', 'pc']);
    expect(db.removed).toEqual([[A, 'c1/primary/A-1.thumb.jpg']]);
  });

  it('promotes the next image when the main one is removed', async () => {
    seed();
    const main = await removeProductImage({ barcode: 'P1', image: B, photoId: 'pb', currentMain: B });
    expect(main).toBe(A);
    expect(db.products.find(p => p.barcode === 'P1')?.image).toBe(A);
    expect(db.photos.some(p => p.id === 'pb')).toBe(false);
  });

  it('only unlinks a photo another product still uses', async () => {
    seed();
    await removeProductImage({ barcode: 'P1', image: C, photoId: 'pc', currentMain: B });
    expect(db.links.filter(l => l.photo_id === 'pc').map(l => l.barcode)).toEqual(['P2']);
    expect(db.photos.some(p => p.id === 'pc')).toBe(true);
    expect(db.removed).toEqual([]);
  });

  it('clears a bundled main image without touching storage', async () => {
    seed();
    db.products[0].image = 'bundled.jpg';
    db.links.splice(0, db.links.length);
    const main = await removeProductImage({ barcode: 'P1', image: 'bundled.jpg', photoId: null, currentMain: 'bundled.jpg' });
    expect(main).toBeNull();
    expect(db.products[0].image).toBeNull();
    expect(db.removed).toEqual([]);
  });
});

describe('deleteProductPhoto', () => {
  it('gives products that showed it their next image', async () => {
    seed();
    await deleteProductPhoto({ id: 'pc', storage_path: C });
    expect(db.products.find(p => p.barcode === 'P2')?.image).toBeNull();
    expect(db.products.find(p => p.barcode === 'P1')?.image).toBe(B);
    expect(db.links.some(l => l.photo_id === 'pc')).toBe(false);
    expect(db.removed).toEqual([[C, 'c1/primary/A-3.thumb.jpg']]);
  });
});
