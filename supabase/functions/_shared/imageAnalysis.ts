// Pixel work for the image-automation function: is a product photo a plain
// "product alone on white" shot, a designed poster or something else, is it
// sharp enough, and a cut-out of the product with the white background made
// transparent.
//
// Pure TypeScript on raw RGBA buffers (no Deno APIs, no imports) so vitest
// can test it with synthetic images and the edge function can run it after
// decoding with any codec. Everything works on typed arrays in single passes:
// the edge runtime has a small CPU budget per request.

export type Rgba = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
};

export type ImageKind = 'plain' | 'poster' | 'other';

/** A channel at or above this counts as white for the border measure. */
export const WHITE_MIN_CHANNEL = 235;
/** Share of white pixels the border ring needs for a "plain" photo. */
export const PLAIN_BORDER_WHITE = 0.85;
/** Width of the border ring, as a share of the shorter side. */
export const BORDER_RING = 0.06;
/** Long side of the thumbnail every classification runs on. */
export const CLASSIFY_SIDE = 256;
/** Long side the sharpness score is measured at (smaller images: their own size). */
export const SHARPNESS_SIDE = 1000;
/**
 * Below this sharpness score (see sharpnessScore) a photo is too blurry or
 * too heavily upscaled to be used. Calibrated on 19 real catalogue photos:
 * as published they score 0.30 to 0.51; the same photos shrunk to a third
 * and blown back up (bilinear) score 0.12 to 0.21, to a quarter 0.09 to 0.17.
 * Upscaled by 2 they score 0.17 to 0.30, so only clearly soft photos are
 * refused.
 */
export const SHARPNESS_MIN = 0.22;

function ringWidth(width: number, height: number): number {
  return Math.max(2, Math.round(Math.min(width, height) * BORDER_RING));
}

function minChannel(data: Rgba['data'], i: number): number {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return r < g ? (r < b ? r : b) : (g < b ? g : b);
}

function maxChannel(data: Rgba['data'], i: number): number {
  const r = data[i], g = data[i + 1], b = data[i + 2];
  return r > g ? (r > b ? r : b) : (g > b ? g : b);
}

/**
 * Shrink an image so its long side is at most maxSide, averaging every source
 * pixel that falls in a target pixel (box filter). Area averaging keeps thin
 * dark edges visible, which nearest-neighbour sampling would drop at random.
 * Returns the same image when it is already small enough.
 */
export function downscale(img: Rgba, maxSide: number): Rgba {
  const { width, height, data } = img;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale >= 1) return img;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  // Source column / row span for every target column / row, computed once.
  const x0 = new Int32Array(w), x1 = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    x0[x] = Math.floor((x * width) / w);
    x1[x] = Math.max(x0[x] + 1, Math.floor(((x + 1) * width) / w));
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const acc = new Float64Array(w * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    acc.fill(0);
    for (let sy = y0; sy < y1; sy++) {
      const row = sy * width * 4;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let sx = x0[x]; sx < x1[x]; sx++) {
          const i = row + sx * 4;
          r += data[i]; g += data[i + 1]; b += data[i + 2]; a += data[i + 3];
        }
        const k = x * 4;
        acc[k] += r; acc[k + 1] += g; acc[k + 2] += b; acc[k + 3] += a;
      }
    }
    const rows = y1 - y0;
    for (let x = 0; x < w; x++) {
      const n = rows * (x1[x] - x0[x]);
      const k = x * 4, o = (y * w + x) * 4;
      out[o] = acc[k] / n; out[o + 1] = acc[k + 1] / n; out[o + 2] = acc[k + 2] / n; out[o + 3] = acc[k + 3] / n;
    }
  }
  return { width: w, height: h, data: out };
}

/** Share of near-white pixels in the border ring (about 6% of the shorter side). */
export function measureBorderWhite(img: Rgba): number {
  const { width, height, data } = img;
  const ring = ringWidth(width, height);
  let white = 0, total = 0;
  for (let y = 0; y < height; y++) {
    const inRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (!inRow && x >= ring && x < width - ring) { x = width - ring - 1; continue; }
      total++;
      if (minChannel(data, (y * width + x) * 4) >= WHITE_MIN_CHANNEL) white++;
    }
  }
  return total ? white / total : 0;
}

/** Everything classifyImage looked at, for logs and tests. */
export type Classification = {
  kind: ImageKind;
  borderWhite: number;
  /** Separate blocks of content stacked from top to bottom (title, product, specs…). */
  blocks: number;
  /** A full-width or full-height coloured band along an edge (a designed frame). */
  edgeBand: boolean;
};

// A pixel this far from white is content when looking at the layout. Looser
// than WHITE_MIN_CHANNEL so JPEG noise around white does not count.
const CONTENT_MAX_CHANNEL = 225;

/**
 * Plain product photo, designed poster, or something else. Runs on a
 * thumbnail of at most CLASSIFY_SIDE pixels (made here when the image is
 * larger).
 *
 * Plain needs a white border ring AND the layout of a lone product: one
 * block of content (two at most, a product and its shadow or accessory),
 * no coloured band along an edge. White designed posters (title, product,
 * spec cards on white) fail the layout test. Poster needs a dark or coloured
 * border, or a white layout with bands and many blocks, in a portrait frame
 * (the social media formats posters are made in). Anything unclear is
 * 'other', which the automation never touches.
 */
export function classifyDetails(source: Rgba): Classification {
  const img = downscale(source, CLASSIFY_SIDE);
  const { width, height, data } = img;
  const borderWhite = measureBorderWhite(img);
  const ring = ringWidth(width, height);

  // Dark or saturated pixels in the ring: what a designed frame is made of.
  let designed = 0, ringTotal = 0;
  for (let y = 0; y < height; y++) {
    const inRow = y < ring || y >= height - ring;
    for (let x = 0; x < width; x++) {
      if (!inRow && x >= ring && x < width - ring) { x = width - ring - 1; continue; }
      const i = (y * width + x) * 4;
      const lo = minChannel(data, i), hi = maxChannel(data, i);
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      ringTotal++;
      if (luma < 90 || hi - lo >= 60) designed++;
    }
  }
  const designedShare = ringTotal ? designed / ringTotal : 0;

  // Edge band: one of the outermost lines (2% deep) almost entirely non-white.
  const depth = Math.max(1, Math.round(Math.min(width, height) * 0.02));
  let edgeBand = false;
  const lineFull = (count: number, length: number) => count >= length * 0.9;
  for (let d = 0; d < depth && !edgeBand; d++) {
    for (const y of [d, height - 1 - d]) {
      let n = 0;
      for (let x = 0; x < width; x++) if (maxChannel(data, (y * width + x) * 4) < CONTENT_MAX_CHANNEL || minChannel(data, (y * width + x) * 4) < CONTENT_MAX_CHANNEL) n++;
      if (lineFull(n, width)) edgeBand = true;
    }
    for (const x of [d, width - 1 - d]) {
      let n = 0;
      for (let y = 0; y < height; y++) if (minChannel(data, (y * width + x) * 4) < CONTENT_MAX_CHANNEL) n++;
      if (lineFull(n, height)) edgeBand = true;
    }
  }

  // Blocks: runs of rows holding content, split by white gaps. A row counts
  // as content when a few pixels in it are clearly not white.
  const minPixels = Math.max(1, Math.round(width * 0.004));
  const gap = Math.max(2, Math.round(height * 0.015));
  const minBlock = Math.max(1, Math.round(height * 0.01));
  let blocks = 0, run = 0, whiteRun = gap;
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0; x < width; x++) if (minChannel(data, (y * width + x) * 4) < CONTENT_MAX_CHANNEL) n++;
    if (n >= minPixels) {
      if (whiteRun >= gap) run = 0;
      run++;
      whiteRun = 0;
      if (run === minBlock) blocks++;
    } else {
      whiteRun++;
    }
  }

  const portrait = height / width >= 1.15 && height / width <= 1.9;
  let kind: ImageKind = 'other';
  if (borderWhite >= PLAIN_BORDER_WHITE) {
    if (!edgeBand && blocks >= 1 && blocks <= 2) kind = 'plain';
    else if (portrait && (edgeBand || blocks >= 4)) kind = 'poster';
  } else if (borderWhite < 0.5 && designedShare >= 0.5 && portrait) {
    kind = 'poster';
  }
  return { kind, borderWhite, blocks, edgeBand };
}

export function classifyImage(img: Rgba): ImageKind {
  return classifyDetails(img).kind;
}

/**
 * Cheap blur measure, at most SHARPNESS_SIDE pixels on the long side: how
 * much detail a 3x3 box blur removes (a Laplacian-like high-pass) compared
 * with the local gradient, over the pixels on an edge. Dividing by the
 * gradient makes it independent of contrast and of how much of the frame is
 * white background; a blurred or upscaled photo has soft edges whose
 * gradient survives the blur while the high-pass does not. Higher is
 * sharper; compare with SHARPNESS_MIN. 0 when there are no edges at all.
 */
export function sharpnessScore(source: Rgba): number {
  const img = downscale(source, SHARPNESS_SIDE);
  const { width, height, data } = img;
  if (width < 3 || height < 3) return 0;
  const luma = new Float32Array(width * height);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    luma[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  let high = 0, gradient = 0, edges = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      const g = Math.abs(luma[p + 1] - luma[p - 1]) / 2 + Math.abs(luma[p + width] - luma[p - width]) / 2;
      if (g < 8) continue; // flat: background, smooth panels
      const box = (luma[p - width - 1] + luma[p - width] + luma[p - width + 1]
        + luma[p - 1] + luma[p] + luma[p + 1]
        + luma[p + width - 1] + luma[p + width] + luma[p + width + 1]) / 9;
      high += Math.abs(luma[p] - box);
      gradient += g;
      edges++;
    }
  }
  if (edges < 50) return 0;
  return Math.round((high / gradient) * 1000) / 1000;
}

export type CutoutOptions = {
  /** Longest side the result must reach, in pixels (after trimming). Default 300. */
  minSide?: number;
  /**
   * How much darker than the measured background white a pixel may be and
   * still count as white background. Default 12.
   */
  tolerance?: number;
  /** Margin kept around the product, as a share of its larger side. Default 0.03. */
  margin?: number;
  /**
   * Keep soft grey shadows as a see-through dark shade (true, default) or
   * drop them entirely.
   */
  keepShadows?: boolean;
};

export type CutoutReason =
  | 'background_not_white'
  | 'product_too_small'
  | 'product_fills_frame'
  | 'touches_border'
  | 'faint_outline'
  | 'light_parts_lost'
  | 'result_too_small';

export type CutoutResult = {
  /** RGBA with transparency, trimmed to the product plus a margin. */
  image: Rgba;
  /** Product box in the source image. */
  bbox: { x: number; y: number; width: number; height: number };
  /** Share of the source frame covered by the product. */
  coverage: number;
  touchesBorder: boolean;
  /** Share of the product outline barely darker than the background (see FAINT_OUTLINE_MAX). */
  faintOutline: number;
  /** Enclosed background areas made transparent (between legs, under shelves). */
  holes: number;
  /** Share of the product box taken as background although not white (see PALE_INSIDE_MAX). */
  paleInside: number;
  ok: boolean;
  reason: CutoutReason | null;
};

// Product pixels next to the background get a partial alpha when they are
// within this distance of the background white (anti-aliased edge instead of
// a white fringe).
const EDGE_SOFT = 70;
// Shadow / gradient region growing: a neighbour joins the background when it
// is grey (not coloured), at most SHADOW_DEPTH below the background white, differs from the
// pixel it is reached from by at most STEP and sits in a smooth patch
// (no neighbour differs by more than SMOOTH). Product outlines are sharp, so
// the growth stops there; soft shadows and vignettes are smooth and get
// absorbed.
const SHADOW_DEPTH = 28;
// Floor shadows: darker grey allowed, only in the bottom FLOOR_BAND of the product's height.
const FLOOR_SHADOW_DEPTH = 110;
const FLOOR_BAND = 0.2;
const STEP = 4;
const SMOOTH = 8;
const NEUTRAL = 14;

const PRODUCT = 0, BACKGROUND = 1, SHADOW = 2;
// See-through holes (openSeeThroughHoles): minimum size as a share of the
// frame, and share of pixels that must be the background's exact white.
const HOLE_MIN_SHARE = 0.002;
const HOLE_EXACT_SHARE = 0.9;
// An outline pixel closer than this to the background white is "faint".
const FAINT_EDGE = 30;
/**
 * Above this share of faint outline the product is probably white on white
 * and the cut-out is refused ('faint_outline'). Clean studio shots measure
 * 0 to 0.083; a white housing on white 0.196, a product on a light grey
 * card 0.276.
 */
export const FAINT_OUTLINE_MAX = 0.15;
/**
 * Above this share of pale (not white) background inside the product's box
 * the cut-out is refused ('light_parts_lost'). Clean studio shots measure
 * 0.004 to 0.022; a white housing taken away measured 0.06.
 */
export const PALE_INSIDE_MAX = 0.04;

/** Typical white of the background: median of the light border pixels (0 when there are too few). */
export function backgroundLevel(img: Rgba): number {
  const { width, height, data } = img;
  const histogram = new Uint32Array(256);
  let light = 0, total = 0;
  const add = (p: number) => {
    total++;
    const lo = minChannel(data, p * 4);
    if (lo >= 200) { histogram[lo]++; light++; }
  };
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x); }
  for (let y = 1; y < height - 1; y++) { add(y * width); add(y * width + width - 1); }
  if (light < total / 2) return 0;
  let seen = 0;
  for (let v = 255; v >= 200; v--) {
    seen += histogram[v];
    if (seen * 2 >= light) return v;
  }
  return 0;
}

/**
 * Remove the white background of a plain product photo.
 *
 * 1. Measure the background white on the frame border, then grow the
 *    background from the border (one pass, explicit typed-array stack, no
 *    recursion) through pixels that are white, or light grey and smooth
 *    (studio shadows, vignettes, floor reflections). Growth needs a smooth
 *    neighbourhood, so it cannot slip through a one-pixel light seam in the
 *    product outline. Only what connects to the frame goes: white parts
 *    inside the product (a door panel, glass, a label) stay.
 * 2. Erode the product by one pixel: the outermost ring of a JPEG product
 *    edge is a blend of product and white and shows as a light halo on a
 *    dark backdrop.
 * 3. Feather: edge pixels get an alpha from how far they are from the
 *    background white, and their colour is un-mixed from that white, so the
 *    edge is smooth without a fringe.
 * 4. Trim to the product box plus a small margin. Shadow pixels become a
 *    see-through black (as dark as the shadow was), faded out towards the
 *    trim edge, so a contact shadow under the product survives on any
 *    backdrop without a grey slab.
 */
export function cutoutFromWhite(img: Rgba, opts: CutoutOptions = {}): CutoutResult {
  const { width, height, data } = img;
  const tolerance = opts.tolerance ?? 12;
  const minSide = opts.minSide ?? 300;
  const marginShare = opts.margin ?? 0.03;
  const keepShadows = opts.keepShadows ?? true;
  const total = width * height;
  const level = backgroundLevel(img);
  const whiteMin = Math.max(200, Math.min(250, level - tolerance));
  const shadowFloor = level - SHADOW_DEPTH;

  // Per-pixel facts read many times during growth.
  const lum = new Uint8Array(total);
  const white = new Uint8Array(total);
  const neutral = new Uint8Array(total);
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const lo = minChannel(data, i), hi = maxChannel(data, i);
    lum[p] = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2]) >> 8;
    white[p] = lo >= whiteMin ? 1 : 0;
    neutral[p] = hi - lo <= NEUTRAL ? 1 : 0;
  }
  const smooth = (q: number): boolean => {
    const x = q % width, v = lum[q];
    if (x > 0 && Math.abs(lum[q - 1] - v) > SMOOTH) return false;
    if (x < width - 1 && Math.abs(lum[q + 1] - v) > SMOOTH) return false;
    if (q >= width && Math.abs(lum[q - width] - v) > SMOOTH) return false;
    if (q < total - width && Math.abs(lum[q + width] - v) > SMOOTH) return false;
    return true;
  };
  const cls = new Uint8Array(total); // PRODUCT until reached
  const stack = new Int32Array(total);
  let top = 0;
  // Decide whether q (not yet reached) joins the background, coming from p.
  const visit = (q: number, from: number) => {
    if (cls[q] !== PRODUCT || !smooth(q)) return;
    if (white[q]) cls[q] = BACKGROUND;
    else if (from >= 0 && neutral[q] && lum[q] >= shadowFloor && Math.abs(lum[q] - lum[from]) <= STEP) cls[q] = SHADOW;
    else return;
    stack[top++] = q;
  };
  for (let x = 0; x < width; x++) { visit(x, -1); visit((height - 1) * width + x, -1); }
  for (let y = 1; y < height - 1; y++) { visit(y * width, -1); visit(y * width + width - 1, -1); }
  while (top > 0) {
    const p = stack[--top];
    const x = p % width;
    if (x > 0) visit(p - 1, p);
    if (x < width - 1) visit(p + 1, p);
    if (p >= width) visit(p - width, p);
    if (p < total - width) visit(p + width, p);
  }

  // Floor shadows are darker than the light grey allowed above, but they
  // sit under the product. Second growth, from what is already background,
  // into darker grey (down to FLOOR_SHADOW_DEPTH) restricted to the bottom
  // band of what is left: the product's own light steel higher up is never
  // reachable this way.
  let firstRow = height, lastRow = -1;
  for (let p = 0; p < total; p++) {
    if (cls[p] !== PRODUCT) continue;
    const y = (p - (p % width)) / width;
    if (y < firstRow) firstRow = y;
    lastRow = y;
  }
  if (lastRow >= 0) {
    const bandStart = (lastRow - Math.floor((lastRow - firstRow + 1) * FLOOR_BAND)) * width;
    const floor = level - FLOOR_SHADOW_DEPTH;
    const visitFloor = (q: number, from: number) => {
      if (q < bandStart || cls[q] !== PRODUCT || !neutral[q] || lum[q] < floor || !smooth(q)) return;
      if (Math.abs(lum[q] - lum[from]) > STEP) return;
      cls[q] = SHADOW;
      stack[top++] = q;
    };
    for (let p = bandStart; p < total; p++) if (cls[p] !== PRODUCT) stack[top++] = p;
    while (top > 0) {
      const p = stack[--top];
      const x = p % width;
      if (x > 0) visitFloor(p - 1, p);
      if (x < width - 1) visitFloor(p + 1, p);
      if (p >= width) visitFloor(p - width, p);
      if (p < total - width) visitFloor(p + width, p);
    }
  }

  const holes = openSeeThroughHoles(cls, white, data, width, height, level, stack);

  const isOut = (c: Uint8Array, q: number) => c[q] !== PRODUCT;
  const touchesOut = (c: Uint8Array, p: number) => {
    const x = p % width;
    return (x > 0 && isOut(c, p - 1)) || (x < width - 1 && isOut(c, p + 1))
      || (p >= width && isOut(c, p - width)) || (p < total - width && isOut(c, p + width));
  };
  // Next to white background (not a shadow, whose grey says nothing about
  // the product's outline).
  const touchesWhite = (c: Uint8Array, p: number) => {
    const x = p % width;
    return (x > 0 && c[p - 1] === BACKGROUND) || (x < width - 1 && c[p + 1] === BACKGROUND)
      || (p >= width && c[p - width] === BACKGROUND) || (p < total - width && c[p + width] === BACKGROUND);
  };
  // White pixels left on the outline (not smooth, so growth skipped them) go,
  // then one more pixel of erosion all round. Both are single sweeps over a
  // copy, so nothing propagates into the product.
  const cleaned = cls.slice();
  for (let p = 0; p < total; p++) if (cls[p] === PRODUCT && white[p] && touchesOut(cls, p)) cleaned[p] = BACKGROUND;
  const eroded = cleaned.slice();
  for (let p = 0; p < total; p++) if (cleaned[p] === PRODUCT && touchesOut(cleaned, p)) eroded[p] = BACKGROUND;

  // Outline contrast: share of the product outline that is barely darker
  // than the background. A real outline is darker; when it is not, the
  // background flood has run into a white part of the product (white
  // housing on white) and the cut-out has a bite taken out of it. Only the
  // upper three quarters of the product count: the bottom is where leftover
  // floor shadow sits, and its soft rim is faint without anything being lost.
  let topRow = height, bottomRow = -1;
  for (let p = 0; p < total; p++) {
    if (cleaned[p] !== PRODUCT) continue;
    const y = (p - (p % width)) / width;
    if (y < topRow) topRow = y;
    bottomRow = y;
  }
  const outlineEnd = Math.min(total, (topRow + Math.ceil((bottomRow - topRow + 1) * 0.75)) * width);
  let outline = 0, faint = 0;
  for (let p = 0; p < outlineEnd; p++) {
    if (cleaned[p] !== PRODUCT || !touchesWhite(cleaned, p)) continue;
    outline++;
    // Darkest product pixel within two pixels: JPEG blends the outline
    // itself with white, the real edge shows a pixel or two inwards.
    const x = p % width, y = (p - x) / width;
    let darkest = 255;
    for (let dy = -2; dy <= 2; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= height) continue;
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx;
        if (xx < 0 || xx >= width) continue;
        const q = yy * width + xx;
        if (cleaned[q] === PRODUCT) { const v = minChannel(data, q * 4); if (v < darkest) darkest = v; }
      }
    }
    if (level - darkest < FAINT_EDGE) faint++;
  }
  const faintOutline = outline ? faint / outline : 0;

  dropStrayBlobs(eroded, lum, width, height, level);

  // Alpha of the product: opaque inside, partial on the outline.
  const alpha = new Uint8ClampedArray(total);
  let count = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  const ref = level || 255;
  for (let p = 0; p < total; p++) {
    if (eroded[p] !== PRODUCT) continue;
    const x = p % width, y = (p - x) / width;
    let a = 255;
    if (touchesOut(eroded, p)) {
      const d = ref - minChannel(data, p * 4);
      a = d >= EDGE_SOFT ? 255 : Math.max(80, Math.round(80 + (175 * d) / EDGE_SOFT));
    }
    alpha[p] = a;
    count++;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  // Feather: average with the 4 neighbours on the outline only, so the edge
  // is soft over about one pixel and the inside stays opaque.
  const feathered = alpha.slice();
  for (let p = 0; p < total; p++) {
    if (!alpha[p] || !touchesOut(eroded, p)) continue;
    const x = p % width;
    let s = alpha[p] * 2, n = 2;
    if (x > 0) { s += alpha[p - 1]; n++; }
    if (x < width - 1) { s += alpha[p + 1]; n++; }
    if (p >= width) { s += alpha[p - width]; n++; }
    if (p < total - width) { s += alpha[p + width]; n++; }
    feathered[p] = Math.min(alpha[p], Math.round(s / n));
  }

  const coverage = count / total;
  const bbox = count
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : { x: 0, y: 0, width: 0, height: 0 };
  const touchesBorder = longestBorderRun(eroded, width, height) > 0.15 * Math.min(width, height);

  // Pale background inside the product's box (top 80%, above the floor):
  // pixels the growth took that are not the background's own white. In a
  // clean studio shot the background seen around and through the product is
  // the plain white; a large pale area there means a light part of the
  // product (a white housing, a light steel panel) was taken for background.
  let pale = 0;
  if (count) {
    const paleEnd = bbox.y + Math.floor(bbox.height * 0.8);
    for (let y = bbox.y; y < paleEnd; y++) {
      for (let x = bbox.x; x < bbox.x + bbox.width; x++) {
        const p = y * width + x;
        if (eroded[p] !== PRODUCT && minChannel(data, p * 4) < level - 3) pale++;
      }
    }
  }
  const paleInside = count ? pale / (bbox.width * bbox.height) : 0;

  let borderOut = 0, borderTotal = 0;
  for (let x = 0; x < width; x++) { borderTotal += 2; if (cls[x]) borderOut++; if (cls[(height - 1) * width + x]) borderOut++; }
  for (let y = 1; y < height - 1; y++) { borderTotal += 2; if (cls[y * width]) borderOut++; if (cls[y * width + width - 1]) borderOut++; }

  let reason: CutoutReason | null = null;
  // A product filling a white frame leaves little white ring either: say
  // which it is when the frame edge itself is white.
  if (!level) reason = 'background_not_white';
  else if (coverage > 0.9) reason = 'product_fills_frame';
  else if (borderOut < borderTotal * 0.85 || measureBorderWhite(img) < PLAIN_BORDER_WHITE) reason = 'background_not_white';
  else if (coverage < 0.04) reason = 'product_too_small';
  else if (touchesBorder) reason = 'touches_border';
  else if (faintOutline > FAINT_OUTLINE_MAX) reason = 'faint_outline';
  else if (paleInside > PALE_INSIDE_MAX) reason = 'light_parts_lost';

  // Trim to the product plus a margin.
  const margin = count ? Math.max(2, Math.round(Math.max(bbox.width, bbox.height) * marginShare)) : 0;
  const cx0 = Math.max(0, bbox.x - margin), cy0 = Math.max(0, bbox.y - margin);
  const cx1 = count ? Math.min(width, bbox.x + bbox.width + margin) : 0;
  const cy1 = count ? Math.min(height, bbox.y + bbox.height + margin) : 0;
  const ow = Math.max(0, cx1 - cx0), oh = Math.max(0, cy1 - cy0);
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const p = (cy0 + y) * width + cx0 + x;
      const o = (y * ow + x) * 4;
      if (eroded[p] === PRODUCT) {
        const a = feathered[p];
        const i = p * 4;
        if (a === 255) {
          out[o] = data[i]; out[o + 1] = data[i + 1]; out[o + 2] = data[i + 2];
        } else {
          // The pixel is product colour F blended with the white: C = kF + (1-k)W.
          const k = a / 255, w = (1 - k) * ref;
          out[o] = (data[i] - w) / k; out[o + 1] = (data[i + 1] - w) / k; out[o + 2] = (data[i + 2] - w) / k;
        }
        out[o + 3] = a;
      } else if (keepShadows && cls[p] === SHADOW) {
        // Black as see-through as the shadow was light: over white it gives
        // back the original grey, over a dark backdrop a faint shade.
        const edge = Math.min(x, y, ow - 1 - x, oh - 1 - y);
        const fade = Math.min(1, edge / margin);
        out[o + 3] = Math.max(0, Math.round((ref - lum[p]) * fade));
      }
    }
  }
  if (!reason && Math.max(ow, oh) < minSide) reason = 'result_too_small';

  return {
    image: { width: ow, height: oh, data: out },
    bbox,
    coverage: Math.round(coverage * 10000) / 10000,
    touchesBorder,
    faintOutline: Math.round(faintOutline * 1000) / 1000,
    holes,
    paleInside: Math.round(paleInside * 1000) / 1000,
    ok: reason === null,
    reason,
  };
}

/**
 * Background seen through the product (between the legs of a trolley,
 * under a work table) is enclosed, so the border flood never reaches it.
 * Such a hole is opened when it is the background's own white almost
 * everywhere (HOLE_EXACT_SHARE of its pixels within 2 levels of the
 * measured background) and not tiny. White parts of the product are shaded
 * (a panel, a housing) and fail the first test; specular highlights are
 * small. Returns how many holes were opened.
 */
function openSeeThroughHoles(
  cls: Uint8Array, white: Uint8Array, data: Rgba['data'], width: number, height: number, level: number, stack: Int32Array,
): number {
  const total = width * height;
  const seen = new Uint8Array(total);
  const exactMin = level - 2;
  let opened = 0;
  for (let start = 0; start < total; start++) {
    if (seen[start] || cls[start] !== PRODUCT || !white[start]) continue;
    const pixels: number[] = [];
    let top = 0, exact = 0;
    seen[start] = 1; stack[top++] = start;
    while (top > 0) {
      const p = stack[--top];
      pixels.push(p);
      if (minChannel(data, p * 4) >= exactMin) exact++;
      const x = p % width;
      if (x > 0 && !seen[p - 1] && cls[p - 1] === PRODUCT && white[p - 1]) { seen[p - 1] = 1; stack[top++] = p - 1; }
      if (x < width - 1 && !seen[p + 1] && cls[p + 1] === PRODUCT && white[p + 1]) { seen[p + 1] = 1; stack[top++] = p + 1; }
      if (p >= width && !seen[p - width] && cls[p - width] === PRODUCT && white[p - width]) { seen[p - width] = 1; stack[top++] = p - width; }
      if (p < total - width && !seen[p + width] && cls[p + width] === PRODUCT && white[p + width]) { seen[p + width] = 1; stack[top++] = p + width; }
    }
    if (pixels.length >= total * HOLE_MIN_SHARE && exact >= pixels.length * HOLE_EXACT_SHARE) {
      for (const p of pixels) cls[p] = BACKGROUND;
      opened++;
    }
  }
  return opened;
}

/**
 * Drop loose bits of "product" that are not the product: specks of JPEG
 * noise, and pale blobs (floor reflections, the light part of a shadow cut
 * off from the rest) that are clearly smaller than the main piece. A second
 * real piece (a mixer next to its jug) is darker and is kept.
 */
function dropStrayBlobs(cls: Uint8Array, lum: Uint8Array, width: number, height: number, level: number) {
  const total = width * height;
  const label = new Int32Array(total);
  const stack = new Int32Array(total);
  const areas: number[] = [0], sums: number[] = [0];
  let next = 0;
  for (let start = 0; start < total; start++) {
    if (cls[start] !== PRODUCT || label[start]) continue;
    next++;
    let area = 0, sum = 0, top = 0;
    label[start] = next; stack[top++] = start;
    while (top > 0) {
      const p = stack[--top];
      area++; sum += lum[p];
      const x = p % width;
      if (x > 0 && cls[p - 1] === PRODUCT && !label[p - 1]) { label[p - 1] = next; stack[top++] = p - 1; }
      if (x < width - 1 && cls[p + 1] === PRODUCT && !label[p + 1]) { label[p + 1] = next; stack[top++] = p + 1; }
      if (p >= width && cls[p - width] === PRODUCT && !label[p - width]) { label[p - width] = next; stack[top++] = p - width; }
      if (p < total - width && cls[p + width] === PRODUCT && !label[p + width]) { label[p + width] = next; stack[top++] = p + width; }
    }
    areas.push(area); sums.push(sum);
  }
  if (next <= 1) return;
  const largest = Math.max(...areas);
  const drop = new Uint8Array(next + 1);
  for (let k = 1; k <= next; k++) {
    const pale = sums[k] / areas[k] >= level - 30;
    if (areas[k] < total * 0.001 || (pale && areas[k] < largest * 0.5)) drop[k] = 1;
  }
  for (let p = 0; p < total; p++) if (label[p] && drop[label[p]]) cls[p] = BACKGROUND;
}

/** Longest run of product pixels along any of the four edges of the frame. */
function longestBorderRun(cls: Uint8Array, width: number, height: number): number {
  let best = 0;
  const scan = (start: number, step: number, length: number) => {
    let run = 0;
    for (let k = 0, p = start; k < length; k++, p += step) {
      if (cls[p] === PRODUCT) { run++; if (run > best) best = run; } else run = 0;
    }
  };
  scan(0, 1, width);
  scan((height - 1) * width, 1, width);
  scan(0, width, height);
  scan(width - 1, width, height);
  return best;
}

/**
 * Width and height from the file header, without decoding: JPEG, PNG, GIF,
 * WebP. Classification runs on a thumbnail, but the queue needs the real
 * size of the stored file. Null for anything else or a damaged header.
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number; format: 'jpeg' | 'png' | 'gif' | 'webp' } | null {
  const n = bytes.length;
  const u16be = (i: number) => (bytes[i] << 8) | bytes[i + 1];
  const u16le = (i: number) => bytes[i] | (bytes[i + 1] << 8);
  const u32be = (i: number) => ((bytes[i] << 24) >>> 0) + (bytes[i + 1] << 16) + (bytes[i + 2] << 8) + bytes[i + 3];
  if (n >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return sized(u32be(16), u32be(20), 'png');
  }
  if (n >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return sized(u16le(6), u16le(8), 'gif');
  }
  if (n >= 30 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X') return sized(1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)), 'webp');
    if (chunk === 'VP8 ') return sized(u16le(26) & 0x3fff, u16le(28) & 0x3fff, 'webp');
    if (chunk === 'VP8L') {
      const b0 = bytes[21], b1 = bytes[22], b2 = bytes[23], b3 = bytes[24];
      return sized(1 + (((b1 & 0x3f) << 8) | b0), 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)), 'webp');
    }
    return null;
  }
  if (n >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < n) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const marker = bytes[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const length = u16be(i + 2);
      // Start-of-frame markers (baseline, progressive, …) carry the size;
      // C4 (Huffman), C8 and CC (arithmetic tables) do not.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return sized(u16be(i + 7), u16be(i + 5), 'jpeg');
      }
      if (length < 2) return null;
      i += 2 + length;
    }
  }
  return null;
}

function sized<F extends 'jpeg' | 'png' | 'gif' | 'webp'>(width: number, height: number, format: F) {
  return width > 0 && height > 0 ? { width, height, format } : null;
}
