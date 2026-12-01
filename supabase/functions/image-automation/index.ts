// Image automation for the n8n server: gives products a branded poster as
// their main image, unattended.
//
//   poster lane  plain photo (product alone on white) → n8n asks for the
//                cut-out and the text layer, stacks backdrop + cut-out +
//                text, and sends the finished JPEG back (attach).
//   search lane  no image, or a plain photo too small → web search, n8n's
//                vision model picks a candidate, ingest_photo stores it as
//                the plain primary photo; the poster lane picks it up later.
//
// No person approves anything, so every change is journaled with the
// previous image (product_image_jobs, see
// 20261201120000_image_automation.sql), a product is only changed if its
// image is still the one n8n worked from, and nothing is deleted from
// storage: undoing is setting products.image back to prev_image.
//
// Called by a server, not the browser: verify_jwt is off for this function
// (supabase/config.toml) and every request must carry the shared secret
// IMAGE_AUTOMATION_KEY in the x-automation-key header. Answers are for a
// program: { ok: false, error: "<code>", message: "<English>" } on errors.
//
// CPU: Supabase Edge allows about 2 s of CPU per request. Pixel work runs on
// images shrunk to at most 1000 px (classification on 256 px thumbnails),
// one image per request except classify and thumbnails, which stop early
// when their time budget is spent.
//
// Every photo stored here also gets its thumbnail, a 480 px JPEG next to it
// (../_shared/productThumbs.ts) that product cards and lists show; the
// "thumbnails" action makes the missing ones for photos stored before.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { decode as decodeBase64, encode as encodeBase64 } from "https://deno.land/std@0.168.0/encoding/base64.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { clientIp, guard, json, rateLimit, timingSafeEqual } from "../_shared/security.ts";
import { downloadErrorMessage, fetchPublicFile, isPublicHttpUrl, searchProvider, searchWithFallback, text } from "../_shared/webSearch.ts";
import { searchBrave, searchSerper } from "../_shared/imageSearch.ts";
import {
  CLASSIFY_SIDE, classifyDetails, cutoutFromWhite, downscale, imageSize, measureBorderWhite, type Rgba,
  sharpnessScore, SHARPNESS_MIN,
} from "../_shared/imageAnalysis.ts";
import { posterCopy, rankCandidates, searchQuery } from "../_shared/productCopy.ts";
import { fileStem, matchFileName } from "../_shared/fileMatch.ts";
import { placeCutout, POSTER_HEIGHT, POSTER_WIDTH, PRODUCT_ZONE } from "../_shared/posterLayout.ts";
import { decodeImage, encodeJpeg, encodePng, PosterFont, renderOverlay } from "./codec.ts";
import { THUMB_JPEG_QUALITY, THUMB_MAX_SIDE, thumbPathFor } from "../_shared/productThumbs.ts";

const BUCKET = "product-photos";
const CREATED_BY = "Automatisation images";
const LANES = new Set(["poster", "search"]);
const MAX_SOURCE_BYTES = 15 * 1024 * 1024; // our own stored images
const MAX_WEB_BYTES = 10 * 1024 * 1024;
const MAX_ATTACH_BYTES = 3 * 1024 * 1024;
const MAX_DECODE_SIDE = 6000; // refuse to decode anything larger (CPU, memory)
const WORK_SIDE = 1000; // pixel work never runs on more than this
const STORED_PHOTO_SIDE = 1200; // same as the app's PRODUCT_IMAGE_MAX_DIMENSION
const CLASSIFY_BUDGET_MS = 1200;
const THUMBNAIL_BUDGET_MS = 1200;
// A poster larger than this is stored re-encoded (quality 86, like the app)
// when that makes it smaller; n8n's posters are 300-600 KB and kept as sent.
const KEEP_POSTER_BYTES = 1024 * 1024;
// Our files get a new name every time and are never rewritten in place:
// browsers may keep them a month instead of Supabase's default hour.
const CACHE_SECONDS = "2592000";
const REASON_RE = /^[a-z0-9_.:-]{1,80}$/;

type Product = { barcode: string; name: string | null; brand: string | null; series: string | null; image: string | null };

class Failure extends Error {
  constructor(public code: string, message: string, public status = 400, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

/** Base64 of a byte array (copied into a plain ArrayBuffer for std's encoder). */
function toBase64(bytes: Uint8Array): string {
  return encodeBase64(bytes.slice().buffer as ArrayBuffer);
}

/**
 * A positive whole number from a function secret, or the fallback. Lets the
 * paid-search and download caps be raised or lowered without a new deploy.
 */
function envLimit(name: string, fallback: number): number {
  const number = Math.floor(Number(Deno.env.get(name)));
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function intIn(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** Same file name rule as the app (src/utils/productImageBatch.ts storageSafeCode). */
function storageSafeCode(code: string): string {
  return code.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "produit";
}

/** products.image without "/" is a file bundled with the site; with "/" a storage path. */
function publicImageUrl(image: string | null): string | null {
  if (!image) return null;
  if (!image.includes("/")) {
    const site = (Deno.env.get("STOCKY_PUBLIC_URL") || "https://stocky.qodweb.com").replace(/\/+$/, "");
    return `${site}/catalogue-images/${encodeURIComponent(image)}`;
  }
  const base = Deno.env.get("SUPABASE_URL")!.replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${BUCKET}/${image.split("/").map(encodeURIComponent).join("/")}`;
}

async function loadProduct(db: SupabaseClient, barcode: string): Promise<Product> {
  if (!barcode) throw new Failure("missing_barcode", "barcode is required");
  const { data, error } = await db.from("products").select("barcode, name, brand, series, image").eq("barcode", barcode).maybeSingle();
  if (error) throw error;
  if (!data) throw new Failure("product_not_found", `No product with barcode ${barcode}`, 404);
  const image = typeof data.image === "string" && data.image.trim() ? data.image.trim() : null;
  return { ...data, image } as Product;
}

/** Download one of our own product images (storage or bundled file). */
async function loadOwnImage(db: SupabaseClient, image: string): Promise<Uint8Array> {
  if (image.includes("/")) {
    const { data, error } = await db.storage.from(BUCKET).download(image);
    if (error || !data) throw new Failure("image_unavailable", `Stored image ${image} could not be downloaded`, 404);
    if (data.size > MAX_SOURCE_BYTES) throw new Failure("image_too_large", "Stored image is larger than 15 MB", 422);
    return new Uint8Array(await data.arrayBuffer());
  }
  const response = await fetch(publicImageUrl(image)!, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Failure("image_unavailable", `Catalogue image ${image} answered HTTP ${response.status}`, response.status === 404 ? 404 : 502);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new Failure("image_too_large", "Catalogue image is larger than 15 MB", 422);
  return bytes;
}

/** Header check, then decode. Big or exotic files are refused before any pixel work. */
async function decodeChecked(bytes: Uint8Array): Promise<{ rgba: Rgba; width: number; height: number }> {
  const header = imageSize(bytes);
  if (!header) throw new Failure("unsupported_format", "Not a JPEG, PNG, GIF or WebP image", 422);
  if (header.format === "webp") throw new Failure("unsupported_format", "WebP images cannot be decoded here", 422);
  if (Math.max(header.width, header.height) > MAX_DECODE_SIDE) {
    throw new Failure("image_too_large", `Image is ${header.width}x${header.height}, more than ${MAX_DECODE_SIDE} px`, 422);
  }
  try {
    const rgba = await decodeImage(bytes);
    return { rgba, width: header.width, height: header.height };
  } catch {
    throw new Failure("undecodable", "The image could not be decoded", 422);
  }
}

type Measured = { width: number; height: number; border_white: number; sharpness: number; kind: string };

/** Size, white border, sharpness and kind, all from one decode. */
function measure(rgba: Rgba, width: number, height: number): Measured {
  const work = downscale(rgba, WORK_SIDE);
  const thumb = downscale(work, CLASSIFY_SIDE);
  const details = classifyDetails(thumb);
  return {
    width, height,
    border_white: Math.round(details.borderWhite * 1000) / 1000,
    sharpness: sharpnessScore(work),
    kind: details.kind,
  };
}

/** The thumbnail JPEG of a photo, from its pixels (any size: shrunk to THUMB_MAX_SIDE). */
async function thumbnailJpeg(rgba: Rgba): Promise<Uint8Array> {
  return await encodeJpeg(downscale(rgba, THUMB_MAX_SIDE), THUMB_JPEG_QUALITY);
}

/**
 * Store the thumbnail of the photo at `path`. Never overwrites: false when
 * one is there already (the backfill can be re-run safely).
 */
async function storeThumbnail(db: SupabaseClient, path: string, jpeg: Uint8Array): Promise<boolean> {
  const { error } = await db.storage.from(BUCKET).upload(thumbPathFor(path), jpeg, {
    upsert: false, contentType: "image/jpeg", cacheControl: CACHE_SECONDS,
  });
  if (!error) return true;
  if (/exist|duplicate/i.test(error.message)) return false;
  throw new Failure("upload_failed", `Thumbnail upload failed: ${error.message}`, 502);
}

async function saveMeta(db: SupabaseClient, image: string, meta: Measured) {
  const { error } = await db.from("product_image_meta").upsert({ image, ...meta, checked_at: new Date().toISOString() });
  if (error) throw error;
}

async function recordJob(db: SupabaseClient, job: {
  barcode: string; lane: string; status: "done" | "skipped" | "failed"; prev_image: string | null;
  new_image?: string | null; source_url?: string | null; reason?: string | null; details?: Record<string, unknown>;
}) {
  const { error } = await db.from("product_image_jobs").insert({ details: {}, ...job });
  if (error) throw error;
}

let companyCache: string | null = null;
/** The company the photos are filed under: env, else the one most photos already use. */
async function companyId(db: SupabaseClient): Promise<string> {
  const configured = Deno.env.get("IMAGE_AUTOMATION_COMPANY_ID");
  if (configured) return configured;
  if (companyCache) return companyCache;
  const { data, error } = await db.from("product_photos").select("company_id").not("company_id", "is", null).limit(1000);
  if (error) throw error;
  const counts = new Map<string, number>();
  for (const row of data || []) counts.set(row.company_id, (counts.get(row.company_id) || 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!best) throw new Failure("not_configured", "Set IMAGE_AUTOMATION_COMPANY_ID: no existing photo shows the company", 501);
  companyCache = best;
  return best;
}

function sameImage(current: string | null, expected: unknown): boolean {
  const wanted = typeof expected === "string" && expected.trim() ? expected.trim() : null;
  return current === wanted;
}

/**
 * Store a JPEG as the product's primary photo, the way the app does
 * (uploadPrimaryProductImage), but only if the product still has the image
 * n8n worked from. The previous photo, its file and rows are kept.
 */
async function storePrimary(db: SupabaseClient, args: {
  product: Product; lane: string; jpeg: Uint8Array; thumbnail: Uint8Array; expectPrev: string | null; meta: Measured;
  sourceUrl?: string | null; details?: Record<string, unknown>;
}) {
  const { product, lane, jpeg, expectPrev, meta } = args;
  const company = await companyId(db);
  const photoId = crypto.randomUUID();
  const path = `${company}/primary/${storageSafeCode(product.barcode)}-${Date.now()}-${photoId.slice(0, 8)}.jpg`;
  const fileName = `${storageSafeCode(product.barcode)}-${lane}.jpg`;

  const { error: uploadError } = await db.storage.from(BUCKET).upload(path, jpeg, { upsert: false, contentType: "image/jpeg", cacheControl: CACHE_SECONDS });
  if (uploadError) throw new Failure("upload_failed", `Storage upload failed: ${uploadError.message}`, 502);
  // Best effort: cards fall back to the photo itself, and the "thumbnails"
  // action makes a missing one later.
  await storeThumbnail(db, path, args.thumbnail).catch(error => console.warn(`thumbnail of ${path} not stored:`, (error as Error)?.message || error));

  // Undo our own half-done work (never anything that was there before).
  const rollback = async () => {
    await db.from("product_photo_products").delete().eq("photo_id", photoId);
    await db.from("product_photos").delete().eq("id", photoId);
    await db.storage.from(BUCKET).remove([path, thumbPathFor(path)]);
  };

  try {
    const { error: photoError } = await db.from("product_photos").insert({
      id: photoId, company_id: company, title: product.name || product.barcode, storage_path: path,
      file_name: fileName, file_size: jpeg.byteLength, created_by: CREATED_BY,
    });
    if (photoError) throw photoError;
    const { error: linkError } = await db.from("product_photo_products").insert({
      photo_id: photoId, barcode: product.barcode, product_name: product.name || product.barcode,
    });
    if (linkError) throw linkError;

    // Conditional update: only if the image is still the expected one.
    let update = db.from("products").update({ image: path }).eq("barcode", product.barcode);
    update = expectPrev === null ? update.or("image.is.null,image.eq.") : update.eq("image", expectPrev);
    const { data: updated, error: updateError } = await update.select("barcode");
    if (updateError) throw updateError;
    if (!updated?.length) {
      await rollback();
      await recordJob(db, {
        barcode: product.barcode, lane, status: "skipped", prev_image: expectPrev, source_url: args.sourceUrl ?? null,
        reason: "image_changed", details: { ...(args.details || {}), stage: "update" },
      });
      throw new Failure("image_changed", "The product image changed since it was read; nothing was replaced", 409);
    }
  } catch (error) {
    if (error instanceof Failure) throw error;
    await rollback().catch(() => undefined);
    throw error;
  }

  await saveMeta(db, path, meta);
  await recordJob(db, {
    barcode: product.barcode, lane, status: "done", prev_image: expectPrev, new_image: path,
    source_url: args.sourceUrl ?? null, details: args.details || {},
  });
  return { image: path, public_url: publicImageUrl(path) };
}

let fontCache: { url: string; font: PosterFont } | null = null;
async function posterFont(): Promise<PosterFont> {
  const base = Deno.env.get("SUPABASE_URL")!.replace(/\/+$/, "");
  const url = Deno.env.get("IMAGE_AUTOMATION_FONT_URL") || `${base}/storage/v1/object/public/${BUCKET}/_assets/fonts/poster-bold.ttf`;
  if (fontCache?.url === url) return fontCache.font;
  let bytes: Uint8Array;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status}`);
    }
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new Failure("font_missing", `Poster font could not be loaded from ${url} (${(error as Error).message})`, 503);
  }
  try {
    fontCache = { url, font: new PosterFont(bytes) };
  } catch {
    throw new Failure("font_missing", `The file at ${url} is not a usable TTF/OTF font`, 503);
  }
  return fontCache.font;
}

// ── Actions ─────────────────────────────────────────────────────────────

async function actionClassify(db: SupabaseClient, body: Record<string, unknown>) {
  const limit = intIn(body.limit, 1, 15, 8);
  const { data, error } = await db.rpc("image_automation_unclassified", { p_limit: limit });
  if (error) throw error;
  const started = performance.now();
  const done: Array<{ image: string; kind: string }> = [];
  const failed: Array<{ image: string; error: string }> = [];
  for (const row of (data || []) as Array<{ image: string }>) {
    if (performance.now() - started > CLASSIFY_BUDGET_MS) break;
    try {
      const bytes = await loadOwnImage(db, row.image);
      const { rgba, width, height } = await decodeChecked(bytes);
      const meta = measure(rgba, width, height);
      await saveMeta(db, row.image, meta);
      done.push({ image: row.image, kind: meta.kind });
    } catch (error) {
      // Missing or unreadable files are recorded as "other" so they leave
      // the queue (never touched automatically); network trouble is retried.
      const code = error instanceof Failure ? error.code : "error";
      if (["image_unavailable", "unsupported_format", "undecodable", "image_too_large"].includes(code)
        && !(error instanceof Failure && error.status >= 500)) {
        await saveMeta(db, row.image, { width: 0, height: 0, border_white: 0, sharpness: 0, kind: "other" });
      }
      failed.push({ image: row.image, error: code });
    }
  }
  const { data: counts } = await db.rpc("image_automation_counts");
  return { ok: true, done: done.length, items: done, failed, remaining: counts?.unclassified ?? null };
}

/**
 * Backfill: make the missing thumbnails of stored photos, a few per call.
 * The queue (image_automation_thumbnail_queue, SQL) lists photos in name
 * order that have no thumbnail yet; pass the answer's next_after as `after`
 * to the next call so that a photo that cannot be read is not tried again
 * and again. Stops early when its CPU budget is spent. Existing thumbnails
 * are never touched, so the whole run can be started over at any time.
 */
async function actionThumbnails(db: SupabaseClient, body: Record<string, unknown>) {
  const limit = intIn(body.limit, 1, 10, 4);
  const after = typeof body.after === "string" && body.after ? text(body.after, 500) : null;
  const { data, error } = await db.rpc("image_automation_thumbnail_queue", { p_after: after, p_limit: limit });
  if (error) throw error;
  const rows = (data || []) as Array<{ image: string }>;
  const started = performance.now();
  const done: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ image: string; error: string }> = [];
  let nextAfter = after;
  for (const row of rows) {
    if (performance.now() - started > THUMBNAIL_BUDGET_MS) break;
    try {
      const { rgba } = await decodeChecked(await loadOwnImage(db, row.image));
      if (await storeThumbnail(db, row.image, await thumbnailJpeg(rgba))) done.push(row.image);
      else skipped.push(row.image);
    } catch (error) {
      failed.push({ image: row.image, error: error instanceof Failure ? error.code : "error" });
    }
    nextAfter = row.image;
  }
  // Photos still without a thumbnail after next_after: 0 ends the run.
  const { data: remaining } = await db.rpc("image_automation_thumbnail_remaining", { p_after: nextAfter });
  const left = typeof remaining === "number" ? remaining : null;
  return {
    ok: true, done: done.length, skipped: skipped.length, failed, next_after: nextAfter,
    remaining: left, finished: rows.length === 0 || left === 0,
  };
}

async function actionNext(db: SupabaseClient, body: Record<string, unknown>) {
  const lane = text(body.lane, 20);
  if (!LANES.has(lane)) throw new Failure("invalid_lane", "lane must be 'poster' or 'search'");
  const category = typeof body.category === "string" ? text(body.category, 40) : "equipment";
  const { data, error } = await db.rpc("image_automation_next", {
    p_lane: lane,
    p_limit: intIn(body.limit, 1, 10, 10),
    p_category: category,
    p_min_side: intIn(body.min_side, 100, 4000, 800),
  });
  if (error) throw error;
  const items = ((data || []) as Array<Record<string, unknown>>).map(row => {
    const product = { barcode: String(row.barcode), name: row.name as string | null, brand: row.brand as string | null, series: row.series as string | null };
    return {
      barcode: row.barcode, name: row.name, brand: row.brand, series: row.series,
      kiosk_category: row.kiosk_category, sectors: row.sector_names || [],
      image: row.image, image_url: publicImageUrl(row.image as string | null),
      width: row.width, height: row.height, kind: row.kind,
      copy: posterCopy(product),
      ...(lane === "search" ? { query: searchQuery(product) } : {}),
    };
  });
  return { ok: true, lane, items };
}

async function actionCutout(db: SupabaseClient, body: Record<string, unknown>) {
  const product = await loadProduct(db, text(body.barcode, 120));
  if (!product.image) throw new Failure("no_image", "The product has no image", 422);
  const maxSide = intIn(body.max_side, 300, WORK_SIDE, 900);
  const { data: meta } = await db.from("product_image_meta").select("kind").eq("image", product.image).maybeSingle();
  if (meta && meta.kind !== "plain") throw new Failure("not_plain", `The current image is classified '${meta.kind}'`, 422);

  const { rgba } = await decodeChecked(await loadOwnImage(db, product.image));
  const work = downscale(rgba, maxSide);
  // Checked again on the pixels themselves: the stored classification may
  // be missing, or older than a change of the file.
  const details = classifyDetails(downscale(work, CLASSIFY_SIDE));
  if (details.kind !== "plain") throw new Failure("not_plain", `The current image looks '${details.kind}', not a plain photo`, 422);
  const sharpness = sharpnessScore(rgba); // measured at SHARPNESS_SIDE, like classify
  const base = { barcode: product.barcode, image: product.image, sharpness };
  if (sharpness < SHARPNESS_MIN) return { ok: false, reason: "too_blurry", ...base, png_base64: null };

  const cut = cutoutFromWhite(work, { minSide: 300 });
  const result = {
    ...base, reason: cut.reason, coverage: cut.coverage, touches_border: cut.touchesBorder,
    faint_outline: cut.faintOutline, holes: cut.holes, bbox: cut.bbox,
    width: cut.image.width, height: cut.image.height,
  };
  if (!cut.ok) return { ok: false, ...result, png_base64: null };
  const png = await encodePng(cut.image, 1);
  return {
    ok: true, ...result, png_base64: toBase64(png),
    placement: placeCutout(cut.image.width, cut.image.height),
  };
}

async function actionOverlay(db: SupabaseClient, body: Record<string, unknown>) {
  const product = await loadProduct(db, text(body.barcode, 120));
  const copy = posterCopy(product);
  const font = await posterFont();
  const { canvas, layout } = renderOverlay(copy, font);
  const png = await encodePng(canvas, 1);
  return {
    ok: true, barcode: product.barcode, width: POSTER_WIDTH, height: POSTER_HEIGHT,
    placement_zone: PRODUCT_ZONE, copy, title: layout.title, rows: layout.rows,
    png_base64: toBase64(png),
  };
}

/** Every product code, read page by page (the API returns at most 1,000 rows at a time). */
async function allBarcodes(db: SupabaseClient): Promise<string[]> {
  const codes: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("products").select("barcode").order("barcode").range(from, from + 999);
    if (error) throw error;
    codes.push(...(data || []).map(row => String(row.barcode)));
    if (!data || data.length < 1000) return codes;
  }
}

/**
 * Which product an image file belongs to, from its name (the Drive folder
 * watcher). Returns the product's current image so the caller can pass it to
 * attach as expect_prev_image.
 */
async function actionMatchFile(db: SupabaseClient, body: Record<string, unknown>) {
  const fileName = text(body.file_name, 250);
  if (!fileName) throw new Failure("missing_file_name", "file_name is required");
  // A Drive file already journaled (attached, or skipped as identical) is not
  // imported again, so the watcher can be restarted or re-seeded safely.
  const driveFileId = text(body.drive_file_id, 200);
  if (driveFileId) {
    const { data: seen, error: seenError } = await db.from("product_image_jobs")
      .select("barcode, status, created_at").eq("details->>drive_file_id", driveFileId)
      .in("status", ["done", "skipped"]).order("created_at", { ascending: false }).limit(1);
    if (seenError) throw seenError;
    if (seen && seen.length) {
      return { ok: true, matched: true, already_imported: true, file_name: fileName, barcode: seen[0].barcode, status: seen[0].status };
    }
  }
  // The exact code first: one cheap query covers nearly every file.
  const stem = fileStem(fileName);
  const { data: exact, error } = await db.from("products").select("barcode").eq("barcode", stem).maybeSingle();
  if (error) throw error;
  const match = exact ? { matched: true as const, barcode: String(exact.barcode), how: "exact" as const } : matchFileName(fileName, await allBarcodes(db));
  if (!match.matched) return { ok: true, matched: false, file_name: fileName, reason: match.reason, candidates: match.candidates };
  const { data: product, error: productError } = await db.from("products")
    .select("barcode, name, image, kiosk_category").eq("barcode", match.barcode).maybeSingle();
  if (productError) throw productError;
  const image = typeof product?.image === "string" && product.image.trim() ? product.image.trim() : null;
  return {
    ok: true, matched: true, already_imported: false, file_name: fileName, how: match.how,
    barcode: match.barcode, name: product?.name ?? null, kiosk_category: product?.kiosk_category ?? null,
    image, image_url: publicImageUrl(image),
  };
}

async function actionAttach(db: SupabaseClient, body: Record<string, unknown>) {
  const lane = text(body.lane, 20);
  if (!LANES.has(lane)) throw new Failure("invalid_lane", "lane must be 'poster' or 'search'");
  if (!("expect_prev_image" in body)) throw new Failure("missing_expect_prev_image", "expect_prev_image is required (null for none)");
  const product = await loadProduct(db, text(body.barcode, 120));
  const expectPrev = typeof body.expect_prev_image === "string" && body.expect_prev_image.trim() ? body.expect_prev_image.trim() : null;
  const details = body.details && typeof body.details === "object" ? body.details as Record<string, unknown> : {};

  let jpeg: Uint8Array;
  try {
    jpeg = decodeBase64(String(body.image_base64 || "").replace(/^data:[^,]*,/, ""));
  } catch {
    throw new Failure("invalid_image", "image_base64 is not valid base64");
  }
  if (!jpeg.byteLength) throw new Failure("invalid_image", "image_base64 is empty");
  if (jpeg.byteLength > MAX_ATTACH_BYTES) throw new Failure("image_too_large", "The poster must be at most 3 MB", 413);
  const header = imageSize(jpeg);
  if (!header || header.format !== "jpeg" || jpeg[jpeg.length - 2] !== 0xff || jpeg[jpeg.length - 1] !== 0xd9) {
    throw new Failure("not_jpeg", "The poster must be a complete JPEG file");
  }
  const ratio = header.width / header.height;
  if (Math.abs(ratio - 0.8) > 0.8 * 0.02) throw new Failure("bad_aspect", `The poster must be 4:5 portrait (got ${header.width}x${header.height})`);
  if (header.height < 1000) throw new Failure("too_small", `The poster must be at least 1000 px tall (got ${header.height})`);

  if (!sameImage(product.image, expectPrev)) {
    await recordJob(db, {
      barcode: product.barcode, lane, status: "skipped", prev_image: expectPrev, reason: "image_changed",
      details: { ...details, stage: "check", current_image: product.image },
    });
    throw new Failure("image_changed", "The product image changed since it was read; nothing was replaced", 409);
  }
  // A real JPEG, not just a header: decode it (also gives the meta values).
  const { rgba } = await decodeChecked(jpeg);
  const work = downscale(rgba, WORK_SIDE);
  const meta: Measured = {
    width: header.width, height: header.height,
    border_white: Math.round(measureBorderWhite(downscale(work, CLASSIFY_SIDE)) * 1000) / 1000,
    sharpness: sharpnessScore(work), kind: "poster",
  };
  // Kept as sent unless it is unusually heavy for a 1080 x 1350 poster.
  let poster = jpeg;
  if (jpeg.byteLength > KEEP_POSTER_BYTES) {
    const smaller = await encodeJpeg(rgba, 86);
    if (smaller.byteLength < jpeg.byteLength) poster = smaller;
  }
  const thumbnail = await thumbnailJpeg(work);
  const stored = await storePrimary(db, { product, lane, jpeg: poster, thumbnail, expectPrev, meta, details });
  return { ok: true, barcode: product.barcode, prev_image: expectPrev, ...stored };
}

async function actionJob(db: SupabaseClient, body: Record<string, unknown>, status: "skipped" | "failed") {
  const lane = text(body.lane, 20);
  if (!LANES.has(lane)) throw new Failure("invalid_lane", "lane must be 'poster' or 'search'");
  const reason = text(body.reason, 80);
  if (!REASON_RE.test(reason)) throw new Failure("invalid_reason", "reason must be a short machine code (a-z, 0-9, _ . : -)");
  const product = await loadProduct(db, text(body.barcode, 120));
  const details = body.details && typeof body.details === "object" ? body.details as Record<string, unknown> : {};
  // prev_image is the image the product has now: a skip holds until it changes.
  await recordJob(db, { barcode: product.barcode, lane, status, prev_image: product.image, reason, details });
  return { ok: true, barcode: product.barcode, status, prev_image: product.image };
}

async function actionSearch(req: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const provider = searchProvider();
  if (!provider) throw new Failure("not_configured", "No image search provider: set SERPER_API_KEY or BRAVE_SEARCH_API_KEY", 501);
  const product = await loadProduct(db, text(body.barcode, 120));
  // Each search is a paid API call: global caps for the automation as a whole.
  const blocked = await guard(req, [
    { bucket: "image-automation:search:hour", id: "n8n", max: envLimit("IMAGE_AUTOMATION_SEARCH_PER_HOUR", 150), window: 60 * 60, message: "Hourly image search quota reached" },
    { bucket: "image-automation:search:day", id: "n8n", max: envLimit("IMAGE_AUTOMATION_SEARCH_PER_DAY", 2500), window: 24 * 60 * 60, message: "Daily image search quota reached" },
  ]);
  if (blocked) return blocked;
  const query = text(body.query, 200) || searchQuery(product);
  if (query.length < 2) throw new Failure("query_too_short", "Nothing to search for");
  const { provider: usedProvider, results, fallbackFrom } = await searchWithFallback({ serper: () => searchSerper(query), brave: () => searchBrave(query) });
  const candidates = rankCandidates(results.filter(result => isPublicHttpUrl(result.url)), product).slice(0, 12);
  return { ok: true, provider: usedProvider, fallback_from: fallbackFrom, query, barcode: product.barcode, candidates };
}

async function actionIngest(req: Request, db: SupabaseClient, body: Record<string, unknown>) {
  const url = text(body.url, 2000);
  if (!isPublicHttpUrl(url)) throw new Failure("invalid_url", "url must be a public http(s) address");
  if (!("expect_prev_image" in body)) throw new Failure("missing_expect_prev_image", "expect_prev_image is required (null for none)");
  const product = await loadProduct(db, text(body.barcode, 120));
  const expectPrev = typeof body.expect_prev_image === "string" && body.expect_prev_image.trim() ? body.expect_prev_image.trim() : null;
  if (!sameImage(product.image, expectPrev)) {
    await recordJob(db, {
      barcode: product.barcode, lane: "search", status: "skipped", prev_image: expectPrev, source_url: url,
      reason: "image_changed", details: { stage: "check", current_image: product.image },
    });
    throw new Failure("image_changed", "The product image changed since it was read; nothing was replaced", 409);
  }
  const blocked = await guard(req, [
    { bucket: "image-automation:fetch:hour", id: "n8n", max: envLimit("IMAGE_AUTOMATION_FETCH_PER_HOUR", 1000), window: 60 * 60, message: "Hourly download quota reached" },
  ]);
  if (blocked) return blocked;

  let bytes: Uint8Array;
  try {
    const file = await fetchPublicFile(url, {
      referer: text(body.referer, 2000) || null,
      accept: "image/jpeg,image/png,image/*;q=0.8",
      maxBytes: MAX_WEB_BYTES,
    });
    bytes = file.bytes;
  } catch (error) {
    return { ok: false, reason: "download_failed", message: downloadErrorMessage(error) };
  }

  // Quality rejections answer ok:false and record nothing: n8n decides
  // whether to try the next candidate or skip the product.
  let decoded: { rgba: Rgba; width: number; height: number };
  try {
    decoded = await decodeChecked(bytes);
  } catch (error) {
    if (error instanceof Failure) return { ok: false, reason: error.code, message: error.message };
    throw error;
  }
  const measured = measure(decoded.rgba, decoded.width, decoded.height);
  const facts = { width: decoded.width, height: decoded.height, kind: measured.kind, sharpness: measured.sharpness, border_white: measured.border_white };
  if (measured.kind !== "plain") return { ok: false, reason: "not_plain", message: `The photo looks '${measured.kind}', not a product alone on white`, ...facts };
  if (Math.min(decoded.width, decoded.height) < 800) return { ok: false, reason: "too_small", message: "The photo must be at least 800 px on its short side", ...facts };
  if (measured.sharpness < SHARPNESS_MIN) return { ok: false, reason: "too_blurry", message: "The photo is too blurry or too heavily upscaled", ...facts };

  const stored = downscale(decoded.rgba, STORED_PHOTO_SIDE);
  const jpeg = await encodeJpeg(stored, 86);
  const thumbnail = await thumbnailJpeg(stored);
  const meta: Measured = { ...measured, width: stored.width, height: stored.height };
  const details = body.details && typeof body.details === "object" ? body.details as Record<string, unknown> : {};
  const result = await storePrimary(db, {
    product, lane: "search", jpeg, thumbnail, expectPrev, meta, sourceUrl: url,
    details: { ...details, source_width: decoded.width, source_height: decoded.height, referer: text(body.referer, 2000) || null },
  });
  return { ok: true, barcode: product.barcode, prev_image: expectPrev, width: stored.width, height: stored.height, ...result };
}

serve(async (req) => {
  if (req.method !== "POST") return json(req, { ok: false, error: "method_not_allowed", message: "POST required" }, 405);

  const expected = Deno.env.get("IMAGE_AUTOMATION_KEY");
  if (!expected) return json(req, { ok: false, error: "not_configured", message: "IMAGE_AUTOMATION_KEY is not set" }, 501);
  const ip = clientIp(req);
  if (!timingSafeEqual(req.headers.get("x-automation-key") || "", expected)) {
    const verdict = await rateLimit("image-automation:authfail", ip, 10, 15 * 60, true);
    return verdict.allowed
      ? json(req, { ok: false, error: "unauthorized", message: "Missing or wrong x-automation-key" }, 401)
      : json(req, { ok: false, error: "rate_limited", message: "Too many failed attempts" }, 429, { "Retry-After": String(verdict.retry_after) });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed;
  } catch {
    return json(req, { ok: false, error: "invalid_json", message: "Body must be a JSON object" }, 400);
  }

  const db = admin();
  const action = text(body.action, 30);
  const started = performance.now();
  try {
    let result: unknown;
    switch (action) {
      case "status": {
        const { data, error } = await db.rpc("image_automation_counts");
        if (error) throw error;
        result = { ok: true, counts: data, provider: searchProvider() };
        break;
      }
      case "classify": result = await actionClassify(db, body); break;
      case "next": result = await actionNext(db, body); break;
      case "cutout": result = await actionCutout(db, body); break;
      case "overlay": result = await actionOverlay(db, body); break;
      case "attach": result = await actionAttach(db, body); break;
      case "match_file": result = await actionMatchFile(db, body); break;
      case "skip": result = await actionJob(db, body, "skipped"); break;
      case "fail": result = await actionJob(db, body, "failed"); break;
      case "search": result = await actionSearch(req, db, body); break;
      case "ingest_photo": result = await actionIngest(req, db, body); break;
      case "thumbnails": result = await actionThumbnails(db, body); break;
      default:
        return json(req, { ok: false, error: "invalid_action", message: `Unknown action '${action}'` }, 400);
    }
    if (result instanceof Response) return result;
    return json(req, { ...(result as Record<string, unknown>), elapsed_ms: Math.round(performance.now() - started) });
  } catch (error) {
    if (error instanceof Failure) {
      return json(req, { ok: false, error: error.code, message: error.message, ...error.extra }, error.status);
    }
    // Never log the request (it carries the key in its headers) — only the error.
    console.error(`image-automation ${action} error:`, (error as Error)?.message || error);
    return json(req, { ok: false, error: "internal_error", message: (error as Error)?.message || "Unexpected error" }, 500);
  }
});
