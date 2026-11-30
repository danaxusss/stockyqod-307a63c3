// Text for the automatic product posters and the web image search, taken
// from the catalogue product name. Pure functions (no Deno APIs) so vitest
// covers them.
//
// Catalogue names pack the designation and the technical data together:
//   "SURGELATEUR 5 PLAQUES 784*800*900TEM+3-18"
//   "FRITEUSE ELECT DOUBLE A POSER 8+8L 18KW 380V DIM"
// posterCopy splits them into a short title and labelled specs. It only ever
// re-formats what the name says: no value is guessed or completed.

export type CopyProduct = {
  barcode: string;
  name?: string | null;
  brand?: string | null;
  series?: string | null;
};

export type PosterSpec = { label: string; value: string };

export type PosterCopy = {
  /** Upper case, at most TITLE_MAX characters, cut between words. */
  title: string;
  /** Upper case brand, '' when unknown. */
  brand: string;
  /** The product reference (barcode). */
  reference: string;
  /** In display priority order: dimensions, power, capacity, then the rest. */
  specs: PosterSpec[];
};

export const TITLE_MAX = 60;

// Countries and "made in" mentions: origin noise in catalogue names.
const ORIGIN_WORDS = [
  'ITALY', 'ITALIE', 'ITALIA', 'ESPAGNE', 'SPAIN', 'TURQUIE', 'TURKEY', 'CHINE', 'CHINA', 'FRANCE',
  'ALLEMAGNE', 'GERMANY', 'PORTUGAL', 'GRECE', 'GREECE', 'POLOGNE', 'POLAND', 'MAROC', 'TAIWAN', 'JAPON',
];

// "2 PORTES" → spec "Portes: 2". The words stay in the title too: they are
// part of what the product is ("CUISINIÈRE 6 FEUX").
const COUNT_WORDS: Array<{ pattern: string; label: string }> = [
  { pattern: 'PORTES?', label: 'Portes' },
  { pattern: 'FEUX', label: 'Feux' },
  { pattern: 'PLAQUES?', label: 'Plaques' },
  { pattern: 'BACS?', label: 'Bacs' },
  { pattern: 'NIVEAUX', label: 'Niveaux' },
  { pattern: 'TIROIRS?', label: 'Tiroirs' },
  { pattern: '[EÉ]TAGES?', label: 'Étages' },
  { pattern: 'GRILLES?', label: 'Grilles' },
  { pattern: 'BR[UÛ]LEURS?', label: 'Brûleurs' },
];

const NUMBER = String.raw`\d+(?:[.,]\d+)?`;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function upper(value: string): string {
  return value.toLocaleUpperCase('fr-FR');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Cut on a word boundary so the text is at most max characters. */
export function cutOnWord(value: string, max: number): string {
  const text = clean(value);
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,;:\-–/+]+$/, '');
}

/**
 * Split a catalogue name into title and specs. Each extracted fragment is
 * removed from the title; what is left keeps its words and order.
 */
export function posterCopy(product: CopyProduct): PosterCopy {
  let rest = ` ${clean(product.name || '')} `;
  const specs: Array<PosterSpec & { rank: number }> = [];
  const add = (rank: number, label: string, value: string) => {
    if (!specs.some(spec => spec.label === label)) specs.push({ rank, label, value });
  };
  const take = (pattern: RegExp, use: (match: RegExpExecArray) => void) => {
    const match = pattern.exec(rest);
    if (!match) return;
    use(match);
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
  };

  // Dimensions: 800*700*850, 80x65x29.5, DIM 1200*705*900, 1250*800*1170H,
  // 1500*335*426mm. Two or three numbers; "7*1/4" (a GN layout) is not one.
  take(new RegExp(String.raw`(?:\bDIM(?:ENSIONS?)?\.?\s*:?\s*)?(?<![\d/])(${NUMBER})\s*[*xX×]\s*(${NUMBER})(?:\s*[*xX×]\s*(${NUMBER}))?(?![\d/])\s*(MM|CM|H\b)?`, 'i'), m => {
    const values = [m[1], m[2], m[3]].filter(Boolean) as string[];
    const unit = (m[4] || '').toUpperCase();
    const largest = Math.max(...values.map(v => Number(v.replace(',', '.'))));
    // Kitchen equipment: big numbers are millimetres, small ones centimetres
    // (a 80*65 griddle is 80 cm, not 80 mm). An explicit unit wins.
    const shown = unit === 'CM' ? 'cm' : unit === 'MM' ? 'mm' : largest >= 250 ? 'mm' : 'cm';
    add(1, 'Dimensions', `${values.join(' × ')} ${shown}`);
  });
  // Temperature range written after dimensions: "TEM+3-18".
  take(/\bTEMP?\.?\s*([+-]?\d+)\s*(?:\/\s*)?([+-]\d+)\s*(?:°?\s*C\b)?/i, m => {
    add(5, 'Température', `${m[1]} / ${m[2]} °C`);
  });
  take(new RegExp(String.raw`(?<![\w.,])(${NUMBER})\s*(KW|W)\b`, 'i'), m => {
    add(2, 'Puissance', `${m[1]} ${m[2].toUpperCase() === 'KW' ? 'kW' : 'W'}`);
  });
  // Capacity: 8L, 15+15 L, 24Lt, 700LT, 1300 L.
  take(new RegExp(String.raw`(?<![\w.,])(${NUMBER}(?:\s*\+\s*${NUMBER})*)\s*(?:L|LT|LTR|LTS|LITRES?)\b`, 'i'), m => {
    add(3, 'Capacité', `${m[1].replace(/\s*\+\s*/g, ' + ')} L`);
  });
  take(new RegExp(String.raw`(?<![\w.,])(${NUMBER})\s*KG\b`, 'i'), m => {
    add(4, 'Capacité', `${m[1]} kg`);
  });
  take(/(?<![\w.,])(\d{3})\s*V\b/i, m => {
    add(6, 'Alimentation', `${m[1]} V`);
  });
  take(/\bAISI\s*(\d{3})\b/i, m => {
    add(8, 'Acier', `AISI ${m[1]}`);
  });
  // GN size (GN 1/1, GN1/1, GN 2/1): stays in the title, also listed.
  const gn = /\bGN\s*(\d\/\d)\b/i.exec(rest);
  if (gn) {
    add(7, 'Format', `GN ${gn[1]}`);
    rest = rest.replace(gn[0], `GN ${gn[1]}`);
  }
  for (const { pattern, label } of COUNT_WORDS) {
    const count = new RegExp(String.raw`(?<![\w.,])(\d{1,2})\s*(${pattern})\b`, 'i').exec(rest);
    if (count) add(9, label, count[1]);
  }

  // Noise: a bare "DIM" whose numbers are gone, origin, the brand's own name.
  rest = rest.replace(/\bMADE\s+IN\s+\S+/gi, ' ');
  rest = rest.replace(new RegExp(String.raw`\b(?:${ORIGIN_WORDS.join('|')})\b`, 'gi'), ' ');
  rest = rest.replace(/\bDIM(?:ENSIONS?)?\b\.?/gi, ' ');
  // The brand (whole, or one of its words: "ATTUK" for "B'ENS ATTUK") is
  // dropped, except as the first word, where it is the designation itself
  // ("TRANCHEUR 195" for the badly named brand "HACHOIR-POUSSOI-TRANCHEUR").
  const brand = clean(product.brand || '');
  if (brand) {
    const first = /^\s*\S+/.exec(rest)?.[0] || '';
    const tail = rest.slice(first.length);
    const words = [brand, ...brand.split(/[\s'’-]+/).filter(word => word.length >= 4)];
    let stripped = tail;
    for (const word of words) {
      stripped = stripped.replace(new RegExp(String.raw`(?<![\p{L}\d])${escapeRegExp(word)}(?![\p{L}\d])`, 'giu'), ' ');
    }
    rest = first + stripped;
  }
  rest = rest.replace(/\s+[-–,;:/+]+(?=\s|$)/g, ' ').replace(/^[\s\-–,;:/+]+/, '');

  const title = cutOnWord(upper(clean(rest)), TITLE_MAX) || upper(clean(product.name || product.barcode));
  return {
    title: cutOnWord(title, TITLE_MAX),
    brand: upper(brand),
    reference: clean(product.barcode),
    specs: specs.sort((a, b) => a.rank - b.rank).map(({ label, value }) => ({ label, value })),
  };
}

// Little words that only add noise to a search engine query.
const SEARCH_STOPWORDS = new Set(['AVEC', 'SUR', 'SANS', 'POUR', 'DE', 'DU', 'DES', 'ET', 'EN', 'LA', 'LE', 'LES', 'AU', 'AUX']);

/** Web image search query: brand, reference, then a short designation. */
export function searchQuery(product: CopyProduct): string {
  const copy = posterCopy(product);
  // The first few title words name the product; the rest are details
  // ("FRITEUSE ELECT DOUBLE A POSER" → "FRITEUSE ELECT DOUBLE").
  const designation = copy.title.split(' ')
    .filter(word => /\p{L}{2,}/u.test(word) && !SEARCH_STOPWORDS.has(word))
    .slice(0, 4).join(' ');
  const parts = [copy.brand, copy.reference, designation].filter(Boolean);
  const seen = new Set<string>();
  const words = parts.join(' ').split(/\s+/).filter(word => {
    const key = word.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return words.join(' ').slice(0, 120).trim();
}

export type ImageCandidate = {
  url: string;
  thumbnail?: string | null;
  width: number | null;
  height: number | null;
  title?: string | null;
  source?: string | null;
  page?: string | null;
};

// Marketplaces, social networks and stock photo sites: their pictures are
// watermarked, staged or of a lookalike product.
const PENALISED_HOSTS = [
  'amazon.', 'ebay.', 'aliexpress.', 'alibaba.', 'made-in-china.', 'dhgate.', 'temu.', 'wish.com',
  'jumia.', 'avito.', 'leboncoin.', 'cdiscount.', 'shopee.', 'etsy.',
  'shutterstock.', 'istockphoto.', 'gettyimages.', 'alamy.', 'dreamstime.', 'depositphotos.', '123rf.',
  'freepik.', 'stock.adobe.', 'vecteezy.', 'pinterest.', 'facebook.', 'instagram.', 'fbcdn.', 'tiktok.',
];

function normalised(value: string | null | undefined): string {
  return (value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function compact(value: string | null | undefined): string {
  return normalised(value).replace(/[^a-z0-9]+/g, '');
}

/**
 * Rank a search result for a product: bigger is better. Size and shape
 * first (a poster needs a large photo, not a banner), then whether the
 * result names the product's reference or brand, minus known marketplaces
 * and stock photo hosts.
 */
export function candidateScore(candidate: ImageCandidate, product: CopyProduct): number {
  let score = 0;
  const { width, height } = candidate;
  if (width && height) {
    // ingest_photo refuses photos under 800 px on the short side: those
    // go to the bottom of the list whatever else they have going for them.
    const short = Math.min(width, height);
    if (short >= 1000) score += 3;
    else if (short >= 800) score += 2;
    else if (short >= 500) score -= 4;
    else score -= 8;
    const aspect = width / height;
    if (aspect < 0.5 || aspect > 2) score -= 2;
    else if (aspect >= 0.66 && aspect <= 1.5) score += 1;
  }
  const haystack = `${candidate.title || ''} ${candidate.page || ''} ${candidate.url}`;
  const reference = compact(product.barcode);
  // Short or purely numeric references match by accident too often.
  if (reference.length >= 4 && !/^\d{1,5}$/.test(reference) && compact(haystack).includes(reference)) score += 4;
  const brand = compact(product.brand);
  if (brand.length >= 3 && compact(haystack).includes(brand)) score += 2;
  const host = normalised(candidate.source || '') + ' ' + normalised(candidate.url) + ' ' + normalised(candidate.page || '');
  if (brand.length >= 3 && compact(candidate.source).includes(brand)) score += 1;
  const words = normalised(posterCopy(product).title).split(/[^a-z]+/).filter(word => word.length >= 4);
  const titleText = normalised(candidate.title);
  score += Math.min(2, words.filter(word => titleText.includes(word)).length * 0.5);
  if (PENALISED_HOSTS.some(marker => host.includes(marker))) score -= 3;
  if (/\.(svg|gif)(\?|$)/i.test(candidate.url)) score -= 2;
  return Math.round(score * 10) / 10;
}

/** Candidates sorted best first (stable for equal scores), with their score. */
export function rankCandidates<T extends ImageCandidate>(candidates: T[], product: CopyProduct): Array<T & { score: number }> {
  return candidates
    .map((candidate, index) => ({ candidate, index, score: candidateScore(candidate, product) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ candidate, score }) => ({ ...candidate, score }));
}
