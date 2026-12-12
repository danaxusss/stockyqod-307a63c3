import type { KioskCategory } from './kioskCategories';

// Subcategories inside a kiosk type. Same names as
// product_subcategory_rules() in 20261214120000_product_subcategories.sql:
// the database guesses them from product names, so change both together.
export const PRODUCT_SUBCATEGORIES: Partial<Record<KioskCategory, string[]>> = {
  utensils: [
    'Coutelerie', 'Couverts', 'Assiettes', 'Batterie de cuisine', 'Verrerie', 'Vaisselle de service',
    'Pâtisserie', 'Ustensiles de préparation', 'Stockage et bacs GN', 'Buffet et salle',
  ],
  furniture: ['Chaises', 'Fauteuils', 'Tabourets', 'Banquettes et salons', 'Dessus de table', 'Pieds de table', 'Tables'],
};

/** Subcategories offered for a kiosk type (empty when it has none). */
export const subcategoriesOf = (category?: string | null): string[] =>
  (category && PRODUCT_SUBCATEGORIES[category as KioskCategory]) || [];

/** Whether the subcategory belongs to that kiosk type. */
export const isSubcategoryOf = (category: string | null | undefined, subcategory: string | null | undefined): boolean =>
  !!subcategory && subcategoriesOf(category).includes(subcategory);

// Kiosk translations; the French name is shown when one is missing.
const TRANSLATIONS: Record<string, { en: string; ar: string }> = {
  Coutelerie: { en: 'Cutlery & knives', ar: 'سكاكين' },
  Couverts: { en: 'Flatware', ar: 'أدوات المائدة' },
  Assiettes: { en: 'Plates', ar: 'صحون' },
  'Batterie de cuisine': { en: 'Cookware', ar: 'أواني الطبخ' },
  Verrerie: { en: 'Glassware', ar: 'زجاجيات' },
  'Vaisselle de service': { en: 'Serveware', ar: 'أواني التقديم' },
  'Pâtisserie': { en: 'Pastry', ar: 'أدوات الحلويات' },
  'Ustensiles de préparation': { en: 'Prep tools', ar: 'أدوات التحضير' },
  'Stockage et bacs GN': { en: 'Storage & GN pans', ar: 'التخزين' },
  'Buffet et salle': { en: 'Buffet & dining room', ar: 'البوفيه والقاعة' },
  Chaises: { en: 'Chairs', ar: 'كراسي' },
  Fauteuils: { en: 'Armchairs', ar: 'أرائك' },
  Tabourets: { en: 'Stools', ar: 'مقاعد عالية' },
  'Banquettes et salons': { en: 'Benches & lounges', ar: 'صالونات ومقاعد طويلة' },
  'Dessus de table': { en: 'Table tops', ar: 'أسطح الطاولات' },
  'Pieds de table': { en: 'Table bases', ar: 'أرجل الطاولات' },
  Tables: { en: 'Tables', ar: 'طاولات' },
};

export const subcategoryLabel = (name: string, language: string = 'fr'): string =>
  language === 'en' || language === 'ar' ? TRANSLATIONS[name]?.[language] || name : name;
