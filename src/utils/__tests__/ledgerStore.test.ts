import { describe, it, expect, beforeEach } from 'vitest';
import {
  createEntry, updateEntry, voidEntry, restoreEntry, listEntries, listDamaged, getEntry, validateEntry, getBudget, saveBudget,
  entryKey, newId, getCustomCategories, saveCustomCategory, updateCustomCategory, deleteCustomCategory,
  getCategoryOverrides, saveCategoryOverride, resetCategoryOverride, getHiddenCategories, setCategoryHidden, getCategoryLabel,
  flushAllLedgerEntriesSync, flushAllLedgerEntries,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry, GENERAL_PROJECT,
  type EntryInput, type ExpenseEntry, type IncomeEntry,
} from '../ledgerStore';
import { lineTotal } from '../ledgerMoney';
import { summarize, filterEntries, entriesCsv, itemsCsv, distinctNames } from '../ledgerSummary';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

const T = 'tenant-1';
const actor = { id: 'u1', name: 'Jamaica Azutea' };
beforeEach(() => (globalThis as any).localStorage.clear());

const line = (description: string, qtyMilli: number, unitCents: number, extra: object = {}) => ({
  id: newId(), description, qtyMilli, unitCents, totalCents: lineTotal(qtyMilli, unitCents)!, ...extra,
});

const expense = (over: Partial<ExpenseEntry> = {}): EntryInput => ({
  id: newId(), kind: 'EXPENSE', projectId: 'p1', projectRef: 'REF-1', projectTitle: 'CCTV', date: '2026-11-01',
  supplier: 'Hikvision Phils', receiptNo: 'SI-1001', category: 'EQUIPMENT', description: 'IP cameras', lines: [], deliveryCents: 0,
  vatCents: 0, vatIncluded: true, discountCents: 0, amountCents: 150000, paymentMethod: 'CASH', fundingSource: 'COMPANY_CASH', receipts: [], ...over,
} as ExpenseEntry);

const income = (over: Partial<IncomeEntry> = {}): EntryInput => ({
  id: newId(), kind: 'INCOME', projectId: 'p1', date: '2026-11-05', payer: 'Brgy Mayondon', description: 'Progress billing 1',
  paymentMethod: 'CHEQUE', chequeNo: '0012345', bankName: 'Landbank', amountCents: 1000000, deductions: [], status: 'RECEIVED', fundSource: 'LGU_20_DEV_FUND', receipts: [], ...over,
} as IncomeEntry);

describe('validation: totals must be exact to the centavo', () => {
  it('accepts a plain expense and rejects missing basics', () => {
    expect(validateEntry(expense())).toEqual([]);
    expect(validateEntry(expense({ supplier: ' ' }))).toContain('Supplier / payee name is required.');
    expect(validateEntry(expense({ amountCents: 0 }))).toContain('Amount must be greater than ₱0.00.');
    expect(validateEntry(expense({ date: '2026-02-30' }))).toContain('Enter a valid date.');
    expect(validateEntry(expense({ date: '2099-01-01' }))).toContain('The date cannot be in the future.');
  });

  it('with items, amount must equal items + delivery + VAT (when on top) - discount exactly', () => {
    const lines = [line('Camera', 2000, 199999, { model: 'DS-2CD', serialNo: 'SN1', firmware: 'V5.7' }), line('Cable', 2500, 1999)];
    const total = lines[0].totalCents + lines[1].totalCents; // 399998 + 4998
    const ok = expense({ lines, amountCents: total + 5000 + 1200 - 700, deliveryCents: 5000, vatCents: 1200, vatIncluded: false, discountCents: 700 });
    expect(validateEntry(ok)).toEqual([]);
    const off = expense({ lines, amountCents: total + 5000 + 1200 - 700 + 1, deliveryCents: 5000, vatCents: 1200, vatIncluded: false, discountCents: 700 });
    expect(validateEntry(off).join(' ')).toMatch(/does not equal items/);
    const tampered = expense({ lines: [{ ...lines[0], totalCents: lines[0].totalCents + 1 }], amountCents: lines[0].totalCents + 1 });
    expect(validateEntry(tampered).join(' ')).toMatch(/line total does not equal/);
  });

  it('payment details are required for bank transfer and cheque, funding "other" needs a name', () => {
    expect(validateEntry(expense({ paymentMethod: 'BANK_TRANSFER' })).length).toBe(2);
    expect(validateEntry(expense({ paymentMethod: 'BANK_TRANSFER', bankName: 'BDO', referenceNo: 'REF123' }))).toEqual([]);
    expect(validateEntry(expense({ fundingSource: 'OTHER' }))).toContain('Specify the funding source.');
  });

  it('income: gross - deductions must equal the cheque, deposited needs a deposit date', () => {
    const d = [{ id: '1', label: '5% final VAT', amountCents: 47619 }, { id: '2', label: '1% EWT', amountCents: 9524 }];
    expect(validateEntry(income({ grossCents: 1057143, deductions: d, amountCents: 1000000 }))).toEqual([]);
    expect(validateEntry(income({ grossCents: 1057143, deductions: d, amountCents: 1000001 })).join(' ')).toMatch(/cheque amount is/);
    expect(validateEntry(income({ deductions: d }))).toContain('Enter the gross amount billed to use deductions.');
    expect(validateEntry(income({ status: 'CLEARED' }))).toContain('Enter the deposit date.');
    expect(validateEntry(income({ status: 'CLEARED', depositDate: '2026-11-06' }))).toContain('Enter the bank account it was deposited to.');
    expect(validateEntry(income({ chequeNo: undefined }))).toContain('Enter the cheque number.');
  });
});

describe('storage: nothing is lost or overwritten', () => {
  it('creates, lists and keeps each entry under its own key', () => {
    const a = createEntry(expense({ amountCents: 111 }), T, actor);
    const b = createEntry(expense({ amountCents: 222 }), T, actor);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(entryKey(T, a.value.id)).not.toBe(entryKey(T, b.value.id));
    expect(listEntries(T).map((e) => e.amountCents).sort()).toEqual([111, 222]);
    expect(listEntries('other-tenant')).toEqual([]); // company isolation
  });

  it('refuses invalid or duplicate-id entries and writes nothing', () => {
    expect(createEntry(expense({ supplier: '' }), T, actor).ok).toBe(false);
    expect(listEntries(T)).toHaveLength(0);
    const input = expense();
    expect(createEntry(input, T, actor).ok).toBe(true);
    expect(createEntry(input, T, actor).ok).toBe(false);
  });

  it('edit keeps an audit trail with old and new values', () => {
    const c = createEntry(expense({ amountCents: 150000 }), T, actor);
    if (!c.ok) throw new Error('create');
    const r = updateEntry(T, c.value.id, { ...(c.value as any), amountCents: 175050 }, { id: 'u2', name: 'Edit Person' });
    expect(r.ok).toBe(true);
    const e = getEntry(T, c.value.id)!;
    expect(e.revision).toBe(2);
    expect(e.history.map((h) => h.action)).toEqual(['CREATE', 'EDIT']);
    expect(e.history[1].changes).toEqual([{ field: 'amountCents', from: '₱1,500.00', to: '₱1,750.50' }]);
    expect(e.createdBy).toBe('Jamaica Azutea');
    expect(e.updatedBy).toBe('Edit Person');
  });

  it('void keeps the entry and its amount on record but out of the totals; restore brings it back', () => {
    const c = createEntry(expense({ amountCents: 50000 }), T, actor);
    if (!c.ok) throw new Error('create');
    expect(voidEntry(T, c.value.id, 'x', actor).ok).toBe(false); // reason too short
    expect(voidEntry(T, c.value.id, 'Duplicate of receipt SI-1001', actor).ok).toBe(true);
    expect(listEntries(T)).toHaveLength(1);
    let s = summarize(listEntries(T));
    expect(s.spentCents).toBe(0);
    expect(s.voided).toMatchObject({ count: 1, expenseCents: 50000 });
    expect(updateEntry(T, c.value.id, { ...(c.value as any) }, actor).ok).toBe(false); // voided cannot be edited
    expect(restoreEntry(T, c.value.id, actor).ok).toBe(true);
    s = summarize(listEntries(T));
    expect(s.spentCents).toBe(50000);
    expect(getEntry(T, c.value.id)!.history.map((h) => h.action)).toEqual(['CREATE', 'VOID', 'RESTORE']);
  });

  it('reports unreadable stored entries instead of hiding them', () => {
    localStorage.setItem(`bidocs_ledger_${T}_broken`, '{not json');
    expect(listDamaged(T)).toEqual([`bidocs_ledger_${T}_broken`]);
  });

  it('project budget round-trips', () => {
    expect(saveBudget(T, 'p1', { contractCents: 149990000, budgetCents: 120000000 }).ok).toBe(true);
    expect(getBudget(T, 'p1')).toMatchObject({ contractCents: 149990000, budgetCents: 120000000 });
    expect(saveBudget(T, 'p1', { contractCents: 1.5 }).ok).toBe(false);
  });
});

describe('VAT on expenses', () => {
  const items = () => [line('Camera', 2000, 100000), line('Cable', 1000, 50000)]; // 2,000.00 + 500.00 = 2,500.00 -> 250000

  it('VAT added on top raises the total; VAT already included does not', () => {
    const ls = items();
    const base = ls[0].totalCents + ls[1].totalCents; // 250000
    expect(validateEntry(expense({ lines: ls, vatCents: 30000, vatIncluded: false, amountCents: base + 30000 }))).toEqual([]);
    expect(validateEntry(expense({ lines: ls, vatCents: 30000, vatIncluded: false, amountCents: base })).join(' ')).toMatch(/does not equal items \+ delivery \+ VAT/);
    expect(validateEntry(expense({ lines: ls, vatCents: 26786, vatIncluded: true, amountCents: base }))).toEqual([]);
    expect(validateEntry(expense({ lines: ls, vatCents: 26786, vatIncluded: true, amountCents: base + 26786 })).join(' ')).toMatch(/does not equal items \+ delivery/);
  });

  it('VAT can never be more than the amount paid, and without items it must be the included part', () => {
    expect(validateEntry(expense({ amountCents: 1000, vatCents: 1001 }))).toContain('VAT cannot be more than the total paid.');
    expect(validateEntry(expense({ amountCents: 112000, vatCents: 12000, vatIncluded: true }))).toEqual([]);
    expect(validateEntry(expense({ amountCents: 112000, vatCents: 12000, vatIncluded: false }))).toContain('Without items, the VAT is the part of the amount you paid. Mark it as included.');
  });

  it('summary: VAT total, amount excluding VAT, and which VAT is claimable', () => {
    createEntry(expense({ amountCents: 112000, vatCents: 12000, supplierTin: '123-456-789-000', receiptNo: 'SI-1' }), T, actor); // claimable
    createEntry(expense({ amountCents: 56000, vatCents: 6000, supplierTin: undefined, receiptNo: 'SI-2', supplier: 'No TIN Co' }), T, actor); // no TIN
    createEntry(expense({ amountCents: 22400, vatCents: 2400, supplierTin: '999-000-111-000', receiptNo: undefined, supplier: 'No OR Co' }), T, actor); // no receipt no.
    createEntry(expense({ amountCents: 10000, vatCents: 0, supplier: 'Non-VAT Store' }), T, actor); // non-VAT supplier
    const s = summarize(listEntries(T));
    expect(s.spentCents).toBe(200400);
    expect(s.vat.totalCents).toBe(20400);
    expect(s.vat.netOfVatCents).toBe(180000);
    expect(s.vat.claimableCents).toBe(12000);
    expect(s.vat.unclaimable).toMatchObject({ count: 2, cents: 8400 });
    expect(s.reconciliation.ok).toBe(true);
  });

  it('entries saved before VAT was a field still load: the old tax becomes VAT added on top', () => {
    const ls = items();
    const id = newId();
    localStorage.setItem(`bidocs_ledger_${T}_${id}`, JSON.stringify({
      id, kind: 'EXPENSE', tenantId: T, projectId: 'p1', date: '2026-11-01', supplier: 'Old Co', category: 'MATERIALS', description: 'old', lines: ls,
      deliveryCents: 0, taxCents: 30000, discountCents: 0, amountCents: 280000, paymentMethod: 'CASH', fundingSource: 'COMPANY_CASH', receipts: [], history: [],
      createdAt: 'x', createdBy: 'x', updatedAt: 'x', updatedBy: 'x', revision: 1,
    }));
    const e = getEntry(T, id) as any;
    expect(e.vatCents).toBe(30000);
    expect(e.vatIncluded).toBe(false);
    expect(e.taxCents).toBeUndefined();
    expect(validateEntry(e)).toEqual([]);
  });

  it('CSV carries VAT amount and amount excluding VAT', () => {
    createEntry(expense({ amountCents: 112000, vatCents: 12000, supplierTin: '1-2-3' }), T, actor);
    const csv = entriesCsv(listEntries(T), (id) => id);
    expect(csv.split('\r\n')[0]).toContain('VAT amount,Amount excluding VAT');
    expect(csv).toContain('120.00,1000.00');
  });
});

describe('every entry is tied to a project and a source of funds', () => {
  it('a project (or Operational for expenses) is mandatory; cheques cannot be operational but legacy ones stay editable', () => {
    expect(validateEntry(expense({ projectId: '' }))).toContain('Choose the project this belongs to.');
    expect(validateEntry(expense({ projectId: 'GENERAL' }))).toEqual([]); // operational expense
    expect(validateEntry(income({ projectId: 'GENERAL' })).join(' ')).toMatch(/tied to a project/);
    const legacy = expense({ projectId: 'GENERAL' });
    (globalThis as any).localStorage.setItem(`bidocs_ledger_${T}_${legacy.id}`, JSON.stringify({ ...legacy, tenantId: T, createdAt: 'x', createdBy: 'x', updatedAt: 'x', updatedBy: 'x', revision: 1, history: [] }));
    expect(updateEntry(T, legacy.id, { ...legacy, amountCents: 999 } as any, actor).ok).toBe(true);
  });

  it('expense funding must say which account, whose money or which cheque', () => {
    expect(validateEntry(expense({ fundingSource: 'COMPANY_BANK' }))).toContain('Enter which company bank account paid for this.');
    expect(validateEntry(expense({ fundingSource: 'OWNER_ADVANCE' }))).toContain('Enter whose personal funds paid for this (so it can be repaid).');
    expect(validateEntry(expense({ fundingSource: 'LOAN' }))).toContain('Enter which loan or credit line paid for this.');
    expect(validateEntry(expense({ fundingSource: 'PROJECT_PROCEEDS' }))).toContain('Choose the cheque this was paid from.');
    expect(validateEntry(expense({ fundingSource: 'COMPANY_CASH', fundedByIncomeId: 'x' }))).toContain('Only expenses paid from project proceeds can be linked to a cheque.');
  });

  it('income fund source is optional, but other needs detail', () => {
    expect(validateEntry(income({ fundSource: undefined }))).toEqual([]);
    expect(validateEntry(income({ fundSource: 'OTHER' }))).toContain('Specify the source of funds.');
  });

  it('a project-proceeds expense links to a live, unbounced cheque; a cheque in use cannot be voided', () => {
    const chq = createEntry(income({ amountCents: 1000000 }), T, actor);
    if (!chq.ok) throw new Error('cheque');
    expect(createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: 'does-not-exist' }), T, actor).ok).toBe(false);
    const ex = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: chq.value.id, amountCents: 250000 }), T, actor);
    expect(ex.ok).toBe(true);
    if (!ex.ok) return;
    const blocked = voidEntry(T, chq.value.id, 'entered by mistake', actor);
    expect(blocked.ok).toBe(false);
    expect(!blocked.ok && blocked.errors.join(' ')).toMatch(/paid from this cheque/);
    expect(voidEntry(T, ex.value.id, 'wrong supplier', actor).ok).toBe(true);
    expect(voidEntry(T, chq.value.id, 'entered by mistake', actor).ok).toBe(true);
    expect(createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: chq.value.id }), T, actor).ok).toBe(false);
  });

  it('per project, per source and per cheque totals add up; bounced links are flagged', () => {
    const c1 = createEntry(income({ amountCents: 1000000, fundSource: 'LGU_20_DEV_FUND', chequeNo: 'A1' }), T, actor);
    const c2 = createEntry(income({ projectId: 'p2', amountCents: 300000, fundSource: 'PRIVATE_CLIENT', chequeNo: 'B1' }), T, actor);
    if (!c1.ok || !c2.ok) throw new Error('cheques');
    createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c1.value.id, amountCents: 400000 }), T, actor);
    createEntry(expense({ projectId: 'p2', fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c2.value.id, amountCents: 100001, supplier: 'Other' }), T, actor);
    createEntry(expense({ fundingSource: 'COMPANY_CASH', amountCents: 55555, supplier: 'Cash Co' }), T, actor);

    let s = summarize(listEntries(T));
    expect(s.byProject.map((p) => [p.projectId, p.incomeCents, p.spentCents, p.netCents]).sort()).toEqual([['p1', 1000000, 455555, 544445], ['p2', 300000, 100001, 199999]]);
    expect(s.incomeBySource).toEqual({ LGU_20_DEV_FUND: 1000000, PRIVATE_CLIENT: 300000 });
    expect(s.chequeUse.find((c) => c.id === c1.value.id)).toMatchObject({ usedCents: 400000, remainingCents: 600000 });
    expect(s.chequeUse.find((c) => c.id === c2.value.id)).toMatchObject({ usedCents: 100001, remainingCents: 199999 });
    expect(s.fundingProblems).toEqual([]);
    expect(s.reconciliation.ok).toBe(true);

    // marking a cheque bounced is refused while expenses are paid from it ...
    const stored = listEntries(T).find((e) => e.id === c1.value.id)!;
    const refused = updateEntry(T, c1.value.id, { ...(stored as any), status: 'BOUNCED' }, actor);
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.errors.join(' ')).toMatch(/paid from this cheque/);
    // ... but a bounce that arrives from another device (sync) is still detected and flagged
    localStorage.setItem(entryKey(T, c1.value.id), JSON.stringify({ ...stored, status: 'BOUNCED' }));
    s = summarize(listEntries(T));
    expect(s.fundingProblems.some((f) => /bounced/.test(f.problem))).toBe(true);
    expect(s.reconciliation.ok).toBe(false);
  });

  it('an expense can never be saved for more than what is left on its cheque; an overspend that arrives by sync is flagged', () => {
    const c = createEntry(income({ amountCents: 100000 }), T, actor);
    if (!c.ok) throw new Error('cheque');
    const first = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 60000 }), T, actor);
    expect(first.ok).toBe(true);
    const over = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 40001, supplier: 'B' }), T, actor);
    expect(over.ok).toBe(false);
    expect(!over.ok && over.errors.join(' ')).toMatch(/more than what is left on cheque/);
    const exact = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 40000, supplier: 'B' }), T, actor);
    expect(exact.ok).toBe(true); // exactly the remainder is fine
    // raising an existing linked expense beyond the cheque is refused too
    if (!first.ok) throw new Error('first');
    expect(updateEntry(T, first.value.id, { ...(first.value as any), amountCents: 60001 }, actor).ok).toBe(false);
    // an overspend written by another device is still detected and flagged
    localStorage.setItem(entryKey(T, first.value.id), JSON.stringify({ ...first.value, amountCents: 70001 }));
    const s = summarize(listEntries(T));
    expect(s.chequeUse[0].remainingCents).toBe(-10001);
    expect(s.fundingProblems.some((f) => /MORE was spent/.test(f.problem))).toBe(true);
  });

});

describe('review fixes', () => {
  it('a cheque cannot be lowered below what was already spent from it', () => {
    const c = createEntry(income({ amountCents: 100000 }), T, actor);
    if (!c.ok) throw new Error('cheque');
    createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 60000 }), T, actor);
    const r = updateEntry(T, c.value.id, { ...(c.value as any), amountCents: 50000 }, actor);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.join(' ')).toMatch(/already been spent/);
    expect(updateEntry(T, c.value.id, { ...(c.value as any), amountCents: 60000 }, actor).ok).toBe(true);
  });

  it('a stale edit, void or restore is refused instead of overwriting a change made elsewhere', () => {
    const c = createEntry(expense({ amountCents: 1000 }), T, actor);
    if (!c.ok) throw new Error('create');
    expect(updateEntry(T, c.value.id, { ...(c.value as any), amountCents: 2000 }, actor, new Date(), 1).ok).toBe(true); // revision 1 -> 2
    const stale = updateEntry(T, c.value.id, { ...(c.value as any), amountCents: 3000 }, actor, new Date(), 1);
    expect(stale.ok).toBe(false);
    expect(!stale.ok && stale.errors.join(' ')).toMatch(/changed elsewhere/);
    expect(voidEntry(T, c.value.id, 'duplicate entry', actor, new Date(), 1).ok).toBe(false);
    expect(voidEntry(T, c.value.id, 'duplicate entry', actor, new Date(), 2).ok).toBe(true);
    expect(restoreEntry(T, c.value.id, actor, new Date(), 2).ok).toBe(false); // now revision 3
  });

  it('an expense linked to a cheque that later bounced can still get its receipt edited, but cannot be re-linked to it', () => {
    const c = createEntry(income({ amountCents: 100000 }), T, actor);
    if (!c.ok) throw new Error('cheque');
    const e = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 1000 }), T, actor);
    if (!e.ok) throw new Error('expense');
    localStorage.setItem(entryKey(T, c.value.id), JSON.stringify({ ...c.value, status: 'BOUNCED' }));
    expect(updateEntry(T, e.value.id, { ...(e.value as any), notes: 'receipt found' }, actor).ok).toBe(true);
    expect(createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id }), T, actor).ok).toBe(false);
  });

  it('restoring an expense whose cheque was voided meanwhile is refused', () => {
    const c = createEntry(income({ amountCents: 100000 }), T, actor);
    if (!c.ok) throw new Error('cheque');
    const e = createEntry(expense({ fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c.value.id, amountCents: 1000 }), T, actor);
    if (!e.ok) throw new Error('expense');
    voidEntry(T, e.value.id, 'wrong supplier', actor);
    voidEntry(T, c.value.id, 'entered twice', actor);
    expect(restoreEntry(T, e.value.id, actor).ok).toBe(false);
  });

  it('filtering by project or month never makes a valid cross-project cheque link look broken', () => {
    const c1 = createEntry(income({ projectId: 'p1', amountCents: 500000, chequeNo: 'X1' }), T, actor);
    if (!c1.ok) throw new Error('cheque');
    createEntry(expense({ projectId: 'p2', fundingSource: 'PROJECT_PROCEEDS', fundedByIncomeId: c1.value.id, amountCents: 100000, supplier: 'P2 Supplier' }), T, actor);
    const all = listEntries(T);
    for (const filter of [{ projectId: 'p2' }, { projectId: 'p1' }, { from: '2026-11-01', to: '2026-11-30' }]) {
      const s = summarize(all, filter);
      expect(s.fundingProblems, JSON.stringify(filter)).toEqual([]);
      expect(s.reconciliation.ok, JSON.stringify(filter)).toBe(true);
    }
    // the cheque shows what was spent from it even when only its own project is in view
    expect(summarize(all, { projectId: 'p1' }).chequeUse[0]).toMatchObject({ usedCents: 100000, remainingCents: 400000 });
  });

  it('an older General-project entry is not reported as damaged', () => {
    const legacy = expense({ projectId: 'GENERAL', amountCents: 500 });
    localStorage.setItem(entryKey(T, legacy.id), JSON.stringify({ ...legacy, tenantId: T, createdAt: 'x', createdBy: 'x', updatedAt: 'x', updatedBy: 'x', revision: 1, history: [] }));
    const s = summarize(listEntries(T));
    expect(s.damaged).toEqual([]);
    expect(s.reconciliation.ok).toBe(true);
  });

  it('a stored entry missing fields the screens read is reported as damaged instead of crashing the ledger', () => {
    const id = newId();
    localStorage.setItem(entryKey(T, id), JSON.stringify({ id, kind: 'EXPENSE', tenantId: T, projectId: 'p1', date: '2026-11-01', amountCents: 100, receipts: [], lines: [null], history: [] }));
    expect(() => summarize(listEntries(T))).not.toThrow();
    expect(listEntries(T)).toHaveLength(0);
    expect(listDamaged(T)).toContain(entryKey(T, id));
  });
});

describe('summary: every total re-adds to the centavo', () => {
  it('totals, breakdowns and reconciliation on a messy set of entries', () => {
    const cents = [1, 99, 100, 101, 33333, 100000, 199999, 7, 12345, 98765];
    cents.forEach((c, i) => createEntry(expense({
      amountCents: c, supplier: i % 2 ? ' hikvision  phils ' : 'Hikvision Phils', category: i % 3 ? 'MATERIALS' : 'EQUIPMENT',
      paymentMethod: i % 2 ? 'CASH' : 'E_WALLET', referenceNo: i % 2 ? undefined : `R${i}`, fundingSource: i === 4 ? 'OWNER_ADVANCE' : 'COMPANY_CASH', fundingDetail: i === 4 ? 'Engr. Valenzuela' : undefined,
      date: `2026-${i < 5 ? '10' : '11'}-0${(i % 9) + 1}`, receiptNo: `SI-${i}`,
    }), T, actor));
    createEntry(income({ amountCents: 1000000, status: 'CLEARED', depositDate: '2026-11-06', depositAccount: 'Landbank 1234' }), T, actor);
    createEntry(income({ amountCents: 250050, status: 'DEPOSITED', depositDate: '2026-11-06', depositAccount: 'Landbank 1234', chequeNo: '777', fundSource: 'LGU_GENERAL_FUND' }), T, actor);
    createEntry(income({ amountCents: 500000, status: 'BOUNCED', chequeNo: '888' }), T, actor);

    const s = summarize(listEntries(T));
    const spent = cents.reduce((a, b) => a + b, 0);
    expect(s.spentCents).toBe(spent);
    expect(s.incomeReceivedCents).toBe(1250050);
    expect(s.incomeClearedCents).toBe(1000000);
    expect(s.incomePendingCents).toBe(250050);
    expect(s.incomeBouncedCents).toBe(500000);
    expect(s.netCents).toBe(1250050 - spent);
    expect(s.bySupplier).toHaveLength(1); // spacing / case differences are the same supplier
    expect(s.ownerAdvanceCents).toBe(33333);
    expect(s.reconciliation.ok).toBe(true);
    expect(s.reconciliation.checks.every((c) => c.ok)).toBe(true);
    expect(s.missingReceipts.count).toBe(13);
  });

  it('flags duplicates and filters by project and date range', () => {
    createEntry(expense({ amountCents: 5000, receiptNo: 'SI-9' }), T, actor);
    createEntry(expense({ amountCents: 5000, receiptNo: 'SI-9' }), T, actor);
    createEntry(expense({ projectId: 'p2', amountCents: 700, date: '2026-11-08' }), T, actor);
    const all = listEntries(T);
    expect(summarize(all).duplicates.length).toBeGreaterThan(0);
    expect(summarize(all, { projectId: 'p2' }).spentCents).toBe(700);
    expect(summarize(all, { from: '2026-11-05' }).spentCents).toBe(700);
    expect(filterEntries(all, { projectId: 'p1' })).toHaveLength(2);
  });

  it('CSV neutralises spreadsheet formulas and quotes commas', () => {
    createEntry(expense({ supplier: '=HYPERLINK("http://x")', description: 'a, "b"\nc' }), T, actor);
    const csv = entriesCsv(listEntries(T), (id) => id);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain('"a, ""b""\nc"');
    expect(itemsCsv(listEntries(T), (id) => id).split('\r\n')).toHaveLength(1); // header only, no items
  });
});

describe('operational expenses, penalties and supplier / payee names', () => {
  it('an operational expense (GENERAL) is valid, still needs a funding source, and cheques still need a project', () => {
    expect(validateEntry(expense({ projectId: 'GENERAL', category: 'OVERHEAD' }))).toEqual([]);
    expect(validateEntry(expense({ projectId: 'GENERAL', fundingSource: 'COMPANY_BANK' })).join(' ')).toMatch(/bank account/);
    expect(validateEntry(expense({ projectId: 'GENERAL', fundingSource: undefined as any })).join(' ')).toMatch(/funding source/);
    expect(validateEntry(income({ projectId: 'GENERAL' })).join(' ')).toMatch(/tied to a project/);
    expect(createEntry(expense({ projectId: 'GENERAL' }), T, actor).ok).toBe(true);
  });

  it('penalty is a category: accepted, centavo-exact, its own summary line, own filter value, in the CSV, old entries unchanged', () => {
    const old = createEntry(expense({ amountCents: 1000 }), T, actor); // an entry saved before PENALTY existed
    expect(old.ok).toBe(true);
    const a = createEntry(expense({ category: 'PENALTY', supplier: 'DPWH', description: 'Liquidated damages', amountCents: 123456, projectId: 'p1' }), T, actor);
    const b = createEntry(expense({ category: 'PENALTY', supplier: 'BIR', description: 'Late filing', amountCents: 33, projectId: 'GENERAL' }), T, actor);
    expect(a.ok && b.ok).toBe(true);
    const all = listEntries(T);
    const s = summarize(all);
    expect(s.penalty).toEqual({ cents: 123489, count: 2 });
    expect(s.byCategory.PENALTY).toBe(123489);
    expect(s.spentCents).toBe(1000 + 123489); // penalties are part of money spent
    expect(s.operational).toEqual({ spentCents: 33, count: 1, penaltyCents: 33 });
    expect(s.reconciliation.ok).toBe(true);
    expect(summarize(all, { projectId: 'GENERAL' }).spentCents).toBe(33);
    expect(summarize(all, { projectId: 'p1' }).penalty.cents).toBe(123456);
    expect(filterEntries(all, { projectId: 'GENERAL' }).length).toBe(1);
    const csv = entriesCsv(all, (id) => id);
    expect(csv).toMatch(/Penalty \(liquidated damages/);
    expect(csv).toContain('Operational expenses (not part of any project)');
    expect(csv).toContain('1234.56');
    expect(csv).toContain('0.33');
  });

  it('a voided penalty / operational expense leaves the totals', () => {
    const a = createEntry(expense({ category: 'PENALTY', amountCents: 500, projectId: 'GENERAL' }), T, actor);
    if (!a.ok) throw new Error('create failed');
    expect(voidEntry(T, a.value.id, 'wrong entry', actor).ok).toBe(true);
    const s = summarize(listEntries(T));
    expect(s.penalty.cents).toBe(0);
    expect(s.operational.spentCents).toBe(0);
  });

  it('supplier / payee is saved, editable, reusable (distinct, case-insensitive) and in the CSV', () => {
    const a = createEntry(expense({ supplier: '  Hikvision Phils ' }), T, actor);
    createEntry(expense({ supplier: 'hikvision  phils' }), T, actor);
    createEntry(expense({ supplier: 'BIR', category: 'PENALTY' }), T, actor);
    expect(distinctNames(listEntries(T).map((e) => (e.kind === 'EXPENSE' ? e.supplier : '')))).toEqual(['BIR', 'Hikvision Phils']);
    if (!a.ok) throw new Error('create failed');
    expect((getEntry(T, a.value.id) as ExpenseEntry).supplier).toBe('Hikvision Phils');
    const edited = updateEntry(T, a.value.id, { ...(a.value as any), supplier: 'Dahua Technology' }, actor);
    expect(edited.ok && (edited.value as ExpenseEntry).supplier).toBe('Dahua Technology');
    expect(entriesCsv(listEntries(T), (id) => id)).toContain('Dahua Technology');
  });

  it('supports creating, listing, deleting, and using custom expense categories', () => {
    expect(getCustomCategories(T)).toEqual([]);
    const fuel = saveCustomCategory(T, 'Fuel & Gasoline');
    expect(fuel).toBeTruthy();
    expect(fuel?.label).toBe('Fuel & Gasoline');
    expect(fuel?.id).toBe('FUEL___GASOLINE');
    expect(getCustomCategories(T).length).toBe(1);

    const safety = saveCustomCategory(T, 'Safety & PPE');
    expect(safety?.label).toBe('Safety & PPE');
    expect(getCustomCategories(T).length).toBe(2);

    // Saving duplicate returns existing
    const dup = saveCustomCategory(T, 'fuel & gasoline');
    expect(dup?.id).toBe('FUEL___GASOLINE');
    expect(getCustomCategories(T).length).toBe(2);

    // Resolves labels accurately
    expect(getCategoryLabel('MATERIALS')).toBe('Materials & supplies');
    expect(getCategoryLabel('FUEL___GASOLINE', getCustomCategories(T))).toBe('Fuel & Gasoline');
    expect(getCategoryLabel('UNKNOWN_CATEGORY')).toBe('UNKNOWN_CATEGORY');

    // Create an expense with the custom category
    const exp = expense({ category: fuel!.id, description: 'Diesel fuel for generator', amountCents: 250000 });
    expect(validateEntry(exp)).toEqual([]);
    const saved = createEntry(exp, T, actor);
    expect(saved.ok).toBe(true);

    const s = summarize(listEntries(T));
    expect(s.byCategory[fuel!.id]).toBe(250000);

    // Editing / updating custom category label
    const updated = updateCustomCategory(T, fuel!.id, 'Fuel, Gasoline & Diesel');
    expect(updated).toBeTruthy();
    expect(updated?.label).toBe('Fuel, Gasoline & Diesel');
    expect(getCustomCategories(T)[0].label).toBe('Fuel, Gasoline & Diesel');
    expect(getCategoryLabel(fuel!.id, getCustomCategories(T))).toBe('Fuel, Gasoline & Diesel');

    // Standard category overrides (renaming standard categories)
    expect(getCategoryOverrides(T)).toEqual({});
    saveCategoryOverride(T, 'MATERIALS', 'Hardware & Construction Materials');
    const overrides = getCategoryOverrides(T);
    expect(overrides['MATERIALS']).toBe('Hardware & Construction Materials');
    expect(getCategoryLabel('MATERIALS', [], overrides)).toBe('Hardware & Construction Materials');

    // Reset standard category override
    resetCategoryOverride(T, 'MATERIALS');
    expect(getCategoryOverrides(T)['MATERIALS']).toBeUndefined();
    expect(getCategoryLabel('MATERIALS')).toBe('Materials & supplies');

    // Hiding and restoring categories
    expect(getHiddenCategories(T)).toEqual([]);
    setCategoryHidden(T, 'LOGISTICS', true);
    expect(getHiddenCategories(T)).toContain('LOGISTICS');
    setCategoryHidden(T, 'LOGISTICS', false);
    expect(getHiddenCategories(T)).not.toContain('LOGISTICS');

    // Deletion
    deleteCustomCategory(T, safety!.id);
    expect(getCustomCategories(T).length).toBe(1);
    expect(getCustomCategories(T)[0].id).toBe(fuel!.id);
  });
});

describe('flushAllLedgerEntries: clean and wipe all income and expense data', () => {
  it('flushes all ledger entries, budgets, and resets ledger to an empty clean state', async () => {
    // Populate entries and budgets
    createEntry(expense({ amountCents: 50000, description: 'Test expense 1' }), T, actor);
    createEntry(expense({ amountCents: 150000, description: 'Test expense 2' }), T, actor);
    createEntry(income({ amountCents: 1000000, chequeNo: 'CHQ-101' }), T, actor);
    saveBudget(T, 'proj-1', { contractCents: 2000000, budgetCents: 1800000 });

    expect(listEntries(T)).toHaveLength(3);
    expect(getBudget(T, 'proj-1')).not.toBeNull();

    // Flush synchronously
    const res = flushAllLedgerEntriesSync(T);
    expect(res.deletedCount).toBeGreaterThanOrEqual(4); // 3 entries + 1 budget

    // Verify completely empty
    expect(listEntries(T)).toEqual([]);
    expect(getBudget(T, 'proj-1')).toBeNull();

    // Verify async flush also completes cleanly
    createEntry(expense({ amountCents: 25000, description: 'New after clean' }), T, actor);
    expect(listEntries(T)).toHaveLength(1);
    const asyncRes = await flushAllLedgerEntries(T);
    expect(asyncRes.deletedCount).toBeGreaterThanOrEqual(1);
    expect(listEntries(T)).toEqual([]);
  });
});

describe('beginning balances vs cheques: separation and VAT isolation', () => {
  it('correctly classifies beginning balance, transfer, and real project cheques', () => {
    const bal1 = income({
      projectId: GENERAL_PROJECT,
      incomeType: 'BEGINNING_BALANCE',
      payer: 'Company Cash on Hand',
      description: 'Initial starting balance - cash on hand',
      amountCents: 100000000,
    });
    const bal2 = income({
      projectId: GENERAL_PROJECT,
      payer: 'Cash on Hand',
      chequeNo: 'CASH-ON-HAND',
      description: 'Starting balance',
      amountCents: 50000000,
    });
    const chq = income({
      projectId: 'proj-1',
      payer: 'LGU Los Baños',
      chequeNo: '0049219',
      description: 'Progress Billing 1',
      amountCents: 269094063,
    });
    const xfer = income({
      projectId: GENERAL_PROJECT,
      incomeType: 'TRANSFER',
      payer: 'Internal Transfer',
      description: 'Internal fund transfer from Bank to GCash',
      amountCents: 5000000,
    });

    expect(isBeginningBalanceEntry(bal1 as any)).toBe(true);
    expect(isRealChequeEntry(bal1 as any)).toBe(false);

    expect(isBeginningBalanceEntry(bal2 as any)).toBe(true);
    expect(isRealChequeEntry(bal2 as any)).toBe(false);

    expect(isRealChequeEntry(chq as any)).toBe(true);
    expect(isBeginningBalanceEntry(chq as any)).toBe(false);

    expect(isTransferEntry(xfer as any)).toBe(true);
    expect(isRealChequeEntry(xfer as any)).toBe(false);
  });

  it('summarize separates chequesReceivedCents and beginningBalanceCents without polluting cheque counts or VAT', () => {
    const bal = income({
      projectId: GENERAL_PROJECT,
      incomeType: 'BEGINNING_BALANCE',
      payer: 'Owner Capital',
      paymentMethod: 'CASH',
      description: 'Initial capital contribution',
      amountCents: 100000000, // ₱1,000,000.00
      status: 'CLEARED',
      depositDate: '2026-11-05',
    });
    const chq = income({
      projectId: 'proj-1',
      incomeType: 'CHEQUE',
      payer: 'Procuring Entity',
      description: 'Cheque 1',
      amountCents: 200000000, // ₱2,000,000.00
      grossCents: 200000000,
      status: 'CLEARED',
      depositAccount: 'LBP Account 1234',
      depositDate: '2026-11-06',
    });

    const balRes = createEntry(bal, T, actor);
    expect(balRes.ok).toBe(true);
    const chqRes = createEntry(chq, T, actor);
    expect(chqRes.ok).toBe(true);

    const s = summarize(listEntries(T));
    expect(s.counts.cheques).toBe(1);
    expect(s.counts.beginningBalances).toBe(1);
    expect(s.chequesReceivedCents).toBe(200000000);
    expect(s.beginningBalanceCents).toBe(100000000);
    expect(s.incomeReceivedCents).toBe(300000000);
    expect(s.reconciliation.ok).toBe(true);
  });
});

