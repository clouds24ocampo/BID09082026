/**
 * Mail storage and orchestration (per company).
 *  - one localStorage record per message: bidocs_crm_<tenant>_mail_<id>  (header + 200-character snippet, sync-safe: the id is a
 *    hash of the Message-ID, so the same message is the same record on every device);
 *  - bodies and attachments in IndexedDB: crm_mail_<tenant>_<id> / crm_mailatt_<tenant>_<id>_<n> (tenant id in the key: they sync
 *    with the company and "Delete company" removes them);
 *  - device-only settings (mailbox address, hosts, sync cursors, AI settings; NEVER the password) in bidocs_sync_crmmail_<tenant>,
 *    which the sync engine leaves out and company deletion still removes;
 *  - the reply playbook and busy list in bidocs_crm_<tenant>_playbook (shared with the company).
 */
import { deletePdfData, loadPdfData, savePdfData } from './vaultIndexedDB';
import { manilaIso, type Addr, type Contact, type Lifecycle, type Mail, type MailAiInfo, type MailAttachmentRef, type MailData } from './crmCore';
import { crmAudit, crmNotify, createRecord, getRecord, listRecords, onEraseContactMail, updateRecord, writeVerified, crmKey, type Actor } from './crmStore';
import {
  buildReplyHeaders, emptyThreadIndex, hash53, indexMessage, leadFromInbound, looksLikeOptOut, mailIdFor, matchContact, newMessageId, nextLifecycle, replySubject, resolveThreadId,
  type LifecycleEvent, type ThreadIndex,
} from './crmMail';
import { mailApi, type BridgeMessage, type OutgoingBridgeMessage, type PublicAccount } from './crmMailClient';
import { DEFAULT_AI, DEFAULT_PLAYBOOK, type AiConfig, type Playbook } from './crmAi';
import { buildIcs, parseIso, toManilaIso } from './crmMeet';

// ───────────────────────────── device settings and playbook ─────────────────────────────

export interface MailDevice {
  account?: PublicAccount;
  provider: string;
  region: string;
  paid: boolean;
  domain: string;
  sync: Partial<Record<'INBOX' | 'SENT', { uid: number; validity: number }>>;
  lastSyncAt?: string;
  autoPoll: boolean;
  ai: AiConfig;
}
const DEFAULT_DEVICE: MailDevice = { provider: 'zoho', region: 'com', paid: true, domain: '', sync: {}, autoPoll: true, ai: DEFAULT_AI };
const deviceKey = (t: string) => `bidocs_sync_crmmail_${t}`;
const playbookKey = (t: string) => `bidocs_crm_${t}_playbook`;

export function getDevice(tenantId: string): MailDevice {
  try {
    const raw = localStorage.getItem(deviceKey(tenantId));
    const d = raw ? JSON.parse(raw) : {};
    return { ...DEFAULT_DEVICE, ...d, ai: { ...DEFAULT_AI, ...(d.ai ?? {}) }, sync: d.sync ?? {} };
  } catch {
    return { ...DEFAULT_DEVICE };
  }
}
export function saveDevice(tenantId: string, d: MailDevice): string | null {
  return writeVerified(deviceKey(tenantId), d);
}

export function getPlaybook(tenantId: string): Playbook {
  try {
    const raw = localStorage.getItem(playbookKey(tenantId));
    const p = raw ? JSON.parse(raw) : {};
    return { ...DEFAULT_PLAYBOOK, ...p, meeting: { ...DEFAULT_PLAYBOOK.meeting, ...(p.meeting ?? {}) }, faqs: Array.isArray(p.faqs) ? p.faqs : [], busy: Array.isArray(p.busy) ? p.busy : [] };
  } catch {
    return { ...DEFAULT_PLAYBOOK };
  }
}
export function savePlaybook(tenantId: string, p: Playbook, actor: Actor): string | null {
  const err = writeVerified(playbookKey(tenantId), p);
  if (!err) { crmAudit(tenantId, actor, 'SETTINGS_CHANGE', 'playbook', 'Reply playbook', 'updated the AI reply playbook and meeting rules'); crmNotify(tenantId); }
  return err;
}

// ───────────────────────────── bodies and attachments (IndexedDB) ─────────────────────────────

export interface MailBody { text: string; html?: string; /** The AI's original text, kept to tell AI-drafted from human-edited. */ aiText?: string }
const bodyKey = (t: string, id: string) => `crm_mail_${t}_${id}`;
const attKey = (t: string, id: string, n: number) => `crm_mailatt_${t}_${id}_${n}`;

export async function saveMailBody(tenantId: string, id: string, b: MailBody): Promise<void> { await savePdfData(bodyKey(tenantId, id), JSON.stringify(b)); }
export async function loadMailBody(tenantId: string, id: string): Promise<MailBody> {
  try {
    const raw = await loadPdfData(bodyKey(tenantId, id));
    return raw ? (JSON.parse(raw) as MailBody) : { text: '' };
  } catch {
    return { text: '' };
  }
}
export async function loadMailAttachment(key: string): Promise<{ dataUrl: string } | null> {
  const d = await loadPdfData(key);
  return d ? { dataUrl: d } : null;
}

onEraseContactMail((tenantId, mails) => {
  for (const m of mails) {
    void deletePdfData(bodyKey(tenantId, m.id));
    m.attachments.forEach((a) => { if (a.key) void deletePdfData(a.key); });
  }
});

// ───────────────────────────── lifecycle ─────────────────────────────

/** Moves a contact forward (or to Lost) after a mail, meeting or deal event. Returns the new stage when it changed. */
export function applyLifecycle(tenantId: string, contactId: string | undefined, ev: LifecycleEvent, actor: Actor, opts: { createdByThisMessage?: boolean } = {}): Lifecycle | null {
  if (!contactId) return null;
  const c = getRecord(tenantId, 'contact', contactId);
  if (!c || c.archived) return null;
  const next = nextLifecycle(c.lifecycle, ev, opts);
  if (next === (c.lifecycle ?? 'LEAD')) return null;
  const r = updateRecord(tenantId, 'contact', contactId, { lifecycle: next }, actor);
  return r.ok ? next : null;
}

// ───────────────────────────── ingest (sync) ─────────────────────────────

export interface IngestResult { added: number; leads: number; optOuts: number; skipped: number }

const snippetOf = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 200);
const safeDate = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? new Date() : d; };

function threadIndexOf(mails: Mail[]): ThreadIndex {
  const idx = emptyThreadIndex();
  for (const m of mails) {
    const counter = m.direction === 'IN' ? m.from.email : m.to[0]?.email || '';
    indexMessage(idx, { messageId: m.messageId, subject: m.subject, counterpart: counter, dateMs: Date.parse(m.date) || 0 }, m.threadId);
  }
  return idx;
}

/**
 * Stores messages from the bridge: one record each (duplicates by Message-ID are skipped), matched to a contact by address.
 * A person who writes to us and is not in the CRM becomes a LEAD (source "inbound email", consent not given, so never part of a
 * campaign). Automatic mail (newsletters, list mail) is stored but does not create a lead.
 */
export async function ingestMessages(tenantId: string, actor: Actor, msgs: BridgeMessage[], ownAddress: string): Promise<IngestResult> {
  const own = ownAddress.toLowerCase();
  const contacts: Contact[] = listRecords(tenantId, 'contact');
  const existing = listRecords(tenantId, 'mail');
  const known = new Set(existing.map((m) => m.id));
  const idx = threadIndexOf(existing);
  const res: IngestResult = { added: 0, leads: 0, optOuts: 0, skipped: 0 };

  for (const msg of [...msgs].sort((a, b) => a.date.localeCompare(b.date))) {
    const messageId = msg.messageId || `<${hash53(`${msg.folder}:${msg.uid}:${msg.date}:${msg.subject}`)}@no-message-id.local>`;
    const id = mailIdFor(messageId);
    if (known.has(id)) { res.skipped++; continue; }
    const dir: 'IN' | 'OUT' = msg.folder === 'SENT' ? 'OUT' : 'IN';
    const counterpart: Addr | undefined = dir === 'OUT' ? msg.to[0] : msg.from;
    if (!counterpart?.email) { res.skipped++; continue; }

    let contact = matchContact(contacts, counterpart.email);
    let created = false;
    if (!contact && dir === 'IN' && !msg.auto && counterpart.email !== own) {
      const r = createRecord(tenantId, 'contact', leadFromInbound(counterpart), actor, { audit: false, skipUnique: true });
      if (r.ok) { contact = r.value; contacts.push(r.value); created = true; res.leads++; }
    }

    const dateIso = manilaIso(safeDate(msg.date));
    const dateMs = Date.parse(dateIso);
    const threadId = resolveThreadId({ messageId, inReplyTo: msg.inReplyTo, references: msg.references, subject: msg.subject, counterpart: counterpart.email, dateMs }, idx);
    indexMessage(idx, { messageId, subject: msg.subject, counterpart: counterpart.email, dateMs }, threadId);

    const attachments: MailAttachmentRef[] = [];
    for (const [n, a] of msg.attachments.entries()) {
      let key = '';
      if (a.base64 && !a.tooLarge) { key = attKey(tenantId, id, n); await savePdfData(key, `data:${a.type};base64,${a.base64}`); }
      attachments.push({ name: a.name, type: a.type, size: a.size, key, inline: a.inline });
    }
    const optOut = dir === 'IN' && looksLikeOptOut(msg.text);
    const data: MailData = {
      direction: dir, state: dir === 'IN' ? 'RECEIVED' : 'SENT', messageId, ...(msg.inReplyTo ? { inReplyTo: msg.inReplyTo } : {}), references: msg.references, threadId,
      from: msg.from, to: msg.to, ...(msg.cc.length ? { cc: msg.cc } : {}), subject: msg.subject.trim() || '(no subject)', date: dateIso, snippet: snippetOf(msg.text) || '(no text)',
      seen: dir === 'OUT' ? true : msg.seen, ...(contact ? { contactId: contact.id } : {}), uid: msg.uid, attachments, ...(optOut ? { optOutSuggested: true } : {}),
    };
    const r = createRecord(tenantId, 'mail', data, actor, { id, audit: false, skipUnique: true });
    if (!r.ok) { res.skipped++; continue; }
    await saveMailBody(tenantId, id, { text: msg.text, html: msg.html || undefined });
    known.add(id);
    res.added++;
    if (optOut) res.optOuts++;
    if (contact) {
      const next = nextLifecycle(contact.lifecycle, dir === 'OUT' ? 'EMAIL_SENT' : 'EMAIL_RECEIVED', { createdByThisMessage: created });
      if (next !== (contact.lifecycle ?? 'LEAD')) {
        const u = updateRecord(tenantId, 'contact', contact.id, { lifecycle: next }, actor);
        if (u.ok) Object.assign(contact, u.value);
      }
    }
  }
  if (res.added > 0) {
    crmAudit(tenantId, actor, 'IMPORT', 'mail-sync', 'mail sync', `synced ${res.added} emails (${res.leads} new leads)`, { added: res.added, leads: res.leads, optOutSuggestions: res.optOuts });
    crmNotify(tenantId);
  }
  return res;
}

/** Fetches new mail since the last sync (incremental by UID) and stores it. */
export async function syncMail(tenantId: string, actor: Actor): Promise<IngestResult> {
  const dev = getDevice(tenantId);
  if (!dev.account) throw new Error('No mailbox is connected.');
  const folders = (['INBOX', 'SENT'] as const).map((key) => ({ key, sinceUid: dev.sync[key]?.uid ?? 0, uidValidity: dev.sync[key]?.validity ?? 0 }));
  const out = await mailApi.sync(tenantId, folders, 100);
  const total: IngestResult = { added: 0, leads: 0, optOuts: 0, skipped: 0 };
  for (const f of out) {
    const r = await ingestMessages(tenantId, actor, f.messages, dev.account.address);
    total.added += r.added; total.leads += r.leads; total.optOuts += r.optOuts; total.skipped += r.skipped;
    if (f.path) dev.sync[f.key] = { uid: f.lastUid, validity: f.uidValidity };
  }
  dev.lastSyncAt = manilaIso();
  saveDevice(tenantId, dev);
  return total;
}

export function markSeen(tenantId: string, id: string, seen = true): void {
  const m = getRecord(tenantId, 'mail', id);
  if (!m || m.seen === seen) return;
  writeVerified(crmKey(tenantId, 'mail', id), { ...m, seen, revision: m.revision + 1 });
  crmNotify(tenantId);
}

// ───────────────────────────── drafts, approval and sending ─────────────────────────────

export interface DraftInput {
  to: Addr;
  subject: string;
  text: string;
  /** Reply to this message (keeps the thread). */
  replyTo?: Mail;
  contactId?: string;
  ai?: MailAiInfo;
  aiText?: string;
  designed?: { templateId: string; revision: number };
  attachments?: { name: string; type: string; base64: string }[];
  state?: 'DRAFT' | 'NEEDS_APPROVAL';
}

/** Creates or updates a draft. Nothing is sent. AI drafts land in NEEDS_APPROVAL. */
export async function saveMailDraft(tenantId: string, actor: Actor, account: PublicAccount, input: DraftInput, existing?: Mail): Promise<{ ok: true; mail: Mail } | { ok: false; errors: string[] }> {
  const parent = input.replyTo;
  const hdr = parent ? buildReplyHeaders({ messageId: parent.messageId, references: parent.references }) : null;
  const subject = input.subject.trim() || '(no subject)';
  const attRefs: MailAttachmentRef[] = [];
  const messageId = existing?.messageId ?? newMessageId(account.address);
  const realId = existing?.id ?? mailIdFor(messageId);
  for (const [n, a] of (input.attachments ?? []).entries()) {
    const key = attKey(tenantId, realId, n);
    await savePdfData(key, `data:${a.type};base64,${a.base64}`);
    attRefs.push({ name: a.name, type: a.type, size: Math.round((a.base64.length * 3) / 4), key, inline: false });
  }
  const data: MailData = {
    direction: 'OUT', state: input.state ?? 'DRAFT', messageId, ...(hdr ? { inReplyTo: hdr.inReplyTo } : {}), references: hdr?.references ?? [],
    threadId: parent?.threadId ?? `t${hash53(messageId)}`, from: { name: account.displayName, email: account.address }, to: [input.to],
    subject: parent && !input.subject.trim() ? replySubject(parent.subject) : subject, date: manilaIso(), snippet: snippetOf(input.text) || '(no text)', seen: true,
    ...(input.contactId ? { contactId: input.contactId } : {}), attachments: attRefs, ...(input.ai ? { ai: input.ai } : {}), ...(input.designed ? { designed: input.designed } : {}),
  };
  const r = existing ? updateRecord(tenantId, 'mail', existing.id, { ...data, messageId: existing.messageId, threadId: existing.threadId }, actor) : createRecord(tenantId, 'mail', data, actor, { id: realId });
  if (!r.ok) return r;
  await saveMailBody(tenantId, r.value.id, { text: input.text, aiText: input.aiText });
  return { ok: true, mail: r.value };
}

export interface SendExtras { html?: string; images?: OutgoingBridgeMessage['images']; ics?: string; meetingPlan?: MeetingPlan }
export interface MeetingPlan { uid: string; startMs: number; endMs: number; link: string; summary: string; ics: string }

/** Builds the iCalendar invite for a planned meeting. The activity is only recorded once the email has really been sent. */
export function planMeeting(i: { startMs: number; endMs: number; link: string; summary: string; description?: string; organizer: Addr; attendee: Addr }): MeetingPlan {
  const uid = `${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : hash53(`${Date.now()}${i.attendee.email}`)}@bidocs`;
  return { uid, startMs: i.startMs, endMs: i.endMs, link: i.link, summary: i.summary, ics: buildIcs({ uid, startMs: i.startMs, endMs: i.endMs, summary: i.summary, description: i.description, link: i.link || undefined, organizer: i.organizer, attendee: i.attendee }) };
}

export function recordMeeting(tenantId: string, actor: Actor, plan: MeetingPlan, contact: Contact | undefined, attendeeEmail: string, mailId: string): string | null {
  const r = createRecord(tenantId, 'act', {
    kind: 'MEETING', subject: plan.summary, dueDate: toManilaIso(plan.startMs).slice(0, 10), ...(contact ? { contactId: contact.id } : {}),
    meeting: { start: toManilaIso(plan.startMs), end: toManilaIso(plan.endMs), link: plan.link || undefined, attendeeEmail, uid: plan.uid, status: 'SCHEDULED', mailId },
  }, actor);
  if (!r.ok) return null;
  if (contact) applyLifecycle(tenantId, contact.id, 'MEETING_SET', actor);
  return r.value.id;
}

/**
 * The ONLY path that sends: called from a button the user presses on a draft. Records the result either way.
 */
export async function approveAndSend(tenantId: string, actor: Actor, mailId: string, extras: SendExtras = {}): Promise<{ ok: true; mail: Mail } | { ok: false; error: string }> {
  const m = getRecord(tenantId, 'mail', mailId);
  if (!m || m.direction !== 'OUT') return { ok: false, error: 'This draft no longer exists.' };
  if (!['DRAFT', 'NEEDS_APPROVAL', 'FAILED'].includes(m.state)) return { ok: false, error: 'This message was already sent.' };
  const body = await loadMailBody(tenantId, mailId);
  const attachments: NonNullable<OutgoingBridgeMessage['attachments']> = [];
  for (const a of m.attachments) {
    const d = a.key ? await loadPdfData(a.key) : undefined;
    const b64 = d ? d.slice(d.indexOf(',') + 1) : '';
    if (b64) attachments.push({ name: a.name, type: a.type, base64: b64 });
  }
  const msg: OutgoingBridgeMessage = {
    to: m.to, ...(m.cc ? { cc: m.cc } : {}), subject: m.subject, text: body.text, ...(extras.html ? { html: extras.html } : {}), messageId: m.messageId,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), references: m.references, ...(extras.images?.length ? { images: extras.images } : {}),
    ...(attachments.length ? { attachments } : {}), ...(extras.ics ? { ics: extras.ics } : {}),
  };
  try {
    await mailApi.send(tenantId, msg);
  } catch (e) {
    const err = (e as Error).message;
    updateRecord(tenantId, 'mail', mailId, { state: 'FAILED', error: err.slice(0, 300) }, actor);
    return { ok: false, error: err };
  }
  const edited = body.aiText !== undefined ? hash53(body.text.trim()) !== hash53(body.aiText.trim()) : false;
  const patch: Partial<MailData> = { state: 'SENT', date: manilaIso(), error: undefined, ...(m.ai ? { ai: { ...m.ai, edited } } : {}) };
  const u = updateRecord(tenantId, 'mail', mailId, patch, actor);
  const mail = u.ok ? u.value : m;
  if (extras.meetingPlan) {
    const contact = m.contactId ? getRecord(tenantId, 'contact', m.contactId) ?? undefined : undefined;
    const actId = recordMeeting(tenantId, actor, extras.meetingPlan, contact, m.to[0]?.email || '', m.id);
    if (actId) updateRecord(tenantId, 'mail', mailId, { meetingActivityId: actId }, actor);
  }
  applyLifecycle(tenantId, m.contactId, 'EMAIL_SENT', actor);
  crmAudit(tenantId, actor, 'UPDATE', mailId, `email message ${mailId.slice(0, 8)}`, `sent email ${mailId.slice(0, 8)} from the connected mailbox (${m.ai ? `AI-drafted${edited ? ', edited by a person' : ', not edited'}` : 'written by a person'})`, { kind: 'mail', aiDrafted: !!m.ai, edited });
  return { ok: true, mail };
}

export async function deleteDraft(tenantId: string, actor: Actor, mailId: string): Promise<boolean> {
  const m = getRecord(tenantId, 'mail', mailId);
  if (!m || m.direction !== 'OUT' || m.state === 'SENT') return false;
  try { localStorage.removeItem(crmKey(tenantId, 'mail', mailId)); } catch { return false; }
  await deletePdfData(bodyKey(tenantId, mailId));
  for (const a of m.attachments) if (a.key) await deletePdfData(a.key);
  crmAudit(tenantId, actor, 'DELETE', mailId, `email message ${mailId.slice(0, 8)}`, `deleted an unsent draft ${mailId.slice(0, 8)}`, { kind: 'mail', draft: true });
  crmNotify(tenantId);
  return true;
}

export { parseIso };
