import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import KioskInstallPage, { KioskAppLauncher } from '../pages/kiosk/KioskInstallPage';
import { KioskRequestError, KioskService } from '../utils/kioskService';
import { installPlatform, manifestHrefFor, rememberKioskToken, rememberedKioskToken } from '../utils/kioskApp';
import manifest from '../../public/kiosk-manifest.webmanifest?raw';
import stockyManifest from '../../public/manifest.json?raw';
import indexHtml from '../../index.html?raw';
import { kioskManifestFor, kioskManifestMiddleware } from '../../kiosk-manifest.js';

vi.mock('../utils/kioskService', () => ({
  KioskRequestError: class KioskRequestError extends Error {
    constructor(message: string, readonly status: number | null, readonly serverMessage: string | null) { super(message); }
  },
  KioskService: { loadPublic: vi.fn() },
}));

const TOKEN = '00000000-0000-4000-8000-000000000000';
const load = vi.mocked(KioskService.loadPublic);

afterEach(() => { vi.clearAllMocks(); localStorage.clear(); });

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/kiosk/:token" element={<Where />} />
        <Route path="/kiosk/:token/install" element={<KioskInstallPage />} />
        <Route path="/kiosk/app" element={<KioskAppLauncher />} />
      </Routes>
    </MemoryRouter>,
  );
}

function mockProfile() {
  load.mockResolvedValue({ profile: { id: 'p1', name: 'Showroom Maârif', company_name: 'Cuisimat', accent_color: '#e30613' } as never, brands: [] });
}

describe('kiosk app helpers', () => {
  it('recognises iPads, including those that present themselves as a Mac', () => {
    expect(installPlatform('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 5)).toBe('ios');
    expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(installPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('other');
    expect(installPlatform('Mozilla/5.0 (Linux; Android 14; SM-X710)', 10)).toBe('android');
  });

  it('only remembers real kiosk links', () => {
    rememberKioskToken('../../admin');
    expect(rememberedKioskToken()).toBeNull();
    rememberKioskToken(TOKEN);
    expect(rememberedKioskToken()).toBe(TOKEN);
  });
});

describe('KioskInstallPage', () => {
  it('installs in one tap where the browser allows it', async () => {
    mockProfile();
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByRole('heading', { name: 'Kiosque · Showroom Maârif' })).toBeInTheDocument();
    expect(rememberedKioskToken()).toBe(TOKEN);

    const prompt = vi.fn(async () => undefined);
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome: 'accepted' }) });
    act(() => { window.dispatchEvent(event); });
    fireEvent.click(screen.getByRole('button', { name: /Installer l’application/ }));
    expect(await screen.findByText('Application installée')).toBeInTheDocument();
    expect(prompt).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('explains the home-screen steps when there is no install prompt', async () => {
    mockProfile();
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText('Ajouter le kiosque à l’écran d’accueil')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Ouvrir le kiosque sans l’installer/ })).toHaveAttribute('href', `/kiosk/${TOKEN}`);
  });

  it('says when the link no longer exists, and keeps the kiosk the tablet already opens', async () => {
    const WORKING = '11111111-1111-4111-8111-111111111111';
    rememberKioskToken(WORKING);
    load.mockRejectedValue(new KioskRequestError('gone', 404, null));
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText(/n’existe plus ou a été renouvelé/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Installer/ })).not.toBeInTheDocument();
    expect(rememberedKioskToken()).toBe(WORKING);
  });

  it('goes straight to the kiosk when opened from the home-screen icon', async () => {
    mockProfile();
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: query === '(display-mode: standalone)' })) as typeof window.matchMedia;
    try {
      renderAt(`/kiosk/${TOKEN}/install`);
      expect(await screen.findByTestId('where')).toHaveTextContent(`/kiosk/${TOKEN}`);
    } finally {
      window.matchMedia = matchMedia;
    }
  });
});

type Manifest = { id: string; name: string; short_name: string; start_url: string; scope: string; display: string; icons: Array<{ src: string; sizes: string }> };

describe('kiosk app manifest', () => {
  it('starts inside its own scope, which leaves the staff pages out', () => {
    const data = JSON.parse(manifest) as Manifest;
    expect(data.start_url.startsWith(data.scope)).toBe(true);
    expect('/kiosk-admin'.startsWith(data.scope)).toBe(false);
    expect(`/kiosk/${TOKEN}`.startsWith(data.scope)).toBe(true);
    expect(data.display).toBe('fullscreen');
  });

  it('is a different app from Stocky, so a device can install both', () => {
    const kiosk = JSON.parse(manifest) as Manifest;
    const stocky = JSON.parse(stockyManifest) as Manifest;
    expect(stocky).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
    expect(kiosk.id).toBe('/kiosk/app');
    expect(kiosk.id).not.toBe(stocky.id);
    expect(kiosk.name).not.toBe(stocky.name);
    expect(kiosk.icons.length).toBeGreaterThan(0);
    expect(kiosk.icons.every(icon => icon.src !== '/icon-192.png' && icon.src !== '/icon-512.png')).toBe(true);
  });

  it('is made for each kiosk, with a start address that carries the kiosk link', () => {
    const data = JSON.parse(kioskManifestFor(manifest, TOKEN)) as Manifest;
    const base = JSON.parse(manifest) as Manifest;
    expect(data.start_url).toBe(`/kiosk/${TOKEN}/app`);
    expect(data.start_url.startsWith(data.scope)).toBe(true);
    // Same app identity for every kiosk: a tablet switched to another kiosk keeps one kiosk app.
    expect({ ...data, start_url: base.start_url }).toEqual(base);
  });

  it('is served at /kiosk/<token>/app.webmanifest, and nothing else is', () => {
    const serve = kioskManifestMiddleware(() => manifest);
    const answer = (url: string, method = 'GET') => {
      const res = { statusCode: 0, headers: {} as Record<string, string>, body: undefined as string | undefined,
        setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; }, end(body?: string) { this.body = body; } };
      const next = vi.fn();
      serve({ url, method } as never, res as never, next);
      return { res, next };
    };
    const { res, next } = answer(`/kiosk/${TOKEN}/app.webmanifest`);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/manifest+json');
    expect(JSON.parse(res.body || '{}').start_url).toBe(`/kiosk/${TOKEN}/app`);
    for (const url of ['/kiosk/app.webmanifest', '/kiosk/../../etc/app.webmanifest', `/kiosk/${TOKEN}/install`, '/manifest.json']) {
      expect(answer(url).next).toHaveBeenCalled();
    }
    expect(answer(`/kiosk/${TOKEN}/app.webmanifest`, 'POST').next).toHaveBeenCalled();
  });
});

describe('manifest linked by each page', () => {
  const head = indexHtml.slice(indexHtml.indexOf('<head>') + 6, indexHtml.indexOf('</head>'));
  const script = head.slice(head.indexOf('<script>') + 8, head.indexOf('</script>'));

  /** Runs the inline script of index.html the way the browser does, at `path`. */
  function load(path: string) {
    window.history.replaceState({}, '', path);
    document.head.innerHTML = head.replace(/<script>[\s\S]*?<\/script>/, '');
    new Function(script)();
    return {
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute('content'),
    };
  }

  afterEach(() => { document.head.innerHTML = ''; window.history.replaceState({}, '', '/'); });

  it.each([
    ['/', '/manifest.json', 'Stocky'],
    ['/quotes-history', '/manifest.json', 'Stocky'],
    ['/kiosk-admin', '/manifest.json', 'Stocky'],
    [`/kiosk/${TOKEN}`, `/kiosk/${TOKEN}/app.webmanifest`, 'Kiosque'],
    [`/kiosk/${TOKEN}/install`, `/kiosk/${TOKEN}/app.webmanifest`, 'Kiosque'],
    [`/kiosk/${TOKEN}/app`, `/kiosk/${TOKEN}/app.webmanifest`, 'Kiosque'],
    ['/kiosk/app', '/kiosk-manifest.webmanifest', 'Kiosque'],
  ])('%s links %s', (path, href, title) => {
    expect(load(path)).toEqual({ manifest: href, title });
    expect(manifestHrefFor(path)).toBe(href);
  });
});

describe('KioskAppLauncher', () => {
  it('opens the kiosk this tablet was set up with', async () => {
    rememberKioskToken(TOKEN);
    renderAt('/kiosk/app');
    expect(await screen.findByTestId('where')).toHaveTextContent(`/kiosk/${TOKEN}`);
  });

  it('asks for the install link on a tablet that was never set up', () => {
    renderAt('/kiosk/app');
    expect(screen.getByRole('heading', { name: 'Kiosque à configurer' })).toBeInTheDocument();
  });
});
