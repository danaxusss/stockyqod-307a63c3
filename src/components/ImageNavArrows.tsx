import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * ◀ ▶ buttons over an image, and an "n / total" counter, to browse several
 * images. Renders nothing for a single image.
 */
export function ImageNavArrows({ index, total, onPrev, onNext, prevLabel = 'Image précédente', nextLabel = 'Image suivante', size = 'md', dark = false }: {
  index: number;
  total: number;
  onPrev: () => void;
  onNext: () => void;
  prevLabel?: string;
  nextLabel?: string;
  size?: 'md' | 'lg';
  /** Light buttons on a dark background (full-screen viewer). */
  dark?: boolean;
}) {
  if (total < 2) return null;
  const button = `absolute top-1/2 z-10 flex -translate-y-1/2 items-center justify-center rounded-full shadow-md ${size === 'lg' ? 'h-14 w-14' : 'h-10 w-10'} ${dark ? 'bg-white/15 text-white hover:bg-white/25 active:bg-white/30' : 'bg-white/90 text-slate-700 hover:bg-white active:bg-slate-100'}`;
  const icon = size === 'lg' ? 'h-8 w-8' : 'h-6 w-6';
  return (
    <>
      <button type="button" dir="ltr" onClick={event => { event.stopPropagation(); onPrev(); }} aria-label={prevLabel} className={`${button} left-2`}>
        <ChevronLeft className={icon} aria-hidden="true" />
      </button>
      <button type="button" dir="ltr" onClick={event => { event.stopPropagation(); onNext(); }} aria-label={nextLabel} className={`${button} right-2`}>
        <ChevronRight className={icon} aria-hidden="true" />
      </button>
      <span dir="ltr" className={`pointer-events-none absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${dark ? 'bg-white/15 text-white' : 'bg-slate-900/70 text-white'}`}>
        {index + 1} / {total}
      </span>
    </>
  );
}

