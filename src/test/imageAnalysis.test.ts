import { describe, expect, it } from 'vitest';
import {
  backgroundLevel, classifyDetails, classifyImage, cutoutFromWhite, downscale, imageSize, measureBorderWhite,
  type Rgba, sharpnessScore, SHARPNESS_MIN,
} from '../../supabase/functions/_shared/imageAnalysis';

// The pixel side of the image automation (n8n posters): is a photo a plain
// product shot, is it sharp, and the cut-out with the white background made
// transparent. Synthetic images stand in for real photos.

type RGB = [number, number, number];

function canvas(width: number, height: number, fill: RGB): Rgba {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0]; data[i + 1] = fill[1]; data[i + 2] = fill[2]; data[i + 3] = 255;
  }
  return { width, height, data };
}

function rect(img: Rgba, x0: number, y0: number, w: number, h: number, color: RGB) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = color[0]; img.data[i + 1] = color[1]; img.data[i + 2] = color[2];
    }
  }
}

function pixel(img: Rgba, x: number, y: number) {
  const i = (y * img.width + x) * 4;
  return Array.from(img.data.slice(i, i + 4));
}

/** A grey "product" with a darker outline and some texture, on white. */
function productShot(width = 400, height = 400, background: RGB = [255, 255, 255]): Rgba {
  const img = canvas(width, height, background);
  rect(img, 100, 80, 200, 240, [60, 60, 60]); // outline
  rect(img, 103, 83, 194, 234, [150, 152, 155]); // steel
  for (let y = 100; y < 300; y += 12) rect(img, 120, y, 160, 3, [90, 90, 95]); // vents
  return img;
}

describe('downscale and border measure', () => {
  it('keeps small images and averages big ones down to the long side', () => {
    const img = canvas(100, 50, [10, 20, 30]);
    expect(downscale(img, 200)).toBe(img);
    const half = downscale(canvas(1000, 500, [200, 100, 50]), 256);
    expect([half.width, half.height]).toEqual([256, 128]);
    expect(pixel(half, 10, 10)).toEqual([200, 100, 50, 255]);
  });

  it('measures the share of white in a ring about 6% wide', () => {
    expect(measureBorderWhite(productShot())).toBe(1);
    const framed = productShot();
    rect(framed, 0, 0, 400, 24, [20, 20, 20]); // a dark band across the top ring
    const share = measureBorderWhite(framed);
    expect(share).toBeGreaterThan(0.6);
    expect(share).toBeLessThan(0.85);
    expect(measureBorderWhite(canvas(300, 300, [30, 30, 40]))).toBe(0);
  });
});

describe('classifyImage', () => {
  it('a lone product on white is plain', () => {
    expect(classifyImage(productShot())).toBe('plain');
    expect(classifyImage(productShot(1200, 1200))).toBe('plain');
  });

  it('a dark designed portrait frame is a poster', () => {
    const poster = canvas(960, 1200, [25, 25, 30]);
    rect(poster, 200, 300, 560, 600, [180, 180, 185]);
    rect(poster, 100, 60, 760, 80, [245, 196, 0]);
    expect(classifyImage(poster)).toBe('poster');
  });

  it('a white poster with a coloured band and blocks of text is not plain', () => {
    const poster = canvas(960, 1200, [255, 255, 255]);
    rect(poster, 0, 0, 960, 14, [190, 10, 20]); // red band along the top edge
    for (const y of [60, 170, 250, 330]) rect(poster, 60, y, 500, 40, [20, 20, 20]); // title lines
    rect(poster, 60, 420, 400, 500, [150, 150, 150]); // product
    for (const y of [960, 1040]) rect(poster, 60, y, 800, 50, [235, 235, 235]); // spec cards
    const details = classifyDetails(poster);
    expect(details.edgeBand).toBe(true);
    expect(details.kind).toBe('poster');
  });

  it('anything unclear is other: a photo in a room, a landscape dark image, an empty page', () => {
    expect(classifyImage(canvas(800, 600, [120, 90, 60]))).toBe('other');
    expect(classifyImage(canvas(1200, 800, [20, 20, 20]))).toBe('other');
    expect(classifyImage(canvas(500, 500, [255, 255, 255]))).toBe('other');
    // Stacked blocks on white without a frame: not a lone product, not clearly a poster.
    const sheet = canvas(800, 800, [255, 255, 255]);
    for (const y of [100, 300, 500]) rect(sheet, 100, y, 600, 120, [90, 90, 90]);
    expect(classifyImage(sheet)).toBe('other');
  });
});

describe('sharpnessScore', () => {
  it('scores a crisp product above the threshold and a blown-up copy below', () => {
    const sharp = productShot(800, 800);
    // Shrink to a quarter then blow back up with a soft (bilinear) resize.
    const small = downscale(sharp, 200);
    const soft = canvas(800, 800, [255, 255, 255]);
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 800; x++) {
        const sx = Math.min(199, Math.max(0, (x + 0.5) / 4 - 0.5)), sy = Math.min(199, Math.max(0, (y + 0.5) / 4 - 0.5));
        const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(199, x0 + 1), y1 = Math.min(199, y0 + 1);
        const fx = sx - x0, fy = sy - y0;
        for (let c = 0; c < 3; c++) {
          const v = (small.data[(y0 * 200 + x0) * 4 + c] * (1 - fx) + small.data[(y0 * 200 + x1) * 4 + c] * fx) * (1 - fy)
            + (small.data[(y1 * 200 + x0) * 4 + c] * (1 - fx) + small.data[(y1 * 200 + x1) * 4 + c] * fx) * fy;
          soft.data[(y * 800 + x) * 4 + c] = v;
        }
      }
    }
    expect(sharpnessScore(sharp)).toBeGreaterThan(SHARPNESS_MIN);
    expect(sharpnessScore(soft)).toBeLessThan(SHARPNESS_MIN);
  });

  it('is 0 without any edge', () => {
    expect(sharpnessScore(canvas(300, 300, [255, 255, 255]))).toBe(0);
  });
});

describe('cutoutFromWhite', () => {
  it('cuts a grey box out of a white frame, trimmed with a margin', () => {
    const result = cutoutFromWhite(productShot(), { minSide: 100 });
    expect(result.ok).toBe(true);
    expect(result.reason).toBeNull();
    // Product box after the one-pixel erosion.
    expect(result.bbox).toEqual({ x: 101, y: 81, width: 198, height: 238 });
    expect(result.coverage).toBeGreaterThan(0.25);
    expect(result.coverage).toBeLessThan(0.32);
    const { image } = result;
    // 3% margin of the larger side all round.
    expect([image.width, image.height]).toEqual([198 + 14, 238 + 14]);
    expect(pixel(image, 0, 0)[3]).toBe(0); // margin: transparent
    expect(pixel(image, image.width >> 1, image.height >> 1)).toEqual([150, 152, 155, 255]); // inside: untouched
    // The outline keeps a dark, opaque edge (no white fringe).
    const edge = pixel(image, 7, image.height >> 1);
    expect(edge[3]).toBeGreaterThan(0);
    expect(edge[0]).toBeLessThan(100);
  });

  it('keeps white areas inside the product', () => {
    const img = productShot();
    rect(img, 150, 150, 100, 40, [255, 255, 255]); // a white label on the steel, fully enclosed
    for (let y = 150; y < 190; y++) for (let x = 150; x < 250; x++) {
      // A label is a printed surface: shaded, not the background's exact white.
      const i = (y * 400 + x) * 4;
      const v = 244 + ((x + y) % 9);
      img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v;
    }
    const result = cutoutFromWhite(img, { minSide: 100 });
    expect(result.ok).toBe(true);
    expect(result.holes).toBe(0);
    const at = pixel(result.image, 200 - 101 + 7, 170 - 81 + 7);
    expect(at[3]).toBe(255);
  });

  it('opens large enclosed areas of the background\'s exact white (seen between legs)', () => {
    const img = canvas(400, 400, [255, 255, 255]);
    rect(img, 80, 80, 240, 40, [120, 120, 125]); // table top
    rect(img, 80, 280, 240, 20, [120, 120, 125]); // shelf
    rect(img, 80, 120, 12, 160, [70, 70, 70]); // legs
    rect(img, 308, 120, 12, 160, [70, 70, 70]);
    const result = cutoutFromWhite(img, { minSide: 100 });
    expect(result.holes).toBe(1);
    // Between the legs, above the shelf: transparent.
    expect(pixel(result.image, 200 - result.bbox.x + 7, 200 - result.bbox.y + 7)[3]).toBe(0);
  });

  it('accepts an off-white studio background', () => {
    const result = cutoutFromWhite(productShot(400, 400, [244, 244, 242]), { minSide: 100 });
    expect(backgroundLevel(productShot(400, 400, [244, 244, 242]))).toBe(242);
    expect(result.ok).toBe(true);
    expect(result.bbox.width).toBe(198);
  });

  it('turns a soft grey floor shadow into a see-through shade instead of a grey slab', () => {
    const img = productShot();
    // Soft shadow under the product: a smooth gradient from white to light grey.
    for (let y = 320; y < 345; y++) {
      for (let x = 90; x < 310; x++) {
        const v = 255 - Math.round(20 * (1 - Math.abs(y - 322) / 23));
        rect(img, x, y, 1, 1, [v, v, v]);
      }
    }
    const result = cutoutFromWhite(img, { minSide: 100 });
    expect(result.ok).toBe(true);
    // The shadow is not part of the product box (a row may stick to the outline).
    expect(result.bbox.height).toBeLessThanOrEqual(240);
    const shade = pixel(result.image, 100, result.image.height - 5);
    expect(shade[0]).toBe(0); // black…
    expect(shade[3]).toBeLessThan(40); // …and mostly see-through
  });

  it('refuses a product touching the frame (cropped photo)', () => {
    const img = canvas(400, 400, [255, 255, 255]);
    rect(img, 100, 150, 200, 250, [120, 120, 120]); // runs off the bottom edge
    const result = cutoutFromWhite(img, { minSide: 100 });
    expect(result.touchesBorder).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe('touches_border');
  });

  it('refuses a white product on white (it would come out with parts missing)', () => {
    const img = canvas(400, 400, [255, 255, 255]);
    // White housing shaded like a real one (lighter at the top, no outline),
    // standing on a dark base.
    for (let y = 100; y < 250; y++) rect(img, 100, y, 200, 1, [254 - Math.round((y - 100) / 8), 254 - Math.round((y - 100) / 8), 254 - Math.round((y - 100) / 8)]);
    rect(img, 100, 250, 200, 50, [90, 90, 90]);
    const result = cutoutFromWhite(img, { minSide: 50 });
    expect(result.ok).toBe(false);
    expect(['faint_outline', 'light_parts_lost']).toContain(result.reason);
  });

  it('refuses a dark poster, a tiny product, a product filling the frame, a small result', () => {
    const poster = canvas(400, 500, [25, 25, 30]);
    rect(poster, 100, 100, 200, 250, [180, 180, 180]);
    expect(cutoutFromWhite(poster).reason).toBe('background_not_white');

    const tiny = canvas(400, 400, [255, 255, 255]);
    rect(tiny, 190, 190, 20, 20, [80, 80, 80]);
    expect(cutoutFromWhite(tiny, { minSide: 10 }).reason).toBe('product_too_small');

    const full = canvas(400, 400, [255, 255, 255]);
    rect(full, 8, 8, 384, 384, [80, 80, 80]);
    expect(cutoutFromWhite(full, { minSide: 10 }).reason).toBe('product_fills_frame');

    expect(cutoutFromWhite(productShot(), { minSide: 600 }).reason).toBe('result_too_small');
  });

  it('runs in one pass on a 900 px image quickly', () => {
    const img = productShot(900, 900);
    const started = performance.now();
    cutoutFromWhite(img);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('imageSize', () => {
  it('reads JPEG, PNG, GIF and WebP headers without decoding', () => {
    const png = new Uint8Array(32);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0x38, 0, 0, 0x05, 0x46]);
    expect(imageSize(png)).toEqual({ width: 1080, height: 1350, format: 'png' });

    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x03, 0x58, 0x02]);
    expect(imageSize(gif)).toEqual({ width: 800, height: 600, format: 'gif' });

    // JPEG: SOI, an APP0 segment, then SOF0 with height 1350 and width 1080.
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x05, 0x46, 0x04, 0x38, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(imageSize(jpeg)).toEqual({ width: 1080, height: 1350, format: 'jpeg' });

    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58]);
    webp.set([0x1f, 0x03, 0x00, 0x57, 0x02, 0x00], 24); // 800 x 600, stored minus one
    expect(imageSize(webp)).toEqual({ width: 800, height: 600, format: 'webp' });

    expect(imageSize(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(imageSize(new TextEncoder().encode('<html>not an image</html>'))).toBeNull();
  });
});
