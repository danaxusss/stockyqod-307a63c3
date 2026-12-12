import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KioskPage from '../pages/kiosk/KioskPage';
import KioskInstallPage, { KioskAppLauncher, KioskAppStart } from '../pages/kiosk/KioskInstallPage';
import KioskAdminPage from '../pages/kiosk/KioskAdminPage';
import { KioskDeviceSetupDialog } from '../pages/kiosk/KioskDeviceSetupDialog';
import { EXIT_DIALOG_MS } from '../pages/kiosk/KioskExit';
import { KioskRequestError, KioskService } from '../utils/kioskService';
import {
  isKioskDevice, kioskAppWindowToken, kioskDeviceRedirect, kioskDeviceToken, markKioskAppWindow, rememberKioskToken,
  rememberedKioskToken, setKioskDevice,
} from '../utils/kioskApp';

// jsdom cannot navigate: every full page load goes through this spy.
const nav = vi.hoisted(() => ({ hardNavigate: vi.fn(), pending: false }));
vi.mock('../utils/hardNavigate', () => ({
  hardNavigate: (url: string) => { nav.pending = true; nav.hardNavigate(url); },
  hardNavigationPending: () => nav.pending,
}));

const auth = vi.hoisted(() => ({ logout: vi.fn(), endAuthSession: vi.fn(async () => undefined) }));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ logout: auth.logout }) }));
vi.mock('../utils/session', () => ({ endAuthSession: auth.endAuthSession }));
// main.tsx is tested as the real entry point; App is replaced by a stand-in login gate.
vi.mock('../App.tsx', () => ({ default: () => <p>Écran de connexion Stocky</p> }));
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

vi.mock('../utils/kioskService', () => ({
  KioskRequestError: class KioskRequestError extends Error {
    constructor(message: string, readonly status: number | null, readonly serverMessage: string | null) { super(message); }
  },
  KioskService: {
    loadPublic: vi.fn(),
    listPublicProducts: vi.fn(),
    listPublicBrands: vi.fn(),
    submit: vi.fn(),
    imageUrl: vi.fn(() => null),
    productImages: vi.fn(async () => []),
    adminBootstrap: vi.fn(),
    listRequests: vi.fn(),
    publicUrl: (token: string) => `https://stocky.test/kiosk/${token}`,
    installUrl: (token: string) => `https://stocky.test/kiosk/${token}/install`,
  },
}));

const service = vi.mocked(KioskService);
const TOKEN = '00000000-0000-4000-8000-000000000000';
const OTHER = '11111111-1111-4111-8111-111111111111';

beforeEach(() => { nav.pending = false; });
afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  setDisplay(null);
});

/**
 * How the page is shown: 'tab' a browser tab, 'app' an installed app started
 * by the operating system (no referrer), 'app-from-page' an installed app
 * window that came to this page from another page of the site, 'ios-app' an
 * iPad home-screen app (navigator.standalone).
 */
const originalMatchMedia = window.matchMedia;
function setDisplay(mode: null | 'tab' | 'app' | 'app-from-page' | 'ios-app') {
  const installed = mode === 'app' || mode === 'app-from-page' || mode === 'ios-app';
  window.matchMedia = mode === null ? originalMatchMedia
    : ((query: string) => ({ media: query, matches: installed && query === '(display-mode: standalone)', addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  if (mode === 'ios-app') Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
  else delete (navigator as { standalone?: boolean }).standalone;
  if (mode === 'app-from-page') Object.defineProperty(document, 'referrer', { value: 'https://stocky.test/kiosk-admin', configurable: true });
  else delete (document as { referrer?: string }).referrer;
}

function mockKiosk() {
  service.loadPublic.mockResolvedValue({
    profile: {
      id: 'profile-1', name: 'Showroom', company_name: 'Cuisimat', greeting_title: 'Bienvenue chez Cuisimat', greeting_message: 'Préparez votre demande.',
      logo_url: null, accent_color: '#2563eb', language: 'fr', customer_languages: ['fr', 'en'], allow_deferred_contact: true,
      success_screen_seconds: 20, grid_columns: 0, show_prices: true, price_mode: 'retail', require_email: false,
      show_availability: true, inactivity_timeout_seconds: 180,
    } as never,
    brands: [],
  });
  service.listPublicProducts.mockResolvedValue({ products: [], total: 0, page: 0, page_size: 24 } as never);
  service.listPublicBrands.mockRejectedValue(new Error('Invalid action'));
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/kiosk/:token" element={<KioskPage />} />
        <Route path="/kiosk/:token/install" element={<KioskInstallPage />} />
        <Route path="/kiosk/app" element={<KioskAppLauncher />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('kiosk device mode', () => {
  it('is only set for real kiosk links', () => {
    expect(setKioskDevice('../../admin')).toBe(false);
    expect(isKioskDevice()).toBe(false);
    expect(setKioskDevice(TOKEN)).toBe(true);
    expect(kioskDeviceToken()).toBe(TOKEN);
  });

  it('is never set by merely visiting a kiosk or its install page', async () => {
    mockKiosk();
    renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(rememberedKioskToken()).toBe(TOKEN);
    expect(isKioskDevice()).toBe(false);

    renderAt(`/kiosk/${OTHER}/install`);
    expect(await screen.findByText('Ajouter le kiosque à l’écran d’accueil')).toBeInTheDocument();
    expect(isKioskDevice()).toBe(false);
  });

  it('leaves browser tabs and the Stocky app alone, even on a kiosk device', () => {
    setKioskDevice(TOKEN);
    for (const mode of ['tab', 'app'] as const) {
      setDisplay(mode);
      expect(kioskDeviceRedirect('/')).toBeNull();
      expect(kioskDeviceRedirect('/quotes-history')).toBeNull();
      expect(kioskDeviceRedirect('/kiosk-admin')).toBeNull();
    }
  });

  it('sends every Stocky page of the kiosk app window to the kiosk, and leaves the public pages alone', () => {
    expect(kioskDeviceRedirect('/')).toBeNull();
    markKioskAppWindow(TOKEN);
    expect(kioskDeviceRedirect('/')).toBe(`/kiosk/${TOKEN}`);
    expect(kioskDeviceRedirect('/quotes-history')).toBe(`/kiosk/${TOKEN}`);
    expect(kioskDeviceRedirect('/kiosk-admin')).toBe(`/kiosk/${TOKEN}`);
    expect(kioskDeviceRedirect(`/kiosk/${OTHER}`)).toBeNull();
    expect(kioskDeviceRedirect('/kiosk/app')).toBeNull();
    expect(kioskDeviceRedirect('/share/abc')).toBeNull();
    expect(kioskDeviceRedirect('/track/abc')).toBeNull();
  });

  it('keeps an iPad kiosk app set up before this change on its kiosk (home-screen apps have their own storage)', () => {
    setKioskDevice(TOKEN);
    setDisplay('ios-app');
    expect(kioskDeviceRedirect('/')).toBe(`/kiosk/${TOKEN}`);
    // Without device mode inside it, an iPad home-screen app on "/" is the Stocky app.
    localStorage.clear();
    expect(kioskDeviceRedirect('/')).toBeNull();
  });
});

describe('app start on a kiosk device', () => {
  async function start(path: string) {
    window.history.replaceState({}, '', path);
    document.body.innerHTML = '<div id="root"></div>';
    vi.resetModules();
    await act(async () => { await import('../main'); });
  }

  for (const path of ['/', '/quotes-history']) {
    it(`replaces ${path} with the kiosk in the kiosk app's window, before anything renders`, async () => {
      setKioskDevice(OTHER);
      markKioskAppWindow(TOKEN);
      await start(path);
      expect(nav.hardNavigate).toHaveBeenCalledWith(`/kiosk/${TOKEN}`);
      expect(document.getElementById('root')).toBeEmptyDOMElement();
      expect(screen.queryByText('Écran de connexion Stocky')).not.toBeInTheDocument();
    });

    it(`opens Stocky on ${path} in a browser tab of a kiosk device`, async () => {
      setKioskDevice(TOKEN);
      await start(path);
      expect(nav.hardNavigate).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument());
    });

    it(`opens Stocky on ${path} in the installed Stocky app of a kiosk device`, async () => {
      setKioskDevice(TOKEN);
      setDisplay('app');
      await start(path);
      expect(nav.hardNavigate).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument());
    });
  }

  for (const path of [`/kiosk/${OTHER}`, '/kiosk/app', `/kiosk/${OTHER}/app`, '/share/abc', '/track/abc']) {
    it(`leaves ${path} alone`, async () => {
      setKioskDevice(TOKEN);
      markKioskAppWindow(TOKEN);
      await start(path);
      expect(nav.hardNavigate).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument());
    });
  }

  it('starts Stocky normally on an ordinary device, even after a kiosk visit', async () => {
    rememberKioskToken(TOKEN);
    await start('/');
    expect(nav.hardNavigate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument());
  });
});

describe('KioskAppStart (/kiosk/<token>/app, where the installed kiosk app starts)', () => {
  function renderStart() {
    return render(
      <MemoryRouter initialEntries={[`/kiosk/${TOKEN}/app`]}>
        <Routes>
          <Route path="/kiosk/:token" element={<KioskPage />} />
          <Route path="/kiosk/:token/app" element={<KioskAppStart />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('marks this window as the kiosk app and opens the kiosk in its address', async () => {
    mockKiosk();
    renderStart();
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(service.loadPublic).toHaveBeenCalledWith(TOKEN);
    expect(kioskAppWindowToken()).toBe(TOKEN);
    expect(isKioskDevice()).toBe(false);
  });

  it('opens the kiosk staff set this device up with', async () => {
    mockKiosk();
    setKioskDevice(OTHER);
    renderStart();
    await waitFor(() => expect(service.loadPublic).toHaveBeenCalledWith(OTHER));
    expect(kioskAppWindowToken()).toBe(OTHER);
  });
});

describe('KioskAppLauncher', () => {
  it('prefers the kiosk staff set this device up with over the last kiosk visited', async () => {
    mockKiosk();
    setKioskDevice(TOKEN);
    rememberKioskToken(OTHER);
    renderAt('/kiosk/app');
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(service.loadPublic).toHaveBeenCalledWith(TOKEN);
    expect(service.loadPublic).not.toHaveBeenCalledWith(OTHER);
    expect(kioskAppWindowToken()).toBe(TOKEN);
  });

  it('falls back to the last kiosk visited on a tablet set up before device mode existed', async () => {
    mockKiosk();
    rememberKioskToken(OTHER);
    renderAt('/kiosk/app');
    await waitFor(() => expect(service.loadPublic).toHaveBeenCalledWith(OTHER));
  });
});

describe('admin: Installer sur cet appareil', () => {
  it('is offered on each kiosk card', async () => {
    service.adminBootstrap.mockResolvedValue({
      profiles: [{ id: 'p1', company_id: 'c1', name: 'Showroom', enabled: true, public_token: TOKEN, accent_color: '#2563eb' }],
      companies: [{ id: 'c1', name: 'Cuisimat' }], users: [],
      permissions: { can_manage_profiles: false, can_assign_requests: false, is_superadmin: false },
    } as never);
    service.listRequests.mockResolvedValue({ requests: [], total: 0 } as never);
    render(<MemoryRouter><KioskAdminPage /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Liens & réglages/ }));
    fireEvent.click(screen.getByRole('button', { name: /Installer sur cet appareil/ }));
    expect(screen.getByRole('dialog', { name: /Installer sur cet appareil/ })).toHaveTextContent('Cet appareil ouvrira directement le kiosque « Showroom », sans connexion');
  });

  it('explains what happens, and changes nothing when cancelled', () => {
    const onClose = vi.fn();
    render(<KioskDeviceSetupDialog profile={{ name: 'Showroom', public_token: TOKEN }} onClose={onClose} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Cet appareil ouvrira directement le kiosque « Showroom », sans connexion, à chaque ouverture de l’application Kiosque.');
    expect(dialog).toHaveTextContent('Votre session Stocky sera fermée sur cet appareil. Stocky reste disponible dans le navigateur et dans l’application Stocky');
    expect(dialog).toHaveTextContent('touchez 5 fois de suite le logo sur l’écran d’accueil du kiosque, puis « Quitter »');
    fireEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(onClose).toHaveBeenCalled();
    expect(isKioskDevice()).toBe(false);
    expect(auth.logout).not.toHaveBeenCalled();
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });

  it('sets the device, signs out of Stocky and Supabase, then loads the install page', async () => {
    const order: string[] = [];
    auth.endAuthSession.mockImplementation(async () => { order.push('supabase'); });
    auth.logout.mockImplementation(() => order.push('logout'));
    nav.hardNavigate.mockImplementation(() => order.push('navigate'));
    // Left behind by a sign-out that could not reach the server.
    localStorage.setItem('sb-fake-auth-token', '{"access_token":"x"}');
    render(<KioskDeviceSetupDialog profile={{ name: 'Showroom', public_token: TOKEN }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Configurer cet appareil/ }));
    await waitFor(() => expect(nav.hardNavigate).toHaveBeenCalledWith(`https://stocky.test/kiosk/${TOKEN}/install`));
    expect(kioskDeviceToken()).toBe(TOKEN);
    expect(order).toEqual(['supabase', 'logout', 'navigate']);
    expect(localStorage.getItem('sb-fake-auth-token')).toBeNull();
  });
});

describe('leaving kiosk mode from the welcome screen', () => {
  async function welcome() {
    mockKiosk();
    renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
  }
  const tap = (times: number, gapMs: number) => {
    for (let i = 0; i < times; i += 1) {
      if (i) act(() => { vi.advanceTimersByTime(gapMs); });
      fireEvent.click(screen.getByTestId('kiosk-exit-zone'));
    }
  };

  it('opens after 5 taps on the logo within 3 seconds, and leaves to the Stocky login', async () => {
    setKioskDevice(TOKEN);
    markKioskAppWindow(TOKEN);
    await welcome();
    tap(5, 500);
    const dialog = screen.getByRole('dialog', { name: 'Mode kiosque' });
    expect(dialog).toHaveTextContent('Quitter le mode kiosque sur cet appareil ? Stocky demandera de se connecter.');
    fireEvent.click(screen.getByRole('button', { name: 'Quitter' }));
    expect(isKioskDevice()).toBe(false);
    // The window stops being the kiosk app too, or "/" would bounce back to the kiosk.
    expect(kioskAppWindowToken()).toBeNull();
    expect(kioskDeviceRedirect('/')).toBeNull();
    expect(nav.hardNavigate).toHaveBeenCalledWith('/');
  });

  it('"Rester" keeps the device a kiosk; a forgotten dialog closes itself', async () => {
    setKioskDevice(TOKEN);
    await welcome();
    tap(5, 100);
    fireEvent.click(screen.getByRole('button', { name: 'Rester' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    tap(5, 100);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(EXIT_DIALOG_MS); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(isKioskDevice()).toBe(true);
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });

  it('does not open after 4 taps, or after slow taps', async () => {
    setKioskDevice(TOKEN);
    await welcome();
    tap(4, 300);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(4000); });
    tap(5, 900);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is not there on a device that is not a kiosk', async () => {
    await welcome();
    expect(screen.queryByTestId('kiosk-exit-zone')).not.toBeInTheDocument();
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByText('Cuisimat'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('leaves the language buttons working', async () => {
    setKioskDevice(TOKEN);
    await welcome();
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(screen.getByRole('button', { name: /Start/ })).toBeInTheDocument();
    tap(5, 100);
    expect(screen.getByRole('dialog', { name: 'Kiosk mode' })).toHaveTextContent('Leave kiosk mode on this device?');
  });
});

describe('leaving kiosk mode where the kiosk cannot be used', () => {
  it('is offered on the unavailable screen of a kiosk device only', async () => {
    service.loadPublic.mockRejectedValue(new KioskRequestError('Kiosk unavailable', 404, 'Kiosk unavailable'));
    const { unmount } = renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByText('Ce kiosque est indisponible.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quitter le mode kiosque/ })).not.toBeInTheDocument();
    unmount();

    setKioskDevice(TOKEN);
    renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByText('Ce kiosque est indisponible.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Quitter le mode kiosque/ }));
    expect(isKioskDevice()).toBe(false);
    expect(nav.hardNavigate).toHaveBeenCalledWith('/');
  });
});

describe('install page and device mode', () => {
  it('tells staff how to recover when the device is not a kiosk', async () => {
    mockKiosk();
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText(/s’ouvre un jour sur la connexion Stocky au lieu du kiosque : connectez-vous une fois/)).toBeInTheDocument();
    expect(screen.queryByText(/Cette tablette est configurée comme kiosque/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quitter le mode kiosque/ })).not.toBeInTheDocument();
  });

  it('confirms the device is this kiosk, keeps the install steps, and offers the way out', async () => {
    mockKiosk();
    setKioskDevice(TOKEN);
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText('Cette tablette est configurée comme kiosque : elle ouvre directement ce kiosque, sans connexion.')).toBeInTheDocument();
    expect(screen.getByText('Ajouter le kiosque à l’écran d’accueil')).toBeInTheDocument();
    expect(screen.queryByText(/connectez-vous une fois/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Utiliser ce kiosque/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Quitter le mode kiosque/ }));
    expect(isKioskDevice()).toBe(false);
    expect(nav.hardNavigate).toHaveBeenCalledWith('/');
  });

  it('keeps its own kiosk when another kiosk is opened, until staff choose to switch', async () => {
    mockKiosk();
    setKioskDevice(OTHER);
    renderAt(`/kiosk/${TOKEN}/install`);
    const use = await screen.findByRole('button', { name: /Utiliser ce kiosque sur cet appareil/ });
    expect(kioskDeviceToken()).toBe(OTHER);
    fireEvent.click(use);
    expect(kioskDeviceToken()).toBe(TOKEN);
    expect(screen.getByText(/Cette tablette est configurée comme kiosque : elle ouvre directement ce kiosque/)).toBeInTheDocument();
  });

  it('does not offer to switch to a link that no longer exists', async () => {
    service.loadPublic.mockRejectedValue(new KioskRequestError('gone', 404, null));
    setKioskDevice(OTHER);
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText(/n’existe plus ou a été renouvelé/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Utiliser ce kiosque/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Quitter le mode kiosque/ })).toBeInTheDocument();
    expect(kioskDeviceToken()).toBe(OTHER);
  });
});

describe('install page started as an app', () => {
  it('is the kiosk app when the home-screen icon starts it (iPad apps added before the per-kiosk start address)', async () => {
    mockKiosk();
    setDisplay('ios-app');
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(kioskAppWindowToken()).toBe(TOKEN);
  });

  it('shows the install steps when staff open it from inside the installed Stocky app', async () => {
    mockKiosk();
    setDisplay('app-from-page');
    renderAt(`/kiosk/${TOKEN}/install`);
    expect(await screen.findByText('Ajouter le kiosque à l’écran d’accueil')).toBeInTheDocument();
    expect(kioskAppWindowToken()).toBeNull();
  });
});

describe('kiosk page started as an app', () => {
  it('marks the window when the home-screen icon starts it, not when it is merely visited', async () => {
    mockKiosk();
    const { unmount } = renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(kioskAppWindowToken()).toBeNull();
    unmount();
    setDisplay('ios-app');
    renderAt(`/kiosk/${TOKEN}`);
    expect(await screen.findByRole('heading', { name: 'Bienvenue chez Cuisimat' })).toBeInTheDocument();
    expect(kioskAppWindowToken()).toBe(TOKEN);
  });
});
