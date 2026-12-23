import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { LogOut } from 'lucide-react';
import { leaveKioskDevice } from '../../utils/kioskApp';
import type { KioskCopy } from './kioskCopy';

// Staff leave kiosk mode by tapping the logo block 5 times within 3 seconds:
// hidden enough that a customer tapping around does not stumble on it, and
// harmless if one does (leaving only leads to the Stocky login).
export const EXIT_TAPS = 5;
export const EXIT_WINDOW_MS = 3000;
// An exit dialog opened by mistake and left alone closes by itself, so the
// tablet goes back to its normal idle cycle.
export const EXIT_DIALOG_MS = 30_000;

/**
 * Wraps the welcome screen's logo block: the 5th tap within the window calls
 * `onTrigger`. Plain taps do nothing else, so the language buttons, the start
 * button and the idle timers (which listen on window) are unaffected.
 */
export function KioskExitTapZone({ onTrigger, children }: { onTrigger: () => void; children: ReactNode }) {
  const taps = useRef<number[]>([]);
  const tap = useCallback(() => {
    const now = Date.now();
    taps.current = [...taps.current.filter(at => now - at <= EXIT_WINDOW_MS), now];
    if (taps.current.length < EXIT_TAPS) return;
    taps.current = [];
    onTrigger();
  }, [onTrigger]);
  // touch-manipulation: quick repeated taps must not be taken as a double-tap zoom.
  return <div data-testid="kiosk-exit-zone" onClick={tap} className="flex touch-manipulation flex-col items-center">{children}</div>;
}

export function KioskExitDialog({ t, onClose, canLeave = true, children }: { t: KioskCopy; onClose: () => void; canLeave?: boolean; children?: ReactNode }) {
  useEffect(() => {
    const timer = setTimeout(onClose, EXIT_DIALOG_MS);
    return () => clearTimeout(timer);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 p-5 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="kiosk-exit-title" className="w-full max-w-md rounded-3xl bg-white p-7 text-center text-slate-900 shadow-2xl">
        <h2 id="kiosk-exit-title" className="text-2xl font-black">{t.exitTitle}</h2>
        {canLeave && <p className="mt-3 text-lg text-slate-600">{t.exitText}</p>}
        {children}
        <div className={`mt-7 grid gap-3 ${canLeave ? 'grid-cols-2' : ''}`}>
          <button onClick={onClose} autoFocus className="min-h-14 rounded-2xl bg-slate-900 text-lg font-bold text-white">{t.exitStay}</button>
          {canLeave && <button onClick={leaveKioskDevice} className="min-h-14 rounded-2xl border-2 border-slate-300 bg-white text-lg font-bold text-slate-700">{t.exitLeave}</button>}
        </div>
      </div>
    </div>
  );
}

/** Discreet way out where the kiosk cannot be used (renewed or disabled link), so the tablet is never trapped. */
export function KioskExitLink({ t }: { t: KioskCopy }) {
  return (
    <button onClick={leaveKioskDevice} className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-400 active:bg-slate-100">
      <LogOut className="h-4 w-4 rtl:rotate-180" />{t.exitKiosk}
    </button>
  );
}
