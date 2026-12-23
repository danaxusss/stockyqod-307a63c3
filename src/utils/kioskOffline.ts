import type { Product, Quote, QuoteItem } from '../types';
import { fold, copiedKiosk, copiedClients, keptProducts } from './accountCopy';
import { ExcelExportService } from './excelExport';
import type { KioskAdminProfile, KioskAgentProductInfo, KioskCategory, KioskProduct, KioskPublicProfile, KioskSector, KioskSubcategory } from './kioskService';
import type { KioskSort } from './kioskSort';
import { sortSeries } from './kioskSort';
import { kioskDeviceCopy, productsOfCopy } from './kioskDeviceCopy';
import { saveQuoteAnywhere } from './offlineQuotes';
import { offlineStore } from './offlineStore';
import { OFFLINE_GALLERIES } from './productImages';

/**
 * The kiosk without internet, in sales mode and on a client kiosk tablet: the
 * same answers as the kiosk function, from the products and kiosk settings
 * kept on this device. The rules follow kiosk_product_search,
 * kiosk_filter_brands and convert_kiosk_request in supabase/migrations.
 */

export interface CatalogFilters {
  search?: string;
  category?: KioskCategory | null;
  brand?: string | null;
  onlyAvailable?: boolean;
  featuredOnly?: boolean;
  sector?: string | null;
  series?: string | null;
  subcategory?: string | null;
}

export const stockOf = (product: Product) => Object.values(product.stock_levels || {}).reduce((sum, level) => sum + (Number(level) || 0), 0);

type Settings = Pick<KioskAdminProfile, 'visible_brands' | 'show_out_of_stock' | 'only_with_images' | 'only_with_sectors' | 'featured_barcodes' | 'price_mode' | 'show_prices'>;

export function eligibleProducts(products: Product[], kiosk: Settings, filters: CatalogFilters = {}): Product[] {
  const words = fold(filters.search).trim().split(/\s+/).filter(Boolean);
  const brands = new Set(kiosk.visible_brands || []);
  const featured = new Set(kiosk.featured_barcodes || []);
  return products.filter(p => {
    const stock = stockOf(p);
    if (brands.size && !brands.has(p.brand)) return false;
    if (filters.brand && p.brand !== filters.brand) return false;
    if (filters.category && p.kiosk_category !== filters.category) return false;
    if (filters.sector && !p.sector_ids?.includes(filters.sector)) return false;
    if (filters.series && p.series?.trim() !== filters.series) return false;
    if (filters.subcategory && p.subcategory !== filters.subcategory) return false;
    if ((!kiosk.show_out_of_stock || filters.onlyAvailable) && stock <= 0) return false;
    if (kiosk.only_with_images && !/\S/.test(p.image || '')) return false;
    if (kiosk.only_with_sectors && !p.sector_ids?.length) return false;
    if (filters.featuredOnly && !featured.has(p.barcode)) return false;
    if (!words.length) return true;
    const haystack = fold([p.barcode, p.name, p.brand, p.series, p.provider].filter(Boolean).join(' '));
    return words.every(word => haystack.includes(word));
  });
}

const priceIn = (kiosk: Settings, p: Product) => Number(kiosk.price_mode === 'reseller' ? p.reseller_price : p.price) || 0;

export function sortCatalog(products: Product[], kiosk: Settings, search = '', sort: KioskSort = 'relevance'): Product[] {
  const query = fold(search).trim();
  const order = new Map((kiosk.featured_barcodes || []).map((barcode, index) => [barcode, index]));
  const rank = (p: Product) => (!query || fold(p.barcode) === query ? 0 : fold(p.name).startsWith(query) ? 1 : 2);
  const text = (a?: string | null, b?: string | null) => (a || '\uffff').localeCompare(b || '\uffff', 'fr');
  const first = (a: Product, b: Product): number => {
    if (sort === 'price_asc' && kiosk.show_prices) return priceIn(kiosk, a) - priceIn(kiosk, b);
    if (sort === 'price_desc' && kiosk.show_prices) return priceIn(kiosk, b) - priceIn(kiosk, a);
    if (sort === 'name') return text(a.name, b.name);
    if (sort === 'available') return Number(stockOf(b) > 0) - Number(stockOf(a) > 0);
    if (sort === 'newest') return (b.created_at || '').localeCompare(a.created_at || '');
    return 0;
  };
  return [...products].sort((a, b) => first(a, b) || rank(a) - rank(b)
    || (order.get(a.barcode) ?? Infinity) - (order.get(b.barcode) ?? Infinity) || 0
    || text(a.kiosk_category, b.kiosk_category) || text(a.brand, b.brand) || text(a.name, b.name) || text(a.barcode, b.barcode));
}

/** The signed-in account's copy (sales mode), else the kiosk tablet's own. */
async function kioskOf(token: string) {
  const copy = await copiedKiosk();
  const settings = copy?.profiles.find(profile => profile.public_token === token);
  const kiosk = copy?.kiosks[token];
  if (settings && kiosk) return { settings: settings as Settings, companyId: settings.company_id, ...kiosk, products: await keptProducts() };
  const device = await kioskDeviceCopy(token);
  if (!device) return undefined;
  // The server already left out what this kiosk does not show.
  const own: Settings = {
    visible_brands: [], show_out_of_stock: true, only_with_images: false, only_with_sectors: false,
    featured_barcodes: device.featured, price_mode: device.profile.price_mode, show_prices: device.profile.show_prices,
  };
  return { settings: own, companyId: null, profile: device.profile, sectors: device.sectors, products: productsOfCopy(device) };
}

/** Photos of a product: from the kiosk's copy, or the galleries kept with the photos. */
export async function offlineProductImages(token: string, barcode: string, main: string | null): Promise<string[]> {
  const galleries = await offlineStore.getList<Record<string, Array<{ storage_path: string }>>>(OFFLINE_GALLERIES);
  const photos = galleries?.[barcode]?.map(photo => photo.storage_path) ?? (await kioskDeviceCopy(token))?.photos[barcode] ?? [];
  return [...new Set([...(main ? [main] : []), ...photos])];
}

function brandsAndSeries(products: Product[]) {
  const series: Record<string, string[]> = {};
  for (const p of products) if (p.brand && p.series?.trim()) (series[p.brand] ??= []).push(p.series.trim());
  for (const brand of Object.keys(series)) series[brand] = sortSeries(series[brand]);
  const brands = [...new Set(products.map(p => p.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  return { brands, brand_series: series };
}

export async function offlineKioskProfiles(): Promise<KioskAdminProfile[] | undefined> {
  return (await copiedKiosk())?.profiles;
}

export async function offlineKiosk(token: string): Promise<{ profile: KioskPublicProfile; brands: string[]; sectors: KioskSector[]; brand_series: Record<string, string[]> } | undefined> {
  const kiosk = await kioskOf(token);
  if (!kiosk) return undefined;
  return { profile: kiosk.profile, sectors: kiosk.sectors, ...brandsAndSeries(eligibleProducts(kiosk.products, kiosk.settings)) };
}

export async function offlineCatalog(token: string, options: CatalogFilters & { sort?: KioskSort; page?: number; pageSize?: number }): Promise<{ products: KioskProduct[]; total: number; page: number; page_size: number } | undefined> {
  const kiosk = await kioskOf(token);
  if (!kiosk) return undefined;
  const { settings } = kiosk;
  const found = sortCatalog(eligibleProducts(kiosk.products, settings, options), settings, options.search, options.sort);
  const page = options.page || 0;
  const size = options.pageSize || 30;
  const featured = new Set(settings.featured_barcodes || []);
  return {
    products: found.slice(page * size, (page + 1) * size).map(p => ({
      barcode: p.barcode, name: p.name, brand: p.brand, image: p.image ?? null, kiosk_category: p.kiosk_category ?? null,
      price: settings.show_prices ? priceIn(settings, p) : null, available: stockOf(p) > 0, featured: featured.has(p.barcode),
    })),
    total: found.length, page, page_size: size,
  };
}

export async function offlineBrands(token: string, filters: CatalogFilters): Promise<{ brands: string[]; brand_series: Record<string, string[]>; subcategories: KioskSubcategory[] } | undefined> {
  const kiosk = await kioskOf(token);
  if (!kiosk) return undefined;
  const products = eligibleProducts(kiosk.products, kiosk.settings, filters);
  const groups = new Map<string, KioskSubcategory>();
  for (const p of products) {
    if (!p.subcategory) continue;
    const key = `${p.kiosk_category}|${p.subcategory}`;
    const group = groups.get(key) ?? { kiosk_category: p.kiosk_category ?? null, name: p.subcategory, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  return { ...brandsAndSeries(products), subcategories: [...groups.values()] };
}

export async function offlineProductInfo(barcodes: string[]): Promise<KioskAgentProductInfo[] | undefined> {
  const products = await keptProducts();
  if (!products.length) return undefined;
  const wanted = new Set(barcodes);
  return products.filter(p => wanted.has(p.barcode)).map(p => ({
    barcode: p.barcode, retail_price: Number(p.price) || 0, reseller_price: Number(p.reseller_price) || 0, stock: stockOf(p),
  }));
}

/**
 * The quote the kiosk function would have made from this selection, saved
 * on the device and sent when the connection returns.
 */
export async function createQuoteOffline(token: string, sellerName: string,
  customer: { name: string; phone: string; note?: string },
  lines: Array<{ barcode: string; quantity: number }>, clientId?: string | null): Promise<string> {
  const kiosk = await kioskOf(token);
  if (!kiosk?.companyId) throw new Error('Ce kiosque n’est pas encore enregistré sur cet appareil. Ouvrez Stocky une fois avec internet.');
  const products = new Map(kiosk.products.map(product => [product.barcode, product]));
  const now = new Date();
  const items = lines.map(({ barcode, quantity }, index): QuoteItem => {
    const product = products.get(barcode);
    if (!product) throw new Error(`Produit ${barcode} introuvable sur cet appareil.`);
    const price = priceIn(kiosk.settings, product);
    return {
      id: `${barcode}-${now.getTime()}-${index}`, product, priceType: kiosk.settings.price_mode === 'reseller' ? 'reseller' : 'normal',
      marginPercentage: 0, finalPrice: price, unitPrice: price, quantity, subtotal: Math.round(price * quantity * 100) / 100, addedAt: now,
    };
  });
  const client = clientId ? (await copiedClients())?.find(row => row.id === clientId) : undefined;
  const quote: Quote = {
    id: crypto.randomUUID(),
    company_id: kiosk.companyId,
    quoteNumber: ExcelExportService.generateQuoteNumber(),
    createdAt: now, updatedAt: now, status: 'draft',
    customer: {
      fullName: customer.name.trim(), phoneNumber: customer.phone.trim(), salesPerson: sellerName,
      address: client?.address || '', city: client?.city || '', ice: client?.ice || '',
      clientCode: client?.client_code || undefined, isIndividual: client?.is_individual === true,
    },
    items,
    totalAmount: items.reduce((sum, item) => sum + item.subtotal, 0),
    notes: customer.note?.trim() || undefined,
  };
  await saveQuoteAnywhere(quote, null);
  return quote.id;
}
