// cspell:words milli
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Ban, Calculator, Download, FileCheck, FileText, Pencil, RotateCcw, ShieldCheck, X,
  Banknote, Landmark, Coins, Wallet, Smartphone, ArrowLeftRight, Building2, Briefcase, Trash2
} from 'lucide-react';
import { formatPesos, qtyToInput, vatInside } from '../../utils/ledgerMoney';
import {
  CATEGORY_LABEL, CHEQUE_STATUS_LABEL, FUNDING_LABEL, INCOME_FUND_LABEL, PAY_METHOD_LABEL, expenseComputedTotal, loadReceipt, restoreEntry, voidEntry, deleteEntryPermanently,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry,
  type Actor, type IncomeEntry, type LedgerEntry, type ReceiptDocType, type ReceiptRef,
} from '../../utils/ledgerStore';
import { getAuditLogs, type AuditLogEntry } from '../../utils/auditStore';
import { SupervisorApprovalModal, type SupervisorIdentity } from '../common/SupervisorApprovalModal';

export interface EntryDetailModalProps {
  entry: LedgerEntry;
  projectLabel: string;
  tenantId: string;
  actor: Actor;
  /** Every entry of the company, used to follow cheque <-> expense links. */
  allEntries: LedgerEntry[];
  onOpenEntry(id: string): void;
  onClose(): void;
  /** Required only when canEdit is true. */
  onEdit?(entry: LedgerEntry): void;
  onChanged?(entry: LedgerEntry): void;
  canEdit?: boolean;
  canVoid?: boolean;
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
};
/** "supplierTin" -> "Supplier tin", "amountCents" -> "Amount". */
const humanField = (f: string) => {
  const base = f.replace(/Cents$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return base.charAt(0).toUpperCase() + base.slice(1);
};
const ACTION_LABEL = { CREATE: 'Recorded', EDIT: 'Edited', VOID: 'Voided', RESTORE: 'Restored' } as const;

const Field: React.FC<{ label: string; children?: React.ReactNode }> = ({ label, children }) =>
  children === undefined || children === null || children === '' ? null : (
    <div className="min-w-0">
      <dt className="text-[10px] uppercase tracking-wider font-bold text-slate-500">{label}</dt>
      <dd className="text-xs text-slate-100 break-words">{children}</dd>
    </div>
  );

const ReceiptViewer: React.FC<{ receipt: ReceiptRef; onClose(): void }> = ({ receipt, onClose }) => {
  const [data, setData] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadReceipt(receipt.id).then((d) => live && setData(d ?? null)).catch(() => live && setData(null));
    return () => { live = false; };
  }, [receipt.id]);
  return (
    <div className="fixed inset-0 z-[300] bg-black/90 flex flex-col p-3 sm:p-4" role="dialog" aria-modal="true" aria-label={`Receipt ${receipt.name}`}>
      <div className="bg-slate-900 border border-slate-700 rounded-2xl flex-1 flex flex-col overflow-hidden max-w-5xl mx-auto w-full">
        <div className="p-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <p className="text-xs font-bold text-white truncate">{receipt.name}</p>
          <div className="flex items-center gap-2 shrink-0">
            {data && (
              <a href={data} download={receipt.name} className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1">
                <Download className="w-3.5 h-3.5" /> Download
              </a>
            )}
            <button type="button" onClick={onClose} aria-label="Close receipt" className="p-1.5 text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <div className="flex-1 bg-slate-950 p-2 overflow-auto flex items-center justify-center">
          {data === undefined && <p className="text-xs text-slate-400">Loading receipt…</p>}
          {data === null && (
            <p className="text-xs text-amber-300 max-w-sm text-center">
              This receipt file is not on this device. If it was uploaded on another device, wait for sync to finish and try again.
            </p>
          )}
          {data && (receipt.mime.startsWith('image/')
            ? <img src={data} alt={receipt.name} className="max-w-full max-h-full object-contain" />
            : <object type="application/pdf" data={data} className="w-full h-full min-h-96 bg-slate-900 rounded-xl" aria-label={receipt.name} />)}
        </div>
      </div>
    </div>
  );
};

export const EntryDetailModal: React.FC<EntryDetailModalProps> = ({ entry, projectLabel, tenantId, actor, allEntries, onOpenEntry, onClose, onEdit, onChanged, canEdit = false, canVoid = false }) => {
  const [viewing, setViewing] = useState<ReceiptRef | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [supervisorModalAction, setSupervisorModalAction] = useState<'VOID' | 'DELETE' | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [linePhoto, setLinePhoto] = useState<{ src: string; title: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (viewing) setViewing(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewing, onClose]);

  const isIncome = entry.kind === 'INCOME';
  const isBalance = isBeginningBalanceEntry(entry);
  const isTransfer = isTransferEntry(entry);
  const isRealCheque = isRealChequeEntry(entry);
  const isBankTx = isIncome && (entry as IncomeEntry).incomeType === 'BANK_TRANSFER';
  const isCashIn = isIncome && (entry as IncomeEntry).incomeType === 'CASH_ON_HAND';
  const isEw = isIncome && (((entry as IncomeEntry).paymentMethod === 'E_WALLET') || ((entry as IncomeEntry).depositAccount || '').toLowerCase().includes('gcash') || ((entry as IncomeEntry).depositAccount || '').toLowerCase().includes('maya'));
  const isBankBal = isBalance && (entry.paymentMethod === 'BANK_TRANSFER' || (entry as IncomeEntry).bankName || (((entry as IncomeEntry).depositAccount || '') !== 'Cash on Hand' && !isEw));
  const voided = entry.voided;
  const itemsTotal = entry.kind === 'EXPENSE' && entry.lines.length > 0 ? expenseComputedTotal(entry) : null;
  const itemsMatch = itemsTotal !== null && itemsTotal === entry.amountCents;
  const history = [...entry.history].reverse();
  const sourceOfFunds = entry.kind === 'INCOME'
    ? [(entry.fundSource ? INCOME_FUND_LABEL[entry.fundSource] : undefined) ?? entry.fundSource, entry.fundSourceDetail].filter(Boolean).join(' · ')
    : [FUNDING_LABEL[entry.fundingSource], entry.fundingDetail].filter(Boolean).join(' · ');
  // expenses paid out of this cheque (income) / the cheque that paid this expense (expense)
  const spentFromThis = entry.kind === 'INCOME'
    ? allEntries.filter((x) => x.kind === 'EXPENSE' && !x.voided && x.fundedByIncomeId === entry.id)
    : [];
  const spentTotal = spentFromThis.reduce((a, x) => a + x.amountCents, 0);
  const fundingCheque: IncomeEntry | null = entry.kind === 'EXPENSE' && entry.fundedByIncomeId
    ? ((allEntries.find((x) => x.id === entry.fundedByIncomeId && x.kind === 'INCOME') as IncomeEntry | undefined) ?? null)
    : null;
  const fundingProblem = entry.kind === 'EXPENSE' && entry.fundedByIncomeId
    ? (!fundingCheque ? 'The cheque this expense is linked to was not found.' : fundingCheque.voided ? 'The linked cheque has been voided.' : fundingCheque.status === 'BOUNCED' ? 'The linked cheque bounced.' : '')
    : '';

  const entryAuditLogs = useMemo(() => {
    if (!tenantId) return [];
    return getAuditLogs(tenantId).filter(
      (l) => l.entityId === entry.id || (entry.kind === 'INCOME' && entry.chequeNo && l.entityName.includes(entry.chequeNo))
    );
  }, [tenantId, entry]);

  const act = (run: () => ReturnType<typeof voidEntry>) => {
    setBusy(true);
    const r = run();
    setBusy(false);
    if (r.ok) { setErrors([]); setVoiding(false); setReason(''); onChanged?.(r.value); }
    else setErrors(r.errors);
  };

  const handleSupervisorApproved = (supervisor: SupervisorIdentity, approvedReason: string) => {
    if (supervisorModalAction === 'VOID') {
      act(() => voidEntry(tenantId, entry.id, approvedReason, actor, new Date(), entry.revision, supervisor));
    } else if (supervisorModalAction === 'DELETE') {
      const res = deleteEntryPermanently(tenantId, entry.id, approvedReason, actor, supervisor);
      if (res.ok) {
        onChanged?.(entry);
        onClose();
      } else {
        setErrors(res.errors);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-start sm:items-center justify-center p-2 sm:p-4 overflow-y-auto" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={`${isBalance ? 'Starting balance' : isIncome ? 'Cheque received' : 'Expense'} details`} className="w-full max-w-3xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl my-auto">
        {/* header */}
        <div className="p-4 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={`px-2.5 py-1 rounded-md text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 ${
                isTransfer
                  ? 'bg-indigo-900/60 text-indigo-300 border border-indigo-700/60'
                  : isBalance
                    ? isEw
                      ? 'bg-purple-950/80 text-purple-300 border border-purple-700/60'
                      : isBankBal
                        ? 'bg-cyan-950/80 text-cyan-300 border border-cyan-700/60'
                        : 'bg-amber-950/80 text-amber-300 border border-amber-700/60'
                    : isRealCheque
                      ? 'bg-emerald-900/60 text-emerald-300 border border-emerald-700/60'
                      : isBankTx
                        ? 'bg-sky-950/80 text-sky-300 border border-sky-700/60'
                        : isCashIn
                          ? 'bg-amber-950/80 text-amber-300 border border-amber-700/60'
                          : 'bg-rose-900/50 text-rose-300 border border-rose-700/60'
              }`}>
                {isTransfer ? (
                  <><ArrowLeftRight className="w-3.5 h-3.5 text-indigo-400" /><span>Internal Fund Transfer</span></>
                ) : isBalance ? (
                  isEw ? (
                    <><Smartphone className="w-3.5 h-3.5 text-purple-400" /><span>Starting E-Wallet Balance</span></>
                  ) : isBankBal ? (
                    <><Landmark className="w-3.5 h-3.5 text-cyan-400" /><span>Starting Bank Balance</span></>
                  ) : (
                    <><Coins className="w-3.5 h-3.5 text-amber-400" /><span>Starting Cash Balance / Capital</span></>
                  )
                ) : isRealCheque ? (
                  <><Banknote className="w-3.5 h-3.5 text-emerald-400" /><span>Cheque Received (Client Billing)</span></>
                ) : isBankTx ? (
                  <><Landmark className="w-3.5 h-3.5 text-sky-400" /><span>Bank Transfer Inflow (EFT / ADA)</span></>
                ) : isCashIn ? (
                  <><Wallet className="w-3.5 h-3.5 text-amber-400" /><span>Cash On Hand Inflow</span></>
                ) : (
                  <><FileText className="w-3.5 h-3.5 text-rose-400" /><span>Expense</span></>
                )}
              </span>
              {voided && <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-slate-700 text-slate-200 border border-slate-500">Voided</span>}
            </div>
            <p className={`text-3xl font-black font-mono break-words ${voided ? 'line-through text-slate-500' : isIncome ? 'text-emerald-300' : 'text-rose-300'}`}>
              {isIncome ? '+' : '−'}{formatPesos(entry.amountCents)}
            </p>
            <p className="text-xs text-slate-400">{entry.date}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="px-2.5 py-1 rounded-lg border border-blue-700/60 bg-blue-950/40 text-xs text-blue-100">
                <span className="text-[10px] uppercase tracking-wider font-bold text-blue-300/80 mr-1.5">Project</span>{projectLabel}
              </span>
              <span className="px-2.5 py-1 rounded-lg border border-amber-700/50 bg-amber-950/30 text-xs text-amber-100">
                <span className="text-[10px] uppercase tracking-wider font-bold text-amber-300/80 mr-1.5">Source of funds</span>{sourceOfFunds}
              </span>
            </div>

            {/* Project ABC vs Awarded Contract Banner */}
            {entry.kind === 'INCOME' && !isBalance && !isTransfer && (entry.abcCents || entry.contractPriceCents) && (
              <div className="mt-2 rounded-xl border border-blue-900/60 bg-blue-950/30 p-2.5 text-xs space-y-1.5">
                <span className="text-[10px] uppercase tracking-wider font-bold text-blue-300 block">Project Procurement Comparison</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Approved Budget (ABC)</span>
                    <span className="font-bold text-slate-100">{entry.abcCents ? formatPesos(entry.abcCents) : '—'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-emerald-400 block font-sans">Awarded Contract Price</span>
                    <span className="font-bold text-emerald-300">{entry.contractPriceCents ? formatPesos(entry.contractPriceCents) : '—'}</span>
                  </div>
                  {entry.abcCents && entry.contractPriceCents && (
                    <div className="col-span-2 sm:col-span-1">
                      <span className="text-[10px] text-slate-400 block font-sans">ABC vs Award Variance</span>
                      <span className="text-blue-300 font-semibold">
                        {entry.abcCents >= entry.contractPriceCents ? 'Savings: ' : 'Exceeded: '}
                        {formatPesos(Math.abs(entry.abcCents - entry.contractPriceCents))}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!voided && canEdit && (
              <button
                type="button"
                onClick={() => onEdit?.(entry)}
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
                title="Edit this transaction"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit Transaction
              </button>
            )}
            <button ref={closeBtn} type="button" onClick={onClose} aria-label="Close details" className="p-1.5 text-slate-400 hover:text-white cursor-pointer shrink-0"><X className="w-5 h-5" /></button>
          </div>
        </div>

        <div className="p-4 space-y-5">
          {voided && (
            <div className="rounded-xl border border-slate-600 bg-slate-800/70 p-3 text-xs text-slate-200" role="status">
              <p className="font-bold">Voided by {voided.by} on {when(voided.at)}</p>
              <p className="mt-0.5">Reason: {voided.reason}</p>
              <p className="mt-0.5 text-slate-400">This entry stays on record but is not counted in any total.</p>
            </div>
          )}

          {/* fields */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
            {entry.kind === 'EXPENSE' ? (
              <>
                <Field label="Supplier / payee">{entry.supplier}</Field>
                <Field label="Supplier TIN">{entry.supplierTin}</Field>
                <Field label="Receipt / invoice no.">{entry.receiptNo}</Field>
                <Field label="Category">{CATEGORY_LABEL[entry.category] || entry.category}</Field>
                <Field label="What was bought">{entry.description}</Field>
                <Field label="Payment method">{PAY_METHOD_LABEL[entry.paymentMethod]}</Field>
                <Field label={entry.paymentMethod === 'E_WALLET' ? 'E-Wallet Provider' : 'Bank'}>{entry.bankName}</Field>
                <Field label={entry.paymentMethod === 'CHEQUE' ? 'Cheque no.' : entry.paymentMethod === 'E_WALLET' ? 'E-Wallet Ref / Trans ID' : 'Reference no.'}>{entry.referenceNo}</Field>
              </>
            ) : (
              <>
                <Field label={isBalance ? 'Account / Custodian' : isTransfer ? 'Sender / Transfer Account' : entry.paymentMethod === 'CHEQUE' ? 'Procuring Entity / Payer' : entry.paymentMethod === 'E_WALLET' ? 'E-Wallet Account' : 'Held / Paid by'}>{entry.payer}</Field>
                <Field label="Description">{entry.description}</Field>
                {isRealCheque && entry.paymentMethod === 'CHEQUE' && <Field label="Cheque status">{CHEQUE_STATUS_LABEL[entry.status]}</Field>}
                <Field label="Payment method">{PAY_METHOD_LABEL[entry.paymentMethod]}</Field>
                {!isBalance && <Field label={entry.paymentMethod === 'CHEQUE' ? 'Cheque no.' : entry.paymentMethod === 'E_WALLET' ? 'Mobile / Ref No.' : 'Reference / slip no.'}>{entry.chequeNo}</Field>}
                <Field label={isBalance ? 'Financial Institution / E-Wallet' : entry.paymentMethod === 'CHEQUE' ? 'Bank drawn on (Payer Bank)' : entry.paymentMethod === 'E_WALLET' ? 'E-Wallet Provider' : 'Bank'}>{entry.bankName}</Field>
                {!isBalance && entry.chequeDate && <Field label="Cheque date">{entry.chequeDate}</Field>}
                {!isBalance && <Field label="Disbursement voucher / OR no.">{entry.voucherNo}</Field>}
                <Field label="Date deposited / credited">{entry.depositDate}</Field>
                {entry.depositTime && <Field label="Time deposited / credited">{entry.depositTime}</Field>}
                <Field label={entry.paymentMethod === 'E_WALLET' ? 'Credited E-Wallet Account' : entry.status === 'RECEIVED' ? 'Designated company bank account' : 'Credited company bank account'}>{entry.depositAccount}</Field>
              </>
            )}
            <Field label="Notes">{entry.notes}</Field>
          </dl>

          {entry.kind === 'EXPENSE' && entry.fundedByIncomeId && (
            <section aria-label="Paid from cheque" className={`rounded-xl border p-3 text-xs ${fundingProblem ? 'border-rose-700/60 bg-rose-950/40' : 'border-slate-700 bg-slate-950/60'}`}>
              {fundingCheque ? (
                <button type="button" onClick={() => onOpenEntry(fundingCheque.id)} className="text-left text-slate-100 hover:underline cursor-pointer">
                  Paid from cheque <span className="font-mono font-bold">{fundingCheque.chequeNo || '—'}</span> · {fundingCheque.payer} · <span className="font-mono">{formatPesos(fundingCheque.amountCents)}</span>
                </button>
              ) : (
                <p className="text-rose-200">Paid from a cheque that is not in this ledger.</p>
              )}
              {fundingProblem && <p className="mt-1 text-rose-300 font-bold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {fundingProblem} Edit this expense and choose another cheque.</p>}
            </section>
          )}

          {entry.kind === 'INCOME' && !isTransfer && (
            <section aria-label={isBalance ? 'Spent from this starting balance' : 'Spent from this cheque'} className="rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs">
              <h3 className="text-sm font-bold text-white mb-2">{isBalance ? 'Spent from this starting balance' : 'Spent from this cheque'}</h3>
              {spentFromThis.length === 0 ? (
                <p className="text-slate-400">
                  {isBalance
                    ? 'No expense has been linked to this starting balance yet.'
                    : 'No expense is linked to this cheque yet. Choose it as the source when you record an expense paid from project proceeds.'}
                </p>
              ) : (
                <ul className="divide-y divide-slate-800">
                  {spentFromThis.map((x) => (
                    <li key={x.id}>
                      <button type="button" onClick={() => onOpenEntry(x.id)} className="w-full flex items-center justify-between gap-3 py-1.5 text-left hover:bg-slate-800/50 cursor-pointer">
                        <span className="text-slate-100 truncate">{x.kind === 'EXPENSE' ? x.supplier : ''} <span className="text-slate-500">· {x.date}</span></span>
                        <span className="font-mono text-rose-300 shrink-0">{formatPesos(x.amountCents)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-2 pt-2 border-t border-slate-700 font-mono space-y-0.5">
                <p className="flex justify-between text-slate-300"><span>{isBalance ? 'Starting balance' : 'Cheque amount'}</span><span>{formatPesos(entry.amountCents)}</span></p>
                <p className="flex justify-between text-slate-300"><span>− Spent from it</span><span>{formatPesos(spentTotal)}</span></p>
                <p className={`flex justify-between font-bold ${entry.amountCents - spentTotal < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
                  <span>= {entry.amountCents - spentTotal < 0 ? 'OVERSPENT by' : 'Left'}</span><span>{formatPesos(Math.abs(entry.amountCents - spentTotal))}</span>
                </p>
              </div>
            </section>
          )}

          {entry.kind === 'INCOME' && !isBalance && entry.grossCents !== undefined && (
            <section aria-label="Gross and deductions" className="rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs">
              <div className="flex items-center justify-between mb-2">
                <span className="font-bold text-slate-100 flex items-center gap-1.5">
                  <Calculator className="w-4 h-4 text-blue-400" /> Government Deductions Breakdown (Gross / 1.12)
                </span>
                <span className="font-mono text-slate-400 text-[11px]">COA / BIR Standard</span>
              </div>
              <div className="space-y-1 font-mono pt-1">
                <p className="flex justify-between text-slate-200"><span>Gross amount billed / Awarded contract</span><span className="font-bold">{formatPesos(entry.grossCents)}</span></p>
                <p className="flex justify-between text-blue-300 text-[11px]"><span>↳ Net of VAT Base (Gross / 1.12)</span><span>{formatPesos(entry.grossCents - (vatInside(entry.grossCents) ?? 0))}</span></p>
                <p className="flex justify-between text-slate-400 text-[11px]"><span>↳ 12% VAT Component</span><span>{formatPesos(vatInside(entry.grossCents) ?? 0)}</span></p>
                <div className="my-1 border-t border-slate-800" />
                {entry.deductions.map((d) => (
                  <p key={d.id} className="flex justify-between text-rose-300"><span>− {d.label}</span><span>{formatPesos(d.amountCents)}</span></p>
                ))}
                <div className="mt-1.5 pt-1.5 border-t border-slate-700 flex justify-between font-bold text-sm text-emerald-300">
                  <span>Cheque face value (Net amount received)</span><span>{formatPesos(entry.amountCents)}</span>
                </div>
              </div>
            </section>
          )}

          {entry.kind === 'EXPENSE' && entry.lines.length > 0 && (
            <section aria-label="Items bought">
              <h3 className="text-sm font-bold text-white mb-2">Items bought</h3>
              <div className="overflow-x-auto rounded-xl border border-slate-700">
                <table className="w-full text-xs min-w-[640px]">
                  <thead className="bg-slate-950 text-slate-400 text-left">
                    <tr><th className="p-2">Item</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Unit price</th><th className="p-2 text-right">Total</th><th className="p-2">Brand / model</th><th className="p-2">Serial &amp; MAC</th><th className="p-2">Warehouse Storage</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {entry.lines.map((l) => (
                      <tr key={l.id} className="align-top">
                        <td className="p-2 text-slate-100">
                          <div className="font-semibold">{l.description}</div>
                          {l.notes && <span className="block text-slate-500 text-[11px]">{l.notes}</span>}
                          {l.itemPhoto && (
                            <button
                              type="button"
                              onClick={() => setLinePhoto({ src: l.itemPhoto!, title: l.description })}
                              className="inline-flex items-center gap-1 text-[10px] text-indigo-400 hover:text-indigo-300 mt-1 cursor-pointer underline"
                            >
                              📷 View photo
                            </button>
                          )}
                        </td>
                        <td className="p-2 text-right font-mono">{qtyToInput(l.qtyMilli)}</td>
                        <td className="p-2 text-right font-mono">{formatPesos(l.unitCents)}</td>
                        <td className="p-2 text-right font-mono text-slate-100 font-bold">{formatPesos(l.totalCents)}</td>
                        <td className="p-2 text-slate-300">{[l.brand, l.model].filter(Boolean).join(' ') || '—'}</td>
                        <td className="p-2 font-mono text-slate-300 text-[11px]">
                          {l.serialNo ? <div className="font-bold">SN: {l.serialNo}</div> : null}
                          {l.macAddress ? <div className="text-indigo-300">MAC: {l.macAddress}</div> : null}
                          {!l.serialNo && !l.macAddress ? '—' : null}
                        </td>
                        <td className="p-2 text-slate-300 text-[11px]">
                          {l.tagToInventory ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-950/80 text-indigo-300 border border-indigo-700/60 font-medium">
                              📦 {l.warehouse || 'In Inventory'}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs font-mono space-y-0.5">
                <p className="flex justify-between text-slate-300"><span>Items</span><span>{formatPesos(entry.lines.reduce((a, l) => a + l.totalCents, 0))}</span></p>
                <p className="flex justify-between text-slate-300"><span>+ Delivery</span><span>{formatPesos(entry.deliveryCents)}</span></p>
                {entry.vatIncluded === false && <p className="flex justify-between text-slate-300"><span>+ VAT</span><span>{formatPesos(entry.vatCents)}</span></p>}
                <p className="flex justify-between text-slate-300"><span>− Discount</span><span>{formatPesos(entry.discountCents)}</span></p>
                <p className={`pt-1 border-t border-slate-700 flex justify-between font-bold ${itemsMatch ? 'text-emerald-300' : 'text-rose-300'}`}>
                  <span>= Amount paid {itemsMatch ? '✓' : '✗'}</span><span>{formatPesos(entry.amountCents)}</span>
                </p>
                {entry.vatIncluded && entry.vatCents > 0 && (
                  <p className="flex justify-between text-slate-500"><span>of which VAT (included in prices)</span><span>{formatPesos(entry.vatCents)}</span></p>
                )}
                {!itemsMatch && (
                  <p className="text-rose-300 font-sans flex items-start gap-1 pt-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    Items add up to {itemsTotal === null ? 'an invalid total' : formatPesos(itemsTotal)}, not the recorded amount. Edit this entry to correct it.
                  </p>
                )}
              </div>
            </section>
          )}

          {entry.kind === 'EXPENSE' && entry.vatCents > 0 && (
            <section aria-label="VAT">
              <h3 className="text-sm font-bold text-white mb-2">VAT</h3>
              {entry.vatCents > 0 ? (
                <div className="rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs font-mono space-y-1">
                  <p className="flex justify-between text-slate-200"><span>VAT</span><span>{formatPesos(entry.vatCents)}</span></p>
                  <p className="flex justify-between text-slate-200"><span>Amount excluding VAT</span><span>{formatPesos(entry.amountCents - entry.vatCents)}</span></p>
                  <p className="text-slate-400 font-sans">{entry.lines.length === 0 || entry.vatIncluded ? 'VAT is included in the prices / amount paid.' : 'VAT was added on top of the item prices.'}</p>
                  {(!entry.supplierTin || !entry.receiptNo) && (
                    <p className="text-amber-300 font-sans flex items-start gap-1 pt-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      {!entry.supplierTin && !entry.receiptNo ? 'No supplier TIN or receipt / invoice number' : !entry.supplierTin ? 'No supplier TIN' : 'No receipt / invoice number'} recorded, so this VAT cannot be claimed as input VAT. Edit the entry to add {!entry.supplierTin && !entry.receiptNo ? 'them' : 'it'}.
                    </p>
                  )}
                </div>
              ) : null}
            </section>
          )}

          {/* receipts */}
          <section aria-label="Receipts">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <FileCheck className="w-4 h-4 text-emerald-400" />
                Attached Documents ({entry.receipts.length})
              </h3>
              <span className="text-[11px] text-slate-400">Voucher, BIR 2307, Cheque photo, Invoices</span>
            </div>
            {entry.receipts.length === 0 ? (
              <p className="text-xs text-amber-300">No supporting document or receipt attached to this entry.</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {entry.receipts.map((r) => {
                  let tag = '';
                  const lower = r.name.toLowerCase();
                  if (lower.includes('voucher') || lower.includes('dv')) tag = 'Disbursement Voucher';
                  else if (lower.includes('2307')) tag = 'BIR Form 2307';
                  else if (lower.includes('cheque') || lower.includes('check')) tag = 'Cheque Copy';
                  else if (lower.includes('invoice')) tag = 'Service Invoice';

                  return (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setViewing(r)}
                        className="flex flex-col items-start gap-1 p-2.5 rounded-xl bg-slate-800 border border-slate-600 text-xs text-slate-100 hover:bg-slate-700 cursor-pointer max-w-full text-left transition"
                      >
                        <div className="flex items-center gap-1.5 max-w-full">
                          <FileText className="w-4 h-4 shrink-0 text-blue-300" />
                          <span className="truncate max-w-56 font-semibold">{r.name}</span>
                          <span className="text-slate-500 shrink-0 font-mono text-[10px]">{Math.max(1, Math.round(r.size / 1024))} KB</span>
                        </div>
                        {tag && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-950/80 text-blue-300 border border-blue-800/60">
                            {tag}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* meta */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <Field label="Recorded by">{`${entry.createdBy} · ${when(entry.createdAt)}`}</Field>
            <Field label="Last edited by">{`${entry.updatedBy} · ${when(entry.updatedAt)}`}</Field>
            <Field label="Revision">{String(entry.revision)}</Field>
            <Field label="Entry id"><span className="font-mono break-all">{entry.id}</span></Field>
          </dl>

          {/* audit */}
          <section aria-label="Audit history" className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" /> Audit Trail &amp; Revision Log
              </h3>
              <span className="text-[10px] font-mono font-bold text-sky-300 bg-sky-950/80 px-2 py-0.5 rounded border border-sky-700/50">
                🔒 Immutable Chained Records
              </span>
            </div>

            {/* Cryptographically chained system audit log records */}
            {entryAuditLogs.length > 0 && (
              <div className="rounded-xl border border-sky-800/50 bg-sky-950/30 p-3 space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 block">System Cryptographic Audit Records</span>
                <ul className="space-y-1.5 text-xs">
                  {entryAuditLogs.map((log) => (
                    <li key={log.id} className="p-2.5 rounded-lg bg-slate-900/90 border border-slate-800 space-y-1 font-sans">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-semibold text-slate-100">
                          <strong className="text-sky-300 font-mono mr-1">#{log.sequence}</strong>
                          <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold mr-1.5 ${
                            log.action === 'CREATE' ? 'bg-emerald-950 text-emerald-300' :
                            log.action === 'UPDATE' ? 'bg-blue-950 text-blue-300' :
                            log.action === 'VOID' ? 'bg-rose-950 text-rose-300' : 'bg-slate-800 text-slate-300'
                          }`}>
                            {log.action}
                          </span>
                          by {log.actor.name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">{log.date} {log.time}</span>
                      </div>
                      <p className="text-slate-300 text-[11px] leading-snug">{log.summary}</p>
                      <div className="text-[10px] font-mono text-slate-400 truncate" title={`Full SHA-256 Checksum: ${log.hash}\nPrevious Link: ${log.previousHash}`}>
                        Chained Checksum: <span className="text-sky-400">{log.hash}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ol className="space-y-2">
              {history.map((h, i) => (
                <li key={`${h.at}-${i}`} className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5 text-xs">
                  <p className="text-slate-200"><span className="font-bold">{ACTION_LABEL[h.action]}</span> by {h.by} <span className="text-slate-500">· {when(h.at)}</span></p>
                  {h.reason && <p className="text-slate-300 mt-0.5">Reason: {h.reason}</p>}
                  {h.changes && h.changes.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {h.changes.map((c) => (
                        <li key={c.field} className="text-slate-400 break-words"><span className="text-slate-300">{humanField(c.field)}:</span> <span className="font-mono text-rose-300/90">{c.from}</span> → <span className="font-mono text-emerald-300/90">{c.to}</span></li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </section>

          {errors.length > 0 && (
            <ul role="alert" className="rounded-xl border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200 list-disc list-inside">
              {errors.map((e) => <li key={e}>{e}</li>)}
            </ul>
          )}

          {voiding && !voided && (
            <div className="rounded-xl border border-amber-700/50 bg-amber-950/30 p-3 space-y-2">
              <label htmlFor="void-reason" className="block text-xs font-bold text-amber-200">Why is this entry being voided? (kept on record, removed from totals)</label>
              <textarea id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="w-full rounded-lg bg-slate-950 border border-slate-600 text-xs text-white p-2" placeholder="e.g. Duplicate of receipt SI-1001" />
              <div className="flex gap-2">
                <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => act(() => voidEntry(tenantId, entry.id, reason, actor, new Date(), entry.revision))} className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer">Confirm void</button>
                <button type="button" onClick={() => { setVoiding(false); setReason(''); setErrors([]); }} className="px-3 py-1.5 rounded-xl bg-slate-800 border border-slate-600 text-slate-200 text-xs font-bold cursor-pointer">Cancel</button>
              </div>
            </div>
          )}
        </div>

        {/* actions */}
        <div className="p-4 border-t border-slate-800 flex flex-wrap justify-end gap-2">
          {voided ? (
            canVoid && (
              <button type="button" disabled={busy} onClick={() => act(() => restoreEntry(tenantId, entry.id, actor, new Date(), entry.revision))} className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <RotateCcw className="w-3.5 h-3.5" /> Restore entry
              </button>
            )
          ) : (
            <>
              {canVoid && (
                <>
                  <button
                    type="button"
                    onClick={() => setSupervisorModalAction('VOID')}
                    disabled={busy}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 border border-amber-700/70 text-amber-300 hover:bg-amber-950/50 disabled:opacity-40 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    title="Void entry with required Supervisor username &amp; password authorization"
                  >
                    <Ban className="w-3.5 h-3.5" /> Void (Supervisor Approval)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSupervisorModalAction('DELETE')}
                    disabled={busy}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 border border-rose-800/80 text-rose-300 hover:bg-rose-950/60 disabled:opacity-40 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    title="Permanently remove entry with required Supervisor credentials"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete (Supervisor Auth)
                  </button>
                </>
              )}
              {canEdit && (
                <button type="button" onClick={() => onEdit?.(entry)} className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
              )}
            </>
          )}
          <button type="button" onClick={onClose} className="px-3.5 py-2 rounded-xl bg-slate-800 border border-slate-600 text-slate-200 text-xs font-bold cursor-pointer">Close</button>
        </div>
      </div>
      {viewing && <ReceiptViewer receipt={viewing} onClose={() => setViewing(null)} />}
      {supervisorModalAction && (
        <SupervisorApprovalModal
          isOpen={true}
          onClose={() => setSupervisorModalAction(null)}
          actionType={supervisorModalAction}
          title={isBalance ? `Starting Balance: ${entry.description}` : isIncome ? `Cheque #${(entry as IncomeEntry).chequeNo || entry.id}` : `Expense: ${(entry as any).supplier || entry.description}`}
          itemDescription={`Amount: ${formatPesos(entry.amountCents)} · Date: ${entry.date} · Project: ${entry.projectId}`}
          onApproved={handleSupervisorApproved}
        />
      )}
      {linePhoto && (
        <div onClick={() => setLinePhoto(null)} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-xs cursor-pointer animate-fadeIn">
          <div className="relative max-w-2xl max-h-[90vh] flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => setLinePhoto(null)} className="absolute -top-10 right-0 p-2 text-white font-bold text-xs flex items-center gap-1 cursor-pointer">
              <X className="w-5 h-5" /> Close
            </button>
            <img src={linePhoto.src} alt={linePhoto.title} className="max-w-full max-h-[80vh] rounded-xl object-contain shadow-2xl border border-slate-700" />
            <p className="mt-2 text-xs text-slate-300 font-semibold">{linePhoto.title}</p>
          </div>
        </div>
      )}
    </div>
  );
};

export default EntryDetailModal;
