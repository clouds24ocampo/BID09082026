/**
 * Immutable, tamper-evident system audit trail.
 *
 * - Append-only: there is no edit or delete API for audit records.
 * - Hash-chained per company: every record carries the SHA-256 of its own content plus the previous
 *   record's hash, so any later edit breaks the chain and verifyAuditIntegrity() reports where.
 * - Calendar days are Asia/Manila days (the company works in Philippine time, whatever the browser's zone is).
 *   The end of a day is a VIEW boundary only: nothing is ever deleted or archived.
 * - Never stores passwords, hashes, tokens or binary payloads: sanitizeAuditDetails() strips them.
 */

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'VOID'
  | 'RESTORE'
  | 'TRANSFER'
  | 'BUDGET_CHANGE'
  | 'CATEGORY_ADD'
  | 'CATEGORY_UPDATE'
  | 'CATEGORY_DELETE'
  | 'DOCUMENT_ATTACH'
  | 'DOCUMENT_REMOVE'
  | 'DOCUMENT_CREATE'
  | 'DOCUMENT_UPLOAD'
  | 'DOCUMENT_DOWNLOAD'
  | 'DOCUMENT_DELETE'
  | 'POW_CREATE'
  | 'POW_UPDATE'
  | 'POW_DELETE'
  | 'POW_IMPORT'
  | 'INVOICE_CREATE'
  | 'INVOICE_UPDATE'
  | 'DELIVERY_RECEIPT_CREATE'
  | 'DISCOUNT_APPLIED'
  | 'SESSION_START'
  | 'SESSION_LOGIN'
  | 'SESSION_END'
  | 'SESSION_INVALIDATED'
  | 'TRANSACTION_VIEW'
  | 'PAGE_VIEW'
  | 'PROJECT_CREATE'
  | 'PROJECT_UPDATE'
  | 'APPROVAL_SUBMIT'
  | 'APPROVAL_APPROVE'
  | 'LOGIN'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'PASSWORD_CHANGE'
  | 'PASSWORD_RESET'
  | 'USER_CREATE'
  | 'USER_UPDATE'
  | 'USER_DELETE'
  | 'PERMISSION_CHANGE'
  | 'SETTINGS_CHANGE'
  | 'DOWNLOAD'
  | 'EXPORT'
  | 'PRINT'
  | 'PREVIEW'
  | 'MERGE'
  | 'UPLOAD'
  | 'IMPORT'
  | 'APPROVE'
  | 'REJECT'
  | 'TRIP_DISPATCH'
  | 'TRIP_ARRIVE'
  | 'INCIDENT_RECORD';

export type AuditEntityType =
  | 'CHEQUE'
  | 'EXPENSE'
  | 'BALANCE'
  | 'TRANSFER'
  | 'BUDGET'
  | 'CATEGORY'
  | 'RECEIPT'
  | 'INVENTORY'
  | 'WAREHOUSE'
  | 'DOCUMENT'
  | 'FILE'
  | 'POW'
  | 'QUOTATION'
  | 'INVOICE'
  | 'DELIVERY_RECEIPT'
  | 'TRANSPORT_VEHICLE'
  | 'TRANSPORT_TRIP'
  | 'TRANSPORT_FUEL'
  | 'TRANSPORT_MAINTENANCE'
  | 'TRANSPORT_INCIDENT'
  | 'PROJECT'
  | 'OPPORTUNITY'
  | 'BID_PACKAGE'
  | 'PAYMENT_DOCUMENT'
  | 'REPORT'
  | 'SESSION'
  | 'AUTH'
  | 'USER'
  | 'SETTINGS'
  | 'CRM'
  | 'SYSTEM'
  | 'APPROVAL';

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CREATE: 'Created', UPDATE: 'Updated', DELETE: 'Deleted', VOID: 'Voided', RESTORE: 'Restored',
  TRANSFER: 'Fund transfer', BUDGET_CHANGE: 'Budget changed',
  CATEGORY_ADD: 'Category added', CATEGORY_UPDATE: 'Category updated', CATEGORY_DELETE: 'Category deleted',
  DOCUMENT_ATTACH: 'Document attached', DOCUMENT_REMOVE: 'Document removed', DOCUMENT_CREATE: 'Document generated',
  DOCUMENT_UPLOAD: 'File uploaded', DOCUMENT_DOWNLOAD: 'Document downloaded', DOCUMENT_DELETE: 'Document deleted',
  POW_CREATE: 'POW created', POW_UPDATE: 'POW updated', POW_DELETE: 'POW deleted', POW_IMPORT: 'POW imported',
  INVOICE_CREATE: 'Invoice created', INVOICE_UPDATE: 'Invoice updated',
  DELIVERY_RECEIPT_CREATE: 'Delivery receipt created', DISCOUNT_APPLIED: 'Discount applied',
  SESSION_START: 'Session started', SESSION_LOGIN: 'Session login', SESSION_END: 'Session ended',
  SESSION_INVALIDATED: 'Session invalidated', TRANSACTION_VIEW: 'Transaction viewed', PAGE_VIEW: 'Page viewed',
  PROJECT_CREATE: 'Project created', PROJECT_UPDATE: 'Project updated',
  APPROVAL_SUBMIT: 'Submitted for approval', APPROVAL_APPROVE: 'Approved',
  LOGIN: 'Login', LOGIN_FAILED: 'Failed login', LOGOUT: 'Logout',
  PASSWORD_CHANGE: 'Password changed', PASSWORD_RESET: 'Password reset',
  USER_CREATE: 'User created', USER_UPDATE: 'User updated', USER_DELETE: 'User deleted',
  PERMISSION_CHANGE: 'Permissions changed', SETTINGS_CHANGE: 'Settings changed',
  DOWNLOAD: 'Downloaded', EXPORT: 'Exported', PRINT: 'Printed', PREVIEW: 'Previewed', MERGE: 'Merged',
  UPLOAD: 'Uploaded', IMPORT: 'Imported', APPROVE: 'Approved', REJECT: 'Rejected',
  TRIP_DISPATCH: 'Trip dispatched', TRIP_ARRIVE: 'Trip completed', INCIDENT_RECORD: 'Incident / accident recorded',
};

export const AUDIT_ENTITY_LABELS: Record<AuditEntityType, string> = {
  CHEQUE: 'Cheques & income', EXPENSE: 'Expenses', BALANCE: 'Bank balances', TRANSFER: 'Fund transfers',
  BUDGET: 'Project budgets', CATEGORY: 'Expense categories', RECEIPT: 'Receipts',
  INVENTORY: 'Inventory items', WAREHOUSE: 'Warehouses', DOCUMENT: 'Vault documents', FILE: 'Files',
  POW: 'Program of Works', QUOTATION: 'Quotations', INVOICE: 'Invoices', DELIVERY_RECEIPT: 'Delivery receipts',
  PROJECT: 'Projects', OPPORTUNITY: 'Opportunities', BID_PACKAGE: 'Bid packages',
  PAYMENT_DOCUMENT: 'Payment documents', REPORT: 'Reports', SESSION: 'Sessions', AUTH: 'Sign-in',
  USER: 'Users & permissions', SETTINGS: 'Settings', CRM: 'CRM', SYSTEM: 'System', APPROVAL: 'Approvals',
  TRANSPORT_VEHICLE: 'Fleet vehicle', TRANSPORT_TRIP: 'Travel movement', TRANSPORT_FUEL: 'Gasoline & fuel',
  TRANSPORT_MAINTENANCE: 'Vehicle repair / PMS', TRANSPORT_INCIDENT: 'Accident / incident',
};

export interface AuditActor {
  id?: string;
  name: string;
  role?: string;
  email?: string;
}

export interface AuditLogEntry {
  id: string;
  sequence: number;
  timestamp: string; // ISO 8601 (UTC)
  date: string;      // YYYY-MM-DD in Asia/Manila (records written by older builds carry the UTC date; filters use timestamp)
  time: string;      // HH:MM:SS in Asia/Manila
  tenantId: string;
  actor: AuditActor;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  entityName: string;
  summary: string;
  details?: Record<string, unknown>;
  previousHash: string;
  hash: string;
}

export interface AuditFilters {
  dateFrom?: string;
  dateTo?: string;
  action?: AuditAction | 'ALL';
  entityType?: AuditEntityType | 'ALL';
  actorName?: string;
  search?: string;
}

export interface AuditRecordParams {
  tenantId: string;
  actor: AuditActor;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  entityName: string;
  summary: string;
  details?: Record<string, unknown>;
  /** Record state before / after the change (shown side by side in the audit detail panel). */
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  timestamp?: string;
}

const STORAGE_PREFIX = 'bidocs:audit_trail:';
const GENESIS_HASH = '0'.repeat(64);

// ───────────────────────────── Philippine calendar day ─────────────────────────────

export const AUDIT_TIME_ZONE = 'Asia/Manila';
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: AUDIT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: AUDIT_TIME_ZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** YYYY-MM-DD of an instant on the Asia/Manila calendar. '' for an invalid input. */
export function manilaDate(when: Date | string | number = new Date()): string {
  const d = new Date(when);
  return Number.isNaN(d.getTime()) ? '' : dayFormat.format(d);
}

/** HH:MM:SS of an instant on the Asia/Manila clock. */
export function manilaTime(when: Date | string | number = new Date()): string {
  const d = new Date(when);
  return Number.isNaN(d.getTime()) ? '' : timeFormat.format(d);
}

export const getPhilippineToday = (now: Date = new Date()): string => manilaDate(now);

/** Milliseconds until the next Manila midnight. Manila is UTC+8 all year (no daylight saving). */
export function msUntilManilaMidnight(now: Date = new Date()): number {
  const DAY = 86_400_000;
  return DAY - ((now.getTime() + 8 * 3_600_000) % DAY);
}

// ───────────────────────────── hashing ─────────────────────────────

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous SHA-256 (hex). The audit chain is written from synchronous handlers, so Web Crypto's async digest cannot be used. */
export function sha256Hex(input: string): string {
  const msg = new TextEncoder().encode(input);
  const padded = new Uint8Array(((msg.length + 9 + 63) >> 6) << 6);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor((msg.length * 8) / 0x100000000));
  view.setUint32(padded.length - 4, (msg.length * 8) >>> 0);

  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (n) => n.toString(16).padStart(8, '0')).join('');
}

/**
 * Hash used by builds before SHA-256 was introduced. Kept ONLY so chains written by those builds still verify;
 * new records are never sealed with it.
 */
export function computeAuditHash(
  sequence: number,
  timestamp: string,
  tenantId: string,
  actorName: string,
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  detailsJson: string,
  previousHash: string,
): string {
  const payload = `${sequence}|${timestamp}|${tenantId}|${actorName}|${action}|${entityType}|${entityId}|${summary}|${detailsJson}|${previousHash}`;

  let h1 = 0xdeadbeef ^ payload.length;
  let h2 = 0x41c6ce57 ^ payload.length;
  let h3 = 0x811c9dc5 ^ payload.length;
  let h4 = 0x9e3779b9 ^ payload.length;

  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ (ch << 2), 1597334677);
    h3 = Math.imul(h3 ^ (ch << 4), 38475259);
    h4 = Math.imul(h4 ^ (ch << 7), 2166136261);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);

  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return `${hex(h1)}${hex(h2)}${hex(h3)}${hex(h4)}${hex(h2 ^ h3)}${hex(h1 ^ h4)}${hex(h3 ^ h1)}${hex(h2 ^ h4)}`;
}

type Sealable = Pick<AuditLogEntry, 'sequence' | 'timestamp' | 'tenantId' | 'actor' | 'action' | 'entityType' | 'entityId' | 'entityName' | 'summary' | 'previousHash'>;

/** SHA-256 over every field that identifies the event, so editing the actor, record name or details breaks the seal. */
export function sealAuditEntry(e: Sealable, detailsJson: string): string {
  return sha256Hex(JSON.stringify([
    e.sequence, e.timestamp, e.tenantId, e.actor.id ?? '', e.actor.name, e.action, e.entityType, e.entityId,
    e.entityName, e.summary, detailsJson, e.previousHash,
  ]));
}

// ───────────────────────────── details hygiene ─────────────────────────────

const SECRET_KEY = /pass(word)?|secret|token|salt|datauri|dataurl|filedata|base64|credential/i;
const MAX_STRING = 1000;
const MAX_ARRAY = 50;
const MAX_DETAILS_JSON = 20_000;

function clean(value: unknown, depth: number): unknown {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    if (/^data:[\w/+.-]+;base64,/i.test(value)) return '[binary omitted]';
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...[truncated]` : value;
  }
  if (depth >= 5) return '[nested omitted]';
  if (Array.isArray(value)) {
    const out = value.slice(0, MAX_ARRAY).map((v) => clean(v, depth + 1));
    if (value.length > MAX_ARRAY) out.push(`...+${value.length - MAX_ARRAY} more`);
    return out;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function') continue;
      out[k] = SECRET_KEY.test(k) ? '[redacted]' : clean(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

/** Strip secrets, binary payloads and oversized values before anything is hashed or stored. */
export function sanitizeAuditDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  const out = (clean(details ?? {}, 0) as Record<string, unknown>) || {};
  const json = JSON.stringify(out);
  return json.length > MAX_DETAILS_JSON ? { truncated: true, keys: Object.keys(out) } : out;
}

/** Shallow field-by-field change list between two snapshots: { field: { from, to } }. */
export function diffForAudit(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
  ignore: string[] = [],
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const a = before ?? {};
  const b = after ?? {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (ignore.includes(k)) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out[k] = { from: a[k] ?? null, to: b[k] ?? null };
  }
  return out;
}

// ───────────────────────────── storage ─────────────────────────────

/** Load raw audit logs from storage for a company. Malformed rows are skipped. */
export function getAuditLogs(tenantId: string): AuditLogEntry[] {
  if (!tenantId || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${tenantId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e === 'object' && e.actor && e.hash) : [];
  } catch {
    return [];
  }
}

const failedWrites: AuditRecordParams[] = [];

function emit(name: string, detail: unknown): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(name, { detail }));
}

function appendEntry(params: AuditRecordParams): AuditLogEntry | null {
  const { tenantId, actor, action, entityType, entityId, entityName, summary } = params;
  const when = params.timestamp ? new Date(params.timestamp) : new Date();
  const timestamp = (Number.isNaN(when.getTime()) ? new Date() : when).toISOString();

  const merged: Record<string, unknown> = { ...(params.details ?? {}) };
  if (params.before) merged.before = params.before;
  if (params.after) merged.after = params.after;
  if (params.before && params.after && !merged.changes) merged.changes = diffForAudit(params.before, params.after);
  const details = sanitizeAuditDetails(merged);

  const currentLogs = getAuditLogs(tenantId);
  const sequence = currentLogs.length + 1;
  const previousHash = currentLogs.length > 0 ? currentLogs[currentLogs.length - 1].hash : GENESIS_HASH;
  const base = { sequence, timestamp, tenantId, actor, action, entityType, entityId, entityName, summary, previousHash };

  const entry: AuditLogEntry = {
    id: `aud_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
    ...base,
    date: manilaDate(timestamp),
    time: manilaTime(timestamp),
    details,
    hash: sealAuditEntry(base, JSON.stringify(details)),
  };

  localStorage.setItem(`${STORAGE_PREFIX}${tenantId}`, JSON.stringify([...currentLogs, entry]));
  return entry;
}

/**
 * Append a new immutable record to the company's chain and tell every open view (this tab via event,
 * other tabs via the browser storage event). A write that fails (storage full/blocked) raises
 * `bidocs:audit_storage_error` and is retried before the next record.
 */
export function recordAuditLog(params: AuditRecordParams): AuditLogEntry | null {
  if (!params.tenantId || typeof localStorage === 'undefined') return null;
  try {
    for (let retry = failedWrites.shift(); retry; retry = failedWrites.shift()) {
      try {
        appendEntry(retry);
      } catch {
        failedWrites.unshift(retry);
        break;
      }
    }
    const entry = appendEntry(params);
    emit('bidocs:audit_updated', { tenantId: params.tenantId, entry });
    return entry;
  } catch (err) {
    failedWrites.push(params);
    emit('bidocs:audit_storage_error', { tenantId: params.tenantId, pending: failedWrites.length, error: String(err) });
    return null;
  }
}

/** Number of audit records that could not be written yet (storage full or blocked); retried on the next event. */
export const pendingAuditWrites = (): number => failedWrites.length;

// ───────────────────────────── ambient session helpers (one-line wiring for other modules) ─────────────────────────────

/** Company and signed-in user of this browser tab, read from the app's own session storage. */
export function getAuditContext(): { tenantId: string; actor: AuditActor } | null {
  try {
    const session = JSON.parse(sessionStorage.getItem('bidocs_session') || 'null');
    const users = JSON.parse(localStorage.getItem('bidocs_users') || '[]');
    const u = Array.isArray(users) ? users.find((x) => x?.id === session?.userId) : null;
    if (!u?.tenantId) return null;
    return { tenantId: u.tenantId, actor: { id: u.id, name: u.fullName || u.email, role: u.role, email: u.email } };
  } catch {
    return null;
  }
}

export type AuditEventInput = Omit<AuditRecordParams, 'tenantId' | 'actor'> & { tenantId?: string; actor?: AuditActor };

/**
 * Record an event as the signed-in user without threading tenant/actor through the caller:
 *   auditEvent({ action: 'DOWNLOAD', entityType: 'DOCUMENT', entityId: doc.id, entityName: doc.name, summary: `Downloaded ${doc.name}` });
 */
export function auditEvent(input: AuditEventInput): AuditLogEntry | null {
  const ctx = getAuditContext();
  const tenantId = input.tenantId ?? ctx?.tenantId;
  const actor = input.actor ?? ctx?.actor;
  if (!tenantId || !actor) return null;
  return recordAuditLog({ ...input, tenantId, actor });
}

/**
 * Wrap a state-changing handler so its success is audited (after the promise resolves for async handlers).
 *   const save = withAudit((doc) => ({ action: 'UPDATE', entityType: 'DOCUMENT', entityId: doc.id, entityName: doc.name, summary: 'Saved' }), saveDoc);
 */
export function withAudit<A extends unknown[], R>(describe: (...args: A) => AuditEventInput | null, fn: (...args: A) => R): (...args: A) => R {
  return (...args: A): R => {
    const result = fn(...args);
    const log = () => { const d = describe(...args); if (d) auditEvent(d); };
    if (result instanceof Promise) return result.then((v) => { log(); return v; }) as R;
    log();
    return result;
  };
}

// ───────────────────────────── sessions ─────────────────────────────

const sessionKey = (tenantId: string, userKey: string) => `bidocs:session_logged:${tenantId}:${userKey}:${manilaDate()}`;

/** Remember in this tab that today's session footprint exists, so a reload does not add a second one. */
export function markSessionAudited(tenantId: string, userKey: string): void {
  try { sessionStorage.setItem(sessionKey(tenantId, userKey), '1'); } catch { /* storage blocked */ }
}

/** Record that a signed-in user is active today. Verifies the audit chain to ensure a footprint exists for today. */
export function ensureSessionAuditLog(tenantId: string, user: { id?: string; name: string; role?: string; email?: string }): void {
  if (!tenantId || !user?.name) return;
  const today = getPhilippineToday();
  const currentLogs = getAuditLogs(tenantId);
  const alreadyInLogs = currentLogs.some(
    (l) => (l.action === 'LOGIN' || l.action === 'SESSION_START' || l.action === 'SESSION_LOGIN') &&
           (l.actor.id === user.id || l.actor.name === user.name) &&
           (manilaDate(l.timestamp) === today || l.date === today)
  );
  if (alreadyInLogs) {
    markSessionAudited(tenantId, user.id || user.name);
    return;
  }

  recordAuditLog({
    tenantId,
    actor: { id: user.id, name: user.name, role: user.role || 'User', email: user.email },
    action: 'LOGIN',
    entityType: 'SESSION',
    entityId: user.id || user.name,
    entityName: `User Session: ${user.name}`,
    summary: `Active login footprint: ${user.name} (${user.role || 'User'}) logged into system`,
    details: { role: user.role, email: user.email, sessionStart: new Date().toISOString() },
  });
  markSessionAudited(tenantId, user.id || user.name);
}

const debouncedAuditTimers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Debounced audit logger so rapid form editing (typing, auto-save in POW editors) lands as one chained record.
 * ponytail: pending timers live in memory, so an edit made in the last `waitMs` before the tab closes is not recorded.
 */
export function recordDebouncedAudit(debounceKey: string, params: AuditRecordParams, waitMs: number = 2000): void {
  const existing = debouncedAuditTimers.get(debounceKey);
  if (existing) clearTimeout(existing);
  debouncedAuditTimers.set(debounceKey, setTimeout(() => {
    debouncedAuditTimers.delete(debounceKey);
    recordAuditLog(params);
  }, waitMs));
}

// ───────────────────────────── verification ─────────────────────────────

export interface AuditIntegrity {
  valid: boolean;
  total: number;
  headHash?: string;
  tamperedSequence?: number;
  tamperedId?: string;
  reason?: string;
}

/** Walk the whole chain: sequence, previous-hash link and each record's own seal. Reports the first broken record. */
export function verifyAuditIntegrity(tenantId: string): AuditIntegrity {
  return verifyAuditChain(getAuditLogs(tenantId));
}

export function verifyAuditChain(logs: AuditLogEntry[]): AuditIntegrity {
  if (logs.length === 0) return { valid: true, total: 0 };
  let expectedPrevHash = GENESIS_HASH;
  const fail = (entry: AuditLogEntry, reason: string): AuditIntegrity => ({
    valid: false, total: logs.length, tamperedSequence: entry.sequence, tamperedId: entry.id, reason,
  });

  for (let i = 0; i < logs.length; i++) {
    const entry = logs[i];
    if (entry.sequence !== i + 1) {
      return fail(entry, `Broken sequence at record #${entry.sequence}: expected ${i + 1}`);
    }
    if (entry.previousHash !== expectedPrevHash) {
      return fail(entry, `Previous hash mismatch at record #${entry.sequence}. Chained record altered.`);
    }
    const detailsJson = JSON.stringify(entry.details || {});
    const sealed = sealAuditEntry(entry, detailsJson) === entry.hash;
    const legacy = !sealed && computeAuditHash(
      entry.sequence, entry.timestamp, entry.tenantId, entry.actor.name, entry.action, entry.entityType,
      entry.entityId, entry.summary, detailsJson, entry.previousHash,
    ) === entry.hash;
    if (!sealed && !legacy) {
      return fail(entry, `Cryptographic checksum verification failed at record #${entry.sequence}. Data modified.`);
    }
    expectedPrevHash = entry.hash;
  }
  return { valid: true, total: logs.length, headHash: expectedPrevHash };
}

// ───────────────────────────── queries ─────────────────────────────

/** Filter audit logs. Dates are Asia/Manila calendar days, derived from the record's timestamp. */
export function filterAuditLogs(logs: AuditLogEntry[], filters: AuditFilters): AuditLogEntry[] {
  const byDate = !!(filters.dateFrom || filters.dateTo);
  const q = filters.search?.toLowerCase();
  return logs.filter((log) => {
    if (byDate) {
      const day = manilaDate(log.timestamp) || log.date;
      if (filters.dateFrom && day < filters.dateFrom) return false;
      if (filters.dateTo && day > filters.dateTo) return false;
    }
    if (filters.action && filters.action !== 'ALL' && log.action !== filters.action) return false;
    if (filters.entityType && filters.entityType !== 'ALL' && log.entityType !== filters.entityType) return false;
    if (filters.actorName && !log.actor.name.toLowerCase().includes(filters.actorName.toLowerCase())) return false;
    if (q) {
      const match =
        log.entityId.toLowerCase().includes(q) ||
        log.entityName.toLowerCase().includes(q) ||
        log.summary.toLowerCase().includes(q) ||
        log.actor.name.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.entityType.toLowerCase().includes(q) ||
        JSON.stringify(log.details || {}).toLowerCase().includes(q);
      if (!match) return false;
    }
    return true;
  });
}

export interface TargetedAuditQueryResult {
  logs: AuditLogEntry[];
  totalMatches: number;
  totalInChain: number;
}

/** Fast lookup of total chained audit record count for a company. */
export function getAuditLogsCount(tenantId: string): number {
  return getAuditLogs(tenantId).length;
}

/** Newest-first page of matching records. Pass Infinity as the limit to get every match (exports). */
export function queryAuditTrailOnDemand(tenantId: string, filters: AuditFilters, limit: number = 50): TargetedAuditQueryResult {
  const all = getAuditLogs(tenantId);
  const filtered = filterAuditLogs(all, filters);
  return { logs: filtered.slice().reverse().slice(0, limit), totalMatches: filtered.length, totalInChain: all.length };
}

export type AuditPreset = 'TODAY' | 'YESTERDAY' | 'THIS_MONTH' | 'THIS_YEAR' | 'ALL';

/** Date range (Asia/Manila days) of a quick filter, relative to `today` (YYYY-MM-DD). ALL has no bounds. */
export function auditPresetRange(preset: AuditPreset, today: string): { dateFrom?: string; dateTo?: string } {
  const [y, m, d] = today.split('-').map(Number);
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
  switch (preset) {
    case 'TODAY': return { dateFrom: today, dateTo: today };
    case 'YESTERDAY': { const day = iso(Date.UTC(y, m - 1, d - 1)); return { dateFrom: day, dateTo: day }; }
    case 'THIS_MONTH': return { dateFrom: iso(Date.UTC(y, m - 1, 1)), dateTo: iso(Date.UTC(y, m, 0)) };
    case 'THIS_YEAR': return { dateFrom: `${y}-01-01`, dateTo: `${y}-12-31` };
    default: return {};
  }
}

export interface AuditDaySummary {
  day: string;
  total: number;
  users: number;
  byAction: Record<string, number>;
}

/** Counts for one Manila day (newest-first records are returned separately by queryAuditTrailOnDemand). */
export function summarizeAuditDay(logs: AuditLogEntry[], day: string): AuditDaySummary {
  const users = new Set<string>();
  const byAction: Record<string, number> = {};
  let total = 0;
  for (const l of logs) {
    if ((manilaDate(l.timestamp) || l.date) !== day) continue;
    total++;
    users.add(l.actor.id || l.actor.name);
    byAction[l.action] = (byAction[l.action] || 0) + 1;
  }
  return { day, total, users: users.size, byAction };
}

/**
 * Subscribe to "the audit chain changed": this tab (custom event), other tabs (storage event on the chain key),
 * window focus and tab visibility. Returns the unsubscribe function.
 */
export function subscribeAudit(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (e: StorageEvent) => {
    if (e.key == null || e.key.startsWith(STORAGE_PREFIX)) onChange(); // a synthetic Event('storage') has no key
  };
  const onVisible = () => { if (document.visibilityState === 'visible') onChange(); };
  window.addEventListener('bidocs:audit_updated', onChange);
  window.addEventListener('bidocs:audit_storage_error', onChange);
  window.addEventListener('storage', onStorage);
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('bidocs:audit_updated', onChange);
    window.removeEventListener('bidocs:audit_storage_error', onChange);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

// ───────────────────────────── click-through to the record ─────────────────────────────

/** Where each kind of record lives in the app (tab id = AppShell tab) and what to call it. */
export function auditEntityTab(entityType: AuditEntityType): { tab: string; label: string } | null {
  switch (entityType) {
    case 'CHEQUE': case 'EXPENSE': case 'BALANCE': case 'TRANSFER': case 'BUDGET': case 'CATEGORY': case 'RECEIPT':
      return { tab: 'ledger', label: 'Income & Expenses' };
    case 'INVENTORY': case 'WAREHOUSE':
      return { tab: 'inventory', label: 'Inventory' };
    case 'DOCUMENT': case 'FILE':
      return { tab: 'vault', label: 'Document Vault' };
    case 'POW': case 'QUOTATION': case 'INVOICE': case 'DELIVERY_RECEIPT': case 'APPROVAL':
      return { tab: 'pow', label: 'POW & Quotations' };
    case 'PROJECT':
      return { tab: 'project-profile', label: 'Project Profile' };
    case 'OPPORTUNITY':
      return { tab: 'opportunities', label: 'Opportunities' };
    case 'BID_PACKAGE':
      return { tab: 'bids', label: 'Bid Packages' };
    case 'PAYMENT_DOCUMENT':
      return { tab: 'payments', label: 'Payment Documents' };
    case 'TRANSPORT_VEHICLE': case 'TRANSPORT_TRIP': case 'TRANSPORT_FUEL': case 'TRANSPORT_MAINTENANCE': case 'TRANSPORT_INCIDENT':
      return { tab: 'transport', label: 'Transportation & Fleet' };
    case 'USER': case 'SETTINGS':
      return { tab: 'settings', label: 'Settings' };
    default:
      return null;
  }
}

export interface OpenRecordRequest {
  entityType?: AuditEntityType;
  entityId?: string;
  /** Audit record to open in the Audit Trail tab. */
  logId?: string;
}

const OPEN_RECORD_KEY = 'bidocs:open_record';

/** Ask the next screen to open a record. The target view calls takeOpenRecord() on mount and on `bidocs:open_record`. */
export function requestOpenRecord(req: OpenRecordRequest): void {
  try { sessionStorage.setItem(OPEN_RECORD_KEY, JSON.stringify(req)); } catch { /* storage blocked */ }
  emit('bidocs:open_record', req);
}

/** Read and clear a pending open-record request when `accept` says it is for this view. */
export function takeOpenRecord(accept: (req: OpenRecordRequest) => boolean): OpenRecordRequest | null {
  try {
    const raw = sessionStorage.getItem(OPEN_RECORD_KEY);
    const req = raw ? (JSON.parse(raw) as OpenRecordRequest) : null;
    if (!req || !accept(req)) return null;
    sessionStorage.removeItem(OPEN_RECORD_KEY);
    return req;
  } catch {
    return null;
  }
}

export type AuditTarget =
  | { kind: 'LEDGER'; entryId: string }
  | { kind: 'INVENTORY'; itemId: string }
  | { kind: 'ENTITY_LINK'; tab: string; label: string; entityType: AuditEntityType; entityId: string }
  | { kind: 'AUDIT_ONLY'; entityId: string };

const LEDGER_TYPES: AuditEntityType[] = ['CHEQUE', 'EXPENSE', 'BALANCE', 'TRANSFER', 'RECEIPT'];

/**
 * Decide what opening an audit row shows. Live ledger entries and inventory items open in place; other records
 * link to their module; a record that no longer exists stays visible as an audit-only snapshot.
 */
export function resolveAuditTarget(
  log: Pick<AuditLogEntry, 'entityType' | 'entityId'> & { details?: Record<string, unknown> },
  live: { ledgerEntryIds?: Iterable<string>; inventoryItemIds?: Iterable<string> } = {},
): AuditTarget {
  const ledgerId = (log.details?.entryId as string | undefined) || log.entityId;
  if (
    (LEDGER_TYPES.includes(log.entityType) || (log.details?.entryId as string | undefined)) &&
    new Set(live.ledgerEntryIds ?? []).has(ledgerId)
  ) {
    return { kind: 'LEDGER', entryId: ledgerId };
  }
  if (log.entityType === 'INVENTORY' && new Set(live.inventoryItemIds ?? []).has(log.entityId)) {
    return { kind: 'INVENTORY', itemId: log.entityId };
  }
  const nav = auditEntityTab(log.entityType);
  const inPlaceType = LEDGER_TYPES.includes(log.entityType) || log.entityType === 'INVENTORY';
  if (nav && !inPlaceType && log.entityId) {
    return { kind: 'ENTITY_LINK', tab: nav.tab, label: nav.label, entityType: log.entityType, entityId: log.entityId };
  }
  return { kind: 'AUDIT_ONLY', entityId: log.entityId };
}

// ───────────────────────────── backfill / export ─────────────────────────────

/**
 * One-time backfill for companies whose ledger entries pre-date the audit trail: records one marked
 * 'backfilled' entry per REAL existing ledger entry. Never fabricates events, and does nothing once a chain exists.
 */
export function backfillAuditLogsFromEntries(
  tenantId: string,
  entries: {
    id: string;
    kind: string;
    createdAt: string;
    createdBy?: string;
    amountCents: number;
    description: string;
    supplier?: string;
    payer?: string;
    chequeNo?: string;
    paymentMethod?: string;
    depositAccount?: string;
  }[],
): void {
  if (!tenantId || entries.length === 0) return;
  if (getAuditLogs(tenantId).length > 0) return;

  const sorted = [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const e of sorted) {
    const isIncome = e.kind === 'INCOME';
    const isCheque = isIncome && e.paymentMethod === 'CHEQUE';
    const entityType: AuditEntityType = isCheque ? 'CHEQUE' : isIncome ? 'BALANCE' : 'EXPENSE';
    const entityName = isCheque
      ? `Cheque #${e.chequeNo || e.id.slice(0, 8)}`
      : isIncome
        ? `Balance (${e.depositAccount || 'Funds'})`
        : `Expense: ${e.supplier || e.description || e.id.slice(0, 8)}`;

    recordAuditLog({
      tenantId,
      actor: { name: e.createdBy || 'Unknown (recorded before audit trail)' },
      action: 'CREATE',
      entityType,
      entityId: e.id,
      entityName,
      summary: `Backfilled from existing ledger entry: ${entityName} (PHP ${((e.amountCents ?? 0) / 100).toFixed(2)})`,
      details: {
        backfilled: true,
        originalRecordedAt: e.createdAt,
        amountCents: e.amountCents,
        description: e.description,
        supplier: e.supplier,
        payer: e.payer,
        chequeNo: e.chequeNo,
        paymentMethod: e.paymentMethod,
      },
    });
  }
}

/** CSV of the given (already filtered) records. Cells starting with = + - @ are prefixed so spreadsheets do not run them as formulas. */
export function exportAuditCsv(logs: AuditLogEntry[]): string {
  const headers = [
    'Sequence', 'Timestamp (ISO)', 'Date (Asia/Manila)', 'Time (Asia/Manila)', 'Actor', 'Role', 'Action',
    'Entity Type', 'Entity ID', 'Entity / Description', 'Summary', 'Previous Hash', 'Hash (SHA-256)',
  ];
  const escape = (v: unknown): string => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = logs.map((l) => [
    l.sequence, l.timestamp, manilaDate(l.timestamp) || l.date, manilaTime(l.timestamp) || l.time, l.actor.name,
    l.actor.role || 'User', l.action, l.entityType, l.entityId, l.entityName, l.summary, l.previousHash, l.hash,
  ].map(escape).join(','));
  return [headers.join(','), ...rows].join('\r\n');
}

/**
 * The audit trail is append-only and is never cleared. Kept as a no-op only so the ledger reset path that still calls it
 * compiles; that call should be removed.
 */
export function clearAuditLogs(_tenantId: string): void {
  /* intentionally empty: audit records are never deleted */
}
