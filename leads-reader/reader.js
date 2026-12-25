/**
 * Stocky leads reader.
 *
 * Every minute, for each mailbox connected in Stocky (Leads > Réglages):
 * reads the emails that arrived since last time and hands them to the "leads"
 * function, which sorts them. It never writes to a mailbox: no email is marked
 * as read, moved or deleted.
 *
 * It knows two things only: the function's address and LEADS_READER_KEY. It
 * has no access to the Stocky database. See README.md.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ImapFlow } from 'imapflow';
import { domainFacts, mailboxFacts } from './health.js';
import { loadKeys } from './keys.js';
import { readMessage } from './mail.js';

const MAX_SIZE = 25 * 1024 * 1024;
/** Emails per mailbox and per round, so that a long scan never starves the others. */
const BATCH = 50;
const HOUR = 3_600_000;
/** Between two checks of a mailbox: sooner while something is wrong. */
const CHECK_MS = 30 * 60_000, RECHECK_MS = 5 * 60_000;
/** After a refused password: providers block who insists. A new password is tried at once. */
const REFUSED_MS = 15 * 60_000;

const log = (...parts) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...parts);

export class StockyError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function stocky({ url, key }) {
  return async (action, body) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-leads-reader-key': key },
      body: JSON.stringify({ action, ...body }),
      signal: AbortSignal.timeout(120_000),
    });
    const out = await response.json().catch(() => ({}));
    if (!response.ok) throw new StockyError(response.status, out.error || `HTTP ${response.status}`);
    return out;
  };
}

const connectImap = (box, password) => new ImapFlow({
  host: box.imap_host, port: box.imap_port, secure: true, auth: { user: box.username, pass: password },
  logger: false, connectionTimeout: 30_000, greetingTimeout: 15_000, socketTimeout: 120_000,
});

/** What the person must do, in the words shown in Stocky. */
export function explain(error) {
  if (error?.authenticationFailed) return 'Mot de passe refusé par la boîte mail. Vérifiez-le, ou créez un mot de passe d’application.';
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(error?.code)) return 'Serveur de la boîte mail introuvable.';
  if (['ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'NoConnection'].includes(error?.code)) return 'La boîte mail ne répond pas. Nouvel essai dans une minute.';
  return `Lecture impossible : ${String(error?.message || error).slice(0, 200)}`;
}

/** The mailbox's "Sent" folder, to know which past requests were answered. */
async function sentFolder(client) {
  const folders = await client.list();
  return folders.find(f => f.specialUse === '\\Sent')?.path;
}

/**
 * Reads one mailbox from where it stopped. `call` talks to Stocky, `connect`
 * opens the IMAP connection (replaced in the tests), `onOpen` looks at the open
 * inbox when a check is due.
 */
export async function readMailbox(box, { call, openSecret, connect = connectImap, now = Date.now(), onOpen }) {
  let password;
  try { password = openSecret(box.secret); } catch {
    await call('reader_progress', { mailbox_id: box.id, error: 'Mot de passe illisible par le lecteur. Saisissez-le de nouveau.' });
    return { read: 0, more: false };
  }
  const client = connect(box, password);
  // Without a listener a dropped connection would stop the whole program.
  client.on('error', () => {});
  let read = 0, more = false;
  try {
    await client.connect();
    let position = null;
    const pending = [];
    const inbox = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const validity = Number(client.mailbox.uidValidity), next = client.mailbox.uidNext;
      let from = box.last_uid;
      if (from === null || from === undefined || Number(box.uid_validity) !== validity) {
        // First time, or the provider renumbered the mailbox: go by date.
        const since = box.last_checked_at ? new Date(box.last_checked_at).getTime() - 48 * HOUR : box.scan_days ? now - box.scan_days * 24 * HOUR : null;
        const uids = since === null ? [] : await client.search({ since: new Date(since) }, { uid: true }) || [];
        from = uids.length ? Math.min(...uids) - 1 : next - 1;
      }
      position = { uid_validity: validity, last_uid: from };
      // "n:*" always returns the last email, even an old one.
      const uids = next > from + 1 ? (await client.search({ uid: `${from + 1}:*` }, { uid: true }) || []).filter(uid => uid > from).sort((a, b) => a - b) : [];
      more = uids.length > BATCH;
      for (const uid of uids.slice(0, BATCH)) {
        const info = await client.fetchOne(String(uid), { size: true, internalDate: true }, { uid: true });
        if (!info) { pending.push({ uid }); continue; }
        // Too big to be worth it whole: the beginning holds the text.
        const { source } = await client.fetchOne(String(uid), { source: info.size > MAX_SIZE ? { start: 0, maxLength: 1024 * 1024 } : true }, { uid: true }) || {};
        pending.push({ uid, ...(source ? await readMessage(source, info.internalDate) : {}) });
      }
      if (onOpen) await onOpen(client);
    } finally { inbox.release(); }

    // An old email someone already answered is not a missed request.
    const old = pending.filter(m => m.email && now - new Date(m.email.received_at).getTime() > HOUR);
    if (old.length) {
      const sent = await sentFolder(client).catch(() => null);
      if (sent) {
        const lock = await client.getMailboxLock(sent, { readOnly: true });
        try {
          for (const message of old) {
            const to = message.email.reply_to || message.email.from_email;
            if (!to || to.toLowerCase() === box.email) continue;
            const received = new Date(message.email.received_at);
            const answers = await client.search({ to, since: received }, { uid: true }) || [];
            for (const uid of answers.slice(-10)) {
              const answer = await client.fetchOne(String(uid), { internalDate: true }, { uid: true });
              if (answer && new Date(answer.internalDate) > received) { message.email.answered_at = new Date(answer.internalDate).toISOString(); break; }
            }
          }
        } finally { lock.release(); }
      }
    }
    await client.logout().catch(() => {});

    try {
      for (const message of pending) {
        // A failure here keeps the position before this email: it is tried
        // again next round, and nothing is ever skipped.
        if (message.email) { await call('reader_email', { mailbox_id: box.id, message_key: message.key, email: message.email }); read++; }
        position.last_uid = message.uid;
      }
    } catch (error) {
      await call('reader_progress', { mailbox_id: box.id, ...position, error: error instanceof StockyError ? error.message : 'Stocky ne répond pas. Nouvel essai dans une minute.' });
      return { read, more: false };
    }
    await call('reader_progress', { mailbox_id: box.id, ...position });
  } catch (error) {
    if (error instanceof StockyError) throw error;
    await call('reader_progress', { mailbox_id: box.id, error: explain(error) });
    return { read, more: false, refused: !!error?.authenticationFailed };
  } finally { client.close(); }
  return { read, more };
}

/** Reads one mailbox and, when due, checks its storage and its domain. */
export async function visit(box, options) {
  const { call, checks, refusals, now = Date.now(), dns } = options;
  const login = [box.imap_host, box.username, box.secret].join('\n'), refusal = refusals.get(box.id);
  if (refusal?.login === login && now < refusal.until) return { read: 0, more: false };
  const read = async extra => {
    const result = await readMailbox(box, { ...options, ...extra });
    if (result.refused) refusals.set(box.id, { login, until: now + REFUSED_MS }); else refusals.delete(box.id);
    return result;
  };
  if (now < (checks.get(box.id) || 0)) return read();
  let facts = { storage: null, last_received_at: null };
  const result = await read({ onOpen: async client => { facts = await mailboxFacts(client); } });
  const { issues } = await call('reader_health', { mailbox_id: box.id, ...facts, ...await domainFacts(box.email.split('@')[1], dns) });
  checks.set(box.id, now + (issues ? RECHECK_MS : CHECK_MS));
  return result;
}

export async function round(options) {
  const { mailboxes } = await options.call('reader_mailboxes', { public_key: options.publicKey });
  let more = false;
  // One slow or broken mailbox must not hold up the others.
  const results = await Promise.allSettled(mailboxes.map(box => visit(box, options)));
  results.forEach((result, i) => {
    if (result.status === 'rejected') log(`${mailboxes[i].email}: ${result.reason?.message || result.reason}`);
    else { if (result.value.read) log(`${mailboxes[i].email}: ${result.value.read} email(s)`); more ||= result.value.more; }
  });
  return more;
}

async function main() {
  const url = process.env.STOCKY_LEADS_URL, key = process.env.LEADS_READER_KEY;
  if (!/^https:\/\//.test(url || '') || (key || '').length < 32) {
    console.error('Renseignez STOCKY_LEADS_URL (https) et LEADS_READER_KEY (32 caractères au moins) : voir README.md');
    process.exit(1);
  }
  const keys = loadKeys(process.env.LEADS_KEY_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), 'reader-private-key.pem'));
  const options = { call: stocky({ url, key }), publicKey: keys.publicKey, openSecret: keys.open, checks: new Map(), refusals: new Map() };
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { if (stopping) process.exit(0); stopping = true; log('Arrêt après ce tour.'); });
  log('Lecteur démarré.');
  while (!stopping) {
    let more = false;
    try { more = await round(options); } catch (error) { log(`Stocky : ${error.message}`); }
    for (let waited = 0; !stopping && waited < (more ? 2 : 60); waited++) await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
