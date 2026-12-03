import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Pencil, XCircle, Calculator, Clock, Eye,
  FileText, Paperclip, Building2, Receipt, ShieldCheck, FileCheck, Search, Filter, ArrowUpRight,
  ArrowDownLeft, Wallet, Landmark, Layers, LayoutDashboard, ReceiptText, Banknote, HelpCircle,
  Shield, ShieldAlert, Download, Calendar, History, Hash, ArrowUpDown, ArrowLeftRight, FileSpreadsheet, RotateCcw, Trash2,
  Briefcase, Coins, Smartphone, ArrowUpCircle, Scale, FolderTree, Tag, Plus, FileDown, Database
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatPesos, parsePesos, vatInside, type Centavos } from '../../utils/ledgerMoney';
import {
  CATEGORY_LABEL, CHEQUE_STATUS_LABEL, FUNDING_LABEL, INCOME_FUND_LABEL, PAY_METHOD_LABEL, RECEIPT_DOC_TYPE_LABEL,
  GENERAL_PROJECT, OPERATIONAL_LABEL, getCustomCategories, getCategoryOverrides, flushAllLedgerEntriesSync,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry, isBankTransferEntry, isCashOnHandEntry,
  type CustomCategory,
  type ExpenseCategory, type ExpenseEntry, type IncomeEntry, type LedgerEntry, type ProjectBudget, type ReceiptDocType, type FundingSource,
} from '../../utils/ledgerStore';
import { ManageCategoriesModal } from './ManageCategoriesModal';
import {
  getAuditLogs, verifyAuditIntegrity, filterAuditLogs, exportAuditCsv, backfillAuditLogsFromEntries,
  type AuditLogEntry, type AuditAction, type AuditEntityType
} from '../../utils/auditStore';
import {
  exportMasterTransactionsPdf,
  exportChequeRegisterPdf,
  exportExpensesBreakdownPdf,
  exportAuditTrailPdf,
} from '../../utils/reportPdfGenerators';
import type { Summary } from '../../utils/ledgerSummary';

export interface LedgerDashboardProps {
  summary: Summary;
  budget: ProjectBudget | null;
  scopeLabel: string;
  singleProject: boolean;
  projectLabel: (id: string) => string;
  onEditBudget?(): void;
  onOpenEntry(id: string): void;
  onEditEntry?: (entry: LedgerEntry) => void;
  damagedKeys: string[];
  entries?: LedgerEntry[];
  tenantId?: string;
}

type DashboardSection = 'overview' | 'all_transactions' | 'vat_efps' | 'expenses_detail' | 'taxes_withheld' | 'cheques' | 'audit_trail';

const card = 'rounded-2xl border border-slate-700/70 bg-slate-900/80 p-4';
const subLine = 'text-[11px] text-slate-400 font-mono flex items-center justify-between gap-2';

/** Whole-number percent of a part, integer math only (display only; the amounts shown stay exact). */
const pct = (part: Centavos, whole: Centavos): number => (whole > 0 ? Math.round((part * 100) / whole) : 0);

const Kpi: React.FC<{
  label: string;
  value: string;
  tone?: 'in' | 'out' | 'neutral' | 'warn';
  accentColor?: 'emerald' | 'cyan' | 'rose' | 'amber';
  icon?: React.ReactNode;
  onClick?: () => void;
  clickableHint?: string;
  children?: React.ReactNode;
}> = ({ label, value, tone = 'neutral', accentColor, icon, onClick, clickableHint = 'Click to view detailed transactions', children }) => {
  const color = accentColor === 'cyan' ? 'text-cyan-300' : accentColor === 'amber' ? 'text-amber-300' : tone === 'in' ? 'text-emerald-300' : tone === 'out' ? 'text-rose-300' : tone === 'warn' ? 'text-amber-300' : 'text-white';
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
      className={`${card} ${onClick ? 'cursor-pointer hover:border-blue-500/80 hover:bg-slate-800/80 transition group relative' : ''}`}
      title={onClick ? clickableHint : undefined}
    >
      <div className="flex items-center justify-between gap-1">
        <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400 group-hover:text-blue-300 transition flex items-center gap-1.5">
          {icon}
          <span>{label}</span>
        </p>
        {onClick && (
          <span className="text-[10px] text-blue-400 opacity-70 group-hover:opacity-100 flex items-center gap-0.5 transition font-semibold">
            <span>View Details</span>
            <ArrowUpRight className="w-3 h-3" />
          </span>
        )}
      </div>
      <p className={`mt-1 text-2xl sm:text-[26px] font-black font-mono break-words ${color}`}>{value}</p>
      {children && <div className="mt-2 space-y-0.5">{children}</div>}
    </div>
  );
};

const BarList: React.FC<{
  title: string;
  rows: { key: string; label: string; cents: Centavos; note?: string; accent?: string; onClick?: () => void }[];
  total: Centavos;
  footer?: React.ReactNode;
  empty?: string;
  onRowClick?: (r: { key: string; label: string; cents: Centavos }) => void;
}> = ({ title, rows, total, footer, empty = 'No expenses recorded yet.', onRowClick }) => (
  <section className={card} aria-label={title}>
    <div className="flex items-center justify-between mb-3">
      <h3 className="text-sm font-bold text-white">{title}</h3>
      {onRowClick && rows.length > 0 && (
        <span className="text-[10px] text-blue-400 font-medium">Click row to filter</span>
      )}
    </div>
    {rows.length === 0 ? (
      <p className="text-xs text-slate-500">{empty}</p>
    ) : (
      <ul className="space-y-2.5">
        {rows.map((r) => {
          const clickHandler = r.onClick || (onRowClick ? () => onRowClick(r) : undefined);
          return (
            <li
              key={r.key}
              onClick={clickHandler}
              role={clickHandler ? 'button' : undefined}
              tabIndex={clickHandler ? 0 : undefined}
              className={clickHandler ? 'cursor-pointer hover:bg-slate-800/60 p-1.5 -mx-1.5 rounded-lg transition group' : ''}
              title={clickHandler ? `Click to view transactions for ${r.label}` : undefined}
            >
              <div className="flex items-baseline justify-between gap-3 text-xs">
                <span className={`text-slate-200 truncate ${clickHandler ? 'group-hover:text-blue-300 font-medium transition flex items-center gap-1.5' : ''}`}>
                  {clickHandler && <span className="w-1.5 h-1.5 rounded-full bg-blue-400 opacity-60 group-hover:opacity-100" />}
                  {r.label}{r.note && <span className="text-slate-500"> · {r.note}</span>}
                </span>
                <span className="font-mono text-slate-100 shrink-0">
                  {formatPesos(r.cents)} <span className="text-slate-500">({pct(r.cents, total)}%)</span>
                </span>
              </div>
              <div className="mt-1 h-2 rounded-full bg-slate-800 overflow-hidden" role="presentation">
                <div className={`h-full rounded-full transition-all ${r.accent || 'bg-rose-500/80'} ${clickHandler ? 'group-hover:brightness-125' : ''}`} style={{ width: `${Math.max(2, pct(r.cents, total))}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    )}
    {footer}
  </section>
);

export const LedgerDashboard: React.FC<LedgerDashboardProps> = ({
  summary: s,
  budget,
  scopeLabel,
  singleProject,
  projectLabel,
  onEditBudget,
  onOpenEntry,
  onEditEntry,
  damagedKeys,
  entries = [],
  tenantId = '',
}) => {
  const { currentTenant } = useAuth();
  const companyName = currentTenant?.companyName || 'BiDOCS Enterprise';
  const [activeSection, setActiveSection] = useState<DashboardSection>('overview');
  const [showAllSuppliers, setShowAllSuppliers] = useState(false);
  const reconciled = s.reconciliation.ok && damagedKeys.length === 0;
  const [showChecks, setShowChecks] = useState(!reconciled);

  // Custom categories & overrides for tenant
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(() => (tenantId ? getCustomCategories(tenantId) : []));
  const [overrides, setOverrides] = useState<Record<string, string>>(() => (tenantId ? getCategoryOverrides(tenantId) : {}));
  const [showCategoriesModal, setShowCategoriesModal] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    const handler = () => {
      setCustomCategories(getCustomCategories(tenantId));
      setOverrides(getCategoryOverrides(tenantId));
    };
    window.addEventListener('bidocs:categories_updated', handler);
    return () => window.removeEventListener('bidocs:categories_updated', handler);
  }, [tenantId]);

  const customCatMap = useMemo(() => {
    const map = new Map<string, string>();
    customCategories.forEach((c) => map.set(c.id, c.label));
    return map;
  }, [customCategories]);

  const catLabel = useCallback((cat: string) => overrides[cat] || CATEGORY_LABEL[cat] || customCatMap.get(cat) || cat, [customCatMap, overrides]);

  // ── GLOBAL TRANSACTION & DATE FILTER STATES (CROSS-DASHBOARD) ──
  const [globalDateFrom, setGlobalDateFrom] = useState('');
  const [globalDateTo, setGlobalDateTo] = useState('');
  const [globalTxType, setGlobalTxType] = useState<string>('ALL');
  const [globalSearch, setGlobalSearch] = useState('');

  // ── AUDIT TRAIL STATES (Zero-Memory On-Demand Mode) ──
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditLoaded, setAuditLoaded] = useState(false);
  const [auditActionFilter, setAuditActionFilter] = useState<AuditAction | 'ALL'>('ALL');
  const [auditEntityFilter, setAuditEntityFilter] = useState<AuditEntityType | 'ALL'>('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditExpandedId, setAuditExpandedId] = useState<string | null>(null);

  // ── FLUSH STATES ──
  const [showFlushModal, setShowFlushModal] = useState(false);
  const [flushSuccess, setFlushSuccess] = useState(false);

  const handleFlushConfirmed = () => {
    flushAllLedgerEntriesSync(tenantId);
    setShowFlushModal(false);
    setFlushSuccess(true);
    setTimeout(() => setFlushSuccess(false), 6000);
  };

  // Sync and backfill audit logs
  useEffect(() => {
    if (!tenantId) return;
    if (entries.length > 0) {
      backfillAuditLogsFromEntries(tenantId, entries as any);
    }
    setAuditLogs(getAuditLogs(tenantId));
    const handler = () => setAuditLogs(getAuditLogs(tenantId));
    window.addEventListener('bidocs:audit_updated', handler);
    return () => window.removeEventListener('bidocs:audit_updated', handler);
  }, [tenantId, entries]);

  // Section switcher listener (allows external buttons to navigate directly to sections like audit_trail)
  useEffect(() => {
    const onSwitch = (e: any) => {
      if (e.detail && typeof e.detail === 'string') {
        setActiveSection(e.detail as DashboardSection);
      }
    };
    window.addEventListener('bidocs:switch_dashboard_section', onSwitch);
    return () => window.removeEventListener('bidocs:switch_dashboard_section', onSwitch);
  }, []);

  const auditIntegrity = useMemo(() => {
    return verifyAuditIntegrity(tenantId);
  }, [tenantId, auditLogs]);

  // Quick preset helper
  const setDatePreset = (preset: 'ALL' | 'TODAY' | 'THIS_MONTH' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'THIS_YEAR') => {
    const now = new Date();
    const y = now.getFullYear();
    const pad = (n: number) => String(n).padStart(2, '0');
    if (preset === 'ALL') {
      setGlobalDateFrom('');
      setGlobalDateTo('');
    } else if (preset === 'TODAY') {
      const today = `${y}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      setGlobalDateFrom(today);
      setGlobalDateTo(today);
    } else if (preset === 'THIS_MONTH') {
      const m = now.getMonth() + 1;
      const lastDay = new Date(y, m, 0).getDate();
      setGlobalDateFrom(`${y}-${pad(m)}-01`);
      setGlobalDateTo(`${y}-${pad(m)}-${pad(lastDay)}`);
    } else if (preset === 'Q1') {
      setGlobalDateFrom(`${y}-01-01`);
      setGlobalDateTo(`${y}-03-31`);
    } else if (preset === 'Q2') {
      setGlobalDateFrom(`${y}-04-01`);
      setGlobalDateTo(`${y}-06-30`);
    } else if (preset === 'Q3') {
      setGlobalDateFrom(`${y}-07-01`);
      setGlobalDateTo(`${y}-09-30`);
    } else if (preset === 'Q4') {
      setGlobalDateFrom(`${y}-10-01`);
      setGlobalDateTo(`${y}-12-31`);
    } else if (preset === 'THIS_YEAR') {
      setGlobalDateFrom(`${y}-01-01`);
      setGlobalDateTo(`${y}-12-31`);
    }
  };

  // Expense search & filter states for detailed ledger
  const [expenseSearch, setExpenseSearch] = useState('');
  const [expenseCatFilter, setExpenseCatFilter] = useState<string>('ALL');
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
  const [expenseVatFilter, setExpenseVatFilter] = useState<'ALL' | 'WITH_VAT' | 'NO_VAT'>('ALL');
  const [expenseClaimFilter, setExpenseClaimFilter] = useState<'ALL' | 'CLAIMABLE' | 'UNCLAIMABLE'>('ALL');

  // Cheque search & filter states
  const [chequeSearch, setChequeSearch] = useState('');

  // ── ACTIVE FILTERED ENTRIES ──
  const activeEntries = useMemo(() => {
    return (entries || []).filter((e) => {
      const txDate = e.date || (e as any).chequeDate || (e as any).depositDate || e.createdAt?.slice(0, 10) || '';
      if (globalDateFrom && txDate < globalDateFrom) return false;
      if (globalDateTo && txDate > globalDateTo) return false;

      const isTransfer = isTransferEntry(e);
      const isBalance = isBeginningBalanceEntry(e);
      const isCheque = isRealChequeEntry(e);
      const isBankTx = isBankTransferEntry(e);
      const isCashIn = isCashOnHandEntry(e);

      if (globalTxType === 'CHEQUE') {
        if (!isCheque) return false;
      } else if (globalTxType === 'EXPENSE') {
        if (e.kind !== 'EXPENSE' || isTransfer) return false;
      } else if (globalTxType === 'BALANCE') {
        if (!isBalance) return false;
      } else if (globalTxType === 'BANK_TRANSFER') {
        if (!isBankTx) return false;
      } else if (globalTxType === 'CASH_INFLOW') {
        if (!isCashIn) return false;
      } else if (globalTxType === 'TRANSFER') {
        if (!isTransfer) return false;
      } else if (globalTxType === 'WITH_VAT') {
        const vat = e.kind === 'EXPENSE' ? (e.vatCents ?? 0) : (!isBalance && (e as any).grossCents ? (vatInside((e as any).grossCents) ?? 0) : 0);
        if (!vat || vat <= 0) return false;
      } else if (globalTxType === 'EFPS_CLAIMABLE') {
        if (e.kind !== 'EXPENSE' || !(e.vatCents && e.vatCents > 0 && e.supplierTin && e.receiptNo)) return false;
      } else if (globalTxType === 'MISSING_RECEIPTS') {
        if (e.voided || (e.receipts && e.receipts.length > 0)) return false;
      }

      if (globalSearch.trim()) {
        const q = globalSearch.trim().toLowerCase();
        const pLabel = e.projectId === GENERAL_PROJECT ? (isBalance ? 'Starting Capital / Balance' : OPERATIONAL_LABEL) : projectLabel(e.projectId);
        const hay = [
          e.description,
          (e as any).supplier,
          (e as any).payer,
          (e as any).chequeNo,
          (e as any).referenceNo,
          (e as any).receiptNo,
          (e as any).voucherNo,
          (e as any).bankName,
          (e as any).depositAccount,
          (e as any).fundingDetail,
          pLabel,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [entries, globalDateFrom, globalDateTo, globalTxType, globalSearch, projectLabel]);

  const allIncomeEntries = useMemo(
    () => activeEntries.filter((e): e is IncomeEntry => e.kind === 'INCOME' && !e.voided),
    [activeEntries],
  );

  const realChequeEntries = useMemo(
    () => activeEntries.filter((e): e is IncomeEntry => e.kind === 'INCOME' && !e.voided && isRealChequeEntry(e)),
    [activeEntries],
  );

  const balanceEntries = useMemo(
    () => activeEntries.filter((e): e is IncomeEntry => e.kind === 'INCOME' && !e.voided && isBeginningBalanceEntry(e)),
    [activeEntries],
  );

  const chequeEntries = realChequeEntries;

  const expenseEntries = useMemo(
    () => activeEntries.filter((e): e is ExpenseEntry => e.kind === 'EXPENSE' && !e.voided),
    [activeEntries],
  );

  const filteredMoneyIn = useMemo(() => {
    return allIncomeEntries.reduce((acc, c) => (c.status !== 'BOUNCED' ? acc + c.amountCents : acc), 0);
  }, [allIncomeEntries]);

  const filteredMoneyOut = useMemo(() => {
    return expenseEntries.reduce((acc, exp) => acc + exp.amountCents, 0);
  }, [expenseEntries]);

  const handleExportFilteredCsv = () => {
    const headers = [
      'Transaction Date',
      'Time',
      'Type',
      'Project',
      'Supplier / Procuring Entity / Payer',
      'Description / Particulars',
      'Payment Method',
      'Source / E-Wallet / Bank',
      'Ref / Cheque No.',
      'Gross / Awarded Contract Price',
      'Deductions / Withheld Taxes',
      '12% VAT',
      'Money In (Pesos)',
      'Money Out (Pesos)',
      'Status',
    ];

    const escape = (v: unknown) => `"${String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`; // a leading = + - @ never runs as a spreadsheet formula

    const rows = activeEntries.map((e) => {
      const isIncome = e.kind === 'INCOME';
      const isTransfer = isTransferEntry(e);
      const isBalance = isBeginningBalanceEntry(e);
      const isRealCheque = isRealChequeEntry(e);

      const typeLabel = isTransfer ? 'TRANSFER' : isBalance ? 'STARTING_BALANCE' : isRealCheque ? 'CHEQUE_INCOME' : 'EXPENSE';
      const pLabel = e.projectId === GENERAL_PROJECT ? (isBalance ? 'Starting Capital / Balance' : OPERATIONAL_LABEL) : projectLabel(e.projectId);
      const party = isBalance ? ((e as any).depositAccount || (e as any).payer || 'Company Funds') : isIncome ? (e as any).payer : (e as any).supplier;
      const gross = isBalance ? '' : isIncome ? ((e as any).grossCents ? ((e as any).grossCents / 100).toFixed(2) : (e.amountCents / 100).toFixed(2)) : '';
      const deductions = isBalance ? '' : isIncome ? ((((e as any).deductions || []).reduce((s: number, d: any) => s + d.amountCents, 0) / 100).toFixed(2)) : '';
      const vat = isBalance ? '0.00' : isIncome ? ((e as any).grossCents ? ((vatInside((e as any).grossCents) ?? 0) / 100).toFixed(2) : '0.00') : ((e as any).vatCents ? (((e as any).vatCents / 100)).toFixed(2) : '0.00');
      const moneyIn = isIncome ? (e.amountCents / 100).toFixed(2) : '';
      const moneyOut = !isIncome ? (e.amountCents / 100).toFixed(2) : '';
      const fundSource = isIncome ? (e as any).depositAccount : ((e as any).fundingDetail || FUNDING_LABEL[(e as any).fundingSource as FundingSource] || (e as any).fundingSource);
      const refNo = isBalance ? ((e as any).chequeNo || 'STARTING-BAL') : isIncome ? (e as any).chequeNo : (e as any).referenceNo || (e as any).receiptNo;

      return [
        e.date || (e as any).chequeDate || e.createdAt.slice(0, 10),
        (e as any).depositTime || '',
        typeLabel,
        pLabel,
        party,
        e.description,
        PAY_METHOD_LABEL[e.paymentMethod] || e.paymentMethod,
        fundSource,
        refNo,
        gross,
        deductions,
        vat,
        moneyIn,
        moneyOut,
        isIncome ? (e as any).status : 'RECORDED',
      ].map(escape).join(',');
    });

    const csv = [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledger-report-${globalDateFrom || 'start'}-to-${globalDateTo || 'current'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportAuditCsv = () => {
    const filtered = filterAuditLogs(auditLogs, {
      dateFrom: globalDateFrom || undefined,
      dateTo: globalDateTo || undefined,
      action: auditActionFilter,
      entityType: auditEntityFilter,
      search: auditSearch || undefined,
    });
    const csv = exportAuditCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `system-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportFilteredPdf = () => {
    exportMasterTransactionsPdf({
      tenantName: companyName,
      entries: activeEntries,
      filterSummary: globalDateFrom || globalDateTo ? `${globalDateFrom || 'Start'} to ${globalDateTo || 'Current'}` : undefined,
    });
  };

  const handleExportChequesPdf = () => {
    exportChequeRegisterPdf({
      tenantName: companyName,
      cheques: filteredCheques,
    });
  };

  const handleExportExpensesPdf = () => {
    exportExpensesBreakdownPdf({
      tenantName: companyName,
      expenses: expenseEntries,
      categoryFilter: expenseCatFilter !== 'ALL' ? expenseCatFilter : undefined,
    });
  };

  const handleExportAuditPdf = () => {
    const filtered = filterAuditLogs(auditLogs, {
      dateFrom: globalDateFrom || undefined,
      dateTo: globalDateTo || undefined,
      action: auditActionFilter,
      entityType: auditEntityFilter,
      search: auditSearch || undefined,
    });
    exportAuditTrailPdf({
      tenantName: companyName,
      logs: filtered,
      integrity: auditIntegrity,
      filterSummary: globalDateFrom || globalDateTo ? `${globalDateFrom || 'Start'} to ${globalDateTo || 'Current'}` : undefined,
    });
  };

  // ── VAT & BIR EFPS CALCULATIONS ──
  // Output VAT on Client Billings / Cheques: Gross / 1.12 * 12%
  const salesVatAnalysis = useMemo(() => {
    let grossCents = 0;
    let netSalesCents = 0;
    let outputVatCents = 0;
    let vat5WithheldCents = 0;

    chequeEntries.forEach((c) => {
      if (c.status === 'BOUNCED' || isBeginningBalanceEntry(c) || isTransferEntry(c)) return;
      const billingGross = c.grossCents && c.grossCents > 0 ? c.grossCents : c.amountCents;
      grossCents += billingGross;
      const vat = vatInside(billingGross) ?? 0;
      outputVatCents += vat;
      netSalesCents += (billingGross - vat);

      const dVat5 = c.deductions.find((d) => d.label.toLowerCase().includes('5%') || (d.label.toLowerCase().includes('vat') && !d.label.toLowerCase().includes('12%')));
      if (dVat5) vat5WithheldCents += dVat5.amountCents;
    });

    return {
      grossCents,
      netSalesCents,
      outputVatCents,
      vat5WithheldCents,
    };
  }, [chequeEntries]);

  // Purchases Input VAT
  const purchasesVatAnalysis = useMemo(() => {
    let grossPurchasesCents = 0;
    let netPurchasesCents = 0;
    let inputVatTotalCents = 0;
    let claimableInputVatCents = 0;
    let unclaimableInputVatCents = 0;
    let withVatCount = 0;

    expenseEntries.forEach((e) => {
      grossPurchasesCents += e.amountCents;
      const vat = e.vatCents ?? 0;
      if (vat > 0) {
        withVatCount++;
        inputVatTotalCents += vat;
        netPurchasesCents += (e.amountCents - vat);
        if (e.supplierTin && e.receiptNo) {
          claimableInputVatCents += vat;
        } else {
          unclaimableInputVatCents += vat;
        }
      } else {
        netPurchasesCents += e.amountCents;
      }
    });

    return {
      grossPurchasesCents,
      netPurchasesCents,
      inputVatTotalCents,
      claimableInputVatCents,
      unclaimableInputVatCents,
      withVatCount,
    };
  }, [expenseEntries]);

  // Net Quarterly VAT Payable = Output VAT - Claimable Input VAT - 5% Withholding VAT (2307)
  const netVatPayableCents = useMemo(() => {
    return salesVatAnalysis.outputVatCents - purchasesVatAnalysis.claimableInputVatCents - salesVatAnalysis.vat5WithheldCents;
  }, [salesVatAnalysis, purchasesVatAnalysis]);

  // ── EXPENSES CATEGORY SUMMARY TABLE ──
  const expensesCategorySummary = useMemo(() => {
    const map = new Map<ExpenseCategory, { count: number; totalCents: Centavos; vatCents: Centavos; netCents: Centavos }>();
    expenseEntries.forEach((e) => {
      const cur = map.get(e.category) || { count: 0, totalCents: 0, vatCents: 0, netCents: 0 };
      const vat = e.vatCents ?? 0;
      cur.count++;
      cur.totalCents += e.amountCents;
      cur.vatCents += vat;
      cur.netCents += (e.amountCents - vat);
      map.set(e.category, cur);
    });

    return Array.from(map.entries())
      .map(([cat, data]) => ({
        category: cat,
        label: catLabel(cat),
        ...data,
      }))
      .sort((a, b) => b.totalCents - a.totalCents);
  }, [expenseEntries, catLabel]);

  // ── FILTERED EXPENSES TRANSACTION LIST ──
  const filteredExpenses = useMemo(() => {
    const q = expenseSearch.trim().toLowerCase();
    return expenseEntries.filter((e) => {
      if (expenseCatFilter !== 'ALL' && e.category !== expenseCatFilter) return false;
      const vat = e.vatCents ?? 0;
      if (expenseVatFilter === 'WITH_VAT' && vat <= 0) return false;
      if (expenseVatFilter === 'NO_VAT' && vat > 0) return false;

      const isClaimable = Boolean(vat > 0 && e.supplierTin && e.receiptNo);
      if (expenseClaimFilter === 'CLAIMABLE' && !isClaimable) return false;
      if (expenseClaimFilter === 'UNCLAIMABLE' && (vat <= 0 || isClaimable)) return false;

      if (!q) return true;
      const pLabel = e.projectId === GENERAL_PROJECT ? OPERATIONAL_LABEL : projectLabel(e.projectId);
      const text = [
        e.description,
        e.supplier,
        e.supplierTin,
        e.receiptNo,
        e.fundingDetail,
        FUNDING_LABEL[e.fundingSource],
        catLabel(e.category),
        pLabel,
        ...e.lines.map((l) => `${l.description} ${l.brand || ''} ${l.model || ''} ${l.serialNo || ''} ${l.notes || ''}`),
      ].join(' ').toLowerCase();

      return text.includes(q);
    });
  }, [expenseEntries, expenseSearch, expenseCatFilter, expenseVatFilter, expenseClaimFilter, projectLabel, catLabel]);

  // ── FILTERED CHEQUES REGISTER ──
  const filteredCheques = useMemo(() => {
    const q = chequeSearch.trim().toLowerCase();
    if (!q) return chequeEntries;
    return chequeEntries.filter((c) => {
      const pLabel = projectLabel(c.projectId);
      const text = [
        c.chequeNo,
        c.bankName,
        c.issuingBank,
        c.payer,
        c.depositAccount,
        c.voucherNo,
        c.description,
        pLabel,
      ].join(' ').toLowerCase();
      return text.includes(q);
    });
  }, [chequeEntries, chequeSearch, projectLabel]);

  const nothing = s.counts.income === 0 && s.counts.expense === 0 && s.counts.voided === 0 && damagedKeys.length === 0;
  if (nothing) {
    return (
      <div className={`${card} text-center py-10`}>
        <p className="text-sm font-bold text-white">No income or expenses recorded for {scopeLabel} yet</p>
        <p className="mt-2 text-xs text-slate-400 max-w-md mx-auto">
          Record each project cheque you receive and every peso you spend. Totals, breakdowns and the centavo-by-centavo check appear here as soon as you add the first entry.
        </p>
      </div>
    );
  }

  const spent = s.spentCents;
  const budgetCents = budget?.budgetCents;
  const remaining = budgetCents !== undefined ? budgetCents - spent : undefined;
  const budgetUsed = budgetCents ? pct(spent, budgetCents) : 0;

  const categoryRows = (Object.entries(s.byCategory) as [string, Centavos][])
    .sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ key: k, label: catLabel(k), cents: c }));
  const methodRows = (Object.entries(s.byMethod) as [keyof typeof PAY_METHOD_LABEL, Centavos][])
    .sort((a, b) => b[1] - a[1]).map(([k, c]) => ({
      key: k, label: PAY_METHOD_LABEL[k] ?? k, cents: c,
      accent: k === 'CASH' ? 'bg-amber-400/80' : k === 'BANK_TRANSFER' ? 'bg-sky-400/80' : 'bg-rose-500/80',
    }));
  const fundingRows = (Object.entries(s.byFunding) as [keyof typeof FUNDING_LABEL, Centavos][])
    .sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ key: k, label: FUNDING_LABEL[k] ?? k, cents: c, accent: k === 'OWNER_ADVANCE' ? 'bg-amber-400/80' : undefined }));
  const incomeSourceRows = (Object.entries(s.incomeBySource) as [keyof typeof INCOME_FUND_LABEL, Centavos][])
    .sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ key: k, label: INCOME_FUND_LABEL[k] ?? k, cents: c, accent: 'bg-emerald-500/80' }));
  const supplierRows = (showAllSuppliers ? s.bySupplier : s.bySupplier.slice(0, 10)).map((x) => ({
    key: x.name, label: x.name, cents: x.cents, note: `${x.count} ${x.count === 1 ? 'entry' : 'entries'}`,
  }));

  const cash = s.byMethod.CASH ?? 0;
  const bank = s.byMethod.BANK_TRANSFER ?? 0;
  const monthMax = Math.max(1, ...s.byMonth.map((m) => Math.max(m.incomeCents, m.spentCents)));

  const attention: React.ReactNode[] = [];
  if (damagedKeys.length > 0 || s.damaged.length > 0) {
    attention.push(
      <li key="damaged" className="rounded-xl border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200">
        <p className="font-bold flex items-center gap-1.5"><XCircle className="w-4 h-4 shrink-0" /> Damaged records found. Do not rely on these totals until this is fixed.</p>
        {damagedKeys.length > 0 && <p className="mt-1">{damagedKeys.length} stored record{damagedKeys.length === 1 ? ' could' : 's could'} not be read and {damagedKeys.length === 1 ? 'is' : 'are'} NOT counted in any total.</p>}
        {s.damaged.map((d) => (
          <p key={d.id} className="mt-1">
            <button type="button" onClick={() => onOpenEntry(d.id)} className="underline font-semibold cursor-pointer">Open entry</button>
            <span className="font-mono text-rose-300/90"> {d.problems.join(' · ')}</span>
          </p>
        ))}
      </li>,
    );
  }
  if (s.fundingProblems.length > 0) {
    attention.push(
      <li key="funding" className="rounded-xl border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200">
        <p className="font-bold flex items-center gap-1.5"><XCircle className="w-4 h-4 shrink-0" /> Funding does not add up: an expense is not backed by a valid cheque.</p>
        <ul className="mt-1.5 space-y-1.5">
          {s.fundingProblems.map((f) => (
            <li key={`${f.id}-${f.problem}`} className="flex flex-wrap items-center gap-2">
              <span>{f.problem}</span>
              <button type="button" onClick={() => onOpenEntry(f.id)} className="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-600 text-slate-100 text-[11px] font-semibold cursor-pointer hover:bg-slate-700">Open</button>
            </li>
          ))}
        </ul>
      </li>,
    );
  }
  if (s.missingReceipts.count > 0) {
    attention.push(
      <li
        key="receipts"
        onClick={() => {
          setGlobalTxType('MISSING_RECEIPTS');
          setActiveSection('all_transactions');
        }}
        className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-xs text-amber-200 cursor-pointer hover:bg-amber-950/60 transition flex flex-wrap items-center justify-between gap-2 group"
        title="Click to view all entries without receipts attached"
      >
        <div>
          <span className="font-bold flex items-center gap-1.5 group-hover:text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            {s.missingReceipts.count} {s.missingReceipts.count === 1 ? 'entry has' : 'entries have'} no receipt attached
          </span>
          <p className="mt-0.5 text-amber-300/80">
            Totalling <span className="font-mono font-bold text-amber-100">{formatPesos(s.missingReceipts.cents)}</span>. Upload the receipt or cheque photo so every peso is backed by paper.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-amber-900/60 border border-amber-700/80 text-amber-200 font-bold text-[11px] flex items-center gap-1 group-hover:bg-amber-800 transition">
          View missing receipt entries <ArrowUpRight className="w-3.5 h-3.5" />
        </span>
      </li>,
    );
  }
  if (s.vat.unclaimable.count > 0) {
    const ids = s.vat.unclaimable.ids;
    attention.push(
      <li key="vat" className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-xs text-amber-200">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            <span className="font-bold">{s.vat.unclaimable.count} {s.vat.unclaimable.count === 1 ? 'expense carries' : 'expenses carry'} <span className="font-mono">{formatPesos(s.vat.unclaimable.cents)}</span> of VAT</span>
            {' '}but {s.vat.unclaimable.count === 1 ? 'has' : 'have'} no supplier TIN or receipt/invoice number — that VAT cannot be claimed as input VAT in BIR eFPS Form 2550Q.
          </p>
          <button
            type="button"
            onClick={() => {
              setExpenseClaimFilter('UNCLAIMABLE');
              setActiveSection('expenses_detail');
            }}
            className="px-2.5 py-1 rounded-lg bg-amber-900/60 border border-amber-700/80 text-amber-200 font-bold text-[11px] flex items-center gap-1 hover:bg-amber-800 transition cursor-pointer"
          >
            Filter in Expenses <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {ids.slice(0, 5).map((id, i) => (
            <button key={id} type="button" onClick={() => onOpenEntry(id)} className="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-600 text-slate-100 text-[11px] font-semibold cursor-pointer hover:bg-slate-700 flex items-center gap-1">
              <Eye className="w-3 h-3 text-blue-400" />
              Open #{i + 1}
            </button>
          ))}
          {ids.length > 5 && <span className="text-[11px]">and {ids.length - 5} more</span>}
        </div>
      </li>,
    );
  }
  for (const d of s.duplicates) {
    attention.push(
      <li key={`dup-${d.label}`} className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 text-xs text-amber-200">
        <p className="font-bold">Possible duplicate: <span className="font-normal">{d.label}</span></p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {d.ids.map((id, i) => (
            <button key={id} type="button" onClick={() => onOpenEntry(id)} className="px-2 py-1 rounded-lg bg-slate-800 border border-slate-600 text-slate-100 text-[11px] font-semibold cursor-pointer hover:bg-slate-700">
              Entry {i + 1}
            </button>
          ))}
        </div>
      </li>,
    );
  }
  if (s.incomeBouncedCents > 0) {
    attention.push(
      <li key="bounced" className="rounded-xl border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200">
        <span className="font-bold">Bounced / returned cheques: <span className="font-mono">{formatPesos(s.incomeBouncedCents)}</span></span>{' '}
        is NOT counted as received. Follow up with the payer.
      </li>,
    );
  }
  if (s.voided.count > 0) {
    attention.push(
      <li key="voided" className="rounded-xl border border-slate-600 bg-slate-800/60 p-3 text-xs text-slate-300">
        <span className="font-bold">{s.voided.count} voided {s.voided.count === 1 ? 'entry' : 'entries'}</span> kept on record, excluded from totals:
        {' '}<span className="font-mono">{formatPesos(s.voided.incomeCents)}</span> cheques, <span className="font-mono">{formatPesos(s.voided.expenseCents)}</span> expenses. See "Voided" in the records list.
      </li>,
    );
  }

  return (
    <div className="space-y-5">
      {/* ─────────────────────────────────────────────────────────────
          GLOBAL REPORT FILTER BAR (DATE & TRANSACTION FILTERING)
          ───────────────────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-slate-700/80 bg-slate-900/90 p-4 space-y-3" aria-label="Global Report Filters">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-blue-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              Interactive Report Filter &amp; Date Range
            </h2>
            {(globalDateFrom || globalDateTo || globalTxType !== 'ALL' || globalSearch) && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-950 text-blue-300 border border-blue-700/50">
                Filters Active
              </span>
            )}
          </div>

          {/* Quick Date Presets */}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] uppercase font-bold text-slate-400 mr-1 flex items-center gap-1">
              <Calendar className="w-3 h-3 text-slate-400" /> Presets:
            </span>
            {(['ALL', 'TODAY', 'THIS_MONTH', 'Q1', 'Q2', 'Q3', 'Q4', 'THIS_YEAR'] as const).map((p) => {
              const labelMap: Record<string, string> = {
                ALL: 'All Time',
                TODAY: 'Today',
                THIS_MONTH: 'This Month',
                Q1: 'Q1 (Jan–Mar)',
                Q2: 'Q2 (Apr–Jun)',
                Q3: 'Q3 (Jul–Sep)',
                Q4: 'Q4 (Oct–Dec)',
                THIS_YEAR: 'This Year',
              };
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setDatePreset(p)}
                  className="px-2 py-1 rounded-lg text-[10px] font-semibold border border-slate-700 bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
                >
                  {labelMap[p]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Filter Input Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">From Date (Transaction Date)</label>
            <input
              type="date"
              value={globalDateFrom}
              onChange={(e) => setGlobalDateFrom(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">To Date (Transaction Date)</label>
            <input
              type="date"
              value={globalDateTo}
              onChange={(e) => setGlobalDateTo(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Filter by Transaction Type</label>
            <select
              value={globalTxType}
              onChange={(e) => setGlobalTxType(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="ALL">All Transaction Types</option>
              <option value="CHEQUE">💳 Cheques Received (Client Project Billing)</option>
              <option value="BALANCE">🪙 Starting Bank &amp; Cash Balances / Capital</option>
              <option value="BANK_TRANSFER">🏛️ Client Bank Transfers (EFT / ADA)</option>
              <option value="CASH_INFLOW">💵 Cash On Hand Inflows</option>
              <option value="TRANSFER">🔁 Internal Fund Transfers / Withdrawals</option>
              <option value="EXPENSE">📤 Expenses (All Categories)</option>
              <option value="WITH_VAT">Transactions with 12% VAT</option>
              <option value="EFPS_CLAIMABLE">eFPS Claimable Input VAT (with TIN + OR/SI)</option>
              <option value="MISSING_RECEIPTS">⚠️ Entries Missing Receipts (Needs Attention)</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-400 mb-1">Search Keyword / Ref / Supplier</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search cheque #, TIN, supplier, bank..."
                className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Live Filter Summary Strip & Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="text-slate-400">
              Showing <strong className="text-white">{activeEntries.length}</strong> of {entries.length} entries
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-emerald-400">
              Money In: <strong>+{formatPesos(filteredMoneyIn)}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-rose-400">
              Money Out: <strong>−{formatPesos(filteredMoneyOut)}</strong>
            </span>
            <span className="text-slate-600">|</span>
            <span className={`font-bold ${filteredMoneyIn - filteredMoneyOut >= 0 ? 'text-blue-300' : 'text-amber-400'}`}>
              Net: {formatPesos(filteredMoneyIn - filteredMoneyOut)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {(globalDateFrom || globalDateTo || globalTxType !== 'ALL' || globalSearch) && (
              <button
                type="button"
                onClick={() => {
                  setGlobalDateFrom('');
                  setGlobalDateTo('');
                  setGlobalTxType('ALL');
                  setGlobalSearch('');
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Clear filters
              </button>
            )}

            <button
              type="button"
              onClick={handleExportFilteredCsv}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Export Filtered Report (CSV)
            </button>

            <button
              type="button"
              onClick={handleExportFilteredPdf}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
              title="Download official PDF report for filtered transactions"
            >
              <FileDown className="w-3.5 h-3.5" /> Export Filtered Report (PDF)
            </button>

            <button
              type="button"
              onClick={() => setShowFlushModal(true)}
              className="px-3 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-700/80 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
              title="Flush and permanently delete all income and expense data"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-400" /> Flush All Ledger Data
            </button>
          </div>
        </div>

        {flushSuccess && (
          <div className="p-3 rounded-xl bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2 animate-fadeIn">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              All income and expenses data has been flushed clean. Totals have been reset to ₱0.00.
            </span>
            <button type="button" onClick={() => setFlushSuccess(false)} className="text-slate-400 hover:text-white cursor-pointer">✕</button>
          </div>
        )}
      </section>

      {/* CONFIRMATION MODAL: FLUSH ALL DATA */}
      {showFlushModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fadeIn" role="dialog" aria-modal="true">
          <div className="relative w-full max-w-md rounded-2xl border border-rose-600/60 bg-slate-900 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <div className="p-3 rounded-full bg-rose-950/80 border border-rose-700/60">
                <AlertTriangle className="w-6 h-6 text-rose-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Flush All Income &amp; Expenses?</h3>
                <p className="text-xs text-rose-300">Irreversible Action</p>
              </div>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              This will permanently clean and erase all recorded cheques, expenses, starting balances, project budgets, and attached receipts for <strong className="text-white">{scopeLabel}</strong>.
            </p>
            <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-400">
              ✓ All totals, VAT (Form 2550Q), and withholding computations will reset cleanly to <span className="font-mono text-emerald-400 font-bold">₱0.00</span>.
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowFlushModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleFlushConfirmed}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Yes, Flush Everything Clean</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NAVIGATION TABS FOR DASHBOARD SECTIONS */}
      <div className="flex flex-wrap items-center gap-2 bg-slate-950/70 p-2 rounded-2xl border border-slate-800">
        <button
          type="button"
          onClick={() => setActiveSection('overview')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'overview'
              ? 'bg-blue-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <LayoutDashboard className="w-4 h-4" />
          <span>Overview &amp; KPIs</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('all_transactions')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'all_transactions'
              ? 'bg-purple-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>All Transactions Ledger</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300">
            {activeEntries.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('vat_efps')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'vat_efps'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <ReceiptText className="w-4 h-4" />
          <span>BIR 12% VAT &amp; eFPS Tax Center</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-black bg-emerald-950 text-emerald-300 border border-emerald-500/40">
            Form 2550Q
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('expenses_detail')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'expenses_detail'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Receipt className="w-4 h-4" />
          <span>Detailed Expenses Register</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300">
            {expenseEntries.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('taxes_withheld')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'taxes_withheld'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Calculator className="w-4 h-4" />
          <span>Government Deductions &amp; Taxes</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300">
            {formatPesos(s.taxesWithheld.totalWithheldCents)}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('cheques')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'cheques'
              ? 'bg-amber-600 text-slate-950 shadow-sm font-black'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Cheque Register &amp; Clearing Log</span>
          <span className="px-1.5 py-0.2 rounded text-[10px] font-mono font-bold bg-slate-800 text-slate-300">
            {chequeEntries.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('audit_trail')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
            activeSection === 'audit_trail'
              ? 'bg-sky-600 text-white shadow-sm font-black'
              : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
          }`}
        >
          <Shield className="w-4 h-4 text-sky-300" />
          <span>Immutable Audit Trail</span>
          <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${auditIntegrity.valid ? 'bg-sky-950 text-sky-300 border border-sky-600/50' : 'bg-rose-950 text-rose-300 border border-rose-600/50'}`}>
            {auditIntegrity.valid ? '✓ Chained' : '⚠️ Warning'}
          </span>
        </button>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          SECTION: OVERVIEW & KPIS
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'overview' && (
        <div className="space-y-5 animate-fadeIn">
          {/* Headline KPIs: Real-time Bank Balance, Cheques Received, Cash on Hand, Spent, Total Liquid Funds, BIR VAT */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {/* 1. LIVE BANK BALANCE */}
            <Kpi
              label="Bank Balance (Available)"
              value={formatPesos(s.liveBankBalanceCents)}
              tone={s.liveBankBalanceCents >= 0 ? 'in' : 'out'}
              accentColor="cyan"
              icon={<Landmark className="w-3.5 h-3.5 text-cyan-400" />}
              onClick={() => {
                setGlobalTxType('ALL');
                setGlobalSearch('Bank');
                setActiveSection('all_transactions');
              }}
              clickableHint="Click to view all Company Bank transactions in Master Ledger"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('BALANCE');
                  setGlobalSearch('Bank');
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View Bank starting balance"
              >
                <span className="hover:text-cyan-300 flex items-center gap-1">
                  <Coins className="w-3 h-3 text-cyan-400" />
                  Starting Bank Capital
                </span>
                <span className="text-cyan-300 font-semibold">{formatPesos(s.bankStartingBalanceCents)}</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setChequeSearch('CLEARED');
                  setActiveSection('cheques');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View cleared cheques and bank transfers deposited"
              >
                <span className="hover:text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  Cleared Inflows
                </span>
                <span className="text-emerald-300 font-semibold">
                  +{formatPesos(s.clearedChequesCents + s.bankTransfersReceivedCents + s.transfersInBankCents)}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('EXPENSE');
                  setGlobalSearch('Bank');
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View expenses disbursed from bank"
              >
                <span className="hover:text-rose-300 flex items-center gap-1">
                  <ArrowUpRight className="w-3 h-3 text-rose-400" />
                  Disbursed from Bank
                </span>
                <span className="text-rose-300 font-semibold">
                  −{formatPesos(s.spentFromBankCents)}
                </span>
              </button>

              <div className={`w-full ${subLine} pt-0.5 text-[10px] text-slate-400`}>
                <span className="text-cyan-400 font-medium">Live Bank Funds</span>
                <span className="text-slate-400 font-mono">Real-Time Available</span>
              </div>
            </Kpi>

            {/* 2. CHEQUES RECEIVED */}
            <Kpi
              label="Cheques Received"
              value={formatPesos(s.chequesReceivedCents)}
              tone="in"
              icon={<Banknote className="w-3.5 h-3.5 text-emerald-400" />}
              onClick={() => {
                setGlobalTxType('CHEQUE');
                setGlobalSearch('');
                setActiveSection('cheques');
              }}
              clickableHint="Click to view Cheque Register & Clearing Log"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setChequeSearch('CLEARED');
                  setActiveSection('cheques');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="Filter cheques to Cleared in bank"
              >
                <span className="hover:text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  Cleared in bank
                </span>
                <span className="text-emerald-300 font-semibold">{formatPesos(s.clearedChequesCents)}</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setChequeSearch('RECEIVED');
                  setActiveSection('cheques');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="Filter cheques to Still clearing (Received / Deposited)"
              >
                <span className="hover:text-amber-300 flex items-center gap-1">
                  <Clock className="w-3 h-3 text-amber-400" />
                  Still clearing
                </span>
                <span className="text-amber-300 font-semibold">{formatPesos(s.pendingChequesCents)}</span>
              </button>

              {s.incomeBouncedCents > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setChequeSearch('BOUNCED');
                    setActiveSection('cheques');
                  }}
                  className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                  title="Filter to Bounced Cheques"
                >
                  <span className="text-rose-400">Bounced (not counted)</span>
                  <span className="text-rose-300 font-semibold">{formatPesos(s.incomeBouncedCents)}</span>
                </button>
              )}

              <div className={`w-full ${subLine} pt-0.5 text-[10px] text-slate-400`}>
                <span>Billed {formatPesos(s.grossBilledCents)}</span>
                <span className="text-rose-400">−{formatPesos(s.deductionsCents)} withheld</span>
              </div>
            </Kpi>

            {/* 3. CASH ON HAND */}
            <Kpi
              label="Cash on Hand"
              value={formatPesos(s.liveCashBalanceCents)}
              tone={s.liveCashBalanceCents >= 0 ? 'neutral' : 'out'}
              accentColor="amber"
              icon={<Wallet className="w-3.5 h-3.5 text-amber-400" />}
              onClick={() => {
                setGlobalTxType('ALL');
                setGlobalSearch('Cash');
                setActiveSection('all_transactions');
              }}
              clickableHint="Click to view Cash on Hand transactions in All Transactions Ledger"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('BALANCE');
                  setGlobalSearch('Cash');
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View Cash on hand starting balance"
              >
                <span className="hover:text-amber-300 flex items-center gap-1">
                  <Coins className="w-3 h-3 text-amber-400" />
                  Starting Cash Capital
                </span>
                <span className="text-amber-300 font-semibold">{formatPesos(s.cashStartingBalanceCents)}</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('INCOME');
                  setGlobalSearch('Cash');
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View cash collections and bank withdrawals"
              >
                <span className="hover:text-emerald-300 flex items-center gap-1">
                  <ArrowDownLeft className="w-3 h-3 text-emerald-400" />
                  Cash Inflows &amp; Withdrawals
                </span>
                <span className="text-emerald-300 font-semibold">
                  +{formatPesos(s.cashReceivedCents + s.transfersInCashCents)}
                </span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('EXPENSE');
                  setGlobalSearch('Cash');
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View expenses paid in cash"
              >
                <span className="hover:text-rose-300 flex items-center gap-1">
                  <ArrowUpRight className="w-3 h-3 text-rose-400" />
                  Expenses Paid in Cash
                </span>
                <span className="text-rose-300 font-semibold">
                  −{formatPesos(s.spentFromCashCents)}
                </span>
              </button>

              <div className={`w-full ${subLine} pt-0.5 text-[10px] text-slate-400`}>
                <span className="text-amber-400 font-medium">Petty Cash / Vault</span>
                <span className="text-slate-400 font-mono">Physical Cash</span>
              </div>
            </Kpi>

            {/* 4. MONEY RELEASED (SPENT) */}
            <Kpi
              label="Money released (spent)"
              value={formatPesos(spent)}
              tone="out"
              icon={<ArrowUpCircle className="w-3.5 h-3.5 text-rose-400" />}
              onClick={() => {
                setGlobalTxType('EXPENSE');
                setGlobalSearch('');
                setActiveSection('expenses_detail');
              }}
              clickableHint="Click to view Detailed Expenses Register"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('EXPENSE');
                  setGlobalSearch('');
                  setActiveSection('expenses_detail');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View all expenses in Detailed Expenses"
              >
                <span className="hover:text-rose-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                  {s.counts.expense} {s.counts.expense === 1 ? 'expense' : 'expenses'}
                </span>
                <span className="text-slate-400">View all →</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalSearch(OPERATIONAL_LABEL);
                  setActiveSection('all_transactions');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="Filter to Operational expenses"
              >
                <span className="hover:text-blue-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                  Operational (overhead / rent)
                </span>
                <span className="font-mono text-slate-200 font-semibold">{formatPesos(s.operational.spentCents)}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('EXPENSE');
                  setGlobalSearch('');
                  setActiveSection('expenses_detail');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="Filter to Project expenses"
              >
                <span className="hover:text-purple-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-400" />
                  Project expenses
                </span>
                <span className="font-mono text-slate-200 font-semibold">{formatPesos(spent - s.operational.spentCents)}</span>
              </button>
              {s.penalty.count > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setGlobalSearch('penalty');
                    setActiveSection('all_transactions');
                  }}
                  className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                  title="Filter to Delay Penalties"
                >
                  <span className="text-amber-400">Penalties ({s.penalty.count}), included above</span>
                  <span className="font-mono text-amber-300 font-semibold">{formatPesos(s.penalty.cents)}</span>
                </button>
              )}
            </Kpi>

            {/* 5. TOTAL LIQUID FUNDS / NET */}
            <Kpi
              label="Total Liquid Funds"
              value={formatPesos(s.totalLiquidFundsCents)}
              tone={s.totalLiquidFundsCents >= 0 ? 'in' : 'out'}
              icon={<Scale className="w-3.5 h-3.5 text-teal-400" />}
              onClick={() => {
                setGlobalTxType('ALL');
                setGlobalSearch('');
                setActiveSection('all_transactions');
              }}
              clickableHint="Click to view Master All Transactions Ledger"
            >
              <div className={`w-full ${subLine}`}>
                <span className="text-cyan-300 flex items-center gap-1">
                  <Landmark className="w-3 h-3 text-cyan-400" /> Bank
                </span>
                <span className="font-mono text-cyan-300 font-bold">{formatPesos(s.liveBankBalanceCents)}</span>
              </div>
              <div className={`w-full ${subLine}`}>
                <span className="text-amber-300 flex items-center gap-1">
                  <Wallet className="w-3 h-3 text-amber-400" /> Cash
                </span>
                <span className="font-mono text-amber-300 font-bold">{formatPesos(s.liveCashBalanceCents)}</span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setGlobalTxType('ALL');
                  setGlobalSearch('');
                  setActiveSection('all_transactions');
                }}
                className="w-full text-left text-[11px] text-slate-400 hover:text-white transition cursor-pointer p-1 -mx-1 rounded hover:bg-slate-800/80 border-t border-slate-800/80 mt-1"
                title="Revenues minus Expenses"
              >
                Net margin (All In − All Out):{' '}
                <span className={`font-mono font-bold ${s.netCents < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                  {formatPesos(s.netCents)}
                </span>
              </button>
            </Kpi>

            {/* 6. BIR NET VAT (QUARTERLY) */}
            <Kpi
              label="BIR Net VAT (Quarterly)"
              value={formatPesos(netVatPayableCents)}
              tone={netVatPayableCents > 0 ? 'warn' : 'in'}
              icon={<ReceiptText className="w-3.5 h-3.5 text-yellow-400" />}
              onClick={() => setActiveSection('vat_efps')}
              clickableHint="Click to open BIR 12% VAT & eFPS Tax Center (Form 2550Q)"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSection('vat_efps');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View 12% Sales Output VAT in BIR Tax Center"
              >
                <span className="hover:text-emerald-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  12% Sales Output VAT
                </span>
                <span className="font-mono text-emerald-300 font-semibold">+{formatPesos(salesVatAnalysis.outputVatCents)}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpenseClaimFilter('CLAIMABLE');
                  setActiveSection('expenses_detail');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View Claimable Input VAT in Detailed Expenses"
              >
                <span className="hover:text-rose-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                  12% Claimable Input VAT
                </span>
                <span className="font-mono text-rose-300 font-semibold">−{formatPesos(purchasesVatAnalysis.claimableInputVatCents)}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveSection('taxes_withheld');
                }}
                className={`w-full ${subLine} hover:bg-slate-800/80 p-1 -mx-1 rounded cursor-pointer transition text-left`}
                title="View 5% Withholding Tax in Taxes Withheld"
              >
                <span className="hover:text-blue-300 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                  5% Withheld (BIR 2307)
                </span>
                <span className="font-mono text-blue-300 font-semibold">−{formatPesos(salesVatAnalysis.vat5WithheldCents)}</span>
              </button>
            </Kpi>
          </div>

          {/* Real-Time Bank & Cash Treasury Liquidity Register */}
          <section className="p-4 rounded-2xl border border-cyan-500/30 bg-linear-to-r from-slate-900 via-cyan-950/20 to-slate-900 shadow-lg space-y-3" aria-label="Treasury & Liquidity Register">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    Company Bank Account &amp; Treasury Liquidity
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-cyan-900/60 text-cyan-300 border border-cyan-700/60">
                      Live Balance
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Calculated in real-time from Starting Capital + Cleared Cheques &amp; Bank Inflows − Disbursed Bank Expenses.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setGlobalTxType('ALL');
                    setGlobalSearch('Bank');
                    setActiveSection('all_transactions');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition shadow"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Filter Bank Ledger</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGlobalTxType('ALL');
                    setGlobalSearch('Cash');
                    setActiveSection('all_transactions');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition shadow"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Filter Cash Ledger</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 pt-1">
              {/* Bank Account Box */}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-cyan-800/40 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-cyan-300">
                  <span className="flex items-center gap-1.5">
                    <Landmark className="w-3.5 h-3.5 text-cyan-400" />
                    Company Bank Account(s)
                  </span>
                  <span className="font-mono text-base font-black text-cyan-300">{formatPesos(s.liveBankBalanceCents)}</span>
                </div>
                <div className="text-[11px] space-y-1 text-slate-400 font-mono pt-1 border-t border-slate-800/80">
                  <div className="flex justify-between">
                    <span>Starting Bank Balance:</span>
                    <span className="text-slate-300">{formatPesos(s.bankStartingBalanceCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>+ Cleared Cheques &amp; Bank Inflows:</span>
                    <span className="text-emerald-300">+{formatPesos(s.clearedChequesCents + s.bankTransfersReceivedCents + s.transfersInBankCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>− Expenses Disbursed from Bank:</span>
                    <span className="text-rose-300">−{formatPesos(s.spentFromBankCents)}</span>
                  </div>
                </div>
              </div>

              {/* Cash on Hand Box */}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-amber-800/40 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-amber-300">
                  <span className="flex items-center gap-1.5">
                    <Wallet className="w-3.5 h-3.5 text-amber-400" />
                    Cash on Hand / Petty Cash
                  </span>
                  <span className="font-mono text-base font-black text-amber-300">{formatPesos(s.liveCashBalanceCents)}</span>
                </div>
                <div className="text-[11px] space-y-1 text-slate-400 font-mono pt-1 border-t border-slate-800/80">
                  <div className="flex justify-between">
                    <span>Starting Cash Balance:</span>
                    <span className="text-slate-300">{formatPesos(s.cashStartingBalanceCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>+ Cash Inflows &amp; Withdrawals:</span>
                    <span className="text-emerald-300">+{formatPesos(s.cashReceivedCents + s.transfersInCashCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>− Expenses Paid in Cash:</span>
                    <span className="text-rose-300">−{formatPesos(s.spentFromCashCents)}</span>
                  </div>
                </div>
              </div>

              {/* Total Liquid Capital Box */}
              <div className="p-3 rounded-xl bg-slate-950/70 border border-emerald-800/40 space-y-1.5 sm:col-span-2 lg:col-span-1">
                <div className="flex items-center justify-between text-xs font-semibold text-emerald-300">
                  <span className="flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-emerald-400" />
                    Total Available Liquid Capital
                  </span>
                  <span className="font-mono text-base font-black text-emerald-300">{formatPesos(s.totalLiquidFundsCents)}</span>
                </div>
                <div className="text-[11px] space-y-1 text-slate-400 font-mono pt-1 border-t border-slate-800/80">
                  <div className="flex justify-between">
                    <span>Bank Balance:</span>
                    <span className="text-cyan-300">{formatPesos(s.liveBankBalanceCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Cash on Hand:</span>
                    <span className="text-amber-300">{formatPesos(s.liveCashBalanceCents)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Pending Cheques (Clearing):</span>
                    <span className="text-amber-400/80">{formatPesos(s.pendingChequesCents)}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {singleProject && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Kpi label="Contract price" value={budget?.contractCents !== undefined ? formatPesos(budget.contractCents) : 'Not set'} />
              <Kpi label="Cost budget" value={budgetCents !== undefined ? formatPesos(budgetCents) : 'Not set'} />
              <Kpi label="Budget remaining" value={remaining !== undefined ? formatPesos(remaining) : '—'} tone={remaining !== undefined && remaining < 0 ? 'out' : 'in'}>
                {remaining !== undefined && (
                  <>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, budgetUsed)} aria-label="Budget used">
                      <div className={`h-full ${remaining < 0 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, budgetUsed)}%` }} />
                    </div>
                    <p className="text-[11px] text-slate-400 font-mono">{budgetUsed}% of budget used</p>
                  </>
                )}
                {onEditBudget && (
                  <button type="button" onClick={onEditBudget} className="mt-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-600 text-[11px] font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer">
                    <Pencil className="w-3 h-3" /> Edit contract &amp; budget
                  </button>
                )}
              </Kpi>
            </div>
          )}

          {/* Quick Tax & Deductions Summary Banner */}
          <div className="p-3.5 rounded-2xl bg-linear-to-r from-blue-950/60 via-slate-900 to-emerald-950/60 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <ReceiptText className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <span className="font-bold text-white block">BIR Quarterly Tax &amp; Withholdings Active Status</span>
                <span className="text-[11px] text-slate-400">
                  Tracked for eFPS Form 2550Q: Output VAT {formatPesos(salesVatAnalysis.outputVatCents)} · Input VAT {formatPesos(purchasesVatAnalysis.claimableInputVatCents)} · Form 2307 Credits {formatPesos(salesVatAnalysis.vat5WithheldCents)}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setGlobalTxType('ALL');
                  setGlobalSearch('');
                  setActiveSection('all_transactions');
                }}
                className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition shadow"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>All Detailed Transactions ({activeEntries.length})</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('vat_efps')}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition shadow"
              >
                Open BIR VAT Tax Center <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveSection('expenses_detail')}
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs flex items-center gap-1 cursor-pointer transition border border-slate-700"
              >
                Detailed Expenses <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Reconciliation */}
          <section className={`${card} ${reconciled ? 'border-emerald-700/50' : 'border-rose-700/60'}`} aria-label="Reconciliation">
            <button type="button" onClick={() => setShowChecks((v) => !v)} aria-expanded={showChecks} className="w-full flex items-center justify-between gap-3 text-left cursor-pointer">
              <span className={`flex items-center gap-2 text-sm sm:text-base font-black ${reconciled ? 'text-emerald-300' : 'text-rose-300'}`}>
                {reconciled ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <XCircle className="w-5 h-5 shrink-0" />}
                {reconciled ? 'All figures reconcile to the centavo ✓' : damagedKeys.length > 0 && s.reconciliation.ok ? 'Totals are incomplete: unreadable records exist' : 'Figures do NOT reconcile'}
              </span>
              {showChecks ? <ChevronDown className="w-4 h-4 text-slate-400" /> : <ChevronRight className="w-4 h-4 text-slate-400" />}
            </button>
            {showChecks && (
              <ul className="mt-3 space-y-1.5">
                {s.reconciliation.checks.map((c) => (
                  <li
                    key={c.label}
                    onClick={() => {
                      if (c.label.toLowerCase().includes('cheque') || c.label.toLowerCase().includes('clearing')) {
                        setActiveSection('cheques');
                      } else if (c.label.toLowerCase().includes('tax') || c.label.toLowerCase().includes('withheld')) {
                        setActiveSection('taxes_withheld');
                      } else {
                        setActiveSection('all_transactions');
                      }
                    }}
                    className="flex items-start gap-2 text-xs p-1.5 rounded-lg hover:bg-slate-800/60 cursor-pointer transition group"
                    title={`Click to view ledger for: ${c.label}`}
                  >
                    {c.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" /> : <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />}
                    <span className="text-slate-200 group-hover:text-blue-300 transition font-medium">{c.label}</span>
                    <span className={`ml-auto font-mono shrink-0 ${c.ok ? 'text-slate-400' : 'text-rose-300 font-bold'}`}>
                      {c.ok ? formatPesos(c.expected) : `expected ${formatPesos(c.expected)}, got ${formatPesos(c.actual)}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {attention.length > 0 && (
            <section className={card} aria-label="Needs attention">
              <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 text-amber-400" /> Needs attention</h3>
              <ul className="space-y-2">{attention}</ul>
            </section>
          )}

          {/* Where the money came from and which project it belongs to */}
          <div className="grid gap-4 lg:grid-cols-2">
            <BarList
              title="Cheques received by source of funds"
              rows={incomeSourceRows}
              total={s.chequesReceivedCents}
              empty={
                s.beginningBalanceCents > 0
                  ? 'No project cheques received yet. Only starting balances on file.'
                  : 'No cheques recorded yet.'
              }
              onRowClick={(r) => {
                setGlobalTxType('CHEQUE');
                setGlobalSearch(r.label);
                setActiveSection('all_transactions');
              }}
              footer={
                s.beginningBalanceCents > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-800/80 flex items-center justify-between text-xs font-mono">
                    <button
                      type="button"
                      onClick={() => {
                        setGlobalTxType('BALANCE');
                        setGlobalSearch('');
                        setActiveSection('all_transactions');
                      }}
                      className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1.5 font-sans font-semibold cursor-pointer"
                      title="Filter All Transactions to Starting Balances"
                    >
                      <Coins className="w-3.5 h-3.5 text-amber-400" />
                      <span>Starting balances / capital ({s.counts.beginningBalances})</span>
                    </button>
                    <span className="text-cyan-300 font-bold">{formatPesos(s.beginningBalanceCents)}</span>
                  </div>
                )
              }
            />
            {!singleProject && (
              <section className={card} aria-label="Money in and out by project">
                <h3 className="text-sm font-bold text-white mb-3">Money in &amp; out by project</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs min-w-[420px]">
                    <thead className="text-slate-400 text-left">
                      <tr><th className="py-1.5 pr-2 font-semibold">Project</th><th className="py-1.5 px-2 text-right font-semibold">Received</th><th className="py-1.5 px-2 text-right font-semibold">Spent</th><th className="py-1.5 pl-2 text-right font-semibold">Net</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {s.byProject.map((p) => {
                        const pName = p.projectId === GENERAL_PROJECT ? OPERATIONAL_LABEL : projectLabel(p.projectId);
                        return (
                          <tr
                            key={p.projectId}
                            onClick={() => {
                              setGlobalSearch(pName);
                              setActiveSection('all_transactions');
                            }}
                            className="hover:bg-slate-800/60 cursor-pointer transition group"
                            title={`Click to view all transactions for ${pName}`}
                          >
                            <td className="py-2 pr-2 text-slate-100 max-w-56 truncate font-medium group-hover:text-blue-300 transition">
                              <span className="flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-400 opacity-60 group-hover:opacity-100" />
                                {pName}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-emerald-300 font-semibold">{formatPesos(p.incomeCents)}</td>
                            <td className="py-2 px-2 text-right font-mono text-rose-300 font-semibold">{formatPesos(p.spentCents)}</td>
                            <td className={`py-2 pl-2 text-right font-mono font-bold ${p.netCents < 0 ? 'text-rose-300' : 'text-slate-100'}`}>{formatPesos(p.netCents)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr
                        onClick={() => {
                          setGlobalSearch('');
                          setGlobalTxType('ALL');
                          setActiveSection('all_transactions');
                        }}
                        className="border-t border-slate-600 font-bold hover:bg-slate-800/60 cursor-pointer transition group"
                        title="Click to view all project transactions in ledger"
                      >
                        <td className="py-2 pr-2 text-slate-200 group-hover:text-blue-300 transition">Total, all projects</td>
                        <td className="py-2 px-2 text-right font-mono text-emerald-300">{formatPesos(s.incomeReceivedCents)}</td>
                        <td className="py-2 px-2 text-right font-mono text-rose-300">{formatPesos(s.spentCents)}</td>
                        <td className={`py-2 pl-2 text-right font-mono ${s.netCents < 0 ? 'text-rose-300' : 'text-slate-100'}`}>{formatPesos(s.netCents)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>
            )}
          </div>

          {/* Monthly money in vs out */}
          <section className={card} aria-label="Money in versus out by month">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-white">Money in vs out by month</h3>
              {s.byMonth.length > 0 && (
                <span className="text-[10px] text-blue-400 font-medium">Click any month or bar to filter ledger</span>
              )}
            </div>
            {s.byMonth.length === 0 ? (
              <p className="text-xs text-slate-500">Nothing to chart yet.</p>
            ) : (
              <>
                <div className="space-y-3">
                  {s.byMonth.map((m) => {
                    const [y, mon] = m.month.split('-');
                    const lastDay = new Date(parseInt(y, 10), parseInt(mon, 10), 0).getDate();
                    const fromDate = `${m.month}-01`;
                    const toDate = `${m.month}-${String(lastDay).padStart(2, '0')}`;
                    return (
                      <div
                        key={m.month}
                        className="group p-2 -mx-2 rounded-xl hover:bg-slate-800/50 transition cursor-pointer"
                        onClick={() => {
                          setGlobalDateFrom(fromDate);
                          setGlobalDateTo(toDate);
                          setGlobalTxType('ALL');
                          setActiveSection('all_transactions');
                        }}
                        title={`Click to view all transactions for ${m.month}`}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <p className="text-[11px] font-mono text-slate-300 font-bold group-hover:text-blue-300 transition flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400 opacity-60 group-hover:opacity-100" />
                            {m.month}
                          </p>
                          <span className="text-[10px] text-slate-500 group-hover:text-slate-400 transition">View month →</span>
                        </div>
                        <div className="space-y-1">
                          <div
                            className="flex items-center gap-2 p-0.5 rounded hover:bg-emerald-950/40 cursor-pointer"
                            onClick={(e) => {
                              e.stopPropagation();
                              setGlobalDateFrom(fromDate);
                              setGlobalDateTo(toDate);
                              setGlobalTxType('CHEQUE');
                              setActiveSection('all_transactions');
                            }}
                            title={`Filter to ${m.month} Cheques Received`}
                          >
                            <div className="flex-1 h-3 rounded bg-slate-800 overflow-hidden">
                              <div className="h-full bg-emerald-500/80 group-hover:bg-emerald-400 transition-all" style={{ width: `${m.incomeCents ? Math.max(1, pct(m.incomeCents, monthMax)) : 0}%` }} />
                            </div>
                            <span className="w-32 text-right text-[11px] font-mono text-emerald-300 font-semibold">{formatPesos(m.incomeCents)}</span>
                          </div>
                          <div
                            className="flex items-center gap-2 p-0.5 rounded hover:bg-rose-950/40 cursor-pointer"
                            onClick={(e) => {
                              e.stopPropagation();
                              setGlobalDateFrom(fromDate);
                              setGlobalDateTo(toDate);
                              setGlobalTxType('EXPENSE');
                              setActiveSection('all_transactions');
                            }}
                            title={`Filter to ${m.month} Money Spent`}
                          >
                            <div className="flex-1 h-3 rounded bg-slate-800 overflow-hidden">
                              <div className="h-full bg-rose-500/80 group-hover:bg-rose-400 transition-all" style={{ width: `${m.spentCents ? Math.max(1, pct(m.spentCents, monthMax)) : 0}%` }} />
                            </div>
                            <span className="w-32 text-right text-[11px] font-mono text-rose-300 font-semibold">{formatPesos(m.spentCents)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex gap-4 text-[11px] text-slate-400">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/80" /> Cheques received (click to filter)</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-rose-500/80" /> Money spent (click to filter)</span>
                </div>
              </>
            )}
          </section>

          {/* Breakdowns */}
          <div className="grid gap-4 lg:grid-cols-2">
            <BarList
              title="Spent by category"
              rows={categoryRows}
              total={spent}
              onRowClick={(r) => {
                setExpenseCatFilter(r.key);
                setActiveSection('expenses_detail');
              }}
            />
            <BarList
              title="Spent by payment method"
              rows={methodRows}
              total={spent}
              onRowClick={(r) => {
                setGlobalSearch(r.label);
                setActiveSection('all_transactions');
              }}
              footer={
                <div className="mt-3 text-xs text-slate-300 rounded-lg bg-slate-800/70 border border-slate-700 p-2 font-mono flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearch('Cash');
                      setActiveSection('all_transactions');
                    }}
                    className="hover:text-amber-200 cursor-pointer flex items-center gap-1"
                    title="Filter transactions by Cash"
                  >
                    <span>Cash</span>
                    <span className="text-amber-300 font-bold">{formatPesos(cash)}</span>
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearch('Bank transfer');
                      setActiveSection('all_transactions');
                    }}
                    className="hover:text-sky-200 cursor-pointer flex items-center gap-1"
                    title="Filter transactions by Bank transfer"
                  >
                    <span>Bank transfer</span>
                    <span className="text-sky-300 font-bold">{formatPesos(bank)}</span>
                  </button>
                </div>
              }
            />
            <BarList
              title="Spent by funding source"
              rows={fundingRows}
              total={spent}
              onRowClick={(r) => {
                setGlobalSearch(r.label);
                setActiveSection('all_transactions');
              }}
            />
            <BarList
              title={showAllSuppliers ? 'All suppliers' : 'Top suppliers'}
              rows={supplierRows}
              total={spent}
              onRowClick={(r) => {
                setGlobalSearch(r.label);
                setActiveSection('all_transactions');
              }}
              footer={s.bySupplier.length > 10 && (
                <button type="button" onClick={() => setShowAllSuppliers((v) => !v)} className="mt-3 text-xs font-semibold text-blue-300 hover:text-blue-200 cursor-pointer">
                  {showAllSuppliers ? 'Show top 10 only' : `Show all ${s.bySupplier.length} suppliers`}
                </button>
              )}
            />
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION: BIR 12% VAT & eFPS TAX CENTER (FORM 2550Q / 2550M)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'vat_efps' && (
        <div className="space-y-5 animate-fadeIn">
          {/* Header Explanation */}
          <div className="p-4 rounded-2xl bg-linear-to-r from-emerald-950/80 via-slate-900 to-blue-950/80 border border-emerald-500/40">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                  <ReceiptText className="w-5 h-5 text-emerald-400" />
                  BIR Quarterly 12% VAT &amp; eFPS Tax Return Center (Form 2550Q / 2550M)
                </h3>
                <p className="text-xs text-slate-300 mt-1 max-w-3xl leading-relaxed">
                  VAT is not automatically deducted from your cash on hand or bank ledger balance. In Philippine taxation,
                  Output VAT is generated from client project billings, while Input VAT is credited from purchases made with official receipts.
                  Your net VAT liability or excess tax credit is filed quarterly to the Bureau of Internal Revenue (BIR) via eFPS.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <div className="p-2.5 rounded-xl bg-slate-950/90 border border-emerald-500/30 text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Filing Mode</span>
                  <span className="font-mono text-xs font-black text-emerald-300 block">BIR eFPS Form 2550Q</span>
                  <span className="text-[10px] text-slate-500 mt-0.5 block">Quarterly VAT Return</span>
                </div>
              </div>
            </div>

            {/* Visual Formula Box */}
            <div className="mt-4 p-3 rounded-xl bg-slate-950/80 border border-slate-800 text-xs font-mono flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-slate-300">
                <span className="p-1.5 rounded-lg bg-emerald-950/60 border border-emerald-800 text-emerald-300">
                  Output VAT (Sales): <strong>+{formatPesos(salesVatAnalysis.outputVatCents)}</strong>
                </span>
                <span className="text-slate-500">−</span>
                <span className="p-1.5 rounded-lg bg-rose-950/60 border border-rose-800 text-rose-300">
                  Claimable Input VAT (Expenses): <strong>−{formatPesos(purchasesVatAnalysis.claimableInputVatCents)}</strong>
                </span>
                <span className="text-slate-500">−</span>
                <span className="p-1.5 rounded-lg bg-blue-950/60 border border-blue-800 text-blue-300">
                  5% Final VAT (Form 2307): <strong>−{formatPesos(salesVatAnalysis.vat5WithheldCents)}</strong>
                </span>
                <span className="text-slate-500">=</span>
                <span className={`p-1.5 rounded-lg border font-bold ${
                  netVatPayableCents > 0
                    ? 'bg-amber-950/70 border-amber-600 text-amber-300'
                    : 'bg-emerald-950/70 border-emerald-600 text-emerald-300'
                }`}>
                  {netVatPayableCents >= 0 ? 'Net VAT Payable: ' : 'Excess Tax Credit: '}
                  <strong>{formatPesos(Math.abs(netVatPayableCents))}</strong>
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                {netVatPayableCents > 0 ? '⚠️ Due for remittance via eFPS' : '✓ Carried over to next quarter'}
              </span>
            </div>

            {/* Official BIR Rules Explanatory Banner */}
            <div className="mt-3.5 p-3 rounded-xl bg-slate-950/90 border border-slate-700/80 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-emerald-950/40 border border-emerald-800/60 space-y-1">
                <span className="font-bold text-emerald-300 block text-xs flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  VAT Collected from Customer = OUTPUT VAT (Sales Tax)
                </span>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  Under <strong>NIRC Section 110</strong>, the 12% VAT you charge and collect on billings to your clients/procuring entities is your <strong>Output Tax</strong>. It is a tax liability that you collect on behalf of the Philippine Government to remit to the BIR.
                </p>
              </div>

              <div className="p-2.5 rounded-lg bg-rose-950/40 border border-rose-800/60 space-y-1">
                <span className="font-bold text-rose-300 block text-xs flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-400 shrink-0" />
                  VAT Paid on Expenses = INPUT VAT (Purchases Tax)
                </span>
                <p className="text-slate-300 text-[11px] leading-relaxed">
                  Under <strong>NIRC Section 110</strong>, the 12% VAT you pay to VAT-registered suppliers for materials, equipment, and services with Official Receipts / Invoices is your <strong>Input Tax</strong>. You deduct this as a tax credit against your Output VAT.
                </p>
              </div>
            </div>
          </div>

          {/* 4 Tax Center KPIs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {/* 1. 12% Output VAT */}
            <div className={card}>
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-bold text-slate-400">
                <span>1. Output VAT (12%)</span>
                <span className="text-emerald-400 font-mono text-[10px]">Sales Tax</span>
              </div>
              <p className="mt-0.5 text-[10px] text-emerald-400/90 font-medium">VAT collected from customer</p>
              <p className="mt-1 text-2xl font-black font-mono text-emerald-300">
                {formatPesos(salesVatAnalysis.outputVatCents)}
              </p>
              <div className="mt-2 space-y-0.5 text-[11px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>Gross billings:</span>
                  <span className="text-slate-200">{formatPesos(salesVatAnalysis.grossCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Vatable base (/ 1.12):</span>
                  <span className="text-slate-200">{formatPesos(salesVatAnalysis.netSalesCents)}</span>
                </div>
              </div>
            </div>

            {/* 2. 12% Input VAT */}
            <div className={card}>
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-bold text-slate-400">
                <span>2. Input VAT (12%)</span>
                <span className="text-rose-400 font-mono text-[10px]">Purchases Tax</span>
              </div>
              <p className="mt-0.5 text-[10px] text-rose-400/90 font-medium">VAT paid on expenses</p>
              <p className="mt-1 text-2xl font-black font-mono text-rose-300">
                {formatPesos(purchasesVatAnalysis.inputVatTotalCents)}
              </p>
              <div className="mt-2 space-y-0.5 text-[11px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>Claimable (with TIN/OR):</span>
                  <span className="text-emerald-300">{formatPesos(purchasesVatAnalysis.claimableInputVatCents)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Unclaimable (missing info):</span>
                  <span className="text-amber-300">{formatPesos(purchasesVatAnalysis.unclaimableInputVatCents)}</span>
                </div>
              </div>
            </div>

            {/* 3. 5% Withholding VAT Credited */}
            <div className={card}>
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-bold text-slate-400">
                <span>3. 5% Final VAT Credited</span>
                <span className="text-blue-400 font-mono text-[10px]">BIR Form 2307</span>
              </div>
              <p className="mt-0.5 text-[10px] text-blue-400/90 font-medium">Withheld at source by client</p>
              <p className="mt-1 text-2xl font-black font-mono text-blue-300">
                {formatPesos(salesVatAnalysis.vat5WithheldCents)}
              </p>
              <div className="mt-2 space-y-0.5 text-[11px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>Withheld by client:</span>
                  <span className="text-slate-200">5% of Vatable Base</span>
                </div>
                <div className="flex justify-between">
                  <span>Tax credit certificate:</span>
                  <span className="text-slate-200">BIR Form 2307</span>
                </div>
              </div>
            </div>

            {/* 4. Net VAT Payable */}
            <div className={`${card} ${netVatPayableCents > 0 ? 'border-amber-500/50 bg-amber-950/20' : 'border-emerald-500/50 bg-emerald-950/20'}`}>
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-bold text-slate-400">
                <span>4. Net Quarterly VAT</span>
                <span className={netVatPayableCents > 0 ? 'text-amber-400' : 'text-emerald-400'}>
                  {netVatPayableCents > 0 ? 'Payable' : 'Tax Credit'}
                </span>
              </div>
              <p className="mt-0.5 text-[10px] text-slate-300 font-medium">Output VAT − Input VAT − 2307</p>
              <p className={`mt-1 text-2xl font-black font-mono ${netVatPayableCents > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                {formatPesos(Math.abs(netVatPayableCents))}
              </p>
              <div className="mt-2 space-y-0.5 text-[11px] font-mono text-slate-400">
                <div className="flex justify-between">
                  <span>Status:</span>
                  <span className={netVatPayableCents > 0 ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold'}>
                    {netVatPayableCents > 0 ? 'To remit via eFPS' : 'Carry-over credit'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Due date:</span>
                  <span className="text-slate-300">25th of month after Qtr</span>
                </div>
              </div>
            </div>
          </div>

          {/* Table 1: Client Billings & Output VAT Register */}
          <section className={card} aria-label="Output VAT Client Billings Register">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
                  Client Project Billings &amp; 12% Output VAT Register
                </h4>
                <p className="text-[11px] text-slate-400">
                  Gross contract billings, vatable base (Gross / 1.12), 12% Output VAT, and 5% Final VAT withheld under BIR Form 2307
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                {chequeEntries.length} {chequeEntries.length === 1 ? 'record' : 'records'}
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs min-w-[760px]">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                  <tr>
                    <th className="px-3 py-2">Date / Cheque</th>
                    <th className="px-3 py-2">Procuring Entity / Payer</th>
                    <th className="px-3 py-2">Project</th>
                    <th className="px-3 py-2 text-right">Gross Billing</th>
                    <th className="px-3 py-2 text-right">Vatable Base (/1.12)</th>
                    <th className="px-3 py-2 text-right text-emerald-400">12% Output VAT</th>
                    <th className="px-3 py-2 text-right text-blue-400">5% Final VAT</th>
                    <th className="px-3 py-2 text-right">Cheque Face Value</th>
                    <th className="px-3 py-2 text-center">2307 File</th>
                    <th className="px-3 py-2 text-center whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {chequeEntries.map((c) => {
                    const gross = c.grossCents && c.grossCents > 0 ? c.grossCents : c.amountCents;
                    const vat = vatInside(gross) ?? 0;
                    const base = gross - vat;
                    const dVat5 = c.deductions.find((d) => d.label.toLowerCase().includes('5%') || (d.label.toLowerCase().includes('vat') && !d.label.toLowerCase().includes('12%')));
                    const vat5 = dVat5 ? dVat5.amountCents : 0;
                    const has2307 = c.receipts.some((r) => r.docType === 'BIR_2307');

                    return (
                      <tr
                        key={c.id}
                        onClick={() => onOpenEntry(c.id)}
                        className="hover:bg-slate-800/60 transition cursor-pointer"
                        title="Click to view full billing transaction and audit trail"
                      >
                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                          <div className="font-bold text-slate-100 hover:text-blue-300 transition">{c.chequeNo || '—'}</div>
                          <div className="text-[10px] text-slate-400">{c.date}</div>
                        </td>
                        <td className="px-3 py-2 max-w-44 truncate">
                          <div className="font-semibold text-slate-200 truncate hover:text-white transition" title={c.payer}>{c.payer}</div>
                          <div className="text-[10px] text-slate-400 truncate">{c.bankName || c.issuingBank || 'Bank'}</div>
                        </td>
                        <td className="px-3 py-2 max-w-48 truncate">
                          <div className="text-slate-200 truncate hover:text-white transition" title={projectLabel(c.projectId)}>
                            {projectLabel(c.projectId)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-200 whitespace-nowrap">
                          {formatPesos(gross)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-slate-300 whitespace-nowrap">
                          {formatPesos(base)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-emerald-300 whitespace-nowrap">
                          {formatPesos(vat)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-blue-300 whitespace-nowrap">
                          {vat5 > 0 ? formatPesos(vat5) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-100 whitespace-nowrap">
                          {formatPesos(c.amountCents)}
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          {has2307 ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-950 text-blue-300 border border-blue-800">
                              Form 2307 ✓
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400">
                              No 2307
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                            <button
                              type="button"
                              onClick={(ev) => { ev.stopPropagation(); onOpenEntry(c.id); }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                              title="View full transaction details & audit trail"
                            >
                              <Eye className="w-3.5 h-3.5 text-blue-400" />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                if (onEditEntry) onEditEntry(c);
                                else onOpenEntry(c.id);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                              title="Edit this billing / cheque"
                            >
                              <Pencil className="w-3.5 h-3.5 text-blue-300" />
                              <span>Edit</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-950/80 border-t border-slate-700 font-bold font-mono text-xs">
                    <td colSpan={3} className="px-3 py-2 text-slate-300 uppercase font-sans text-[11px]">
                      Totals (Output VAT &amp; 2307 Credits)
                    </td>
                    <td className="px-3 py-2 text-right text-slate-200">{formatPesos(salesVatAnalysis.grossCents)}</td>
                    <td className="px-3 py-2 text-right text-slate-300">{formatPesos(salesVatAnalysis.netSalesCents)}</td>
                    <td className="px-3 py-2 text-right text-emerald-300 font-black">{formatPesos(salesVatAnalysis.outputVatCents)}</td>
                    <td className="px-3 py-2 text-right text-blue-300">{formatPesos(salesVatAnalysis.vat5WithheldCents)}</td>
                    <td className="px-3 py-2 text-right text-slate-100">{formatPesos(s.incomeReceivedCents)}</td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Table 2: Purchases & Input VAT Register */}
          <section className={card} aria-label="Purchases Input VAT Register">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <ArrowUpRight className="w-4 h-4 text-rose-400" />
                  Purchases &amp; 12% Input VAT Register (Vendor Invoices &amp; Receipts)
                </h4>
                <p className="text-[11px] text-slate-400">
                  Itemized expenses with VAT. Input VAT is legally claimable under BIR rules only if backed by supplier TIN and official invoice/receipt.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                {purchasesVatAnalysis.withVatCount} VAT entries
              </span>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs min-w-[760px]">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Supplier &amp; TIN</th>
                    <th className="px-3 py-2">Invoice / Receipt #</th>
                    <th className="px-3 py-2">Description</th>
                    <th className="px-3 py-2 text-right">Gross Paid</th>
                    <th className="px-3 py-2 text-right">Net of VAT</th>
                    <th className="px-3 py-2 text-right text-rose-400">12% Input VAT</th>
                    <th className="px-3 py-2 text-center">eFPS Claimability</th>
                    <th className="px-3 py-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {expenseEntries
                    .filter((e) => (e.vatCents ?? 0) > 0)
                    .map((e) => {
                      const vat = e.vatCents ?? 0;
                      const net = e.amountCents - vat;
                      const isClaimable = Boolean(e.supplierTin && e.receiptNo);

                      return (
                        <tr
                          key={e.id}
                          onClick={() => onOpenEntry(e.id)}
                          className="hover:bg-slate-800/60 transition cursor-pointer"
                          title="Click to view purchase details & audit trail"
                        >
                          <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-300">{e.date}</td>
                          <td className="px-3 py-2 max-w-44 truncate">
                            <div className="font-semibold text-slate-200 truncate hover:text-white transition">{e.supplier}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {e.supplierTin ? `TIN: ${e.supplierTin}` : <span className="text-amber-400">No TIN</span>}
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-slate-300">
                            {e.receiptNo || <span className="text-amber-400 text-[10px]">No OR/SI</span>}
                          </td>
                          <td className="px-3 py-2 max-w-48 truncate text-slate-300" title={e.description}>
                            {e.description}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-200 whitespace-nowrap">
                            {formatPesos(e.amountCents)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-300 whitespace-nowrap">
                            {formatPesos(net)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-rose-300 whitespace-nowrap">
                            {formatPesos(vat)}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            {isClaimable ? (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                                Claimable ✓
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800" title="Missing TIN or OR/SI number">
                                ⚠️ Needs TIN/OR
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                              <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); onOpenEntry(e.id); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                                title="View expense details & audit trail"
                              >
                                <Eye className="w-3.5 h-3.5 text-blue-400" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  if (onEditEntry) onEditEntry(e);
                                  else onOpenEntry(e.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                                title="Edit this expense"
                              >
                                <Pencil className="w-3.5 h-3.5 text-blue-300" />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-950/80 border-t border-slate-700 font-bold font-mono text-xs">
                    <td colSpan={4} className="px-3 py-2 text-slate-300 uppercase font-sans text-[11px]">
                      Totals (Input VAT on Purchases)
                    </td>
                    <td className="px-3 py-2 text-right text-slate-200">{formatPesos(purchasesVatAnalysis.grossPurchasesCents)}</td>
                    <td className="px-3 py-2 text-right text-slate-300">{formatPesos(purchasesVatAnalysis.netPurchasesCents)}</td>
                    <td className="px-3 py-2 text-right text-rose-300 font-black">{formatPesos(purchasesVatAnalysis.inputVatTotalCents)}</td>
                    <td className="px-3 py-2 text-center text-emerald-300 text-[10px]">
                      {formatPesos(purchasesVatAnalysis.claimableInputVatCents)} claimable
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION: DETAILED EXPENSES REGISTER & ITEM-BY-ITEM LEDGER
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'expenses_detail' && (
        <div className="space-y-5 animate-fadeIn">
          {/* Section Heading & Category Summary */}
          <section className={card} aria-label="Expenses Category Summary Report">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-rose-400" />
                  Expenses Spent Breakdown by Category (Summary)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Total money released, net of VAT base cost, 12% input VAT component, and percentage share per category
                </p>
              </div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowCategoriesModal(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow transition"
                  title="Add new categories, edit category labels, or delete unused categories"
                >
                  <FolderTree className="w-3.5 h-3.5 text-purple-200" />
                  <span>Manage Categories (Add / Edit / Delete)</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportExpensesPdf}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow transition"
                  title="Download Itemized Expenses Breakdown (PDF)"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Export Expenses (PDF)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Expenses Spent</span>
                  <span className="font-mono text-base font-black text-rose-300">
                    {formatPesos(spent)}
                  </span>
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs min-w-[620px]">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                  <tr>
                    <th className="px-3 py-2">Category (Click to View Transactions)</th>
                    <th className="px-3 py-2 text-center">Entries</th>
                    <th className="px-3 py-2 text-right">Net of VAT (Base)</th>
                    <th className="px-3 py-2 text-right text-rose-400">12% Input VAT</th>
                    <th className="px-3 py-2 text-right">Total Spent (₱)</th>
                    <th className="px-3 py-2 text-right">% Share</th>
                    <th className="px-3 py-2 text-center">Action / Transactions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {expensesCategorySummary.map((c) => {
                    const isExpanded = expandedCategory === c.category;
                    const matching = expenseEntries.filter((e) => e.category === c.category);

                    return (
                      <React.Fragment key={c.category}>
                        <tr
                          onClick={() => {
                            setExpenseCatFilter(c.category);
                            setExpandedCategory((prev) => (prev === c.category ? null : c.category));
                            if (c.count === 1 && matching[0]) {
                              onOpenEntry(matching[0].id);
                            }
                          }}
                          className={`hover:bg-slate-800/70 transition cursor-pointer group ${
                            isExpanded ? 'bg-rose-950/40 border-l-4 border-rose-500' : expenseCatFilter === c.category ? 'bg-rose-950/20' : ''
                          }`}
                          title={`Click to view actual ${c.label} transactions`}
                        >
                          <td className="px-3 py-2 font-semibold text-slate-200 group-hover:text-rose-300 transition flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 opacity-60 group-hover:opacity-100" />
                            <span>{c.label}</span>
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5 text-rose-400 ml-1" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-300 ml-1" />
                            )}
                          </td>
                          <td className="px-3 py-2 text-center font-mono text-slate-300">
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-xs font-bold border border-slate-700">
                              {c.count}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-300">
                            {formatPesos(c.netCents)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-rose-300">
                            {c.vatCents > 0 ? formatPesos(c.vatCents) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-white">
                            {formatPesos(c.totalCents)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-400">
                            {pct(c.totalCents, spent)}%
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                            <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                              {c.count === 1 && matching[0] ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenEntry(matching[0].id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm cursor-pointer transition"
                                  title={`Open actual transaction for ${c.label}`}
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>View Transaction</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setExpenseCatFilter(c.category);
                                    setExpandedCategory((prev) => (prev === c.category ? null : c.category));
                                  }}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border shadow-sm cursor-pointer transition ${
                                    isExpanded
                                      ? 'bg-rose-900 text-white border-rose-500'
                                      : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600'
                                  }`}
                                  title={`View all ${c.count} transactions for ${c.label}`}
                                >
                                  <Eye className="w-3.5 h-3.5 text-blue-400" />
                                  <span>{isExpanded ? 'Hide' : `View (${c.count})`}</span>
                                  {isExpanded ? <ChevronDown className="w-3 h-3 ml-0.5" /> : <ChevronRight className="w-3 h-3 ml-0.5" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {/* Expanded Inline Transactions List */}
                        {isExpanded && (
                          <tr className="bg-slate-900/95 border-y-2 border-rose-500/50 animate-fadeIn">
                            <td colSpan={7} className="p-3.5">
                              <div className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                                  <div className="flex items-center gap-2">
                                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                                    <h4 className="font-bold text-white text-xs flex items-center gap-1.5">
                                      <span>Actual Transactions:</span>
                                      <span className="text-rose-300 font-semibold">{c.label}</span>
                                      <span className="text-[11px] font-normal text-slate-400">
                                        ({matching.length} {matching.length === 1 ? 'transaction' : 'transactions'} · Total: <strong className="text-white font-mono">{formatPesos(c.totalCents)}</strong>)
                                      </span>
                                    </h4>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        const el = document.getElementById('itemized-expenses-ledger');
                                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                                      }}
                                      className="text-[11px] text-cyan-400 hover:text-cyan-300 font-medium underline flex items-center gap-1 cursor-pointer"
                                      title="Jump to full ledger table below"
                                    >
                                      <span>Scroll to Full Itemized Ledger</span>
                                      <ArrowDownLeft className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        setExpandedCategory(null);
                                      }}
                                      className="px-2 py-0.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold border border-slate-700 cursor-pointer"
                                    >
                                      ✕ Hide
                                    </button>
                                  </div>
                                </div>

                                {matching.length === 0 ? (
                                  <p className="text-xs text-slate-500 py-3 text-center">No transactions recorded for this category.</p>
                                ) : (
                                  <div className="overflow-x-auto border border-slate-800 rounded-lg">
                                    <table className="w-full text-xs min-w-[760px]">
                                      <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                                        <tr>
                                          <th className="px-3 py-2">Date</th>
                                          <th className="px-3 py-2">Project</th>
                                          <th className="px-3 py-2">Supplier &amp; TIN</th>
                                          <th className="px-3 py-2">Receipt / OR #</th>
                                          <th className="px-3 py-2">Description &amp; Items</th>
                                          <th className="px-3 py-2 text-right">Net of VAT</th>
                                          <th className="px-3 py-2 text-right text-rose-400">12% VAT</th>
                                          <th className="px-3 py-2 text-right">Total Paid (₱)</th>
                                          <th className="px-3 py-2 text-center">Action</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-800 bg-slate-900/60">
                                        {matching.map((tx) => {
                                          const vat = tx.vatCents ?? 0;
                                          const net = tx.amountCents - vat;
                                          const pLabel = tx.projectId === GENERAL_PROJECT ? OPERATIONAL_LABEL : projectLabel(tx.projectId);
                                          return (
                                            <tr
                                              key={tx.id}
                                              onClick={(ev) => {
                                                ev.stopPropagation();
                                                onOpenEntry(tx.id);
                                              }}
                                              className="hover:bg-slate-800/80 transition cursor-pointer"
                                              title="Click to view full transaction details & receipts"
                                            >
                                              <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-300">
                                                {tx.date}
                                              </td>
                                              <td className="px-3 py-2 max-w-32 truncate text-slate-200" title={pLabel}>
                                                {pLabel}
                                              </td>
                                              <td className="px-3 py-2 max-w-44 truncate">
                                                <div className="font-semibold text-slate-100 truncate" title={tx.supplier}>{tx.supplier}</div>
                                                <div className="text-[10px] font-mono text-slate-400 truncate">
                                                  {tx.supplierTin ? `TIN: ${tx.supplierTin}` : <span className="text-amber-400">No TIN</span>}
                                                </div>
                                              </td>
                                              <td className="px-3 py-2 whitespace-nowrap font-mono text-slate-300">
                                                {tx.receiptNo || '—'}
                                              </td>
                                              <td className="px-3 py-2 max-w-60">
                                                <div className="text-slate-200 font-medium truncate" title={tx.description}>{tx.description}</div>
                                                {tx.lines?.length > 0 && (
                                                  <div className="text-[10px] text-slate-400 truncate">
                                                    {tx.lines.map((l) => `${l.qtyMilli > 1000 ? `${(l.qtyMilli / 1000).toLocaleString()}× ` : ''}${l.description}`).join(' · ')}
                                                  </div>
                                                )}
                                              </td>
                                              <td className="px-3 py-2 text-right font-mono text-slate-300">
                                                {formatPesos(net)}
                                              </td>
                                              <td className="px-3 py-2 text-right font-mono text-rose-300">
                                                {vat > 0 ? formatPesos(vat) : '—'}
                                              </td>
                                              <td className="px-3 py-2 text-right font-mono font-bold text-white">
                                                {formatPesos(tx.amountCents)}
                                              </td>
                                              <td className="px-3 py-2 text-center whitespace-nowrap" onClick={(ev) => ev.stopPropagation()}>
                                                <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                                                  <button
                                                    type="button"
                                                    onClick={() => onOpenEntry(tx.id)}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm cursor-pointer transition"
                                                    title="Open full transaction details, receipt, and audit trail"
                                                  >
                                                    <Eye className="w-3.5 h-3.5" />
                                                    <span>View Full Transaction</span>
                                                  </button>
                                                  {onEditEntry && (
                                                    <button
                                                      type="button"
                                                      onClick={() => onEditEntry(tx)}
                                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition"
                                                      title="Edit this expense transaction"
                                                    >
                                                      <Pencil className="w-3.5 h-3.5 text-blue-300" />
                                                      <span>Edit</span>
                                                    </button>
                                                  )}
                                                </div>
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr
                    onClick={() => {
                      setExpenseCatFilter('ALL');
                      setExpandedCategory(null);
                    }}
                    className="bg-slate-950/80 border-t border-slate-700 font-bold font-mono text-xs hover:bg-slate-800/60 cursor-pointer transition"
                    title="Click to show all categories"
                  >
                    <td className="px-3 py-2 text-slate-200 uppercase font-sans text-[11px] hover:text-blue-300">Total Expenses (Show All)</td>
                    <td className="px-3 py-2 text-center text-slate-300">{expenseEntries.length}</td>
                    <td className="px-3 py-2 text-right text-slate-300">{formatPesos(s.vat.netOfVatCents)}</td>
                    <td className="px-3 py-2 text-right text-rose-300">{formatPesos(s.vat.totalCents)}</td>
                    <td className="px-3 py-2 text-right text-white font-black">{formatPesos(spent)}</td>
                    <td className="px-3 py-2 text-right text-slate-300">100%</td>
                    <td className="px-3 py-2 text-center text-slate-400 font-sans text-[11px]">
                      {expandedCategory ? 'Click to collapse' : 'Click category to view'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {/* Itemized Transaction-Level Expenses Ledger */}
          <section id="itemized-expenses-ledger" className={card} aria-label="Itemized Transaction Expenses Ledger">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <ReceiptText className="w-4 h-4 text-emerald-400" />
                  Itemized Expenses Transaction Ledger (Detailed Report)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Complete register of all expenses: supplier, TIN, receipt number, funding source, purchased items, and VAT claimability
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Showing {filteredExpenses.length} of {expenseEntries.length} expenses
              </span>
            </div>

            {/* Active Category Filter Callout */}
            {expenseCatFilter !== 'ALL' && (
              <div className="p-2.5 bg-rose-950/40 border border-rose-800/60 rounded-xl flex items-center justify-between text-xs text-rose-200 mb-3 animate-fadeIn">
                <div className="flex items-center gap-2">
                  <Filter className="w-4 h-4 text-rose-400" />
                  <span>
                    Filtered by Category: <strong className="text-white underline">{catLabel(expenseCatFilter)}</strong> ({filteredExpenses.length} {filteredExpenses.length === 1 ? 'transaction' : 'transactions'})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setExpenseCatFilter('ALL');
                    setExpandedCategory(null);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-600 cursor-pointer transition"
                >
                  ✕ Clear Filter (Show All {expenseEntries.length})
                </button>
              </div>
            )}

            {/* Filter Bar */}
            <div className="p-3 bg-slate-950/70 border border-slate-800 rounded-xl flex flex-wrap items-center gap-2.5 mb-3 text-xs">
              <div className="relative flex-1 min-w-44">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search description, supplier, TIN, receipt#, item serial..."
                  value={expenseSearch}
                  onChange={(e) => setExpenseSearch(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>

              {/* Category Filter + Manage Button */}
              <div className="flex items-center gap-1.5">
                <select
                  value={expenseCatFilter}
                  onChange={(e) => setExpenseCatFilter(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
                >
                  <option value="ALL">All Categories</option>
                  <optgroup label="Standard Categories">
                    {Object.entries(CATEGORY_LABEL).map(([cat, label]) => (
                      <option key={cat} value={cat}>{overrides[cat] || label}</option>
                    ))}
                  </optgroup>
                  {customCategories.length > 0 && (
                    <optgroup label="Custom Categories">
                      {customCategories.map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => setShowCategoriesModal(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 hover:text-cyan-200 border border-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer transition shrink-0"
                  title="Add, edit, or delete expense categories"
                >
                  <Pencil className="w-3 h-3 text-cyan-400" />
                  <span>Categories</span>
                </button>
              </div>

              {/* VAT Filter */}
              <select
                value={expenseVatFilter}
                onChange={(e) => setExpenseVatFilter(e.target.value as any)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All VAT Status</option>
                <option value="WITH_VAT">With 12% VAT only</option>
                <option value="NO_VAT">Zero / No VAT</option>
              </select>

              {/* Claimability Filter */}
              <select
                value={expenseClaimFilter}
                onChange={(e) => setExpenseClaimFilter(e.target.value as any)}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-blue-500"
              >
                <option value="ALL">All Claim Status</option>
                <option value="CLAIMABLE">eFPS Claimable (TIN + OR)</option>
                <option value="UNCLAIMABLE">Missing TIN or Receipt</option>
              </select>
            </div>

            {/* Itemized Table */}
            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs min-w-[880px]">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                  <tr>
                    <th className="px-3 py-2">Transaction Date</th>
                    <th className="px-3 py-2">Project / Scope</th>
                    <th className="px-3 py-2">Supplier &amp; TIN</th>
                    <th className="px-3 py-2">Receipt / Invoice #</th>
                    <th className="px-3 py-2">Description &amp; Items</th>
                    <th className="px-3 py-2">Funding Source</th>
                    <th className="px-3 py-2 text-right">Net of VAT</th>
                    <th className="px-3 py-2 text-right text-rose-400">12% VAT</th>
                    <th className="px-3 py-2 text-right">Total Paid (₱)</th>
                    <th className="px-3 py-2 text-center">Status</th>
                    <th className="px-3 py-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="px-4 py-8 text-center text-slate-500">
                        No expense records match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((e) => {
                      const vat = e.vatCents ?? 0;
                      const net = e.amountCents - vat;
                      const isClaimable = Boolean(vat > 0 && e.supplierTin && e.receiptNo);
                      const pLabel = e.projectId === GENERAL_PROJECT ? OPERATIONAL_LABEL : projectLabel(e.projectId);

                      return (
                        <tr
                          key={e.id}
                          onClick={() => onOpenEntry(e.id)}
                          className="hover:bg-slate-800/60 transition cursor-pointer"
                          title="Click to view expense details & audit trail"
                        >
                          <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-300">
                            {e.date}
                          </td>
                          <td className="px-3 py-2 max-w-40 truncate">
                            <span className={`text-[11px] font-medium truncate block ${e.projectId === GENERAL_PROJECT ? 'text-amber-400' : 'text-slate-200'}`} title={pLabel}>
                              {pLabel}
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              {catLabel(e.category)}
                            </span>
                          </td>
                          <td className="px-3 py-2 max-w-44 truncate">
                            <div className="font-semibold text-slate-200 truncate" title={e.supplier}>{e.supplier}</div>
                            <div className="text-[10px] font-mono text-slate-400 truncate">
                              {e.supplierTin ? `TIN: ${e.supplierTin}` : <span className="text-amber-400">No TIN</span>}
                            </div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-slate-300">
                            <div>{e.receiptNo || '—'}</div>
                            {e.receipts.length > 0 && (
                              <div className="text-[9px] text-slate-500">
                                {e.receipts.map((r) => (r.docType ? RECEIPT_DOC_TYPE_LABEL[r.docType]?.split(' (')[0] || r.docType : 'Attachment')).join(', ')}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 max-w-56">
                            <div className="text-slate-200 font-medium truncate" title={e.description}>
                              {e.description}
                            </div>
                            {e.lines.length > 0 && (
                              <div className="text-[10px] text-slate-400 truncate mt-0.5">
                                {e.lines.length} {e.lines.length === 1 ? 'item' : 'items'}: {e.lines.map((l) => `${l.qtyMilli > 1000 ? `${(l.qtyMilli / 1000).toLocaleString()}× ` : ''}${l.description}`).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 max-w-36 truncate text-[11px]">
                            <div className="text-slate-300 truncate">{FUNDING_LABEL[e.fundingSource]}</div>
                            {e.fundingDetail && (
                              <div className="text-[10px] text-slate-500 truncate" title={e.fundingDetail}>
                                {e.fundingDetail}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-slate-300 whitespace-nowrap">
                            {formatPesos(net)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-rose-300 whitespace-nowrap">
                            {vat > 0 ? formatPesos(vat) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-white whitespace-nowrap">
                            {formatPesos(e.amountCents)}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            {vat > 0 ? (
                              isClaimable ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-800">
                                  Claimable ✓
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-800" title="Missing supplier TIN or receipt number">
                                  ⚠️ Missing TIN/OR
                                </span>
                              )
                            ) : (
                              <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400">
                                Non-VAT
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                              <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); onOpenEntry(e.id); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                                title="View expense details & audit trail"
                              >
                                <Eye className="w-3.5 h-3.5 text-blue-400" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  if (onEditEntry) onEditEntry(e);
                                  else onOpenEntry(e.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                                title="Edit this expense"
                              >
                                <Pencil className="w-3.5 h-3.5 text-blue-300" />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION: GOVERNMENT TAXES & WITHHOLDINGS
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'taxes_withheld' && (
        <div className="space-y-5 animate-fadeIn">
          <section className={card} aria-label="Government Taxes and Withholdings Report">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Calculator className="w-5 h-5 text-blue-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Government Taxes &amp; Withholdings Breakdown Report</h3>
                  <p className="text-[11px] text-slate-400">
                    Itemized BIR / COA statutory deductions withheld from awarded contracts (Gross / 1.12 formula)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Deductions Withheld</span>
                  <span className="font-mono text-base font-black text-rose-300">
                    {formatPesos(s.taxesWithheld.totalWithheldCents)}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {/* 5% Final VAT */}
              <div
                onClick={() => {
                  setGlobalSearch('5%');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-blue-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all transactions with 5% Final VAT withheld"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-blue-300 block group-hover:text-blue-200">5% Final VAT</span>
                  <ArrowUpRight className="w-3 h-3 text-blue-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.vat5Cents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.vat5Count} {s.taxesWithheld.vat5Count === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>

              {/* 2% EWT (Infra) */}
              <div
                onClick={() => {
                  setGlobalSearch('2%');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-indigo-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all transactions with 2% EWT withheld"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-indigo-300 block group-hover:text-indigo-200">2% EWT (Infra)</span>
                  <ArrowUpRight className="w-3 h-3 text-indigo-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.ewt2Cents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.ewt2Count} {s.taxesWithheld.ewt2Count === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>

              {/* 1% EWT (Goods) */}
              <div
                onClick={() => {
                  setGlobalSearch('1%');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-sky-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all transactions with 1% EWT withheld"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-sky-300 block group-hover:text-sky-200">1% EWT (Goods)</span>
                  <ArrowUpRight className="w-3 h-3 text-sky-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.ewt1Cents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.ewt1Count} {s.taxesWithheld.ewt1Count === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>

              {/* Retention */}
              <div
                onClick={() => {
                  setGlobalSearch('retention');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-amber-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all transactions with Retention withheld"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-amber-300 block group-hover:text-amber-200">Retention</span>
                  <ArrowUpRight className="w-3 h-3 text-amber-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.retentionCents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.retentionCount} {s.taxesWithheld.retentionCount === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>

              {/* Delay Penalties */}
              <div
                onClick={() => {
                  setGlobalSearch('penalty');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-rose-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all transactions with Delay Penalties"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-rose-400 block group-hover:text-rose-300">Delay Penalties</span>
                  <ArrowUpRight className="w-3 h-3 text-rose-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.penaltyCents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.penaltyCount} {s.taxesWithheld.penaltyCount === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>

              {/* Other Deductions */}
              <div
                onClick={() => {
                  setGlobalTxType('CHEQUE');
                  setActiveSection('all_transactions');
                }}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5 cursor-pointer hover:border-slate-500/80 hover:bg-slate-800/80 transition group"
                title="Click to view all deductions in transaction ledger"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block group-hover:text-slate-300">Other Deductions</span>
                  <ArrowUpRight className="w-3 h-3 text-slate-400 opacity-60 group-hover:opacity-100" />
                </div>
                <span className="font-mono text-sm sm:text-base font-bold text-white block mt-0.5">
                  {formatPesos(s.taxesWithheld.otherDeductionsCents)}
                </span>
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {s.taxesWithheld.otherDeductionsCount} items
                </span>
              </div>
            </div>

            {/* Summarized Reconciliation Line */}
            <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
              <div className="flex flex-wrap items-center gap-3 text-slate-300">
                <span>Gross Billed: <strong className="text-white">{formatPesos(s.grossBilledCents)}</strong></span>
                <span>− Total Withheld: <strong className="text-rose-300">{formatPesos(s.taxesWithheld.totalWithheldCents)}</strong></span>
                <span>= Net Cheques Received: <strong className="text-emerald-300">{formatPesos(s.incomeReceivedCents)}</strong></span>
              </div>
              <span className="text-[11px] text-slate-400">
                Effective withholding rate: {pct(s.taxesWithheld.totalWithheldCents, s.grossBilledCents)}%
              </span>
            </div>
          </section>

          {/* Cheque funds: how much of each cheque is spent */}
          <section className={card} aria-label="Cheque funds">
            <h3 className="text-sm font-bold text-white">Cheque funds: how much of each cheque is spent</h3>
            <p className="text-[11px] text-slate-400 mt-0.5 mb-3">Expenses paid from "project proceeds" are linked to the exact cheque they came from, so you can see what is left of each one.</p>
            {s.chequeUse.length === 0 ? (
              <p className="text-xs text-slate-500">No cheques recorded yet.</p>
            ) : (
              <ul className="space-y-2">
                {s.chequeUse.map((c) => {
                  const over = c.remainingCents < 0;
                  const used = pct(c.usedCents, c.amountCents);
                  return (
                    <li key={c.id}>
                      <button type="button" onClick={() => onOpenEntry(c.id)} className="w-full text-left rounded-xl border border-slate-700 bg-slate-950/50 hover:bg-slate-800/60 p-3 cursor-pointer">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                          <span className="text-slate-100 font-semibold truncate">{c.label}</span>
                          <span className="text-slate-400 truncate">{projectLabel(c.projectId)} · {CHEQUE_STATUS_LABEL[c.status].split(' (')[0]}</span>
                        </div>
                        <div className="mt-2 h-2 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, used)} aria-label={`${c.label}: ${used}% spent`}>
                          <div className={`h-full ${over ? 'bg-rose-500' : 'bg-amber-400/80'}`} style={{ width: `${Math.min(100, used)}%` }} />
                        </div>
                        <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-[11px] font-mono">
                          <span className="text-emerald-300">Cheque {formatPesos(c.amountCents)}</span>
                          <span className="text-rose-300">Spent from it {formatPesos(c.usedCents)}</span>
                          <span className={over ? 'text-rose-300 font-bold' : 'text-slate-200'}>{over ? `OVERSPENT by ${formatPesos(-c.remainingCents)}` : `Left ${formatPesos(c.remainingCents)}`}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION: CHEQUE REGISTER & CLEARING LOG
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'cheques' && (
        <div className="space-y-5 animate-fadeIn">
          <section className={card} aria-label="Cheque Clearing Register and Deposit Tracker">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">Cheque Clearing Register &amp; Deposit Log</h3>
                  <p className="text-[11px] text-slate-400">
                    Detailed timestamp log of received, deposited, and credited cheques with ABC vs Award comparisons
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportChequesPdf}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                  title="Download official Cheque Register (PDF)"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Export Cheques (PDF)</span>
                </button>
                <div className="relative min-w-48">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search cheque#, bank, payer..."
                    value={chequeSearch}
                    onChange={(e) => setChequeSearch(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <span className="text-xs font-mono text-slate-400 shrink-0">
                  {filteredCheques.length} {filteredCheques.length === 1 ? 'cheque' : 'cheques'}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded-xl">
              <table className="w-full text-xs min-w-[760px]">
                <thead className="bg-slate-950 text-slate-400 text-[10px] uppercase font-mono text-left">
                  <tr>
                    <th className="px-3 py-2">Transaction / Cheque Date</th>
                    <th className="px-3 py-2">Issuing Bank &amp; Payer</th>
                    <th className="px-3 py-2">Project (ABC vs Award)</th>
                    <th className="px-3 py-2 text-right">Gross / Deductions</th>
                    <th className="px-3 py-2 text-right">Cheque Face Value</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Deposited / Credited</th>
                    <th className="px-3 py-2">Documents</th>
                    <th className="px-3 py-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredCheques.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                        No cheques match the search query.
                      </td>
                    </tr>
                  ) : (
                    filteredCheques.map((e) => {
                      const hasAbc = e.abcCents !== undefined;
                      const hasContract = e.contractPriceCents !== undefined;
                      const docsCount = e.receipts.length;

                      return (
                        <tr
                          key={e.id}
                          onClick={() => onOpenEntry(e.id)}
                          className="hover:bg-slate-800/60 transition cursor-pointer"
                          title="Click to view expense details & audit trail"
                        >
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            <div className="font-bold text-slate-100">{e.chequeNo || '—'}</div>
                            <div className="text-[10px] text-slate-400">{e.date}</div>
                          </td>
                          <td className="px-3 py-2 max-w-44 truncate">
                            <div className="font-semibold text-slate-200 truncate" title={e.bankName || e.issuingBank || 'Payer bank'}>
                              {e.bankName || e.issuingBank || '—'}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate" title={e.payer}>
                              {e.payer}
                            </div>
                          </td>
                          <td className="px-3 py-2 max-w-48 truncate">
                            <div className="text-slate-200 font-medium truncate" title={projectLabel(e.projectId)}>
                              {projectLabel(e.projectId)}
                            </div>
                            {(hasAbc || hasContract) && (
                              <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1">
                                {hasAbc && <span>ABC: {formatPesos(e.abcCents!)}</span>}
                                {hasAbc && hasContract && <span>·</span>}
                                {hasContract && <span className="text-emerald-400">Award: {formatPesos(e.contractPriceCents!)}</span>}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                            <div className="text-slate-300">{e.grossCents ? formatPesos(e.grossCents) : '—'}</div>
                            {e.deductions.length > 0 && (
                              <div className="text-[10px] text-rose-400">
                                − {formatPesos(e.deductions.reduce((sum, d) => sum + d.amountCents, 0))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-bold text-emerald-300 whitespace-nowrap">
                            {formatPesos(e.amountCents)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              e.status === 'CLEARED'
                                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-800/80'
                                : e.status === 'DEPOSITED'
                                  ? 'bg-blue-950/80 text-blue-300 border border-blue-800/80'
                                  : e.status === 'BOUNCED'
                                    ? 'bg-rose-950/80 text-rose-300 border border-rose-800/80'
                                    : 'bg-slate-800 text-slate-300 border border-slate-700'
                            }`}>
                              {CHEQUE_STATUS_LABEL[e.status]?.split(' (')[0] || e.status}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">
                            {e.depositDate ? (
                              <div>
                                <div className="text-slate-200">{e.depositDate} {e.depositTime && <span className="text-slate-400 font-semibold">{e.depositTime}</span>}</div>
                                {e.depositAccount && (
                                  <div className="text-[10px] text-blue-300 truncate max-w-36" title={e.depositAccount}>
                                    🏦 {e.depositAccount}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-500">Not deposited</span>
                            )}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <div className="flex flex-wrap gap-1">
                              {e.receipts.some((r) => r.docType === 'VOUCHER') && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-950/80 text-amber-300 border border-amber-800/60" title="Disbursement Voucher attached">
                                  DV
                                </span>
                              )}
                              {e.receipts.some((r) => r.docType === 'BIR_2307') && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-blue-950/80 text-blue-300 border border-blue-800/60" title="BIR 2307 attached">
                                  2307
                                </span>
                              )}
                              {e.receipts.some((r) => r.docType === 'CHEQUE_IMAGE') && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-950/80 text-emerald-300 border border-emerald-800/60" title="Cheque image attached">
                                  IMG
                                </span>
                              )}
                              {e.receipts.some((r) => r.docType === 'SERVICE_INVOICE') && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-950/80 text-purple-300 border border-purple-800/60" title="Service invoice attached">
                                  SI
                                </span>
                              )}
                              {docsCount === 0 && <span className="text-slate-500 text-[10px]">—</span>}
                            </div>
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                              <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); onOpenEntry(e.id); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                                title="View cheque details & audit trail"
                              >
                                <Eye className="w-3.5 h-3.5 text-blue-400" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  if (onEditEntry) onEditEntry(e);
                                  else onOpenEntry(e.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                                title="Edit this cheque"
                              >
                                <Pencil className="w-3.5 h-3.5 text-blue-300" />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      {/* ─────────────────────────────────────────────────────────────
          SECTION: ALL TRANSACTIONS LEDGER (MASTER REPORT)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'all_transactions' && (
        <div className="space-y-4 animate-fadeIn">
          {/* Section Header Banner */}
          <div className="rounded-2xl border border-purple-800/60 bg-gradient-to-r from-purple-950/70 via-slate-900/80 to-indigo-950/70 p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Layers className="w-5 h-5 text-purple-400" /> Master Transaction Ledger &amp; Itemized Report
                </h3>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                  Unified chronological record of every cheque received, expense disbursed, opening balance recorded, and fund transfer across all company projects and operations.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportFilteredCsv}
                  className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                >
                  <Download className="w-3.5 h-3.5" /> Download Report (CSV)
                </button>
                <button
                  type="button"
                  onClick={handleExportFilteredPdf}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                  title="Download official Master Financial Transaction Ledger (PDF)"
                >
                  <FileDown className="w-3.5 h-3.5" /> Download Report (PDF)
                </button>
              </div>
            </div>
          </div>

          {/* Master Transactions Table */}
          <section className="rounded-2xl border border-slate-700/70 bg-slate-900/80 p-4 space-y-3" aria-label="Transactions Ledger">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400 font-mono">
                Itemized Ledger ({activeEntries.length} transactions)
              </span>
              <div className="flex items-center gap-2 text-xs font-mono">
                <span className="text-emerald-400">Total In: {formatPesos(filteredMoneyIn)}</span>
                <span className="text-slate-600">|</span>
                <span className="text-rose-400">Total Out: {formatPesos(filteredMoneyOut)}</span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800">
                    <th className="px-3 py-2.5 whitespace-nowrap">Transaction Date</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Type</th>
                    <th className="px-3 py-2.5 whitespace-nowrap">Ref / Cheque #</th>
                    <th className="px-3 py-2.5">Supplier / Procuring Entity / Payer</th>
                    <th className="px-3 py-2.5">Description / Scope</th>
                    <th className="px-3 py-2.5">Source / E-Wallet / Bank</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Gross / Billed</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Taxes / Deductions</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Money In</th>
                    <th className="px-3 py-2.5 text-right whitespace-nowrap">Money Out</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">Status</th>
                    <th className="px-3 py-2.5 text-center whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 text-slate-200">
                  {activeEntries.length === 0 ? (
                    <tr>
                      <td colSpan={12} className="px-4 py-8 text-center text-slate-500">
                        No transactions match your current date or type filters.
                      </td>
                    </tr>
                  ) : (
                    activeEntries.map((e) => {
                      const isIncome = e.kind === 'INCOME';
                      const isTransfer = isTransferEntry(e);
                      const isBalance = isBeginningBalanceEntry(e);
                      const isRealCheque = isRealChequeEntry(e);
                      const isBankTx = isBankTransferEntry(e);
                      const isCashIn = isCashOnHandEntry(e);
                      const isOperational = !isIncome && e.projectId === GENERAL_PROJECT;

                      const txDate = e.date || (e as any).chequeDate || e.createdAt?.slice(0, 10);
                      const pLabel = e.projectId === GENERAL_PROJECT ? (isBalance ? 'Starting Capital / Balance' : OPERATIONAL_LABEL) : projectLabel(e.projectId);
                      const party = isBalance
                        ? ((e as any).depositAccount || (e as any).payer || 'Company Funds')
                        : isIncome
                          ? (e as any).payer
                          : (e as any).supplier;
                      const refNo = isBalance
                        ? ((e as any).chequeNo || 'STARTING-BAL')
                        : isIncome
                          ? (e as any).chequeNo
                          : ((e as any).referenceNo || (e as any).receiptNo);
                      const fundSource = isIncome ? (e as any).depositAccount : ((e as any).fundingDetail || FUNDING_LABEL[(e as any).fundingSource as FundingSource] || (e as any).fundingSource);

                      const isEw = /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i.test(fundSource || '') || e.paymentMethod === 'E_WALLET';
                      const isBank = !isEw && (e.paymentMethod === 'BANK_TRANSFER' || (fundSource && fundSource !== 'Cash on Hand'));

                      const deductionsCents = isBalance ? 0 : isIncome ? (((e as any).deductions || []).reduce((acc: number, d: any) => acc + d.amountCents, 0)) : ((e as any).vatCents ?? 0);

                      return (
                        <tr
                          key={e.id}
                          onClick={() => onOpenEntry(e.id)}
                          className="hover:bg-slate-800/60 transition cursor-pointer"
                          title="Click to view details & audit trail"
                        >
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-200">
                            <div>{txDate}</div>
                            {(e as any).depositTime && <div className="text-[10px] text-slate-400 font-semibold">{(e as any).depositTime}</div>}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1.5 w-fit ${
                              isTransfer
                                ? 'bg-indigo-950/80 text-indigo-300 border border-indigo-700/60'
                                : isBalance
                                  ? isEw
                                    ? 'bg-purple-950/80 text-purple-300 border border-purple-700/60'
                                    : isBank
                                      ? 'bg-cyan-950/80 text-cyan-300 border border-cyan-700/60'
                                      : 'bg-amber-950/80 text-amber-300 border border-amber-700/60'
                                  : isRealCheque
                                    ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700/60'
                                    : isBankTx
                                      ? 'bg-sky-950/80 text-sky-300 border border-sky-700/60'
                                      : isCashIn
                                        ? 'bg-amber-950/80 text-amber-300 border border-amber-700/60'
                                        : isOperational
                                          ? 'bg-blue-950/80 text-blue-300 border border-blue-700/60'
                                          : 'bg-rose-950/80 text-rose-300 border border-rose-700/60'
                            }`}>
                              {isTransfer ? (
                                <>
                                  <ArrowLeftRight className="w-3 h-3 text-indigo-400" />
                                  <span>TRANSFER</span>
                                </>
                              ) : isBalance ? (
                                isEw ? (
                                  <>
                                    <Smartphone className="w-3 h-3 text-purple-400" />
                                    <span>STARTING E-WALLET</span>
                                  </>
                                ) : isBank ? (
                                  <>
                                    <Landmark className="w-3 h-3 text-cyan-400" />
                                    <span>STARTING BANK BAL</span>
                                  </>
                                ) : (
                                  <>
                                    <Coins className="w-3 h-3 text-amber-400" />
                                    <span>STARTING CASH BAL</span>
                                  </>
                                )
                              ) : isRealCheque ? (
                                <>
                                  <Banknote className="w-3 h-3 text-emerald-400" />
                                  <span>CHEQUE RECEIVED</span>
                                </>
                              ) : isBankTx ? (
                                <>
                                  <Landmark className="w-3 h-3 text-sky-400" />
                                  <span>BANK TRANSFER</span>
                                </>
                              ) : isCashIn ? (
                                <>
                                  <Wallet className="w-3 h-3 text-amber-400" />
                                  <span>CASH IN</span>
                                </>
                              ) : isOperational ? (
                                <>
                                  <Building2 className="w-3 h-3 text-blue-400" />
                                  <span>OPERATIONAL</span>
                                </>
                              ) : (
                                <>
                                  <Briefcase className="w-3 h-3 text-rose-400" />
                                  <span>PROJECT EXP</span>
                                </>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] font-semibold text-slate-100">
                            <span className="flex items-center gap-1">
                              {isRealCheque ? (
                                <Banknote className="w-3 h-3 text-emerald-400" />
                              ) : isBank || isBankTx ? (
                                <Landmark className="w-3 h-3 text-sky-400" />
                              ) : isEw ? (
                                <Smartphone className="w-3 h-3 text-purple-400" />
                              ) : (
                                <Wallet className="w-3 h-3 text-amber-400" />
                              )}
                              <span>{refNo || '—'}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-slate-100 font-medium max-w-44 truncate" title={party}>
                            {party || '—'}
                          </td>
                          <td className="px-3 py-2 text-slate-300 max-w-48">
                            <div className="truncate font-medium text-slate-100" title={e.description}>{e.description}</div>
                            <div className="text-[10px] text-slate-400 truncate" title={pLabel}>{pLabel}</div>
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-[11px]">
                            <span className="flex items-center gap-1.5 truncate max-w-48" title={fundSource}>
                              <span>{isEw ? '📱' : isBank ? '🏦' : '💵'}</span>
                              <span className="truncate">{fundSource || 'Company Funds'}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono text-[11px] text-slate-400">
                            {isIncome && !isBalance && (e as any).grossCents ? formatPesos((e as any).grossCents) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono text-[11px]">
                            {deductionsCents > 0 ? (
                              <span className={isIncome ? 'text-amber-300' : 'text-blue-300'}>
                                {formatPesos(deductionsCents)}
                              </span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono text-[11px] font-bold text-emerald-300">
                            {isIncome ? `+${formatPesos(e.amountCents)}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap font-mono text-[11px] font-bold text-rose-300">
                            {!isIncome ? `−${formatPesos(e.amountCents)}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              e.voided
                                ? 'bg-slate-800 text-rose-400 border border-rose-800/40 line-through'
                                : isIncome
                                  ? ((e as any).status === 'CLEARED' ? 'bg-emerald-950 text-emerald-300' : 'bg-blue-950 text-blue-300')
                                  : 'bg-slate-800 text-slate-300'
                            }`}>
                              {e.voided ? 'VOIDED' : isIncome ? (e as any).status : 'RECORDED'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center whitespace-nowrap">
                            <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                              <button
                                type="button"
                                onClick={(ev) => { ev.stopPropagation(); onOpenEntry(e.id); }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                                title="View transaction details & audit trail"
                              >
                                <Eye className="w-3.5 h-3.5 text-blue-400" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  if (onEditEntry) onEditEntry(e);
                                  else onOpenEntry(e.id);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-950/90 hover:bg-blue-900 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                                title="Edit this transaction"
                              >
                                <Pencil className="w-3.5 h-3.5 text-blue-300" />
                                <span>Edit</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION: IMMUTABLE AUDIT TRAIL (CHAINED RECORDS)
          ───────────────────────────────────────────────────────────── */}
      {activeSection === 'audit_trail' && (
        <div className="space-y-4 animate-fadeIn">
          {/* Audit Trail Policy & Cryptographic Verification Header */}
          <div className="rounded-2xl border border-sky-800/60 bg-gradient-to-r from-sky-950/70 via-slate-900/80 to-blue-950/70 p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-sky-900/60">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Shield className="w-5 h-5 text-sky-400" /> System-Wide Immutable Audit Trail
                </h3>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl">
                  Cryptographically chained audit trail logging every financial and operational event. <strong>Zero-Modification Policy:</strong> Audit entries cannot be edited, altered, or deleted by any user or administrator.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setActiveSection('overview')}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer border border-slate-700 transition"
                  title="Return to Summary & KPI Overview"
                >
                  <LayoutDashboard className="w-3.5 h-3.5 text-blue-400" />
                  <span>Back to Summary</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportAuditCsv}
                  className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition shrink-0"
                >
                  <Download className="w-3.5 h-3.5" /> Export Audit Log (CSV)
                </button>
                <button
                  type="button"
                  onClick={handleExportAuditPdf}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition shrink-0"
                  title="Download official System-Wide Cryptographic Audit Trail (PDF)"
                >
                  <FileDown className="w-3.5 h-3.5" /> Export Audit Log (PDF)
                </button>
              </div>
            </div>

            {/* Cryptographic Chain Integrity Status Badge */}
            <div className="flex items-center justify-between flex-wrap gap-2 pt-3 text-xs">
              <div className="flex items-center gap-2">
                {auditIntegrity.valid ? (
                  <span className="flex items-center gap-1.5 text-emerald-300 font-semibold bg-emerald-950/80 px-2.5 py-1 rounded-lg border border-emerald-700/60 font-mono text-[11px]">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    Cryptographic Integrity Verified: {auditIntegrity.total} records chained with SHA-256
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-rose-300 font-semibold bg-rose-950/80 px-2.5 py-1 rounded-lg border border-rose-700/60 font-mono text-[11px]">
                    <ShieldAlert className="w-4 h-4 text-rose-400" />
                    Integrity Violation: {auditIntegrity.reason}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-400 font-mono">
                Append-Only Ledger · Anti-Tampering Enforced
              </span>
            </div>
          </div>

          {/* Audit Filters Bar */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Filter by Action</label>
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value as any)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="ALL">All Actions</option>
                <option value="CREATE">CREATE (Recorded / Created)</option>
                <option value="UPDATE">UPDATE (Edited / Modified)</option>
                <option value="DOCUMENT_CREATE">DOCUMENT_CREATE (Document Generated)</option>
                <option value="DOCUMENT_UPLOAD">DOCUMENT_UPLOAD (File Uploaded)</option>
                <option value="DOCUMENT_DELETE">DOCUMENT_DELETE (Document Removed)</option>
                <option value="POW_CREATE">POW_CREATE (POW / RFQ Created)</option>
                <option value="POW_UPDATE">POW_UPDATE (POW Items / Rates Updated)</option>
                <option value="POW_DELETE">POW_DELETE (POW Removed)</option>
                <option value="APPROVAL_SUBMIT">APPROVAL_SUBMIT (Submitted for Approval)</option>
                <option value="APPROVAL_APPROVE">APPROVAL_APPROVE (Approved)</option>
                <option value="PROJECT_CREATE">PROJECT_CREATE (Project Created)</option>
                <option value="PROJECT_UPDATE">PROJECT_UPDATE (Project Updated)</option>
                <option value="VOID">VOID (Voided)</option>
                <option value="RESTORE">RESTORE (Restored)</option>
                <option value="TRANSFER">TRANSFER (Fund Transfer)</option>
                <option value="BUDGET_CHANGE">BUDGET_CHANGE (Budget Updated)</option>
                <option value="CATEGORY_ADD">CATEGORY_ADD (Category Created)</option>
                <option value="CATEGORY_DELETE">CATEGORY_DELETE (Category Deleted)</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Filter by Entity Type</label>
              <select
                value={auditEntityFilter}
                onChange={(e) => setAuditEntityFilter(e.target.value as any)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="ALL">All Entity Types (Whole System)</option>
                <option value="DOCUMENT">Documents &amp; Vault Files</option>
                <option value="POW">Program of Works (POW) &amp; Quotations</option>
                <option value="PROJECT">Projects &amp; Opportunities</option>
                <option value="APPROVAL">Document Approvals</option>
                <option value="CHEQUE">Cheques / Procurement Income</option>
                <option value="EXPENSE">Expenses</option>
                <option value="BALANCE">Starting Balances</option>
                <option value="TRANSFER">Fund Transfers</option>
                <option value="INVENTORY">Inventory &amp; Warehouses</option>
                <option value="BUDGET">Project Budgets</option>
                <option value="CATEGORY">Custom Categories</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Search in Audit Records</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search user, ID, cheque #, summary..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>
          </div>

          {/* Audit Search / Load Controls */}
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setAuditLoaded(true)}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm transition"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Specific Transaction</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuditSearch('');
                  setAuditActionFilter('ALL');
                  setAuditEntityFilter('ALL');
                  setAuditLoaded(true);
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-white border border-slate-700 text-xs font-bold flex items-center gap-2 cursor-pointer shadow-sm transition"
              >
                <Database className="w-3.5 h-3.5 text-sky-400" />
                <span>Load Whole Audit Trail</span>
              </button>
              {(auditLoaded || auditSearch) && (
                <button
                  type="button"
                  onClick={() => { setAuditLoaded(false); setAuditSearch(''); setAuditActionFilter('ALL'); setAuditEntityFilter('ALL'); }}
                  className="px-3 py-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800 text-xs font-semibold cursor-pointer transition"
                >
                  Clear / Unload Memory
                </button>
              )}
            </div>
          </div>

          {/* Audit Records Table */}
          <section className="rounded-2xl border border-slate-700/70 bg-slate-900/80 p-4 space-y-3" aria-label="Audit Records">
            {!(auditLoaded || auditSearch) ? (
              <div className="py-10 text-center space-y-3">
                <Shield className="w-10 h-10 text-sky-500/40 mx-auto" />
                <div className="max-w-md mx-auto space-y-1">
                  <h4 className="text-sm font-bold text-white">Audit Trail Empty (Zero-Memory Protection)</h4>
                  <p className="text-xs text-slate-400">
                    To prevent browser freezing, records are loaded only on demand. You can search for a specific transaction or load the whole audit trail.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-3 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setAuditLoaded(true)}
                    className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search Specific Transaction</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuditSearch('');
                      setAuditActionFilter('ALL');
                      setAuditEntityFilter('ALL');
                      setAuditLoaded(true);
                    }}
                    className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 hover:text-white border border-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow"
                  >
                    <Database className="w-3.5 h-3.5 text-sky-400" />
                    <span>Load Whole Audit Trail</span>
                  </button>
                </div>
              </div>
            ) : (() => {
              const logsToFilter = auditLogs.length > 0 ? auditLogs : getAuditLogs(tenantId);
              const filteredAudit = filterAuditLogs(logsToFilter, {
                dateFrom: globalDateFrom || undefined,
                dateTo: globalDateTo || undefined,
                action: auditActionFilter,
                entityType: auditEntityFilter,
                search: auditSearch || undefined,
              }).slice(-50).reverse();

              return (
                <>
                  <div className="flex items-center justify-between text-xs text-slate-400 font-mono">
                    <span>Displaying {filteredAudit.length} of {auditLogs.length} audit entries</span>
                    <span>Chain sequence 1 to {auditLogs.length}</span>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-800">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-950 text-slate-400 uppercase tracking-wider text-[10px] font-bold border-b border-slate-800">
                          <th className="px-3 py-2.5 whitespace-nowrap"># Seq</th>
                          <th className="px-3 py-2.5 whitespace-nowrap">Timestamp</th>
                          <th className="px-3 py-2.5 whitespace-nowrap">Actor</th>
                          <th className="px-3 py-2.5 whitespace-nowrap">Action</th>
                          <th className="px-3 py-2.5 whitespace-nowrap">Entity</th>
                          <th className="px-3 py-2.5">Summary of Activity</th>
                          <th className="px-3 py-2.5 whitespace-nowrap">Chained Hash</th>
                          <th className="px-3 py-2.5 text-center whitespace-nowrap">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80 text-slate-200">
                        {filteredAudit.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                              No audit trail records found matching your filters.
                            </td>
                          </tr>
                        ) : (
                          filteredAudit.map((log) => {
                            const isExpanded = auditExpandedId === log.id;
                            const isTx = log.entityType === 'CHEQUE' || log.entityType === 'EXPENSE' || log.entityType === 'BALANCE' || log.entityType === 'TRANSFER';
                            const actionBadgeColor =
                              log.action === 'CREATE' || log.action === 'DOCUMENT_CREATE' || log.action === 'POW_CREATE' || log.action === 'PROJECT_CREATE' ? 'bg-emerald-950 text-emerald-300 border-emerald-800/60' :
                              log.action === 'UPDATE' || log.action === 'POW_UPDATE' || log.action === 'PROJECT_UPDATE' ? 'bg-blue-950 text-blue-300 border-blue-800/60' :
                              log.action === 'DOCUMENT_UPLOAD' ? 'bg-cyan-950 text-cyan-300 border-cyan-800/60' :
                              log.action === 'VOID' || log.action === 'DOCUMENT_DELETE' || log.action === 'POW_DELETE' || log.action === 'CATEGORY_DELETE' ? 'bg-rose-950 text-rose-300 border-rose-800/60' :
                              log.action === 'RESTORE' ? 'bg-amber-950 text-amber-300 border-amber-800/60' :
                              log.action === 'TRANSFER' ? 'bg-indigo-950 text-indigo-300 border-indigo-800/60' :
                              log.action === 'BUDGET_CHANGE' ? 'bg-purple-950 text-purple-300 border-purple-800/60' :
                              log.action === 'APPROVAL_APPROVE' ? 'bg-teal-950 text-teal-300 border-teal-800/60' :
                              log.action === 'APPROVAL_SUBMIT' ? 'bg-violet-950 text-violet-300 border-violet-800/60' :
                              'bg-slate-800 text-slate-300 border-slate-700';

                            return (
                              <React.Fragment key={log.id}>
                                <tr className="hover:bg-slate-800/40 transition">
                                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px] text-slate-400">
                                    #{log.sequence}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[11px]">
                                    <div className="text-slate-200">{log.date}</div>
                                    <div className="text-[10px] text-slate-400">{log.time}</div>
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className="font-semibold text-slate-100 block">{log.actor.name}</span>
                                    {log.actor.role && (
                                      <span className="text-[10px] text-slate-400 block">{log.actor.role}</span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${actionBadgeColor}`}>
                                      {log.action}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap">
                                    <span className="text-[10px] uppercase font-bold text-slate-400 block font-mono">{log.entityType}</span>
                                    {isTx ? (
                                      <button
                                        type="button"
                                        onClick={() => onOpenEntry(log.entityId)}
                                        className="text-slate-200 text-xs truncate max-w-36 block hover:text-blue-300 font-semibold cursor-pointer text-left"
                                        title={`Click to open transaction: ${log.entityName}`}
                                      >
                                        {log.entityName}
                                      </button>
                                    ) : (
                                      <span className="text-slate-200 text-xs truncate max-w-36 block" title={log.entityName}>
                                        {log.entityName}
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-slate-200 max-w-xs">
                                    <p className="leading-snug">{log.summary}</p>
                                  </td>
                                  <td className="px-3 py-2 whitespace-nowrap font-mono text-[10px] text-sky-400" title={`SHA-256 Checksum: ${log.hash}\nPrevious Hash: ${log.previousHash}`}>
                                    {log.hash.slice(0, 8)}...{log.hash.slice(-6)}
                                  </td>
                                  <td className="px-3 py-2 text-center whitespace-nowrap">
                                    <div className="flex items-center justify-center gap-1.5 flex-nowrap">
                                      {isTx && (
                                        <button
                                          type="button"
                                          onClick={() => onOpenEntry(log.entityId)}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-blue-900/50 hover:bg-blue-800/70 text-blue-200 border border-blue-600/70 shadow-sm cursor-pointer transition-colors"
                                          title="Open and view full transaction"
                                        >
                                          <Eye className="w-3.5 h-3.5 text-blue-400" />
                                          <span>View</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setAuditExpandedId(isExpanded ? null : log.id)}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 shadow-sm cursor-pointer transition-colors"
                                        title={isExpanded ? 'Hide snapshot' : 'View cryptographic payload'}
                                      >
                                        {isExpanded ? <ChevronDown className="w-3.5 h-3.5 text-cyan-400" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
                                        <span>{isExpanded ? 'Hide' : 'Payload'}</span>
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr className="bg-slate-950/80">
                                    <td colSpan={8} className="p-3">
                                      <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 space-y-2 text-xs">
                                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 border-b border-slate-800 pb-1.5">
                                          <span><strong>Record ID:</strong> {log.id}</span>
                                          <span><strong>Previous Hash:</strong> {log.previousHash}</span>
                                        </div>
                                        <div className="text-[11px] font-mono text-sky-300 break-all">
                                          <strong>Full Checksum:</strong> {log.hash}
                                        </div>
                                        <div>
                                          <span className="text-[11px] font-bold text-slate-400 block mb-1">Payload &amp; Audit Details:</span>
                                          <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto max-h-48">
                                            {JSON.stringify(log.details || {}, null, 2)}
                                          </pre>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              );
            })()}
          </section>
        </div>
      )}

      {/* Expense Categories Manager Modal */}
      <ManageCategoriesModal
        isOpen={showCategoriesModal}
        onClose={() => setShowCategoriesModal(false)}
        tenantId={tenantId}
        entries={entries}
      />
    </div>
  );
};

export default LedgerDashboard;
