import { kioskDeviceRedirect } from './utils/kioskApp';
import { hardNavigate } from './utils/hardNavigate';

/**
 * A kiosk tablet must open its kiosk, never the Stocky login: the operating
 * system can start the installed app on "/" (see kioskDeviceRedirect). This
 * module is main.tsx's first import, so it runs before the app's modules are
 * evaluated (the Supabase client among them) and main.tsx skips rendering
 * entirely when it redirects: no login screen can flash first.
 */
function redirectKioskDevice(): boolean {
  const target = kioskDeviceRedirect(window.location.pathname);
  if (!target) return false;
  hardNavigate(target);
  return true;
}

export const kioskDeviceRedirected = redirectKioskDevice();
