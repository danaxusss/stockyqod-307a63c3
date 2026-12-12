import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ImageViewer } from '../components/ImageViewer';

// jsdom has no PointerEvent: without it the pointer events carry no coordinates.
if (typeof window !== 'undefined' && !('PointerEvent' in window)) {
  (window as unknown as { PointerEvent: typeof MouseEvent }).PointerEvent = class PointerEvent extends MouseEvent {} as typeof MouseEvent;
}


// Browsing several images: ◀ ▶, arrow keys and a swipe.

const SOURCES = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg', 'https://cdn.test/c.jpg'];
const shownSrc = () => screen.getByRole('img', { name: 'Produit' }).getAttribute('src');

describe('ImageViewer with several images', () => {
  it('opens on the given image and browses with the arrows, wrapping around', () => {
    render(<ImageViewer src={SOURCES[1]} alt="Produit" sources={SOURCES} onClose={vi.fn()} />);
    expect(shownSrc()).toBe(SOURCES[1]);
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Image suivante' }));
    expect(shownSrc()).toBe(SOURCES[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Image suivante' }));
    expect(shownSrc()).toBe(SOURCES[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Image précédente' }));
    expect(shownSrc()).toBe(SOURCES[2]);
  });

  it('browses with the keyboard arrows', () => {
    render(<ImageViewer src={SOURCES[0]} alt="Produit" sources={SOURCES} onClose={vi.fn()} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(shownSrc()).toBe(SOURCES[1]);
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(shownSrc()).toBe(SOURCES[0]);
  });

  it('browses with a swipe, without closing or zooming', () => {
    const onClose = vi.fn();
    render(<ImageViewer src={SOURCES[0]} alt="Produit" sources={SOURCES} onClose={onClose} />);
    const image = screen.getByRole('img', { name: 'Produit' });
    fireEvent.pointerDown(image, { clientX: 300, clientY: 200 });
    fireEvent.pointerUp(image, { clientX: 120, clientY: 210 });
    fireEvent.click(image, { clientX: 120, clientY: 210 });
    expect(shownSrc()).toBe(SOURCES[1]);
    expect(screen.getByRole('img', { name: 'Produit' })).not.toHaveStyle({ transform: 'scale(2.2)' });
    expect(onClose).not.toHaveBeenCalled();
    const next = screen.getByRole('img', { name: 'Produit' });
    fireEvent.pointerDown(next, { clientX: 100, clientY: 200 });
    fireEvent.pointerUp(next, { clientX: 300, clientY: 200 });
    expect(shownSrc()).toBe(SOURCES[0]);
  });

  it('shows no arrows for a single image', () => {
    render(<ImageViewer src={SOURCES[0]} alt="Produit" onClose={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Image suivante' })).not.toBeInTheDocument();
  });
});
