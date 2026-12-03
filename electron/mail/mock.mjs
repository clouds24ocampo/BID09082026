/**
 * In-memory mail backend used when BIDOCS_MAIL_MOCK=1 (browser tests, demos without a mailbox). It never touches the network.
 * Inbound mail is added with `inject(rawRfc822)`, which goes through the REAL parser and sanitiser; sending is validated by the
 * real message builder and then captured in `outbox` so a test can inspect exactly what would have been sent.
 */
import { buildMailOptions } from './smtp.mjs';
import { parseRaw } from './imap.mjs';

export const MOCK_PASSWORD = 'mock-ok';

export function createMockBackend() {
  let uid = 0;
  const inbox = [];
  const sent = [];
  const outbox = [];
  const reject = (proto) => ({ ok: false, error: `The mailbox rejected the login. Check the address and password. (mock ${proto}: use the password "${MOCK_PASSWORD}")` });

  return {
    mock: true,
    outbox,
    async inject(raw) {
      const m = await parseRaw(Buffer.from(raw, 'utf8'), { uid: ++uid, folder: 'INBOX', seen: false });
      inbox.push(m);
      return { uid: m.uid, messageId: m.messageId };
    },
    async test(account) {
      const ok = account.password === MOCK_PASSWORD;
      return { imap: ok ? { ok: true, messages: inbox.length } : reject('IMAP'), smtp: ok ? { ok: true } : reject('SMTP') };
    },
    async send(account, msg) {
      if (account.password !== MOCK_PASSWORD) throw new Error('The mailbox rejected the login.');
      const options = buildMailOptions(account, msg);
      const messageId = options.messageId || `<mock-${Date.now().toString(36)}@mock.local>`;
      outbox.push({ options, messageId, at: new Date().toISOString() });
      uid += 1;
      sent.push({
        folder: 'SENT', uid, seen: true, messageId, inReplyTo: options.inReplyTo || '', references: options.references || [],
        from: { name: account.displayName || '', email: account.address }, to: options.to.map((a) => ({ name: a.name, email: a.address.toLowerCase() })), cc: [],
        replyTo: null, subject: options.subject, date: new Date().toISOString(), text: options.text || '', html: '', blockedImages: 0, attachments: [], auto: false, listUnsubscribe: false,
      });
      return { messageId, accepted: options.to.map((a) => a.address), rejected: [], response: '250 mock accepted' };
    },
    async sync(_account, { folders }) {
      return folders.map((f) => {
        const pool = f.key === 'SENT' ? sent : inbox;
        const messages = pool.filter((m) => m.uid > (f.sinceUid || 0));
        return { key: f.key, path: f.key === 'SENT' ? 'Sent' : 'INBOX', messages, lastUid: messages.reduce((n, m) => Math.max(n, m.uid), f.sinceUid || 0), uidValidity: 1, reset: false };
      });
    },
    /** A fixed fake DNS zone so the checklist can be shown without a real domain. */
    resolver: {
      async resolveMx(d) {
        if (d === 'nomail.example.com') { const e = new Error('none'); e.code = 'ENODATA'; throw e; }
        return [{ exchange: 'mx.zoho.com', priority: 10 }, { exchange: 'mx2.zoho.com', priority: 20 }, { exchange: 'mx3.zoho.com', priority: 50 }];
      },
      async resolveTxt(name) {
        if (name.startsWith('_dmarc.')) return [['v=DMARC1; p=none; rua=mailto:dmarc@mock.local']];
        if (name.includes('._domainkey.')) { const e = new Error('none'); e.code = 'ENOTFOUND'; throw e; }
        return [['v=spf1 include:zohomail.com -all']];
      },
    },
  };
}
