/**
 * Mail logic that needs no storage and no network: address matching and lead creation, threading headers,
 * lifecycle transitions, opt-out detection. Unit-tested.
 */
import { normEmail, normalizeTags, type Addr, type Contact, type ContactData, type Lifecycle } from './crmCore';

export type { Addr };

// ───────────────────────────── ids and hashing ─────────────────────────────

/** 53-bit string hash (cyrb53): stable, so the same Message-ID always maps to the same record key on every device. */
export function hash53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const mailIdFor = (messageId: string): string => `m${hash53(messageId.trim().toLowerCase())}`;

export function newMessageId(address: string): string {
  const domain = (address.split('@')[1] || 'bidocs.local').replace(/[^A-Za-z0-9.-]/g, '');
  const rnd = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `<${rnd}@${domain}>`;
}

// ───────────────────────────── matching and leads ─────────────────────────────

/** The contact with this address (live ones win over archived). */
export function matchContact<T extends Pick<Contact, 'email' | 'archived'>>(contacts: T[], email: string): T | undefined {
  const e = normEmail(email);
  if (!e) return undefined;
  const hits = contacts.filter((c) => normEmail(c.email) === e);
  return hits.find((c) => !c.archived) ?? hits[0];
}

export function nameFromAddress(a: Addr): string {
  if (a.name.trim()) return a.name.trim().slice(0, 100);
  const local = a.email.split('@')[0] || a.email;
  return local.replace(/[._+-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || a.email;
}

/**
 * A person who wrote to us and is not in the CRM yet becomes a LEAD. Consent is "not given": they may be answered
 * (it is their own message) but are never part of a promotional campaign until consent is recorded.
 */
export function leadFromInbound(a: Addr): ContactData {
  return {
    name: nameFromAddress(a), email: normEmail(a.email), phone: '', position: '', kind: 'OTHER', tags: normalizeTags(['inbound-lead']),
    source: 'inbound email', consent: { status: 'NOT_GIVEN', source: '', at: '' }, lifecycle: 'LEAD',
  };
}

// ───────────────────────────── threading ─────────────────────────────

/** "Re: RE[2]: Fwd: Quote" -> "quote" */
export const stripSubject = (s: string): string => {
  let t = s.trim();
  for (let i = 0; i < 10; i++) {
    const n = t.replace(/^(re|fwd?|aw|sv|tr)(\[\d+\])?\s*:\s*/i, '');
    if (n === t) break;
    t = n;
  }
  return t.trim().toLowerCase();
};
export const replySubject = (s: string): string => (/^re\s*:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`);

export interface ThreadIndex {
  byMessageId: Map<string, string>;
  bySubject: Map<string, { threadId: string; ms: number }>;
}
export const emptyThreadIndex = (): ThreadIndex => ({ byMessageId: new Map(), bySubject: new Map() });

export interface ThreadInput { messageId: string; inReplyTo?: string; references?: string[]; subject: string; counterpart: string; dateMs: number }

/** Headers first (In-Reply-To, then References from newest to oldest), then "Re:" + same person + same subject within 30 days. */
export function resolveThreadId(m: ThreadInput, idx: ThreadIndex): string {
  const candidates = [m.inReplyTo, ...[...(m.references ?? [])].reverse()].filter((x): x is string => !!x);
  for (const c of candidates) {
    const t = idx.byMessageId.get(c.toLowerCase());
    if (t) return t;
  }
  const key = `${normEmail(m.counterpart)}|${stripSubject(m.subject)}`;
  if (/^(re|aw|sv)\s*:/i.test(m.subject.trim())) {
    const s = idx.bySubject.get(key);
    if (s && Math.abs(m.dateMs - s.ms) < 30 * 86_400_000) return s.threadId;
  }
  return `t${hash53(m.messageId || key)}`;
}
export function indexMessage(idx: ThreadIndex, m: ThreadInput, threadId: string): void {
  if (m.messageId) idx.byMessageId.set(m.messageId.toLowerCase(), threadId);
  idx.bySubject.set(`${normEmail(m.counterpart)}|${stripSubject(m.subject)}`, { threadId, ms: m.dateMs });
}

/** Headers for a reply so mail apps keep it in the same conversation. References is capped at 20 ids. */
export function buildReplyHeaders(parent: { messageId: string; references?: string[] }): { inReplyTo: string; references: string[] } {
  const refs = [...(parent.references ?? []).filter((r) => r !== parent.messageId), parent.messageId].filter(Boolean);
  return { inReplyTo: parent.messageId, references: refs.slice(-20) };
}

/** The new text of a message without the quoted earlier mail. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (const l of lines) {
    if (/^\s*>/.test(l)) continue;
    if (/^\s*(on .{5,200} wrote:|-{2,}\s*original message\s*-{2,}|from:\s.+@)/i.test(l)) break;
    out.push(l);
  }
  return out.join('\n').trim();
}

/** "Unsubscribe", "stop", "remove me" ...: only a SUGGESTION to the user to add the sender to the do-not-contact list. */
export function looksLikeOptOut(text: string): boolean {
  const body = stripQuoted(text).slice(0, 600);
  if (/\b(unsubscribe|opt[\s-]?out|remove me|take me off|do not (contact|email|call)|don'?t (contact|email) me|stop (emailing|sending|contacting|messaging)|huwag (niyo )?(na )?(akong )?i?-?(email|contact))\b/i.test(body)) return true;
  return body.length <= 40 && /^(please\s+)?stop[\s.!]*$/i.test(body.trim());
}

// ───────────────────────────── lifecycle ─────────────────────────────

export type LifecycleEvent = 'EMAIL_SENT' | 'EMAIL_RECEIVED' | 'MEETING_SET' | 'QUOTED' | 'WON' | 'LOST' | 'OPTED_OUT';
const RANK: Record<Lifecycle, number> = { LEAD: 0, CONTACTED: 1, REPLIED: 2, MEETING_SET: 3, QUOTED: 4, CUSTOMER: 5, LOST: -1 };

/**
 * Automatic stage changes only move forward. A customer stays a customer (change it by hand). A lost lead that writes again
 * comes back as "Replied". `createdByThisMessage` is true when the contact was just created from an inbound email: it stays a Lead.
 */
export function nextLifecycle(current: Lifecycle | undefined, ev: LifecycleEvent, opts: { createdByThisMessage?: boolean } = {}): Lifecycle {
  const cur: Lifecycle = current ?? 'LEAD';
  const forward = (to: Lifecycle): Lifecycle => (RANK[to] > RANK[cur] ? to : cur);
  switch (ev) {
    case 'EMAIL_SENT': return cur === 'LEAD' ? 'CONTACTED' : cur;
    case 'EMAIL_RECEIVED':
      if (opts.createdByThisMessage) return cur;
      return cur === 'LOST' ? 'REPLIED' : forward('REPLIED');
    case 'MEETING_SET': return cur === 'LOST' ? 'MEETING_SET' : forward('MEETING_SET');
    case 'QUOTED': return cur === 'LOST' ? 'QUOTED' : forward('QUOTED');
    case 'WON': return 'CUSTOMER';
    case 'LOST':
    case 'OPTED_OUT': return cur === 'CUSTOMER' ? cur : 'LOST';
  }
}

export const funnelCounts = (contacts: Pick<Contact, 'lifecycle' | 'archived'>[]): Record<Lifecycle, number> => {
  const out: Record<Lifecycle, number> = { LEAD: 0, CONTACTED: 0, REPLIED: 0, MEETING_SET: 0, QUOTED: 0, CUSTOMER: 0, LOST: 0 };
  for (const c of contacts) if (!c.archived) out[c.lifecycle ?? 'LEAD']++;
  return out;
};
