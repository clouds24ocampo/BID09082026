import { describe, it, expect, beforeEach } from 'vitest';
import {
  createDirectProject, getAllProjectOptions, getOpportunityProjects, listDirectProjects, isProjectBidMergeDone,
  invalidateOpportunityProjectsCache, sanitizeProjectRef, updateDirectProject,
} from '../opportunityProjects';
import {
  countUnified, filterUnified, listUnifiedProjects, nextStages, projectLedgerTotals, saveProjectDates, timeProgress,
  transitionProjectStage, readBidExecution,
} from '../projectStatus';
import { createEntry, listEntries, newId, voidEntry, type EntryInput, type ExpenseEntry, type IncomeEntry } from '../ledgerStore';
import { summarize } from '../ledgerSummary';
import { getAuditLogs } from '../auditStore';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

const T = 'ten-1';
const actor = { id: 'u1', name: 'Tester' };
const bid = (over: object = {}) => ({
  id: 'opp-1', philgepsRefNo: 'PH-100', projectReferenceNumber: 'PH-100', title: 'Road widening', procuringEntity: 'LGU Alpha',
  procurementType: 'INFRASTRUCTURE', approvedBudget: 5_000_000, status: 'OPEN', submissionDeadline: '2026-12-01', location: 'Alpha', ...over,
});
const seedBids = (list: object[]) => localStorage.setItem(`bidocs_opportunities_${T}`, JSON.stringify(list));
const direct = (over: object = {}) => {
  const r = createDirectProject(T, { title: 'Warehouse fit-out', client: 'ABC Corp', contractAmount: 250000, awardDate: '2026-10-01', ...over }, actor);
  if (!r.ok) throw new Error(r.errors.join());
  return r.value;
};
const expense = (projectId: string, amountCents: number, over: Partial<ExpenseEntry> = {}): EntryInput => ({
  id: newId(), kind: 'EXPENSE', projectId, projectRef: 'X', projectTitle: 'X', date: '2026-11-01', supplier: 'S', category: 'MATERIALS',
  description: 'stuff', lines: [], deliveryCents: 0, vatCents: 0, vatIncluded: true, discountCents: 0, amountCents, paymentMethod: 'CASH',
  fundingSource: 'COMPANY_CASH', receipts: [], ...over,
} as ExpenseEntry);
const income = (projectId: string, amountCents: number): EntryInput => ({
  id: newId(), kind: 'INCOME', projectId, date: '2026-11-05', payer: 'ABC Corp', description: 'Down payment', paymentMethod: 'CASH',
  amountCents, deductions: [], status: 'RECEIVED', receipts: [],
} as unknown as EntryInput);

beforeEach(() => { localStorage.clear(); invalidateOpportunityProjectsCache(); });

describe('direct / negotiated projects', () => {
  it('are created with source DIRECT, an auto reference, and listed next to bid projects everywhere a project is picked', () => {
    seedBids([bid()]);
    const d = direct();
    expect(d.source).toBe('DIRECT');
    expect(d.refNo).toMatch(/^DIR-\d{4}-\d{3}$/);
    expect(d.status).toBe('AWARDED'); // award date given
    const all = getAllProjectOptions(T);
    expect(all.map((p) => p.id).sort()).toEqual([d.id, 'opp-1'].sort());
    expect(all.find((p) => p.id === d.id)).toMatchObject({ source: 'DIRECT', procuringEntity: 'ABC Corp', contractAmount: 250000 });
    expect(all.find((p) => p.id === 'opp-1')!.source).toBe('BID'); // old records default to BID
    expect(getOpportunityProjects(T).map((p) => p.id)).toEqual(['opp-1']); // bid-only screens and the finder never see it
    expect(localStorage.getItem(`bidocs_opportunities_${T}`)).not.toContain(d.id);
  });

  it('validate title, client, dates and a reference that is unique across bid and direct projects', () => {
    seedBids([bid()]);
    expect(createDirectProject(T, { title: ' ', client: '' }, actor)).toMatchObject({ ok: false });
    const bad = createDirectProject(T, { title: 'A', client: 'B', awardDate: '10/01/2026', refNo: 'ph-100' }, actor);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.join(' ')).toMatch(/not a valid date/);
    if (!bad.ok) expect(bad.errors.join(' ')).toMatch(/already used/);
    const a = direct({ refNo: 'MY REF/1' });
    expect(a.refNo).toBe('MY-REF-1');
    expect(sanitizeProjectRef('  a b/c  ')).toBe('a-b-c');
    expect(createDirectProject(T, { title: 'Z', client: 'Y', refNo: 'my-ref-1' }, actor).ok).toBe(false);
  });

  it('count as merged / visible without a bid package and can be edited', () => {
    const d = direct();
    expect(isProjectBidMergeDone(T, { id: d.id, source: 'DIRECT' })).toBe(true);
    const r = updateDirectProject(T, d.id, { contractAmount: 300000 }, actor);
    expect(r.ok && r.value.contractAmount).toBe(300000);
    expect(listDirectProjects(T)).toHaveLength(1);
  });
});

describe('unified status for bid and direct projects', () => {
  it('derives one stage for every project and counts them', () => {
    seedBids([
      bid({ id: 'b1', philgepsRefNo: 'B1', projectReferenceNumber: 'B1', status: 'OPEN' }),
      bid({ id: 'b2', philgepsRefNo: 'B2', projectReferenceNumber: 'B2', status: 'AWARDED' }),
      bid({ id: 'b3', philgepsRefNo: 'B3', projectReferenceNumber: 'B3', status: 'AWARDED_TO_OTHERS' }),
      bid({ id: 'b4', philgepsRefNo: 'B4', projectReferenceNumber: 'B4', status: 'CANCELLED' }),
    ]);
    localStorage.setItem(`bidocs_project_exec_${T}_B2`, JSON.stringify({ stage: 'ONGOING', updatedAt: 'x' }));
    direct({ awardDate: '' }); // negotiating
    const dd = direct({ title: 'Done one', status: 'COMPLETED' });
    const list = listUnifiedProjects(T);
    const stageOf = (id: string) => list.find((p) => p.id === id)!.stage;
    expect([stageOf('b1'), stageOf('b2'), stageOf('b3'), stageOf('b4'), stageOf(dd.id)]).toEqual(['BIDDING', 'ONGOING', 'LOST', 'CANCELLED', 'COMPLETED']);
    const c = countUnified(list);
    expect(c).toMatchObject({ total: 6, bid: 4, direct: 2, won: 2 });
    expect(c.byStage.NEGOTIATING).toBe(1);
    expect(c.wonValue).toBe(5_000_000 + 250000);
    expect(filterUnified(list, { kind: 'DIRECT' })).toHaveLength(2);
    expect(filterUnified(list, { kind: 'BID', stage: 'ONGOING' }).map((p) => p.id)).toEqual(['b2']);
    expect(filterUnified(list, { query: 'abc corp' })).toHaveLength(2);
  });

  it('moves a direct project negotiating -> awarded -> ongoing -> completed -> closed, audited, and refuses jumps', () => {
    const d = direct({ awardDate: '' });
    const get = () => listUnifiedProjects(T).find((p) => p.id === d.id)!;
    expect(get().stage).toBe('NEGOTIATING');
    expect(transitionProjectStage(T, get(), 'COMPLETED', actor).ok).toBe(false);
    for (const to of ['AWARDED', 'ONGOING', 'COMPLETED', 'CLOSED'] as const) {
      expect(transitionProjectStage(T, get(), to, actor, to === 'ONGOING' ? 'NTP received' : undefined).ok).toBe(true);
      expect(get().stage).toBe(to);
    }
    expect(nextStages(get())).toEqual([]);
    const logs = getAuditLogs(T).filter((l) => l.entityType === 'PROJECT' && l.entityId === d.id);
    expect(logs.some((l) => /from Awarded to Ongoing \(NTP received\)/.test(l.summary))).toBe(true);
    expect(logs.filter((l) => /status changed/.test(l.summary))).toHaveLength(4);
  });

  it('moves an awarded bid project through execution and can reopen a cancelled contract but not a disqualified bid', () => {
    seedBids([bid({ status: 'AWARDED' }), bid({ id: 'dq', philgepsRefNo: 'DQ', projectReferenceNumber: 'DQ', status: 'CANCELLED' })]);
    const get = (id = 'opp-1') => listUnifiedProjects(T).find((p) => p.id === id)!;
    expect(get().stage).toBe('AWARDED');
    expect(transitionProjectStage(T, get(), 'ONGOING', actor).ok).toBe(true);
    expect(readBidExecution(T, 'PH-100')?.stage).toBe('ONGOING');
    expect(transitionProjectStage(T, get(), 'CANCELLED', actor, 'client withdrew').ok).toBe(true);
    expect(nextStages(get())).toEqual(['AWARDED']);
    expect(nextStages(get('dq'))).toEqual([]);
    expect(getAuditLogs(T).some((l) => /PH-100/.test(l.summary) && /client withdrew/.test(l.summary))).toBe(true);
  });

  it('keeps contract dates and computes time progress', () => {
    seedBids([bid({ status: 'AWARDED' })]);
    const p = listUnifiedProjects(T)[0];
    expect(saveProjectDates(T, p, { ntpDate: '2026-10-01', durationDays: 100 }, actor).ok).toBe(true);
    const q = listUnifiedProjects(T)[0];
    expect(q).toMatchObject({ ntpDate: '2026-10-01', durationDays: 100 });
    const t = timeProgress(q, new Date(2026, 10, 20)); // 20 Nov: day 50
    expect(t).toMatchObject({ endDate: '2027-01-09', elapsedDays: 50, daysLeft: 50, pct: 50 });
    expect(timeProgress({ ntpDate: '', durationDays: 0 })).toBeNull();
  });
});

describe('Project Status money is the ledger', () => {
  it('equals the Income & Expenses summary for the same project, including after a void, and ignores other projects', () => {
    const d = direct();
    const other = direct({ title: 'Other' });
    for (const e of [expense(d.id, 12_345), expense(d.id, 50_000), income(d.id, 100_000), expense(other.id, 999)]) {
      expect(createEntry(e, T, { id: 'u', name: 'U' }).ok).toBe(true);
    }
    const mine = listEntries(T).filter((e) => e.projectId === d.id && e.kind === 'EXPENSE')[0];
    expect(voidEntry(T, mine.id, 'duplicate entry', { id: 'u', name: 'U' }).ok).toBe(true);
    const totals = projectLedgerTotals(listEntries(T), d.id);
    const ledger = summarize(listEntries(T), { projectId: d.id });
    expect(totals).toMatchObject({ incomeCents: ledger.incomeReceivedCents, spentCents: ledger.spentCents, netCents: ledger.netCents });
    expect(totals.spentCents + totals.netCents).toBe(totals.incomeCents);
    expect(totals.voidedCount).toBe(1);
    expect(totals.incomeCents).toBe(100_000);
    expect(projectLedgerTotals(listEntries(T), other.id).spentCents).toBe(999);
  });
});
