import { kioskDeviceRedirect } from './utils/kioskApp';
import { hardNavigate } from './utils/hardNavigate';

/**
 * The installed kiosk app must show its kiosk, never the Stocky login, even
 * when something brings its window to a Stocky page (see kioskDeviceRedirect;
 * browser tabs and the Stocky app are not concerned). This module is
 * main.tsx's first import, so it runs before the app's modules are evaluated
 * (the Supabase client among them) and main.tsx skips rendering entirely when
 * it redirects: no login screen can flash first.
 */
function redirectKioskDevice(): boolean {
  const target = kioskDeviceRedirect(window.location.pathname);
  if (!target) return false;
  hardNavigate(target);
  return true;
}

export const kioskDeviceRedirected = redirectKioskDevice();
