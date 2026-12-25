import { useEffect, useState } from 'react';

/**
 * Height the on-screen keyboard covers at the bottom of the page. iPhones do
 * not shrink the page for it, so a field fixed to the bottom ends up hidden.
 */
export function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) { setInset(0); return; }
    const update = () => {
      const covered = window.innerHeight - view.height - view.offsetTop;
      // Browser bars move by a few pixels; pinch-zoom is not a keyboard.
      setInset(view.scale <= 1.01 && covered > 100 ? Math.round(covered) : 0);
    };
    update();
    view.addEventListener('resize', update);
    view.addEventListener('scroll', update);
    return () => { view.removeEventListener('resize', update); view.removeEventListener('scroll', update); };
  }, [active]);
  return inset;
}
