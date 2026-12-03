/**
 * Dashboard analytics. Pure calculation over what is really stored for one company (tenant):
 * opportunities (projects), vault items (documents), POW / quotation / approval records, bid package
 * items, and the income & expense ledger. Nothing here touches React; `readTenantStorage` only reads
 * through a Storage-like object so it can be tested, and it never throws on missing or corrupt data.
 *
 * Money stays in integer centavos (ledgerMoney) end to end; `formatPesos` is the only formatter.
 */
import { parsePesos, type Centavos } from './ledgerMoney';
import { GENERAL_PROJECT, type LedgerEntry } from './ledgerStore';
import { summarize, type Summary } from './ledgerSummary';

export type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem'>;

const DAY = 86_400_000;
export const EXPIRY_WINDOW_DAYS = 30;
/** A project deadline within this many days is flagged as due soon. */
export const DUE_SOON_DAYS = 7;

/** Scope keys are written with different sanitising rules in different screens; compare them on one rule. */
export const normRef = (s: unknown): string => String(s ?? '').trim().replace(/[^a-zA-Z0-9]/g, '_');

const safeJson = (raw: string | null | undefined): unknown => {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
};
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** Peso amount from a stored number or string -> centavos (rounded once; 0 when unusable). */
export function toCentavos(v: unknown): Centavos {
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) return 0;
    const c = Math.round(v * 100);
    return Number.isSafeInteger(c) ? c : 0;
  }
  if (typeof v === 'string') return parsePesos(v) ?? 0;
  return 0;
}

// ───────────────────────────── raw storage read ─────────────────────────────

/** localStorage prefixes of per-project generated forms (`bidocs_<prefix>_<tenant>_<project>`). */
export const GENERATED_FORM_PREFIXES = [
  'aftersale', 'bidform_consulting', 'bidform_goods', 'bidform_infra', 'boq', 'bsd', 'cash_flow', 'detailed_estimates',
  'equipment', 'fal', 'key_personnel', 'major_equipment', 'nfcc', 'ongoing', 'org_chart', 'oss', 'pricesched',
  'sec_vi', 'sec_vi_services', 'slcc', 'summary_bid_price', 'tech_specs',
] as const;

export type ApprovalStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED';
export type ApprovalDocType = 'TOR' | 'POW' | 'QUOTATION' | 'BIDDING_PACKAGE';

export interface RawTenantData {
  opportunities: any[];
  approvals: any[];
  /** Saved POW / quotation editor states. */
  powSaves: { key: string; data: Record<string, any> }[];
  registry: any[];
  /** project scope (normalised) -> items of the saved bid package. */
  packageItems: Record<string, any[]>;
  mergedPackages: Record<string, number>;
  winStatus: Record<string, string>;
  /** project scope (normalised) -> number of generated forms with saved content. */
  generatedForms: Record<string, number>;
}

export const emptyRaw = (): RawTenantData => ({
  opportunities: [], approvals: [], powSaves: [], registry: [], packageItems: {}, mergedPackages: {}, winStatus: {}, generatedForms: {},
});

const hasContent = (raw: string | null): boolean => !!raw && raw.length > 2 && raw !== 'null' && raw !== '{}' && raw !== '[]';

export function readTenantStorage(tenantId: string, storage: StorageLike): RawTenantData {
  const out = emptyRaw();
  if (!tenantId) return out;
  const get = (k: string): string | null => { try { return storage.getItem(k); } catch { return null; } };
  const list = (raw: string | null): any[] => { const p = safeJson(raw); return Array.isArray(p) ? p.filter(isObj) : []; };

  out.opportunities = list(get(`bidocs_opportunities_${tenantId}`));
  out.registry = list(get(`bidocs_approved_pow_rfq_registry_${tenantId}`));

  const approvalP = `bidocs_approval_${tenantId}_`;
  const powP = `bidocs_pow_${tenantId}_`;
  const pkgP = `bidocs_package_items_${tenantId}_`;
  const mergedP = `bidocs_merged_packages_${tenantId}_`;
  const winP = `bidocs_project_win_status_${tenantId}_`;
  const genPs = GENERATED_FORM_PREFIXES.map((p) => `bidocs_${p}_${tenantId}_`);

  let n = 0;
  try { n = storage.length; } catch { n = 0; }
  for (let i = 0; i < n; i++) {
    let k: string | null = null;
    try { k = storage.key(i); } catch { k = null; }
    if (!k || !k.startsWith('bidocs_')) continue;
    if (k.startsWith(approvalP)) {
      const d = safeJson(get(k)); if (isObj(d)) out.approvals.push(d);
    } else if (k.startsWith(powP)) {
      const d = safeJson(get(k)); if (isObj(d)) out.powSaves.push({ key: k, data: d });
    } else if (k.startsWith(pkgP)) {
      const d = safeJson(get(k)); if (Array.isArray(d)) out.packageItems[normRef(k.slice(pkgP.length))] = d.filter(isObj);
    } else if (k.startsWith(mergedP)) {
      const d = safeJson(get(k)); if (Array.isArray(d)) out.mergedPackages[normRef(k.slice(mergedP.length))] = d.length;
    } else if (k.startsWith(winP)) {
      out.winStatus[normRef(k.slice(winP.length))] = String(get(k) ?? '').replace(/"/g, '').trim().toUpperCase();
    } else {
      for (const p of genPs) {
        if (k.startsWith(p)) {
          if (hasContent(get(k))) { const ref = normRef(k.slice(p.length)); out.generatedForms[ref] = (out.generatedForms[ref] ?? 0) + 1; }
          break;
        }
      }
    }
  }
  return out;
}

// ───────────────────────────── projects ─────────────────────────────

export type ProjectStage = 'OPEN' | 'AWAITING_RESULT' | 'WON' | 'LOST' | 'DISQUALIFIED' | 'CANCELLED' | 'CLOSED';
export const STAGE_LABEL: Record<ProjectStage, string> = {
  OPEN: 'Open for bidding', AWAITING_RESULT: 'Deadline passed', WON: 'Won / awarded', LOST: 'Lost', DISQUALIFIED: 'Disqualified', CANCELLED: 'Cancelled', CLOSED: 'Closed',
};
export type ProjectKind = 'Goods' | 'Infrastructure' | 'Consulting' | 'Unspecified';

export interface ProjectRow {
  id: string;
  ref: string;
  title: string;
  entity: string;
  kind: ProjectKind;
  abcCents: Centavos;
  deadline: number | null;
  /** Whole days from now to the deadline (negative = passed). */
  daysLeft: number | null;
  stage: ProjectStage;
  generatedForms: number;
  packageDocs: number;
  mergedPdfs: number;
  packageApproval: ApprovalStatus | null;
}

function kindOf(o: Record<string, any>): ProjectKind {
  const raw = str(o.procurementType || o.projectType || o.category || o.classification).toUpperCase();
  if (raw.includes('INFRA') || raw.includes('CIVIL')) return 'Infrastructure';
  if (raw.includes('CONSULT')) return 'Consulting';
  if (raw.includes('GOOD')) return 'Goods';
  return 'Unspecified';
}

function stageOf(status: string, win: string, deadline: number | null, now: number): ProjectStage {
  const s = status.toUpperCase();
  if (win === 'WIN' || win === 'WON' || s === 'AWARDED') return 'WON';
  if (win === 'DQ') return 'DISQUALIFIED';
  if (win === 'LOSE' || s === 'AWARDED_TO_OTHERS') return 'LOST';
  if (s === 'CANCELLED') return 'CANCELLED';
  if (s === 'CLOSED') return 'CLOSED';
  return deadline !== null && deadline < now ? 'AWAITING_RESULT' : 'OPEN';
}

const asStatus = (v: unknown): ApprovalStatus | null => (v === 'DRAFT' || v === 'PENDING_APPROVAL' || v === 'APPROVED' ? v : null);

export function buildProjects(raw: RawTenantData, now: number): ProjectRow[] {
  const approvalByRecord = new Map<string, any>();
  for (const a of raw.approvals) if (a.docType === 'BIDDING_PACKAGE') approvalByRecord.set(normRef(a.recordId), a);

  return raw.opportunities.map((o, idx) => {
    const refs = [o.philgepsRefNo, o.projectReferenceNumber, o.refNo, o.id].map(normRef).filter((r) => r);
    const pick = <T,>(m: Record<string, T>): T | undefined => { for (const r of refs) if (r in m) return m[r]; return undefined; };
    const dl = Date.parse(str(o.submissionDeadlineDatetime || o.submissionDeadlineDate || o.submissionDeadline || o.dateSubmitted));
    const deadline = Number.isFinite(dl) ? dl : null;
    const win = pick(raw.winStatus) ?? '';
    const approval = refs.map((r) => approvalByRecord.get(r)).find(Boolean);
    return {
      id: str(o.id) || `opp-stg-${idx}`,
      ref: str(o.philgepsRefNo || o.projectReferenceNumber || o.refNo) || `PRJ-${idx + 1}`,
      title: str(o.title || o.biddingProjectTitle) || 'Untitled project',
      entity: typeof o.procuringEntity === 'string' ? o.procuringEntity : str(o.procuringEntity?.name || o.procuringEntityName),
      kind: kindOf(o),
      abcCents: toCentavos(o.approvedBudgetValue ?? o.approvedBudget ?? o.approvedBudgetStr),
      deadline,
      daysLeft: deadline === null ? null : Math.floor((deadline - now) / DAY),
      stage: stageOf(str(o.status), win, deadline, now),
      generatedForms: pick(raw.generatedForms) ?? 0,
      packageDocs: (pick(raw.packageItems) ?? []).filter((it) => !it.folderCopy || it.folderCopy === 'ORIGINAL').length,
      mergedPdfs: pick(raw.mergedPackages) ?? 0,
      packageApproval: asStatus(approval?.status),
    };
  });
}

const countBy = <T,>(rows: T[], key: (r: T) => string): Record<string, number> => {
  const m: Record<string, number> = {};
  for (const r of rows) { const k = key(r); m[k] = (m[k] ?? 0) + 1; }
  return m;
};

// ───────────────────────────── documents (vault) ─────────────────────────────

export const CLASS_A_DOCS: { code: string; name: string; optional: boolean }[] = [
  { code: 'DOC-1', name: 'PhilGEPS Certificate', optional: false },
  { code: 'DOC-2', name: 'DTI or SEC Certificate', optional: false },
  { code: 'DOC-3', name: 'Business Permit', optional: false },
  { code: 'DOC-4', name: 'Barangay Business Permit', optional: false },
  { code: 'DOC-5', name: 'Business Plate', optional: false },
  { code: 'DOC-6', name: 'BIR Certificate of Registration', optional: false },
  { code: 'DOC-7', name: 'BIR Tax Clearance for Bidding', optional: false },
  { code: 'DOC-8', name: 'PCAB License', optional: false },
  { code: 'DOC-9', name: 'DOLE COSH or BOSH', optional: false },
  { code: 'DOC-10', name: 'Occupancy Permit', optional: true },
  { code: 'DOC-11', name: 'Sanitary Permit', optional: true },
  { code: 'DOC-12', name: 'Fire Permit', optional: true },
  { code: 'DOC-13', name: 'Secretary Certificate', optional: false },
  { code: 'DOC-14', name: 'Joint Venture Agreement', optional: true },
  { code: 'DOC-15', name: 'Annual Financial Statement', optional: false },
];

export type SlotState = 'valid' | 'expiring' | 'expired' | 'missing';
export interface DocSlot { code: string; name: string; optional: boolean; state: SlotState; daysLeft: number | null }
export interface ExpiryItem { id: string; name: string; code: string; daysLeft: number; expired: boolean }

function itemState(it: Record<string, any>, now: number): { state: SlotState; daysLeft: number | null } {
  const exp = Date.parse(str(it.expiryDate));
  if (Number.isFinite(exp)) {
    const daysLeft = Math.floor((exp - now) / DAY);
    return { state: daysLeft < 0 ? 'expired' : daysLeft <= EXPIRY_WINDOW_DAYS ? 'expiring' : 'valid', daysLeft };
  }
  const s = str(it.status);
  return { state: s === 'EXPIRED' ? 'expired' : s === 'EXPIRING_SOON' ? 'expiring' : 'valid', daysLeft: null };
}

const RANK: Record<SlotState, number> = { valid: 3, expiring: 2, expired: 1, missing: 0 };

export interface VaultAnalytics {
  slots: DocSlot[];
  requiredTotal: number;
  requiredPresent: number;
  /** Required Class A documents on file and not expired, whole percent. */
  completenessPct: number;
  optionalPresent: number;
  totalFiles: number;
  /** Items that carry an uploaded file (name or size recorded). */
  uploadedFiles: number;
  projectLinked: number;
  companyWide: number;
  byStatus: Record<string, number>;
  expiry: ExpiryItem[];
}

export function analyzeVault(items: any[], now: number): VaultAnalytics {
  const live = (Array.isArray(items) ? items : []).filter((i) => isObj(i) && i.status !== 'ARCHIVED' && i.status !== 'NOT_UPLOADED');
  const slots: DocSlot[] = CLASS_A_DOCS.map((d) => {
    let best: { state: SlotState; daysLeft: number | null } = { state: 'missing', daysLeft: null };
    for (const it of live) {
      if (str(it.documentCode).toUpperCase().trim() !== d.code) continue;
      const s = itemState(it, now);
      if (RANK[s.state] > RANK[best.state]) best = s;
    }
    return { ...d, ...best };
  });
  const required = slots.filter((s) => !s.optional);
  const requiredPresent = required.filter((s) => s.state !== 'missing').length;
  const requiredValid = required.filter((s) => s.state === 'valid' || s.state === 'expiring').length;
  const expiry: ExpiryItem[] = [];
  for (const it of live) {
    const s = itemState(it, now);
    if (s.state === 'expiring' || s.state === 'expired') {
      expiry.push({ id: str(it.id), name: str(it.documentName) || str(it.documentCode) || 'Document', code: str(it.documentCode), daysLeft: s.daysLeft ?? 0, expired: s.state === 'expired' });
    }
  }
  expiry.sort((a, b) => a.daysLeft - b.daysLeft);
  return {
    slots,
    requiredTotal: required.length,
    requiredPresent,
    completenessPct: required.length ? Math.round((requiredValid * 100) / required.length) : 0,
    optionalPresent: slots.filter((s) => s.optional && s.state !== 'missing').length,
    totalFiles: live.length,
    uploadedFiles: live.filter((i) => i.fileName || i.fileSizeBytes > 0 || i.fileHash).length,
    projectLinked: live.filter((i) => i.projectId || i.philgepsRefNo).length,
    companyWide: live.filter((i) => !i.projectId && !i.philgepsRefNo).length,
    byStatus: countBy(live, (i) => str(i.status) || 'ACTIVE'),
    expiry,
  };
}

// ───────────────────────────── quotations / POW / approvals ─────────────────────────────

export interface QuoteRow {
  id: string;
  docType: ApprovalDocType;
  status: ApprovalStatus;
  title: string;
  projectRef: string;
  purpose: string;
  totalCents: Centavos;
  at: string;
}

const docTypeOf = (v: unknown): ApprovalDocType => (v === 'POW' || v === 'TOR' || v === 'BIDDING_PACKAGE' ? v : 'QUOTATION');

/** Merge saved editor states, approval records and the approved registry into one row per document. */
export function buildQuotes(raw: RawTenantData): QuoteRow[] {
  const rows = new Map<string, QuoteRow>();
  const upsert = (id: string, patch: Partial<QuoteRow>) => {
    const key = normRef(id);
    const cur = rows.get(key) ?? { id, docType: 'QUOTATION' as ApprovalDocType, status: 'DRAFT' as ApprovalStatus, title: '', projectRef: '', purpose: '', totalCents: 0, at: '' };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined && v !== '' && !(k === 'totalCents' && v === 0)) (cur as any)[k] = v;
    rows.set(key, cur);
  };

  for (const { key, data } of raw.powSaves) {
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length && !str(data.trackingNumber) && !str(data.projectTitle)) continue; // blank editor state, not a document
    upsert(str(data.trackingNumber) || key, {
      docType: data.docMode === 'POW' ? 'POW' : 'QUOTATION',
      status: asStatus(data.approvalStatus) ?? 'DRAFT',
      title: str(data.projectTitle), projectRef: str(data.projectRefNo), purpose: str(data.procurementPurpose),
      at: str(data.approvedAt || data.submittedAt),
    });
  }
  for (const r of raw.registry) {
    upsert(str(r.trackingNumber || r.id), {
      docType: r.docMode === 'POW' ? 'POW' : 'QUOTATION',
      status: 'APPROVED', title: str(r.projectTitle), projectRef: str(r.projectRefNo), purpose: str(r.procurementPurpose),
      totalCents: toCentavos(r.grandTotal), at: str(r.approvedAt),
    });
  }
  for (const a of raw.approvals) {
    if (!str(a.recordId)) continue;
    const status = asStatus(a.status);
    if (!status) continue;
    // an approval record is the authority on status; other fields only fill gaps
    const key = normRef(a.recordId);
    const existed = rows.has(key);
    upsert(str(a.recordId), { docType: docTypeOf(a.docType), status, at: str(a.approvedAt || a.submittedAt) });
    if (!existed) rows.get(key)!.title = rows.get(key)!.title || str(a.recordId);
  }
  return [...rows.values()];
}

export interface QuoteAnalytics {
  total: number;
  /** Quotations and POWs (the priced documents). */
  priced: number;
  byStatus: Record<ApprovalStatus, number>;
  byType: Record<ApprovalDocType, Record<ApprovalStatus, number>>;
  approvedCents: Centavos;
  recent: QuoteRow[];
}

export function analyzeQuotes(rows: QuoteRow[]): QuoteAnalytics {
  const blank = (): Record<ApprovalStatus, number> => ({ DRAFT: 0, PENDING_APPROVAL: 0, APPROVED: 0 });
  const byType: QuoteAnalytics['byType'] = { QUOTATION: blank(), POW: blank(), TOR: blank(), BIDDING_PACKAGE: blank() };
  const byStatus = blank();
  let approvedCents = 0;
  for (const r of rows) {
    byType[r.docType][r.status]++;
    byStatus[r.status]++;
    if (r.status === 'APPROVED' && (r.docType === 'QUOTATION' || r.docType === 'POW')) approvedCents += r.totalCents;
  }
  const t = Date.parse;
  const recent = [...rows].sort((a, b) => (t(b.at) || 0) - (t(a.at) || 0)).slice(0, 5);
  return { total: rows.length, priced: Object.values(byType.QUOTATION).reduce((x, y) => x + y, 0) + Object.values(byType.POW).reduce((x, y) => x + y, 0), byStatus, byType, approvedCents, recent };
}

// ───────────────────────────── money ─────────────────────────────

export interface MoneyAnalytics {
  hasData: boolean;
  summary: Summary;
  byProject: { id: string; label: string; incomeCents: Centavos; spentCents: Centavos; netCents: Centavos }[];
  /** Last six months that have entries, oldest first. */
  months: { month: string; incomeCents: Centavos; spentCents: Centavos }[];
  /** Largest single value across months, for bar scaling. */
  monthMax: Centavos;
}

export function analyzeMoney(entries: LedgerEntry[], projects: ProjectRow[]): MoneyAnalytics {
  const summary = summarize(entries);
  const label = (id: string) => (id === GENERAL_PROJECT ? 'General / overhead' : projects.find((p) => p.id === id)?.title || 'Removed project');
  const months = [...summary.byMonth].sort((a, b) => a.month.localeCompare(b.month)).slice(-6);
  return {
    hasData: summary.counts.income + summary.counts.expense > 0,
    summary,
    byProject: [...summary.byProject]
      .map((p) => ({ id: p.projectId, label: label(p.projectId), incomeCents: p.incomeCents, spentCents: p.spentCents, netCents: p.netCents }))
      .sort((a, b) => b.incomeCents + b.spentCents - (a.incomeCents + a.spentCents)),
    months,
    monthMax: months.reduce((m, x) => Math.max(m, x.incomeCents, x.spentCents), 0),
  };
}

// ───────────────────────────── whole dashboard ─────────────────────────────

export interface Alert { level: 'danger' | 'warn' | 'info'; text: string; tab: string }

export interface DashboardData {
  projects: {
    rows: ProjectRow[];
    total: number;
    openCount: number;
    totalAbcCents: Centavos;
    openAbcCents: Centavos;
    wonAbcCents: Centavos;
    byStage: Partial<Record<ProjectStage, number>>;
    byKind: Partial<Record<ProjectKind, number>>;
    upcoming: ProjectRow[];
    dueSoon: number;
    awaitingResult: number;
  };
  vault: VaultAnalytics;
  generatedForms: number;
  quotes: QuoteAnalytics;
  money: MoneyAnalytics;
  alerts: Alert[];
}

const sumC = (rows: ProjectRow[]): Centavos => rows.reduce((s, r) => (Number.isSafeInteger(s + r.abcCents) ? s + r.abcCents : s), 0);

export function computeDashboard(raw: RawTenantData, vaultItems: any[], ledger: LedgerEntry[], now: number): DashboardData {
  const rows = buildProjects(raw, now);
  const open = rows.filter((r) => r.stage === 'OPEN');
  const upcoming = open.filter((r) => r.deadline !== null).sort((a, b) => a.deadline! - b.deadline!).slice(0, 5);
  const dueSoon = open.filter((r) => r.daysLeft !== null && r.daysLeft <= DUE_SOON_DAYS).length;
  const awaitingResult = rows.filter((r) => r.stage === 'AWAITING_RESULT').length;
  const vault = analyzeVault(vaultItems, now);
  const quotes = analyzeQuotes(buildQuotes(raw));
  const money = analyzeMoney(ledger, rows);

  const alerts: Alert[] = [];
  const expired = vault.expiry.filter((e) => e.expired).length;
  const expiring = vault.expiry.length - expired;
  if (expired) alerts.push({ level: 'danger', text: `${expired} vault document${expired > 1 ? 's are' : ' is'} expired`, tab: 'vault' });
  if (expiring) alerts.push({ level: 'warn', text: `${expiring} vault document${expiring > 1 ? 's expire' : ' expires'} within ${EXPIRY_WINDOW_DAYS} days`, tab: 'vault' });
  const missing = vault.requiredTotal - vault.requiredPresent;
  if (missing > 0 && rows.length > 0) alerts.push({ level: 'warn', text: `${missing} required Class A document${missing > 1 ? 's' : ''} missing from the vault`, tab: 'vault' });
  if (dueSoon) alerts.push({ level: 'warn', text: `${dueSoon} project${dueSoon > 1 ? 's are' : ' is'} due within ${DUE_SOON_DAYS} days`, tab: 'opportunities' });
  if (quotes.byStatus.PENDING_APPROVAL) alerts.push({ level: 'info', text: `${quotes.byStatus.PENDING_APPROVAL} document${quotes.byStatus.PENDING_APPROVAL > 1 ? 's' : ''} waiting for approval`, tab: 'pow' });
  const s = money.summary;
  if (!s.reconciliation.ok) alerts.push({ level: 'danger', text: 'Ledger totals do not reconcile', tab: 'ledger' });
  if (s.fundingProblems.length) alerts.push({ level: 'warn', text: `${s.fundingProblems.length} expense funding problem${s.fundingProblems.length > 1 ? 's' : ''} in the ledger`, tab: 'ledger' });
  if (s.damaged.length) alerts.push({ level: 'warn', text: `${s.damaged.length} ledger entr${s.damaged.length > 1 ? 'ies' : 'y'} need fixing`, tab: 'ledger' });

  return {
    projects: {
      rows, total: rows.length, openCount: open.length,
      totalAbcCents: sumC(rows), openAbcCents: sumC(open), wonAbcCents: sumC(rows.filter((r) => r.stage === 'WON')),
      byStage: countBy(rows, (r) => r.stage) as DashboardData['projects']['byStage'],
      byKind: countBy(rows, (r) => r.kind) as DashboardData['projects']['byKind'],
      upcoming, dueSoon, awaitingResult,
    },
    vault,
    generatedForms: Object.values(raw.generatedForms).reduce((a, b) => a + b, 0),
    quotes, money, alerts,
  };
}

/** Whole-number percent for bar widths (display only; shown amounts stay exact). */
export const pctOf = (part: number, whole: number): number => (whole > 0 && part > 0 ? Math.min(100, Math.max(1, Math.round((part / whole) * 100))) : 0);
