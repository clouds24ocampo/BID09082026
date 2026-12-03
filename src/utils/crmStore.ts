/**
 * CRM storage (per company, local-first). Follows the ledgerStore conventions:
 *  - ONE localStorage key per record: `bidocs_crm_<tenantId>_<kind>_<id>`. The key starts with `bidocs_` and contains the
 *    tenant id, so the sync engine picks it up (last-write-wins per key: two devices only conflict on the same record) and
 *    "Delete company" removes it (AuthContext + purgeTenantData remove every `bidocs_*` key containing the tenant id).
 *  - Money is integer centavos. Dates are Asia/Manila (ISO with +08:00, or YYYY-MM-DD).
 *  - Edits carry a `revision`; a stale write (changed on another device/tab) is refused.
 *  - Nothing is deleted except by an explicit data-subject erasure of a contact (RA 10173). Everything else is ARCHIVED with a reason.
 *  - Every create / update / archive / send-status change is written to the audit trail (auditStore). Audit entries
 *    carry NO personal data (no contact names or emails): the audit chain is immutable, so personal data must never enter it.
 *  - The suppression list is one key per email and is never deleted: lifting an opt-out only marks it, with the evidence.
 */
import { recordAuditLog, type AuditAction } from './auditStore';
import { MAX_CENTAVOS } from './ledgerMoney';
import { isLinkInputOk, safeImageUrl, type EmailBlock, type ImageRef } from './crmEmail';
import {
  ACTIVITY_KINDS, DEAL_STAGES, LIFECYCLES, DEFAULT_SETTINGS, PARTY_KINDS, isValidDate, isValidEmail, manilaDate, manilaIso, normEmail, normalizeTags, text,
  type Activity, type Campaign, type Contact, type Consent, type CrmBase, type CrmSettings, type Deal, type Org, type PartyKind, type SendLog,
  type SendStatus, type Segment, type Mail, type Suppression, type SuppressionReason, type Template,
} from './crmCore';

export interface Actor { id?: string; name: string }
export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
const fail = (...errors: string[]): { ok: false; errors: string[] } => ({ ok: false, errors });

interface KindMap { mail: Mail; contact: Contact; org: Org; deal: Deal; act: Activity; tpl: Template; seg: Segment; camp: Campaign; log: SendLog }
export type CrmKind = keyof KindMap;
type DataOf<K extends CrmKind> = Omit<KindMap[K], keyof CrmBase>;

const P = 'bidocs_crm_';
export const crmPrefix = (tenantId: string, kind: string) => `${P}${tenantId}_${kind}_`;
export const crmKey = (tenantId: string, kind: string, id: string) => `${crmPrefix(tenantId, kind)}${id}`;
const settingsKey = (tenantId: string) => `${P}${tenantId}_settings`;
const suppKey = (tenantId: string, email: string) => crmKey(tenantId, 'supp', encodeURIComponent(normEmail(email)));

export const newId = (): string => {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const LABEL: Record<CrmKind, string> = { contact: 'contact', org: 'organization', deal: 'deal', act: 'activity', tpl: 'email template', seg: 'segment', camp: 'campaign', log: 'email', mail: 'email message' };
/** Personal-data kinds are identified by id only in the (immutable) audit trail. */
const PERSONAL: CrmKind[] = ['contact', 'act', 'log', 'mail'];

export const crmNotify = (tenantId: string) => notify(tenantId);
const notify = (tenantId: string) => {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bidocs:crm-updated', { detail: { tenantId } }));
  } catch { /* ignore */ }
};

export function writeVerified(key: string, value: unknown): string | null {
  try {
    const json = JSON.stringify(value);
    localStorage.setItem(key, json);
    if (localStorage.getItem(key) !== json) return 'Could not save (browser storage did not keep it). Free some space and try again.';
    return null;
  } catch {
    return 'Could not save (browser storage is full or blocked). Free some space and try again.';
  }
}

export function crmAudit(tenantId: string, actor: Actor, action: AuditAction, entityId: string, entityName: string, summary: string, details: Record<string, unknown> = {}) {
  recordAuditLog({
    tenantId,
    actor: { id: actor.id, name: actor.name },
    action,
    entityType: 'CRM',
    entityId,
    entityName,
    summary: `CRM: ${summary}`,
    details: { module: 'CRM', ...details },
  });
}

// ───────────────────────────── reading ─────────────────────────────

const isSafeCents = (n: unknown): boolean => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= MAX_CENTAVOS;
const asArray = <T,>(v: unknown, fallback: T[] = []): T[] => (Array.isArray(v) ? (v as T[]) : fallback);

/** Fills fields a hand-edited or older record may lack, and returns null when it is unusable. */
function sanitize(kind: CrmKind, tenantId: string, raw: unknown): KindMap[CrmKind] | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, any>;
  if (r.tenantId !== tenantId || typeof r.id !== 'string' || !r.id) return null;
  r.history = asArray(r.history);
  r.revision = Number.isSafeInteger(r.revision) ? r.revision : 1;
  r.createdAt = typeof r.createdAt === 'string' ? r.createdAt : '';
  if (kind === 'contact') {
    if (typeof r.name !== 'string' || typeof r.email !== 'string') return null;
    r.tags = asArray<string>(r.tags);
    r.phone = typeof r.phone === 'string' ? r.phone : '';
    r.position = typeof r.position === 'string' ? r.position : '';
    r.source = typeof r.source === 'string' ? r.source : '';
    r.kind = PARTY_KINDS.includes(r.kind) ? r.kind : 'OTHER';
    const c = r.consent && typeof r.consent === 'object' ? r.consent : {};
    r.consent = { status: ['GRANTED', 'WITHDRAWN'].includes(c.status) ? c.status : 'NOT_GIVEN', source: text(c.source), at: text(c.at), note: c.note };
  } else if (kind === 'org') {
    if (typeof r.name !== 'string') return null;
    r.tags = asArray<string>(r.tags);
    r.address = typeof r.address === 'string' ? r.address : '';
    r.kind = PARTY_KINDS.includes(r.kind) ? r.kind : 'OTHER';
  } else if (kind === 'deal') {
    if (typeof r.title !== 'string' || !Number.isSafeInteger(r.valueCents) || !DEAL_STAGES.includes(r.stage)) return null;
  } else if (kind === 'act') {
    if (typeof r.subject !== 'string' || !ACTIVITY_KINDS.includes(r.kind)) return null;
  } else if (kind === 'tpl') {
    if (typeof r.name !== 'string' || typeof r.subject !== 'string') return null;
    r.blocks = Array.isArray(r.blocks) ? r.blocks : undefined;
    if (typeof r.body !== 'string') { if (r.blocks) r.body = ''; else return null; }
  } else if (kind === 'seg') {
    if (typeof r.name !== 'string' || !r.filter || typeof r.filter !== 'object') return null;
    const f = r.filter;
    r.filter = { kinds: asArray(f.kinds), tagsAll: asArray(f.tagsAll), tagsAny: asArray(f.tagsAny), consent: asArray(f.consent), orgIds: asArray(f.orgIds), text: typeof f.text === 'string' ? f.text : '' };
  } else if (kind === 'camp') {
    if (typeof r.name !== 'string') return null;
  } else if (kind === 'mail') {
    if (typeof r.messageId !== 'string' || typeof r.subject !== 'string' || !r.from || typeof r.from.email !== 'string' || !['IN', 'OUT'].includes(r.direction)) return null;
    r.references = asArray(r.references);
    r.to = asArray(r.to);
    r.attachments = asArray(r.attachments);
    r.snippet = typeof r.snippet === 'string' ? r.snippet : '';
    r.threadId = typeof r.threadId === 'string' ? r.threadId : r.id;
  } else if (kind === 'log') {
    if (typeof r.toEmail !== 'string' || typeof r.subject !== 'string' || typeof r.body !== 'string') return null;
  }
  return r as KindMap[CrmKind];
}

function scan<T>(prefix: string, parse: (raw: string | null) => T | null): { ok: T[]; bad: string[] } {
  const ok: T[] = [];
  const bad: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(prefix)) continue;
      let v: T | null = null;
      try { v = parse(localStorage.getItem(k)); } catch { v = null; }
      if (v) ok.push(v); else bad.push(k);
    }
  } catch { /* storage blocked */ }
  return { ok, bad };
}

/** Every stored record of a kind (archived ones included), oldest first. */
export function listRecords<K extends CrmKind>(tenantId: string, kind: K): KindMap[K][] {
  if (!tenantId) return [];
  const { ok } = scan<KindMap[K]>(crmPrefix(tenantId, kind), (raw) => (raw ? (sanitize(kind, tenantId, JSON.parse(raw)) as KindMap[K] | null) : null));
  return ok.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Keys that look like CRM records but cannot be read (shown, never silently ignored). */
export function listDamaged(tenantId: string): string[] {
  const kinds: CrmKind[] = ['contact', 'org', 'deal', 'act', 'tpl', 'seg', 'camp', 'log', 'mail'];
  return kinds.flatMap((k) => scan(crmPrefix(tenantId, k), (raw) => (raw ? sanitize(k, tenantId, JSON.parse(raw)) : null)).bad);
}

export function getRecord<K extends CrmKind>(tenantId: string, kind: K, id: string): KindMap[K] | null {
  try {
    const raw = localStorage.getItem(crmKey(tenantId, kind, id));
    return raw ? (sanitize(kind, tenantId, JSON.parse(raw)) as KindMap[K] | null) : null;
  } catch {
    return null;
  }
}

// ───────────────────────────── validation ─────────────────────────────

/** Links must be http(s) / mailto / tel (or a merge field); linked images must be https. */
function blockErrors(blocks: EmailBlock[] | undefined): string[] {
  const e: string[] = [];
  (blocks ?? []).forEach((b, i) => {
    const n = i + 1;
    const urls: string[] = b.type === 'button' ? [b.url] : b.type === 'hero' || b.type === 'image' ? [b.link] : [];
    for (const u of urls) if (!isLinkInputOk(u)) e.push(`Block ${n}: the link "${u.slice(0, 50)}" is not allowed (use https://, http://, mailto: or tel:).`);
    const imgs: ImageRef[] = b.type === 'hero' || b.type === 'image' ? [b.image] : b.type === 'columns' ? [b.left.image, b.right.image] : [];
    for (const im of imgs) if (im.kind === 'url' &&!safeImageUrl(im.url)) e.push(`Block ${n}: the image link must start with https://.`);
  });
  return e;
}

const consentErrors = (c: Consent): string[] => {
  const e: string[] = [];
  if (c.status === 'GRANTED') {
    if (!text(c.source)) e.push('Consent: say how it was obtained (signed form, email reply, event sign-up ...).');
    if (!isValidDate(c.at)) e.push('Consent: enter the date it was given.');
  }
  return e;
};

/** Reasons a record cannot be saved. `selfId` is excluded from uniqueness checks. */
export function validateRecord<K extends CrmKind>(tenantId: string, kind: K, d: DataOf<K>, selfId?: string, skipUnique = false): string[] {
  const e: string[] = [];
  const x = d as any;
  switch (kind) {
    case 'contact': {
      if (!text(x.name)) e.push('Name is required.');
      if (!text(x.email) && !text(x.phone)) e.push('Enter an email address or a phone number.');
      if (text(x.email) && !isValidEmail(text(x.email))) e.push('Email address is not valid.');
      if (!PARTY_KINDS.includes(x.kind)) e.push('Choose the contact type.');
      if (x.lifecycle && !LIFECYCLES.includes(x.lifecycle)) e.push('Invalid lifecycle stage.');
      e.push(...consentErrors(x.consent));
      if (!skipUnique && text(x.email)) {
        const dup = listRecords(tenantId, 'contact').find((c) => !c.archived && c.id !== selfId && normEmail(c.email) === normEmail(x.email));
        if (dup) e.push('A contact with this email already exists.');
      }
      break;
    }
    case 'org':
      if (!text(x.name)) e.push('Organization name is required.');
      if (!PARTY_KINDS.includes(x.kind)) e.push('Choose the organization type.');
      break;
    case 'deal':
      if (!text(x.title)) e.push('Deal title is required.');
      if (!DEAL_STAGES.includes(x.stage)) e.push('Choose a stage.');
      if (!isSafeCents(x.valueCents)) e.push('Deal value must be a valid peso amount.');
      if (x.expectedClose && !isValidDate(x.expectedClose)) e.push('Expected close date is not valid.');
      if (x.stage === 'LOST' && !text(x.lostReason)) e.push('Say why the deal was lost.');
      break;
    case 'act':
      if (!ACTIVITY_KINDS.includes(x.kind)) e.push('Choose the activity type.');
      if (!text(x.subject)) e.push('Enter a subject.');
      if (x.dueDate && !isValidDate(x.dueDate)) e.push('Due date is not valid.');
      if (x.kind === 'TASK' && !x.dueDate) e.push('A task needs a due date.');
      break;
    case 'tpl':
      if (!text(x.name)) e.push('Template name is required.');
      if (!text(x.subject)) e.push('Subject is required.');
      if (!text(x.body) && !(Array.isArray(x.blocks) && x.blocks.length)) e.push('Message body is required.');
      e.push(...blockErrors(x.blocks));
      break;
    case 'seg':
      if (!text(x.name)) e.push('Segment name is required.');
      break;
    case 'camp':
      if (!text(x.name)) e.push('Campaign name is required.');
      if (!x.templateId || !getRecord(tenantId, 'tpl', x.templateId)) e.push('Choose an email template.');
      if (!x.segmentId || !getRecord(tenantId, 'seg', x.segmentId)) e.push('Choose a segment (who receives it).');
      break;
    case 'mail':
      if (!['IN', 'OUT'].includes(x.direction)) e.push('Invalid mail direction.');
      if (!['RECEIVED', 'SENT', 'DRAFT', 'NEEDS_APPROVAL', 'FAILED'].includes(x.state)) e.push('Invalid mail state.');
      if (x.direction === 'OUT' && !(x.to ?? []).length) e.push('Add a recipient.');
      if (x.direction === 'OUT' && (x.to ?? []).some((a: { email: string }) => !isValidEmail(a.email))) e.push('A recipient address is not valid.');
      break;
    case 'log':
      if (!isValidEmail(x.toEmail)) e.push('Recipient email is not valid.');
      if (!text(x.subject)) e.push('Subject is required.');
      if (!text(x.body)) e.push('Message body is required.');
      if (!['DRAFT', 'QUEUED', 'SENT_MANUALLY', 'FAILED'].includes(x.status)) e.push('Invalid send status.');
      break;
  }
  return e;
}

const clean = <T extends object>(d: T): T => {
  const c: any = { ...d };
  for (const k of ['name', 'email', 'phone', 'position', 'orgName', 'source', 'title', 'subject', 'address', 'website', 'lostReason']) {
    if (typeof c[k] === 'string') c[k] = c[k].trim();
  }
  if (typeof c.email === 'string') c.email = c.email.toLowerCase();
  if (Array.isArray(c.tags)) c.tags = normalizeTags(c.tags);
  for (const k of Object.keys(c)) if (c[k] === undefined || c[k] === '') { if (!['phone', 'position', 'address', 'email', 'source'].includes(k)) delete c[k]; }
  return c as T;
};

// ───────────────────────────── create / update / archive ─────────────────────────────

interface WriteOpts { audit?: boolean; skipUnique?: boolean }

export function createRecord<K extends CrmKind>(tenantId: string, kind: K, data: DataOf<K>, actor: Actor, opts: WriteOpts & { id?: string; now?: Date } = {}): Result<KindMap[K]> {
  const d = clean(data);
  const errors = validateRecord(tenantId, kind, d, undefined, opts.skipUnique);
  if (errors.length) return { ok: false, errors };
  const at = manilaIso(opts.now);
  const id = opts.id || newId();
  const rec = { ...d, id, tenantId, createdAt: at, createdBy: actor.name, updatedAt: at, updatedBy: actor.name, revision: 1, history: [{ at, by: actor.name, action: 'CREATE' }] } as unknown as KindMap[K];
  const err = writeVerified(crmKey(tenantId, kind, id), rec);
  if (err) return fail(err);
  if (opts.audit !== false) {
    const name = PERSONAL.includes(kind) ? `${LABEL[kind]} ${id.slice(0, 8)}` : String((d as any).name || (d as any).title);
    crmAudit(tenantId, actor, 'CREATE', id, name, `created ${LABEL[kind]} ${PERSONAL.includes(kind) ? id.slice(0, 8) : `"${name}"`}`, { kind, ...(kind === 'deal' ? { valueCents: (d as any).valueCents, stage: (d as any).stage } : {}) });
    notify(tenantId);
  }
  return { ok: true, value: rec };
}

const STALE = 'This record was changed elsewhere (another device or tab) since you opened it. Close it and open it again so you do not overwrite that change.';

export function updateRecord<K extends CrmKind>(tenantId: string, kind: K, id: string, patch: Partial<DataOf<K>>, actor: Actor, expectedRevision?: number): Result<KindMap[K]> {
  const prev = getRecord(tenantId, kind, id);
  if (!prev) return fail('This record no longer exists.');
  if (expectedRevision !== undefined && prev.revision !== expectedRevision) return fail(STALE);
  if (prev.archived) return fail('An archived record cannot be edited. Restore it first.');
  const { id: _i, tenantId: _t, createdAt, createdBy, updatedAt: _u, updatedBy: _ub, revision, history, archived, ...prevData } = prev as any;
  const next = clean({ ...prevData, ...patch }) as DataOf<K>;
  const errors = validateRecord(tenantId, kind, next, id);
  if (errors.length) return { ok: false, errors };
  const changed = Object.keys({ ...prevData, ...next }).filter((k) => JSON.stringify((prevData as any)[k]) !== JSON.stringify((next as any)[k]));
  if (changed.length === 0) return { ok: true, value: prev };
  const at = manilaIso();
  const stageNote = kind === 'deal' && changed.includes('stage') ? [`stage: ${(prevData as any).stage} -> ${(next as any).stage}`] : [];
  const rec = {
    ...next, id, tenantId, createdAt, createdBy, updatedAt: at, updatedBy: actor.name, revision: revision + 1,
    ...(archived ? { archived } : {}),
    history: [...history, { at, by: actor.name, action: stageNote.length ? 'STAGE' : 'EDIT', changes: [...stageNote, ...changed.filter((c) => c !== 'stage' || !stageNote.length)] }],
  } as unknown as KindMap[K];
  const err = writeVerified(crmKey(tenantId, kind, id), rec);
  if (err) return fail(err);
  const name = PERSONAL.includes(kind) ? `${LABEL[kind]} ${id.slice(0, 8)}` : String((next as any).name || (next as any).title);
  crmAudit(tenantId, actor, 'UPDATE', id, name, `updated ${LABEL[kind]} ${PERSONAL.includes(kind) ? id.slice(0, 8) : `"${name}"`} (${changed.join(', ')})${stageNote.length ? ` ${stageNote[0]}` : ''}`, { kind, fields: changed, revision: rec.revision });
  notify(tenantId);
  return { ok: true, value: rec };
}

export function archiveRecord(tenantId: string, kind: CrmKind, id: string, reason: string, actor: Actor): Result<true> {
  const prev = getRecord(tenantId, kind, id) as (CrmBase & Record<string, unknown>) | null;
  if (!prev) return fail('This record no longer exists.');
  if (prev.archived) return fail('Already archived.');
  const why = reason.trim();
  if (why.length < 3) return fail('Give a reason (at least 3 characters).');
  const at = manilaIso();
  const rec = { ...prev, archived: { at, by: actor.name, reason: why }, updatedAt: at, updatedBy: actor.name, revision: prev.revision + 1, history: [...prev.history, { at, by: actor.name, action: 'ARCHIVE' }] };
  const err = writeVerified(crmKey(tenantId, kind, id), rec);
  if (err) return fail(err);
  crmAudit(tenantId, actor, 'VOID', id, `${LABEL[kind]} ${id.slice(0, 8)}`, `archived ${LABEL[kind]} ${id.slice(0, 8)} - reason: ${why}`, { kind, reason: why });
  notify(tenantId);
  return { ok: true, value: true };
}

export function restoreRecord(tenantId: string, kind: CrmKind, id: string, actor: Actor): Result<true> {
  const prev = getRecord(tenantId, kind, id) as (CrmBase & Record<string, unknown>) | null;
  if (!prev) return fail('This record no longer exists.');
  if (!prev.archived) return fail('This record is not archived.');
  const at = manilaIso();
  const { archived: _a, ...rest } = prev;
  const rec = { ...rest, updatedAt: at, updatedBy: actor.name, revision: prev.revision + 1, history: [...prev.history, { at, by: actor.name, action: 'RESTORE' }] };
  const err = writeVerified(crmKey(tenantId, kind, id), rec);
  if (err) return fail(err);
  crmAudit(tenantId, actor, 'RESTORE', id, `${LABEL[kind]} ${id.slice(0, 8)}`, `restored ${LABEL[kind]} ${id.slice(0, 8)}`, { kind });
  notify(tenantId);
  return { ok: true, value: true };
}

// ───────────────────────────── organizations ─────────────────────────────

/** The live organization with this name (case-insensitive), created when it does not exist yet. */
export function ensureOrg(tenantId: string, name: string, kind: PartyKind, actor: Actor, known?: Org[], audited = true): Org | null {
  const n = name.trim();
  if (!n) return null;
  const list = known ?? listRecords(tenantId, 'org');
  const found = list.find((o) => !o.archived && o.name.toLowerCase() === n.toLowerCase());
  if (found) return found;
  const r = createRecord(tenantId, 'org', { name: n, kind, address: '', tags: [] }, actor, { audit: audited });
  if (!r.ok) return null;
  known?.push(r.value);
  return r.value;
}

/** Create / edit a contact from a form: resolves the organization name to a record. */
export function saveContact(tenantId: string, input: ContactInput, actor: Actor, existing?: { id: string; revision: number }): Result<Contact> {
  if (input.consent.status === 'GRANTED' && input.email && listSuppressions(tenantId).some((s) => !s.lifted && s.email === normEmail(input.email))) {
    return fail('This address is on the do-not-email list. Lift it on the Setup tab first, with the evidence of new consent.');
  }
  const org = input.orgName?.trim() ? ensureOrg(tenantId, input.orgName, input.kind, actor) : null;
  const data = { ...input, orgId: org?.id, orgName: org?.name };
  if (existing) return updateRecord(tenantId, 'contact', existing.id, { ...data, orgId: data.orgId ?? undefined, orgName: data.orgName ?? undefined }, actor, existing.revision);
  return createRecord(tenantId, 'contact', data, actor);
}
export type ContactInput = DataOf<'contact'>;

// ───────────────────────────── suppression / consent ─────────────────────────────

export function listSuppressions(tenantId: string): Suppression[] {
  const { ok } = scan<Suppression>(crmPrefix(tenantId, 'supp'), (raw) => {
    const s = raw ? JSON.parse(raw) : null;
    return s && s.tenantId === tenantId && typeof s.email === 'string' ? (s as Suppression) : null;
  });
  return ok.sort((a, b) => a.at.localeCompare(b.at));
}

export function suppressEmail(tenantId: string, email: string, reason: SuppressionReason, source: string, actor: Actor): Result<Suppression> {
  const em = normEmail(email);
  if (!isValidEmail(em)) return fail('Email address is not valid.');
  try {
    const raw = localStorage.getItem(suppKey(tenantId, em));
    const cur: Suppression | null = raw ? JSON.parse(raw) : null;
    if (cur && !cur.lifted) return { ok: true, value: cur };
  } catch { /* overwrite damaged */ }
  const rec: Suppression = { email: em, tenantId, reason, source: text(source) || 'Manual', at: manilaIso(), by: actor.name };
  const err = writeVerified(suppKey(tenantId, em), rec);
  if (err) return fail(err);
  crmAudit(tenantId, actor, 'CREATE', 'suppression', 'suppression', `added an address to the do-not-email list (${reason})`, { reason });
  notify(tenantId);
  return { ok: true, value: rec };
}

/** Lifting needs the evidence of fresh consent. The old opt-out stays on record. */
export function liftSuppression(tenantId: string, email: string, note: string, actor: Actor): Result<true> {
  const why = note.trim();
  if (why.length < 5) return fail('Describe the new consent you received (at least 5 characters).');
  try {
    const raw = localStorage.getItem(suppKey(tenantId, email));
    const cur: Suppression | null = raw ? JSON.parse(raw) : null;
    if (!cur || cur.lifted) return fail('This address is not on the do-not-email list.');
    const err = writeVerified(suppKey(tenantId, email), { ...cur, lifted: { at: manilaIso(), by: actor.name, note: why } });
    if (err) return fail(err);
  } catch {
    return fail('Could not read the do-not-email list.');
  }
  crmAudit(tenantId, actor, 'RESTORE', 'supp', 'suppression', 'lifted a do-not-email entry (new consent recorded)', {});
  notify(tenantId);
  return { ok: true, value: true };
}

/** Unsubscribe / bounce / complaint: contact becomes "opted out" and the address goes on the suppression list. */
export function optOutContact(tenantId: string, contactId: string, reason: SuppressionReason, source: string, actor: Actor): Result<Contact> {
  const c = getRecord(tenantId, 'contact', contactId);
  if (!c) return fail('Contact not found.');
  const s = suppressEmail(tenantId, c.email, reason, source, actor);
  if (!s.ok) return s;
  return updateRecord(tenantId, 'contact', contactId, { consent: { status: 'WITHDRAWN', source: text(source) || 'Manual', at: manilaDate(), note: reason } }, actor);
}

/** Records new consent on a contact. Refused while the address is suppressed (lift the suppression first, with evidence). */
export function grantConsent(tenantId: string, contactId: string, source: string, at: string, actor: Actor): Result<Contact> {
  const c = getRecord(tenantId, 'contact', contactId);
  if (!c) return fail('Contact not found.');
  if (listSuppressions(tenantId).some((s) => !s.lifted && s.email === normEmail(c.email))) return fail('This address is on the do-not-email list. Lift it first, with the evidence of new consent.');
  return updateRecord(tenantId, 'contact', contactId, { consent: { status: 'GRANTED', source, at } }, actor);
}

// ───────────────────────────── bulk import, export, erase ─────────────────────────────

export function importContacts(tenantId: string, drafts: (ContactInput & { line?: number })[], actor: Actor): { created: number; failed: { line?: number; errors: string[] }[] } {
  const orgs = listRecords(tenantId, 'org');
  let created = 0;
  const failed: { line?: number; errors: string[] }[] = [];
  const optedOut: string[] = [];
  for (const { line, ...d } of drafts) {
    const org = d.orgName ? ensureOrg(tenantId, d.orgName, d.kind, actor, orgs, false) : null;
    const r = createRecord(tenantId, 'contact', { ...d, orgId: org?.id, orgName: org?.name }, actor, { audit: false, skipUnique: true });
    if (r.ok) { created++; if (d.consent.status === 'WITHDRAWN') optedOut.push(d.email); } else failed.push({ line, errors: r.errors });
  }
  for (const e of optedOut) suppressEmail(tenantId, e, 'UNSUBSCRIBED', 'CSV import', actor);
  crmAudit(tenantId, actor, 'IMPORT', 'import', 'contact import', `imported ${created} contacts from CSV${failed.length ? ` (${failed.length} failed)` : ''}`, { created, failed: failed.length });
  notify(tenantId);
  return { created, failed };
}

/** Everything held about one person, for a data-subject access request. */
export function exportContactData(tenantId: string, contactId: string, actor: Actor): Record<string, unknown> | null {
  const contact = getRecord(tenantId, 'contact', contactId);
  if (!contact) return null;
  crmAudit(tenantId, actor, 'EXPORT', contactId, `contact ${contactId.slice(0, 8)}`, `exported all data held about contact ${contactId.slice(0, 8)} (access request)`, { kind: 'contact' });
  return {
    exportedAt: manilaIso(),
    contact,
    activities: listRecords(tenantId, 'act').filter((a) => a.contactId === contactId),
    emailsLog: listRecords(tenantId, 'log').filter((l) => l.contactId === contactId),
    mailHeaders: listRecords(tenantId, 'mail').filter((m) => m.contactId === contactId),
    suppression: listSuppressions(tenantId).filter((s) => s.email === normEmail(contact.email)),
  };
}

/**
 * Right to erasure (RA 10173): deletes the contact, its activities and its email log. The suppression entry is KEPT:
 * forgetting an opt-out would mean mailing the person again. The audit trail records only that an erasure happened (no personal data).
 */
/** Lets the mail module delete message bodies and attachments (IndexedDB) of an erased contact. */
const eraseHooks: ((tenantId: string, mails: Mail[]) => void)[] = [];
export const onEraseContactMail = (fn: (tenantId: string, mails: Mail[]) => void): void => { eraseHooks.push(fn); };

export function eraseContact(tenantId: string, contactId: string, actor: Actor): Result<{ activities: number; emails: number }> {
  const c = getRecord(tenantId, 'contact', contactId);
  if (!c) return fail('Contact not found.');
  const acts = listRecords(tenantId, 'act').filter((a) => a.contactId === contactId);
  const logs = listRecords(tenantId, 'log').filter((l) => l.contactId === contactId);
  const mails = listRecords(tenantId, 'mail').filter((m) => m.contactId === contactId);
  try {
    for (const m of mails) localStorage.removeItem(crmKey(tenantId, 'mail', m.id));
    for (const a of acts) localStorage.removeItem(crmKey(tenantId, 'act', a.id));
    for (const l of logs) localStorage.removeItem(crmKey(tenantId, 'log', l.id));
    localStorage.removeItem(crmKey(tenantId, 'contact', contactId));
  } catch {
    return fail('Could not erase (browser storage is blocked).');
  }
  eraseHooks.forEach((h) => { try { h(tenantId, mails); } catch { /* storage cleanup is best effort */ } });
  // deals keep working but must not point at an erased person
  for (const d of listRecords(tenantId, 'deal')) {
    if (d.contactId === contactId) {
      const { contactId: _c, ...rest } = d;
      writeVerified(crmKey(tenantId, 'deal', d.id), { ...rest, updatedAt: manilaIso(), updatedBy: actor.name, revision: d.revision + 1 });
    }
  }
  crmAudit(tenantId, actor, 'DELETE', contactId, `contact ${contactId.slice(0, 8)}`, `ERASED contact ${contactId.slice(0, 8)} with ${acts.length} activities and ${logs.length} emails (data-subject request)`, { kind: 'contact', erased: true, activities: acts.length, emails: logs.length + mails.length });
  notify(tenantId);
  return { ok: true, value: { activities: acts.length, emails: logs.length + mails.length } };
}

// ───────────────────────────── settings ─────────────────────────────

export function getSettings(tenantId: string): CrmSettings {
  try {
    const raw = tenantId ? localStorage.getItem(settingsKey(tenantId)) : null;
    const s = raw ? JSON.parse(raw) : {};
    return { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(tenantId: string, s: CrmSettings, actor: Actor): Result<CrmSettings> {
  const errors: string[] = [];
  for (const [k, label] of [['senderEmail', 'Sender email'], ['replyTo', 'Reply-to email'], ['privacyContactEmail', 'Privacy contact email']] as const) {
    if (s[k].trim() && !isValidEmail(s[k].trim())) errors.push(`${label} is not valid.`);
  }
  if (errors.length) return { ok: false, errors };
  const err = writeVerified(settingsKey(tenantId), s);
  if (err) return fail(err);
  crmAudit(tenantId, actor, 'SETTINGS_CHANGE', 'settings', 'CRM settings', 'updated CRM sender / privacy settings', { serialMode: s.serialMode });
  notify(tenantId);
  return { ok: true, value: s };
}

// ───────────────────────────── send log ─────────────────────────────

export type LogDraft = DataOf<'log'>;

/** Many messages, one audit entry (the audit chain is rewritten on every entry). */
export function createLogsBatch(tenantId: string, drafts: LogDraft[], actor: Actor, label: string): { created: SendLog[]; errors: string[] } {
  const created: SendLog[] = [];
  const errors: string[] = [];
  for (const d of drafts) {
    const r = createRecord(tenantId, 'log', d, actor, { audit: false });
    if (r.ok) created.push(r.value); else errors.push(...r.errors);
  }
  crmAudit(tenantId, actor, 'CREATE', 'send-queue', 'email queue', `${label}: queued ${created.length} emails for manual sending`, { count: created.length, campaignId: drafts[0]?.campaignId });
  notify(tenantId);
  return { created, errors };
}

export function setLogStatus(tenantId: string, id: string, status: SendStatus, actor: Actor, extra: { channel?: SendLog['channel']; error?: string } = {}): Result<SendLog> {
  const patch: Partial<LogDraft> = { status, ...(extra.channel ? { channel: extra.channel } : {}) };
  if (status === 'SENT_MANUALLY') patch.sentAt = manilaIso();
  if (status !== 'FAILED') patch.error = undefined; // an old failure message never lingers on a re-queued or sent record
  if (status === 'FAILED') patch.error = extra.error?.trim() || 'Marked as failed';
  return updateRecord(tenantId, 'log', id, patch, actor);
}
