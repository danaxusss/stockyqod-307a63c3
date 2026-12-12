import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { nextIndex, prevIndex, useSwipe } from '../hooks/useSwipe';
import { ImageNavArrows } from './ImageNavArrows';

/**
 * Full-screen view of an image (product posters are 4:5 with text, so they
 * need the whole screen to be read). Tap the image to zoom on that point and
 * again to zoom out; tap outside, Escape or the close button to leave.
 * With several `sources`, ◀ ▶, the arrow keys and a swipe browse them.
 */
export function ImageViewer({ src, alt, title, closeLabel = 'Fermer', prevLabel, nextLabel, sources, onClose }: {
  src: string;
  alt: string;
  title?: string;
  closeLabel?: string;
  prevLabel?: string;
  nextLabel?: string;
  /** Every image to browse; the viewer opens on `src`. */
  sources?: string[];
  onClose: () => void;
}) {
  const list = sources && sources.length ? sources : [src];
  const [index, setIndex] = useState(() => Math.max(0, list.indexOf(src)));
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const total = list.length;
  const current = list[Math.min(index, total - 1)];
  const go = (to: number) => { setZoom(null); setIndex(to); };
  const prev = () => go(prevIndex(index, total));
  const next = () => go(nextIndex(index, total));
  const { handlers, swiped } = useSwipe(prev, next, total > 1 && !zoom);

  useEffect(() => { closeRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
      if (total < 2) return;
      if (e.key === 'ArrowLeft') { e.stopPropagation(); go(prevIndex(index, total)); }
      if (e.key === 'ArrowRight') { e.stopPropagation(); go(nextIndex(index, total)); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, index, total]);

  return (
    <div role="dialog" aria-label={title || alt} className="fixed inset-0 z-[200] flex flex-col bg-slate-950/95" onClick={onClose}>
      <div className="flex items-center justify-between gap-4 px-5 py-4 text-white">
        <p className="line-clamp-2 text-lg font-bold">{title || alt}</p>
        <button ref={closeRef} onClick={onClose} aria-label={closeLabel} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/15 active:bg-white/25 hover:bg-white/25"><X className="h-7 w-7" /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center overflow-hidden p-4" {...handlers}
        onClickCapture={e => { if (swiped()) e.stopPropagation(); }}>
        <img
          key={current}
          src={current}
          alt={alt}
          draggable={false}
          onClick={e => {
            e.stopPropagation();
            if (zoom) { setZoom(null); return; }
            const box = e.currentTarget.getBoundingClientRect();
            setZoom({ x: ((e.clientX - box.left) / box.width) * 100, y: ((e.clientY - box.top) / box.height) * 100 });
          }}
          className={`h-full w-full object-contain transition-transform duration-300 ${zoom ? 'cursor-zoom-out' : 'cursor-zoom-in'}`}
          style={zoom ? { transform: 'scale(2.2)', transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined}
        />
        <ImageNavArrows index={index} total={total} onPrev={prev} onNext={next} prevLabel={prevLabel} nextLabel={nextLabel} size="lg" dark />
      </div>
    </div>
  );
}
