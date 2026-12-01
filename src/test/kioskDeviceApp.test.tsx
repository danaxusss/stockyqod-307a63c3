import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { markKioskAppWindow, setKioskDevice } from '../utils/kioskApp';

// The app shell in the kiosk app's window when a Stocky route is reached while
// it runs (main.tsx covers the start-up itself, see kioskDevice.test.tsx).
const nav = vi.hoisted(() => ({ hardNavigate: vi.fn(), pending: false }));
vi.mock('../utils/hardNavigate', () => ({
  hardNavigate: (url: string) => { nav.pending = true; nav.hardNavigate(url); },
  hardNavigationPending: () => nav.pending,
}));
vi.mock('../context/AppContext', () => ({
  AppProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useAppContext: () => ({ activeLoginModalRole: null, openLoginModal: vi.fn() }),
}));
vi.mock('../hooks/useAuth', () => ({ useAuth: () => ({ isTasksOnly: false, logout: vi.fn() }) }));
vi.mock('../hooks/useUserAuth', () => ({ useUserAuth: () => ({ isAuthenticated: false }) }));
vi.mock('../hooks/useAccess', () => ({ useAccess: () => ({ access: {}, modules: [] }) }));
vi.mock('../components/LoginModal', () => ({ LoginModal: () => <p>Écran de connexion Stocky</p> }));

const TOKEN = '00000000-0000-4000-8000-000000000000';

beforeEach(() => { nav.pending = false; });
afterEach(() => { vi.clearAllMocks(); localStorage.clear(); sessionStorage.clear(); window.history.replaceState({}, '', '/'); });

describe('App on a kiosk device', () => {
  it('shows the Stocky login on an ordinary device', () => {
    render(<App />);
    expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument();
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });

  it('shows the Stocky login in a browser tab of a kiosk device (the back office stays usable)', () => {
    setKioskDevice(TOKEN);
    window.history.replaceState({}, '', '/quotes-history');
    render(<App />);
    expect(screen.getByText('Écran de connexion Stocky')).toBeInTheDocument();
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });

  it('never shows the Stocky login in the kiosk app, and sends the page to the kiosk', () => {
    markKioskAppWindow(TOKEN);
    window.history.replaceState({}, '', '/quotes-history');
    render(<App />);
    expect(screen.queryByText('Écran de connexion Stocky')).not.toBeInTheDocument();
    expect(nav.hardNavigate).toHaveBeenCalledWith(`/kiosk/${TOKEN}`);
  });

  it('does not override a page load already on its way', () => {
    markKioskAppWindow(TOKEN);
    nav.pending = true;
    render(<App />);
    expect(screen.queryByText('Écran de connexion Stocky')).not.toBeInTheDocument();
    expect(nav.hardNavigate).not.toHaveBeenCalled();
  });
});
