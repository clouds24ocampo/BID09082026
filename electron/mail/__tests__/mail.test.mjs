import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { simpleParser } from 'mailparser';
import { createCredentialStore, encryptJson, decryptJson } from '../creds.mjs';
import { createGuard, isLoopbackAddress, isLoopbackHost, tokensEqual } from '../guard.mjs';
import { checkDomain, parseSpf, parseDmarc } from '../dns.mjs';
import { sanitizeHtml } from '../sanitize.mjs';
import { buildMailOptions, friendlyError, sendMail, testSmtp, transportOptions } from '../smtp.mjs';
import { parseRaw } from '../imap.mjs';
import { createBridge, createBridgeHandler, callBridge, normalizeAccount } from '../bridge.mjs';
import { createMockBackend, MOCK_PASSWORD } from '../mock.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bidocs-mail-'));
const dirs = [];
const mk = () => { const d = tmp(); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

const account = (o = {}) => ({
  address: 'sales@acme.ph', displayName: 'Acme Sales', username: 'sales@acme.ph', password: 'p@ss word 1234',
  imap: { host: 'imappro.zoho.com', port: 993, tls: 'ssl' }, smtp: { host: 'smtppro.zoho.com', port: 465, tls: 'ssl' }, ...o,
});

// ───────────────────────────── credentials ─────────────────────────────

describe('credential file', () => {
  it('round-trips and never contains the password in clear text', () => {
    const dir = mk();
    const store = createCredentialStore({ dir });
    store.save('tenant-aaa', normalizeAccount(account()));
    const raw = fs.readFileSync(store.file, 'utf8');
    expect(raw).not.toContain('p@ss');
    expect(raw).not.toContain('sales@acme.ph');
    expect(store.method).toBe('aes-256-gcm');
    const again = createCredentialStore({ dir });
    expect(again.get('tenant-aaa').password).toBe('p@ssword1234');
    expect(again.has('tenant-zzz')).toBe(false);
    expect(again.remove('tenant-aaa')).toBe(true);
    expect(again.get('tenant-aaa')).toBeNull();
  });
  it('detects a tampered file and a wrong key', () => {
    const key = Buffer.alloc(32, 7);
    const box = encryptJson({ a: 1 }, key);
    expect(decryptJson(box, key)).toEqual({ a: 1 });
    expect(() => decryptJson({ ...box, data: Buffer.from('xxxxxxxx').toString('base64') }, key)).toThrow();
    expect(() => decryptJson(box, Buffer.alloc(32, 8))).toThrow();
    expect(() => decryptJson({ ...box, v: 2 }, key)).toThrow(/Unsupported/);
  });
  it('uses Electron safeStorage when it is available', () => {
    const dir = mk();
    const fake = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(`ENC:${Buffer.from(s).toString('hex')}`), decryptString: (b) => Buffer.from(b.toString().slice(4), 'hex').toString() };
    const store = createCredentialStore({ dir, safeStorage: fake });
    store.save('tenant-aaa', { password: 'secret-pw' });
    expect(store.method).toBe('safeStorage');
    expect(fs.existsSync(path.join(dir, 'mail.key'))).toBe(false);
    expect(createCredentialStore({ dir, safeStorage: fake }).get('tenant-aaa').password).toBe('secret-pw');
  });
});

// ───────────────────────────── guard ─────────────────────────────

describe('request guard', () => {
  const req = (o = {}) => ({ remoteAddress: '127.0.0.1', ...o, headers: { host: '127.0.0.1:3000', 'x-bidocs-mail-token': 'tok', ...(o.headers || {}) } });
  const g = () => createGuard({ token: 'tok', allowedOrigins: ['http://localhost:3001'], maxPerMinute: 3 });

  it('accepts a loopback request with the token and the app origin', () => {
    expect(g().check(req()).ok).toBe(true);
    expect(g().check(req({ headers: { origin: 'http://127.0.0.1:3000' } })).ok).toBe(true);
    expect(g().check(req({ headers: { origin: 'http://localhost:3001' } })).ok).toBe(true);
  });
  it('refuses non-loopback callers, bad Host (DNS rebinding), foreign origins, cross-site fetches and wrong tokens', () => {
    expect(g().check(req({ remoteAddress: '192.168.1.20' })).status).toBe(403);
    expect(g().check(req({ headers: { host: 'evil.example.com' } })).status).toBe(403);
    expect(g().check(req({ headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect(g().check(req({ headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect(g().check(req({ headers: { 'x-bidocs-mail-token': 'nope' } })).status).toBe(401);
    expect(g().check(req({ headers: { 'x-bidocs-mail-token': undefined } })).status).toBe(401);
  });
  it('rate limits per minute and recovers', () => {
    let t = 0;
    const lim = createGuard({ token: 'tok', maxPerMinute: 2, now: () => t });
    expect(lim.check(req()).ok).toBe(true);
    expect(lim.check(req()).ok).toBe(true);
    expect(lim.check(req()).status).toBe(429);
    t = 61_000;
    expect(lim.check(req()).ok).toBe(true);
  });
  it('helpers', () => {
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('10.0.0.5')).toBe(false);
    expect(isLoopbackHost('LOCALHOST:5173')).toBe(true);
    expect(isLoopbackHost('[::1]:3000')).toBe(true);
    expect(isLoopbackHost('localhost.evil.com')).toBe(false);
    expect(tokensEqual('abc', 'abc')).toBe(true);
    expect(tokensEqual('abc', 'abd')).toBe(false);
  });
});

// ───────────────────────────── DNS ─────────────────────────────

const zone = (records) => ({
  resolveMx: async (d) => { const r = records[`MX ${d}`]; if (!r) { const e = new Error('x'); e.code = 'ENODATA'; throw e; } return r; },
  resolveTxt: async (n) => { const r = records[`TXT ${n}`]; if (!r) { const e = new Error('x'); e.code = 'ENOTFOUND'; throw e; } return r.map((s) => [s]); },
});
const ZOHO = {
  providerName: 'Zoho Mail', mxSuffixes: ['.zoho.com', '.zoho.eu'], mxRecords: [{ host: 'mx.zoho.com', priority: 10 }, { host: 'mx2.zoho.com', priority: 20 }, { host: 'mx3.zoho.com', priority: 50 }],
  spfIncludes: ['zohomail.com', 'zoho.com'], spfRecommended: 'v=spf1 include:zohomail.com -all', dkimSelectors: ['zoho'],
};
const good = {
  'MX acme.ph': [{ exchange: 'mx3.zoho.com', priority: 50 }, { exchange: 'mx.zoho.com', priority: 10 }, { exchange: 'mx2.zoho.com', priority: 20 }],
  'TXT acme.ph': ['v=spf1 include:zohomail.com -all', 'google-site-verification=abc'],
  'TXT zoho._domainkey.acme.ph': ['v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC1234567890abcdefghijkl'],
  'TXT _dmarc.acme.ph': ['v=DMARC1; p=quarantine; rua=mailto:d@acme.ph'],
};
const byId = (r) => Object.fromEntries(r.items.map((i) => [i.id, i]));

describe('DNS checker (Zoho expectations, mocked resolver)', () => {
  it('is all green for a correctly set up domain', async () => {
    const r = await checkDomain('acme.ph', { resolver: zone(good), expect: ZOHO });
    expect(r.overall).toBe('ok');
    expect(r.items.map((i) => i.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
  });
  it('fails with the exact records to add when nothing is set', async () => {
    const r = await checkDomain('acme.ph', { resolver: zone({}), expect: ZOHO, address: 'sales@acme.ph' });
    const x = byId(r);
    expect(r.overall).toBe('fail');
    expect(x.mx.status).toBe('fail');
    expect(x.mx.add).toContain('MX  @  priority 10  mx.zoho.com');
    expect(x.mx.add).toContain('priority 50  mx3.zoho.com');
    expect(x.spf.add).toBe('TXT  @  "v=spf1 include:zohomail.com -all"');
    expect(x.dkim.status).toBe('warn');
    expect(x.dkim.advice).toMatch(/Zoho|admin console/i);
    expect(x.dmarc.add).toBe('TXT  _dmarc  "v=DMARC1; p=none; rua=mailto:sales@acme.ph"');
  });
  it('flags MX at another provider, two SPF records, +all, a missing Zoho include, and p=none as a warning', async () => {
    const wrongMx = await checkDomain('acme.ph', { resolver: zone({ ...good, 'MX acme.ph': [{ exchange: 'aspmx.l.google.com', priority: 1 }] }), expect: ZOHO });
    expect(byId(wrongMx).mx.status).toBe('fail');
    const two = await checkDomain('acme.ph', { resolver: zone({ ...good, 'TXT acme.ph': ['v=spf1 include:zohomail.com -all', 'v=spf1 include:other.com -all'] }), expect: ZOHO });
    expect(byId(two).spf.status).toBe('fail');
    expect(byId(two).spf.found).toMatch(/More than one/);
    const open = await checkDomain('acme.ph', { resolver: zone({ ...good, 'TXT acme.ph': ['v=spf1 include:zohomail.com +all'] }), expect: ZOHO });
    expect(byId(open).spf.status).toBe('fail');
    const noInc = await checkDomain('acme.ph', { resolver: zone({ ...good, 'TXT acme.ph': ['v=spf1 include:_spf.google.com -all'] }), expect: ZOHO });
    expect(byId(noInc).spf.status).toBe('fail');
    const soft = await checkDomain('acme.ph', { resolver: zone({ ...good, 'TXT acme.ph': ['v=spf1 include:zohomail.com ~all'] }), expect: ZOHO });
    expect(byId(soft).spf.status).toBe('ok');
    const none = await checkDomain('acme.ph', { resolver: zone({ ...good, 'TXT _dmarc.acme.ph': ['v=DMARC1; p=none'] }), expect: ZOHO });
    expect(byId(none).dmarc.status).toBe('warn');
    expect(none.overall).toBe('warn');
  });
  it('rejects a malformed domain and reports lookup errors as warnings', async () => {
    expect((await checkDomain('not a domain', { resolver: zone({}) })).error).toMatch(/domain name/);
    const broken = { resolveMx: async () => { const e = new Error('timeout'); e.code = 'ETIMEOUT'; throw e; }, resolveTxt: async () => { const e = new Error('timeout'); e.code = 'ETIMEOUT'; throw e; } };
    const r = await checkDomain('acme.ph', { resolver: broken, expect: ZOHO });
    expect(r.items.every((i) => i.status === 'warn')).toBe(true);
  });
  it('parses SPF, DMARC', () => {
    expect(parseSpf(['v=spf1 include:a.com include:B.com ~all'])).toMatchObject({ found: true, includes: ['a.com', 'b.com'], qualifier: '~', multiple: false });
    expect(parseSpf(['v=spf1 mx all']).qualifier).toBe('+');
    expect(parseDmarc(['v=DMARC1; p=Reject; pct=50; rua=mailto:x@y.z'])).toMatchObject({ found: true, policy: 'reject', pct: 50 });
    expect(parseDmarc(['hello']).found).toBe(false);
  });
});

// ───────────────────────────── sanitiser ─────────────────────────────

describe('inbound HTML sanitiser', () => {
  const clean = (h) => sanitizeHtml(h).html;
  it('removes scripts, styles, iframes, handlers, javascript: links and unknown tags, keeps safe markup', () => {
    const out = clean('<p onclick="x()">Hi <b>there</b></p><script>alert(1)</script><style>p{}</style><iframe src="https://e.x"></iframe><a href="javascript:alert(1)">x</a><a href="  JaVa\tScRiPt:alert(2)">y</a><a href="https://ok.example/a?b=1&c=2">ok</a><blink>t</blink><object data="x"></object>');
    expect(out).not.toMatch(/script|onclick|iframe|style|javascript|object|blink/i);
    expect(out).toContain('<b>there</b>');
    expect(out).toContain('href="https://ok.example/a?b=1&amp;c=2"');
    expect(out).toContain('rel="noopener noreferrer"');
  });
  it('blocks remote images (tracking pixels), keeps data and cid images', () => {
    const r = sanitizeHtml('<img src="https://track.example/p.gif" width="1" height="1"><img src="data:image/png;base64,AAAA" alt="a"><img src="cid:logo@x"><img src="data:text/html;base64,AAAA">');
    expect(r.blockedImages).toBe(1);
    expect(r.html).not.toContain('track.example');
    expect(r.html).toContain('src="data:image/png;base64,AAAA"');
    expect(r.html).toContain('src="cid:logo@x"');
    expect(r.html).not.toContain('text/html');
  });
  it('escapes stray angle brackets, survives broken markup and drops an unclosed script to the end', () => {
    expect(clean('a < b > c')).toBe('a &lt; b &gt; c');
    expect(clean('<div><p>unclosed <b>bold')).toContain('unclosed');
    expect(clean('safe<script>evil(')).toBe('safe');
    expect(clean('<img src=x onerror=alert(1)>')).not.toMatch(/onerror/i);
    expect(clean('<a href="https://x.example" onmouseover="y" style="color:red">z</a>')).not.toMatch(/onmouseover|style/i);
    expect(clean('<svg><script>1</script></svg>after')).toBe('after');
  });
  it('caps the output size', () => {
    expect(sanitizeHtml('<p>x</p>'.repeat(50_000), { maxLength: 1000 }).html.length).toBeLessThanOrEqual(1000);
  });
});

// ───────────────────────────── SMTP ─────────────────────────────

describe('message builder and error text', () => {
  const msg = (o = {}) => ({ to: [{ name: 'Maria', email: 'maria@lgu.gov.ph' }], subject: 'Quotation', text: 'Hello', ...o });

  it('forces the sender to be the connected mailbox and adds threading headers and CID images', () => {
    const o = buildMailOptions(normalizeAccount(account()), msg({
      messageId: '<new@acme.ph>', inReplyTo: '<p@x.ph>', references: ['<a@x.ph>', '<p@x.ph>'], html: '<p>Hi <img src="cid:i1"></p>',
      images: [{ cid: 'i1', mime: 'image/png', base64: Buffer.from('png').toString('base64'), filename: 'a.png' }], ics: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n',
    }));
    expect(o.from).toEqual({ name: 'Acme Sales', address: 'sales@acme.ph' });
    expect(o.messageId).toBe('<new@acme.ph>');
    expect(o.inReplyTo).toBe('<p@x.ph>');
    expect(o.references).toEqual(['<a@x.ph>', '<p@x.ph>']);
    expect(o.attachments[0]).toMatchObject({ cid: 'i1', contentDisposition: 'inline', contentType: 'image/png' });
    expect(o.icalEvent.method).toBe('REQUEST');
  });
  it('rejects bad addresses, header injection, empty mail, too many recipients, bad ids and oversize', () => {
    const a = normalizeAccount(account());
    expect(() => buildMailOptions(a, msg({ to: [{ email: 'nope' }] }))).toThrow(/valid email/);
    expect(() => buildMailOptions(a, msg({ to: [] }))).toThrow(/recipient/);
    expect(() => buildMailOptions(a, msg({ subject: '  ' }))).toThrow(/subject/);
    expect(() => buildMailOptions(a, msg({ text: '', html: '' }))).toThrow(/empty/);
    expect(() => buildMailOptions(a, msg({ messageId: 'no-brackets' }))).toThrow(/Message-ID/);
    expect(() => buildMailOptions(a, msg({ to: Array.from({ length: 25 }, (_, i) => ({ email: `p${i}@x.ph` })) }))).toThrow(/recipients/);
    expect(() => buildMailOptions(a, msg({ attachments: [{ name: 'big', type: 'x/y', base64: Buffer.alloc(26 * 1024 * 1024).toString('base64') }] }))).toThrow(/25 MB/);
    const o = buildMailOptions(a, msg({ subject: 'Hi\r\nBcc: evil@x.ph', to: [{ name: 'M"\r\nX', email: 'm@x.ph' }] }));
    expect(o.subject).toBe('Hi Bcc: evil@x.ph');
    expect(o.to[0].name).not.toMatch(/[\r\n"]/);
  });
  it('refuses unencrypted connections to anything but this computer', () => {
    expect(() => transportOptions(normalizeAccount(account({ smtp: { host: 'smtp.example.com', port: 25, tls: 'none' } })))).toThrow(/this computer/);
    expect(transportOptions(normalizeAccount(account({ smtp: { host: '127.0.0.1', port: 2525, tls: 'none' } }))).ignoreTLS).toBe(true);
    expect(transportOptions(normalizeAccount(account())).secure).toBe(true);
    expect(transportOptions(normalizeAccount(account({ smtp: { host: 'smtp.zoho.com', port: 587, tls: 'starttls' } }))).requireTLS).toBe(true);
  });
  it('says what went wrong in plain language', () => {
    expect(friendlyError({ code: 'ENOTFOUND' }, 'IMAP')).toMatch(/server name was not found/);
    expect(friendlyError({ code: 'ECONNREFUSED' }, 'SMTP')).toMatch(/refused/);
    expect(friendlyError({ code: 'EAUTH', response: '535 Authentication Failed' }, 'SMTP')).toMatch(/app password/);
    expect(friendlyError({ authenticationFailed: true, message: 'AUTHENTICATIONFAILED Invalid credentials' }, 'IMAP')).toMatch(/rejected the login/);
    expect(friendlyError({ message: 'wrong version number' }, 'IMAP')).toMatch(/port and the encryption/);
    expect(friendlyError({ code: 'ETIMEDOUT' }, 'IMAP')).toMatch(/did not answer/);
    expect(friendlyError({ message: 'self-signed certificate' }, 'IMAP')).toMatch(/certificate/);
    expect(friendlyError({ message: 'odd' }, 'SMTP')).toMatch(/SMTP problem: odd/);
  });
});

/** A tiny in-process SMTP receiver (plain, with AUTH PLAIN/LOGIN) so the real nodemailer path can be tested end to end. */
function fakeSmtp({ user = 'sales@acme.ph', pass = 'pw123' } = {}) {
  const received = [];
  const server = net.createServer((sock) => {
    let buf = '';
    let data = null;
    let authStep = null;
    let authed = false;
    const w = (s) => sock.write(`${s}\r\n`);
    w('220 fake ESMTP');
    sock.on('data', (c) => {
      buf += c.toString('utf8');
      for (;;) {
        if (data !== null) {
          const i = buf.indexOf('\r\n.\r\n');
          if (i < 0) return;
          received.push(buf.slice(0, i));
          buf = buf.slice(i + 5);
          data = null;
          w('250 queued as FAKE1');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (authStep === 'user') { authStep = 'pass'; sock.userGiven = Buffer.from(line, 'base64').toString(); w('334 UGFzc3dvcmQ6'); continue; }
        if (authStep === 'pass') { authStep = null; authed = Buffer.from(line, 'base64').toString() === pass && sock.userGiven === user; w(authed ? '235 ok' : '535 5.7.8 Authentication failed'); continue; }
        const cmd = line.split(' ')[0].toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') { sock.write('250-localhost\r\n250-AUTH PLAIN LOGIN\r\n250 8BITMIME\r\n'); }
        else if (cmd === 'AUTH') {
          const [, mech, init] = line.split(' ');
          if (mech.toUpperCase() === 'PLAIN' && init) { const [, u, p] = Buffer.from(init, 'base64').toString().split('\0'); authed = u === user && p === pass; w(authed ? '235 ok' : '535 5.7.8 Authentication failed'); }
          else if (mech.toUpperCase() === 'LOGIN') { authStep = 'user'; w('334 VXNlcm5hbWU6'); }
          else w('504 unsupported');
        } else if (cmd === 'MAIL' || cmd === 'RCPT') w(authed ? '250 ok' : '530 5.7.0 Authentication required');
        else if (cmd === 'DATA') { data = ''; w('354 go'); }
        else if (cmd === 'RSET' || cmd === 'NOOP') w('250 ok');
        else if (cmd === 'QUIT') { w('221 bye'); sock.end(); }
        else w('502 no');
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, received, close: () => new Promise((r) => server.close(r)) })));
}

describe('real nodemailer against a fake SMTP server', () => {
  it('sends HTML + plain text + inline CID image + ICS with threading headers, and the receiver can parse it', async () => {
    const srv = await fakeSmtp();
    try {
      const a = normalizeAccount(account({ smtp: { host: '127.0.0.1', port: srv.port, tls: 'none' }, password: 'pw123' }));
      expect((await testSmtp(a)).ok).toBe(true);
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      const r = await sendMail(a, {
        to: [{ name: 'Maria', email: 'maria@lgu.gov.ph' }], subject: 'Re: Quotation ₱1,234', text: 'Plain version', html: '<p>HTML <img src="cid:logo@bidocs"></p>',
        messageId: '<m1@acme.ph>', inReplyTo: '<orig@lgu.gov.ph>', references: ['<root@lgu.gov.ph>', '<orig@lgu.gov.ph>'],
        images: [{ cid: 'logo@bidocs', mime: 'image/png', base64: png.toString('base64'), filename: 'logo.png' }],
        attachments: [{ name: 'quote.txt', type: 'text/plain', base64: Buffer.from('terms').toString('base64') }],
        ics: 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nPRODID:-//t//EN\r\nBEGIN:VEVENT\r\nUID:u1@bidocs\r\nDTSTAMP:20261204T000000Z\r\nDTSTART:20261205T010000Z\r\nSUMMARY:Meet\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n',
      });
      expect(r.messageId).toBe('<m1@acme.ph>');
      expect(r.accepted).toEqual(['maria@lgu.gov.ph']);
      expect(srv.received).toHaveLength(1);
      const p = await simpleParser(srv.received[0], { skipImageLinks: true });
      expect(p.subject).toBe('Re: Quotation ₱1,234');
      expect(p.from.value[0].address).toBe('sales@acme.ph');
      expect(p.messageId).toBe('<m1@acme.ph>');
      expect(p.inReplyTo).toBe('<orig@lgu.gov.ph>');
      expect(p.references).toEqual(['<root@lgu.gov.ph>', '<orig@lgu.gov.ph>']);
      expect(p.text).toContain('Plain version');
      expect(p.html).toContain('cid:logo@bidocs');
      const names = p.attachments.map((x) => x.filename || x.contentType);
      expect(names).toEqual(expect.arrayContaining(['logo.png', 'quote.txt']));
      expect(p.attachments.find((x) => x.filename === 'logo.png').cid).toBe('logo@bidocs');
      expect(srv.received[0]).toMatch(/text\/calendar/);
    } finally { await srv.close(); }
  });
  it('turns a wrong password and a closed port into plain-language errors', async () => {
    const srv = await fakeSmtp();
    try {
      const bad = normalizeAccount(account({ smtp: { host: '127.0.0.1', port: srv.port, tls: 'none' }, password: 'wrong' }));
      const t = await testSmtp(bad);
      expect(t.ok).toBe(false);
      expect(t.error).toMatch(/rejected the login/);
      await expect(sendMail(bad, { to: [{ email: 'a@b.ph' }], subject: 's', text: 't' })).rejects.toThrow(/rejected the login/);
    } finally { await srv.close(); }
    const closed = normalizeAccount(account({ smtp: { host: '127.0.0.1', port: 1, tls: 'none' }, password: 'x' }));
    expect((await testSmtp(closed)).error).toMatch(/refused/);
  });
});

// ───────────────────────────── IMAP parsing (raw message -> stored shape) ─────────────────────────────

describe('inbound message parsing', () => {
  const raw = [
    'From: "Juan Dela Cruz" <Juan@LGU.gov.ph>', 'To: sales@acme.ph', 'Cc: bac@lgu.gov.ph', 'Subject: Re: Quotation', 'Date: Fri, 04 Dec 2026 09:30:00 +0800',
    'Message-ID: <abc@lgu.gov.ph>', 'In-Reply-To: <m1@acme.ph>', 'References: <root@lgu.gov.ph> <m1@acme.ph>', 'List-Unsubscribe: <mailto:u@x.ph>',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '',
    '--B', 'Content-Type: multipart/alternative; boundary="A"', '',
    '--A', 'Content-Type: text/plain; charset=utf-8', '', 'Please send the revised quotation.', '', '--A', 'Content-Type: text/html; charset=utf-8', '',
    '<p onclick="x()">Please <b>send</b></p><script>alert(1)</script><img src="https://t.example/p.gif">', '--A--',
    '--B', 'Content-Type: text/plain; name="spec.txt"', 'Content-Disposition: attachment; filename="spec.txt"', '', 'spec contents', '--B--', '',
  ].join('\r\n');

  it('extracts addresses, threading ids, sanitised html, text and attachments', async () => {
    const m = await parseRaw(Buffer.from(raw), { uid: 7, folder: 'INBOX', seen: true });
    expect(m).toMatchObject({ uid: 7, folder: 'INBOX', seen: true, messageId: '<abc@lgu.gov.ph>', inReplyTo: '<m1@acme.ph>', subject: 'Re: Quotation', auto: true });
    expect(m.references).toEqual(['<root@lgu.gov.ph>', '<m1@acme.ph>']);
    expect(m.from).toEqual({ name: 'Juan Dela Cruz', email: 'juan@lgu.gov.ph' });
    expect(m.to[0].email).toBe('sales@acme.ph');
    expect(m.cc[0].email).toBe('bac@lgu.gov.ph');
    expect(m.date).toBe('2026-12-04T01:30:00.000Z');
    expect(m.text).toContain('revised quotation');
    expect(m.html).not.toMatch(/script|onclick|t\.example/);
    expect(m.blockedImages).toBe(1);
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments[0]).toMatchObject({ name: 'spec.txt', tooLarge: false });
    expect(Buffer.from(m.attachments[0].base64, 'base64').toString()).toContain('spec contents');
  });
  it('keeps big attachments listed but not stored', async () => {
    const big = raw.replace('spec contents', 'x'.repeat(3 * 1024 * 1024));
    const m = await parseRaw(Buffer.from(big), {});
    expect(m.attachments[0].tooLarge).toBe(true);
    expect(m.attachments[0].base64).toBe('');
    expect(m.attachments[0].size).toBeGreaterThan(2 * 1024 * 1024);
  });
});

// ───────────────────────────── bridge ─────────────────────────────

describe('bridge with the in-memory mock mailbox', () => {
  const setup = () => { const mock = createMockBackend(); const bridge = createBridge({ dataDir: mk(), mock }); return { mock, bridge }; };
  const T = 'tenant-test-1';

  it('stores the account encrypted, never returns the password, and keeps the old password when editing', async () => {
    const { bridge } = setup();
    const st = await bridge.saveAccount({ tenantId: T, account: account({ password: MOCK_PASSWORD }) });
    expect(st.configured).toBe(true);
    expect(JSON.stringify(st)).not.toContain(MOCK_PASSWORD);
    expect(JSON.stringify(await bridge.status({ tenantId: T }))).not.toContain(MOCK_PASSWORD);
    await bridge.saveAccount({ tenantId: T, account: { ...account(), password: '', displayName: 'New name' } });
    expect(await bridge.testConnection({ tenantId: T })).toMatchObject({ imap: { ok: true }, smtp: { ok: true } });
    expect((await bridge.status({ tenantId: T })).account.displayName).toBe('New name');
    expect((await bridge.removeAccount({ tenantId: T })).removed).toBe(true);
    expect((await bridge.status({ tenantId: T })).configured).toBe(false);
  });
  it('validates input and refuses unknown companies and methods', async () => {
    const { bridge } = setup();
    expect((await callBridge(bridge, 'status', { tenantId: '../etc' })).error).toMatch(/Unknown company/);
    expect((await callBridge(bridge, 'exec', {})).error).toMatch(/Unknown mail method/);
    expect((await callBridge(bridge, 'saveAccount', { tenantId: T, account: account({ address: 'nope' }) })).error).toMatch(/full mailbox address/);
    expect((await callBridge(bridge, 'saveAccount', { tenantId: T, account: account({ password: '' }) })).error).toMatch(/password/);
    expect((await callBridge(bridge, 'send', { tenantId: T, message: {} })).error).toMatch(/No mailbox/);
  });
  it('tests a wrong password with a plain message, syncs injected mail incrementally and records what was sent', async () => {
    const { bridge, mock } = setup();
    const bad = await bridge.testConnection({ account: account({ password: 'wrong' }) });
    expect(bad.imap.ok).toBe(false);
    expect(bad.imap.error).toMatch(/rejected the login/);
    await bridge.saveAccount({ tenantId: T, account: account({ password: MOCK_PASSWORD }) });
    await mock.inject('From: A <a@x.ph>\r\nTo: sales@acme.ph\r\nSubject: One\r\nMessage-ID: <1@x.ph>\r\nDate: Fri, 04 Dec 2026 09:00:00 +0800\r\n\r\nfirst');
    await mock.inject('From: B <b@x.ph>\r\nTo: sales@acme.ph\r\nSubject: Two\r\nMessage-ID: <2@x.ph>\r\nDate: Fri, 04 Dec 2026 10:00:00 +0800\r\n\r\nsecond');
    const first = await bridge.sync({ tenantId: T, folders: [{ key: 'INBOX', sinceUid: 0 }] });
    expect(first[0].messages.map((m) => m.subject)).toEqual(['One', 'Two']);
    const next = await bridge.sync({ tenantId: T, folders: [{ key: 'INBOX', sinceUid: first[0].lastUid }] });
    expect(next[0].messages).toHaveLength(0);
    await bridge.send({ tenantId: T, message: { to: [{ email: 'a@x.ph' }], subject: 'Re: One', text: 'ok', messageId: '<o1@acme.ph>', inReplyTo: '<1@x.ph>' } });
    const out = await bridge.mockOutbox();
    expect(out).toHaveLength(1);
    expect(out[0].options.from.address).toBe('sales@acme.ph');
    expect(out[0].options.inReplyTo).toBe('<1@x.ph>');
    const sent = await bridge.sync({ tenantId: T, folders: [{ key: 'SENT', sinceUid: 0 }] });
    expect(sent[0].messages[0].subject).toBe('Re: One');
  });
  it('has a safety cap on messages sent per hour', async () => {
    const mock = createMockBackend();
    const bridge = createBridge({ dataDir: mk(), mock, maxSendsPerHour: 2 });
    await bridge.saveAccount({ tenantId: T, account: account({ password: MOCK_PASSWORD }) });
    const m = { to: [{ email: 'a@x.ph' }], subject: 's', text: 't' };
    await bridge.send({ tenantId: T, message: m });
    await bridge.send({ tenantId: T, message: m });
    await expect(bridge.send({ tenantId: T, message: m })).rejects.toThrow(/Safety limit/);
  });
  it('mock injection is not available on a real bridge', async () => {
    const bridge = createBridge({ dataDir: mk() });
    expect((await callBridge(bridge, 'mockInject', { raw: 'x' })).error).toMatch(/Not available/);
  });
});

describe('HTTP handler (loopback server with token)', () => {
  let server;
  afterEach(() => new Promise((r) => (server ? server.close(r) : r())));
  const start = async (extra = {}) => {
    const mock = createMockBackend();
    const handler = createBridgeHandler({ bridge: createBridge({ dataDir: mk(), mock }), allowedOrigins: [], ...extra });
    server = http.createServer((req, res) => handler(req, res));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    return { port: server.address().port, handler };
  };
  const call = (port, route, { method = 'POST', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: `/${route}`, method, headers: { ...headers } }, (res) => {
      let s = '';
      res.on('data', (c) => (s += c));
      res.on('end', () => resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
  const json = { 'Content-Type': 'application/json' };

  it('handshake gives the token to the app origin only; calls need the token, JSON and a sane Host/Origin', async () => {
    const { port, handler } = await start();
    const hs = await call(port, 'handshake', { method: 'GET' });
    expect(hs.status).toBe(200);
    expect(hs.body.result.token).toBe(handler.token);
    expect(hs.body.result.mock).toBe(true);
    expect((await call(port, 'handshake', { method: 'GET', headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call(port, 'handshake', { method: 'GET', headers: { Host: 'evil.example' } })).status).toBe(403);
    expect((await call(port, 'status', { headers: json, body: { tenantId: 'tenant-test-1' } })).status).toBe(401);
    expect((await call(port, 'status', { headers: { ...json, 'x-bidocs-mail-token': 'wrong' }, body: {} })).status).toBe(401);
    const ok = await call(port, 'status', { headers: { ...json, 'x-bidocs-mail-token': handler.token }, body: { tenantId: 'tenant-test-1' } });
    expect(ok.status).toBe(200);
    expect(ok.body.result.configured).toBe(false);
    expect((await call(port, 'status', { headers: { 'Content-Type': 'text/plain', 'x-bidocs-mail-token': handler.token }, body: '{}' })).status).toBe(415);
    expect((await call(port, 'status', { headers: { ...json, 'x-bidocs-mail-token': handler.token }, body: '{not json' })).status).toBe(400);
    expect((await call(port, 'status', { method: 'GET', headers: { 'x-bidocs-mail-token': handler.token } })).status).toBe(405);
    expect((await call(port, 'nonsense', { headers: { ...json, 'x-bidocs-mail-token': handler.token }, body: {} })).body.error).toMatch(/Unknown mail method/);
  });
  it('rate limits calls', async () => {
    const { port, handler } = await start({ maxPerMinute: 3 });
    const h = { ...json, 'x-bidocs-mail-token': handler.token };
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await call(port, 'status', { headers: h, body: { tenantId: 'tenant-test-1' } })).status);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
    expect(codes.slice(3)).toEqual([429, 429]);
  });
});
