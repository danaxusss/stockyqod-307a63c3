// What is sent to Stocky for one email. No network here.
import { createHash } from 'node:crypto';
import { simpleParser } from 'mailparser';

const MAX_TEXT = 20_000;

/** The new part of a reply: quoted history is dropped, never the whole text. */
export function withoutHistory(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  // A forwarded email is kept whole: the client's request is in that part.
  const cut = lines.findIndex((line, i) => i > 0 && (
    /^-{2,}\s*(message d.origine|original message)/i.test(line.trim())
    || /^(le|on|el) .{5,120}(a écrit|wrote|escribió)\s*:\s*$/i.test(line.trim())
  ));
  const kept = (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim();
  return kept.length >= 2 ? kept : text.trim();
}

const first = value => (Array.isArray(value) ? value[0] : value)?.value?.[0] || {};

export async function readMessage(source, receivedAt) {
  const mail = await simpleParser(source, { skipImageLinks: true, skipTextToHtml: true, maxHtmlLengthToParse: 2_000_000 });
  const from = first(mail.from);
  const header = name => String(mail.headers.get(name) ?? '');
  const received = new Date(receivedAt || mail.date || Date.now());
  const text = withoutHistory(mail.text || '').replace(/\n{3,}/g, '\n\n').slice(0, MAX_TEXT);
  return {
    // Without a Message-ID the content itself identifies the email.
    key: (mail.messageId || createHash('sha256').update(`${from.address}|${mail.subject}|${mail.date?.toISOString()}|${text}`).digest('hex')).slice(0, 500),
    email: {
      from_name: from.name || '',
      from_email: from.address || '',
      reply_to: first(mail.replyTo).address || '',
      to: first(mail.to).address || '',
      subject: mail.subject || '',
      text,
      attachments: (mail.attachments || []).filter(a => !a.related).map(a => a.filename || a.contentType).slice(0, 20),
      bulk: mail.headers.has('list') || mail.headers.has('list-unsubscribe') || /bulk|list|junk/i.test(header('precedence')) || /auto-(generated|replied)/i.test(header('auto-submitted')),
      received_at: received.toISOString(),
      answered_at: null,
    },
  };
}
