/** SMTP side of the mail bridge (nodemailer): connection test and sending, with plain-language errors. */
import nodemailer from 'nodemailer';
import { isLoopbackHost } from './guard.mjs';

export const MAX_MESSAGE_BYTES = 25 * 1024 * 1024;
export const MAX_RECIPIENTS = 20;
const EMAIL = /^[^\s@,;<>"()[\]\\]+@[^\s@,;<>"()[\]\\]+\.[^\s@,;<>"()[\]\\]{2,}$/;
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();

/** Plain-language text for the errors people actually hit. `proto` is 'SMTP' or 'IMAP'. */
export function friendlyError(err, proto = 'SMTP') {
  const code = String(err?.code || err?.responseCode || '');
  const msg = String(err?.message || err || '');
  const resp = String(err?.response || err?.responseText || '');
  const all = `${code} ${msg} ${resp}`;
  if (/ENOTFOUND|EAI_AGAIN/i.test(all)) return `The ${proto} server name was not found. Check the host spelling and your internet connection.`;
  if (/ECONNREFUSED/i.test(all)) return `The ${proto} server refused the connection. Check the port number, and that ${proto === 'IMAP' ? 'IMAP access is enabled for this mailbox' : 'the server accepts SMTP logins'}.`;
  if (/ETIMEDOUT|ESOCKET.*timeout|timeout|ETIME/i.test(all)) return `The ${proto} server did not answer in time. Check the host and port, and that a firewall is not blocking it.`;
  if (/CERT_HAS_EXPIRED|UNABLE_TO_VERIFY|ERR_TLS_CERT|SELF.SIGNED|certificate|altname/i.test(all)) return `The ${proto} server's security certificate was rejected. The host name is probably wrong for this provider.`;
  if (/wrong version number|ssl3_get_record|EPROTO|packet length too long/i.test(all)) return 'The port and the encryption setting do not match. Usually: 465 = SSL, 587 = STARTTLS, 993 = SSL for IMAP.';
  if (/AUTHENTICATIONFAILED|EAUTH|Invalid credentials|535|534|auth.*fail|login.*fail|Username and Password not accepted|authentication failed/i.test(all)) {
    return 'The mailbox rejected the login. Check the address and password. If two-step verification is on, use an app password (Zoho: Accounts > Security > App passwords), not your normal password. Also check that IMAP access is switched on in the mailbox settings.';
  }
  if (/too many (login|connection)|throttl|rate/i.test(all)) return `The ${proto} server says there were too many attempts. Wait a few minutes and try again.`;
  if (/IMAP.*disabled|not enabled|access.*disabled|\[ALERT\]|\[UNAVAILABLE\]/i.test(all)) return 'The server says IMAP is not available for this mailbox. Switch IMAP access on in the mailbox settings (and note that some free plans do not include it).';
  if (/554|550|553|relay|not permitted/i.test(all) && proto === 'SMTP') return `The server refused to send: ${oneLine(resp || msg).slice(0, 160)}`;
  return `${proto} problem: ${oneLine(msg).slice(0, 200)}${code ? ` (${code})` : ''}`;
}

/** Throws for settings that are never acceptable. Unencrypted is only for a server on this same computer (tests). */
export function assertSafeEndpoint(ep, label) {
  if (!ep || !ep.host || !Number.isInteger(ep.port) || ep.port < 1 || ep.port > 65535) throw new Error(`${label}: enter a host and a port number.`);
  if (!/^[a-z0-9.-]+$/i.test(ep.host)) throw new Error(`${label}: the host name has characters that are not allowed.`);
  if (!['ssl', 'starttls', 'none'].includes(ep.tls)) throw new Error(`${label}: choose SSL or STARTTLS.`);
  if (ep.tls === 'none' && !isLoopbackHost(ep.host)) throw new Error(`${label}: an unencrypted connection is only allowed to a server on this computer.`);
}

export function transportOptions(account) {
  const s = account.smtp;
  assertSafeEndpoint(s, 'SMTP');
  return {
    host: s.host,
    port: s.port,
    secure: s.tls === 'ssl',
    requireTLS: s.tls === 'starttls',
    ignoreTLS: s.tls === 'none',
    auth: account.password ? { user: account.username || account.address, pass: account.password } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 45_000,
    tls: { minVersion: 'TLSv1.2' },
    logger: false,
  };
}

export async function testSmtp(account, create = nodemailer.createTransport) {
  try {
    const t = create(transportOptions(account));
    await t.verify();
    t.close?.();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e?.message && /^SMTP:/.test(e.message) ? e.message : friendlyError(e, 'SMTP') };
  }
}

const addr = (a) => ({ name: oneLine(a.name || '').replace(/["\\]/g, ''), address: oneLine(a.email || a.address || '') });
const idOk = (s) => /^<[^<>\s]+@[^<>\s]+>$/.test(s);

/** Validates a message and turns it into nodemailer options. Pure: unit-tested without a network. */
export function buildMailOptions(account, msg) {
  const to = (msg.to ?? []).map(addr);
  const cc = (msg.cc ?? []).map(addr);
  if (to.length === 0) throw new Error('Add at least one recipient.');
  if (to.length + cc.length > MAX_RECIPIENTS) throw new Error(`At most ${MAX_RECIPIENTS} recipients per message (this is one-to-one mail, not a mailing list).`);
  for (const a of [...to, ...cc]) if (!EMAIL.test(a.address)) throw new Error(`"${a.address}" is not a valid email address.`);
  if (!oneLine(msg.subject)) throw new Error('The subject is empty.');
  if (!String(msg.text ?? '').trim() && !String(msg.html ?? '').trim()) throw new Error('The message is empty.');
  if (msg.messageId && !idOk(msg.messageId)) throw new Error('Message-ID is not valid.');
  if (msg.inReplyTo && !idOk(msg.inReplyTo)) throw new Error('In-Reply-To is not valid.');
  const references = (msg.references ?? []).filter(idOk).slice(-20);
  const attachments = [];
  let bytes = String(msg.text ?? '').length + String(msg.html ?? '').length;
  for (const im of msg.images ?? []) {
    const content = Buffer.from(im.base64 || '', 'base64');
    bytes += content.length;
    attachments.push({ cid: im.cid, filename: oneLine(im.filename || 'image'), contentType: im.mime, content, contentDisposition: 'inline' });
  }
  for (const at of msg.attachments ?? []) {
    const content = Buffer.from(at.base64 || '', 'base64');
    bytes += content.length;
    attachments.push({ filename: oneLine(at.name || 'file'), contentType: at.type || 'application/octet-stream', content });
  }
  if (bytes > MAX_MESSAGE_BYTES) throw new Error('The message is larger than 25 MB. Remove or shrink an attachment.');
  const fromName = oneLine(account.displayName || '').replace(/["\\]/g, '');
  return {
    // the sender is always the connected mailbox: the app cannot send as anyone else
    from: fromName ? { name: fromName, address: account.address } : account.address,
    to, ...(cc.length ? { cc } : {}),
    subject: oneLine(msg.subject),
    text: msg.text ?? undefined,
    ...(msg.html ? { html: msg.html } : {}),
    ...(msg.messageId ? { messageId: msg.messageId } : {}),
    ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo } : {}),
    ...(references.length ? { references } : {}),
    ...(msg.ics ? { icalEvent: { method: 'REQUEST', content: msg.ics } } : {}),
    ...(attachments.length ? { attachments } : {}),
  };
}

export async function sendMail(account, msg, create = nodemailer.createTransport) {
  const options = buildMailOptions(account, msg);
  try {
    const t = create(transportOptions(account));
    const info = await t.sendMail(options);
    t.close?.();
    return { messageId: info.messageId || options.messageId || '', accepted: info.accepted ?? [], rejected: info.rejected ?? [], response: String(info.response ?? '') };
  } catch (e) {
    throw new Error(friendlyError(e, 'SMTP'));
  }
}
