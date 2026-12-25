// Phone notifications (web push) sent by the server itself, to the devices where
// a person turned them on. send-push is the version the app calls.

interface PushNote { title: string; body: string; url: string; tag: string }

/** Best effort: returns how many devices were reached. */
// deno-lint-ignore no-explicit-any
export async function pushTo(db: any, userIds: string[], note: PushNote): Promise<number> {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY"), privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  if (!publicKey || !privateKey || !userIds.length) return 0;
  const { data, error } = await db.from("push_subscriptions").select("endpoint, p256dh, auth").in("user_id", userIds);
  if (error) throw error;
  if (!data?.length) return 0;
  const { default: webpush } = await import("npm:web-push@3.6.7");
  webpush.setVapidDetails(Deno.env.get("VAPID_SUBJECT") || "mailto:admin@example.com", publicKey, privateKey);
  const sent = await Promise.allSettled(data.map((s: { endpoint: string; p256dh: string; auth: string }) =>
    webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(note))));
  return sent.filter(r => r.status === "fulfilled").length;
}
