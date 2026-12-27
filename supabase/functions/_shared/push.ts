// Phone notifications (web push) sent by the server itself, to the devices where
// a person turned them on. send-push is the version the app calls.

interface PushNote { title: string; body: string; url: string; tag: string }

export interface PushResult {
  /** False when the server has no VAPID keys: nothing can be sent. */
  configured: boolean;
  devices: number;
  sent: number;
}

/** Sends to every device of these people, or to one of their devices only. */
// deno-lint-ignore no-explicit-any
export async function pushTo(db: any, userIds: string[], note: PushNote, endpoint?: string): Promise<PushResult> {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY"), privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey) {
    console.warn("[push] VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is missing");
    return { configured: false, devices: 0, sent: 0 };
  }
  if (!userIds.length) return { configured: true, devices: 0, sent: 0 };
  let query = db.from("push_subscriptions").select("endpoint, p256dh, auth").in("user_id", userIds);
  if (endpoint) query = query.eq("endpoint", endpoint);
  const { data, error } = await query;
  if (error) throw error;
  if (!data?.length) return { configured: true, devices: 0, sent: 0 };
  const { default: webpush } = await import("npm:web-push@3.6.7");
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", publicKey, privateKey);
  const stale: string[] = [];
  let sent = 0;
  await Promise.all(data.map(async (s: { endpoint: string; p256dh: string; auth: string }) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note));
      sent++;
    } catch (e) {
      const { statusCode, body } = e as { statusCode?: number; body?: string };
      // 404 and 410: the device removed Stocky or turned notifications off.
      if (statusCode === 404 || statusCode === 410) stale.push(s.endpoint);
      else console.warn("[push] refused:", statusCode ?? "", String(body || (e as Error).message).slice(0, 200));
    }
  }));
  if (stale.length) await db.from("push_subscriptions").delete().in("endpoint", stale);
  return { configured: true, devices: data.length, sent };
}
