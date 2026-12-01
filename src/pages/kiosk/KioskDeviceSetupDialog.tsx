import { useState } from 'react';
import { Loader2, MonitorSmartphone, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { endAuthSession } from '../../utils/session';
import { KioskService } from '../../utils/kioskService';
import { setKioskDevice } from '../../utils/kioskApp';
import { hardNavigate } from '../../utils/hardNavigate';

// How long signing out of Supabase may hold up the setup (it calls the
// server); past that the local copy is removed anyway, see below.
const SIGN_OUT_WAIT_MS = 4000;

/**
 * Supabase keeps its session on the device when the sign-out request fails
 * (offline, server error). A public tablet must not carry a staff session
 * that refreshes itself for weeks, so the stored copy is removed by hand.
 */
function forgetStoredAuthSession() {
  for (const store of [localStorage, sessionStorage]) {
    try {
      const keys = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((key): key is string => !!key && /^sb-.+-auth-token/.test(key));
      keys.forEach(key => store.removeItem(key));
    } catch { /* storage disabled: nothing stored either */ }
  }
}

/**
 * Turns the device in hand into this kiosk's tablet: its kiosk app opens this
 * kiosk at every start and nobody stays signed in to Stocky on it. The back
 * office stays reachable on the device, in the browser and the Stocky app,
 * after signing in again.
 */
export function KioskDeviceSetupDialog({ profile, onClose }: { profile: { name: string; public_token: string }; onClose: () => void }) {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirm = async () => {
    setBusy(true);
    setError('');
    if (!setKioskDevice(profile.public_token)) {
      setBusy(false);
      setError('Impossible d’enregistrer le réglage sur cet appareil (navigation privée ou stockage désactivé).');
      return;
    }
    // The Supabase sign-out is asynchronous and the page is about to be
    // replaced: wait for it here instead of leaving it to logout().
    await Promise.race([endAuthSession(), new Promise(resolve => setTimeout(resolve, SIGN_OUT_WAIT_MS))]);
    forgetStoredAuthSession();
    logout();
    // A full page load, not a route change: index.html then serves the kiosk
    // manifest and icons, so "Add to Home Screen" installs the kiosk.
    hardNavigate(KioskService.installUrl(profile.public_token));
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" onMouseDown={event => { if (!busy && event.currentTarget === event.target) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="kiosk-device-title" className="w-full max-w-md rounded-2xl bg-background p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h2 id="kiosk-device-title" className="flex items-center gap-2 text-lg font-bold"><MonitorSmartphone className="h-5 w-5 text-primary" />Installer sur cet appareil</h2>
          <button onClick={onClose} disabled={busy} aria-label="Fermer" className="rounded-lg p-2 hover:bg-accent disabled:opacity-40"><X className="h-5 w-5" /></button>
        </div>
        <ul className="mt-4 list-disc space-y-2 ps-5 text-sm">
          <li>Cet appareil ouvrira directement le kiosque « {profile.name} », sans connexion, à chaque ouverture de l’application Kiosque.</li>
          <li>Votre session Stocky sera fermée sur cet appareil. Stocky reste disponible dans le navigateur et dans l’application Stocky : il suffit de se reconnecter.</li>
          <li>Pour quitter le mode kiosque : touchez 5 fois de suite le logo sur l’écran d’accueil du kiosque, puis « Quitter ».</li>
        </ul>
        <p className="mt-3 text-sm text-muted-foreground">La page suivante indique comment ajouter le kiosque à l’écran d’accueil.</p>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} disabled={busy} className="h-10 rounded-lg border px-4 text-sm font-medium hover:bg-accent disabled:opacity-40">Annuler</button>
          <button onClick={confirm} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}Configurer cet appareil
          </button>
        </div>
      </div>
    </div>
  );
}
