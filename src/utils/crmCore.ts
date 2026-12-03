/**
 * CRM pure logic (no storage, no React): types, Asia/Manila dates, merge fields, segment filtering,
 * consent / suppression rules, CSV import-export and pipeline totals.
 *
 * Money is integer centavos (ledgerMoney.ts). Nothing here touches localStorage, so it is fully unit-tested.
 */
import type { EmailBlock, EmailTheme } from './crmEmail';
import { formatPesos, parsePesos, ratioCents, sumCentavos, type Centavos } from './ledgerMoney';

// ───────────────────────────── time (Asia/Manila, UTC+8, no DST) ─────────────────────────────

const MANILA_MS = 8 * 3600 * 1000;
/** "2026-11-20T14:05:09+08:00" */
export const manilaIso = (d: Date = new Date()): string => `${new Date(d.getTime() + MANILA_MS).toISOString().slice(0, 19)}+08:00`;
/** "2026-11-20" in Manila. */
export const manilaDate = (d: Date = new Date()): string => manilaIso(d).slice(0, 10);

export const isValidDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-11-20" -> "20 Nov 2026" (anything after the date, e.g. a time, is ignored). Unparseable input is returned as is. */
export const formatDateLong = (s: string | undefined): string => {
  const day = (s || '').slice(0, 10);
  if (!isValidDate(day)) return s || '';
  const [y, m, d] = day.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
};

// ───────────────────────────── domain types ─────────────────────────────

export type PartyKind = 'PROCURING_ENTITY' | 'CLIENT' | 'SUPPLIER' | 'OTHER';
export const PARTY_KINDS: PartyKind[] = ['PROCURING_ENTITY', 'CLIENT', 'SUPPLIER', 'OTHER'];
export const PARTY_LABEL: Record<PartyKind, string> = {
  PROCURING_ENTITY: 'Procuring entity',
  CLIENT: 'Client',
  SUPPLIER: 'Supplier',
  OTHER: 'Other',
};

export type ConsentStatus = 'GRANTED' | 'NOT_GIVEN' | 'WITHDRAWN';
export const CONSENT_LABEL: Record<ConsentStatus, string> = {
  GRANTED: 'Consent given',
  NOT_GIVEN: 'No consent recorded',
  WITHDRAWN: 'Opted out',
};
export interface Consent {
  status: ConsentStatus;
  /** How it was obtained (signed form, email reply, event sign-up ...). Required when GRANTED. */
  source: string;
  /** YYYY-MM-DD it was obtained / withdrawn. Required when GRANTED. */
  at: string;
  note?: string;
}

export interface Addr { name: string; email: string }

export type MailState = 'RECEIVED' | 'SENT' | 'DRAFT' | 'NEEDS_APPROVAL' | 'FAILED';
export const MAIL_STATE_LABEL: Record<MailState, string> = { RECEIVED: 'Received', SENT: 'Sent', DRAFT: 'Draft', NEEDS_APPROVAL: 'Needs approval', FAILED: 'Failed to send' };
export interface MailAttachmentRef { name: string; type: string; size: number; /** IndexedDB key; empty when too large to keep. */ key: string; inline: boolean }
export interface MailAiInfo { drafted: boolean; model: string; provider: string; /** The human changed the AI text before sending. */ edited: boolean; injectionSuspected: boolean; at: string }
/** One email, in or out. The header lives in the record; the body (text and sanitised html) lives in IndexedDB under crm_mail_<tenant>_<id>. */
export interface MailData {
  direction: 'IN' | 'OUT';
  state: MailState;
  messageId: string;
  inReplyTo?: string;
  references: string[];
  threadId: string;
  from: Addr;
  to: Addr[];
  cc?: Addr[];
  subject: string;
  /** Manila ISO. */
  date: string;
  snippet: string;
  seen: boolean;
  contactId?: string;
  uid?: number;
  attachments: MailAttachmentRef[];
  ai?: MailAiInfo;
  /** An inbound message that looks like an unsubscribe request: only a suggestion to the user. */
  optOutSuggested?: boolean;
  error?: string;
  /** Meeting invite attached to this outgoing message. */
  meetingActivityId?: string;
  /** Designed template used for the HTML part. */
  designed?: { templateId: string; revision: number };
}
export type Mail = CrmBase & MailData;

export interface Archived { at: string; by: string; reason: string }
export interface HistoryItem { at: string; by: string; action: string; changes?: string[] }

export interface CrmBase {
  id: string;
  tenantId: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  revision: number;
  /** Voided, not deleted. Hidden by default, excluded from totals and sends. */
  archived?: Archived;
  history: HistoryItem[];
}

export type Lifecycle = 'LEAD' | 'CONTACTED' | 'REPLIED' | 'MEETING_SET' | 'QUOTED' | 'CUSTOMER' | 'LOST';
export const LIFECYCLES: Lifecycle[] = ['LEAD', 'CONTACTED', 'REPLIED', 'MEETING_SET', 'QUOTED', 'CUSTOMER', 'LOST'];
export const LIFECYCLE_LABEL: Record<Lifecycle, string> = {
  LEAD: 'Lead', CONTACTED: 'Contacted', REPLIED: 'Replied', MEETING_SET: 'Meeting set', QUOTED: 'Quoted', CUSTOMER: 'Customer', LOST: 'Lost',
};

export interface ContactData {
  /** Where this person is on the way from first contact to customer. Missing = Lead. */
  lifecycle?: Lifecycle;
  name: string;
  email: string;
  phone: string;
  position: string;
  orgId?: string;
  /** Snapshot of the organization name, so the contact stays readable if the organization is archived. */
  orgName?: string;
  kind: PartyKind;
  tags: string[];
  source: string;
  consent: Consent;
  notes?: string;
}
export type Contact = CrmBase & ContactData;

export interface OrgData {
  name: string;
  kind: PartyKind;
  address: string;
  website?: string;
  tags: string[];
  notes?: string;
}
export type Org = CrmBase & OrgData;

export type DealStage = 'LEAD' | 'QUALIFIED' | 'PROPOSAL' | 'NEGOTIATION' | 'WON' | 'LOST';
export const DEAL_STAGES: DealStage[] = ['LEAD', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST'];
export const STAGE_LABEL: Record<DealStage, string> = {
  LEAD: 'Lead', QUALIFIED: 'Qualified', PROPOSAL: 'Quotation / bid sent', NEGOTIATION: 'Negotiation', WON: 'Won', LOST: 'Lost',
};
/** Rough win probability per stage (percent), used only for the weighted pipeline figure. */
export const STAGE_PROBABILITY: Record<DealStage, number> = { LEAD: 10, QUALIFIED: 25, PROPOSAL: 50, NEGOTIATION: 75, WON: 100, LOST: 0 };

export interface DealData {
  title: string;
  stage: DealStage;
  /** Integer centavos. */
  valueCents: Centavos;
  /** YYYY-MM-DD, optional. */
  expectedClose?: string;
  orgId?: string;
  orgName?: string;
  contactId?: string;
  /** Read-only links to other modules. Titles are snapshots. */
  opportunityId?: string;
  opportunityTitle?: string;
  quotationScope?: string;
  quotationTitle?: string;
  lostReason?: string;
  notes?: string;
}
export type Deal = CrmBase & DealData;

export type ActivityKind = 'NOTE' | 'CALL' | 'MEETING' | 'TASK' | 'EMAIL';
export const ACTIVITY_KINDS: ActivityKind[] = ['NOTE', 'CALL', 'MEETING', 'TASK', 'EMAIL'];
export const ACTIVITY_LABEL: Record<ActivityKind, string> = { NOTE: 'Note', CALL: 'Call log', MEETING: 'Meeting log', TASK: 'Task', EMAIL: 'Email log' };
export interface MeetingData {
  /** ISO with +08:00 (Asia/Manila). */
  start: string;
  end: string;
  link?: string;
  attendeeEmail: string;
  uid: string;
  status: 'SCHEDULED' | 'DONE' | 'NO_SHOW' | 'CANCELLED';
  mailId?: string;
}

export interface ActivityData {
  meeting?: MeetingData;
  kind: ActivityKind;
  subject: string;
  body?: string;
  contactId?: string;
  dealId?: string;
  /** YYYY-MM-DD, tasks only. */
  dueDate?: string;
  done?: boolean;
  doneAt?: string;
}
export type Activity = CrmBase & ActivityData;

export interface TemplateData {
  name: string;
  subject: string;
  /** Plain text. For a designed template it is generated from the blocks (merge fields unresolved) so plain-text code paths keep working. */
  body: string;
  /** Inbox preview text (designed templates). */
  preheader?: string;
  /** Present = designed HTML email built from blocks; absent = classic plain-text template. */
  blocks?: EmailBlock[];
  theme?: EmailTheme;
}
export type Template = CrmBase & TemplateData;

export interface SegmentFilter {
  kinds: PartyKind[];
  /** Contact must have ALL of these tags. */
  tagsAll: string[];
  /** Contact must have AT LEAST ONE of these tags (ignored when empty). */
  tagsAny: string[];
  consent: ConsentStatus[];
  orgIds: string[];
  text: string;
}
export const EMPTY_FILTER: SegmentFilter = { kinds: [], tagsAll: [], tagsAny: [], consent: [], orgIds: [], text: '' };
export interface SegmentData { name: string; filter: SegmentFilter }
export type Segment = CrmBase & SegmentData;

export type SerialMode = 'OFF' | 'PREFIX' | 'SUFFIX';
export interface CampaignData {
  name: string;
  templateId: string;
  segmentId: string;
  /** Optional project (opportunity) that {{project.*}} fields come from. */
  projectId?: string;
  status: 'DRAFT' | 'PREPARED';
  preparedAt?: string;
}
export type Campaign = CrmBase & CampaignData;

export type SendStatus = 'DRAFT' | 'QUEUED' | 'SENT_MANUALLY' | 'FAILED';
export const SEND_STATUS_LABEL: Record<SendStatus, string> = { DRAFT: 'Draft', QUEUED: 'Queued', SENT_MANUALLY: 'Sent manually', FAILED: 'Failed' };
export type SendChannel = 'NONE' | 'MAILTO' | 'CLIPBOARD' | 'EML' | 'PROVIDER';
export type SendPurpose = 'MARKETING' | 'DIRECT';
export interface SendLogData {
  campaignId?: string;
  contactId: string;
  toEmail: string;
  subject: string;
  body: string;
  purpose: SendPurpose;
  status: SendStatus;
  channel: SendChannel;
  serial?: string;
  error?: string;
  /** Manila ISO time the user confirmed it was sent. */
  sentAt?: string;
  /** Set when the email was built from a designed template: the HTML is rendered again from these at hand-off time. */
  design?: { templateId: string; revision: number; dealId?: string; projectId?: string; quoteScope?: string };
}
export type SendLog = CrmBase & SendLogData;

export type SuppressionReason = 'UNSUBSCRIBED' | 'BOUNCED' | 'COMPLAINT' | 'MANUAL';
export interface Suppression {
  /** Lower-case email address; also the record key. */
  email: string;
  tenantId: string;
  reason: SuppressionReason;
  source: string;
  at: string;
  by: string;
  /** Opt-out is never deleted. Lifting it (with the re-consent evidence) only marks it. */
  lifted?: { at: string; by: string; note: string };
}

export interface CrmSettings {
  senderName: string;
  senderEmail: string;
  replyTo: string;
  /** Postal address printed in every marketing footer. */
  mailingAddress: string;
  privacyContactName: string;
  privacyContactEmail: string;
  serialMode: SerialMode;
}
export const DEFAULT_SETTINGS: CrmSettings = {
  senderName: '', senderEmail: '', replyTo: '', mailingAddress: '', privacyContactName: '', privacyContactEmail: '', serialMode: 'OFF',
};

// ───────────────────────────── small text helpers ─────────────────────────────

export const text = (s: unknown): string => (typeof s === 'string' ? s.trim() : '');
/** Header-safe single line (blocks CR/LF header injection in mailto and .eml). */
export const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim();
export const isValidEmail = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 254 && /^[^\s@,;<>"()[\]\\]+@[^\s@,;<>"()[\]\\]+\.[^\s@,;<>"()[\]\\]{2,}$/.test(s);
export const normEmail = (s: string): string => s.trim().toLowerCase();

/** "Gov, LGU ,gov" -> ["gov","lgu"]: lower-case, trimmed, unique, max 40 chars each. */
export function normalizeTags(input: string | string[] | undefined): string[] {
  const parts = Array.isArray(input) ? input : (input || '').split(/[,;]/);
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().toLowerCase().slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Pesos as a JS number (POW / quotation totals are stored that way) -> centavos, or null if not an exact peso amount. */
export function pesosNumberToCentavos(n: unknown): Centavos | null {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? parsePesos(Math.round(n * 100) / 100) : null;
}

// ───────────────────────────── merge fields ─────────────────────────────

export const MERGE_FIELDS: { key: string; label: string }[] = [
  { key: 'contact.name', label: 'Contact full name' },
  { key: 'contact.firstName', label: 'Contact first name' },
  { key: 'contact.email', label: 'Contact email' },
  { key: 'contact.position', label: 'Contact position' },
  { key: 'org.name', label: 'Organization name' },
  { key: 'org.address', label: 'Organization address' },
  { key: 'project.title', label: 'Project title' },
  { key: 'project.refNo', label: 'Project reference no.' },
  { key: 'project.abc', label: 'Project ABC' },
  { key: 'project.deadline', label: 'Submission deadline' },
  { key: 'quotation.refNo', label: 'Quotation reference no.' },
  { key: 'quotation.title', label: 'Quotation title' },
  { key: 'quotation.total', label: 'Quotation total' },
  { key: 'deal.title', label: 'Deal title' },
  { key: 'deal.value', label: 'Deal value' },
  { key: 'deal.expectedClose', label: 'Deal expected close date' },
  { key: 'company.name', label: 'Your company name' },
  { key: 'company.address', label: 'Your company address' },
  { key: 'sender.name', label: 'Sender name' },
  { key: 'sender.email', label: 'Sender email' },
  { key: 'today', label: "Today's date" },
];
const KNOWN = new Set(MERGE_FIELDS.map((f) => f.key));
const FIELD_RE = /\{\{\s*([A-Za-z][\w.]*)\s*(?:\|([^{}]*))?\}\}/g;

export interface RenderResult {
  text: string;
  /** Known fields that have no value (and no `|fallback`). The placeholder is left visible in the text. */
  missing: string[];
  /** Fields that are not in the list (typo). Left visible. */
  unknown: string[];
}

/**
 * Replaces {{field}} and {{field|fallback}} in one pass (a value containing "{{" is never expanded again).
 * A missing value is NOT replaced with an empty string: the placeholder stays so a broken email is never sent by accident.
 */
export function renderTemplate(src: string, values: Record<string, string | undefined>): RenderResult {
  const missing: string[] = [];
  const unknown: string[] = [];
  const out = src.replace(FIELD_RE, (whole, key: string, fallback?: string) => {
    if (!KNOWN.has(key)) {
      if (!unknown.includes(key)) unknown.push(key);
      return whole;
    }
    const v = values[key];
    if (v !== undefined && v.trim() !== '') return v;
    if (fallback !== undefined && fallback.trim() !== '') return fallback.trim();
    if (!missing.includes(key)) missing.push(key);
    return whole;
  });
  return { text: out, missing, unknown };
}

export interface MergeInput {
  contact?: { name: string; email: string; position?: string };
  org?: { name: string; address?: string };
  deal?: { title: string; valueCents: Centavos; expectedClose?: string };
  project?: { title: string; refNo: string; abc: string; dateTimeSubmitted: string };
  quotation?: { refNo: string; title: string; totalCents: Centavos };
  company: { name: string; address?: string };
  sender: { name: string; email?: string };
  now?: Date;
}

/** Builds the {{field}} -> value map. Only fields that have a real value are present. */
export function buildMergeValues(i: MergeInput): Record<string, string> {
  const v: Record<string, string> = {};
  const put = (k: string, val: string | undefined) => { if (val && val.trim()) v[k] = val.trim(); };
  put('contact.name', i.contact?.name);
  put('contact.firstName', i.contact?.name.trim().split(/\s+/)[0]);
  put('contact.email', i.contact?.email);
  put('contact.position', i.contact?.position);
  put('org.name', i.org?.name);
  put('org.address', i.org?.address);
  put('project.title', i.project?.title);
  put('project.refNo', i.project?.refNo);
  put('project.abc', i.project?.abc);
  put('project.deadline', i.project ? formatDateLong(i.project.dateTimeSubmitted) : undefined);
  put('quotation.refNo', i.quotation?.refNo);
  put('quotation.title', i.quotation?.title);
  if (i.quotation && i.quotation.totalCents > 0) put('quotation.total', formatPesos(i.quotation.totalCents));
  put('deal.title', i.deal?.title);
  if (i.deal && i.deal.valueCents > 0) put('deal.value', formatPesos(i.deal.valueCents));
  put('deal.expectedClose', i.deal?.expectedClose ? formatDateLong(i.deal.expectedClose) : undefined);
  put('company.name', i.company.name);
  put('company.address', i.company.address);
  put('sender.name', i.sender.name);
  put('sender.email', i.sender.email);
  put('today', formatDateLong(manilaDate(i.now)));
  return v;
}

// ───────────────────────────── subject serial (optional, off by default) ─────────────────────────────

/** No I, O, 0, 1, L: nothing a person could misread when quoting the code in a reply. */
export const SERIAL_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const SERIAL_RE = /\b([A-Z2-9]{4}-[A-Z2-9]{4})\b/;

/** Unbiased random index in [0, n) from the CSPRNG (rejection sampling). */
function randomIndex(n: number): number {
  const limit = 256 - (256 % n);
  const buf = new Uint8Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}
export function makeSerial(pick: (n: number) => number = randomIndex): string {
  const group = () => Array.from({ length: 4 }, () => SERIAL_ALPHABET[pick(SERIAL_ALPHABET.length)]).join('');
  return `${group()}-${group()}`;
}
export function applySerial(subject: string, serial: string, mode: SerialMode): string {
  if (mode === 'PREFIX') return `[${serial}] ${subject}`;
  if (mode === 'SUFFIX') return `${subject} [${serial}]`;
  return subject;
}

// ───────────────────────────── consent, suppression, segments ─────────────────────────────

/** Lower-case emails that currently may not receive marketing (lifted suppressions are not included). */
export const activeSuppressions = (list: Suppression[]): Set<string> =>
  new Set(list.filter((s) => !s.lifted).map((s) => normEmail(s.email)));

export interface Eligibility { ok: boolean; reason?: string; warning?: string }

/**
 * MARKETING (campaign / promotional): needs a valid email, not archived, not suppressed and recorded consent.
 * DIRECT (a one-to-one business message such as sending a quotation): needs a valid email and not archived; an
 * opt-out or missing consent only produces a warning, because the message must then be non-promotional.
 */
export function checkEligibility(c: Pick<Contact, 'email' | 'archived' | 'consent'>, suppressed: Set<string>, purpose: SendPurpose): Eligibility {
  if (c.archived) return { ok: false, reason: 'Contact is archived' };
  if (!isValidEmail(c.email)) return { ok: false, reason: 'No valid email address' };
  const isSuppressed = suppressed.has(normEmail(c.email));
  const optedOut = isSuppressed || c.consent.status === 'WITHDRAWN';
  if (purpose === 'MARKETING') {
    if (optedOut) return { ok: false, reason: 'Opted out / on suppression list' };
    if (c.consent.status !== 'GRANTED') return { ok: false, reason: 'No consent recorded' };
    return { ok: true };
  }
  if (optedOut) return { ok: true, warning: 'This contact opted out of marketing. Send only a non-promotional, one-to-one message.' };
  if (c.consent.status !== 'GRANTED') return { ok: true, warning: 'No marketing consent recorded: keep this a one-to-one business message, not a promotion.' };
  return { ok: true };
}

export function matchesSegment(c: Contact, f: SegmentFilter): boolean {
  if (c.archived) return false;
  if (f.kinds.length && !f.kinds.includes(c.kind)) return false;
  if (f.consent.length && !f.consent.includes(c.consent.status)) return false;
  if (f.orgIds.length && !(c.orgId && f.orgIds.includes(c.orgId))) return false;
  if (f.tagsAll.length && !f.tagsAll.every((t) => c.tags.includes(t))) return false;
  if (f.tagsAny.length && !f.tagsAny.some((t) => c.tags.includes(t))) return false;
  const q = f.text.trim().toLowerCase();
  if (q) {
    const hay = [c.name, c.email, c.orgName, c.position, c.phone, ...c.tags].join(' ').toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}
export const filterContacts = (contacts: Contact[], f: SegmentFilter): Contact[] => contacts.filter((c) => matchesSegment(c, f));

export interface RecipientPlan {
  eligible: Contact[];
  excluded: { contact: Contact; reason: string }[];
}
/** Splits a segment into who may be mailed and who is left out (with the reason), de-duplicating by email. */
export function planRecipients(contacts: Contact[], f: SegmentFilter, suppressed: Set<string>, purpose: SendPurpose): RecipientPlan {
  const eligible: Contact[] = [];
  const excluded: RecipientPlan['excluded'] = [];
  const seen = new Set<string>();
  for (const c of filterContacts(contacts, f)) {
    const e = checkEligibility(c, suppressed, purpose);
    const key = normEmail(c.email);
    if (!e.ok) excluded.push({ contact: c, reason: e.reason || 'Not eligible' });
    else if (seen.has(key)) excluded.push({ contact: c, reason: 'Duplicate email in this segment' });
    else { seen.add(key); eligible.push(c); }
  }
  return { eligible, excluded };
}

/** Footer added to every outgoing message. Marketing mail always carries opt-out and privacy lines. */
export function complianceFooter(s: CrmSettings, companyName: string, purpose: SendPurpose): string {
  const who = companyName || s.senderName || 'the sender';
  const lines: string[] = ['', '--', who];
  if (s.mailingAddress.trim()) lines.push(oneLine(s.mailingAddress));
  if (purpose === 'MARKETING') {
    const optOut = s.replyTo.trim() || s.senderEmail.trim();
    lines.push(
      `You are receiving this email because you agreed to hear from ${who}. To stop receiving these emails, reply "UNSUBSCRIBE"${optOut ? ` or write to ${optOut}` : ''}; we remove you from our mailing list immediately.`,
    );
    const dpo = s.privacyContactEmail.trim();
    lines.push(`Your personal data is handled under the Data Privacy Act of 2012 (RA 10173). To access, correct or delete it${dpo ? `, write to ${s.privacyContactName.trim() ? `${s.privacyContactName.trim()} at ` : ''}${dpo}` : ', reply to this email'}.`);
  }
  return lines.join('\n');
}

// ───────────────────────────── CSV ─────────────────────────────

/** RFC 4180 parser: quoted fields, "" escapes, commas and line breaks inside quotes, CRLF/LF, UTF-8 BOM. Blank lines are dropped. */
export function parseCsv(input: string): string[][] {
  const s = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  let i = 0;
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };
  while (i < s.length) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"' && field === '') { inQ = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { endRow(); i++; continue; }
    field += ch; i++;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

/** A spreadsheet would run a cell that starts with = + - @ as a formula. Phone numbers like +63917... are left alone. */
const guardCell = (v: string): string => (/^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s().-]+$/.test(v) ? `'${v}` : v);

export function toCsv(rows: (string | number | undefined)[][]): string {
  const cell = (v: string | number | undefined) => {
    const s = guardCell(v === undefined ? '' : String(v));
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

export const CONTACT_CSV_HEADERS = ['name', 'email', 'phone', 'position', 'organization', 'type', 'tags', 'consent_status', 'consent_source', 'consent_date', 'notes'];

export function contactsToCsv(contacts: Contact[]): string {
  return toCsv([
    CONTACT_CSV_HEADERS,
    ...contacts.map((c) => [
      c.name, c.email, c.phone, c.position, c.orgName, c.kind, c.tags.join(';'),
      c.consent.status, c.consent.source, c.consent.at, c.notes,
    ]),
  ]);
}

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', fullname: 'name', contact: 'name', contactname: 'name',
  email: 'email', emailaddress: 'email', mail: 'email',
  phone: 'phone', mobile: 'phone', contactno: 'phone', contactnumber: 'phone', phonenumber: 'phone', tel: 'phone',
  position: 'position', title: 'position', designation: 'position', jobtitle: 'position',
  organization: 'organization', organisation: 'organization', company: 'organization', org: 'organization', agency: 'organization', procuringentity: 'organization',
  type: 'type', kind: 'type', category: 'type',
  tags: 'tags', tag: 'tags', labels: 'tags',
  consentstatus: 'consent_status', consent: 'consent_status', marketingconsent: 'consent_status',
  consentsource: 'consent_source', consentdate: 'consent_date', notes: 'notes', note: 'notes', remarks: 'notes',
};
const canonHeader = (h: string) => HEADER_ALIASES[h.toLowerCase().replace(/[^a-z]/g, '')];

const partyFromText = (t: string): PartyKind => {
  const s = t.toLowerCase();
  if (/procur|agency|lgu|government|gov|bac|municipal|city|province|dpwh|barangay/.test(s)) return 'PROCURING_ENTITY';
  if (/client|customer/.test(s)) return 'CLIENT';
  if (/suppl|vendor/.test(s)) return 'SUPPLIER';
  return 'OTHER';
};

export interface ContactDraft extends ContactData { line: number }
export interface ImportPlan {
  drafts: ContactDraft[];
  skipped: { line: number; reason: string; email?: string }[];
  warnings: string[];
}

/**
 * Turns CSV text into contact drafts. Rules that protect people:
 *  - consent is NOT_GIVEN unless the file states consent AND a source AND a valid date (otherwise downgraded, with a warning);
 *  - an email on the suppression list or marked opted-out is imported as WITHDRAWN, never as consenting;
 *  - rows without a valid email, and duplicates (in the file or already stored), are skipped and reported.
 */
export function planContactImport(csv: string, existingEmails: Set<string>, suppressed: Set<string>): ImportPlan {
  const rows = parseCsv(csv);
  const plan: ImportPlan = { drafts: [], skipped: [], warnings: [] };
  if (rows.length === 0) { plan.warnings.push('The file is empty.'); return plan; }
  const cols = rows[0].map(canonHeader);
  if (!cols.includes('email')) { plan.warnings.push('No "email" column found in the first row.'); return plan; }
  if (!cols.includes('name')) plan.warnings.push('No "name" column found: the name will be taken from the email address.');
  const seen = new Set<string>();
  rows.slice(1).forEach((r, idx) => {
    const line = idx + 2;
    const get = (k: string) => {
      const c = cols.indexOf(k);
      const v = c >= 0 ? (r[c] ?? '').trim() : '';
      return v.startsWith("'") && /^'[=+\-@]/.test(v) ? v.slice(1) : v;
    };
    const email = normEmail(get('email'));
    if (!isValidEmail(email)) { plan.skipped.push({ line, reason: 'Missing or invalid email', email: get('email') }); return; }
    if (existingEmails.has(email) || seen.has(email)) { plan.skipped.push({ line, reason: 'Duplicate email', email }); return; }
    seen.add(email);
    const rawConsent = get('consent_status').toLowerCase();
    const src = get('consent_source');
    const at = get('consent_date');
    let consent: Consent = { status: 'NOT_GIVEN', source: '', at: '' };
    if (suppressed.has(email) || /withdr|unsub|opt[- ]?out|revok/.test(rawConsent)) {
      consent = { status: 'WITHDRAWN', source: src || 'Imported', at: isValidDate(at) ? at : '' };
    } else if (/^(granted|yes|y|true|1|opt[- ]?in|consent(ed)?)$/.test(rawConsent)) {
      if (src && isValidDate(at)) consent = { status: 'GRANTED', source: src, at };
      else plan.warnings.push(`Line ${line}: consent needs both a source and a valid date (YYYY-MM-DD). Imported as "no consent recorded".`);
    }
    const typeText = get('type');
    plan.drafts.push({
      line,
      name: get('name') || email.split('@')[0],
      email,
      phone: get('phone'),
      position: get('position'),
      orgName: get('organization') || undefined,
      kind: typeText ? partyFromText(typeText) : partyFromText(get('organization')),
      tags: normalizeTags(get('tags')),
      source: 'CSV import',
      consent,
      notes: get('notes') || undefined,
    });
  });
  return plan;
}

// ───────────────────────────── pipeline ─────────────────────────────

export interface PipelineTotals {
  byStage: Record<DealStage, { count: number; cents: Centavos }>;
  openCount: number;
  openCents: Centavos;
  /** Open deals × stage probability, each rounded half-up once. */
  weightedCents: Centavos;
  wonCents: Centavos;
  lostCents: Centavos;
}

export function pipelineTotals(deals: Pick<Deal, 'stage' | 'valueCents' | 'archived'>[]): PipelineTotals {
  const live = deals.filter((d) => !d.archived);
  const byStage = {} as PipelineTotals['byStage'];
  for (const s of DEAL_STAGES) {
    const inStage = live.filter((d) => d.stage === s);
    byStage[s] = { count: inStage.length, cents: sumCentavos(inStage.map((d) => d.valueCents)) ?? 0 };
  }
  const open = live.filter((d) => d.stage !== 'WON' && d.stage !== 'LOST');
  return {
    byStage,
    openCount: open.length,
    openCents: sumCentavos(open.map((d) => d.valueCents)) ?? 0,
    weightedCents: sumCentavos(open.map((d) => ratioCents(d.valueCents, STAGE_PROBABILITY[d.stage], 100) ?? 0)) ?? 0,
    wonCents: byStage.WON.cents,
    lostCents: byStage.LOST.cents,
  };
}

export const isOverdue = (a: Pick<Activity, 'kind' | 'done' | 'dueDate' | 'archived'>, today: string): boolean =>
  a.kind === 'TASK' && !a.done && !a.archived && !!a.dueDate && a.dueDate < today;

// ───────────────────────────── composing a final message ─────────────────────────────

/** True when text still contains an unresolved {{field}} (the message must not be sent like that). */
export const hasPlaceholders = (s: string): boolean => /\{\{[^{}]*\}\}/.test(s);

/**
 * Template + values -> the exact message that is queued: merged subject (with serial when enabled) and merged body
 * followed by the compliance footer. `missing` / `unknown` list fields that could not be resolved.
 */
export function composeMessage(
  tpl: { subject: string; body: string },
  values: Record<string, string | undefined>,
  purpose: SendPurpose,
  settings: CrmSettings,
  companyName: string,
  serial?: string,
): { subject: string; body: string; missing: string[]; unknown: string[] } {
  const s = renderTemplate(tpl.subject, values);
  const b = renderTemplate(tpl.body, values);
  return {
    subject: serial ? applySerial(oneLine(s.text), serial, settings.serialMode) : oneLine(s.text),
    body: `${b.text.trimEnd()}\n${complianceFooter(settings, companyName, purpose)}`,
    missing: [...new Set([...s.missing, ...b.missing])],
    unknown: [...new Set([...s.unknown, ...b.unknown])],
  };
}
