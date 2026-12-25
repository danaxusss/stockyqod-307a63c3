import { searchProductsLocally } from '../hooks/useSearchState';
import type { Product } from '../types';

const STOP_WORDS = new Set(['de', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'et', 'a', 'au', 'aux', 'en', 'pour', 'avec', 'sans', 'sur', 'ref', 'reference',
  'professionnel', 'professionnelle', 'professionnels', 'professionnelles', 'pro']);

const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * The quote editor's own product search. A client's sentence ("Machine à café
 * espresso professionnelle à 2 groupes") rarely matches a catalogue name word
 * for word: when nothing does, the closest products come first and `close` is true.
 */
export function searchCatalogue(products: Product[], query: string, overrides: Parameters<typeof searchProductsLocally>[2], limit = 20): { products: Product[]; close: boolean } {
  const code = query.trim().toLowerCase();
  const found = searchProductsLocally(products, { query }, overrides);
  if (found.length) {
    return { products: [...found.filter(p => String(p.barcode).toLowerCase() === code), ...found.filter(p => String(p.barcode).toLowerCase() !== code)].slice(0, limit), close: false };
  }
  const words = [...new Set(fold(query).split(/[^\p{L}\p{N}.-]+/u).filter(w => w && !STOP_WORDS.has(w)).map(w => (w.length > 4 ? w.replace(/[sx]$/, '') : w)))];
  if (!words.length) return { products: [], close: false };
  // The first word says what the product is; a lone digit says very little.
  const weights = words.map((word, i) => (word.length < 3 ? 0.5 : i === 0 ? 2 : 1));
  const scored = products.map(product => {
    const text = fold(`${product.name} ${product.brand || ''} ${product.provider || ''} ${product.barcode || ''}`);
    return { product, score: words.reduce((sum, word, i) => sum + (text.includes(word) ? weights[i] : 0), 0) };
  }).filter(s => s.score >= 1).sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name));
  return { products: scored.slice(0, limit).map(s => s.product), close: scored.length > 0 };
}
