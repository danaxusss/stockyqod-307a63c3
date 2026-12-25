import assert from 'node:assert/strict';
import { constants, createPublicKey, publicEncrypt } from 'node:crypto';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { domainFacts, mailboxFacts } from './health.js';
import { loadKeys } from './keys.js';
import { readMessage, withoutHistory } from './mail.js';
import { explain, readMailbox, StockyError, visit } from './reader.js';

const raw = (id, { from = 'Salma <salma@example.com>', subject = 'Devis', body = 'Bonjour, prix svp', extra = '' } = {}) =>
  Buffer.from(`From: ${from}\r\nTo: contact@restonet.ma\r\nSubject: ${subject}\r\nMessage-ID: <${id}@example.com>\r\n${extra}Content-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`);

/** A mailbox held in memory, with the calls the reader makes. */
function fakeMailbox(messages, { validity = 7, sent = [] } = {}) {
  const opened = [];
  let folder = null;
  const list = () => (folder === 'INBOX' ? messages : sent);
  const client = {
    opened, mailbox: null, on() {}, close() {}, async connect() {}, async logout() {},
    async list() { return [{ path: 'INBOX' }, { path: 'Envoyés', specialUse: '\\Sent' }]; },
    async getMailboxLock(name, options) {
      opened.push([name, options]);
      folder = name;
      client.mailbox = { uidValidity: BigInt(validity), uidNext: Math.max(0, ...list().map(m => m.uid)) + 1 };
      return { release() { folder = null; } };
    },
    async search(query) {
      if (query.uid) { const from = Number(query.uid.split(':')[0]); const found = list().filter(m => m.uid >= from); return (found.length ? found : list().slice(-1)).map(m => m.uid); }
      return list().filter(m => m.at >= query.since && (!query.to || m.to === query.to)).map(m => m.uid);
    },
    async fetchOne(uid) { const m = list().find(x => x.uid === Number(uid)); return m && { size: m.source?.length || 0, internalDate: m.at, source: m.source }; },
  };
  return client;
}

const NOW = Date.parse('2026-12-25T12:00:00Z');
const box = values => ({ id: 'box', email: 'contact@restonet.ma', secret: 's', scan_days: 0, last_uid: null, uid_validity: null, last_checked_at: null, ...values });
async function read(client, values, onEmail = () => ({ outcome: 'lead' })) {
  const calls = [];
  const call = async (action, body) => { calls.push([action, body]); return action === 'reader_email' ? onEmail(body) : {}; };
  const result = await readMailbox(box(values), { call, openSecret: () => 'pw', connect: () => client, now: NOW });
  return { result, emails: calls.filter(c => c[0] === 'reader_email').map(c => c[1]), progress: calls.filter(c => c[0] === 'reader_progress').at(-1)?.[1] };
}
const at = iso => new Date(iso);

test('a newly connected mailbox starts from now, without reading the past', async () => {
  const { emails, progress } = await read(fakeMailbox([{ uid: 5, at: at('2026-12-20T10:00:00Z'), source: raw('a') }]));
  assert.equal(emails.length, 0);
  assert.deepEqual(progress, { mailbox_id: 'box', uid_validity: 7, last_uid: 5 });
});

test('a scan reads the chosen past days only, and tells which emails were answered', async () => {
  const client = fakeMailbox([
    { uid: 1, at: at('2026-06-01T10:00:00Z'), source: raw('old') },
    { uid: 2, at: at('2026-12-01T10:00:00Z'), source: raw('answered') },
    { uid: 3, at: at('2026-12-02T10:00:00Z'), source: raw('missed', { from: 'youssef@example.com' }) },
  ], { sent: [{ uid: 9, at: at('2026-12-01T15:00:00Z'), to: 'salma@example.com' }] });
  const { emails, progress } = await read(client, { scan_days: 90 });
  assert.deepEqual(emails.map(e => e.message_key), ['<answered@example.com>', '<missed@example.com>']);
  assert.deepEqual(emails.map(e => e.email.answered_at), ['2026-12-01T15:00:00.000Z', null]);
  assert.equal(progress.last_uid, 3);
  assert.ok(client.opened.every(([, options]) => options.readOnly), 'folders are only opened to read');
});

test('nothing new: the last email is not read again', async () => {
  const { emails, progress } = await read(fakeMailbox([{ uid: 5, at: at('2026-12-25T10:00:00Z'), source: raw('a') }]), { last_uid: 5, uid_validity: 7 });
  assert.equal(emails.length, 0);
  assert.equal(progress.last_uid, 5);
});

test('an email Stocky could not take is tried again, not skipped', async () => {
  const messages = [6, 7, 8].map(uid => ({ uid, at: at('2026-12-25T11:59:00Z'), source: raw(`m${uid}`) }));
  const { emails, progress } = await read(fakeMailbox(messages), { last_uid: 5, uid_validity: 7 }, body => {
    if (body.message_key.includes('m7')) throw new StockyError(503, 'Budget IA du jour atteint');
    return {};
  });
  assert.equal(emails.length, 2);
  assert.equal(progress.last_uid, 6);
  assert.equal(progress.error, 'Budget IA du jour atteint');
});

test('a renumbered mailbox restarts from the last check, by date', async () => {
  const client = fakeMailbox([
    { uid: 1, at: at('2026-12-10T10:00:00Z'), source: raw('before') },
    { uid: 2, at: at('2026-12-24T10:00:00Z'), source: raw('after') },
  ], { validity: 8 });
  const { emails, progress } = await read(client, { last_uid: 500, uid_validity: 7, last_checked_at: '2026-12-24T09:00:00Z' });
  assert.deepEqual(emails.map(e => e.message_key), ['<after@example.com>']);
  assert.deepEqual([progress.uid_validity, progress.last_uid], [8, 2]);
});

test('a refused password is explained and moves nothing', async () => {
  const client = { ...fakeMailbox([]), async connect() { throw Object.assign(new Error('x'), { authenticationFailed: true }); } };
  const { progress } = await read(client, { last_uid: 5, uid_validity: 7 });
  assert.match(progress.error, /Mot de passe refusé/);
  assert.equal('last_uid' in progress, false);
  assert.match(explain({ code: 'ENOTFOUND' }), /introuvable/);
});

test('email content: reply address, automatic senders, history and forwarded emails', async () => {
  const { email } = await readMessage(raw('f', { extra: 'Reply-To: client@example.com\r\nList-Unsubscribe: <https://x.example>\r\n' }), NOW);
  assert.equal(email.reply_to, 'client@example.com');
  assert.equal(email.bulk, true);
  assert.equal(withoutHistory('Oui merci\n\nLe lun. 4 déc. 2026 à 10:00, Contact <c@x.ma> a écrit :\n> Bonjour'), 'Oui merci');
  assert.match(withoutHistory('Voir ci-dessous\n---------- Forwarded message ---------\nJe veux un devis'), /Je veux un devis/);
});

test('the browser encrypts with the public key, only this program can read', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'leads-')), 'key.pem');
  const keys = loadKeys(file);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(loadKeys(file).publicKey, keys.publicKey);
  const key = createPublicKey({ key: Buffer.from(keys.publicKey, 'base64'), type: 'spki', format: 'der' });
  const secret = publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from('Mot de passe é')).toString('base64');
  assert.equal(keys.open(secret), 'Mot de passe é');
});

const fails = code => async () => { throw Object.assign(new Error(code), { code }); };
const MX = async () => [{ priority: 20, exchange: 'mx2.titan.email' }, { priority: 10, exchange: 'mx1.titan.email' }];

test('domain check: gone, without mail server, silent, or our own network at fault', async () => {
  const noSpf = async () => [['google-site-verification=x']];
  assert.deepEqual(await domainFacts('x.ma', { resolveMx: MX, resolveTxt: async () => [['v=spf1 include:', 'spf.titan.email ~all']] }), { dns: 'ok', mx: ['mx1.titan.email', 'mx2.titan.email'], spf: true });
  assert.equal((await domainFacts('x.ma', { resolveMx: MX, resolveTxt: noSpf })).spf, false);
  assert.equal((await domainFacts('x.ma', { resolveMx: MX, resolveTxt: fails('ETIMEOUT') })).spf, null);
  assert.equal((await domainFacts('x.ma', { resolveMx: fails('ENOTFOUND') })).dns, 'missing');
  assert.equal((await domainFacts('x.ma', { resolveMx: fails('ENODATA') })).dns, 'no_mail');
  assert.equal((await domainFacts('x.ma', { resolveMx: fails('ESERVFAIL') })).dns, 'unknown');
  assert.equal((await domainFacts('x.ma', { resolveMx: name => (name === 'gmail.com' ? MX() : fails('ESERVFAIL')()) })).dns, 'broken');
});

test('storage and last email received, or nothing when the server does not say', async () => {
  const client = { mailbox: { exists: 3 }, async getQuota() { return { storage: { usage: 90, limit: 100 } }; }, async fetchOne() { return { internalDate: at('2026-12-01T10:00:00Z') }; } };
  assert.deepEqual(await mailboxFacts(client), { storage: { used: 90, limit: 100 }, last_received_at: '2026-12-01T10:00:00.000Z' });
  assert.deepEqual(await mailboxFacts({ mailbox: { exists: 0 }, getQuota: async () => false }), { storage: null, last_received_at: null });
});

test('a mailbox is checked every 30 minutes, every 5 while something is wrong, even when it cannot be opened', async () => {
  const sent = [], checks = new Map(), refusals = new Map();
  let issues = 1;
  const go = (now, connect) => visit(box({ last_uid: 0, uid_validity: 7 }), {
    checks, refusals, now, connect, openSecret: () => 'pw', dns: { resolveMx: MX, resolveTxt: async () => [] },
    call: async (action, body) => { if (action === 'reader_health') sent.push(body); return { issues }; },
  });
  const closed = () => ({ ...fakeMailbox([]), async connect() { throw Object.assign(new Error('x'), { authenticationFailed: true }); } });
  const opened = () => Object.assign(fakeMailbox([]), { getQuota: async () => ({ storage: { usage: 1, limit: 2 } }) });
  await go(NOW, closed);
  assert.deepEqual(sent[0], { mailbox_id: 'box', storage: null, last_received_at: null, dns: 'ok', mx: ['mx1.titan.email', 'mx2.titan.email'], spf: false });
  await go(NOW + 4 * 60_000, opened);
  assert.equal(sent.length, 1);
  issues = 0;
  refusals.clear();
  await go(NOW + 6 * 60_000, opened);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1].storage, { used: 1, limit: 2 });
  await go(NOW + 30 * 60_000, opened);
  assert.equal(sent.length, 2);
  await go(NOW + 37 * 60_000, opened);
  assert.equal(sent.length, 3);
});

test('a refused password is not tried every minute, a new one is tried at once', async () => {
  let tries = 0;
  const refusing = () => ({ ...fakeMailbox([]), async connect() { tries++; throw Object.assign(new Error('x'), { authenticationFailed: true }); } });
  const options = { checks: new Map([['box', Infinity]]), refusals: new Map(), call: async () => ({}), openSecret: () => 'pw', connect: refusing };
  const go = (minutes, values) => visit(box(values), { ...options, now: NOW + minutes * 60_000 });
  await go(0);
  await go(1);
  assert.equal(tries, 1);
  await go(2, { secret: 'corrigé' });
  assert.equal(tries, 2);
  await go(3, { secret: 'corrigé' });
  assert.equal(tries, 2);
  await go(18, { secret: 'corrigé' });
  assert.equal(tries, 3);
});
