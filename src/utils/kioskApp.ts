import { hardNavigate } from './hardNavigate';

// The installed kiosk app starts on /kiosk/<token>/app: its manifest is made
// for each kiosk (kiosk-manifest.js), so the start address carries the kiosk
// link. Apps installed before that start on /kiosk/app, which opens the kiosk
// remembered here.
const TOKEN_KEY = 'stocky-kiosk-app-token';
const TOKEN_RE = /^[0-9a-f-]{36}$/i;

export function rememberKioskToken(token: string) {
  if (!TOKEN_RE.test(token)) return;
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage disabled: the launcher asks for the link again */ }
}

export function rememberedKioskToken(): string | null {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    return token && TOKEN_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

// "This device is a kiosk": set only by signed-in staff from Demandes kiosque
// ("Installer sur cet appareil"). Kept apart from the remembered token above,
// which any kiosk visit writes (a staff member previewing a kiosk on their own
// computer included) and which therefore must never take over a device.
// It picks the kiosk the old /kiosk/app start address opens and offers the
// way out of kiosk mode; it no longer redirects anything by itself (see
// kioskDeviceRedirect).
const DEVICE_KEY = 'stocky-kiosk-device';

/** Make this device open the kiosk `token` at every start. False when the token is not a kiosk link or storage is unavailable. */
export function setKioskDevice(token: string): boolean {
  if (!TOKEN_RE.test(token)) return false;
  try {
    localStorage.setItem(DEVICE_KEY, token);
    return localStorage.getItem(DEVICE_KEY) === token;
  } catch {
    return false;
  }
}

/** The kiosk this device was set up to open, or null when it is not a kiosk device. */
export function kioskDeviceToken(): string | null {
  try {
    const token = localStorage.getItem(DEVICE_KEY);
    return token && TOKEN_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function isKioskDevice(): boolean {
  return kioskDeviceToken() !== null;
}

export function clearKioskDevice() {
  try { localStorage.removeItem(DEVICE_KEY); } catch { /* storage disabled: nothing was stored either */ }
}

// "This window is the kiosk app": set when the installed kiosk app starts
// (see the kiosk start pages), kept in sessionStorage so that it belongs to
// that one window. localStorage is shared by every tab of the browser and,
// on Android and computers, by every app installed from this site: a flag
// there cannot tell the kiosk app from the Stocky app or an ordinary tab.
const APP_WINDOW_KEY = 'stocky-kiosk-app-window';

export function markKioskAppWindow(token: string) {
  if (!TOKEN_RE.test(token)) return;
  try { sessionStorage.setItem(APP_WINDOW_KEY, token); } catch { /* storage disabled: the start address still opens the kiosk */ }
}

/** The kiosk this window was started on as the installed kiosk app, or null. */
export function kioskAppWindowToken(): string | null {
  try {
    const token = sessionStorage.getItem(APP_WINDOW_KEY);
    return token && TOKEN_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function clearKioskAppWindow() {
  try { sessionStorage.removeItem(APP_WINDOW_KEY); } catch { /* storage disabled: nothing was stored either */ }
}

/**
 * Turn this device back into an ordinary one and open Stocky, which asks for a
 * login. Needs no PIN for that reason. A full page load, so the Stocky
 * manifest and icons come back with it.
 */
export function leaveKioskDevice() {
  clearKioskDevice();
  clearKioskAppWindow();
  hardNavigate('/');
}

// Public pages that must keep working on any device (shared quotes, delivery tracking).
const PUBLIC_PREFIXES = ['/kiosk/', '/share/', '/track/'];

/** An app on the iPad/iPhone home screen: Safari sets navigator.standalone there only. */
function isIosHomeScreenApp(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * Where the page must go instead of `pathname`, or null to stay: the kiosk,
 * when this window is the installed kiosk app and something (the operating
 * system restoring it, a stray link) brings it to a Stocky page, so a kiosk
 * visitor never reaches the staff login.
 *
 * Browser tabs and the installed Stocky app are left alone, on a kiosk device
 * too: the back office stays usable next to the kiosk app.
 *
 * Kiosk apps added to an iPad home screen before the kiosk had its own start
 * address can start on "/". Every home-screen app has its own storage on iOS,
 * so device mode found inside one was set in that very app (from its own
 * login screen, as the install page advised): it keeps opening the kiosk.
 */
export function kioskDeviceRedirect(pathname: string): string | null {
  if (PUBLIC_PREFIXES.some(prefix => pathname.startsWith(prefix))) return null;
  const token = kioskAppWindowToken() || (isIosHomeScreenApp() ? kioskDeviceToken() : null);
  return token ? `/kiosk/${token}` : null;
}

/** Running as the installed app rather than in a browser tab. */
export function isInstalledApp(): boolean {
  const media = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return media('(display-mode: fullscreen)') || media('(display-mode: standalone)') || isIosHomeScreenApp();
}

/**
 * True when the operating system has just started this page as an installed
 * app (home-screen icon, app launcher). A page opened from another page of
 * the site has that page as referrer: staff opening a kiosk's install page
 * from inside the installed Stocky app must get the install steps, not be
 * sent into the kiosk.
 */
export function isAppLaunch(): boolean {
  return isInstalledApp() && !document.referrer;
}

/**
 * The web-app manifest a page links. The inline script in index.html makes
 * the same choice at load time (it cannot import this module); a test keeps
 * them in step. A kiosk page offers that kiosk's own app, whose start address
 * carries the kiosk link; every other page offers the Stocky app. Two ids,
 * two scopes: a device can have both apps installed.
 */
export function manifestHrefFor(pathname: string): string {
  const match = /^\/kiosk\/([^/]+)/.exec(pathname);
  if (!match) return '/manifest.json';
  return TOKEN_RE.test(match[1]) ? `/kiosk/${match[1]}/app.webmanifest` : '/kiosk-manifest.webmanifest';
}

export type InstallPlatform = 'ios' | 'android' | 'other';

export function installPlatform(userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints || 0): InstallPlatform {
  // iPadOS reports itself as a Mac; touch support gives it away.
  if (/iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  return 'other';
}
