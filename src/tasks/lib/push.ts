import { supabase } from '@/integrations/supabase/client';

// VAPID public key (safe to ship in the client). Override per-deploy with
// VITE_VAPID_PUBLIC_KEY; the default is the public half of the VAPID_* secrets
// in Supabase.
const VAPID_PUBLIC_KEY =
  (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY ||
  'BB_-rhs5Jera4NSV1h82q6N-xXtZShRDyQVO2As6ySa5jH56gPkn-IfFAGevOv9L0jw6DYPgBokh1Ikh03BGwok';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/** A device subscribed with an older key cannot be reached: it must subscribe again. */
function usesCurrentKey(sub: PushSubscription): boolean {
  const key = sub.options?.applicationServerKey;
  if (!key) return true;
  const mine = urlBase64ToUint8Array(VAPID_PUBLIC_KEY), theirs = new Uint8Array(key);
  return theirs.length === mine.length && theirs.every((byte, i) => byte === mine[i]);
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function pushPermission(): NotificationPermission | 'unsupported' {
  if (!pushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function isPushEnabled(): Promise<boolean> {
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;
  const sub = await reg.pushManager.getSubscription();
  return !!sub && usesCurrentKey(sub);
}

/** This device's push address, when notifications are on. */
export async function pushEndpoint(): Promise<string | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription())?.endpoint ?? null;
}

async function persistSubscription(userId: string, sub: PushSubscription) {
  const json = sub.toJSON();
  const keys = json.keys || ({} as Record<string, string>);
  return supabase.from('push_subscriptions').upsert(
    {
      user_id: userId,
      endpoint: json.endpoint!,
      p256dh: keys.p256dh,
      auth: keys.auth,
      user_agent: navigator.userAgent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'endpoint' }
  );
}

// Requests permission (if needed), subscribes via the SW, and stores the
// subscription. Returns true when push is active; false when permission was
// declined; throws (with a readable message) on a real failure.
export async function enablePush(userId: string): Promise<boolean> {
  if (!pushSupported()) throw new Error('Notifications non supportées par ce navigateur.');

  const permission = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permission !== 'granted') return false;

  // Ensure an active service worker exists — the index.html registration may
  // have failed or raced, leaving navigator.serviceWorker.ready pending forever.
  try { await navigator.serviceWorker.register('/sw.js'); } catch { /* already registered */ }
  const reg = await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  if (sub && !usesCurrentKey(sub)) {
    await sub.unsubscribe();
    sub = null;
  }
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
    });
  }
  const { error } = await persistSubscription(userId, sub);
  if (error) throw new Error("Abonnement non enregistré (la table push_subscriptions existe-t-elle ?) : " + error.message);
  return true;
}

export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    const endpoint = sub.toJSON().endpoint;
    await sub.unsubscribe().catch(() => {});
    if (endpoint) await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
  }
}
