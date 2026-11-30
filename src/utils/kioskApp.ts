import { hardNavigate } from './hardNavigate';

// The installed kiosk app always starts on /kiosk/app (see
// public/kiosk-manifest.webmanifest); it opens the kiosk this tablet was set
// up with, remembered here.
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

/**
 * Turn this device back into an ordinary one and open Stocky, which asks for a
 * login. Needs no PIN for that reason. A full page load, so the Stocky
 * manifest and icons come back with it.
 */
export function leaveKioskDevice() {
  clearKioskDevice();
  hardNavigate('/');
}

// Public pages that must keep working on any device (shared quotes, delivery tracking).
const PUBLIC_PREFIXES = ['/kiosk/', '/share/', '/track/'];

/**
 * Where a kiosk device must go instead of `pathname`, or null to stay.
 * The operating system may start the installed app on "/" (the Stocky
 * manifest's start_url, or the Stocky app whose scope holds the kiosk pages):
 * on a kiosk device that must be the kiosk, never the staff login.
 */
export function kioskDeviceRedirect(pathname: string): string | null {
  const token = kioskDeviceToken();
  if (!token || PUBLIC_PREFIXES.some(prefix => pathname.startsWith(prefix))) return null;
  return `/kiosk/${token}`;
}

/** Running as the installed app rather than in a browser tab. */
export function isInstalledApp(): boolean {
  const media = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return media('(display-mode: fullscreen)') || media('(display-mode: standalone)')
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export type InstallPlatform = 'ios' | 'android' | 'other';

export function installPlatform(userAgent = navigator.userAgent, touchPoints = navigator.maxTouchPoints || 0): InstallPlatform {
  // iPadOS reports itself as a Mac; touch support gives it away.
  if (/iPad|iPhone|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return 'ios';
  if (/Android/.test(userAgent)) return 'android';
  return 'other';
}
