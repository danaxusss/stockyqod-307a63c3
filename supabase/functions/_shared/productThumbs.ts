// Small copies ("thumbnails") of the product photos stored in the
// product-photos bucket, kept next to each photo at a predictable path:
//   <company>/primary/ABC-1733-1a2b3c4d.jpg  →  <company>/primary/ABC-1733-1a2b3c4d.thumb.jpg
// Product cards, lists, quote lines and PDFs show the thumbnail (about
// 30-60 KB) instead of the photo itself (a 1080 x 1350 poster is 300-600 KB),
// with no image-transformation service to pay for. The app
// (src/utils/productImages.ts) and the image-automation function both write
// them with this rule, and the app finds them with it. JPEG on both sides:
// imagescript (the edge function's codec) cannot encode WebP, and Safari's
// canvas cannot either.

export const THUMB_SUFFIX = ".thumb.jpg";
/** Longest side of a thumbnail, in pixels: sharp in a card about 240 px wide on a 2x screen. */
export const THUMB_MAX_SIDE = 480;
/** JPEG quality of a thumbnail, 0-100 (the browser canvas takes 0.75 for the same). */
export const THUMB_JPEG_QUALITY = 75;

export function isThumbPath(path: string): boolean {
  return path.toLowerCase().endsWith(THUMB_SUFFIX);
}

/** Storage path of the thumbnail of the photo at `path` (itself for a thumbnail). */
export function thumbPathFor(path: string): string {
  if (isThumbPath(path)) return path;
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  return `${dot > slash ? path.slice(0, dot) : path}${THUMB_SUFFIX}`;
}

/**
 * Whether a stored photo gets a thumbnail: a storage path (bundled catalogue
 * files have no "/" and are small already), in a format the edge decoder
 * reads (JPEG, PNG, GIF), not a thumbnail itself, not a site asset (fonts).
 * The SQL queue of the backfill (image_automation_thumbnail_queue) applies
 * the same rule.
 */
export function wantsThumb(path: string): boolean {
  return path.includes("/") && !path.startsWith("_assets/") && !isThumbPath(path) && /\.(jpe?g|png|gif)$/i.test(path);
}
