import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { imageLoadPlan, missingThumbnails, productImageSources, type ProductImageSize } from '../utils/productImages';

/**
 * A product photo that does not stay broken. A plain <img> that fails once
 * (a dropped or timed-out request while a grid loads dozens of photos) keeps
 * the browser's broken-image icon and its alt text over the card until the
 * page is reloaded. This one tries the thumbnail, then the photo itself, then
 * the photo again after a short wait (imageLoadPlan), and shows `fallback`
 * if all fail, or when there is no image at all.
 *
 * `eager`: the first visible row loads at once; the rest waits until it is
 * scrolled near (loading="lazy").
 */
export function ProductImg({ image, size = 'thumb', alt, className, eager = false, fallback = null, onFail }: {
  image: string | null | undefined;
  size?: ProductImageSize;
  alt: string;
  className?: string;
  eager?: boolean;
  fallback?: ReactNode;
  /** Called once every attempt has failed. */
  onFail?: () => void;
}) {
  const { plan, thumbnail } = useMemo(() => {
    let sources = productImageSources(image, size);
    const thumb = sources.length > 1 ? sources[0] : null;
    if (thumb && missingThumbnails.has(thumb)) sources = sources.slice(1);
    return { plan: imageLoadPlan(sources), thumbnail: sources.length > 1 ? thumb : null };
  }, [image, size]);
  const planKey = plan.map(attempt => attempt.url).join(' ');
  const [state, setState] = useState({ key: planKey, attempt: 0, waiting: false });
  // A new image starts over.
  const current = state.key === planKey ? state : { key: planKey, attempt: 0, waiting: false };
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), [planKey]);

  if (!plan.length || current.attempt >= plan.length) return <>{fallback}</>;
  // Waiting to ask again: an empty frame, never a broken image.
  if (current.waiting) return null;

  const { url } = plan[current.attempt];
  const failed = () => {
    if (url === thumbnail) missingThumbnails.add(url);
    const next = current.attempt + 1;
    if (next >= plan.length) {
      setState({ key: planKey, attempt: next, waiting: false });
      onFail?.();
      return;
    }
    if (!plan[next].delayMs) {
      setState({ key: planKey, attempt: next, waiting: false });
      return;
    }
    setState({ key: planKey, attempt: current.attempt, waiting: true });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState({ key: planKey, attempt: next, waiting: false }), plan[next].delayMs);
  };

  // color: transparent keeps the alt text (read by screen readers) from ever
  // being drawn over the card while the photo loads.
  return (
    <img
      key={url} src={url} alt={alt} className={className} style={{ color: 'transparent' }}
      loading={eager ? 'eager' : 'lazy'} decoding="async" onError={failed}
    />
  );
}
