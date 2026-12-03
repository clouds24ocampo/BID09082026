import { describe, it, expect, beforeEach } from 'vitest';
import {
  acknowledgeMigrationSummary, legacyEntryId, legacyExpensesBackupKey, legacyMigrationMarkerKey, migrateLegacyProjectExpenses,
  pendingMigrationSummary,
} from '../legacyExpenseMigration';
import { getEntry, listEntries, type ExpenseEntry } from '../ledgerStore';
import { projectLedgerTotals } from '../projectStatus';
import { invalidateOpportunityProjectsCache } from '../opportunityProjects';
import { savePdfData } from '../vaultIndexedDB';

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
const actor = { id: 'u', name: 'Tester' };
const legacyKey = (scope: string) => `bidocs_project_expenses_${T}_${scope}`;
const item = (id: string, amount: number, over: object = {}) => ({
  id, date: '2026-10-15', category: 'Notarial & Legal Fees', description: `Item ${id}`, amount, orNumber: 'OR-1', paidBy: 'Maria', ...over,
});

beforeEach(() => {
  localStorage.clear();
  invalidateOpportunityProjectsCache();
  localStorage.setItem(`bidocs_opportunities_${T}`, JSON.stringify([
    { id: 'opp-1', philgepsRefNo: 'PH-1', projectReferenceNumber: 'PH-1', title: 'Road', procuringEntity: 'LGU', procurementType: 'INFRASTRUCTURE', approvedBudget: 1_000_000, status: 'AWARDED', submissionDeadline: '' },
  ]));
});

describe('legacy Project Status expenses -> ledger', () => {
  it('moves each item once, to the right project, in integer centavos, and totals match the legacy total', async () => {
    localStorage.setItem(legacyKey('PH-1'), JSON.stringify([item('a', 1234.56), item('b', 0.1), item('c', 0.2)]));
    const sum = await migrateLegacyProjectExpenses(T, actor);
    expect(sum).toMatchObject({ migrated: 3, totalCents: 123456 + 10 + 20 });
    const entries = listEntries(T);
    expect(entries).toHaveLength(3);
    expect(entries.every((e) => e.projectId === 'opp-1' && e.kind === 'EXPENSE')).toBe(true);
    const e = getEntry(T, legacyEntryId('PH-1', 'a')) as ExpenseEntry;
    expect(e).toMatchObject({ amountCents: 123456, category: 'PERMITS_FEES', receiptNo: 'OR-1', fundingSource: 'OTHER', fundingDetail: 'Maria' });
    expect(projectLedgerTotals(entries, 'opp-1').spentCents).toBe(123486); // 0.1 + 0.2 never drifts
  });

  it('is idempotent: running again, or restoring the old key, never double counts', async () => {
    const raw = JSON.stringify([item('a', 500), item('b', 700)]);
    localStorage.setItem(legacyKey('PH-1'), raw);
    await migrateLegacyProjectExpenses(T, actor);
    await migrateLegacyProjectExpenses(T, actor);
    expect(listEntries(T)).toHaveLength(2);
    // the old key comes back (e.g. an old device syncs it): items are recognised, nothing is added
    localStorage.setItem(legacyKey('PH-1'), raw);
    const again = await migrateLegacyProjectExpenses(T, actor);
    expect(listEntries(T)).toHaveLength(2);
    expect(again!.alreadyInLedger).toBe(2);
    expect(projectLedgerTotals(listEntries(T), 'opp-1').spentCents).toBe(120000);
  });

  it('backs up the old list verbatim and retires the old key (void-not-delete)', async () => {
    const raw = JSON.stringify([item('a', 500)]);
    localStorage.setItem(legacyKey('PH-1'), raw);
    await migrateLegacyProjectExpenses(T, actor);
    expect(localStorage.getItem(legacyKey('PH-1'))).toBeNull();
    const backup = JSON.parse(localStorage.getItem(legacyExpensesBackupKey(T, 'PH-1'))!);
    expect(backup.items).toBe(raw);
    expect(localStorage.getItem(legacyMigrationMarkerKey(T))).toContain('"migrated":1');
  });

  it('shows a one-time summary until the user dismisses it', async () => {
    localStorage.setItem(legacyKey('PH-1'), JSON.stringify([item('a', 500)]));
    await migrateLegacyProjectExpenses(T, actor);
    expect(pendingMigrationSummary(T)).toMatchObject({ migrated: 1, totalCents: 50000 });
    acknowledgeMigrationSummary(T);
    expect(pendingMigrationSummary(T)).toBeNull();
    await migrateLegacyProjectExpenses(T, actor); // nothing left to move
    expect(pendingMigrationSummary(T)).toBeNull();
  });

  it('reports items it cannot move and keeps them in the backup; a removed project keeps its money visible', async () => {
    localStorage.setItem(legacyKey('PH-1'), JSON.stringify([item('a', 500), item('bad', -5), item('nodate', 10, { date: 'soon' })]));
    localStorage.setItem(legacyKey('GONE-9'), JSON.stringify([item('z', 900)]));
    const sum = (await migrateLegacyProjectExpenses(T, actor))!;
    expect(sum.skipped.map((s) => s.id).sort()).toEqual(['bad', 'nodate']);
    expect(sum.migrated).toBe(2);
    const gone = getEntry(T, legacyEntryId('GONE-9', 'z')) as ExpenseEntry;
    expect(gone.projectId).toBe('legacy-GONE_9');
    expect(gone.projectTitle).toMatch(/no longer listed/);
    expect(localStorage.getItem(legacyExpensesBackupKey(T, 'PH-1'))).toContain('bad');
  });

  it('keeps a receipt attached when its file is still stored', async () => {
    await savePdfData(`proj_exp_rcpt_${T}_PH-1_a`, 'data:application/pdf;base64,QQ==');
    localStorage.setItem(legacyKey('PH-1'), JSON.stringify([item('a', 500, { receiptFileName: 'or.pdf', receiptFileType: 'application/pdf', receiptFileSizeBytes: 12 }), item('b', 5, { receiptFileName: 'lost.pdf' })]));
    await migrateLegacyProjectExpenses(T, actor);
    expect((getEntry(T, legacyEntryId('PH-1', 'a')) as ExpenseEntry).receipts).toMatchObject([{ id: `proj_exp_rcpt_${T}_PH-1_a`, name: 'or.pdf' }]);
    expect((getEntry(T, legacyEntryId('PH-1', 'b')) as ExpenseEntry).receipts).toEqual([]);
  });
});
