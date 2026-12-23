import { supabase } from '@/integrations/supabase/client';
import type { Product } from '../types';
import { offlineStore, PHOTO_CACHE } from './offlineStore';
import { productImageSources, resolveProductImageUrl, OFFLINE_GALLERIES, type ProductGalleryPhoto } from './productImages';
import { readAll } from './readAll';

/**
 * Product photos kept on the device: small and large version of every main
 * photo and gallery photo. The service worker (public/sw.js) answers with
 * them, so pages need no change. A second run only fetches what is missing.
 */

const AT_ONCE = 6;
/** Files the server says do not exist (a photo without a small version). */
const ABSENT = 'absent-photos';
/** Products already announced on this device. */
const SEEN = 'seen-products';
/** Gallery photos added without a change of product are looked for this often. */
const GALLERIES_EVERY_MS = 6 * 60 * 60 * 1000;

export interface PhotoState {
  running: boolean;
  /** Files handled and to handle in this run. */
  done: number;
  total: number;
  /** Bytes received in this run. */
  bytes: number;
  failed: number;
  message: string | null;
  /** Photos not on this device yet; null until checked. */
  missing: number | null;
  /** Files on this device; null until checked. */
  stored: number | null;
}

let state: PhotoState = { running: false, done: 0, total: 0, bytes: 0, failed: 0, message: null, missing: null, stored: null };
const listeners = new Set<() => void>();
const update = (next: Partial<PhotoState>) => { state = { ...state, ...next }; listeners.forEach(listener => listener()); };
export const photoState = () => state;
export function onPhotoState(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const offlinePhotosSupported = () => typeof caches !== 'undefined' && 'serviceWorker' in navigator;

const absolute = (url: string) => new URL(url, window.location.origin).href;

/** Every file to keep, small versions first: they are what lists and quotes show. */
export function wantedPhotoUrls(images: Array<string | null | undefined>): string[] {
  const small = new Set<string>();
  const large = new Set<string>();
  for (const image of new Set(images)) {
    const full = resolveProductImageUrl(image);
    if (!full) continue;
    const [first] = productImageSources(image, 'thumb');
    if (first !== full) small.add(absolute(first));
    large.add(absolute(full));
  }
  return [...small, ...large];
}

type Galleries = Record<string, ProductGalleryPhoto[]>;

async function loadGalleries(): Promise<Galleries> {
  const [links, photos] = await Promise.all([
    readAll<{ photo_id: string; barcode: string }>(() => supabase.from('product_photo_products').select('photo_id, barcode').order('photo_id') as never, 'barcode'),
    readAll<ProductGalleryPhoto>(() => supabase.from('product_photos').select('id, storage_path, title, file_name, created_at') as never),
  ]);
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  const galleries: Galleries = {};
  for (const { photo_id, barcode } of links) {
    const photo = byId.get(photo_id);
    if (photo?.storage_path) (galleries[barcode] ??= []).push(photo);
  }
  return galleries;
}

const storedUrls = async () => new Set((await (await caches.open(PHOTO_CACHE)).keys()).map(request => request.url));

/** What to keep: the app's products (galleries are read from the server), or a kiosk's own list. */
export interface PhotoSource {
  /** Product and gallery photos, as stored in the database. */
  images: Array<string | null | undefined>;
  /** Other files, by address (logo, showcase). */
  files: string[];
}
type Wanted = Pick<Product, 'image'>[] | PhotoSource;

const isKiosk = (wanted: Wanted): wanted is PhotoSource => !Array.isArray(wanted);
const allUrls = (wanted: Wanted, galleries: Galleries) => (isKiosk(wanted)
  ? [...new Set([...wanted.files.map(absolute), ...wantedPhotoUrls(wanted.images)])]
  : wantedPhotoUrls([...wanted.map(product => product.image), ...Object.values(galleries).flat().map(photo => photo.storage_path)]));
/** A kiosk's own files (logo, showcase), which the Stocky app does not list. */
const kioskFile = (url: string) => /\/kiosk(-showcase)?\//.test(url);

/** Photos among these files: a small and a large version count once. */
const photosIn = (urls: string[]) => new Set(urls.map(url => url.replace(/(\.thumb)?\.[^./]+$/, ''))).size;

async function compare(wanted: string[]) {
  const have = await storedUrls();
  const absent = new Set(await offlineStore.getList<string[]>(ABSENT) ?? []);
  const missing = wanted.filter(url => !have.has(url) && !absent.has(url));
  return { have, absent, missing };
}

let checked = { images: '', at: 0 };
/** Count the photos this device lacks (state.missing). Cheap when nothing changed. */
export async function checkForPhotos(products: Wanted, force = false): Promise<void> {
  const list = isKiosk(products) ? [...products.files, ...products.images] : products.map(product => product.image);
  if (state.running || !list.length || !offlinePhotosSupported()) return;
  const images = list.map(image => image || '').sort().join('|');
  const due = Date.now() - checked.at > GALLERIES_EVERY_MS;
  if (!force && images === checked.images && !due) return;
  let galleries = await offlineStore.getList<Galleries>(OFFLINE_GALLERIES);
  if (!isKiosk(products) && navigator.onLine && (!galleries || due || images !== checked.images)) {
    galleries = await loadGalleries();
    await offlineStore.putList(OFFLINE_GALLERIES, galleries);
  }
  const { have, missing } = await compare(allUrls(products, galleries ?? {}));
  if (state.running) return;
  checked = { images, at: Date.now() };
  update({ missing: photosIn(missing), stored: have.size });
}

/** Products added since the person last updated this device. */
export async function newProductCount(products: Pick<Product, 'barcode'>[]): Promise<number> {
  const seen = await offlineStore.getList<string[]>(SEEN);
  if (!seen) { await acknowledgeProducts(products); return 0; }
  const known = new Set(seen);
  return products.filter(product => !known.has(product.barcode)).length;
}

export async function acknowledgeProducts(products: Pick<Product, 'barcode'>[]): Promise<void> {
  await offlineStore.putList(SEEN, products.map(product => product.barcode));
}

let stopped: AbortController | null = null;
export function stopPhotoDownload(): void { stopped?.abort(); }

const isFull = (error: unknown) => (error as { name?: string })?.name === 'QuotaExceededError';

/** Fetch the missing photos. Only ever started from the button. */
export async function downloadPhotos(products: Wanted): Promise<void> {
  if (state.running || !offlinePhotosSupported()) return;
  if (!isKiosk(products) && !products.length) { update({ message: 'La liste des produits n’est pas encore chargée.' }); return; }
  const controller = stopped = new AbortController();
  update({ running: true, done: 0, total: 0, bytes: 0, failed: 0, message: null });
  let awake: { release(): Promise<void> } | null = null;
  try {
    // Ask the system not to clear this app's storage on its own.
    await navigator.storage?.persist?.().catch(() => false);
    const galleries = isKiosk(products) ? {} : await loadGalleries();
    if (!isKiosk(products)) await offlineStore.putList(OFFLINE_GALLERIES, galleries);
    const wanted = allUrls(products, galleries);
    const { have, absent, missing } = await compare(wanted);
    update({ total: missing.length });
    // Keep the screen on: a sleeping tablet stops the download.
    awake = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;

    const cache = await caches.open(PHOTO_CACHE);
    const queue = [...missing];
    let offline = false;
    let full = false;
    const work = async () => {
      for (let url = queue.shift(); url && !controller.signal.aborted; url = queue.shift()) {
        let failed = 0;
        let bytes = 0;
        try {
          const response = await fetch(url, { signal: controller.signal, mode: 'cors', credentials: 'omit' });
          // A photo without a small version answers 400/404 and is shown from
          // the large one; the site answers a missing file with its own page.
          if (response.ok && /^(image|video)\//.test(response.headers.get('content-type') || '')) {
            const body = await response.blob();
            bytes = body.size;
            await cache.put(url, new Response(body, { headers: { 'Content-Type': response.headers.get('content-type')! } }));
          } else if (response.status >= 500 || response.status === 429) failed = 1;
          else absent.add(url);
        } catch (error) {
          if (isFull(error)) { full = true; controller.abort(); return; }
          if (controller.signal.aborted) return;
          if (!navigator.onLine) { offline = true; controller.abort(); return; }
          failed = 1;
        }
        update({ done: state.done + 1, bytes: state.bytes + bytes, failed: state.failed + failed });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    await offlineStore.putList(ABSENT, [...absent]);

    if (full) update({ message: 'Plus assez de place sur l’appareil. Les photos déjà téléchargées restent disponibles.' });
    else if (offline) update({ message: 'Connexion perdue. Relancez : le téléchargement reprendra où il s’est arrêté.' });
    else if (controller.signal.aborted) update({ message: 'Téléchargement arrêté. Il reprendra où il s’est arrêté.' });
    else {
      // Complete: photos no longer used by any product make room.
      // (A kiosk leaves them: the Stocky app on the same tablet may use them.)
      const keep = new Set(wanted);
      if (!isKiosk(products)) await Promise.all([...have].filter(url => !keep.has(url) && !kioskFile(url)).map(url => cache.delete(url)));
      update({ message: state.failed ? `${state.failed} fichier(s) non téléchargé(s). Relancez pour réessayer.` : null });
    }
  } catch (error) {
    console.warn('[offline] photos:', error);
    update({ message: 'Téléchargement impossible. Vérifiez la connexion puis réessayez.' });
  } finally {
    await awake?.release().catch(() => undefined);
    stopped = null;
    update({ running: false });
    await checkForPhotos(products, true).catch(() => undefined);
  }
}

export async function deleteOfflinePhotos(): Promise<void> {
  if (state.running) return;
  await caches.delete(PHOTO_CACHE);
  await offlineStore.putList(ABSENT, []);
  checked = { images: '', at: 0 };
  update({ done: 0, total: 0, bytes: 0, failed: 0, message: null, missing: null, stored: 0 });
}
