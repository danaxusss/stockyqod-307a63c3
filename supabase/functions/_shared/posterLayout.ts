// Geometry of the automatic product poster (1080 x 1350, 4:5) and the
// transparent text layer the image-automation function renders for it.
//
// The n8n server builds the poster from three stacked layers: the kitchen
// backdrop (which already carries the company logo), the product cut-out,
// and this text layer. n8n has no usable fonts, so every word is laid out
// and drawn here. Pure TypeScript: text width comes from an injected
// measure(text, sizePx) callback, so wrapping and auto-fit are tested in
// vitest without a font, and the edge function passes the real font's
// metrics.

import type { PosterCopy } from './productCopy.ts';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1350;

export type Color = readonly [number, number, number, number];
export const GOLD: Color = [0xf5, 0xc4, 0x00, 255];
export const WHITE: Color = [255, 255, 255, 255];

/** Where the cut-out goes: centred horizontally, standing on the bottom edge. */
export const PRODUCT_ZONE = { x: 90, y: 400, width: 900, height: 600 } as const;
/** Never blow a cut-out up more than this (soft, pixelated product). */
export const MAX_UPSCALE = 1.25;

// Brand line: product brand in spaced capitals, centred around y = 207.
export const BRAND_CENTER_Y = 207;
export const BRAND_SIZE = 28;
export const BRAND_LETTER_SPACING = 7;

// Title: gold capitals, 1 or 2 lines, between 64 and 40 px, inside a 940 px
// box, between the brand line and y = 380.
export const TITLE_BOX = { x: 70, width: 940, top: 238, bottom: 380 } as const;
export const TITLE_MAX_SIZE = 64;
export const TITLE_MIN_SIZE = 40;
export const TITLE_LINE_HEIGHT = 1.12;

// Spec card.
export const CARD = { left: 130, right: 950, bottom: 1264, rowHeight: 54, border: 2 } as const;
export const CARD_FILL: Color = [0, 0, 0, Math.round(255 * 0.62)];
export const CARD_SEPARATOR: Color = [0xf5, 0xc4, 0x00, Math.round(255 * 0.35)];
export const LABEL_X = 156;
export const VALUE_X = 386;
export const ROW_TEXT_SIZE = 25;
export const ROW_TEXT_MIN_SIZE = 18;
const CARD_TEXT_RIGHT = CARD.right - 22;

export type Measure = (text: string, sizePx: number) => number;

/** One run of text: left edge x, vertical centre y of its line. */
export type TextRun = { text: string; x: number; centerY: number; size: number; color: Color };
export type Rect = { x: number; y: number; width: number; height: number; color: Color };

export type PosterOverlayLayout = {
  width: number;
  height: number;
  /** Painted first, in order. */
  rects: Rect[];
  /** Painted after the rects. */
  texts: TextRun[];
  title: { lines: string[]; size: number; shortened: boolean };
  rows: Array<{ label: string; value: string }>;
};

/** Scale and position of a cut-out of the given size on the poster. */
export function placeCutout(width: number, height: number): { x: number; y: number; width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { x: PRODUCT_ZONE.x, y: PRODUCT_ZONE.y + PRODUCT_ZONE.height, width: 0, height: 0 };
  const scale = Math.min(PRODUCT_ZONE.width / width, PRODUCT_ZONE.height / height, MAX_UPSCALE);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return {
    x: PRODUCT_ZONE.x + Math.round((PRODUCT_ZONE.width - w) / 2),
    y: PRODUCT_ZONE.y + PRODUCT_ZONE.height - h,
    width: w,
    height: h,
  };
}

const ELLIPSIS = '…';

// A line should not end on a number or a short word that belongs to the
// next one ("1 | BAC", "GN | 1/1", "A | POSER").
function weakBreakAfter(word: string): boolean {
  return /^\d+([.,/]\d+)?$/.test(word) || word.length <= 2;
}

/**
 * The best split of words into two lines (narrowest wider line), or null.
 * Splits after a number or a short word are used only when no other fits.
 */
function twoLines(words: string[], size: number, measure: Measure, maxWidth: number): string[] | null {
  let best: string[] | null = null;
  let bestWidth = Infinity;
  let bestWeak = true;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ');
    const wider = Math.max(measure(a, size), measure(b, size));
    if (wider > maxWidth) continue;
    const weak = weakBreakAfter(words[k - 1]);
    if ((bestWeak && !weak) || (weak === bestWeak && wider < bestWidth)) {
      best = [a, b]; bestWidth = wider; bestWeak = weak;
    }
  }
  return best;
}

/**
 * Fit the title in the title box: the largest size from TITLE_MAX_SIZE down
 * to TITLE_MIN_SIZE (2 px steps) where it fits on one line or, failing that,
 * on two balanced lines. Lines break between words only. If it does not fit
 * on two lines even at the smallest size, words are dropped from the end and
 * an ellipsis added; a single word wider than the box on its own (no
 * catalogue title has one) is the only case cut inside a word.
 */
export function fitTitle(title: string, measure: Measure, maxWidth: number = TITLE_BOX.width): { lines: string[]; size: number; shortened: boolean } {
  const words = title.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return { lines: [], size: TITLE_MAX_SIZE, shortened: false };
  for (let size = TITLE_MAX_SIZE; size >= TITLE_MIN_SIZE; size -= 2) {
    const line = words.join(' ');
    if (measure(line, size) <= maxWidth) return { lines: [line], size, shortened: false };
    const pair = twoLines(words, size, measure, maxWidth);
    if (pair) return { lines: pair, size, shortened: false };
  }
  const size = TITLE_MIN_SIZE;
  for (let keep = words.length - 1; keep >= 1; keep--) {
    const kept = words.slice(0, keep);
    kept[kept.length - 1] = kept[kept.length - 1].replace(/[\s,;:\-–/+]+$/, '') + ELLIPSIS;
    if (measure(kept.join(' '), size) <= maxWidth) return { lines: [kept.join(' ')], size, shortened: true };
    const pair = twoLines(kept, size, measure, maxWidth);
    if (pair) return { lines: pair, size, shortened: true };
  }
  return { lines: [cutToWidth(words[0], size, measure, maxWidth)], size, shortened: true };
}

/** Longest prefix of text (plus an ellipsis) that fits; whole words when possible. */
export function cutToWidth(text: string, size: number, measure: Measure, maxWidth: number): string {
  if (measure(text, size) <= maxWidth) return text;
  const words = text.split(' ');
  for (let keep = words.length - 1; keep >= 1; keep--) {
    const candidate = words.slice(0, keep).join(' ').replace(/[\s,;:\-–/+]+$/, '') + ELLIPSIS;
    if (measure(candidate, size) <= maxWidth) return candidate;
  }
  for (let keep = text.length - 1; keep >= 1; keep--) {
    const candidate = text.slice(0, keep) + ELLIPSIS;
    if (measure(candidate, size) <= maxWidth) return candidate;
  }
  return ELLIPSIS;
}

/** Card rows: Référence and Marque first, then up to two parsed specs. */
export function cardRows(copy: PosterCopy): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  if (copy.reference) rows.push({ label: 'Référence', value: copy.reference });
  if (copy.brand) rows.push({ label: 'Marque', value: copy.brand });
  for (const spec of copy.specs.slice(0, 2)) rows.push({ label: spec.label, value: spec.value });
  return rows;
}

/** Everything the text layer draws, in drawing order. */
export function layoutOverlay(copy: PosterCopy, measure: Measure): PosterOverlayLayout {
  const texts: TextRun[] = [];
  const rects: Rect[] = [];

  // Brand: each letter placed by hand so the spacing is exact.
  if (copy.brand) {
    const letters = Array.from(copy.brand);
    const widths = letters.map(letter => measure(letter, BRAND_SIZE));
    const total = widths.reduce((sum, w) => sum + w, 0) + BRAND_LETTER_SPACING * (letters.length - 1);
    let x = Math.round((POSTER_WIDTH - total) / 2);
    letters.forEach((letter, k) => {
      if (letter.trim()) texts.push({ text: letter, x, centerY: BRAND_CENTER_Y, size: BRAND_SIZE, color: WHITE });
      x += widths[k] + BRAND_LETTER_SPACING;
    });
  }

  // Title, centred as a block in the title box.
  const title = fitTitle(copy.title, measure);
  const lineHeight = Math.round(title.size * TITLE_LINE_HEIGHT);
  const blockTop = TITLE_BOX.top + Math.round((TITLE_BOX.bottom - TITLE_BOX.top - lineHeight * title.lines.length) / 2);
  title.lines.forEach((line, k) => {
    const width = measure(line, title.size);
    texts.push({
      text: line,
      x: Math.round(TITLE_BOX.x + (TITLE_BOX.width - width) / 2),
      centerY: blockTop + lineHeight * k + Math.round(lineHeight / 2),
      size: title.size,
      color: GOLD,
    });
  });

  // Spec card, standing on CARD.bottom.
  const rows = cardRows(copy);
  if (rows.length) {
    const height = rows.length * CARD.rowHeight;
    const top = CARD.bottom - height;
    const width = CARD.right - CARD.left;
    rects.push({ x: CARD.left, y: top, width, height, color: CARD_FILL });
    // Border: four 2 px strips (fill shows through nowhere twice).
    rects.push({ x: CARD.left, y: top, width, height: CARD.border, color: GOLD });
    rects.push({ x: CARD.left, y: top + height - CARD.border, width, height: CARD.border, color: GOLD });
    rects.push({ x: CARD.left, y: top + CARD.border, width: CARD.border, height: height - 2 * CARD.border, color: GOLD });
    rects.push({ x: CARD.right - CARD.border, y: top + CARD.border, width: CARD.border, height: height - 2 * CARD.border, color: GOLD });
    rows.forEach((row, k) => {
      const rowTop = top + k * CARD.rowHeight;
      if (k > 0) rects.push({ x: CARD.left + 20, y: rowTop, width: width - 40, height: 1, color: CARD_SEPARATOR });
      const centerY = rowTop + CARD.rowHeight / 2;
      const label = cutToWidth(`${row.label} :`, ROW_TEXT_SIZE, measure, VALUE_X - LABEL_X - 16);
      texts.push({ text: label, x: LABEL_X, centerY, size: ROW_TEXT_SIZE, color: GOLD });
      // Long values shrink first, then lose whole words.
      let size = ROW_TEXT_SIZE;
      while (size > ROW_TEXT_MIN_SIZE && measure(row.value, size) > CARD_TEXT_RIGHT - VALUE_X) size--;
      texts.push({ text: cutToWidth(row.value, size, measure, CARD_TEXT_RIGHT - VALUE_X), x: VALUE_X, centerY, size, color: WHITE });
    });
  }

  return { width: POSTER_WIDTH, height: POSTER_HEIGHT, rects, texts, title, rows };
}

// ── Painting (straight-alpha RGBA, "source over") ─────────────────────────

export type Canvas = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

export function blankCanvas(width = POSTER_WIDTH, height = POSTER_HEIGHT): Canvas {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function over(data: Canvas['data'], i: number, r: number, g: number, b: number, a: number) {
  if (a <= 0) return;
  const da = data[i + 3];
  if (a >= 255 || da === 0) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    return;
  }
  const sa = a / 255, dA = da / 255;
  const outA = sa + dA * (1 - sa);
  data[i] = Math.round((r * sa + data[i] * dA * (1 - sa)) / outA);
  data[i + 1] = Math.round((g * sa + data[i + 1] * dA * (1 - sa)) / outA);
  data[i + 2] = Math.round((b * sa + data[i + 2] * dA * (1 - sa)) / outA);
  data[i + 3] = Math.round(outA * 255);
}

export function paintRect(canvas: Canvas, rect: Rect) {
  const x0 = Math.max(0, Math.round(rect.x)), y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(canvas.width, Math.round(rect.x + rect.width)), y1 = Math.min(canvas.height, Math.round(rect.y + rect.height));
  const [r, g, b, a] = rect.color;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) over(canvas.data, (y * canvas.width + x) * 4, r, g, b, a);
  }
}

/** Paint an RGBA image (a rendered line of text) with its top-left at x, y. */
export function blit(canvas: Canvas, image: Canvas, x: number, y: number) {
  const ox = Math.round(x), oy = Math.round(y);
  for (let sy = 0; sy < image.height; sy++) {
    const ty = oy + sy;
    if (ty < 0 || ty >= canvas.height) continue;
    for (let sx = 0; sx < image.width; sx++) {
      const tx = ox + sx;
      if (tx < 0 || tx >= canvas.width) continue;
      const s = (sy * image.width + sx) * 4;
      over(canvas.data, (ty * canvas.width + tx) * 4, image.data[s], image.data[s + 1], image.data[s + 2], image.data[s + 3]);
    }
  }
}
