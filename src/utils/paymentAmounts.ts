// One source of truth for the contract amount shown on every final-payment form.
// Order: Form L (Detailed Estimates) total = Financial Bid Form total -> saved Bid Form total
//        -> project record contract amount (direct projects) -> ABC baseline.
// Read-only: the Bid Form / Detailed Estimates / Project Status modules own and write their data.
import { numberToWords } from './numberToWords';
import { listDirectProjects, parseOpportunityList } from './opportunityProjects';
import {
  equipmentCentsOf, laborCentsOf, loadDetailedEstimates, logisticsCentsOf, materialCents, otherCentsOf,
  type DetailedEstimatesSource,
} from './projectFinancials';
import { frsResult, type FrsRecord } from './paymentFormData';

export type AmountSource = 'bid_form' | 'detailed_estimates' | 'project_record' | 'abc' | 'none';

export interface ResolvedAmount {
  amount: number; // centavo-exact (2 decimals)
  words: string; // e.g. "ONE MILLION PESOS AND 50/100"
  source: AmountSource;
  label: string; // human label for the visible indicator
  key?: string; // localStorage key it came from, when any
}

export const AMOUNT_SOURCE_LABEL: Record<AmountSource, string> = {
  bid_form: 'From Financial Bid Form',
  detailed_estimates: 'From Bid Form (Form L total)',
  project_record: 'From project record',
  abc: 'ABC baseline (no Bid Form saved yet)',
  none: 'No amount found',
};

/** "1,234,567.891" | 1234567.891 -> 1234567.89 (never NaN). */
export const parseMoney = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
};

const readJson = (key: string): any | null => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
};

/** The saved record of a project: a bid opportunity, or a direct (non-bid) project. */
export const findProjectRecord = (tenantId: string, projectRef: string): any | null => {
  if (!tenantId || !projectRef) return null;
  try {
    const list = parseOpportunityList(localStorage.getItem(`bidocs_opportunities_${tenantId}`));
    const bid = list.find((p) => p && [p.philgepsRefNo, p.projectReferenceNumber, p.refNo, p.id].includes(projectRef));
    if (bid) return bid;
    return listDirectProjects(tenantId).find((d) => d && [d.refNo, d.id].includes(projectRef)) || null;
  } catch {
    return null;
  }
};

/** Every id a project can be saved under: PhilGEPS ref, project reference number, record id. */
export const projectScopeIds = (tenantId: string, projectRef: string): string[] => {
  const ids = new Set<string>();
  if (projectRef) ids.add(projectRef);
  const rec = findProjectRecord(tenantId, projectRef);
  if (rec) [rec.philgepsRefNo, rec.projectReferenceNumber, rec.refNo, rec.id].forEach((x: unknown) => { if (x && typeof x === 'string') ids.add(x); });
  return [...ids];
};

/** Bid Form total stored by bidform4infrastructure (string figures) or a numeric total. */
const bidFormTotal = (p: any): { amount: number; words: string } | null => {
  if (!p) return null;
  const fig = p.totalBidAmountFigures;
  let amount = 0;
  if (fig && String(fig) !== '0.00') amount = parseMoney(fig);
  else if (typeof p.totalBidAmount === 'number') amount = parseMoney(p.totalBidAmount);
  if (amount <= 0) return null;
  return { amount, words: (p.totalBidAmountWords as string) || numberToWords(amount) };
};

/** Detailed Estimates (Form L) of this project via the shared reader, or null when none is saved. */
export const readDetailedEstimates = (tenantId: string, projectRef: string): DetailedEstimatesSource | null => {
  const ids = projectScopeIds(tenantId, projectRef);
  const de = loadDetailedEstimates({ tenantId: tenantId || 'default', refNo: ids[0], extra: ids.slice(1) });
  return de.found && de.totals.totalCents > 0 ? de : null;
};

export const resolveContractAmount = (tenantId: string, projectRef: string, fallbackAbc = 0): ResolvedAmount => {
  const t = tenantId || 'default';
  const ids = projectScopeIds(tenantId, projectRef);

  const de = readDetailedEstimates(tenantId, projectRef);
  if (de) {
    return { amount: parseMoney(de.total), words: numberToWords(de.total), source: 'detailed_estimates', label: AMOUNT_SOURCE_LABEL.detailed_estimates };
  }
  for (const id of ids) {
    const key = `bidocs_bidform_infra_${t}_${id}`;
    const bf = bidFormTotal(readJson(key));
    if (bf) return { ...bf, source: 'bid_form', label: AMOUNT_SOURCE_LABEL.bid_form, key };
  }

  // Direct (non-bid) projects: the contract amount recorded on the project itself.
  const rec = findProjectRecord(tenantId, projectRef);
  if (rec) {
    for (const f of ['contractAmount', 'contractPrice', 'awardedAmount', 'winningBidAmount', 'contractAmountValue']) {
      const v = parseMoney(rec[f]);
      if (v > 0) return { amount: v, words: numberToWords(v), source: 'project_record', label: AMOUNT_SOURCE_LABEL.project_record };
    }
  }

  const abc = parseMoney(fallbackAbc);
  if (abc > 0) return { amount: abc, words: numberToWords(abc), source: 'abc', label: AMOUNT_SOURCE_LABEL.abc };
  return { amount: 0, words: '', source: 'none', label: AMOUNT_SOURCE_LABEL.none };
};

/** The amount a form should use: the resolved one, or a flagged manual override. */
export const effectiveAmount = (resolved: ResolvedAmount, override: number | null | undefined) => {
  const overridden = override != null && Number.isFinite(override) && parseMoney(override) !== resolved.amount;
  const amount = overridden ? parseMoney(override) : resolved.amount;
  return { amount, words: overridden ? numberToWords(amount) : resolved.words, overridden, original: resolved.amount };
};

// ── Detailed Estimates -> payment rows (LMEC) ──────────────────────────────
export type LmecCategory = 'Labor' | 'Materials' | 'Equipment';
export interface EstimatePaymentRow { category: LmecCategory; description: string; amount: number }

export const detailedEstimatesToRows = (de: DetailedEstimatesSource | null): EstimatePaymentRow[] => {
  if (!de) return [];
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const cents = (c: number) => c / 100;
  const tidy = (x: string) => x.replace(/\s+\)/, ')');
  const rows: EstimatePaymentRow[] = [];
  (de.labors || []).forEach((r) => rows.push({
    category: 'Labor',
    description: `${r.description || 'Labor'} (${n(r.noOfWorkers)} ${r.unit || 'pax'} x ${n(r.noOfDays)} days)`,
    amount: cents(laborCentsOf(r)),
  }));
  (de.materials || []).forEach((r) => rows.push({
    category: 'Materials',
    description: tidy(`${r.description || 'Material'} (${n(r.quantity)} ${r.unit || ''})`),
    amount: cents(materialCents(r)),
  }));
  (de.others || []).forEach((r) => rows.push({
    category: 'Materials',
    description: tidy(`${r.description || 'Other direct cost'} (${n(r.quantity)} ${r.unit || ''})`),
    amount: cents(otherCentsOf(r)),
  }));
  if (!de.noEquipmentNeeded) (de.equipments || []).forEach((r) => rows.push({
    category: 'Equipment',
    description: `${r.description || 'Equipment'} (${n(r.noOfDays)} days)`,
    amount: cents(equipmentCentsOf(r)),
  }));
  (de.logistics || []).forEach((r) => rows.push({
    category: 'Equipment',
    description: `${r.description || 'Logistics'} (${n(r.noOfVehicles)} ${r.unit || 'unit'} x ${n(r.noOfDays)} days)`,
    amount: cents(logisticsCentsOf(r)),
  }));
  return rows.filter((r) => r.amount > 0 || r.description);
};

// ── Billing Statement (Bs) -> Final Payment Reconciliation Sheet (FRS) ─────
// The Bs is the one place the user types this billing's figures; the FRS pulls them so nothing is retyped.
export interface BsLike {
  originalContractAmount?: number;
  approvedVariationOrders?: number; // net of deductive orders
  grossAccomplishedThisPeriod?: number;
  lessAdvanceRecoupment?: number;
  lessRetentionMoney?: number;
  lessVat5?: number;
  lessEwt2?: number;
  otherLiquidatedDeductions?: number;
}

const nn = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const sumRows = (rows: { amount: number }[]) => (Array.isArray(rows) ? rows.reduce((a, r) => a + nn(Number(r?.amount)), 0) : 0);

/** True when a Billing Statement carries a billing worth pulling. */
export const hasBilling = (bs: BsLike | null | undefined): bs is BsLike => !!bs && nn(bs.grossAccomplishedThisPeriod) > 0;

export const applyBillingStatement = (rec: FrsRecord, bs: BsLike | null | undefined, originalPrice?: number): FrsRecord => {
  if (!bs) return rec;
  const next: FrsRecord = { ...rec };
  const price = originalPrice && originalPrice > 0 ? originalPrice : nn(bs.originalContractAmount);
  if (price > 0) next.originalPrice = price;
  const net = Math.round(nn(bs.approvedVariationOrders) * 100) / 100;
  const current = Math.round((sumRows(rec.variationOrders) - sumRows(rec.deductiveOrders)) * 100) / 100;
  if (net !== 0 && net !== current) {
    const row = { id: 'bs-vo', label: 'Approved variation orders (per Billing Statement)', amount: Math.abs(net) };
    next.variationOrders = net > 0 ? [row] : [];
    next.deductiveOrders = net < 0 ? [{ ...row, label: 'Approved deductive change orders (per Billing Statement)' }] : [];
  }
  if (nn(bs.grossAccomplishedThisPeriod) > 0) {
    next.finalValueOfWork = Math.round((sumRows(next.previousPayments) + nn(bs.grossAccomplishedThisPeriod)) * 100) / 100;
  }
  return next;
};

/** Side-by-side check of the Bs deductions against what the FRS computes (flags a mismatch, never edits). */
export const compareBsWithFrs = (rec: FrsRecord, bs: BsLike | null | undefined) => {
  if (!hasBilling(bs)) return [];
  const out = frsResult(rec);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const bsDeduct = r2(nn(bs.lessAdvanceRecoupment) + nn(bs.lessRetentionMoney) + nn(bs.lessVat5) + nn(bs.lessEwt2) + nn(bs.otherLiquidatedDeductions));
  return [
    { label: 'Current gross billing', frs: out.currentGross, bs: r2(nn(bs.grossAccomplishedThisPeriod)) },
    { label: 'Retention', frs: out.retention, bs: r2(nn(bs.lessRetentionMoney)) },
    { label: 'Advance recoupment', frs: out.recoupment, bs: r2(nn(bs.lessAdvanceRecoupment)) },
    { label: 'VAT + EWT', frs: r2(out.taxes.vat + out.taxes.ewt), bs: r2(nn(bs.lessVat5) + nn(bs.lessEwt2)) },
    { label: 'Total deductions', frs: out.totalDeductions, bs: bsDeduct },
    { label: 'Net payable', frs: out.netPayment, bs: r2(nn(bs.grossAccomplishedThisPeriod) - bsDeduct) },
  ].map((r) => ({ ...r, ok: Math.abs(r.frs - r.bs) < 0.005 }));
};
