/** IMAP side of the mail bridge (imapflow + mailparser): connection test, incremental sync by UID, parsing. */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { assertSafeEndpoint, friendlyError } from './smtp.mjs';
import { sanitizeHtml } from './sanitize.mjs';

export const MAX_TEXT = 60_000;
export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;
export const MAX_RAW_BYTES = 20 * 1024 * 1024;
const SENT_NAMES = ['Sent', 'Sent Items', 'Sent Mail', 'Sent Messages', 'INBOX.Sent', 'INBOX.Sent Items'];

export function imapOptions(account) {
  const i = account.imap;
  assertSafeEndpoint(i, 'IMAP');
  return {
    host: i.host,
    port: i.port,
    secure: i.tls === 'ssl',
    ...(i.tls === 'starttls' ? { doSTARTTLS: true } : {}),
    ...(i.tls === 'none' ? { doSTARTTLS: false } : {}),
    auth: { user: account.username || account.address, pass: account.password },
    logger: false,
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 90_000,
  };
}

const person = (a) => ({ name: a?.name || '', email: String(a?.address || '').toLowerCase() });
const people = (f) => (f?.value ?? []).filter((v) => v.address).map(person);
const ids = (v) => (Array.isArray(v) ? v : v ? String(v).split(/\s+/) : []).map((s) => s.trim()).filter((s) => /^<[^<>\s]+>$/.test(s));

/** Raw RFC 822 -> the compact shape the app stores. HTML is sanitised here; the app never sees raw HTML. */
export async function parseRaw(source, { uid = 0, folder = 'INBOX', seen = false } = {}) {
  const p = await simpleParser(source, { skipImageLinks: true });
  const html = p.html ? sanitizeHtml(String(p.html)) : null;
  const text = String(p.text || '').slice(0, MAX_TEXT);
  const attachments = (p.attachments ?? []).map((a) => {
    const size = a.size ?? a.content?.length ?? 0;
    const keep = size <= MAX_ATTACHMENT_BYTES && a.content;
    return {
      name: a.filename || (a.contentType || 'file').replace('/', '.'),
      type: a.contentType || 'application/octet-stream',
      size,
      cid: a.cid ? `<${String(a.cid).replace(/^<|>$/g, '')}>` : '',
      inline: a.contentDisposition === 'inline' || !!a.related,
      base64: keep ? a.content.toString('base64') : '',
      tooLarge: !keep,
    };
  });
  const headers = p.headers;
  // mailparser folds every List-* header into one 'list' object
  const isList = headers.has('list-unsubscribe') || headers.has('list') || headers.has('list-id');
  return {
    folder,
    uid,
    seen,
    messageId: p.messageId || '',
    inReplyTo: ids(p.inReplyTo)[0] || '',
    references: ids(p.references),
    from: people(p.from)[0] || { name: '', email: '' },
    to: people(p.to),
    cc: people(p.cc),
    replyTo: people(p.replyTo)[0] || null,
    subject: String(p.subject || '').slice(0, 500),
    date: (p.date instanceof Date && !Number.isNaN(p.date.getTime()) ? p.date : new Date()).toISOString(),
    text,
    html: html?.html || '',
    blockedImages: html?.blockedImages || 0,
    attachments,
    auto: /^(auto-|bulk|junk|list)/i.test(String(headers.get('auto-submitted') || headers.get('precedence') || '')) || isList,
    listUnsubscribe: isList,
  };
}

const defaultClient = (account) => new ImapFlow(imapOptions(account));

export async function testImap(account, make = defaultClient) {
  let client;
  try {
    client = make(account);
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    const exists = client.mailbox?.exists ?? 0;
    lock.release();
    await client.logout();
    return { ok: true, messages: exists };
  } catch (e) {
    try { client?.close?.(); } catch { /* already closed */ }
    return { ok: false, error: friendlyError(e, 'IMAP') };
  }
}

async function findSent(client) {
  const list = await client.list();
  const special = list.find((b) => b.specialUse === '\\Sent');
  if (special) return special.path;
  const byName = list.find((b) => SENT_NAMES.some((n) => n.toLowerCase() === b.path.toLowerCase()));
  return byName ? byName.path : null;
}

/**
 * Incremental sync. `folders` = [{ key: 'INBOX'|'SENT', sinceUid, uidValidity }].
 * First sync of a folder (sinceUid 0) takes only the newest `max` messages. A changed UIDVALIDITY means the old UIDs are void, so it starts over.
 */
export async function syncFolders(account, { folders, max = 100 }, make = defaultClient) {
  const client = make(account);
  const out = [];
  try {
    await client.connect();
    for (const f of folders) {
      const path = f.key === 'SENT' ? await findSent(client) : 'INBOX';
      if (!path) { out.push({ key: f.key, path: null, messages: [], lastUid: f.sinceUid || 0, uidValidity: f.uidValidity || 0, skipped: 'No Sent folder found' }); continue; }
      const lock = await client.getMailboxLock(path, { readOnly: true });
      try {
        const mb = client.mailbox;
        const uidValidity = Number(mb.uidValidity || 0);
        const since = f.uidValidity && f.uidValidity !== uidValidity ? 0 : f.sinceUid || 0;
        const messages = [];
        let lastUid = since;
        if (mb.exists > 0) {
          const query = { uid: true, flags: true, source: true, size: true };
          const gen = since > 0
            ? client.fetch(`${since + 1}:*`, query, { uid: true })
            : client.fetch(`${Math.max(1, mb.exists - max + 1)}:*`, query);
          for await (const m of gen) {
            if (m.uid <= since) continue; // N:* always returns the last message, even when it is older than N
            lastUid = Math.max(lastUid, m.uid);
            if ((m.size || 0) > MAX_RAW_BYTES) continue;
            try {
              messages.push(await parseRaw(m.source, { uid: m.uid, folder: f.key, seen: m.flags?.has('\\Seen') }));
            } catch { /* one unreadable message must not stop the sync */ }
            if (messages.length >= max) break;
          }
        }
        out.push({ key: f.key, path, messages, lastUid, uidValidity, reset: !!(f.uidValidity && f.uidValidity !== uidValidity) });
      } finally {
        lock.release();
      }
    }
    await client.logout();
    return out;
  } catch (e) {
    try { client.close?.(); } catch { /* already closed */ }
    throw new Error(friendlyError(e, 'IMAP'));
  }
}
