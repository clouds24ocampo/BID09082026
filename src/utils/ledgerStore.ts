/**
 * Income & expense ledger storage.
 *
 * Precision and safety rules (the point of this module):
 *  - Money is integer centavos (see ledgerMoney.ts). `validateEntry` re-derives every total from its parts, so an
 *    entry whose lines, deductions or amount do not add up to the centavo cannot be saved.
 *  - Every entry is its own localStorage key (`bidocs_ledger_<tenantId>_<entryId>`). The sync engine is last-write-wins
 *    per key, so two devices can only ever conflict on the SAME entry, never drop each other's entries.
 *  - Nothing is deleted. An entry is VOIDED with a reason: it stays visible and listed, but is excluded from totals.
 *  - Every create / edit / void / restore appends to the entry's audit history (who, when, what changed).
 *  - A write is verified by reading it back; a full or blocked storage returns an error instead of losing data.
 *  - Receipt files live in IndexedDB under `ledger_rcpt_<tenantId>_<entryId>_<n>` (the tenant id in the key makes
 *    them sync with the company's data). Receipts are never deleted by the app.
 */
import { formatPesos, lineTotal, sumCentavos, type Centavos } from './ledgerMoney';
import { deletePdfData, loadPdfData, savePdfData, listPdfKeys } from './vaultIndexedDB';
import { prepareUpload } from './fileCompression';
import { recordAuditLog, clearAuditLogs } from './auditStore';
import { saveInventoryItem } from './inventoryStore';
import { safeRemoveItem } from './safeStorage';

export type EntryKind = 'INCOME' | 'EXPENSE';
export type PayMethod = 'CASH' | 'BANK_TRANSFER' | 'CHEQUE' | 'E_WALLET' | 'OTHER';
export type FundingSource = 'COMPANY_CASH' | 'COMPANY_BANK' | 'COMPANY_EWALLET' | 'OWNER_ADVANCE' | 'LOAN' | 'PROJECT_PROCEEDS' | 'OTHER';
export type StandardExpenseCategory =
  | 'MATERIALS'
  | 'EQUIPMENT'
  | 'LABOR'
  | 'SUBCONTRACTOR'
  | 'LOGISTICS'
  | 'TRANSPORTATION_FARE'
  | 'FUEL_GAS_DIESEL'
  | 'VEHICLE_MAINTENANCE'
  | 'TOLL_RFID'
  | 'ACCOMMODATION'
  | 'MEALS'
  | 'PERMITS_FEES'
  | 'TAXES'
  | 'OVERHEAD'
  | 'PENALTY'
  | 'OTHER';
export type ExpenseCategory = StandardExpenseCategory | (string & {});
export type ChequeStatus = 'RECEIVED' | 'DEPOSITED' | 'CLEARED' | 'BOUNCED';

export interface CustomCategory {
  id: string;
  label: string;
  createdAt?: string;
}

/** Entries that belong to no bid project (rent, salaries, company-wide costs). */
export const GENERAL_PROJECT = 'GENERAL';
/** Label for expenses that are not part of any project (rent, salaries, company-wide costs). Only expenses may be operational. */
export const OPERATIONAL_LABEL = 'Operational expenses (not part of any project)';

export const PAY_METHOD_LABEL: Record<PayMethod, string> = {
  CASH: 'Cash', BANK_TRANSFER: 'Bank transfer', CHEQUE: 'Cheque', E_WALLET: 'E-wallet (GCash / Maya)', OTHER: 'Other',
};
export const FUNDING_LABEL: Record<FundingSource, string> = {
  COMPANY_CASH: 'Company cash on hand',
  COMPANY_BANK: 'Company bank account',
  COMPANY_EWALLET: 'Company e-wallet (GCash / Maya / GrabPay)',
  OWNER_ADVANCE: 'Owner / officer personal funds (advance)',
  LOAN: 'Loan / credit line',
  PROJECT_PROCEEDS: 'Proceeds of a project cheque',
  OTHER: 'Other (specify)',
};
/** Where the agency / client pays the cheque from (the "source of fund" on the income side). */
export type IncomeFundSource =
  | 'LGU_GENERAL_FUND' | 'LGU_20_DEV_FUND' | 'LGU_SEF' | 'LGU_OTHER_FUND' | 'NATIONAL_AGENCY' | 'PRIVATE_CLIENT' | 'GRANT_ODA' | 'OTHER';
export const INCOME_FUND_LABEL: Record<IncomeFundSource, string> = {
  LGU_GENERAL_FUND: 'LGU General Fund',
  LGU_20_DEV_FUND: 'LGU 20% Development Fund',
  LGU_SEF: 'Special Education Fund (SEF)',
  LGU_OTHER_FUND: 'Other LGU fund (MOOE, trust fund, etc.)',
  NATIONAL_AGENCY: 'National government agency (GAA)',
  PRIVATE_CLIENT: 'Private client',
  GRANT_ODA: 'Grant / ODA',
  OTHER: 'Other (specify)',
};

export const CATEGORY_LABEL: Record<string, string> = {
  MATERIALS: 'Materials & supplies',
  EQUIPMENT: 'Equipment & devices',
  LABOR: 'Labor & manpower',
  SUBCONTRACTOR: 'Subcontractor',
  LOGISTICS: 'Delivery & logistics',
  TRANSPORTATION_FARE: 'Transportation & Commuting Fare (Jeepney, Bus, Taxi, Grab, Tricycle)',
  FUEL_GAS_DIESEL: 'Fuel (Gasoline & Diesel)',
  VEHICLE_MAINTENANCE: 'Vehicle Maintenance & Repair',
  TOLL_RFID: 'Toll Fees & RFID Load (Autosweep / Easytrip)',
  ACCOMMODATION: 'Accommodation & Lodging (Hotel, Boarding, Transient)',
  MEALS: 'Meals & Representation (Food Allowance, Per Diem)',
  PERMITS_FEES: 'Permits & fees',
  TAXES: 'Taxes',
  OVERHEAD: 'Overhead',
  PENALTY: 'Penalty (liquidated damages, fines, late charges)',
  OTHER: 'Other',
};

export function getCustomCategories(tenantId: string): CustomCategory[] {
  if (!tenantId) return [];
  try {
    const raw = localStorage.getItem(`bidocs:custom_categories:${tenantId}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveCustomCategory(tenantId: string, label: string, actorName = 'Authorized User'): CustomCategory | null {
  const trimmed = label.trim();
  if (!trimmed || !tenantId) return null;
  const id = trimmed.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const existing = getCustomCategories(tenantId);
  const found = existing.find((c) => c.id === id || c.label.toLowerCase() === trimmed.toLowerCase());
  if (found) return found;

  const item: CustomCategory = { id, label: trimmed, createdAt: new Date().toISOString() };
  const next = [...existing, item];
  try {
    localStorage.setItem(`bidocs:custom_categories:${tenantId}`, JSON.stringify(next));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'CATEGORY_ADD',
      entityType: 'CATEGORY',
      entityId: id,
      entityName: trimmed,
      summary: `Added custom expense category: "${trimmed}"`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:categories_updated', { detail: { tenantId } }));
    }
  } catch (err) {
    console.error('Failed to save custom category:', err);
  }
  return item;
}

export function updateCustomCategory(tenantId: string, id: string, newLabel: string, actorName = 'Authorized User'): CustomCategory | null {
  const trimmed = newLabel.trim();
  if (!trimmed || !tenantId || !id) return null;
  const existing = getCustomCategories(tenantId);
  const targetIndex = existing.findIndex((c) => c.id === id);
  if (targetIndex === -1) return null;

  const previousLabel = existing[targetIndex].label;
  const updatedItem: CustomCategory = {
    ...existing[targetIndex],
    label: trimmed,
  };
  const next = [...existing];
  next[targetIndex] = updatedItem;

  try {
    localStorage.setItem(`bidocs:custom_categories:${tenantId}`, JSON.stringify(next));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'CATEGORY_UPDATE',
      entityType: 'CATEGORY',
      entityId: id,
      entityName: trimmed,
      summary: `Updated custom expense category from "${previousLabel}" to "${trimmed}"`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:categories_updated', { detail: { tenantId } }));
    }
  } catch (err) {
    console.error('Failed to update custom category:', err);
  }
  return updatedItem;
}

export function deleteCustomCategory(tenantId: string, id: string, actorName = 'Authorized User'): void {
  if (!tenantId) return;
  const existing = getCustomCategories(tenantId);
  const target = existing.find((c) => c.id === id);
  const next = existing.filter((c) => c.id !== id);
  try {
    localStorage.setItem(`bidocs:custom_categories:${tenantId}`, JSON.stringify(next));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'CATEGORY_DELETE',
      entityType: 'CATEGORY',
      entityId: id,
      entityName: target?.label || id,
      summary: `Deleted custom expense category: "${target?.label || id}"`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:categories_updated', { detail: { tenantId } }));
    }
  } catch (err) {
    console.error('Failed to delete custom category:', err);
  }
}

/** Get custom name overrides for standard categories (e.g. MATERIALS -> "Construction Supplies"). */
export function getCategoryOverrides(tenantId: string): Record<string, string> {
  if (!tenantId) return {};
  try {
    const raw = localStorage.getItem(`bidocs:category_overrides:${tenantId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Save custom name override for a standard category. */
export function saveCategoryOverride(tenantId: string, categoryKey: string, newLabel: string, actorName = 'Authorized User'): void {
  const trimmed = newLabel.trim();
  if (!tenantId || !categoryKey) return;
  const existing = getCategoryOverrides(tenantId);
  const next = { ...existing };
  if (!trimmed || trimmed === CATEGORY_LABEL[categoryKey]) {
    delete next[categoryKey];
  } else {
    next[categoryKey] = trimmed;
  }
  try {
    localStorage.setItem(`bidocs:category_overrides:${tenantId}`, JSON.stringify(next));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'CATEGORY_UPDATE',
      entityType: 'CATEGORY',
      entityId: categoryKey,
      entityName: trimmed || CATEGORY_LABEL[categoryKey] || categoryKey,
      summary: `Renamed category "${CATEGORY_LABEL[categoryKey] || categoryKey}" to "${trimmed || CATEGORY_LABEL[categoryKey]}"`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:categories_updated', { detail: { tenantId } }));
    }
  } catch (err) {
    console.error('Failed to save category override:', err);
  }
}

/** Reset standard category override back to default name. */
export function resetCategoryOverride(tenantId: string, categoryKey: string, actorName = 'Authorized User'): void {
  if (!tenantId || !categoryKey) return;
  saveCategoryOverride(tenantId, categoryKey, '', actorName);
}

/** Get list of hidden/disabled category keys for a tenant. */
export function getHiddenCategories(tenantId: string): string[] {
  if (!tenantId) return [];
  try {
    const raw = localStorage.getItem(`bidocs:hidden_categories:${tenantId}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

/** Hide or unhide a category from dropdown selectors. */
export function setCategoryHidden(tenantId: string, categoryKey: string, hidden: boolean, actorName = 'Authorized User'): void {
  if (!tenantId || !categoryKey) return;
  const existing = getHiddenCategories(tenantId);
  const next = hidden
    ? (existing.includes(categoryKey) ? existing : [...existing, categoryKey])
    : existing.filter((k) => k !== categoryKey);
  try {
    localStorage.setItem(`bidocs:hidden_categories:${tenantId}`, JSON.stringify(next));
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: hidden ? 'CATEGORY_DELETE' : 'CATEGORY_ADD',
      entityType: 'CATEGORY',
      entityId: categoryKey,
      entityName: categoryKey,
      summary: `${hidden ? 'Hid/Disabled' : 'Restored'} category: "${categoryKey}"`,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bidocs:categories_updated', { detail: { tenantId } }));
    }
  } catch (err) {
    console.error('Failed to set category hidden:', err);
  }
}

export function getCategoryLabel(
  category: string,
  customCategories: CustomCategory[] = [],
  overrides: Record<string, string> = {}
): string {
  if (overrides[category]) return overrides[category];
  const custom = customCategories.find((c) => c.id === category || c.label.toLowerCase() === category.toLowerCase());
  if (custom) return custom.label;
  if (category in CATEGORY_LABEL) return CATEGORY_LABEL[category];
  return category;
}
export const CHEQUE_STATUS_LABEL: Record<ChequeStatus, string> = {
  RECEIVED: 'Received (not yet deposited)', DEPOSITED: 'Deposited (clearing)', CLEARED: 'Cleared in bank', BOUNCED: 'Bounced / returned',
};

export type ReceiptDocType = 'VOUCHER' | 'BIR_2307' | 'CHEQUE_IMAGE' | 'SERVICE_INVOICE' | 'OTHER';

export const RECEIPT_DOC_TYPE_LABEL: Record<ReceiptDocType, string> = {
  VOUCHER: 'Disbursement Voucher (DV)',
  BIR_2307: 'BIR Form 2307 (Withholding Certificate)',
  CHEQUE_IMAGE: 'Cheque Image (Front/Back)',
  SERVICE_INVOICE: 'Service Invoice / Billing',
  OTHER: 'Supporting Document',
};

export interface ReceiptRef {
  /** IndexedDB key of the file. */
  id: string;
  name: string;
  mime: string;
  size: number;
  addedAt: string;
  docType?: ReceiptDocType;
}

export interface ExpenseLine {
  id: string;
  description: string;
  /** Quantity in thousandths (2.5 -> 2500). */
  qtyMilli: number;
  unitCents: Centavos;
  /** Always lineTotal(qtyMilli, unitCents); stored so a reader never recomputes. */
  totalCents: Centavos;
  brand?: string;
  model?: string;
  serialNo?: string;
  macAddress?: string;
  firmware?: string;
  notes?: string;
  tagToInventory?: boolean;
  warehouse?: string;
  inventoryCategory?: string;
  itemPhoto?: string;
}

export interface AuditChange { field: string; from: string; to: string }
export interface AuditItem {
  at: string;
  by: string;
  action: 'CREATE' | 'EDIT' | 'VOID' | 'RESTORE';
  reason?: string;
  changes?: AuditChange[];
}

interface EntryBase {
  id: string;
  tenantId: string;
  /** Opportunity id, or GENERAL_PROJECT. */
  projectId: string;
  /** Snapshot of the project label so the entry stays readable if the project is later removed. */
  projectRef?: string;
  projectTitle?: string;
  /** YYYY-MM-DD: the day the cheque was received / the money was paid out. */
  date: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  revision: number;
  notes?: string;
  receipts: ReceiptRef[];
  voided?: { at: string; by: string; reason: string };
  history: AuditItem[];
}

export interface ExpenseEntry extends EntryBase {
  kind: 'EXPENSE';
  /** Supplier, or payee for a penalty / fee (who received the money). */
  supplier: string;
  supplierTin?: string;
  /** Official receipt / sales invoice / delivery receipt number printed on the supplier's paper. */
  receiptNo?: string;
  category: ExpenseCategory;
  /** What was bought, in words (always required, even when lines are listed). */
  description: string;
  lines: ExpenseLine[];
  deliveryCents: Centavos;
  /** VAT amount on this purchase (input VAT). 0 when the supplier is not VAT-registered. */
  vatCents: Centavos;
  /**
   * true: the VAT is already inside the prices / amount paid (typical receipt "total"; VAT = total × 12/112).
   * false: item prices exclude VAT and the VAT is added on top. Without items this is always true.
   */
  vatIncluded: boolean;
  discountCents: Centavos;
  /** Total actually paid. With items it must equal items + delivery (+ VAT when added on top) − discount, to the centavo. */
  amountCents: Centavos;
  paymentMethod: PayMethod;
  fundingSource: FundingSource;
  /** Which bank account / whose personal funds / which loan. Required for bank, owner and loan funding. */
  fundingDetail?: string;
  /** When funded by PROJECT_PROCEEDS: the exact cheque (income entry id) the money came from. */
  fundedByIncomeId?: string;
  bankName?: string;
  /** Bank-transfer / e-wallet reference number, or cheque number. */
  referenceNo?: string;
}

export interface IncomeDeduction { id: string; label: string; amountCents: Centavos }

export type IncomeEntryType = 'CHEQUE' | 'BANK_TRANSFER' | 'CASH_ON_HAND' | 'BEGINNING_BALANCE' | 'TRANSFER';

export interface IncomeEntry extends EntryBase {
  kind: 'INCOME';
  /** Optional explicit income type: real client cheque, opening/beginning balance, or internal transfer */
  incomeType?: IncomeEntryType;
  /** Who paid (the procuring entity / client). */
  payer: string;
  description: string;
  paymentMethod: PayMethod;
  chequeNo?: string;
  bankName?: string;
  issuingBank?: string;
  chequeDate?: string;
  /** Voucher / official receipt number issued for this payment. */
  voucherNo?: string;
  /** What actually arrived (the cheque face value). */
  amountCents: Centavos;
  /** Optional: billed amount before withholding. gross − deductions must equal amountCents. */
  grossCents?: Centavos;
  /** Approved Budget for the Contract (ABC) snapshot of the project in centavos. */
  abcCents?: Centavos;
  /** Awarded Contract Price snapshot in centavos. */
  contractPriceCents?: Centavos;
  deductions: IncomeDeduction[];
  /** Breakdown of government tax deductions */
  vat5Cents?: Centavos;
  ewt2Cents?: Centavos;
  ewt1Cents?: Centavos;
  retentionCents?: Centavos;
  penaltyCents?: Centavos;
  status: ChequeStatus;
  /** Which fund the payer pays this cheque from (optional). */
  fundSource?: IncomeFundSource;
  /** Optional fund source detail. */
  fundSourceDetail?: string;
  depositDate?: string;
  depositTime?: string;
  /** Bank account the cheque was deposited to. Required once deposited / cleared. */
  depositAccount?: string;
}

export type LedgerEntry = ExpenseEntry | IncomeEntry;

export function isBeginningBalanceEntry(e: LedgerEntry | EntryInput | null | undefined): boolean {
  if (!e || e.kind !== 'INCOME') return false;
  const inc = e as IncomeEntry;
  if (inc.incomeType === 'BEGINNING_BALANCE') return true;
  if (inc.incomeType === 'TRANSFER') return false;

  const desc = (inc.description || '').toLowerCase();
  const fundDetail = (inc.fundSourceDetail || '').toLowerCase();
  const chq = (inc.chequeNo || '').toLowerCase();
  const payer = (inc.payer || '').toLowerCase();

  const balanceKeywords = [
    'beginning', 'beggining', 'begging', 'begining',
    'starting balance', 'opening balance', 'opening-bal', 'opening-ewallet', 'cash-on-hand',
    'initial balance', 'capital contribution', 'paid-in capital', 'starting capital',
    'bank balance', 'starting bank balance', 'opening bank balance', 'initial bank balance',
    'cash balance', 'starting cash', 'opening cash', 'initial capital', 'operating capital',
    'equity', 'initial funds', 'opening funds', 'starting funds'
  ];

  if (balanceKeywords.some((k) => desc.includes(k) || fundDetail.includes(k) || chq.includes(k) || payer.includes(k))) {
    return true;
  }
  if (inc.projectId === GENERAL_PROJECT && (desc.includes('balance') || desc.includes('capital') || fundDetail.includes('balance'))) {
    return true;
  }
  return false;
}

export function isTransferEntry(e: LedgerEntry | EntryInput | null | undefined): boolean {
  if (!e) return false;
  if (e.kind === 'INCOME' && (e as IncomeEntry).incomeType === 'TRANSFER') return true;
  const desc = (e.description || '').toLowerCase();
  const fundDetail = ((e.kind === 'INCOME' ? (e as IncomeEntry).fundSourceDetail : (e as any).fundingDetail) || '').toLowerCase();
  return (
    desc.includes('internal fund transfer') ||
    desc.includes('internal transfer') ||
    fundDetail.includes('internal transfer') ||
    fundDetail.includes('fund transfer') ||
    desc.includes('atm withdrawal') ||
    desc.includes('bank withdrawal')
  );
}

export function isRealChequeEntry(e: LedgerEntry | EntryInput | null | undefined): boolean {
  if (!e || e.kind !== 'INCOME') return false;
  if (isBeginningBalanceEntry(e) || isTransferEntry(e)) return false;
  const inc = e as IncomeEntry;
  if (inc.incomeType === 'BEGINNING_BALANCE' || inc.incomeType === 'TRANSFER' || inc.incomeType === 'BANK_TRANSFER' || inc.incomeType === 'CASH_ON_HAND') {
    return false;
  }
  if (inc.incomeType === 'CHEQUE') return true;
  if (inc.paymentMethod === 'CHEQUE') return true;
  if (inc.paymentMethod) return false;
  return true;
}

export function isBankTransferEntry(e: LedgerEntry | EntryInput | null | undefined): boolean {
  if (!e || e.kind !== 'INCOME') return false;
  if (isBeginningBalanceEntry(e) || isTransferEntry(e)) return false;
  const inc = e as IncomeEntry;
  return inc.incomeType === 'BANK_TRANSFER' || (inc.paymentMethod === 'BANK_TRANSFER' && inc.incomeType !== 'CHEQUE');
}

export function isCashOnHandEntry(e: LedgerEntry | EntryInput | null | undefined): boolean {
  if (!e) return false;
  if (e.kind === 'INCOME') {
    if (isBeginningBalanceEntry(e) || isTransferEntry(e)) return false;
    const inc = e as IncomeEntry;
    return inc.incomeType === 'CASH_ON_HAND' || inc.paymentMethod === 'CASH';
  }
  return false;
}


type Meta = 'tenantId' | 'createdAt' | 'createdBy' | 'updatedAt' | 'updatedBy' | 'revision' | 'history' | 'voided';
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;
/** What a form submits. `id` is generated up front so receipts can be stored under it before the entry exists. */
export type EntryInput = DistributiveOmit<LedgerEntry, Meta>;

export interface Actor { id: string; name: string }
export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
const fail = (...errors: string[]): { ok: false; errors: string[] } => ({ ok: false, errors });

// ───────────────────────────── helpers ─────────────────────────────

const PREFIX = 'bidocs_ledger_';
const BUDGET_PREFIX = 'bidocs_ledgerbudget_';
export const entryKey = (tenantId: string, id: string) => `${PREFIX}${tenantId}_${id}`;
const budgetKey = (tenantId: string, projectId: string) => `${BUDGET_PREFIX}${tenantId}_${projectId}`;

export const newId = (): string => {
  const c: Crypto | undefined = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const isValidDate = (s: unknown): s is string => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d && y >= 2000 && y <= 2100;
};

const isCents = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const text = (s: unknown) => (typeof s === 'string' ? s.trim() : '');

/** Items + delivery (+ VAT when it is added on top) − discount, in centavos; null when negative or it does not fit. */
export function expenseComputedTotal(e: Pick<ExpenseEntry, 'lines' | 'deliveryCents' | 'vatCents' | 'vatIncluded' | 'discountCents'>): Centavos | null {
  const parts = sumCentavos([...e.lines.map((l) => l.totalCents), e.deliveryCents, e.vatIncluded ? 0 : e.vatCents]);
  if (parts === null) return null;
  const net = parts - e.discountCents;
  return net >= 0 ? net : null;
}

/** gross − deductions, in centavos. */
export function incomeNetFromGross(grossCents: Centavos, deductions: IncomeDeduction[]): Centavos | null {
  const d = sumCentavos(deductions.map((x) => x.amountCents));
  return d === null || d > grossCents ? null : grossCents - d;
}

// ───────────────────────────── validation ─────────────────────────────

/** Every reason this entry cannot be saved. Empty array = valid. Also used to flag damaged stored entries. */
export function validateEntry(e: EntryInput | LedgerEntry, opts: { allowGeneral?: boolean } = {}): string[] {
  const err: string[] = [];
  if (!text(e.id)) err.push('Missing entry id.');
  if (!text(e.projectId)) err.push('Choose the project this belongs to.');
  // an expense may be operational (no project); a cheque received always belongs to a project (legacy General ones stay editable)
  else if (e.projectId === GENERAL_PROJECT && e.kind !== 'EXPENSE' && !opts.allowGeneral && e.paymentMethod === 'CHEQUE') err.push('Choose the project this cheque belongs to. Every cheque must be tied to a project.');
  if (!isValidDate(e.date)) err.push('Enter a valid date.');
  else if (e.date > nextDay(today())) err.push('The date cannot be in the future.');
  if (!isCents(e.amountCents) || e.amountCents <= 0) err.push('Amount must be greater than ₱0.00.');
  if (!(['CASH', 'BANK_TRANSFER', 'CHEQUE', 'E_WALLET', 'OTHER'] as string[]).includes(e.paymentMethod)) err.push('Choose how it was paid.');

  if (e.kind === 'EXPENSE') {
    if (!text(e.supplier)) err.push('Supplier / payee name is required.');
    if (!text(e.description)) err.push('Describe what was bought.');
    if (!text(e.category)) err.push('Choose a category.');
    if (!(e.fundingSource in FUNDING_LABEL)) err.push('Choose the funding source.');
    if (e.fundingSource === 'OTHER' && !text(e.fundingDetail)) err.push('Specify the funding source.');
    if (e.fundingSource === 'COMPANY_BANK' && !text(e.fundingDetail)) err.push('Enter which company bank account paid for this.');
    if (e.fundingSource === 'COMPANY_EWALLET' && !text(e.fundingDetail)) err.push('Enter which company e-wallet account paid for this.');
    if (e.fundingSource === 'OWNER_ADVANCE' && !text(e.fundingDetail)) err.push('Enter whose personal funds paid for this (so it can be repaid).');
    if (e.fundingSource === 'LOAN' && !text(e.fundingDetail)) err.push('Enter which loan or credit line paid for this.');
    if (e.fundingSource === 'PROJECT_PROCEEDS' && !text(e.fundedByIncomeId)) err.push('Choose the cheque this was paid from.');
    if (e.fundingSource !== 'PROJECT_PROCEEDS' && text(e.fundedByIncomeId)) err.push('Only expenses paid from project proceeds can be linked to a cheque.');
    if (!isCents(e.deliveryCents) || !isCents(e.vatCents) || !isCents(e.discountCents)) err.push('Delivery, VAT and discount must be valid amounts.');
    if (typeof e.vatIncluded !== 'boolean') err.push('Say whether the VAT is included in the prices or added on top.');
    if (isCents(e.vatCents) && isCents(e.amountCents) && e.vatCents > e.amountCents) err.push('VAT cannot be more than the total paid.');
    if (e.lines.length === 0 && e.vatCents > 0 && e.vatIncluded === false) err.push('Without items, the VAT is the part of the amount you paid. Mark it as included.');
    if (e.paymentMethod === 'BANK_TRANSFER' || e.paymentMethod === 'CHEQUE') {
      if (!text(e.bankName)) err.push('Enter the bank used.');
      if (!text(e.referenceNo)) err.push(e.paymentMethod === 'CHEQUE' ? 'Enter the cheque number.' : 'Enter the bank transfer reference number.');
    }
    if (e.paymentMethod === 'E_WALLET' && !text(e.referenceNo)) err.push('Enter the e-wallet reference number.');
    e.lines.forEach((l, i) => {
      const n = i + 1;
      if (!text(l.description)) err.push(`Item ${n}: description is required.`);
      if (!Number.isSafeInteger(l.qtyMilli) || l.qtyMilli <= 0) err.push(`Item ${n}: quantity must be greater than 0.`);
      if (!isCents(l.unitCents)) err.push(`Item ${n}: unit price is not a valid amount.`);
      else if (Number.isSafeInteger(l.qtyMilli) && lineTotal(l.qtyMilli, l.unitCents) !== l.totalCents) err.push(`Item ${n}: line total does not equal quantity × unit price.`);
    });
    if (e.lines.length > 0 && isCents(e.deliveryCents) && isCents(e.vatCents) && isCents(e.discountCents) && typeof e.vatIncluded === 'boolean' && !e.lines.some((l) => !isCents(l.totalCents))) {
      const total = expenseComputedTotal(e);
      if (total === null) err.push('Items, delivery, VAT and discount produce an invalid total.');
      else if (total !== e.amountCents) err.push(`Amount ${formatPesos(e.amountCents)} does not equal items + delivery ${e.vatIncluded ? '' : '+ VAT '}− discount (${formatPesos(total)}).`);
    }
  } else {
    if (!text(e.payer)) err.push('Enter who paid (agency / client).');
    if (!text(e.description)) err.push('Describe the payment (e.g. progress billing no. 1).');
    if (!(['RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED'] as string[]).includes(e.status)) err.push('Choose the cheque status.');
    if (e.fundSource && !(e.fundSource in INCOME_FUND_LABEL)) err.push('Choose a valid source of funds.');
    else if (e.fundSource === 'OTHER' && !text(e.fundSourceDetail)) err.push('Specify the source of funds.');
    if ((e.status === 'DEPOSITED' || (e.status === 'CLEARED' && e.paymentMethod !== 'CASH')) && !text(e.depositAccount)) err.push('Enter the bank account it was deposited to.');
    if (e.paymentMethod === 'CHEQUE') {
      if (!text(e.chequeNo)) err.push('Enter the cheque number.');
      if (!text(e.bankName)) err.push('Enter the bank the cheque is drawn on.');
    }
    if (e.paymentMethod === 'BANK_TRANSFER' && (!text(e.bankName) || !text(e.chequeNo))) err.push('Enter the bank and the transfer reference number.');
    if (e.chequeDate && !isValidDate(e.chequeDate)) err.push('Cheque date is not valid.');
    if ((e.status === 'DEPOSITED' || e.status === 'CLEARED') && !isValidDate(e.depositDate)) err.push('Enter the deposit date.');
    if (e.depositDate && !isValidDate(e.depositDate)) err.push('Deposit date is not valid.');
    e.deductions.forEach((d, i) => {
      if (!text(d.label)) err.push(`Deduction ${i + 1}: enter a label (e.g. 5% withholding VAT).`);
      if (!isCents(d.amountCents) || d.amountCents <= 0) err.push(`Deduction ${i + 1}: amount must be greater than ₱0.00.`);
    });
    if (e.deductions.length > 0 && e.grossCents === undefined) err.push('Enter the gross amount billed to use deductions.');
    if (e.grossCents !== undefined) {
      if (!isCents(e.grossCents) || e.grossCents <= 0) err.push('Gross amount must be greater than ₱0.00.');
      else {
        const net = incomeNetFromGross(e.grossCents, e.deductions);
        if (net === null) err.push('Deductions are larger than the gross amount.');
        else if (net !== e.amountCents) err.push(`Gross ${formatPesos(e.grossCents)} − deductions = ${formatPesos(net)}, but the cheque amount is ${formatPesos(e.amountCents)}.`);
      }
    }
  }
  return err;
}

function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

// ───────────────────────────── persistence ─────────────────────────────

function writeVerified(key: string, value: unknown): string | null {
  try {
    const json = JSON.stringify(value);
    localStorage.setItem(key, json);
    if (localStorage.getItem(key) !== json) return 'The entry could not be saved (browser storage did not keep it). Free some space and try again.';
    // same-tab listeners (Project Status, dashboard); other tabs get the browser's own `storage` event
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bidocs:ledger-updated'));
    return null;
  } catch {
    return 'The entry could not be saved (browser storage is full or blocked). Free some space and try again.';
  }
}

/** Every stored entry of this company (voided ones included), oldest first. Damaged records are skipped here and
 *  reported by `listDamaged` so they are never silently ignored. */
export function listEntries(tenantId: string): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  const prefix = `${PREFIX}${tenantId}_`;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(prefix)) continue;
    const e = parseEntry(localStorage.getItem(k), tenantId);
    if (e) out.push(e);
  }
  return out.sort((a, b) => (a.date === b.date ? a.createdAt.localeCompare(b.createdAt) : a.date.localeCompare(b.date)));
}

/** Keys that look like ledger entries of this company but cannot be read. Shown on the dashboard. */
export function listDamaged(tenantId: string): string[] {
  const bad: string[] = [];
  const prefix = `${PREFIX}${tenantId}_`;
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(prefix) && !parseEntry(localStorage.getItem(k), tenantId)) bad.push(k);
  }
  return bad;
}

function parseEntry(raw: string | null, tenantId: string): LedgerEntry | null {
  if (!raw) return null;
  try {
    const e = JSON.parse(raw);
    if (!e || typeof e !== 'object' || e.tenantId !== tenantId || (e.kind !== 'INCOME' && e.kind !== 'EXPENSE')) return null;
    if (!Number.isSafeInteger(e.amountCents) || typeof e.id !== 'string' || !isValidDate(e.date)) return null;
    // fields every screen reads: a synced or hand-edited record missing them is reported as damaged, never allowed to crash the view
    const strs = e.kind === 'EXPENSE' ? ['supplier', 'description', 'createdAt', 'projectId'] : ['payer', 'description', 'createdAt', 'projectId'];
    if (strs.some((k) => typeof e[k] !== 'string')) return null;
    if (e.kind === 'EXPENSE' && Array.isArray(e.lines) && e.lines.some((l: unknown) => !l || typeof l !== 'object')) return null;
    e.receipts = Array.isArray(e.receipts) ? e.receipts : [];
    e.history = Array.isArray(e.history) ? e.history : [];
    if (e.kind === 'EXPENSE') {
      e.lines = Array.isArray(e.lines) ? e.lines : [];
      if (e.vatCents === undefined) {
        // saved before VAT was its own field: the old "tax" was added on top of the items
        e.vatCents = Number.isSafeInteger(e.taxCents) ? e.taxCents : 0;
        e.vatIncluded = e.lines.length === 0;
      }
      delete e.taxCents;
    } else {
      e.deductions = Array.isArray(e.deductions) ? e.deductions : [];
      if (!e.incomeType || isBeginningBalanceEntry(e)) {
        if (isBeginningBalanceEntry(e)) e.incomeType = 'BEGINNING_BALANCE';
        else if (isTransferEntry(e)) e.incomeType = 'TRANSFER';
        else if (e.paymentMethod === 'BANK_TRANSFER') e.incomeType = 'BANK_TRANSFER';
        else if (e.paymentMethod === 'CASH') e.incomeType = 'CASH_ON_HAND';
        else e.incomeType = 'CHEQUE';
      }
    }
    return e as LedgerEntry;
  } catch {
    return null;
  }
}

export function getEntry(tenantId: string, id: string): LedgerEntry | null {
  return parseEntry(localStorage.getItem(entryKey(tenantId, id)), tenantId);
}

const clean = <T extends EntryInput | LedgerEntry>(e: T): T => {
  const c: any = { ...e };
  for (const k of ['supplier', 'supplierTin', 'receiptNo', 'description', 'fundingDetail', 'bankName', 'referenceNo', 'payer', 'chequeNo', 'voucherNo', 'depositAccount', 'depositTime', 'issuingBank', 'fundSourceDetail', 'fundedByIncomeId', 'notes', 'projectRef', 'projectTitle']) {
    if (typeof c[k] === 'string') c[k] = c[k].trim();
    if (c[k] === '') delete c[k];
  }
  if (Array.isArray(c.lines)) {
    c.lines = c.lines.map((l: ExpenseLine) => {
      const x: any = { ...l };
      for (const k of ['description', 'brand', 'model', 'serialNo', 'firmware', 'notes']) {
        if (typeof x[k] === 'string') x[k] = x[k].trim();
        if (x[k] === '') delete x[k];
      }
      return x as ExpenseLine;
    });
  }
  return c as T;
};

const fmtVal = (field: string, v: unknown): string => {
  if (v === undefined || v === null || v === '') return '—';
  if (field.endsWith('Cents') && typeof v === 'number') return formatPesos(v);
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};

function diff(before: LedgerEntry, after: LedgerEntry): AuditChange[] {
  const skip = new Set(['updatedAt', 'updatedBy', 'revision', 'history', 'voided', 'createdAt', 'createdBy']);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: AuditChange[] = [];
  for (const k of keys) {
    if (skip.has(k)) continue;
    const a = (before as any)[k];
    const b = (after as any)[k];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: k, from: fmtVal(k, a), to: fmtVal(k, b) });
  }
  return out;
}

/** Rules that need other entries: a cheque link must point at a live, unbounced cheque of this company. */
function linkErrors(e: EntryInput | LedgerEntry, tenantId: string): string[] {
  if (e.kind !== 'EXPENSE' || !e.fundedByIncomeId) return [];
  const c = getEntry(tenantId, e.fundedByIncomeId);
  if (!c || c.kind !== 'INCOME') return ['The cheque this expense is linked to was not found.'];
  if (c.voided) return ['The linked cheque has been voided. Choose another cheque.'];
  if (c.status === 'BOUNCED') return ['The linked cheque bounced. Choose another cheque.'];
  // capacity: everything paid from a cheque (this expense included) can never exceed the cheque's amount
  const others = listEntries(tenantId).filter((x): x is ExpenseEntry => x.kind === 'EXPENSE' && !x.voided && x.fundedByIncomeId === c.id && x.id !== e.id);
  const usedByOthers = sumCentavos(others.map((x) => x.amountCents)) ?? 0;
  const left = c.amountCents - usedByOthers;
  if (e.amountCents > left) {
    return [`This expense (${formatPesos(e.amountCents)}) is more than what is left on cheque ${c.chequeNo || ''} (${formatPesos(Math.max(0, left))} of ${formatPesos(c.amountCents)}). Choose another funding source or another cheque.`];
  }
  return [];
}

export function createEntry(input: EntryInput, tenantId: string, actor: Actor, now: Date = new Date()): Result<LedgerEntry> {
  const e0 = clean(input);
  const errors = [...validateEntry(e0, { allowGeneral: e0.paymentMethod !== 'CHEQUE' }), ...linkErrors(e0, tenantId)];
  if (getEntry(tenantId, e0.id)) errors.push('An entry with this id already exists.');
  if (errors.length) return { ok: false, errors };
  const at = now.toISOString();
  const entry = {
    ...e0, tenantId, createdAt: at, createdBy: actor.name, updatedAt: at, updatedBy: actor.name, revision: 1,
    history: [{ at, by: actor.name, action: 'CREATE' }],
  } as LedgerEntry;
  const writeErr = writeVerified(entryKey(tenantId, entry.id), entry);
  if (!writeErr) {
    const isIncome = entry.kind === 'INCOME';
    const isCheque = isIncome && entry.paymentMethod === 'CHEQUE';
    const entityType = isCheque ? 'CHEQUE' : isIncome ? 'BALANCE' : 'EXPENSE';
    const entityName = isCheque
      ? `Cheque #${entry.chequeNo || entry.id.slice(0, 8)}`
      : isIncome
        ? `Balance (${entry.depositAccount || entry.bankName || 'Funds'})`
        : `Expense: ${entry.supplier} — ${entry.description}`;
    const summary = isCheque
      ? `Recorded project cheque #${entry.chequeNo || 'N/A'} for ${formatPesos(entry.amountCents)} from ${entry.payer} (${entry.projectTitle || entry.projectId})`
      : isIncome
        ? `Added balance of ${formatPesos(entry.amountCents)} into ${entry.depositAccount || entry.bankName || 'account'}`
        : `Recorded expense of ${formatPesos(entry.amountCents)} to ${entry.supplier} (${entry.description})`;

    recordAuditLog({
      tenantId,
      actor: { id: actor.id, name: actor.name },
      action: 'CREATE',
      entityType,
      entityId: entry.id,
      entityName,
      summary,
      details: {
        amountCents: entry.amountCents,
        grossCents: (entry as any).grossCents,
        vatCents: (entry as any).vatCents,
        supplier: (entry as any).supplier,
        supplierTin: (entry as any).supplierTin,
        receiptNo: (entry as any).receiptNo,
        chequeNo: (entry as any).chequeNo,
        depositAccount: (entry as any).depositAccount,
        fundingSource: (entry as any).fundingSource,
        fundingDetail: (entry as any).fundingDetail,
        paymentMethod: entry.paymentMethod,
        date: entry.date,
        projectId: entry.projectId,
      },
      timestamp: at,
    });

    if (entry.kind === 'EXPENSE' && Array.isArray(entry.lines)) {
      for (const l of entry.lines) {
        if (l.tagToInventory) {
          const isProjectExpense = Boolean(entry.projectId && entry.projectId !== GENERAL_PROJECT);
          saveInventoryItem(
            tenantId,
            {
              name: l.description,
              category: (l.inventoryCategory as any) || 'IT_EQUIPMENT',
              brand: l.brand,
              model: l.model,
              serialNo: l.serialNo,
              macAddress: l.macAddress,
              specifications: l.firmware ? `Firmware: ${l.firmware}` : undefined,
              qty: Math.max(1, Math.round(l.qtyMilli / 1000)),
              unitCostCents: l.unitCents,
              warehouse: l.warehouse?.trim() || 'Main Storage',
              status: isProjectExpense ? 'ALLOCATED_TO_PROJECT' : 'IN_STOCK',
              projectId: isProjectExpense ? entry.projectId : undefined,
              projectRef: isProjectExpense ? entry.projectRef : undefined,
              projectTitle: isProjectExpense ? entry.projectTitle : undefined,
              expenseId: entry.id,
              expenseLineId: l.id,
              supplier: entry.supplier,
              acquiredDate: entry.date,
              itemPhoto: l.itemPhoto,
              notes: l.notes,
            },
            actor.name,
          );
        }
      }
    }
  }
  return writeErr ? fail(writeErr) : { ok: true, value: entry };
}

const STALE = 'This entry was changed elsewhere (another device or tab) since you opened it. Close it and open it again so you do not overwrite that change.';

export function updateEntry(tenantId: string, id: string, input: EntryInput, actor: Actor, now: Date = new Date(), expectedRevision?: number): Result<LedgerEntry> {
  const prev = getEntry(tenantId, id);
  if (!prev) return fail('This entry no longer exists.');
  if (expectedRevision !== undefined && prev.revision !== expectedRevision) return fail(STALE);
  if (prev.voided) return fail('A voided entry cannot be edited. Restore it first.');
  if (input.id !== id) return fail('Entry id mismatch.');
  const next0 = clean({ ...input, id });
  if (next0.kind !== prev.kind) return fail('The type of an entry cannot be changed.');
  // an unchanged link stays editable (e.g. to attach a receipt) even if the cheque has since bounced; a NEW link must be valid
  const linkChanged = next0.kind === 'EXPENSE' && next0.fundedByIncomeId !== (prev as ExpenseEntry).fundedByIncomeId;
  // a new link, or a larger amount on an existing link, must fit; an unchanged link stays editable even if the cheque is gone
  const needsLinkCheck = next0.kind === 'EXPENSE' && !!next0.fundedByIncomeId && (linkChanged || next0.amountCents > prev.amountCents);
  const errors = [...validateEntry(next0, { allowGeneral: prev.projectId === GENERAL_PROJECT || next0.paymentMethod !== 'CHEQUE' }), ...(needsLinkCheck ? linkErrors(next0, tenantId) : [])];
  if (next0.kind === 'INCOME' && prev.kind === 'INCOME') {
    const spentFrom = listEntries(tenantId).filter((x): x is ExpenseEntry => x.kind === 'EXPENSE' && !x.voided && x.fundedByIncomeId === id);
    if (spentFrom.length) {
      const used = sumCentavos(spentFrom.map((x) => x.amountCents)) ?? 0;
      if (next0.status === 'BOUNCED' && prev.status !== 'BOUNCED') errors.push(`${spentFrom.length} expense${spentFrom.length > 1 ? 's are' : ' is'} paid from this cheque. Re-assign ${spentFrom.length > 1 ? 'them' : 'it'} to another funding source before marking it bounced.`);
      if (next0.amountCents < used) errors.push(`${formatPesos(used)} has already been spent from this cheque; its amount cannot be lowered to ${formatPesos(next0.amountCents)}.`);
    }
  }
  if (errors.length) return { ok: false, errors };
  const at = now.toISOString();
  const merged = { ...next0, tenantId, createdAt: prev.createdAt, createdBy: prev.createdBy } as LedgerEntry;
  const changes = diff(prev, merged);
  if (changes.length === 0) return { ok: true, value: prev };
  const entry = {
    ...merged, updatedAt: at, updatedBy: actor.name, revision: prev.revision + 1,
    history: [...prev.history, { at, by: actor.name, action: 'EDIT', changes }],
  } as LedgerEntry;
  const writeErr = writeVerified(entryKey(tenantId, id), entry);
  if (!writeErr) {
    const isIncome = entry.kind === 'INCOME';
    const isCheque = isIncome && entry.paymentMethod === 'CHEQUE';
    const entityType = isCheque ? 'CHEQUE' : isIncome ? 'BALANCE' : 'EXPENSE';
    const entityName = isCheque ? `Cheque #${entry.chequeNo || id.slice(0, 8)}` : isIncome ? `Balance (${entry.depositAccount || 'Funds'})` : `Expense: ${(entry as any).supplier || entry.description}`;
    recordAuditLog({
      tenantId,
      actor: { id: actor.id, name: actor.name },
      action: 'UPDATE',
      entityType,
      entityId: id,
      entityName,
      summary: `Updated ${entityType.toLowerCase()} ${entityName}: ${changes.map((c) => `${c.field} (${c.from} -> ${c.to})`).join(', ')}`,
      details: { changes, revision: entry.revision },
      timestamp: at,
    });

    if (entry.kind === 'EXPENSE' && Array.isArray(entry.lines)) {
      for (const l of entry.lines) {
        if (l.tagToInventory) {
          const isProjectExpense = Boolean(entry.projectId && entry.projectId !== GENERAL_PROJECT);
          saveInventoryItem(
            tenantId,
            {
              name: l.description,
              category: (l.inventoryCategory as any) || 'IT_EQUIPMENT',
              brand: l.brand,
              model: l.model,
              serialNo: l.serialNo,
              macAddress: l.macAddress,
              specifications: l.firmware ? `Firmware: ${l.firmware}` : undefined,
              qty: Math.max(1, Math.round(l.qtyMilli / 1000)),
              unitCostCents: l.unitCents,
              warehouse: l.warehouse?.trim() || 'Main Storage',
              status: isProjectExpense ? 'ALLOCATED_TO_PROJECT' : 'IN_STOCK',
              projectId: isProjectExpense ? entry.projectId : undefined,
              projectRef: isProjectExpense ? entry.projectRef : undefined,
              projectTitle: isProjectExpense ? entry.projectTitle : undefined,
              expenseId: entry.id,
              expenseLineId: l.id,
              supplier: entry.supplier,
              acquiredDate: entry.date,
              itemPhoto: l.itemPhoto,
              notes: l.notes,
            },
            actor.name,
          );
        }
      }
    }
  }
  return writeErr ? fail(writeErr) : { ok: true, value: entry };
}

export function voidEntry(
  tenantId: string,
  id: string,
  reason: string,
  actor: Actor,
  now: Date = new Date(),
  expectedRevision?: number,
  supervisor?: { id: string; name: string; role?: string; email?: string }
): Result<LedgerEntry> {
  const prev = getEntry(tenantId, id);
  if (!prev) return fail('This entry no longer exists.');
  if (expectedRevision !== undefined && prev.revision !== expectedRevision) return fail(STALE);
  if (prev.voided) return fail('This entry is already voided.');
  const why = reason.trim();
  if (why.length < 3) return fail('Give a reason for voiding (at least 3 characters).');
  if (prev.kind === 'INCOME') {
    const used = listEntries(tenantId).filter((x) => x.kind === 'EXPENSE' && !x.voided && x.fundedByIncomeId === id);
    if (used.length) return fail(`${used.length} expense${used.length > 1 ? 's are' : ' is'} paid from this cheque. Re-assign or void ${used.length > 1 ? 'them' : 'it'} first.`);
  }
  const at = now.toISOString();
  const approverNote = supervisor ? ` [Supervisor Approved: ${supervisor.name} (${supervisor.role})]` : '';
  const entry = {
    ...prev, voided: { at, by: actor.name, reason: `${why}${approverNote}` }, updatedAt: at, updatedBy: actor.name, revision: prev.revision + 1,
    history: [...prev.history, { at, by: actor.name, action: 'VOID', reason: `${why}${approverNote}` }],
  } as LedgerEntry;
  const writeErr = writeVerified(entryKey(tenantId, id), entry);
  if (!writeErr) {
    const isIncome = prev.kind === 'INCOME';
    const isCheque = isIncome && prev.paymentMethod === 'CHEQUE';
    const entityType = isCheque ? 'CHEQUE' : isIncome ? 'BALANCE' : 'EXPENSE';
    const entityName = isCheque ? `Cheque #${prev.chequeNo || id.slice(0, 8)}` : isIncome ? `Balance (${prev.depositAccount || 'Funds'})` : `Expense: ${(prev as any).supplier || prev.description}`;
    recordAuditLog({
      tenantId,
      actor: { id: actor.id, name: actor.name, role: supervisor?.role },
      action: 'VOID',
      entityType,
      entityId: id,
      entityName,
      summary: `VOIDED ${entityType.toLowerCase()} ${entityName}${supervisor ? ` (Approved by Supervisor: ${supervisor.name})` : ''} - Reason: ${why}`,
      details: {
        reason: why,
        previousAmountCents: prev.amountCents,
        approvedBy: supervisor || null,
        requestingActor: actor,
      },
      timestamp: at,
    });
  }
  return writeErr ? fail(writeErr) : { ok: true, value: entry };
}

export function deleteEntryPermanently(
  tenantId: string,
  id: string,
  reason: string,
  actor: Actor,
  supervisor: { id: string; name: string; role?: string; email?: string }
): Result<boolean> {
  const prev = getEntry(tenantId, id);
  if (!prev) return fail('This entry no longer exists.');
  const at = new Date().toISOString();
  safeRemoveItem(entryKey(tenantId, id));
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bidocs:ledger-updated', { detail: { tenantId } }));

  const isIncome = prev.kind === 'INCOME';
  const isCheque = isIncome && prev.paymentMethod === 'CHEQUE';
  const entityType = isCheque ? 'CHEQUE' : isIncome ? 'BALANCE' : 'EXPENSE';
  const entityName = isCheque
    ? `Cheque #${prev.chequeNo || id.slice(0, 8)}`
    : isIncome
    ? `Balance (${prev.depositAccount || 'Funds'})`
    : `Expense: ${(prev as any).supplier || prev.description}`;

  recordAuditLog({
    tenantId,
    actor: { id: actor.id, name: actor.name, role: supervisor.role },
    action: 'VOID',
    entityType,
    entityId: id,
    entityName,
    summary: `PERMANENTLY DELETED ${entityType.toLowerCase()} ${entityName} (Approved by Supervisor: ${supervisor.name} [${supervisor.role || 'Admin'}]) - Reason: ${reason}`,
    details: {
      deletedSnapshot: prev,
      reason,
      approvedBy: supervisor,
      requestingActor: actor,
      deletedAt: at,
    },
    timestamp: at,
  });

  return { ok: true, value: true };
}

export function restoreEntry(tenantId: string, id: string, actor: Actor, now: Date = new Date(), expectedRevision?: number): Result<LedgerEntry> {
  const prev = getEntry(tenantId, id);
  if (!prev) return fail('This entry no longer exists.');
  if (expectedRevision !== undefined && prev.revision !== expectedRevision) return fail(STALE);
  if (!prev.voided) return fail('This entry is not voided.');
  const relink = linkErrors(prev, tenantId);
  if (relink.length) return fail(...relink);
  const at = now.toISOString();
  const { voided: _gone, ...rest } = prev;
  const entry = {
    ...rest, updatedAt: at, updatedBy: actor.name, revision: prev.revision + 1,
    history: [...prev.history, { at, by: actor.name, action: 'RESTORE' }],
  } as LedgerEntry;
  const writeErr = writeVerified(entryKey(tenantId, id), entry);
  if (!writeErr) {
    recordAuditLog({
      tenantId,
      actor: { id: actor.id, name: actor.name },
      action: 'RESTORE',
      entityType: prev.kind === 'EXPENSE' ? 'EXPENSE' : (prev.paymentMethod === 'CHEQUE' ? 'CHEQUE' : 'BALANCE'),
      entityId: id,
      entityName: id,
      summary: `Restored previously voided entry #${id.slice(0, 8)}`,
      timestamp: at,
    });
  }
  return writeErr ? fail(writeErr) : { ok: true, value: entry };
}

// ───────────────────────────── project budget ─────────────────────────────

export interface ProjectBudget {
  /** Contract price the agency will pay (optional). */
  contractCents?: Centavos;
  /** Planned total cost of the project (optional). */
  budgetCents?: Centavos;
  updatedAt: string;
}

export function getBudget(tenantId: string, projectId: string): ProjectBudget | null {
  try {
    const b = JSON.parse(localStorage.getItem(budgetKey(tenantId, projectId)) || 'null');
    if (!b || typeof b !== 'object') return null;
    return {
      contractCents: isCents(b.contractCents) ? b.contractCents : undefined,
      budgetCents: isCents(b.budgetCents) ? b.budgetCents : undefined,
      updatedAt: String(b.updatedAt || ''),
    };
  } catch {
    return null;
  }
}

export function saveBudget(tenantId: string, projectId: string, b: Omit<ProjectBudget, 'updatedAt'>, actorName = 'Authorized User'): Result<ProjectBudget> {
  for (const v of [b.contractCents, b.budgetCents]) if (v !== undefined && !isCents(v)) return fail('Enter valid amounts.');
  const value: ProjectBudget = { ...b, updatedAt: new Date().toISOString() };
  const writeErr = writeVerified(budgetKey(tenantId, projectId), value);
  if (!writeErr) {
    recordAuditLog({
      tenantId,
      actor: { name: actorName },
      action: 'BUDGET_CHANGE',
      entityType: 'BUDGET',
      entityId: projectId,
      entityName: `Budget for ${projectId}`,
      summary: `Updated project budget: Contract ${formatPesos(b.contractCents ?? 0)}, Budget Ceiling ${formatPesos(b.budgetCents ?? 0)}`,
      details: { contractCents: b.contractCents, budgetCents: b.budgetCents },
    });
  }
  return writeErr ? fail(writeErr) : { ok: true, value };
}

// ───────────────────────────── receipts ─────────────────────────────

export const RECEIPT_MAX_BYTES = 12 * 1024 * 1024;
const RECEIPT_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
// Photos and scanned PDFs are shrunk by utils/fileCompression (company setting); the size limit below is checked on the stored size.
const dataUrlBytes = (u: string) => Math.floor(((u.length - u.indexOf(',') - 1) * 3) / 4);

/** Store receipt files for an entry (before the entry itself is saved) and return their references. */
export async function storeReceipts(tenantId: string, entryId: string, files: File[], startIndex = 0): Promise<Result<ReceiptRef[]>> {
  const refs: ReceiptRef[] = [];
  // a failure part-way must not leave the earlier files of this batch behind as untracked copies
  const abandon = async (...errors: string[]) => {
    for (const r of refs) await deletePdfData(r.id).catch(() => undefined);
    return fail(...errors);
  };
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!RECEIPT_MIMES.includes(f.type)) return abandon(`"${f.name}" is not supported. Upload a PDF, JPG, PNG or WEBP.`);
    if (f.size > RECEIPT_MAX_BYTES * 4) return abandon(`"${f.name}" is too large (max ${RECEIPT_MAX_BYTES / 1024 / 1024} MB).`);
    try {
      const prepared = await prepareUpload(f, { tenantId });
      const { dataUrl, mime } = prepared;
      const size = dataUrlBytes(dataUrl);
      if (size > RECEIPT_MAX_BYTES) return abandon(`"${f.name}" is too large (max ${RECEIPT_MAX_BYTES / 1024 / 1024} MB).`);
      const id = `ledger_rcpt_${tenantId}_${entryId}_${startIndex + i}_${Date.now().toString(36)}`;
      await savePdfData(id, dataUrl);
      if ((await loadPdfData(id)) !== dataUrl) return abandon(`"${f.name}" could not be saved. Free some browser storage and try again.`);
      const docType = (f as any).docType || (typeof (files[i] as any)?.docType === 'string' ? (files[i] as any).docType : undefined);
      refs.push({ id, name: prepared.fileName, mime, size, addedAt: new Date().toISOString(), docType });
    } catch (e) {
      return abandon(`"${f.name}" could not be saved: ${e instanceof Error ? e.message : 'unknown error'}`);
    }
  }
  return { ok: true, value: refs };
}

export const loadReceipt = (id: string): Promise<string | undefined> => loadPdfData(id);

/**
 * Flush and permanently delete all income and expense entries, project budgets, receipts, and audit trail for a tenant.
 * If tenantId is omitted, flushes all ledger records in browser storage.
 */
export async function flushAllLedgerEntries(tenantId?: string): Promise<{ deletedCount: number }> {
  const result = flushAllLedgerEntriesSync(tenantId);
  try {
    const keys = await listPdfKeys();
    const rcptPrefix = tenantId ? `ledger_rcpt_${tenantId}_` : 'ledger_rcpt_';
    for (const k of keys) {
      if (k.startsWith(rcptPrefix)) {
        await deletePdfData(k).catch(() => undefined);
      }
    }
  } catch {
    // ignore
  }
  return result;
}

/**
 * Synchronous flush of all localStorage keys for income and expenses.
 */
export function flushAllLedgerEntriesSync(tenantId?: string): { deletedCount: number } {
  if (typeof localStorage === 'undefined') return { deletedCount: 0 };
  const targetPrefix = tenantId ? `${PREFIX}${tenantId}_` : PREFIX;
  const budgetPrefix = tenantId ? `${BUDGET_PREFIX}${tenantId}_` : BUDGET_PREFIX;

  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k) continue;
    if (k.startsWith(targetPrefix) || k.startsWith(budgetPrefix)) {
      keysToRemove.push(k);
    }
  }

  for (const k of keysToRemove) {
    try {
      localStorage.removeItem(k);
    } catch {
      // ignore
    }
  }

  // Clear receipt blobs async in background
  try {
    listPdfKeys().then((keys) => {
      const rcptPrefix = tenantId ? `ledger_rcpt_${tenantId}_` : 'ledger_rcpt_';
      for (const k of keys) {
        if (k.startsWith(rcptPrefix)) {
          deletePdfData(k).catch(() => undefined);
        }
      }
    }).catch(() => undefined);
  } catch {
    // ignore
  }

  if (tenantId) {
    clearAuditLogs(tenantId);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('bidocs:ledger-updated', { detail: { tenantId } }));
    window.dispatchEvent(new CustomEvent('bidocs:audit_updated', { detail: { tenantId } }));
    window.dispatchEvent(new Event('storage'));
  }

  return { deletedCount: keysToRemove.length };
}


