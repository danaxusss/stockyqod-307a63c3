import type { Product } from '../types';
import type { KioskCategory, KioskPublicProfile, KioskSector } from './kioskService';
import { isInstalledApp, isKioskDevice, kioskAppWindowToken } from './kioskApp';
import { buildShowcase, showcaseAsset, slideMedia } from './kioskShowcase';
import { offlineStore } from './offlineStore';
import type { PhotoSource } from './offlinePhotos';

/**
 * What a client kiosk keeps on its tablet to work without internet: its
 * settings and exactly the products it may show (the server applies the
 * kiosk's rules and never sends stock levels, hidden prices or suppliers).
 */

/** One product, as the kiosk function's public_snapshot sends it. */
export interface KioskSnapshotProduct {
  barcode: string;
  name: string;
  brand: string;
  image: string | null;
  kiosk_category: KioskCategory | null;
  price: number | null;
  available: boolean;
  sector_ids: string[];
  series: string | null;
  subcategory: string | null;
  created_at: string | null;
}

export interface KioskSnapshotPage {
  /** Nothing changed since the version sent with the request. */
  unchanged?: boolean;
  version?: string;
  products?: KioskSnapshotProduct[];
  /** Gallery photos by product. */
  photos?: Record<string, string[]>;
  featured?: string[];
  /** Where the next page starts; null after the last one. */
  next?: string | null;
}

export interface KioskDeviceCopy {
  at: number;
  version: string;
  profile: KioskPublicProfile;
  sectors: KioskSector[];
  featured: string[];
  products: KioskSnapshotProduct[];
  photos: Record<string, string[]>;
}

const REFRESH_AFTER_MS = 12 * 60 * 60 * 1000;
const copyKey = (token: string) => `kiosk-copy:${token}`;

/** A tablet used as a kiosk, not a visitor's own browser. */
export const keepsKiosk = () => isInstalledApp() || isKioskDevice() || kioskAppWindowToken() !== null;

export const kioskDeviceCopy = (token: string) => offlineStore.getList<KioskDeviceCopy>(copyKey(token));

type FetchPage = (token: string, options: { version?: string; after?: string }) => Promise<KioskSnapshotPage>;

/** Bring the tablet's copy up to date: at most every 12 h, and only when something changed. */
export async function refreshKioskCopy(token: string, profile: KioskPublicProfile, sectors: KioskSector[], fetchPage: FetchPage): Promise<void> {
  const kept = await kioskDeviceCopy(token);
  if (kept && Date.now() - kept.at < REFRESH_AFTER_MS) {
    // Settings come with every start of the kiosk: keep the latest.
    if (JSON.stringify([kept.profile, kept.sectors]) !== JSON.stringify([profile, sectors])) await offlineStore.putList(copyKey(token), { ...kept, profile, sectors });
    return;
  }
  const first = await fetchPage(token, { version: kept?.version });
  if (kept && first.unchanged) {
    await offlineStore.putList(copyKey(token), { ...kept, at: Date.now(), profile, sectors });
    return;
  }
  // A kiosk function without this action must not leave an empty kiosk.
  if (!first.version || !Array.isArray(first.products)) return;
  const products = [...first.products];
  const photos = { ...first.photos };
  for (let next = first.next; next;) {
    const page = await fetchPage(token, { after: next });
    products.push(...(page.products || []));
    Object.assign(photos, page.photos);
    if (page.next === next) break;
    next = page.next;
  }
  await offlineStore.putList(copyKey(token), {
    at: Date.now(), version: first.version, profile, sectors, featured: first.featured || [], products, photos,
  } satisfies KioskDeviceCopy);
}

/** The products in the shape the offline search works on. */
export function productsOfCopy(copy: KioskDeviceCopy): Product[] {
  return copy.products.map(product => ({
    ...product, image: product.image ?? undefined, price: product.price ?? 0, reseller_price: product.price ?? 0,
    stock_levels: product.available ? { kiosk: 1 } : {},
  }) as unknown as Product);
}

/** Every file the kiosk shows: product photos, logo and showcase. */
export function kioskPhotoSource(copy: KioskDeviceCopy): PhotoSource {
  const slides = copy.profile.showcase_enabled ? buildShowcase(copy.profile, 'fr').map(slideMedia) : [];
  const ours = (url: string) => {
    const { origin, pathname } = new URL(url, window.location.origin);
    return origin === window.location.origin || pathname.startsWith('/storage/v1/object/public/product-photos/');
  };
  return {
    images: [...copy.products.map(product => product.image), ...Object.values(copy.photos).flat()],
    files: [copy.profile.logo_url, ...(slides.length ? [showcaseAsset('cuisimat-groupe-logo-light.png')] : []), ...slides.flatMap(slide => [...slide.images, ...slide.videos])]
      .filter((url): url is string => !!url && ours(url)),
  };
}
