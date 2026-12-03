import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDownCircle, ArrowLeftRight, ArrowUpCircle, BookOpenCheck, Download, Eye, FileSpreadsheet, Paperclip, Pencil, Search, ShieldCheck, Smartphone, Wallet, X,
  Banknote, Landmark, Briefcase, Building2, Coins, FolderTree, Shield,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { canUserInputIncome, canUserInputExpenses, canUserEditTransactions, canUserDeleteTransactions } from '../../types';
import { getAllProjectOptions } from '../../utils/opportunityProjects';
import { getProjectBidFormAmount } from '../projects/ProjectProfileView';
import { centavosToInput, formatMoneyOnBlur, formatMoneyString, formatPesos, parsePesos } from '../../utils/ledgerMoney';
import {
  CATEGORY_LABEL, CHEQUE_STATUS_LABEL, FUNDING_LABEL, GENERAL_PROJECT, INCOME_FUND_LABEL, OPERATIONAL_LABEL, PAY_METHOD_LABEL, getBudget, listDamaged, listEntries, saveBudget,
  getCustomCategories, type CustomCategory,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry, isBankTransferEntry, isCashOnHandEntry,
  type ExpenseCategory, type ExpenseEntry, type IncomeEntry, type LedgerEntry, type PayMethod, type ProjectBudget,
} from '../../utils/ledgerStore';
import { csvBlob, distinctNames, entriesCsv, filterEntries, itemsCsv, summarize } from '../../utils/ledgerSummary';
import { LedgerDashboard } from './LedgerDashboard';
import { EntryDetailModal } from './EntryDetailModal';
import { BalanceFormModal, ExpenseFormModal, IncomeFormModal, TransferFormModal, type ChequeOption, type CompanyBankAccount, type ProjectOption } from './EntryForms';
import { ManageCategoriesModal } from './ManageCategoriesModal';
import { deriveChequeOptions, deriveCompanyBankAccounts } from './expenseFormContext';

type Tab = 'dashboard' | 'records';
type Period = 'ALL' | 'Q1' | 'Q2' | 'Q3' | 'Q4' | 'MONTH' | 'YEAR' | 'CUSTOM';
type KindFilter = 'ALL' | 'INCOME' | 'EXPENSE';

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const inputCls = 'bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-blue-500';

/** Everything a row can be searched by, including optional item details (serial, model, firmware). */
const searchText = (e: LedgerEntry): string => {
  const parts: (string | undefined)[] = [e.notes, e.bankName, e.paymentMethod, e.projectTitle, e.projectRef];
  if (e.kind === 'EXPENSE') {
    parts.push(e.supplier, CATEGORY_LABEL[e.category] || e.category, e.projectId === GENERAL_PROJECT ? OPERATIONAL_LABEL : undefined, e.supplierTin, e.receiptNo, e.description, e.referenceNo, e.fundingDetail, FUNDING_LABEL[e.fundingSource]);
    e.lines.forEach((l) => parts.push(l.description, l.brand, l.model, l.serialNo, l.firmware, l.notes));
  } else {
    parts.push(e.payer, e.description, e.chequeNo, e.voucherNo, e.depositAccount, e.fundSource ? INCOME_FUND_LABEL[e.fundSource] : undefined, e.fundSourceDetail);
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
};

export const LedgerView: React.FC = () => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || '';
  const actor = useMemo(() => ({ id: currentUser?.id || 'user', name: currentUser?.fullName || 'User' }), [currentUser]);

  const allowIncome = canUserInputIncome(currentUser);
  const allowExpenses = canUserInputExpenses(currentUser);
  const allowEdit = canUserEditTransactions(currentUser);
  const allowDelete = canUserDeleteTransactions(currentUser);

  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [damaged, setDamaged] = useState<string[]>([]);
  const [tick, setTick] = useState(0);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [projectId, setProjectId] = useState<string>('ALL');
  const [period, setPeriod] = useState<Period>('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [kind, setKind] = useState<KindFilter>('ALL');
  const [category, setCategory] = useState<'ALL' | ExpenseCategory>('ALL');
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(() => (tenantId ? getCustomCategories(tenantId) : []));

  useEffect(() => {
    if (!tenantId) return;
    const handler = () => setCustomCategories(getCustomCategories(tenantId));
    window.addEventListener('bidocs:categories_updated', handler);
    return () => window.removeEventListener('bidocs:categories_updated', handler);
  }, [tenantId]);
  const [method, setMethod] = useState<'ALL' | PayMethod>('ALL');
  const [showVoided, setShowVoided] = useState(true);
  const [query, setQuery] = useState('');
  const [newestFirst, setNewestFirst] = useState(true);

  const [modal, setModal] = useState<null | {
    type: 'expense' | 'income' | 'balance' | 'transfer';
    existing?: LedgerEntry;
    defaultIncomeType?: 'CHEQUE' | 'BANK_TRANSFER' | 'CASH_ON_HAND' | 'BEGINNING_BALANCE';
  }>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [showCategoriesModal, setShowCategoriesModal] = useState(false);

  const reload = useCallback(() => {
    if (!tenantId) return;
    setEntries(listEntries(tenantId));
    setDamaged(listDamaged(tenantId));
    setTick((t) => t + 1);
  }, [tenantId]);

  useEffect(() => {
    reload();
    // another tab, or a sync from another device, changed the ledger
    const onChange = () => reload();
    const onStorage = (e: StorageEvent) => { if (!e.key || e.key.startsWith('bidocs_ledger')) reload(); };
    window.addEventListener('bidocs:ledger-updated', onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('bidocs:ledger-updated', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [reload]);

  // ── projects: every saved project, "General", and any project that only exists in old entries (nothing is hidden)
  const projects: ProjectOption[] = useMemo(() => {
    const oppProjects = getAllProjectOptions(tenantId); // bid projects AND direct / negotiated ones
    const list: ProjectOption[] = oppProjects.map((p) => {
      const b = getBudget(tenantId, p.id);
      const rawAbc = parsePesos(p.abc || '') ?? 0;
      let contractCents = b?.contractCents;
      if (!contractCents && p.source === 'DIRECT' && p.contractAmount) contractCents = Math.round(p.contractAmount * 100);
      if (!contractCents && p.source !== 'DIRECT') {
        const bid = getProjectBidFormAmount(tenantId, p.refNo, p.id, rawAbc / 100);
        if (bid.amount > 0) {
          contractCents = Math.round(bid.amount * 100);
        }
      }
      return {
        id: p.id,
        label: `${p.refNo ? `${p.refNo} · ` : ''}${p.title || 'Untitled project'}${p.source === 'DIRECT' ? ' [Direct]' : ''}`,
        ref: p.refNo,
        title: p.title,
        procuringEntity: p.procuringEntity,
        category: p.category,
        abcCents: p.source !== 'DIRECT' && rawAbc > 0 ? rawAbc : undefined,
        contractPriceCents: contractCents,
      };
    });
    list.push({ id: GENERAL_PROJECT, label: OPERATIONAL_LABEL });
    for (const e of entries) {
      if (!list.some((p) => p.id === e.projectId)) {
        list.push({
          id: e.projectId,
          label: `${e.projectRef ? `${e.projectRef} · ` : ''}${e.projectTitle || e.projectId} (project no longer listed)`,
          ref: e.projectRef,
          title: e.projectTitle,
          abcCents: e.kind === 'INCOME' ? e.abcCents : undefined,
          contractPriceCents: e.kind === 'INCOME' ? e.contractPriceCents : undefined,
        });
      }
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, entries]);
  /** Forms get real projects; the expense form adds the Operational choice itself (cheques must belong to a project). */
  const formProjects = useMemo(() => projects.filter((p) => p.id !== GENERAL_PROJECT), [projects]);
  const cheques: ChequeOption[] = useMemo(() => deriveChequeOptions(entries), [entries]);
  const projectLabel = useCallback((id: string) => projects.find((p) => p.id === id)?.label ?? id, [projects]);

  const range = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    if (period === 'MONTH') return { from: ymd(new Date(y, now.getMonth(), 1)), to: ymd(new Date(y, now.getMonth() + 1, 0)) };
    if (period === 'Q1') return { from: `${y}-01-01`, to: `${y}-03-31` };
    if (period === 'Q2') return { from: `${y}-04-01`, to: `${y}-06-30` };
    if (period === 'Q3') return { from: `${y}-07-01`, to: `${y}-09-30` };
    if (period === 'Q4') return { from: `${y}-10-01`, to: `${y}-12-31` };
    if (period === 'YEAR') return { from: `${y}-01-01`, to: `${y}-12-31` };
    if (period === 'CUSTOM') return { from: from || undefined, to: to || undefined };
    return { from: undefined, to: undefined };
  }, [period, from, to]);

  const scoped = useMemo(
    () => filterEntries(entries, { projectId: projectId === 'ALL' ? undefined : projectId, from: range.from, to: range.to }),
    [entries, projectId, range],
  );
  // summarize() gets EVERY entry plus the filter: cheque links and usage must be judged against the whole ledger
  const summary = useMemo(() => summarize(entries, { projectId: projectId === 'ALL' ? undefined : projectId, from: range.from, to: range.to }), [entries, projectId, range]);
  const singleProject = projectId !== 'ALL' && projectId !== GENERAL_PROJECT;
  const budget: ProjectBudget | null = useMemo(() => (singleProject ? getBudget(tenantId, projectId) : null), [singleProject, tenantId, projectId, tick]);

  // ── records table: extra filters, running balance computed oldest → newest over active (non-voided) rows
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = scoped.filter((e) => {
      if (!showVoided && e.voided) return false;
      if (kind !== 'ALL' && e.kind !== kind) return false;
      if (category !== 'ALL' && !(e.kind === 'EXPENSE' && e.category === category)) return false;
      if (method !== 'ALL' && e.paymentMethod !== method) return false;
      return !q || searchText(e).includes(q);
    });
    let balance = 0;
    const withBalance = visible.map((e) => {
      const counted = !e.voided && !(e.kind === 'INCOME' && e.status === 'BOUNCED');
      if (counted) balance += e.kind === 'INCOME' ? e.amountCents : -e.amountCents;
      return { e, balance };
    });
    return newestFirst ? [...withBalance].reverse() : withBalance;
  }, [scoped, showVoided, kind, category, method, query, newestFirst]);

  const shown = useMemo(() => summarize(rows.map((r) => r.e)), [rows]);

  const opened = openId ? entries.find((e) => e.id === openId) ?? null : null;

  const download = (name: string, csv: string) => {
    const url = URL.createObjectURL(csvBlob(csv));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const stamp = ymd(new Date());
  const exportEntries = () => download(`ledger-entries-${stamp}.csv`, entriesCsv(scoped, projectLabel));
  const exportItems = () => download(`ledger-items-${stamp}.csv`, itemsCsv(scoped, projectLabel));

  const suppliers = useMemo(() => distinctNames(entries.filter((e): e is ExpenseEntry => e.kind === 'EXPENSE').map((e) => e.supplier)), [entries]);
  const payers = useMemo(() => distinctNames(entries.filter((e): e is IncomeEntry => e.kind === 'INCOME').map((e) => e.payer)), [entries]);

  const companyBankAccounts = useMemo<CompanyBankAccount[]>(() => deriveCompanyBankAccounts(entries), [entries]);

  if (!tenantId) return null;

  const scopeLabel = projectId === 'ALL' ? 'All projects' : projectLabel(projectId);

  return (
    <div className="space-y-5 animate-fadeIn">
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-white flex items-center gap-2">
            <BookOpenCheck className="w-6 h-6 text-emerald-400" /> Income &amp; Expenses
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Record every cheque you receive and every peso you spend, per project. Amounts are kept to the centavo, nothing is
            ever deleted (entries are voided with a reason), and every total is re-checked against its parts.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {allowIncome && (
            <>
              <button
                type="button"
                onClick={() => setModal({ type: 'balance' })}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                title="Add starting bank balance, cash on hand, or opening capital (0% Output VAT, non-taxable)"
              >
                <Coins className="w-4 h-4 text-slate-950" /> Starting Balance (Bank / Cash)
              </button>
              <button
                type="button"
                onClick={() => setModal({ type: 'income', defaultIncomeType: 'CHEQUE' })}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
                title="Record client cheque received for project progress billing or retention"
              >
                <Banknote className="w-4 h-4 text-emerald-200" /> Record Cheque Received
              </button>
              <button
                type="button"
                onClick={() => setModal({ type: 'income', defaultIncomeType: 'BANK_TRANSFER' })}
                className="px-3.5 py-2 bg-sky-700 hover:bg-sky-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
                title="Record direct electronic bank transfer (EFT / ADA) from client"
              >
                <Landmark className="w-4 h-4 text-sky-200" /> Record Bank Transfer
              </button>
              <button
                type="button"
                onClick={() => setModal({ type: 'transfer' })}
                className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                title="Transfer funds between bank accounts or withdraw from bank to cash on hand"
              >
                <ArrowLeftRight className="w-4 h-4" /> Transfer / Withdraw
              </button>
            </>
          )}
          {allowExpenses && (
            <>
              <button
                type="button"
                onClick={() => setModal({ type: 'expense' })}
                className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
                title="Record operational or project expense"
              >
                <ArrowUpCircle className="w-4 h-4" /> Record Expense
              </button>
              <button
                type="button"
                onClick={() => setShowCategoriesModal(true)}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
                title="Add, edit, or delete expense categories"
              >
                <FolderTree className="w-4 h-4 text-purple-400" /> Categories (Add / Edit / Delete)
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => {
              setTab('dashboard');
              window.dispatchEvent(new CustomEvent('bidocs:switch_dashboard_section', { detail: 'audit_trail' }));
            }}
            className="px-3.5 py-2 bg-sky-950/80 hover:bg-sky-900 text-sky-200 border border-sky-700/60 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow-sm"
            title="View cryptographically chained audit trail & digital footprints"
          >
            <ShieldCheck className="w-4 h-4 text-sky-400" />
            <span>Audit Trail (Digital Footprint)</span>
          </button>
        </div>
      </header>

      {/* scope + period */}
      <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[10px] font-mono uppercase text-slate-400 min-w-60 flex-1">
          Project
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${inputCls} normal-case text-xs`} aria-label="Project">
            <option value="ALL">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[10px] font-mono uppercase text-slate-400">
          Period
          <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className={inputCls} aria-label="Period">
            <option value="ALL">All time</option>
            <option value="MONTH">This month</option>
            <optgroup label="BIR Quarterly eFPS">
              <option value="Q1">Q1 (Jan 1 – Mar 31)</option>
              <option value="Q2">Q2 (Apr 1 – Jun 30)</option>
              <option value="Q3">Q3 (Jul 1 – Sep 30)</option>
              <option value="Q4">Q4 (Oct 1 – Dec 31)</option>
            </optgroup>
            <option value="YEAR">This year</option>
            <option value="CUSTOM">Custom range</option>
          </select>
        </label>
        {period === 'CUSTOM' && (
          <>
            <label className="flex flex-col gap-1 text-[10px] font-mono uppercase text-slate-400">From<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputCls} /></label>
            <label className="flex flex-col gap-1 text-[10px] font-mono uppercase text-slate-400">To<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputCls} /></label>
          </>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <button onClick={exportEntries} disabled={!scoped.length} className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-100 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
            <Download className="w-3.5 h-3.5" /> Export entries (CSV)
          </button>
          <button onClick={exportItems} disabled={!scoped.some((e) => e.kind === 'EXPENSE' && e.lines.length)} className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 border border-slate-700 text-slate-100 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export items (CSV)
          </button>
        </div>
      </div>

      {/* headline reconcile badge, always visible */}
      <div
        role="status"
        className={`rounded-xl border px-3.5 py-2 text-xs flex items-center gap-2 ${
          summary.reconciliation.ok && damaged.length === 0 ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-300' : 'bg-rose-950/40 border-rose-800/60 text-rose-300'
        }`}
      >
        {summary.reconciliation.ok && damaged.length === 0 ? <ShieldCheck className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
        <span className="font-semibold">
          {summary.reconciliation.ok && damaged.length === 0
            ? (() => {
                const incomeParts = [
                  summary.counts.cheques > 0 ? `${summary.counts.cheques} ${summary.counts.cheques === 1 ? 'cheque' : 'cheques'}` : null,
                  summary.counts.beginningBalances > 0 ? `${summary.counts.beginningBalances} starting ${summary.counts.beginningBalances === 1 ? 'balance' : 'balances'}` : null,
                  summary.counts.transfers > 0 ? `${summary.counts.transfers} ${summary.counts.transfers === 1 ? 'transfer' : 'transfers'}` : null,
                ].filter(Boolean);
                const incomeText = incomeParts.length > 0 ? incomeParts.join(' · ') : '0 cheques';
                return `Reconciled to the centavo · ${incomeText} · ${summary.counts.expense} ${summary.counts.expense === 1 ? 'expense' : 'expenses'} · ${scopeLabel}`;
              })()
            : 'Figures do not reconcile — open the dashboard to see what needs fixing.'}
        </span>
      </div>

      <nav className="flex gap-1 border-b border-slate-800" aria-label="Ledger sections">
        {(['dashboard', 'records'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            aria-current={tab === t ? 'page' : undefined}
            className={`px-4 py-2 text-xs font-bold rounded-t-lg cursor-pointer ${tab === t ? 'bg-slate-800 text-white border border-b-0 border-slate-700' : 'text-slate-400 hover:text-slate-200'}`}
          >
            {t === 'dashboard' ? 'Dashboard' : `All records (${scoped.length})`}
          </button>
        ))}
      </nav>

      {tab === 'dashboard' ? (
        <LedgerDashboard
          summary={summary}
          budget={budget}
          scopeLabel={scopeLabel}
          singleProject={singleProject}
          onEditBudget={allowEdit ? () => setBudgetOpen(true) : undefined}
          onOpenEntry={(id) => setOpenId(id)}
          onEditEntry={allowEdit ? (en) => {
            const isTransfer = en.description.toLowerCase().includes('transfer') ||
              (en.kind === 'INCOME' ? (en.fundSourceDetail?.toLowerCase().includes('transfer') ?? false) : (en.fundingDetail?.toLowerCase().includes('transfer') ?? false));
            const isBal = !isTransfer && en.kind === 'INCOME' && (
              en.fundSourceDetail?.toLowerCase().includes('balance') ||
              en.description.toLowerCase().includes('balance') ||
              en.payer.toLowerCase().includes('balance') ||
              en.payer.toLowerCase().includes('cash on hand')
            );
            if (isBal) setModal({ type: 'balance', existing: en });
            else if (en.kind === 'INCOME') setModal({ type: 'income', existing: en });
            else setModal({ type: 'expense', existing: en });
          } : undefined}
          damagedKeys={damaged}
          projectLabel={projectLabel}
          entries={scoped}
          tenantId={tenantId}
        />
      ) : (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <div className="relative flex-1 min-w-52">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden />
              <input
                value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search records"
                placeholder="Search supplier, payee, penalty, operational, item, serial no., model, firmware, cheque no., receipt no…"
                className={`${inputCls} w-full pl-8`}
              />
            </div>
            <select value={kind} onChange={(e) => setKind(e.target.value as KindFilter)} className={inputCls} aria-label="Type">
              <option value="ALL">Money in &amp; out</option><option value="INCOME">Cheques received</option><option value="EXPENSE">Expenses</option>
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value as any)} className={inputCls} aria-label="Category">
              <option value="ALL">Any category</option>
              <optgroup label="Standard Categories">
                {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </optgroup>
              {customCategories.length > 0 && (
                <optgroup label="Custom Categories">
                  {customCategories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </optgroup>
              )}
            </select>
            <select value={method} onChange={(e) => setMethod(e.target.value as any)} className={inputCls} aria-label="Payment method">
              <option value="ALL">Any payment method</option>
              {Object.entries(PAY_METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Show voided
            </label>
            <button onClick={() => setNewestFirst((v) => !v)} className="px-2.5 py-1.5 text-xs bg-slate-800 border border-slate-700 rounded-lg text-slate-200 cursor-pointer">
              {newestFirst ? 'Newest first' : 'Oldest first'}
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-800 rounded-2xl">
            <table className="w-full text-xs min-w-270">
              <thead className="bg-slate-900 text-slate-400 text-[10px] uppercase font-mono">
                <tr>
                  <th className="text-left px-3 py-2">Date</th>
                  <th className="text-left px-3 py-2">Type</th>
                  <th className="text-left px-3 py-2">Supplier / payee / payer</th>
                  <th className="text-left px-3 py-2">Description</th>
                  {projectId === 'ALL' && <th className="text-left px-3 py-2">Project</th>}
                  <th className="text-left px-3 py-2">Source of funds</th>
                  <th className="text-left px-3 py-2">Method</th>
                  <th className="text-right px-3 py-2">Money in</th>
                  <th className="text-right px-3 py-2">Money out</th>
                  <th className="text-right px-3 py-2" title="Received minus spent, oldest to newest, for the rows shown">Balance</th>
                  <th className="px-3 py-2"><span className="sr-only">Receipts and actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {rows.length === 0 && (
                  <tr><td colSpan={projectId === 'ALL' ? 11 : 10} className="px-3 py-10 text-center text-slate-500">No records match. Use the green and red buttons above to add one.</td></tr>
                )}
                {rows.map(({ e, balance }) => {
                  const bounced = e.kind === 'INCOME' && e.status === 'BOUNCED';
                  const isTransfer = isTransferEntry(e);
                  const isBalance = isBeginningBalanceEntry(e);
                  const isRealCheque = isRealChequeEntry(e);
                  const isBankTx = isBankTransferEntry(e);
                  const isCashIn = isCashOnHandEntry(e);
                  const isOperational = e.kind === 'EXPENSE' && e.projectId === GENERAL_PROJECT;
                  const inc = e.kind === 'INCOME' ? (e as IncomeEntry) : undefined;
                  const isEw = (inc?.depositAccount ? /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay/i.test(inc.depositAccount) : false) ||
                    (e.bankName ? /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay/i.test(e.bankName) : false);
                  const hasBankAcct = isBalance && (e.paymentMethod === 'BANK_TRANSFER' || !!e.bankName || (!!inc?.depositAccount && inc.depositAccount !== 'Cash on Hand'));
                  return (
                    <tr
                      key={e.id}
                      onClick={() => setOpenId(e.id)}
                      className={`hover:bg-slate-900/90 cursor-pointer transition ${e.voided || bounced ? 'opacity-60' : ''}`}
                      title="Click to view full transaction & audit trail"
                    >
                      <td className="px-3 py-2 font-mono whitespace-nowrap text-slate-300">{e.date}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        {e.voided ? <span className="px-1.5 py-0.5 rounded bg-slate-700 text-slate-200 text-[10px] font-bold">VOIDED</span>
                          : bounced ? <span className="px-1.5 py-0.5 rounded bg-rose-900/60 text-rose-200 text-[10px] font-bold">BOUNCED</span>
                          : isTransfer ? <span className="px-1.5 py-0.5 rounded bg-indigo-900/60 text-indigo-200 text-[10px] font-bold border border-indigo-700/50 flex items-center gap-1 w-fit"><ArrowLeftRight className="w-3 h-3 text-indigo-400" /> TRANSFER</span>
                          : isBalance ? (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border flex items-center gap-1 w-fit ${
                              isEw ? 'bg-purple-950/80 text-purple-300 border-purple-700/60'
                              : hasBankAcct
                                ? 'bg-cyan-950/80 text-cyan-300 border-cyan-700/60'
                                : 'bg-amber-950/80 text-amber-300 border-amber-700/60'
                            }`}>
                              {isEw ? <Smartphone className="w-3 h-3 text-purple-400" />
                              : hasBankAcct
                                ? <Landmark className="w-3 h-3 text-cyan-400" />
                                : <Coins className="w-3 h-3 text-amber-400" />}
                              <span>{isEw ? 'STARTING E-WALLET' : hasBankAcct ? 'STARTING BANK BAL' : 'STARTING CASH BAL'}</span>
                            </span>
                          )
                          : isRealCheque ? <span className="text-emerald-400 font-semibold flex items-center gap-1.5"><Banknote className="w-3.5 h-3.5 text-emerald-400" /> Cheque Received</span>
                          : isBankTx ? <span className="text-sky-400 font-semibold flex items-center gap-1.5"><Landmark className="w-3.5 h-3.5 text-sky-400" /> Bank Transfer</span>
                          : isCashIn ? <span className="text-amber-400 font-semibold flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5 text-amber-400" /> Cash Inflow</span>
                          : isOperational ? <span className="text-blue-400 font-semibold flex items-center gap-1.5"><Building2 className="w-3.5 h-3.5 text-blue-400" /> Operational</span>
                          : <span className="text-rose-400 font-semibold flex items-center gap-1.5"><Briefcase className="w-3.5 h-3.5 text-rose-400" /> Project Exp</span>}
                      </td>
                      <td className="px-3 py-2 text-slate-100 font-semibold max-w-52 truncate" title={e.kind === 'INCOME' ? e.payer : e.supplier}>{e.kind === 'INCOME' ? e.payer : e.supplier}</td>
                      <td className="px-3 py-2 text-slate-300 max-w-64 truncate" title={e.description}>
                        {e.description}{e.kind === 'EXPENSE' && e.lines.length > 0 && <span className="text-slate-500"> · {e.lines.length} item{e.lines.length > 1 ? 's' : ''}</span>}
                      </td>
                      {projectId === 'ALL' && <td className="px-3 py-2 text-slate-400 max-w-44 truncate" title={projectLabel(e.projectId)}>{projectLabel(e.projectId)}</td>}
                      <td className="px-3 py-2 text-slate-300 max-w-48 truncate" title={e.kind === 'INCOME' ? `${e.fundSource ? INCOME_FUND_LABEL[e.fundSource] : 'Fund'}${e.fundSourceDetail ? ` — ${e.fundSourceDetail}` : ''}` : `${FUNDING_LABEL[e.fundingSource]}${e.fundingDetail ? ` — ${e.fundingDetail}` : ''}`}>
                        {e.kind === 'INCOME' ? (e.fundSource ? INCOME_FUND_LABEL[e.fundSource] : '—') : FUNDING_LABEL[e.fundingSource].split(' (')[0]}
                      </td>
                      <td className="px-3 py-2 text-slate-400 whitespace-nowrap">
                        <div>{PAY_METHOD_LABEL[e.paymentMethod]}{e.kind === 'INCOME' && ` · ${CHEQUE_STATUS_LABEL[e.status].split(' (')[0]}`}</div>
                        {e.kind === 'INCOME' && e.depositAccount && e.depositAccount !== 'Cash on Hand' && (
                          <div className={`text-[10px] font-mono truncate max-w-48 ${isEw ? 'text-purple-400' : 'text-blue-400'}`} title={`Company account: ${e.depositAccount}`}>
                            {isEw ? '📱 ' : '🏦 '}{e.depositAccount}
                          </div>
                        )}
                      </td>
                      <td className={`px-3 py-2 text-right font-mono text-emerald-400 ${e.voided ? 'line-through' : ''}`}>{e.kind === 'INCOME' ? formatPesos(e.amountCents) : ''}</td>
                      <td className={`px-3 py-2 text-right font-mono text-rose-400 ${e.voided ? 'line-through' : ''}`}>{e.kind === 'EXPENSE' ? formatPesos(e.amountCents) : ''}</td>
                      <td className={`px-3 py-2 text-right font-mono ${balance < 0 ? 'text-rose-300' : 'text-slate-200'}`}>{formatPesos(balance)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={`inline-flex items-center gap-1 mr-2 ${e.receipts.length ? 'text-slate-300' : 'text-amber-400'}`} title={e.receipts.length ? `${e.receipts.length} receipt file(s)` : 'No receipt attached'}>
                          <Paperclip className="w-3 h-3" aria-hidden />{e.receipts.length}
                        </span>
                        <button
                          type="button"
                          onClick={(ev) => { ev.stopPropagation(); setOpenId(e.id); }}
                          aria-label={`Open entry ${e.date} ${e.kind === 'INCOME' ? e.payer : e.supplier}`}
                          className="p-1 rounded bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 cursor-pointer"
                          title="View details & audit trail"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        {allowEdit && (
                          <button
                            type="button"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              if (isBalance) setModal({ type: 'balance', existing: e });
                              else if (e.kind === 'INCOME') setModal({ type: 'income', existing: e });
                              else setModal({ type: 'expense', existing: e });
                            }}
                            aria-label={`Edit entry ${e.date} ${e.kind === 'INCOME' ? e.payer : e.supplier}`}
                            className="p-1 rounded bg-blue-950/80 border border-blue-700/60 text-blue-300 hover:bg-blue-900 hover:text-white cursor-pointer ml-1"
                            title="Edit transaction"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              {rows.length > 0 && (
                <tfoot className="bg-slate-900 font-mono text-xs border-t border-slate-700">
                  <tr>
                    <td className="px-3 py-2 text-slate-300 font-sans font-semibold" colSpan={projectId === 'ALL' ? 7 : 6}>
                      Totals for the {rows.filter((r) => !r.e.voided).length} active rows shown (voided and bounced are left out)
                    </td>
                    <td className="px-3 py-2 text-right text-emerald-400">{formatPesos(shown.incomeReceivedCents)}</td>
                    <td className="px-3 py-2 text-right text-rose-400">{formatPesos(shown.spentCents)}</td>
                    <td className={`px-3 py-2 text-right ${shown.netCents < 0 ? 'text-rose-300' : 'text-slate-100'}`}>{formatPesos(shown.netCents)}</td>
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>
      )}

      {modal?.type === 'balance' && (
        <BalanceFormModal
          tenantId={tenantId} actor={actor} projects={projects}
          defaultProjectId={projectId === 'ALL' ? GENERAL_PROJECT : projectId}
          existing={modal.existing as IncomeEntry | undefined}
          onClose={() => setModal(null)} onSaved={(en) => { reload(); setOpenId(en.id); }}
        />
      )}
      {modal?.type === 'transfer' && (
        <TransferFormModal
          tenantId={tenantId} actor={actor}
          bankAccounts={companyBankAccounts}
          onClose={() => setModal(null)}
          onSaved={(outflow) => { reload(); setOpenId(outflow.id); }}
        />
      )}
      {modal?.type === 'expense' && (
        <ExpenseFormModal
          tenantId={tenantId} actor={actor} projects={projects} suppliers={suppliers} cheques={cheques}
          bankAccounts={companyBankAccounts}
          defaultProjectId={projectId === 'ALL' ? '' : projectId}
          existing={modal.existing as ExpenseEntry | undefined}
          onClose={() => setModal(null)} onSaved={(en) => { reload(); setOpenId(en.id); }}
        />
      )}
      {modal?.type === 'income' && (
        <IncomeFormModal
          tenantId={tenantId} actor={actor} projects={formProjects} payers={payers}
          bankAccounts={companyBankAccounts}
          defaultProjectId={projectId === 'ALL' ? '' : projectId}
          defaultIncomeType={modal.defaultIncomeType}
          existing={modal.existing as IncomeEntry | undefined}
          onClose={() => setModal(null)} onSaved={(en) => { reload(); setOpenId(en.id); }}
        />
      )}
      {opened && (
        <EntryDetailModal
          entry={opened} projectLabel={projectLabel(opened.projectId)} tenantId={tenantId} actor={actor} allEntries={entries} onOpenEntry={(id) => setOpenId(id)}
          onClose={() => setOpenId(null)}
          onEdit={(en) => {
            setOpenId(null);
            const isTransfer = en.description.toLowerCase().includes('transfer') ||
              (en.kind === 'INCOME' ? (en.fundSourceDetail?.toLowerCase().includes('transfer') ?? false) : (en.fundingDetail?.toLowerCase().includes('transfer') ?? false));
            const isBal = !isTransfer && en.kind === 'INCOME' && (
              en.fundSourceDetail?.toLowerCase().includes('balance') ||
              en.description.toLowerCase().includes('balance') ||
              en.payer.toLowerCase().includes('balance') ||
              en.payer.toLowerCase().includes('cash on hand')
            );
            setModal({ type: isBal ? 'balance' : (en.kind === 'INCOME' ? 'income' : 'expense'), existing: en });
          }}
          onChanged={() => reload()}
          canEdit={allowEdit}
          canVoid={allowDelete}
        />
      )}
      {budgetOpen && singleProject && (
        <BudgetModal
          tenantId={tenantId} projectId={projectId} label={projectLabel(projectId)} current={budget}
          onClose={() => setBudgetOpen(false)} onSaved={() => { setBudgetOpen(false); reload(); }}
        />
      )}
      {showCategoriesModal && (
        <ManageCategoriesModal
          isOpen={showCategoriesModal}
          onClose={() => { setShowCategoriesModal(false); reload(); }}
          tenantId={tenantId}
          entries={entries}
        />
      )}
    </div>
  );
};

const BudgetModal: React.FC<{ tenantId: string; projectId: string; label: string; current: ProjectBudget | null; onClose(): void; onSaved(): void }> = ({
  tenantId, projectId, label, current, onClose, onSaved,
}) => {
  const [contract, setContract] = useState(current?.contractCents !== undefined ? centavosToInput(current.contractCents) : '');
  const [cost, setCost] = useState(current?.budgetCents !== undefined ? centavosToInput(current.budgetCents) : '');
  const [error, setError] = useState('');
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const c = contract.trim() ? parsePesos(contract) : undefined;
    const b = cost.trim() ? parsePesos(cost) : undefined;
    if (c === null || b === null) return setError('Enter amounts with at most 2 decimals, e.g. 1,499,900.00');
    const r = saveBudget(tenantId, projectId, { contractCents: c, budgetCents: b });
    if (!r.ok) return setError(r.errors.join(' '));
    onSaved();
  };

  return (
    <div className="fixed inset-0 z-200 bg-black/80 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Contract price and cost budget">
      <form onSubmit={submit} className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-white">Contract price &amp; cost budget</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">{label}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        {error && <p role="alert" className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded-lg px-3 py-2">{error}</p>}
        <label className="block text-[11px] text-slate-300 font-semibold">Contract price (what the agency will pay)
          <input autoFocus inputMode="decimal" value={contract} onChange={(e) => setContract(formatMoneyString(e.target.value))} onBlur={() => contract && setContract(formatMoneyOnBlur(contract))} placeholder="0.00" className={`${inputCls} w-full mt-1 font-mono`} />
        </label>
        <label className="block text-[11px] text-slate-300 font-semibold">Cost budget (what you plan to spend)
          <input inputMode="decimal" value={cost} onChange={(e) => setCost(formatMoneyString(e.target.value))} onBlur={() => cost && setCost(formatMoneyOnBlur(cost))} placeholder="0.00" className={`${inputCls} w-full mt-1 font-mono`} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3.5 py-1.5 text-xs text-slate-300 bg-slate-800 border border-slate-700 rounded-lg cursor-pointer">Cancel</button>
          <button type="submit" className="px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg cursor-pointer">Save</button>
        </div>
      </form>
    </div>
  );
};

export default LedgerView;
