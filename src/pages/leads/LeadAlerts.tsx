import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { btnPrimary, btnSecondary, panel } from '../../components/backoffice/BackOfficeUi';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../hooks/useAuth';
import { enablePush, isPushEnabled, pushEndpoint, pushPermission, pushSupported } from '../../tasks/lib/push';
import { LeadsService } from '../../utils/leadsService';
import { Tag } from './leadsUi';

const LATER_KEY = 'stocky_leads_alerts_later';
const isApplePhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** What stops this device from receiving alerts, if anything. */
function obstacle(): string {
  if (!pushSupported()) {
    return isApplePhone()
      ? 'Sur iPhone et iPad, les alertes marchent seulement dans l’app installée : dans Safari, touchez Partager puis « Sur l’écran d’accueil », et ouvrez Stocky depuis son icône.'
      : 'Ce navigateur ne reçoit pas les notifications.';
  }
  if (pushPermission() === 'denied') {
    return isApplePhone()
      ? 'Les notifications sont bloquées. Autorisez-les dans Réglages > Notifications > Stocky.'
      : 'Les notifications de Stocky sont bloquées. Autorisez-les dans les réglages du navigateur.';
  }
  return '';
}

/** Alerts on this device: null while not known yet. */
function useLeadAlerts() {
  const { showToast } = useToast();
  const { currentUser } = useAuth();
  const userId = currentUser?.id;
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      const enabled = await isPushEnabled().catch(() => false) && pushPermission() !== 'denied';
      if (active) setOn(enabled);
      // The device may be subscribed while the server lost its address, or
      // keeps it under someone else's name: register it again, quietly.
      if (enabled) await enablePush(userId).catch(() => undefined);
    })();
    return () => { active = false; };
  }, [userId]);

  const work = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); }
    catch (e) { showToast({ type: 'error', message: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const sendTest = async () => {
    const endpoint = await pushEndpoint();
    if (!endpoint) { setOn(false); throw new Error('Cet appareil n’est plus abonné. Réactivez les alertes.'); }
    await LeadsService.testAlert(endpoint);
    showToast({ type: 'success', message: 'Notification de test envoyée.' });
  };
  return {
    on, busy,
    test: () => work(sendTest),
    turnOn: () => work(async () => {
      if (!userId) return;
      if (!await enablePush(userId)) throw new Error(obstacle() || 'Autorisez les notifications de Stocky pour recevoir les alertes.');
      setOn(true);
      await sendTest();
    }),
  };
}

/** Offered on the first Leads page until this device receives alerts. */
export function AlertsPrompt() {
  const { on, busy, turnOn } = useLeadAlerts();
  const [later, setLater] = useState(() => { try { return !!localStorage.getItem(LATER_KEY); } catch { return false; } });
  if (on !== false || later) return null;
  const blocked = obstacle();
  const dismiss = () => {
    setLater(true);
    try { localStorage.setItem(LATER_KEY, '1'); } catch { /* storage blocked */ }
  };
  return (
    <section className={`${panel} mb-5 flex flex-wrap items-center gap-3 p-4`} aria-label="Alertes">
      <BellRing className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-56">
        <h2 className="font-semibold">Soyez alerté à chaque nouveau lead</h2>
        <p className="text-sm text-muted-foreground">{blocked || 'Une notification arrive sur cet appareil, même quand Stocky est fermé.'}</p>
      </div>
      <span className="flex gap-2">
        {!blocked && <button className={btnPrimary} disabled={busy} onClick={() => void turnOn()}>{busy ? 'Activation…' : 'Activer'}</button>}
        <button className={btnSecondary} onClick={dismiss}>Plus tard</button>
      </span>
    </section>
  );
}

/** New requests and lasting mailbox problems are pushed to the devices where this is on. */
export function PhoneAlerts() {
  const { on, busy, turnOn, test } = useLeadAlerts();
  if (on === null) return null;
  const blocked = on ? '' : obstacle();
  return (
    <section className={`${panel} flex flex-wrap items-center justify-between gap-3 p-4`}>
      <div className="min-w-0 flex-1 basis-56"><h2 className="font-semibold">Alertes</h2><p className="text-sm text-muted-foreground">{blocked || 'Une notification à chaque demande de prix, et quand une boîte est à réparer.'}</p></div>
      {on ? <span className="flex flex-wrap items-center gap-2"><Tag tone="green">Actives sur cet appareil</Tag><button className={btnSecondary} disabled={busy} onClick={() => void test()}>Tester</button></span>
        : blocked ? <Tag>Indisponibles ici</Tag>
          : <button className={btnSecondary} disabled={busy} onClick={() => void turnOn()}>{busy ? 'Activation…' : 'Activer ici'}</button>}
    </section>
  );
}
