import { describe, it, expect, beforeEach } from 'vitest';
import {
  computeDashboard, emptyRaw, readTenantStorage, analyzeVault, buildQuotes, toCentavos, normRef, type StorageLike,
} from '../dashboardAnalytics';
import { createEntry, listEntries, newId, type EntryInput, type ExpenseEntry, type IncomeEntry } from '../ledgerStore';
import { formatPesos } from '../ledgerMoney';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};
const storage = localStorage as unknown as StorageLike;

const T = 't1';
const NOW = Date.parse('2026-11-15T00:00:00Z');
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const put = (k: string, v: unknown) => localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
const actor = { id: 'u', name: 'Tester' };

const expense = (over: Partial<ExpenseEntry> = {}): EntryInput => ({
  id: newId(), kind: 'EXPENSE', projectId: 'opp-1', projectRef: 'REF-1', projectTitle: 'CCTV', date: '2026-11-01',
  supplier: 'Hikvision', receiptNo: 'SI-1', category: 'EQUIPMENT', description: 'cams', lines: [], deliveryCents: 0,
  vatCents: 0, vatIncluded: true, discountCents: 0, amountCents: 150001, paymentMethod: 'CASH', fundingSource: 'COMPANY_CASH', receipts: [], ...over,
} as ExpenseEntry);
const income = (over: Partial<IncomeEntry> = {}): EntryInput => ({
  id: newId(), kind: 'INCOME', projectId: 'opp-1', date: '2026-11-05', payer: 'Brgy', description: 'billing',
  paymentMethod: 'CHEQUE', chequeNo: '001', bankName: 'LBP', amountCents: 1000033, deductions: [], status: 'RECEIVED', fundSource: 'LGU_20_DEV_FUND', receipts: [], ...over,
} as IncomeEntry);

beforeEach(() => localStorage.clear());

describe('dashboard: new company with no data', () => {
  it('returns zeros and no alerts, never throws', () => {
    const d = computeDashboard(readTenantStorage(T, storage), [], [], NOW);
    expect(d.projects.total).toBe(0);
    expect(d.vault.completenessPct).toBe(0);
    expect(d.quotes.total).toBe(0);
    expect(d.money.hasData).toBe(false);
    expect(d.alerts).toEqual([]);
  });

  it('survives corrupt JSON, wrong shapes and a missing tenant', () => {
    put(`bidocs_opportunities_${T}`, '{not json');
    put(`bidocs_approval_${T}_x`, 'garbage');
    put(`bidocs_pow_${T}_x`, '[1,2]');
    put(`bidocs_package_items_${T}_x`, '{"a":1}');
    put(`bidocs_approved_pow_rfq_registry_${T}`, '"str"');
    expect(() => computeDashboard(readTenantStorage(T, storage), [null, 5, 'x'] as any, [], NOW)).not.toThrow();
    expect(readTenantStorage('', storage)).toEqual(emptyRaw());
  });

  it('tolerates a storage that throws', () => {
    const bad: StorageLike = { get length(): number { throw new Error('blocked'); }, key: () => { throw new Error('x'); }, getItem: () => { throw new Error('x'); } };
    expect(computeDashboard(readTenantStorage(T, bad), [], [], NOW).projects.total).toBe(0);
  });
});

describe('dashboard: projects', () => {
  it('counts stages, kinds, exact ABC centavos and upcoming deadlines', () => {
    put(`bidocs_opportunities_${T}`, [
      { id: 'a', philgepsRefNo: 'P-A', title: 'A', procurementType: 'GOODS', approvedBudget: 1234567.89, submissionDeadline: day(3), status: 'OPEN' },
      { id: 'b', philgepsRefNo: 'P-B', title: 'B', procurementType: 'Infrastructure', approvedBudget: 0.1 + 0.2, submissionDeadline: day(-5), status: 'OPEN' },
      { id: 'c', philgepsRefNo: 'P-C', title: 'C', procurementType: 'CONSULTING_SERVICES', approvedBudgetStr: '₱2,000.05', submissionDeadline: day(20), status: 'AWARDED' },
      { id: 'd', philgepsRefNo: 'P-D', title: 'D', procurementType: 'GOODS', approvedBudget: 100, submissionDeadline: day(10), status: 'OPEN' },
      null, 'junk',
    ]);
    put(`bidocs_project_win_status_${T}_P-D`, 'DQ');
    const p = computeDashboard(readTenantStorage(T, storage), [], [], NOW).projects;
    expect(p.total).toBe(4);
    expect(p.byStage).toEqual({ OPEN: 1, AWAITING_RESULT: 1, WON: 1, DISQUALIFIED: 1 });
    expect(p.byKind).toEqual({ Goods: 2, Infrastructure: 1, Consulting: 1 });
    expect(p.dueSoon).toBe(1);
    expect(p.upcoming.map((r) => r.id)).toEqual(['a']);
    // 123456789 + 30 (0.1+0.2 -> 0.30) + 200005 + 10000, summed exactly
    expect(p.totalAbcCents).toBe(123456789 + 30 + 200005 + 10000);
    expect(formatPesos(p.totalAbcCents)).toBe('₱1,236,668.24');
  });

  it('links generated forms, package docs, merged PDFs and package approval by project ref', () => {
    put(`bidocs_opportunities_${T}`, [{ id: 'a', philgepsRefNo: 'P/A 1', title: 'A', submissionDeadline: day(3) }]);
    put(`bidocs_oss_${T}_P/A 1`, { x: 1 });
    put(`bidocs_bsd_${T}_P_A_1`, { x: 1 });
    put(`bidocs_boq_${T}_P_A_1`, '[]'); // empty: not counted
    put(`bidocs_package_items_${T}_P_A_1`, [{ folderCopy: 'ORIGINAL' }, { folderCopy: 'ORIGINAL' }, { folderCopy: 'COPY_1' }]);
    put(`bidocs_merged_packages_${T}_P_A_1`, [{ id: 1 }]);
    put(`bidocs_approval_${T}_P_A_1`, { recordId: 'P_A_1', docType: 'BIDDING_PACKAGE', status: 'APPROVED' });
    const r = computeDashboard(readTenantStorage(T, storage), [], [], NOW).projects.rows[0];
    expect([r.generatedForms, r.packageDocs, r.mergedPdfs, r.packageApproval]).toEqual([2, 2, 1, 'APPROVED']);
  });

  it('never reads another tenant', () => {
    put('bidocs_opportunities_other', [{ id: 'z', title: 'Z' }]);
    put('bidocs_opportunities_t10', [{ id: 'y', title: 'Y' }]);
    expect(readTenantStorage(T, storage).opportunities).toEqual([]);
  });
});

describe('dashboard: vault documents', () => {
  it('marks valid / expiring / expired / missing DOC-1..DOC-15 and completeness', () => {
    const v = analyzeVault([
      { id: '1', documentCode: 'DOC-1', documentName: 'PhilGEPS', expiryDate: day(200), status: 'ACTIVE', fileName: 'a.pdf' },
      { id: '2', documentCode: 'DOC-3', documentName: 'Permit', expiryDate: day(10), status: 'ACTIVE' },
      { id: '3', documentCode: 'DOC-4', documentName: 'Brgy', expiryDate: day(-1), status: 'ACTIVE' },
      { id: '4', documentCode: 'DOC-5', documentName: 'Plate', status: 'ACTIVE' },
      { id: '5', documentCode: 'DOC-10', documentName: 'Occ', status: 'ACTIVE' },
      { id: '6', documentCode: 'DOC-6', documentName: 'BIR', status: 'ARCHIVED' },
      { id: '7', documentCode: 'DOC-9', documentName: 'COSH', status: 'EXPIRING_SOON' },
    ], NOW);
    const st = Object.fromEntries(v.slots.map((s) => [s.code, s.state]));
    expect(st['DOC-1']).toBe('valid');
    expect(st['DOC-3']).toBe('expiring');
    expect(st['DOC-4']).toBe('expired');
    expect(st['DOC-6']).toBe('missing');
    expect(st['DOC-9']).toBe('expiring');
    expect(v.requiredTotal).toBe(11);
    expect(v.requiredPresent).toBe(5); // 1,3,4,5,9
    expect(v.completenessPct).toBe(Math.round((4 * 100) / 11)); // 1,3,5,9 usable; 4 expired
    expect(v.optionalPresent).toBe(1);
    expect(v.expiry.map((e) => e.id)).toEqual(['3', '7', '2']);
    expect(v.uploadedFiles).toBe(1);
  });

  it('keeps the best version when a code has several', () => {
    const v = analyzeVault([
      { id: '1', documentCode: 'DOC-1', expiryDate: day(-30) },
      { id: '2', documentCode: 'DOC-1', expiryDate: day(300) },
    ], NOW);
    expect(v.slots[0].state).toBe('valid');
  });
});

describe('dashboard: quotations and approvals', () => {
  it('merges saved editor state, approval record and registry per tracking number', () => {
    put(`bidocs_pow_${T}_r1`, { docMode: 'QUOTATION', trackingNumber: 'QUOT-001', approvalStatus: 'DRAFT', projectTitle: 'CCTV', items: [{ a: 1 }] });
    put(`bidocs_pow_${T}_r2`, { docMode: 'QUOTATION', trackingNumber: 'QUOT-002', approvalStatus: 'PENDING_APPROVAL', items: [{ a: 1 }] });
    put(`bidocs_pow_${T}_r3`, { docMode: 'POW', trackingNumber: 'POW-003', approvalStatus: 'DRAFT', items: [] , projectTitle: 'Road' });
    put(`bidocs_pow_${T}_blank`, { docMode: 'POW', items: [] }); // empty editor state: ignored
    put(`bidocs_approval_${T}_QUOT-001`, { recordId: 'QUOT-001', docType: 'QUOTATION', status: 'APPROVED', approvedAt: day(-1) });
    put(`bidocs_approved_pow_rfq_registry_${T}`, [{ trackingNumber: 'QUOT-001', docMode: 'QUOTATION', grandTotal: 1500.1 + 0.2, approvedAt: day(-1) }]);
    const raw = readTenantStorage(T, storage);
    expect(buildQuotes(raw)).toHaveLength(3);
    const q = computeDashboard(raw, [], [], NOW).quotes;
    expect(q.byStatus).toEqual({ DRAFT: 1, PENDING_APPROVAL: 1, APPROVED: 1 });
    expect(q.byType.QUOTATION).toEqual({ DRAFT: 0, PENDING_APPROVAL: 1, APPROVED: 1 });
    expect(q.byType.POW.DRAFT).toBe(1);
    expect(q.approvedCents).toBe(150030);
    expect(computeDashboard(raw, [], [], NOW).alerts.some((a) => /waiting for approval/.test(a.text))).toBe(true);
  });
});

describe('dashboard: income and expenses are centavo exact', () => {
  it('uses the ledger summary and labels projects', () => {
    put(`bidocs_opportunities_${T}`, [{ id: 'opp-1', philgepsRefNo: 'P-1', title: 'CCTV Project' }]);
    expect(createEntry(income(), T, actor).ok).toBe(true);
    expect(createEntry(income({ amountCents: 1, status: 'BOUNCED' }), T, actor).ok).toBe(true);
    expect(createEntry(expense(), T, actor).ok).toBe(true);
    expect(createEntry(expense({ projectId: 'GENERAL', amountCents: 99 }), T, actor).ok).toBe(true);
    const d = computeDashboard(readTenantStorage(T, storage), [], listEntries(T), NOW);
    const s = d.money.summary;
    expect(s.incomeReceivedCents).toBe(1000033);
    expect(s.spentCents).toBe(150001 + 99);
    expect(s.netCents).toBe(1000033 - 150100);
    expect(formatPesos(s.netCents)).toBe('₱8,499.33');
    expect(d.money.byProject.map((p) => p.label).sort()).toEqual(['CCTV Project', 'General / overhead']);
    expect(d.money.months).toHaveLength(1);
    expect(d.money.monthMax).toBe(1000033);
  });
});

describe('helpers', () => {
  it('toCentavos is exact and safe', () => {
    expect(toCentavos(1234.56)).toBe(123456);
    expect(toCentavos('₱1,000.05')).toBe(100005);
    expect(toCentavos(NaN)).toBe(0);
    expect(toCentavos(-5)).toBe(0);
    expect(toCentavos(1e30)).toBe(0);
    expect(toCentavos(undefined)).toBe(0);
  });
  it('normRef unifies scope keys', () => {
    expect(normRef(' P-1/2 ')).toBe('P_1_2');
  });
});
