// Image codec and text rendering for image-automation, on imagescript
// (pure WASM, runs on Supabase Edge). Everything else about pixels is in
// ../_shared/imageAnalysis.ts and ../_shared/posterLayout.ts, which work on
// plain RGBA buffers.

import { decode, Image } from "https://deno.land/x/imagescript@1.3.0/mod.ts";
// The font engine imagescript's Image.renderText uses. Used directly so the
// font file is parsed once per worker instead of on every line of text
// (about 75 ms each time for a bold sans).
import { Font, Layout } from "https://deno.land/x/imagescript@1.3.0/utils/wasm/font.js";
import type { Rgba } from "../_shared/imageAnalysis.ts";
import {
  blankCanvas, blit, type Canvas, type Color, layoutOverlay, paintRect, type PosterOverlayLayout,
} from "../_shared/posterLayout.ts";
import type { PosterCopy } from "../_shared/productCopy.ts";

/** Decode JPEG, PNG, GIF (first frame) or TIFF into RGBA. Throws on anything else. */
export async function decodeImage(bytes: Uint8Array): Promise<Rgba> {
  const decoded = await decode(bytes, true);
  const image = decoded instanceof Image ? decoded : (decoded as unknown as Image[])[0];
  if (!image || !image.width) throw new Error("undecodable");
  return { width: image.width, height: image.height, data: image.bitmap };
}

function toImage(rgba: Rgba): Image {
  const image = new Image(rgba.width, rgba.height);
  image.bitmap.set(rgba.data);
  return image;
}

/**
 * PNG with alpha. Level 1 (fastest deflate): the edge CPU budget matters
 * more than a few hundred kilobytes, and n8n re-encodes the final poster.
 */
export async function encodePng(rgba: Rgba, level = 1): Promise<Uint8Array> {
  return await toImage(rgba).encode(level);
}

/** JPEG; transparent pixels are flattened on white first, like the app does. */
export async function encodeJpeg(rgba: Rgba, quality = 86): Promise<Uint8Array> {
  const flat = new Uint8ClampedArray(rgba.data.length);
  for (let i = 0; i < flat.length; i += 4) {
    const a = rgba.data[i + 3] / 255;
    flat[i] = rgba.data[i] * a + 255 * (1 - a);
    flat[i + 1] = rgba.data[i + 1] * a + 255 * (1 - a);
    flat[i + 2] = rgba.data[i + 2] * a + 255 * (1 - a);
    flat[i + 3] = 255;
  }
  return await toImage({ width: rgba.width, height: rgba.height, data: flat }).encodeJPEG(quality);
}

/** A parsed TTF/OTF font: measures and draws single lines of text. */
export class PosterFont {
  private font: Font;
  private advances = new Map<string, number>();

  constructor(bytes: Uint8Array) {
    // The size given here is only a default; every call passes its own.
    this.font = new Font(64, bytes);
  }

  /** Width of text at sizePx: sum of the glyph advances (no kerning). */
  measure = (text: string, sizePx: number): number => {
    let width = 0;
    for (const char of text) {
      let advance = this.advances.get(char);
      if (advance === undefined) {
        // Advances scale linearly with size: measure each character once.
        advance = this.font.metrics(char, 100).advance_width as number;
        this.advances.set(char, advance);
      }
      width += (advance * sizePx) / 100;
    }
    return width;
  };

  /** One line of text in its colour, on a transparent background. */
  render(text: string, sizePx: number, color: Color): Canvas {
    const layout = new Layout();
    try {
      layout.reset({
        max_width: Infinity, max_height: Infinity, wrap_style: "word",
        vertical_align: "left", horizontal_align: "top", wrap_hard_breaks: true,
      });
      layout.append(this.font, text, { scale: sizePx });
      const frame = layout.rasterize(color[0], color[1], color[2]);
      const data = new Uint8ClampedArray(frame.buffer);
      if (color[3] < 255) for (let i = 3; i < data.length; i += 4) data[i] = (data[i] * color[3]) / 255;
      return { width: frame.width, height: frame.height, data };
    } finally {
      layout.free();
    }
  }
}

/** The transparent 1080 x 1350 text layer of a poster. */
export function renderOverlay(copy: PosterCopy, font: PosterFont): { canvas: Canvas; layout: PosterOverlayLayout } {
  const layout = layoutOverlay(copy, font.measure);
  const canvas = blankCanvas(layout.width, layout.height);
  for (const rect of layout.rects) paintRect(canvas, rect);
  for (const run of layout.texts) {
    if (!run.text.trim()) continue;
    const glyphs = font.render(run.text, run.size, run.color);
    // The rendered line box is centred on the run's line: same font, same
    // size, same box, so lines of one size sit on one baseline.
    blit(canvas, glyphs, run.x, run.centerY - glyphs.height / 2);
  }
  return { canvas, layout };
}
