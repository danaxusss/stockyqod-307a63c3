import { supabase } from '../integrations/supabase/client';
import type { Product } from '../types';
import { isMissingSubcategoryColumn } from './productCosts';

export type ClassificationChange = Partial<Pick<Product, 'kiosk_category' | 'sector_ids' | 'series' | 'subcategory'>>;

export type ClassificationSaveResult = {
  saved: Record<string, ClassificationChange>;
  failed: Array<{ barcode: string; message: string }>;
};

const PARALLEL_UPDATES = 6;
const SAVED_COLUMNS = 'barcode, kiosk_category, sector_ids, series, subcategory';

/**
 * Save kiosk type / sector changes for many products. Each product is its
 * own update (values differ per product); a failure on one does not stop
 * the others, and an update that matched no row counts as a failure.
 */
export async function saveProductClassifications(changes: Record<string, ClassificationChange>): Promise<ClassificationSaveResult> {
  const entries = Object.entries(changes).filter(([, change]) => Object.keys(change).length > 0);
  const result: ClassificationSaveResult = { saved: {}, failed: [] };
  for (let index = 0; index < entries.length; index += PARALLEL_UPDATES) {
    await Promise.all(entries.slice(index, index + PARALLEL_UPDATES).map(async ([barcode, change]) => {
      const values = {
        ...('kiosk_category' in change ? { kiosk_category: change.kiosk_category ?? null } : {}),
        ...('sector_ids' in change ? { sector_ids: change.sector_ids ?? [] } : {}),
        ...('series' in change ? { series: change.series ?? null } : {}),
        ...('subcategory' in change ? { subcategory: change.subcategory ?? null } : {}),
      };
      // The database may add to the change (a new kiosk type brings its
      // sector and a subcategory): read the saved values back.
      let { data, error } = await supabase.from('products').update(values).eq('barcode', barcode).select(SAVED_COLUMNS);
      if (error && isMissingSubcategoryColumn(error) && !('subcategory' in values)) {
        ({ data, error } = await supabase.from('products').update(values).eq('barcode', barcode).select('barcode, kiosk_category, sector_ids, series'));
      }
      if (error) result.failed.push({ barcode, message: error.message });
      else if (!data?.length) result.failed.push({ barcode, message: 'Produit introuvable' });
      else {
        const { barcode: _saved, ...row } = data[0] as unknown as Record<string, unknown>;
        result.saved[barcode] = { ...values, ...row } as ClassificationChange;
      }
    }));
  }
  return result;
}

const sameSectors = (a: string[] = [], b: string[] = []) => a.length === b.length && a.every(id => b.includes(id));

/** Drop fields equal to the product's saved values, so only real edits are kept. */
export function effectiveChange(product: Pick<Product, 'kiosk_category' | 'sector_ids' | 'series' | 'subcategory'>, change: ClassificationChange): ClassificationChange {
  const next: ClassificationChange = {};
  if ('kiosk_category' in change && (change.kiosk_category ?? null) !== (product.kiosk_category ?? null)) next.kiosk_category = change.kiosk_category ?? null;
  if ('sector_ids' in change && !sameSectors(change.sector_ids, product.sector_ids)) next.sector_ids = change.sector_ids ?? [];
  if ('series' in change && (change.series ?? null) !== (product.series ?? null)) next.series = change.series ?? null;
  if ('subcategory' in change && (change.subcategory ?? null) !== (product.subcategory ?? null)) next.subcategory = change.subcategory ?? null;
  return next;
}
