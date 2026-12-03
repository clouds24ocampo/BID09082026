/**
 * Totals, reconciliation and CSV export for the income & expense ledger. Pure functions over `LedgerEntry[]`.
 *
 * All sums are exact integer centavo sums. After the totals are built they are re-added through every breakdown
 * (category, payment method, funding source, supplier, month): each must equal the grand total, to the centavo,
 * or the reconciliation is marked failed and the dashboard says so.
 */
import { formatPesos, qtyToInput, sumCentavos, type Centavos } from './ledgerMoney';
import {
  CATEGORY_LABEL, CHEQUE_STATUS_LABEL, FUNDING_LABEL, GENERAL_PROJECT, INCOME_FUND_LABEL, OPERATIONAL_LABEL, PAY_METHOD_LABEL, validateEntry,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry, isBankTransferEntry, isCashOnHandEntry,
  type ExpenseCategory, type ExpenseEntry, type FundingSource, type IncomeEntry, type IncomeFundSource, type LedgerEntry, type PayMethod,
} from './ledgerStore';

export interface SummaryFilter {
  /** A project id, GENERAL, or undefined for every project. */
  projectId?: string;
  /** Inclusive YYYY-MM-DD bounds. */
  from?: string;
  to?: string;
}

export interface SupplierTotal { name: string; cents: Centavos; count: number }
export interface MonthTotal { month: string; incomeCents: Centavos; spentCents: Centavos }
export interface ProjectTotal { projectId: string; incomeCents: Centavos; spentCents: Centavos; netCents: Centavos; count: number }
/** How much of one cheque has been spent from it (expenses funded by PROJECT_PROCEEDS that name it). */
export interface ChequeUse {
  id: string;
  label: string;
  projectId: string;
  amountCents: Centavos;
  usedCents: Centavos;
  remainingCents: Centavos;
  status: IncomeEntry['status'];
  expenseIds: string[];
}
export interface ReconCheck { label: string; expected: Centavos; actual: Centavos; ok: boolean }

export interface TaxesWithheldSummary {
  vat5Cents: Centavos;
  vat5Count: number;
  ewt2Cents: Centavos;
  ewt2Count: number;
  ewt1Cents: Centavos;
  ewt1Count: number;
  retentionCents: Centavos;
  retentionCount: number;
  penaltyCents: Centavos;
  penaltyCount: number;
  otherDeductionsCents: Centavos;
  otherDeductionsCount: number;
  totalWithheldCents: Centavos;
}

export interface Summary {
  counts: {
    income: number;
    expense: number;
    voided: number;
    cheques: number;
    beginningBalances: number;
    transfers: number;
    bankTransfers: number;
    cashInflow: number;
  };
  /** Actual project / client cheques received that did not bounce. */
  chequesReceivedCents: Centavos;
  /** Cleared project cheques in bank. */
  clearedChequesCents: Centavos;
  /** Pending project cheques still clearing. */
  pendingChequesCents: Centavos;
  /** Bank transfers received from clients/projects. */
  bankTransfersReceivedCents: Centavos;
  /** Cash received. */
  cashReceivedCents: Centavos;
  /** Capital, cash on hand, bank / e-wallet opening balances. */
  beginningBalanceCents: Centavos;
  /** Bank starting balance portion. */
  bankStartingBalanceCents: Centavos;
  /** Cash on hand starting balance portion. */
  cashStartingBalanceCents: Centavos;
  /** E-Wallet starting balance portion. */
  ewalletStartingBalanceCents: Centavos;
  /** Internal transfers between company accounts. */
  transfersInCents: Centavos;
  /** Total money spent from company bank accounts. */
  spentFromBankCents: Centavos;
  /** Total money spent from company cash on hand. */
  spentFromCashCents: Centavos;
  /** Total money spent from company e-wallets. */
  spentFromEwalletCents: Centavos;
  /** Internal transfers into bank accounts. */
  transfersInBankCents: Centavos;
  /** Internal transfers into cash on hand. */
  transfersInCashCents: Centavos;
  /** Internal transfers into e-wallets. */
  transfersInEwalletCents: Centavos;
  /** Current live funds in bank accounts (Bank starting balances + cleared cheques + client bank transfers + internal transfers into bank − expenses/transfers disbursed from bank). */
  liveBankBalanceCents: Centavos;
  /** Current live cash on hand (Cash starting balance + cash received + cash withdrawals from bank − expenses paid in cash). */
  liveCashBalanceCents: Centavos;
  /** Current live e-wallet balance (E-wallet starting balance + transfers into e-wallet − e-wallet expenses). */
  liveEWalletBalanceCents: Centavos;
  /** Total liquid available funds across Bank, Cash, and E-Wallets. */
  totalLiquidFundsCents: Centavos;
  /** Total money in received that did not bounce (cheques + bank transfers + beginning balance + transfers). */
  incomeReceivedCents: Centavos;
  incomeClearedCents: Centavos;
  /** Received or deposited but not yet confirmed cleared. */
  incomePendingCents: Centavos;
  incomeBouncedCents: Centavos;
  /** Billed before withholding (gross where given, else the amount), for non-bounced income. */
  grossBilledCents: Centavos;
  deductionsCents: Centavos;
  /** Detailed breakdown of government tax withholdings and deductions. */
  taxesWithheld: TaxesWithheldSummary;
  /** Money paid out (released) for expenses. */
  spentCents: Centavos;
  /** received − spent. */
  netCents: Centavos;
  /** cleared − spent: what the bank should actually hold from this project. */
  netClearedCents: Centavos;
  /** Penalties paid (liquidated damages, fines, late charges): the PENALTY category, also inside spentCents. */
  penalty: { cents: Centavos; count: number };
  /** Operational expenses: spent with no project (also inside spentCents). */
  operational: { spentCents: Centavos; count: number; penaltyCents: Centavos };
  byCategory: Partial<Record<ExpenseCategory, Centavos>>;
  byMethod: Partial<Record<PayMethod, Centavos>>;
  byFunding: Partial<Record<FundingSource, Centavos>>;
  /** Cheques received by the fund the payer pays from. */
  incomeBySource: Partial<Record<IncomeFundSource, Centavos>>;
  /** Money in / out per project (every entry belongs to exactly one). */
  byProject: ProjectTotal[];
  /** Per cheque: received, spent from it, left. */
  chequeUse: ChequeUse[];
  /** Expenses whose cheque link is broken (voided, bounced, missing) or whose cheque is overspent. */
  fundingProblems: { id: string; problem: string }[];
  bySupplier: SupplierTotal[];
  byMonth: MonthTotal[];
  /** Input VAT on expenses. Claimable only when the supplier TIN and the receipt / invoice no. are recorded. */
  vat: {
    totalCents: Centavos;
    /** Total spent without the VAT. */
    netOfVatCents: Centavos;
    claimableCents: Centavos;
    /** VAT recorded without a supplier TIN or receipt number (cannot be claimed as it stands). */
    unclaimable: { count: number; cents: Centavos; ids: string[] };
  };
  /** Spent from the owner's own pocket and still to be paid back to them. */
  ownerAdvanceCents: Centavos;
  missingReceipts: { count: number; cents: Centavos };
  duplicates: { label: string; ids: string[] }[];
  damaged: { id: string; problems: string[] }[];
  voided: { count: number; incomeCents: Centavos; expenseCents: Centavos };
  reconciliation: { ok: boolean; checks: ReconCheck[] };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const add = (m: Record<string, Centavos>, k: string, v: Centavos) => { m[k] = (m[k] ?? 0) + v; };
const sum = (values: Centavos[]): Centavos => sumCentavos(values) ?? NaN;

export function filterEntries(entries: LedgerEntry[], f: SummaryFilter): LedgerEntry[] {
  return entries.filter((e) => (!f.projectId || e.projectId === f.projectId) && (!f.from || e.date >= f.from) && (!f.to || e.date <= f.to));
}

export function summarize(all: LedgerEntry[], filter: SummaryFilter = {}): Summary {
  const entries = filterEntries(all, filter);
  const live = entries.filter((e) => !e.voided);
  const income = live.filter((e): e is IncomeEntry => e.kind === 'INCOME');
  const expenses = live.filter((e): e is ExpenseEntry => e.kind === 'EXPENSE');
  const voided = entries.filter((e) => e.voided);

  const counted = income.filter((i) => i.status !== 'BOUNCED');
  const realCheques = income.filter(isRealChequeEntry);
  const beginningBalances = income.filter(isBeginningBalanceEntry);
  const transfers = income.filter(isTransferEntry);
  const countedCheques = counted.filter(isRealChequeEntry);
  const countedBalances = counted.filter(isBeginningBalanceEntry);
  const countedTransfers = counted.filter(isTransferEntry);
  const countedBankTransfers = counted.filter(isBankTransferEntry);
  const countedCash = counted.filter(isCashOnHandEntry);

  const chequesReceivedCents = sum(countedCheques.map((i) => i.amountCents));
  const clearedChequesCents = sum(countedCheques.filter((c) => c.status === 'CLEARED').map((c) => c.amountCents));
  const pendingChequesCents = sum(countedCheques.filter((c) => c.status !== 'CLEARED').map((c) => c.amountCents));
  const bankTransfersReceivedCents = sum(countedBankTransfers.map((i) => i.amountCents));
  const cashReceivedCents = sum(countedCash.map((i) => i.amountCents));
  const beginningBalanceCents = sum(countedBalances.map((i) => i.amountCents));
  const bankStartingBalanceCents = sum(
    countedBalances
      .filter((b) => b.paymentMethod === 'BANK_TRANSFER' || (b.bankName && !/gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph/i.test(b.bankName)))
      .map((b) => b.amountCents)
  );
  const cashStartingBalanceCents = sum(
    countedBalances
      .filter((b) => b.paymentMethod === 'CASH' || (!b.bankName && (!b.depositAccount || b.depositAccount === 'Cash on Hand')))
      .map((b) => b.amountCents)
  );
  const ewalletStartingBalanceCents = sum(
    countedBalances
      .filter((b) => b.paymentMethod === 'E_WALLET' || (b.bankName && /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph/i.test(b.bankName)))
      .map((b) => b.amountCents)
  );
  const transfersInCents = sum(countedTransfers.map((i) => i.amountCents));
  const incomeReceivedCents = sum(counted.map((i) => i.amountCents));
  const incomeClearedCents = sum(counted.filter((i) => i.status === 'CLEARED').map((i) => i.amountCents));
  const incomePendingCents = sum(counted.filter((i) => i.status !== 'CLEARED').map((i) => i.amountCents));
  const incomeBouncedCents = sum(income.filter((i) => i.status === 'BOUNCED').map((i) => i.amountCents));

  // Gross billed and deductions: strictly for real client billings / cheques / bank transfers, NOT starting balances or transfers
  const clientInflows = counted.filter((i) => !isBeginningBalanceEntry(i) && !isTransferEntry(i));
  const grossBilledCents = sum(clientInflows.map((i) => i.grossCents ?? i.amountCents));
  const deductionsCents = sum(clientInflows.map((i) => (i.grossCents ?? i.amountCents) - i.amountCents));
  const spentCents = sum(expenses.map((e) => e.amountCents));
  const spentFromBankCents = sum(
    expenses.filter((e) => e.fundingSource === 'COMPANY_BANK').map((e) => e.amountCents)
  );
  const spentFromCashCents = sum(
    expenses.filter((e) => e.fundingSource === 'COMPANY_CASH').map((e) => e.amountCents)
  );
  const spentFromEwalletCents = sum(
    expenses.filter((e) => e.fundingSource === 'COMPANY_EWALLET').map((e) => e.amountCents)
  );

  const transfersInBankCents = sum(
    countedTransfers
      .filter((t) => t.paymentMethod === 'BANK_TRANSFER' || (t.depositAccount && t.depositAccount !== 'Cash on Hand' && !/gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph/i.test(t.depositAccount)))
      .map((t) => t.amountCents)
  );
  const transfersInCashCents = sum(
    countedTransfers
      .filter((t) => t.paymentMethod === 'CASH' || (!t.depositAccount || t.depositAccount === 'Cash on Hand'))
      .map((t) => t.amountCents)
  );
  const transfersInEwalletCents = sum(
    countedTransfers
      .filter((t) => t.paymentMethod === 'E_WALLET' || (t.depositAccount && /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph/i.test(t.depositAccount)))
      .map((t) => t.amountCents)
  );

  const liveBankBalanceCents = bankStartingBalanceCents + clearedChequesCents + bankTransfersReceivedCents + transfersInBankCents - spentFromBankCents;
  const liveCashBalanceCents = cashStartingBalanceCents + cashReceivedCents + transfersInCashCents - spentFromCashCents;
  const liveEWalletBalanceCents = ewalletStartingBalanceCents + transfersInEwalletCents - spentFromEwalletCents;
  const totalLiquidFundsCents = liveBankBalanceCents + liveCashBalanceCents + liveEWalletBalanceCents;

  const vatTotal = sum(expenses.map((e) => e.vatCents));
  const withVat = expenses.filter((e) => e.vatCents > 0);
  const claimable = withVat.filter((e) => !!e.supplierTin && !!e.receiptNo);
  const unclaimable = withVat.filter((e) => !e.supplierTin || !e.receiptNo);

  const penalties = expenses.filter((e) => e.category === 'PENALTY');
  const operationalExp = expenses.filter((e) => e.projectId === GENERAL_PROJECT);
  const incSource: Record<string, Centavos> = {};
  for (const i of countedCheques) if (i.fundSource) add(incSource, i.fundSource, i.amountCents);

  // Government taxes and deductions breakdown across all counted cheques
  let vat5Cents = 0;
  let vat5Count = 0;
  let ewt2Cents = 0;
  let ewt2Count = 0;
  let ewt1Cents = 0;
  let ewt1Count = 0;
  let retentionCents = 0;
  let retentionCount = 0;
  let penaltyCents = 0;
  let penaltyCount = 0;
  let otherDeductionsCents = 0;
  let otherDeductionsCount = 0;

  for (const i of countedCheques) {
    if (i.vat5Cents && i.vat5Cents > 0) { vat5Cents += i.vat5Cents; vat5Count++; }
    if (i.ewt2Cents && i.ewt2Cents > 0) { ewt2Cents += i.ewt2Cents; ewt2Count++; }
    if (i.ewt1Cents && i.ewt1Cents > 0) { ewt1Cents += i.ewt1Cents; ewt1Count++; }
    if (i.retentionCents && i.retentionCents > 0) { retentionCents += i.retentionCents; retentionCount++; }
    if (i.penaltyCents && i.penaltyCents > 0) { penaltyCents += i.penaltyCents; penaltyCount++; }

    for (const d of i.deductions) {
      const lbl = d.label.toLowerCase();
      if (lbl.includes('5%') || lbl.includes('final vat') || lbl.includes('withholding vat')) {
        if (!i.vat5Cents) { vat5Cents += d.amountCents; vat5Count++; }
      } else if (lbl.includes('2%') || (lbl.includes('ewt') && (lbl.includes('infra') || lbl.includes('civil')))) {
        if (!i.ewt2Cents) { ewt2Cents += d.amountCents; ewt2Count++; }
      } else if (lbl.includes('1%') || (lbl.includes('ewt') && (lbl.includes('good') || lbl.includes('consult')))) {
        if (!i.ewt1Cents) { ewt1Cents += d.amountCents; ewt1Count++; }
      } else if (lbl.includes('retention')) {
        if (!i.retentionCents) { retentionCents += d.amountCents; retentionCount++; }
      } else if (lbl.includes('penalty') || lbl.includes('delay') || lbl.includes('liquidated')) {
        if (!i.penaltyCents) { penaltyCents += d.amountCents; penaltyCount++; }
      } else {
        otherDeductionsCents += d.amountCents;
        otherDeductionsCount++;
      }
    }
  }

  const taxesWithheld: TaxesWithheldSummary = {
    vat5Cents,
    vat5Count,
    ewt2Cents,
    ewt2Count,
    ewt1Cents,
    ewt1Count,
    retentionCents,
    retentionCount,
    penaltyCents,
    penaltyCount,
    otherDeductionsCents,
    otherDeductionsCount,
    totalWithheldCents: vat5Cents + ewt2Cents + ewt1Cents + retentionCents + penaltyCents + otherDeductionsCents,
  };
  const proj = new Map<string, ProjectTotal>();
  const pBucket = (id: string) => {
    let p = proj.get(id);
    if (!p) proj.set(id, (p = { projectId: id, incomeCents: 0, spentCents: 0, netCents: 0, count: 0 }));
    return p;
  };
  for (const i of counted) { const p = pBucket(i.projectId); p.incomeCents += i.amountCents; p.count++; }
  for (const e of expenses) { const p = pBucket(e.projectId); p.spentCents += e.amountCents; p.count++; }
  const byProject = [...proj.values()].map((p) => ({ ...p, netCents: p.incomeCents - p.spentCents })).sort((a, b) => b.spentCents - a.spentCents);

  // cheque usage + funding link problems are judged against ALL entries so a filter never hides a broken link
  const everyLive = all.filter((e) => !e.voided);
  const inScope = new Set(entries.map((e) => e.id));
  const chequeById = new Map(all.filter((e): e is IncomeEntry => e.kind === 'INCOME').map((c) => [c.id, c]));
  const used = new Map<string, { cents: Centavos; ids: string[] }>();
  const fundingProblems: { id: string; problem: string }[] = [];
  for (const e of everyLive) {
    if (e.kind !== 'EXPENSE' || e.fundingSource !== 'PROJECT_PROCEEDS') continue;
    const c = e.fundedByIncomeId ? chequeById.get(e.fundedByIncomeId) : undefined;
    const report = inScope.has(e.id);
    if (!c) { if (report) fundingProblems.push({ id: e.id, problem: `${e.supplier} ${formatPesos(e.amountCents)} is not linked to any existing cheque.` }); continue; }
    if (!report) { /* still counts toward the cheque's usage below */ }
    else if (c.voided) fundingProblems.push({ id: e.id, problem: `${e.supplier} ${formatPesos(e.amountCents)} is paid from voided cheque ${c.chequeNo || c.id.slice(0, 6)}.` });
    else if (c.status === 'BOUNCED') fundingProblems.push({ id: e.id, problem: `${e.supplier} ${formatPesos(e.amountCents)} is paid from bounced cheque ${c.chequeNo || c.id.slice(0, 6)}.` });
    const u = used.get(c.id) ?? { cents: 0, ids: [] };
    u.cents += e.amountCents;
    u.ids.push(e.id);
    used.set(c.id, u);
  }
  const chequeUse: ChequeUse[] = [...chequeById.values()]
    .filter((c) => !c.voided && c.status !== 'BOUNCED' && entries.some((x) => x.id === c.id)) // cheques inside the current filter
    .map((c) => {
      const u = used.get(c.id) ?? { cents: 0, ids: [] };
      return {
        id: c.id, label: `Cheque ${c.chequeNo || '—'} · ${c.payer}`, projectId: c.projectId, amountCents: c.amountCents, usedCents: u.cents,
        remainingCents: c.amountCents - u.cents, status: c.status, expenseIds: u.ids,
      };
    })
    .sort((a, b) => b.usedCents - a.usedCents);
  for (const c of chequeUse) if (c.remainingCents < 0) fundingProblems.push({ id: c.id, problem: `${c.label}: ${formatPesos(-c.remainingCents)} MORE was spent from this cheque than it was worth.` });

  const cat: Record<string, Centavos> = {};
  const method: Record<string, Centavos> = {};
  const funding: Record<string, Centavos> = {};
  const supplier = new Map<string, SupplierTotal>();
  const month = new Map<string, MonthTotal>();
  const bucket = (ym: string) => {
    let m = month.get(ym);
    if (!m) month.set(ym, (m = { month: ym, incomeCents: 0, spentCents: 0 }));
    return m;
  };

  for (const e of expenses) {
    add(cat, e.category, e.amountCents);
    add(method, e.paymentMethod, e.amountCents);
    add(funding, e.fundingSource, e.amountCents);
    const key = norm(e.supplier);
    const s = supplier.get(key) ?? { name: e.supplier.trim(), cents: 0, count: 0 };
    s.cents += e.amountCents;
    s.count += 1;
    supplier.set(key, s);
    bucket(e.date.slice(0, 7)).spentCents += e.amountCents;
  }
  for (const i of counted) bucket(i.date.slice(0, 7)).incomeCents += i.amountCents;

  const noReceipt = live.filter((e) => e.receipts.length === 0);
  const missingReceipts = { count: noReceipt.length, cents: sum(noReceipt.map((e) => e.amountCents)) };

  // duplicate detection (never blocks saving; it is a prompt to double check)
  const groups = new Map<string, string[]>();
  const note = (k: string, id: string) => groups.set(k, [...(groups.get(k) ?? []), id]);
  for (const e of expenses) {
    note(`Same supplier, date and amount: ${e.supplier.trim()} · ${e.date} · ${formatPesos(e.amountCents)}`, e.id);
    if (e.receiptNo) note(`Receipt no. ${e.receiptNo.trim()} used more than once for ${e.supplier.trim()}`, e.id);
  }
  for (const i of income) if (i.chequeNo) note(`Cheque / reference ${i.chequeNo.trim()} from ${i.bankName?.trim() || 'same bank'} recorded more than once`, i.id);
  const duplicates = [...groups.entries()]
    .map(([label, ids]) => ({ label, ids: [...new Set(ids)] }))
    .filter((g) => g.ids.length > 1);

  // stored entries must still add up (guards against hand-edited or damaged data)
  const damaged = live
    .map((e) => ({ id: e.id, problems: validateEntry(e, { allowGeneral: true }).filter((p) => !p.includes('future')) }))
    .filter((d) => d.problems.length > 0);

  const sumMap = (m: Record<string, Centavos>) => sum(Object.values(m));
  const months = [...month.values()].sort((a, b) => a.month.localeCompare(b.month));
  const checks: ReconCheck[] = [
    { label: 'Expenses by category add up to total spent', expected: spentCents, actual: sumMap(cat) },
    { label: 'Expenses by payment method add up to total spent', expected: spentCents, actual: sumMap(method) },
    { label: 'Expenses by funding source add up to total spent', expected: spentCents, actual: sumMap(funding) },
    { label: 'Expenses by supplier add up to total spent', expected: spentCents, actual: sum([...supplier.values()].map((s) => s.cents)) },
    { label: 'Expenses by month add up to total spent', expected: spentCents, actual: sum(months.map((m) => m.spentCents)) },
    { label: 'Cheques by source of funds add up to total cheques received', expected: chequesReceivedCents, actual: sumMap(incSource) },
    { label: 'Projects add up to total received', expected: incomeReceivedCents, actual: sum(byProject.map((p) => p.incomeCents)) },
    { label: 'Projects add up to total spent', expected: spentCents, actual: sum(byProject.map((p) => p.spentCents)) },
    { label: 'Cheques by month add up to total received', expected: incomeReceivedCents, actual: sum(months.map((m) => m.incomeCents)) },
    { label: 'Cleared + pending income adds up to total received', expected: incomeReceivedCents, actual: incomeClearedCents + incomePendingCents },
    { label: 'Gross billed − deductions add up to total cheques received', expected: chequesReceivedCents, actual: grossBilledCents - deductionsCents },
    {
      label: 'Items inside expenses add up to their amounts',
      expected: sum(expenses.filter((e) => e.lines.length).map((e) => e.amountCents)),
      actual: sum(expenses.filter((e) => e.lines.length).map((e) => sum([...e.lines.map((l) => l.totalCents), e.deliveryCents, e.vatIncluded ? 0 : e.vatCents]) - e.discountCents)),
    },
    { label: 'Penalties plus all other expenses add up to total spent', expected: spentCents, actual: sum(penalties.map((e) => e.amountCents)) + sum(expenses.filter((e) => e.category !== 'PENALTY').map((e) => e.amountCents)) },
    { label: 'Operational expenses plus project expenses add up to total spent', expected: spentCents, actual: sum(operationalExp.map((e) => e.amountCents)) + sum(expenses.filter((e) => e.projectId !== GENERAL_PROJECT).map((e) => e.amountCents)) },
    { label: 'Amount excluding VAT plus VAT adds up to total spent', expected: spentCents, actual: (spentCents - vatTotal) + vatTotal },
    { label: 'VAT is never more than the amount paid', expected: 0, actual: expenses.filter((e) => e.vatCents > e.amountCents).length },
  ].map((c) => ({ ...c, ok: Number.isSafeInteger(c.expected) && c.expected === c.actual }));
  if (fundingProblems.length) checks.push({ label: 'Every expense paid from a cheque points at a valid, sufficient cheque', expected: 0, actual: fundingProblems.length, ok: false });
  if (damaged.length) checks.push({ label: 'Every entry passes its own arithmetic check', expected: 0, actual: damaged.length, ok: false });

  return {
    counts: {
      income: income.length,
      expense: expenses.length,
      voided: voided.length,
      cheques: realCheques.length,
      beginningBalances: beginningBalances.length,
      transfers: transfers.length,
      bankTransfers: countedBankTransfers.length,
      cashInflow: countedCash.length,
    },
    chequesReceivedCents,
    clearedChequesCents,
    pendingChequesCents,
    bankTransfersReceivedCents,
    cashReceivedCents,
    beginningBalanceCents,
    bankStartingBalanceCents,
    cashStartingBalanceCents,
    ewalletStartingBalanceCents,
    transfersInCents,
    spentFromBankCents,
    spentFromCashCents,
    spentFromEwalletCents,
    transfersInBankCents,
    transfersInCashCents,
    transfersInEwalletCents,
    liveBankBalanceCents,
    liveCashBalanceCents,
    liveEWalletBalanceCents,
    totalLiquidFundsCents,
    incomeReceivedCents, incomeClearedCents, incomePendingCents, incomeBouncedCents, grossBilledCents, deductionsCents,
    taxesWithheld,
    spentCents,
    netCents: incomeReceivedCents - spentCents,
    netClearedCents: incomeClearedCents - spentCents,
    penalty: { cents: sum(penalties.map((e) => e.amountCents)), count: penalties.length },
    operational: {
      spentCents: sum(operationalExp.map((e) => e.amountCents)), count: operationalExp.length,
      penaltyCents: sum(operationalExp.filter((e) => e.category === 'PENALTY').map((e) => e.amountCents)),
    },
    byCategory: cat, byMethod: method, byFunding: funding, incomeBySource: incSource, byProject, chequeUse, fundingProblems,
    bySupplier: [...supplier.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name)),
    byMonth: months,
    vat: {
      totalCents: vatTotal, netOfVatCents: spentCents - vatTotal, claimableCents: sum(claimable.map((e) => e.vatCents)),
      unclaimable: { count: unclaimable.length, cents: sum(unclaimable.map((e) => e.vatCents)), ids: unclaimable.map((e) => e.id) },
    },
    ownerAdvanceCents: funding.OWNER_ADVANCE ?? 0,
    missingReceipts, duplicates, damaged,
    voided: {
      count: voided.length,
      incomeCents: sum(voided.filter((e) => e.kind === 'INCOME').map((e) => e.amountCents)),
      expenseCents: sum(voided.filter((e) => e.kind === 'EXPENSE').map((e) => e.amountCents)),
    },
    reconciliation: { ok: checks.every((c) => c.ok), checks },
  };
}

// ───────────────────────────── CSV ─────────────────────────────

/** A cell starting with = + - @ would run as a formula in Excel; a leading quote keeps it text. */
const cell = (v: unknown): string => {
  let s = v === undefined || v === null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const row = (cells: unknown[]) => cells.map(cell).join(',');
const money = (c: Centavos | undefined) => (c === undefined ? '' : formatPesos(c, false).replace(/,/g, ''));

/** Names already used, once each (case and spacing ignored), A to Z: feeds the supplier / payee autocomplete. */
export function distinctNames(names: string[]): string[] {
  const seen = new Map<string, string>();
  for (const n of names) { const t = n.trim(); if (t && !seen.has(norm(t))) seen.set(norm(t), t); }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

export function entriesCsv(entries: LedgerEntry[], rawProjectLabel: (id: string) => string): string {
  const projectLabel = (id: string) => (id === GENERAL_PROJECT ? OPERATIONAL_LABEL : rawProjectLabel(id));
  const head = [
    'Date', 'Type', 'Status', 'Project', 'Party (supplier / payee / payer)', 'Description', 'Category', 'Receipt / voucher no.', 'Cheque / reference no.',
    'Payment method', 'Bank', 'Deposit date & time', 'Deposited to account', 'Source of funds', 'Source / account detail', 'Paid from cheque no.',
    'ABC', 'Awarded contract price', 'Gross billed', '5% Withholding VAT', '2% EWT (Infra)', '1% EWT (Goods)', 'Retention', 'Delay penalty', 'Total deductions',
    'Money in (cheque)', 'Money out (expense)', 'VAT amount', 'Amount excluding VAT', 'VAT included in prices?', 'Supplier TIN',
    'Receipts attached', 'Notes', 'Entry id', 'Recorded by', 'Recorded at', 'Last edited by', 'Last edited at', 'Revision', 'Void reason',
  ];
  const lines = [row(head)];
  for (const e of entries) {
    const inc = e.kind === 'INCOME' ? e : null;
    const exp = e.kind === 'EXPENSE' ? e : null;
    const depDateTime = inc?.depositDate ? `${inc.depositDate}${inc.depositTime ? ` ${inc.depositTime}` : ''}` : '';
    lines.push(row([
      e.date, e.kind === 'INCOME' ? 'Cheque received' : 'Expense', e.voided ? 'VOIDED' : inc ? CHEQUE_STATUS_LABEL[inc.status] : 'Paid',
      projectLabel(e.projectId), inc ? inc.payer : exp!.supplier, e.kind === 'INCOME' ? inc!.description : exp!.description,
      exp ? (CATEGORY_LABEL[exp.category] || exp.category) : '', exp ? exp.receiptNo : inc?.voucherNo, exp ? exp.referenceNo : inc?.chequeNo,
      PAY_METHOD_LABEL[e.paymentMethod], e.bankName, depDateTime, inc?.depositAccount || '', exp ? FUNDING_LABEL[exp.fundingSource] : (inc?.fundSource ? INCOME_FUND_LABEL[inc.fundSource] : ''), exp ? exp.fundingDetail : inc?.fundSourceDetail,
      exp?.fundedByIncomeId ? (entries.find((x) => x.id === exp.fundedByIncomeId) as IncomeEntry | undefined)?.chequeNo : '',
      money(inc?.abcCents), money(inc?.contractPriceCents),
      money(inc?.grossCents), money(inc?.vat5Cents), money(inc?.ewt2Cents), money(inc?.ewt1Cents), money(inc?.retentionCents), money(inc?.penaltyCents),
      inc?.grossCents !== undefined ? money(inc.grossCents - inc.amountCents) : '',
      inc ? money(inc.amountCents) : '', exp ? money(exp.amountCents) : '', exp ? money(exp.vatCents) : '', exp ? money(exp.amountCents - exp.vatCents) : '',
      exp ? (exp.lines.length ? (exp.vatIncluded ? 'Yes' : 'No, added on top') : 'Yes') : '', exp?.supplierTin, e.receipts.length, e.notes,
      e.id, e.createdBy, e.createdAt, e.updatedBy, e.updatedAt, e.revision, e.voided?.reason,
    ]));
  }
  return lines.join('\r\n');
}

export function itemsCsv(entries: LedgerEntry[], rawProjectLabel: (id: string) => string): string {
  const projectLabel = (id: string) => (id === GENERAL_PROJECT ? OPERATIONAL_LABEL : rawProjectLabel(id));
  const lines = [row(['Date', 'Project', 'Supplier', 'Receipt no.', 'Item', 'Brand', 'Model', 'Serial no.', 'Firmware', 'Quantity', 'Unit price', 'Line total', 'Status', 'Entry id'])];
  for (const e of entries) {
    if (e.kind !== 'EXPENSE') continue;
    for (const l of e.lines) {
      lines.push(row([e.date, projectLabel(e.projectId), e.supplier, e.receiptNo, l.description, l.brand, l.model, l.serialNo, l.firmware, qtyToInput(l.qtyMilli), money(l.unitCents), money(l.totalCents), e.voided ? 'VOIDED' : 'Active', e.id]));
    }
  }
  return lines.join('\r\n');
}

/** UTF-8 BOM so Excel opens ₱ and Filipino names correctly. */
export const csvBlob = (csv: string): Blob => new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' });
