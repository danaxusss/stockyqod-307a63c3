// What could stop a mailbox from receiving or answering clients. This file only
// collects facts; Stocky's "leads" function decides what is a problem.
import { Resolver } from 'node:dns/promises';

const newResolver = () => new Resolver({ timeout: 5_000, tries: 2 });

/**
 * The domain's mail settings.
 * dns: "ok", "missing" (the domain does not exist any more), "no_mail" (no mail
 * server), "broken" (its name servers do not answer), "unknown" (our own
 * network has a problem: say nothing).
 */
export async function domainFacts(domain, dns = newResolver()) {
  let mx;
  try {
    mx = (await dns.resolveMx(domain)).sort((a, b) => a.priority - b.priority).map(r => r.exchange).filter(Boolean);
  } catch (error) {
    if (error.code === 'ENOTFOUND') return { dns: 'missing', mx: [], spf: null };
    if (error.code === 'ENODATA') return { dns: 'no_mail', mx: [], spf: null };
    // Theirs or ours? A domain that always works tells.
    const online = await dns.resolveMx('gmail.com').then(() => true, () => false);
    return { dns: online ? 'broken' : 'unknown', mx: [], spf: null };
  }
  if (!mx.length) return { dns: 'no_mail', mx, spf: null };
  const spf = await dns.resolveTxt(domain).then(
    records => records.some(parts => /^v=spf1\b/i.test(parts.join(''))),
    error => (error.code === 'ENODATA' ? false : null));
  return { dns: 'ok', mx, spf };
}

/** Storage and last email received. The inbox must be open. */
export async function mailboxFacts(client) {
  const quota = await client.getQuota('INBOX').catch(() => null);
  const last = client.mailbox.exists ? await client.fetchOne('*', { internalDate: true }).catch(() => null) : null;
  const { usage, limit } = quota?.storage || {};
  return {
    storage: limit > 0 && usage >= 0 ? { used: usage, limit } : null,
    last_received_at: last?.internalDate ? new Date(last.internalDate).toISOString() : null,
  };
}
