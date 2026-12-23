import { supabase } from '@/integrations/supabase/client';
import type { Product } from '../types';
import { offlineStore } from './offlineStore';
import {
  isSupportedProductImage,
  PRODUCT_IMAGE_MAX_BYTES,
  storageSafeCode,
} from './productImageBatch';
import { THUMB_JPEG_QUALITY, THUMB_MAX_SIDE, thumbPathFor, wantsThumb } from '../../supabase/functions/_shared/productThumbs';

export {
  analyzeProductImageFiles,
  productBarcodeFromFilename,
  PRODUCT_IMAGE_BATCH_LIMIT,
  PRODUCT_IMAGE_MAX_BYTES,
  type ProductImageBatchAnalysis,
  type ProductImageCandidate,
  type ProductImageIssue,
} from './productImageBatch';

export const PRODUCT_IMAGE_MAX_DIMENSION = 1200;

const JPEG_QUALITY = 0.86;

// Our uploads get a new name every time (code, date, random part) and are
// never rewritten in place: browsers may keep them for a month instead of
// Supabase's default hour, after which every card asked for its photo again.
export const PRODUCT_IMAGE_CACHE_SECONDS = '2592000';

/**
 * 'thumb': the small copy for cards, lists and quote lines (see
 * supabase/functions/_shared/productThumbs.ts); 'full': the photo itself,
 * for zoom and detail views.
 */
export type ProductImageSize = 'thumb' | 'full';

function storageImageUrl(path: string): string {
  return supabase.storage.from('product-photos').getPublicUrl(path).data.publicUrl;
}

/**
 * Address of a product image (`products.image`: a bundled catalogue file
 * name, or a storage path when it contains "/"). With size 'thumb', the
 * thumbnail stored next to a storage photo; bundled files are small already
 * and have none.
 */
export function resolveProductImageUrl(image?: string | null, options: { size?: ProductImageSize } = {}): string | null {
  if (!image || !image.trim()) return null;
  if (!image.includes('/')) return `${import.meta.env.BASE_URL || '/'}catalogue-images/${image}`;
  return storageImageUrl(options.size === 'thumb' && wantsThumb(image) ? thumbPathFor(image) : image);
}

/**
 * Addresses to try, in order, to show `image` at `size`: the thumbnail, then
 * the photo it was made from (a photo the backfill has not reached yet has
 * no thumbnail). Empty when there is no image.
 */
export function productImageSources(image: string | null | undefined, size: ProductImageSize = 'thumb'): string[] {
  const full = resolveProductImageUrl(image);
  if (!full) return [];
  const thumb = size === 'thumb' ? resolveProductImageUrl(image, { size: 'thumb' }) : null;
  return thumb && thumb !== full ? [thumb, full] : [full];
}

/**
 * The same address with a query that makes the browser (and the CDN) fetch
 * it again instead of reusing a failed answer. Storage and the site ignore
 * the parameter.
 */
export function retryImageUrl(url: string, attempt = 1): string {
  return `${url}${url.includes('?') ? '&' : '?'}retry=${attempt}`;
}

// Thumbnails found missing during this visit (photos the backfill has not
// reached yet): the next card showing the same photo asks for it directly.
export const missingThumbnails = new Set<string>();

export type ImageAttempt = { url: string; delayMs: number };

/** How long to wait before asking again for an image that failed to load. */
export const IMAGE_RETRY_DELAY_MS = 1500;

/**
 * Every load to try, in order, for the given sources: each source once,
 * straight away (a missing thumbnail falls back to the photo at once), then
 * the last source once more after a short wait with a cache-busting address,
 * so one dropped or timed-out request (a kiosk on busy shop Wi-Fi) does not
 * leave a broken picture until the page is reloaded.
 */
export function imageLoadPlan(sources: string[]): ImageAttempt[] {
  if (!sources.length) return [];
  const last = sources[sources.length - 1];
  return [...sources.map(url => ({ url, delayMs: 0 })), { url: retryImageUrl(last), delayMs: IMAGE_RETRY_DELAY_MS }];
}

/**
 * Redraw an image file as a JPEG no larger than `maxDimension` on its longest
 * side. JPEG has no transparency; a white background avoids black areas on
 * PNG files.
 */
function resizeToJpeg(file: Blob, maxDimension: number, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let width = image.naturalWidth || image.width;
      let height = image.naturalHeight || image.height;
      if (!width || !height) {
        reject(new Error('Image illisible'));
        return;
      }

      const scale = Math.min(1, maxDimension / Math.max(width, height));
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) {
        reject(new Error('Compression indisponible'));
        return;
      }

      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, width, height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
      canvas.toBlob(blob => {
        if (!blob) {
          reject(new Error('Compression impossible'));
          return;
        }
        resolve(blob);
      }, 'image/jpeg', quality);
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Image illisible'));
    };
    image.src = objectUrl;
  });
}

/** Every photo the app stores: JPEG, at most 1200 px, quality 0.86. */
export async function compressProductImage(file: File): Promise<File> {
  const blob = await resizeToJpeg(file, PRODUCT_IMAGE_MAX_DIMENSION, JPEG_QUALITY);
  return new File([blob], file.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' });
}

/** The thumbnail of a photo (see productThumbs.ts): JPEG, at most 480 px, quality 0.75. */
export function makeProductThumbnail(file: Blob): Promise<Blob> {
  return resizeToJpeg(file, THUMB_MAX_SIDE, THUMB_JPEG_QUALITY / 100);
}

/**
 * Store the thumbnail next to a photo just uploaded. Best effort: cards fall
 * back to the photo itself when it is missing, and the image-automation
 * backfill ("thumbnails") makes it later.
 */
async function uploadThumbnail(storagePath: string, photo: Blob) {
  try {
    const thumbnail = await makeProductThumbnail(photo);
    const { error } = await supabase.storage
      .from('product-photos')
      .upload(thumbPathFor(storagePath), thumbnail, { upsert: true, contentType: 'image/jpeg', cacheControl: PRODUCT_IMAGE_CACHE_SECONDS });
    if (error) throw error;
  } catch (error) {
    console.warn(`Thumbnail not stored for ${storagePath}:`, error);
  }
}

/** Remove photos and their thumbnails from storage. */
export async function removeStoredProductImages(paths: string[]) {
  const all = paths.flatMap(path => (wantsThumb(path) ? [path, thumbPathFor(path)] : [path]));
  if (!all.length) return;
  const { error } = await supabase.storage.from('product-photos').remove(all);
  if (error) throw error;
}

async function removeUploadedImage(photoId: string, storagePath: string) {
  await supabase.from('product_photo_products').delete().eq('photo_id', photoId);
  await supabase.from('product_photos').delete().eq('id', photoId);
  await removeStoredProductImages([storagePath]);
}

async function cleanPreviousPrimaryImage(storagePath: string, barcode: string) {
  if (!storagePath.includes('/')) return;

  const { data: photos } = await supabase
    .from('product_photos')
    .select('id')
    .eq('storage_path', storagePath)
    .limit(1);
  const photoId = photos?.[0]?.id as string | undefined;
  if (!photoId) return;

  const { data: links } = await supabase
    .from('product_photo_products')
    .select('barcode')
    .eq('photo_id', photoId);
  const linkedBarcodes = (links || []).map((link: { barcode: string }) => link.barcode);
  if (linkedBarcodes.some(linkedBarcode => linkedBarcode !== barcode)) return;

  await removeUploadedImage(photoId, storagePath);
}

export async function uploadPrimaryProductImage(args: {
  product: Pick<Product, 'barcode' | 'name' | 'image'>;
  file: File;
  companyId: string;
  createdBy?: string | null;
  replaceExisting?: boolean;
}): Promise<string> {
  const { product, file, companyId, createdBy, replaceExisting = false } = args;
  if (!companyId) throw new Error('Aucune société associée');
  if (!isSupportedProductImage(file.name)) throw new Error('Format d\'image non reconnu (JPG, PNG, WEBP, GIF, BMP, SVG, AVIF… acceptés)');
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) throw new Error('Image trop volumineuse (maximum 10 Mo)');
  if (product.image && !replaceExisting) throw new Error('Une image existe déjà pour ce produit');

  const compressed = await compressProductImage(file);
  const photoId = crypto.randomUUID();
  const storagePath = `${companyId}/primary/${storageSafeCode(product.barcode)}-${Date.now()}-${photoId.slice(0, 8)}.jpg`;
  const previousImage = product.image || null;

  const { error: uploadError } = await supabase.storage
    .from('product-photos')
    .upload(storagePath, compressed, { upsert: false, contentType: 'image/jpeg', cacheControl: PRODUCT_IMAGE_CACHE_SECONDS });
  if (uploadError) throw uploadError;
  await uploadThumbnail(storagePath, compressed);

  try {
    const { error: photoError } = await supabase.from('product_photos').insert({
      id: photoId,
      company_id: companyId,
      title: product.name || product.barcode,
      storage_path: storagePath,
      file_name: compressed.name,
      file_size: compressed.size,
      created_by: createdBy || null,
    });
    if (photoError) throw photoError;

    const { error: linkError } = await supabase.from('product_photo_products').insert({
      photo_id: photoId,
      barcode: product.barcode,
      product_name: product.name || product.barcode,
    });
    if (linkError) throw linkError;

    const { data: updatedProduct, error: updateError } = await supabase
      .from('products')
      .update({ image: storagePath })
      .eq('barcode', product.barcode)
      .select('barcode')
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updatedProduct) throw new Error(`Produit ${product.barcode} introuvable dans Stocky`);
  } catch (error) {
    await removeUploadedImage(photoId, storagePath).catch(() => undefined);
    throw error;
  }

  if (previousImage && previousImage !== storagePath) {
    await cleanPreviousPrimaryImage(previousImage, product.barcode).catch(() => undefined);
  }
  return storagePath;
}

export async function loadCurrentProductImages(barcodes: string[]): Promise<Map<string, string | null>> {
  const images = new Map<string, string | null>();
  const uniqueBarcodes = Array.from(new Set(barcodes.filter(Boolean)));
  for (let index = 0; index < uniqueBarcodes.length; index += 200) {
    const { data, error } = await supabase
      .from('products')
      .select('barcode, image')
      .in('barcode', uniqueBarcodes.slice(index, index + 200));
    if (error) throw error;
    for (const row of data || []) images.set(row.barcode, row.image || null);
  }
  return images;
}

// ── Product galleries ────────────────────────────────────────────────────────
// A product can have several images: every photo linked to it in
// product_photo_products, plus products.image. products.image is the MAIN
// image, the one shown everywhere a single picture is shown (lists, catalogue,
// quotes, both kiosks). The others are extra views.

export type ProductGalleryPhoto = {
  id: string;
  storage_path: string;
  title?: string | null;
  file_name?: string | null;
  created_at?: string | null;
};

export type ProductGalleryImage = {
  /** products.image value: storage path, or bundled catalogue file name. */
  image: string;
  /** product_photos row, when there is one (bundled files have none). */
  photoId: string | null;
  isMain: boolean;
  title: string;
};

/** The main image first, then the other photos, oldest first, without duplicates. */
export function buildProductGallery(main: string | null | undefined, photos: ProductGalleryPhoto[]): ProductGalleryImage[] {
  const mainImage = main && main.trim() ? main.trim() : null;
  const sorted = [...photos].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
  const gallery: ProductGalleryImage[] = [];
  const seen = new Set<string>();
  if (mainImage) {
    const photo = sorted.find(p => p.storage_path === mainImage);
    gallery.push({ image: mainImage, photoId: photo?.id || null, isMain: true, title: photo?.title || photo?.file_name || '' });
    seen.add(mainImage);
  }
  for (const photo of sorted) {
    if (!photo.storage_path || seen.has(photo.storage_path)) continue;
    seen.add(photo.storage_path);
    gallery.push({ image: photo.storage_path, photoId: photo.id, isMain: false, title: photo.title || photo.file_name || '' });
  }
  return gallery;
}

async function linkedPhotos(barcode: string): Promise<ProductGalleryPhoto[]> {
  const { data: links, error: linkError } = await supabase
    .from('product_photo_products')
    .select('photo_id')
    .eq('barcode', barcode);
  if (linkError) throw linkError;
  const ids = (links || []).map((link: { photo_id: string }) => link.photo_id);
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('product_photos')
    .select('id, storage_path, title, file_name, created_at')
    .in('id', ids);
  if (error) throw error;
  return (data || []) as ProductGalleryPhoto[];
}

/** Name of the galleries list kept by the offline photos download. */
export const OFFLINE_GALLERIES = 'galleries';

export async function loadProductGallery(barcode: string, main: string | null | undefined): Promise<ProductGalleryImage[]> {
  if (!navigator.onLine) {
    const kept = await offlineStore.getList<Record<string, ProductGalleryPhoto[]>>(OFFLINE_GALLERIES).catch(() => undefined);
    return buildProductGallery(main, kept?.[barcode] || []);
  }
  return buildProductGallery(main, await linkedPhotos(barcode));
}

/** Make `image` the product's main image (it must already be in its gallery). */
export async function setMainProductImage(barcode: string, image: string | null) {
  const { data, error } = await supabase
    .from('products')
    .update({ image })
    .eq('barcode', barcode)
    .select('barcode')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`Produit ${barcode} introuvable dans Stocky`);
}

/**
 * Add an image to a product's gallery. It becomes the main image when asked,
 * or when the product has none yet. Returns the storage path.
 */
export async function addProductImage(args: {
  product: Pick<Product, 'barcode' | 'name' | 'image'>;
  file: File;
  companyId: string;
  createdBy?: string | null;
  makeMain?: boolean;
}): Promise<string> {
  const { product, file, companyId, createdBy, makeMain = false } = args;
  if (!companyId) throw new Error('Aucune société associée');
  if (!isSupportedProductImage(file.name)) throw new Error('Format d\'image non reconnu (JPG, PNG, WEBP, GIF, BMP, SVG, AVIF… acceptés)');
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) throw new Error('Image trop volumineuse (maximum 10 Mo)');

  const compressed = await compressProductImage(file);
  const photoId = crypto.randomUUID();
  const storagePath = `${companyId}/primary/${storageSafeCode(product.barcode)}-${Date.now()}-${photoId.slice(0, 8)}.jpg`;

  const { error: uploadError } = await supabase.storage
    .from('product-photos')
    .upload(storagePath, compressed, { upsert: false, contentType: 'image/jpeg', cacheControl: PRODUCT_IMAGE_CACHE_SECONDS });
  if (uploadError) throw uploadError;
  await uploadThumbnail(storagePath, compressed);

  try {
    const { error: photoError } = await supabase.from('product_photos').insert({
      id: photoId,
      company_id: companyId,
      title: product.name || product.barcode,
      storage_path: storagePath,
      file_name: compressed.name,
      file_size: compressed.size,
      created_by: createdBy || null,
    });
    if (photoError) throw photoError;
    const { error: linkError } = await supabase.from('product_photo_products').insert({
      photo_id: photoId,
      barcode: product.barcode,
      product_name: product.name || product.barcode,
    });
    if (linkError) throw linkError;
    if (makeMain || !product.image) await setMainProductImage(product.barcode, storagePath);
  } catch (error) {
    await removeUploadedImage(photoId, storagePath).catch(() => undefined);
    throw error;
  }
  return storagePath;
}

/**
 * The image that should replace `removed` as a product's main image: the
 * oldest other photo linked to it, or none.
 */
async function nextMainImage(barcode: string, removed: string): Promise<string | null> {
  const others = buildProductGallery(null, await linkedPhotos(barcode)).filter(entry => entry.image !== removed);
  return others[0]?.image || null;
}

/** Delete a photo's row and file when no product links to it or shows it any more. */
async function deletePhotoIfUnused(photoId: string | null, image: string) {
  if (photoId) {
    const { count, error } = await supabase
      .from('product_photo_products')
      .select('id', { count: 'exact', head: true })
      .eq('photo_id', photoId);
    if (error) throw error;
    if ((count || 0) > 0) return;
  }
  if (image.includes('/')) {
    const { count, error } = await supabase
      .from('products')
      .select('barcode', { count: 'exact', head: true })
      .eq('image', image);
    if (error) throw error;
    if ((count || 0) > 0) return;
  }
  if (photoId) {
    const { error } = await supabase.from('product_photos').delete().eq('id', photoId);
    if (error) throw error;
  }
  // Bundled catalogue files ship with the site: there is nothing to delete.
  if (image.includes('/')) await removeStoredProductImages([image]);
}

/**
 * Take an image out of a product's gallery. When it was the main image, the
 * next image of the gallery becomes the main one. The photo itself is deleted
 * only when no other product uses it. Returns the product's main image after.
 */
export async function removeProductImage(args: {
  barcode: string;
  image: string;
  photoId: string | null;
  currentMain: string | null | undefined;
  /** Keep the photo in the library even when nothing uses it any more. */
  keepPhoto?: boolean;
}): Promise<string | null> {
  const { barcode, image, photoId, keepPhoto = false } = args;
  const currentMain = args.currentMain && args.currentMain.trim() ? args.currentMain.trim() : null;
  let main = currentMain;

  if (photoId) {
    const { error } = await supabase.from('product_photo_products').delete().eq('photo_id', photoId).eq('barcode', barcode);
    if (error) throw error;
  }
  if (currentMain === image) {
    main = await nextMainImage(barcode, image);
    await setMainProductImage(barcode, main);
  }
  if (!keepPhoto) await deletePhotoIfUnused(photoId, image);
  return main;
}

/**
 * Delete a photo from the photo library: every product that showed it as its
 * main image falls back to its next image (or none), then the links, the row
 * and the file go.
 */
export async function deleteProductPhoto(photo: { id: string; storage_path: string }) {
  const { data: users, error: usersError } = await supabase
    .from('products')
    .select('barcode')
    .eq('image', photo.storage_path);
  if (usersError) throw usersError;

  const { error: linkError } = await supabase.from('product_photo_products').delete().eq('photo_id', photo.id);
  if (linkError) throw linkError;

  for (const { barcode } of (users || []) as { barcode: string }[]) {
    await setMainProductImage(barcode, await nextMainImage(barcode, photo.storage_path));
  }

  const { error } = await supabase.from('product_photos').delete().eq('id', photo.id);
  if (error) throw error;
  await removeStoredProductImages([photo.storage_path]);
}
