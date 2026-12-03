/**
 * One status model for every project the company works on, bid or not.
 *
 *  BID    : bidocs_opportunities_<tenant>  -> Bidding -> (won) Awarded -> Ongoing -> Completed -> Closed, or Lost / Cancelled.
 *           Bid outcome (win / lose / DQ) is still decided by the existing win-status; the execution stages after
 *           the award are kept in bidocs_project_exec_<tenant>_<ref>.
 *  DIRECT : bidocs_direct_projects_<tenant>  -> Negotiating -> Awarded -> Ongoing -> Completed -> Closed, or Cancelled.
 *
 * Money shown for a project always comes from the ledger (summarize), the same function the Income & Expenses tab uses.
 */
import {
  PROJECTS_UPDATED_EVENT,
  listDirectProjects,
  parseOpportunityList,
  projectSourceOf,
  updateDirectProject,
  type DirectProject,
  type DirectStatus,
  type ProjectSource,
} from './opportunityProjects';
import { recordAuditLog } from './auditStore';
import { summarize } from './ledgerSummary';
import type { LedgerEntry } from './ledgerStore';
import type { Centavos } from './ledgerMoney';

export type ProjectStage =
  | 'BIDDING'
  | 'NEGOTIATING'
  | 'AWARDED'
  | 'ONGOING'
  | 'COMPLETED'
  | 'CLOSED'
  | 'LOST'
  | 'CANCELLED';

export const STAGE_LABEL: Record<ProjectStage, string> = {
  BIDDING: 'Bidding',
  NEGOTIATING: 'Negotiating',
  AWARDED: 'Awarded',
  ONGOING: 'Ongoing',
  COMPLETED: 'Completed',
  CLOSED: 'Closed',
  LOST: 'Lost / awarded to others',
  CANCELLED: 'Cancelled',
};

/** Order used by the filter pills and the status stepper. */
export const STAGE_ORDER: ProjectStage[] = ['BIDDING', 'NEGOTIATING', 'AWARDED', 'ONGOING', 'COMPLETED', 'CLOSED', 'LOST', 'CANCELLED'];

export const SOURCE_LABEL: Record<ProjectSource, string> = { BID: 'Bid', DIRECT: 'Direct / negotiated' };

export type ExecStage = 'AWARDED' | 'ONGOING' | 'COMPLETED' | 'CLOSED' | 'CANCELLED';
export interface BidExecution {
  stage: ExecStage;
  awardDate?: string;
  ntpDate?: string;
  durationDays?: number;
  updatedAt: string;
}

export const bidExecKey = (tenantId: string, scope: string) => `bidocs_project_exec_${tenantId}_${scope}`;
const winStatusKey = (tenantId: string, scope: string) => `bidocs_project_win_status_${tenantId}_${scope}`;

export interface UnifiedProject {
  id: string;
  source: ProjectSource;
  /** Reference no. and the key every document slot / expense scope uses. */
  refNo: string;
  title: string;
  client: string;
  location: string;
  category: string;
  stage: ProjectStage;
  /** Pesos. Bid: winning bid price once awarded, else the ABC. Direct: the contract amount. */
  contractAmount: number;
  /** Pesos. Bid only. */
  abc: number;
  awardDate: string;
  ntpDate: string;
  durationDays: number;
  /** Bid submission deadline (bid projects). */
  deadline: string;
  fundSource: string;
  /** The stored record (opportunity or DirectProject). */
  raw: any;
}

export interface UnifiedOptions {
  /** Winning bid amount in pesos for an awarded bid project (the bid forms live outside this module). */
  bidAmount?: (tenantId: string, scope: string, id: string, abc: number) => number;
}

const readJson = <T>(key: string): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
};

export const readBidExecution = (tenantId: string, scope: string): BidExecution | null => {
  const v = readJson<BidExecution>(bidExecKey(tenantId, scope));
  return v && typeof v === 'object' && v.stage ? v : null;
};

const bidStage = (tenantId: string, o: any, scope: string, exec: BidExecution | null): ProjectStage => {
  const win = localStorage.getItem(winStatusKey(tenantId, scope));
  if (o.status === 'AWARDED_TO_OTHERS' || win === 'LOSE' || win === 'LOST') return 'LOST';
  const won = o.status === 'AWARDED' || win === 'WIN' || win === 'WON';
  if (won) return exec?.stage ?? 'AWARDED';
  if (o.status === 'CANCELLED' || win === 'DQ') return 'CANCELLED';
  return 'BIDDING';
};

export const bidToUnified = (tenantId: string, o: any, opts: UnifiedOptions = {}): UnifiedProject => {
  const scope: string = o.projectReferenceNumber || o.philgepsRefNo || o.id || '';
  const exec = readBidExecution(tenantId, scope);
  const stage = bidStage(tenantId, o, scope, exec);
  const abc = Number(o.approvedBudget) || 0;
  const awarded = stage !== 'BIDDING' && stage !== 'LOST';
  const amount = awarded && opts.bidAmount ? opts.bidAmount(tenantId, scope, o.id, abc) : 0;
  return {
    id: o.id,
    source: 'BID',
    refNo: scope,
    title: o.title || 'Untitled project',
    client: typeof o.procuringEntity === 'string' ? o.procuringEntity : o.procuringEntity?.name || '',
    location: o.location || o.areaOfDelivery || '',
    category: String(o.procurementType || ''),
    stage,
    contractAmount: amount > 0 ? amount : abc,
    abc,
    awardDate: exec?.awardDate || '',
    ntpDate: exec?.ntpDate || '',
    durationDays: exec?.durationDays || 0,
    deadline: String(o.submissionDeadlineDatetime || o.submissionDeadline || '').slice(0, 10),
    fundSource: '',
    raw: o,
  };
};

export const directToUnified = (d: DirectProject): UnifiedProject => ({
  id: d.id,
  source: 'DIRECT',
  refNo: d.refNo,
  title: d.title,
  client: d.client,
  location: d.location,
  category: d.category,
  stage: d.status as ProjectStage,
  contractAmount: d.contractAmount || 0,
  abc: 0,
  awardDate: d.awardDate || '',
  ntpDate: d.ntpDate || '',
  durationDays: d.durationDays || 0,
  deadline: '',
  fundSource: d.fundSource || '',
  raw: d,
});

/** One list: every bid project and every direct project of the company. */
export const listUnifiedProjects = (tenantId: string, opts: UnifiedOptions = {}): UnifiedProject[] => {
  if (!tenantId) return [];
  const bids = parseOpportunityList(localStorage.getItem(`bidocs_opportunities_${tenantId}`)).map((o) => bidToUnified(tenantId, o, opts));
  const direct = listDirectProjects(tenantId).map(directToUnified);
  return [...direct, ...bids];
};

// ───────────────────────────── filters and counts ─────────────────────────────

export interface UnifiedFilter {
  kind?: 'ALL' | ProjectSource;
  stage?: 'ALL' | ProjectStage;
  query?: string;
  /** Procurement type pill: GOODS | INFRA | CONSULT (substring of the category). */
  category?: string;
}

export const filterUnified = (list: UnifiedProject[], f: UnifiedFilter): UnifiedProject[] => {
  const q = (f.query || '').trim().toLowerCase();
  return list.filter((p) => {
    if (f.kind && f.kind !== 'ALL' && p.source !== f.kind) return false;
    if (f.stage && f.stage !== 'ALL' && p.stage !== f.stage) return false;
    if (f.category && f.category !== 'ALL' && !p.category.toUpperCase().includes(f.category.toUpperCase())) return false;
    return !q || [p.title, p.refNo, p.client, p.location].some((s) => (s || '').toLowerCase().includes(q));
  });
};

export interface UnifiedCounts {
  total: number;
  bid: number;
  direct: number;
  byStage: Record<ProjectStage, number>;
  /** Awarded + ongoing + completed + closed: work the company actually holds. */
  won: number;
  /** Pesos: sum of contract amounts of the won projects. */
  wonValue: number;
  /** Pesos: sum over every listed project (ABC for bids not yet awarded). */
  pipelineValue: number;
}

export const countUnified = (list: UnifiedProject[]): UnifiedCounts => {
  const byStage = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0])) as Record<ProjectStage, number>;
  let wonValue = 0;
  let pipelineValue = 0;
  let won = 0;
  for (const p of list) {
    byStage[p.stage]++;
    pipelineValue += p.contractAmount;
    if (p.stage === 'AWARDED' || p.stage === 'ONGOING' || p.stage === 'COMPLETED' || p.stage === 'CLOSED') {
      won++;
      wonValue += p.contractAmount;
    }
  }
  return {
    total: list.length,
    bid: list.filter((p) => p.source === 'BID').length,
    direct: list.filter((p) => p.source === 'DIRECT').length,
    byStage,
    won,
    wonValue,
    pipelineValue,
  };
};

// ───────────────────────────── transitions ─────────────────────────────

const NEXT: Partial<Record<ProjectStage, ProjectStage[]>> = {
  NEGOTIATING: ['AWARDED', 'CANCELLED'],
  AWARDED: ['ONGOING', 'CANCELLED'],
  ONGOING: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['CLOSED', 'ONGOING'],
};

/** Stages this project may move to by hand. Bid outcome (win / lose / DQ) is decided in the Win DOCs tab, not here. */
export const nextStages = (p: Pick<UnifiedProject, 'source' | 'stage' | 'raw'>): ProjectStage[] => {
  if (p.stage === 'CANCELLED') {
    if (p.source === 'DIRECT') return ['NEGOTIATING'];
    return p.raw?.status === 'CANCELLED' ? [] : ['AWARDED']; // a cancelled contract can be reopened; a disqualified bid cannot
  }
  if (p.source === 'BID' && (p.stage === 'BIDDING' || p.stage === 'LOST' || p.stage === 'NEGOTIATING')) return [];
  return NEXT[p.stage] ?? [];
};

export type TransitionResult = { ok: true } | { ok: false; errors: string[] };

export const transitionProjectStage = (
  tenantId: string,
  project: UnifiedProject,
  to: ProjectStage,
  actor: { id?: string; name: string } = { name: 'Authorized User' },
  reason?: string,
  now: Date = new Date(),
): TransitionResult => {
  if (!nextStages(project).includes(to)) {
    return { ok: false, errors: [`A ${STAGE_LABEL[project.stage].toLowerCase()} project cannot be moved to ${STAGE_LABEL[to].toLowerCase()}.`] };
  }
  const summary = `${project.refNo} "${project.title}": status changed from ${STAGE_LABEL[project.stage]} to ${STAGE_LABEL[to]}${reason ? ` (${reason})` : ''}`;
  if (project.source === 'DIRECT') {
    const r = updateDirectProject(tenantId, project.id, { status: to as DirectStatus }, actor, now, summary);
    return r.ok ? { ok: true } : r;
  }
  try {
    const prev = readBidExecution(tenantId, project.refNo);
    const next: BidExecution = { ...(prev || {}), stage: to as ExecStage, updatedAt: now.toISOString() };
    localStorage.setItem(bidExecKey(tenantId, project.refNo), JSON.stringify(next));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT, { detail: { tenantId } }));
  } catch {
    return { ok: false, errors: ['The status could not be saved (browser storage is full or blocked).'] };
  }
  try {
    recordAuditLog({
      tenantId,
      actor,
      action: 'PROJECT_UPDATE',
      entityType: 'PROJECT',
      entityId: project.id,
      entityName: `${project.refNo} ${project.title}`,
      summary,
      details: { source: 'BID', from: project.stage, to, reason },
      timestamp: now.toISOString(),
    });
  } catch {}
  return { ok: true };
};

/** Award / notice-to-proceed dates and duration. Direct: stored on the project. Bid: stored with its execution record. */
export const saveProjectDates = (
  tenantId: string,
  project: UnifiedProject,
  dates: { awardDate?: string; ntpDate?: string; durationDays?: number },
  actor: { id?: string; name: string } = { name: 'Authorized User' },
  now: Date = new Date(),
): TransitionResult => {
  if (project.source === 'DIRECT') {
    const r = updateDirectProject(tenantId, project.id, dates, actor, now);
    return r.ok ? { ok: true } : r;
  }
  try {
    const prev = readBidExecution(tenantId, project.refNo);
    const next: BidExecution = { stage: prev?.stage ?? 'AWARDED', ...(prev || {}), ...dates, updatedAt: now.toISOString() };
    localStorage.setItem(bidExecKey(tenantId, project.refNo), JSON.stringify(next));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT, { detail: { tenantId } }));
    return { ok: true };
  } catch {
    return { ok: false, errors: ['The dates could not be saved (browser storage is full or blocked).'] };
  }
};

// ───────────────────────────── progress ─────────────────────────────

const parseYmd = (s: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(s || '')) return null;
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/** Contract time: NTP date + duration (calendar days). null until both are known. */
export const timeProgress = (p: Pick<UnifiedProject, 'ntpDate' | 'durationDays'>, today: Date = new Date()) => {
  const start = parseYmd(p.ntpDate);
  if (!start || !(p.durationDays > 0)) return null;
  const end = new Date(start.getTime() + p.durationDays * 86400000);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const elapsed = Math.round((now - start.getTime()) / 86400000);
  return {
    endDate: end.toISOString().slice(0, 10),
    elapsedDays: Math.max(0, elapsed),
    daysLeft: p.durationDays - elapsed,
    pct: Math.max(0, Math.min(100, Math.round((elapsed / p.durationDays) * 100))),
  };
};

export interface ProjectMoney {
  incomeCents: Centavos;
  spentCents: Centavos;
  netCents: Centavos;
  expenseCount: number;
  incomeCount: number;
  voidedCount: number;
}

/**
 * The project's money, straight from the ledger: the very same summarize() the Income & Expenses tab runs for this
 * project, so the two screens can never differ.
 */
export const projectLedgerTotals = (entries: LedgerEntry[], projectId: string): ProjectMoney => {
  const s = summarize(entries, { projectId });
  return {
    incomeCents: s.incomeReceivedCents,
    spentCents: s.spentCents,
    netCents: s.netCents,
    expenseCount: s.counts.expense,
    incomeCount: s.counts.income,
    voidedCount: s.counts.voided,
  };
};

export { projectSourceOf };
