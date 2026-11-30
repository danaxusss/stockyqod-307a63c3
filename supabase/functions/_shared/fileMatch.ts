// Matches an image file name to a product code, the same way the app's bulk
// image upload does (src/utils/productImageBatch.ts): the file name without
// its extension is the code; when no code is exactly that, a code that only
// differs by separators or case is accepted, and only if it is the only one.

const IMAGE_EXTENSION = /(\.+)(jpe?g|png|webp|gif|bmp|avif)$/i;

/** "PL1G_130.jpg" → "PL1G_130"; also handles a doubled dot ("12450..jpg"). */
export function fileStem(fileName: string): string {
  return String(fileName || "").trim().replace(IMAGE_EXTENSION, "").trim();
}

/** Lower case, letters and digits only: "PL1G/130" and "PL1G_130" both give "pl1g130". */
export function looseCode(code: string): string {
  return String(code || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export type FileMatch =
  | { matched: true; barcode: string; how: "exact" | "case" | "loose" }
  | { matched: false; reason: "empty_name" | "no_product" | "ambiguous"; candidates: string[] };

/**
 * Picks the product a file belongs to. `barcodes` is every product code; the
 * loose comparison needs at least 3 letters or digits, so names such as "1.jpg"
 * never match a code by accident.
 */
export function matchFileName(fileName: string, barcodes: readonly string[]): FileMatch {
  const stem = fileStem(fileName);
  if (!stem) return { matched: false, reason: "empty_name", candidates: [] };
  if (barcodes.includes(stem)) return { matched: true, barcode: stem, how: "exact" };
  const upper = stem.toUpperCase();
  const byCase = barcodes.filter(code => code.trim().toUpperCase() === upper);
  if (byCase.length === 1) return { matched: true, barcode: byCase[0], how: "case" };
  if (byCase.length > 1) return { matched: false, reason: "ambiguous", candidates: byCase.slice(0, 10) };
  const key = looseCode(stem);
  if (key.length < 3) return { matched: false, reason: "no_product", candidates: [] };
  const byLoose = barcodes.filter(code => looseCode(code) === key);
  if (byLoose.length === 1) return { matched: true, barcode: byLoose[0], how: "loose" };
  if (byLoose.length > 1) return { matched: false, reason: "ambiguous", candidates: byLoose.slice(0, 10) };
  return { matched: false, reason: "no_product", candidates: [] };
}
