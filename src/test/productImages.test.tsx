import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductImg } from '../components/ProductImg';
import {
  IMAGE_RETRY_DELAY_MS, imageLoadPlan, missingThumbnails, productImageSources, resolveProductImageUrl, retryImageUrl,
  uploadPrimaryProductImage,
} from '../utils/productImages';
import { thumbPathFor, wantsThumb } from '../../supabase/functions/_shared/productThumbs';

// Small product photos ("thumbnails") and photos that do not stay broken.

const store = vi.hoisted(() => ({
  upload: vi.fn(async (..._args: unknown[]) => ({ error: null as null | { message: string } })),
  remove: vi.fn(async (..._args: unknown[]) => ({ data: [], error: null })),
  failLink: false,
}));
vi.mock('@/integrations/supabase/client', () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const name of ['update', 'delete', 'select', 'eq', 'limit', 'in']) q[name] = () => q;
    q.insert = async () => ({ error: table === 'product_photo_products' && store.failLink ? { message: 'link failed' } : null });
    q.maybeSingle = async () => ({ data: { barcode: 'B1' }, error: null });
    q.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
    return q;
  };
  return {
    supabase: {
      from: query,
      storage: {
        from: () => ({
          upload: store.upload,
          remove: store.remove,
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://sb.test/storage/v1/object/public/product-photos/${path}` } }),
        }),
      },
    },
  };
});

const PUBLIC = 'https://sb.test/storage/v1/object/public/product-photos/';
const PHOTO = 'c1/primary/ABC-1733-1a2b3c4d.jpg';
const THUMB = 'c1/primary/ABC-1733-1a2b3c4d.thumb.jpg';

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  missingThumbnails.clear();
  store.failLink = false;
});

describe('thumbnail paths', () => {
  it('sit next to the photo, with .thumb.jpg in place of the extension', () => {
    expect(thumbPathFor(PHOTO)).toBe(THUMB);
    expect(thumbPathFor('c1/old/Z-9.JPEG')).toBe('c1/old/Z-9.thumb.jpg');
    expect(thumbPathFor('c1/catalogue/poster.png')).toBe('c1/catalogue/poster.thumb.jpg');
    expect(thumbPathFor('c1/x.y/noext')).toBe('c1/x.y/noext.thumb.jpg');
    expect(thumbPathFor(THUMB)).toBe(THUMB);
  });

  it('are made for stored JPEG, PNG and GIF photos only', () => {
    expect(wantsThumb(PHOTO)).toBe(true);
    expect(wantsThumb('c1/old/Z-9.JPEG')).toBe(true);
    expect(wantsThumb('c1/a.png')).toBe(true);
    expect(wantsThumb('bundled-file.jpg')).toBe(false); // bundled catalogue file: small already
    expect(wantsThumb('c1/a.webp')).toBe(false); // the edge decoder cannot read it
    expect(wantsThumb('c1/a.svg')).toBe(false);
    expect(wantsThumb(THUMB)).toBe(false);
    expect(wantsThumb('_assets/fonts/poster.jpg')).toBe(false);
  });
});

describe('resolveProductImageUrl', () => {
  it('gives the thumbnail of a stored photo with size "thumb", the photo otherwise', () => {
    expect(resolveProductImageUrl(PHOTO)).toBe(PUBLIC + PHOTO);
    expect(resolveProductImageUrl(PHOTO, { size: 'full' })).toBe(PUBLIC + PHOTO);
    expect(resolveProductImageUrl(PHOTO, { size: 'thumb' })).toBe(PUBLIC + THUMB);
  });

  it('keeps bundled catalogue files and formats without thumbnails as they are', () => {
    expect(resolveProductImageUrl('7890.jpg', { size: 'thumb' })).toBe('/catalogue-images/7890.jpg');
    expect(resolveProductImageUrl('c1/a.webp', { size: 'thumb' })).toBe(`${PUBLIC}c1/a.webp`);
  });

  it('has nothing for a blank image', () => {
    for (const image of [null, undefined, '', '  ']) expect(resolveProductImageUrl(image, { size: 'thumb' })).toBeNull();
  });
});

describe('load plan', () => {
  it('tries the thumbnail, then the photo, then the photo again after a wait with a fresh address', () => {
    expect(productImageSources(PHOTO)).toEqual([PUBLIC + THUMB, PUBLIC + PHOTO]);
    expect(productImageSources(PHOTO, 'full')).toEqual([PUBLIC + PHOTO]);
    expect(productImageSources('7890.jpg')).toEqual(['/catalogue-images/7890.jpg']);
    expect(productImageSources(null)).toEqual([]);
    expect(imageLoadPlan(productImageSources(PHOTO))).toEqual([
      { url: PUBLIC + THUMB, delayMs: 0 },
      { url: PUBLIC + PHOTO, delayMs: 0 },
      { url: `${PUBLIC + PHOTO}?retry=1`, delayMs: IMAGE_RETRY_DELAY_MS },
    ]);
    expect(imageLoadPlan([])).toEqual([]);
    expect(retryImageUrl('https://x.test/a.jpg?v=2')).toBe('https://x.test/a.jpg?v=2&retry=1');
  });
});

describe('ProductImg', () => {
  const placeholder = <span data-testid="placeholder">no photo</span>;
  const img = () => screen.queryByRole('img', { name: 'Friteuse' }) as HTMLImageElement | null;

  it('shows the thumbnail, lazily unless asked otherwise, with its alt text never drawn', () => {
    const { rerender } = render(<ProductImg image={PHOTO} alt="Friteuse" fallback={placeholder} />);
    expect(img()?.getAttribute('src')).toBe(PUBLIC + THUMB);
    expect(img()?.getAttribute('loading')).toBe('lazy');
    expect(img()?.style.color).toBe('transparent');
    rerender(<ProductImg image={PHOTO} alt="Friteuse" fallback={placeholder} eager />);
    expect(img()?.getAttribute('loading')).toBe('eager');
  });

  it('falls back to the photo when the thumbnail is missing, then remembers it is missing', () => {
    const { unmount } = render(<ProductImg image={PHOTO} alt="Friteuse" />);
    fireEvent.error(img()!);
    expect(img()?.getAttribute('src')).toBe(PUBLIC + PHOTO);
    unmount();
    render(<ProductImg image={PHOTO} alt="Friteuse" />);
    expect(img()?.getAttribute('src')).toBe(PUBLIC + PHOTO);
  });

  it('asks again once after a short wait, without showing a broken image meanwhile', () => {
    vi.useFakeTimers();
    const onFail = vi.fn();
    render(<ProductImg image={PHOTO} size="full" alt="Friteuse" fallback={placeholder} onFail={onFail} />);
    fireEvent.error(img()!);
    expect(img()).toBeNull();
    expect(screen.queryByTestId('placeholder')).toBeNull();
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS); });
    expect(img()?.getAttribute('src')).toBe(`${PUBLIC + PHOTO}?retry=1`);
    expect(onFail).not.toHaveBeenCalled();
  });

  it('shows the placeholder, not a broken image, when every attempt fails', () => {
    vi.useFakeTimers();
    const onFail = vi.fn();
    render(<ProductImg image={PHOTO} alt="Friteuse" fallback={placeholder} onFail={onFail} />);
    fireEvent.error(img()!); // thumbnail
    fireEvent.error(img()!); // photo
    act(() => { vi.advanceTimersByTime(IMAGE_RETRY_DELAY_MS); });
    fireEvent.error(img()!); // photo, again
    expect(img()).toBeNull();
    expect(screen.getByTestId('placeholder')).toBeInTheDocument();
    expect(onFail).toHaveBeenCalledTimes(1);
  });

  it('starts over for another photo', () => {
    const { rerender } = render(<ProductImg image={PHOTO} size="full" alt="Friteuse" fallback={placeholder} />);
    fireEvent.error(img()!);
    rerender(<ProductImg image="c1/primary/other.jpg" size="full" alt="Friteuse" fallback={placeholder} />);
    expect(img()?.getAttribute('src')).toBe(`${PUBLIC}c1/primary/other.jpg`);
  });

  it('shows the placeholder when there is no photo', () => {
    render(<ProductImg image="  " alt="Friteuse" fallback={placeholder} />);
    expect(img()).toBeNull();
    expect(screen.getByTestId('placeholder')).toBeInTheDocument();
  });
});

describe('uploadPrimaryProductImage', () => {
  // jsdom draws nothing: a stand-in image of 1080 x 1350 and a canvas whose JPEG size follows its width.
  const originalImage = globalThis.Image;
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  beforeEach(() => {
    class FakeImage {
      naturalWidth = 1080; naturalHeight = 1350; width = 1080; height = 1350;
      onload: (() => void) | null = null; onerror: (() => void) | null = null;
      set src(_value: string) { setTimeout(() => this.onload?.(), 0); }
    }
    globalThis.Image = FakeImage as unknown as typeof Image;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage() {} } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback, type?: string) {
      callback(new Blob([new Uint8Array(this.width * 100)], { type }));
    });
  });
  afterEach(() => {
    globalThis.Image = originalImage;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    vi.restoreAllMocks();
  });

  const upload = () => uploadPrimaryProductImage({
    product: { barcode: 'ABC', name: 'Friteuse', image: null }, file: new File(['x'], 'photo.png', { type: 'image/png' }), companyId: 'c1',
  });

  it('stores the compressed photo and its thumbnail next to it, both cached for a month', async () => {
    const path = await upload();
    expect(path).toMatch(/^c1\/primary\/ABC-\d+-[0-9a-f]{8}\.jpg$/);
    const calls = store.upload.mock.calls as unknown as Array<[string, Blob, { contentType: string; cacheControl: string }]>;
    expect(calls.map(call => call[0])).toEqual([path, thumbPathFor(path)]);
    const [photo, thumb] = calls.map(call => call[1]);
    expect(photo.type).toBe('image/jpeg');
    expect(photo.size).toBe(960 * 100); // 1200 px long side → 960 x 1200
    expect(thumb.size).toBe(384 * 100); // 480 px long side → 384 x 480
    expect(calls.every(call => call[2].contentType === 'image/jpeg' && call[2].cacheControl === '2592000')).toBe(true);
  });

  it('still saves the product when the thumbnail cannot be stored', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    store.upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { message: 'quota' } });
    await expect(upload()).resolves.toMatch(/\.jpg$/);
  });

  it('removes the photo and its thumbnail when saving the product fails', async () => {
    store.failLink = true;
    await expect(upload()).rejects.toBeTruthy();
    const path = (store.upload.mock.calls[0] as unknown as [string])[0];
    expect(store.remove).toHaveBeenCalledWith([path, thumbPathFor(path)]);
  });
});
