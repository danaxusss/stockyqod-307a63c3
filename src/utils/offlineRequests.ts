import { isNetworkError } from './network';
import { KioskRequestError, KioskService } from './kioskService';
import { offlineStore, type PendingRequest } from './offlineStore';
import { readSession } from './session';

/**
 * Kiosk requests taken without internet, by a client on a kiosk tablet or by
 * staff in sales mode. They wait on the device and are sent when the
 * connection is back. The id goes with the request, so one whose answer was
 * lost is not created twice.
 */

const RETRY_EVERY_MS = 60_000;

const listeners = new Set<() => void>();
export function onPendingRequestsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const changed = () => listeners.forEach(listener => listener());

/** Requests this device may send: those of the public kiosk, and the signed-in user's own. */
export async function pendingRequests(): Promise<PendingRequest[]> {
  const userId = readSession()?.user?.id;
  return (await offlineStore.allRequests())
    .filter(entry => entry.userId === null || entry.userId === userId)
    .sort((a, b) => a.savedAt.localeCompare(b.savedAt));
}

export async function keepRequest(entry: Omit<PendingRequest, 'savedAt' | 'userId'>, staff: boolean): Promise<void> {
  const userId = staff ? readSession()?.user?.id : null;
  if (userId === undefined) throw new Error('Session expirée : reconnectez-vous pour enregistrer cette demande');
  await offlineStore.putRequest({ ...entry, userId, savedAt: new Date().toISOString() });
  changed();
}

/** No answer at all, as opposed to a refusal. */
export const serverUnreachable = (error: unknown) => (error instanceof KioskRequestError ? error.status === null : isNetworkError(error));

async function sendAll(): Promise<void> {
  for (const entry of await pendingRequests()) {
    const offline = { ref: entry.id, savedAt: entry.savedAt };
    try {
      if (entry.userId) await KioskService.agentSubmit(entry.token, entry.customer, entry.items, { deferContact: entry.deferContact, clientId: entry.clientId, offline });
      else await KioskService.submit(entry.token, entry.customer, entry.items, entry.deferContact, offline);
      await offlineStore.deleteRequest(entry.id);
    } catch (error) {
      // Unreachable or busy: the rest waits too.
      if (serverUnreachable(error) || (error instanceof KioskRequestError && error.status === 429)) return;
      await offlineStore.putRequest({ ...entry, error: error instanceof Error ? error.message : 'Erreur inconnue' });
      console.warn('[offline] kiosk request refused:', error);
    }
    changed();
  }
}

let sending: Promise<void> | null = null;
export function sendPendingRequests(): Promise<void> {
  if (!navigator.onLine) return Promise.resolve();
  // One window at a time: two would each send the same request.
  sending ??= (async () => { await (navigator.locks ? navigator.locks.request('stocky-send-requests', sendAll) : sendAll()); })()
    .finally(() => { sending = null; });
  return sending;
}

/** Send at start, when the connection returns, when the app comes back to the front, and every minute. */
export function startPendingRequestsSync(): () => void {
  const run = () => {
    if (document.visibilityState === 'hidden') return;
    sendPendingRequests().catch(error => console.warn('[offline] requests not sent:', error));
  };
  run();
  const timer = setInterval(run, RETRY_EVERY_MS);
  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', run);
  return () => {
    clearInterval(timer);
    window.removeEventListener('online', run);
    document.removeEventListener('visibilitychange', run);
  };
}
