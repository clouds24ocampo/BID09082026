/**
 * Mail bridge: one object with a fixed set of methods, used by
 *   - the Electron main process (over IPC, credentials in safeStorage), and
 *   - server.js (over a loopback-only, token-guarded HTTP route, credentials in an AES-GCM file).
 * The browser never holds the mailbox password after the setup call, and never opens a mail connection itself.
 */
import { createCredentialStore } from './creds.mjs';
import { createGuard, newToken } from './guard.mjs';
import { checkDomain } from './dns.mjs';
import { sendMail, testSmtp, assertSafeEndpoint } from './smtp.mjs';
import { syncFolders, testImap } from './imap.mjs';

export const BRIDGE_VERSION = 1;
export const BRIDGE_METHODS = ['status', 'saveAccount', 'removeAccount', 'testConnection', 'send', 'sync', 'dnsCheck', 'mockInject', 'mockOutbox'];

const TENANT_RE = /^[A-Za-z0-9_-]{3,100}$/;
const EMAIL = /^[^\s@,;<>"()[\]\\]+@[^\s@,;<>"()[\]\\]+\.[^\s@,;<>"()[\]\\]{2,}$/;
const tenant = (t) => { if (!TENANT_RE.test(String(t || ''))) throw new Error('Unknown company.'); return String(t); };

export function normalizeAccount(a, previous = null) {
  if (!a || typeof a !== 'object') throw new Error('Missing mailbox settings.');
  const address = String(a.address || '').trim().toLowerCase();
  if (!EMAIL.test(address)) throw new Error('Enter the full mailbox address, like sales@yourcompany.ph.');
  const password = a.password ? String(a.password) : previous?.password || '';
  if (!password) throw new Error('Enter the mailbox (app) password.');
  const ep = (e, label) => { const x = { host: String(e?.host || '').trim().toLowerCase(), port: Number(e?.port), tls: String(e?.tls || '') }; assertSafeEndpoint(x, label); return x; };
  return {
    address,
    displayName: String(a.displayName || '').trim().slice(0, 100),
    username: String(a.username || address).trim(),
    password: password.replace(/\s+/g, ''), // app passwords are shown in groups with spaces; they are not part of the password
    imap: ep(a.imap, 'IMAP'),
    smtp: ep(a.smtp, 'SMTP'),
  };
}

const publicInfo = (a) => a && { address: a.address, displayName: a.displayName, username: a.username, imap: a.imap, smtp: a.smtp };

/**
 * @param {{ dataDir: string, safeStorage?: object|null, mock?: object|null, now?: () => number, maxSendsPerHour?: number, backend?: object }} opts
 * `backend` replaces the real SMTP/IMAP/DNS functions (tests).
 */
export function createBridge({ dataDir, safeStorage = null, mock = null, now = Date.now, maxSendsPerHour = 120, backend = null }) {
  const creds = createCredentialStore({ dir: dataDir, safeStorage });
  const be = backend ?? mock ?? { test: async (a) => ({ imap: await testImap(a), smtp: await testSmtp(a) }), send: sendMail, sync: syncFolders, resolver: undefined };
  const sends = [];

  const account = (t) => { const a = creds.get(tenant(t)); if (!a) throw new Error('No mailbox is connected for this company.'); return a; };

  return {
    mock: !!mock,
    credentialMethod: creds.method,

    async status({ tenantId }) {
      const a = creds.get(tenant(tenantId));
      return { configured: !!a, account: publicInfo(a), mock: !!mock, encryption: creds.method, version: BRIDGE_VERSION };
    },

    async saveAccount({ tenantId, account: raw }) {
      const t = tenant(tenantId);
      const a = normalizeAccount(raw, creds.get(t));
      creds.save(t, a);
      return { configured: true, account: publicInfo(a), mock: !!mock, encryption: creds.method, version: BRIDGE_VERSION };
    },

    async removeAccount({ tenantId }) {
      return { removed: creds.remove(tenant(tenantId)) };
    },

    /** Test typed settings (before saving) or the saved ones. The password is used once and not kept. */
    async testConnection({ tenantId, account: raw }) {
      const a = raw ? normalizeAccount(raw, tenantId && TENANT_RE.test(tenantId) ? creds.get(tenantId) : null) : account(tenantId);
      return be.test(a);
    },

    async send({ tenantId, message }) {
      const a = account(tenantId);
      const t = now();
      while (sends.length && sends[0] < t - 3_600_000) sends.shift();
      if (sends.length >= maxSendsPerHour) throw new Error(`Safety limit: more than ${maxSendsPerHour} messages in one hour were sent from this computer. Wait and try again.`);
      const r = await be.send(a, message);
      sends.push(t);
      return r;
    },

    async sync({ tenantId, folders, max }) {
      const a = account(tenantId);
      const list = (folders ?? [{ key: 'INBOX' }, { key: 'SENT' }]).filter((f) => f && (f.key === 'INBOX' || f.key === 'SENT')).map((f) => ({ key: f.key, sinceUid: Number(f.sinceUid) || 0, uidValidity: Number(f.uidValidity) || 0 }));
      return be.sync(a, { folders: list, max: Math.min(Math.max(Number(max) || 100, 1), 300) });
    },

    async dnsCheck({ domain, expect, address }) {
      return checkDomain(domain, { resolver: be.resolver, expect: expect ?? {}, address });
    },

    async mockInject({ raw }) {
      if (!mock) throw new Error('Not available.');
      if (typeof raw !== 'string' || raw.length > 2_000_000) throw new Error('Bad message.');
      return mock.inject(raw);
    },
    async mockOutbox() {
      if (!mock) throw new Error('Not available.');
      return mock.outbox.map((o) => ({ ...o, options: { ...o.options, attachments: (o.options.attachments ?? []).map((x) => ({ filename: x.filename, contentType: x.contentType, cid: x.cid, size: x.content.length })) } }));
    },
  };
}

/** Allow-listed dispatch shared by IPC and HTTP. Errors become `{ ok:false, error }` with a human message. */
export async function callBridge(bridge, method, args) {
  if (!BRIDGE_METHODS.includes(method)) return { ok: false, error: 'Unknown mail method.' };
  try {
    return { ok: true, result: await bridge[method](args && typeof args === 'object' ? args : {}) };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 400) };
  }
}

const MAX_BODY = 40 * 1024 * 1024;
const send = (res, status, body) => {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(json);
};
const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0;
  const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(new Error('Request too large.')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

/**
 * HTTP handler (mount under /api/mail). GET handshake returns the per-run token to a page that passes the same-origin checks;
 * every other call is POST /<method> with the token in `x-bidocs-mail-token`.
 */
export function createBridgeHandler({ bridge, allowedOrigins = [], token = newToken(), maxPerMinute = 120, now }) {
  const guard = createGuard({ token, allowedOrigins, maxPerMinute, now });
  const handler = async (req, res) => {
    const route = new URL(req.url, 'http://localhost').pathname.replace(/^\/+|\/+$/g, '');
    const info = { remoteAddress: req.socket?.remoteAddress, headers: req.headers };
    if (route === 'handshake') {
      if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'Use GET.' });
      const g = guard.checkHandshake(info);
      return g.ok ? send(res, 200, { ok: true, result: { token, mock: bridge.mock, version: BRIDGE_VERSION } }) : send(res, g.status, { ok: false, error: g.error });
    }
    if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Use POST.' });
    const g = guard.check(info);
    if (!g.ok) return send(res, g.status, { ok: false, error: g.error });
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return send(res, 415, { ok: false, error: 'JSON only.' });
    let args;
    try { args = JSON.parse((await readBody(req)) || '{}'); } catch { return send(res, 400, { ok: false, error: 'Bad request.' }); }
    const out = await callBridge(bridge, route, args);
    return send(res, out.ok ? 200 : 400, out);
  };
  handler.token = token;
  return handler;
}
