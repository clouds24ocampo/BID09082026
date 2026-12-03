import React, { useEffect, useId, useRef, useState } from 'react';
import { Camera, ChevronDown, ChevronRight, FileText, Paperclip, Plus, Trash2, X, Banknote, Building2, Calculator, Clock, Receipt, FileCheck, CheckCircle2, AlertCircle, ArrowLeftRight, Smartphone, Wallet, Send, Tag, Boxes, Briefcase, Landmark, Coins, Image as ImageIcon, Pencil, FolderTree } from 'lucide-react';
import { prepareUpload } from '../../utils/fileCompression';
import { listWarehouses } from '../../utils/inventoryStore';
import {
  centavosToInput, formatMoneyOnBlur, formatMoneyString, formatPesos, lineTotal, parsePesos, parseQty, qtyToInput, sumCentavos, vatInside, vatOnTop, VAT_RATE_PERCENT,
  computeGovernmentDeductions, type GovernmentDeductionResult,
} from '../../utils/ledgerMoney';
import { recordAuditLog } from '../../utils/auditStore';
import {
  CATEGORY_LABEL, CHEQUE_STATUS_LABEL, FUNDING_LABEL, GENERAL_PROJECT, INCOME_FUND_LABEL, OPERATIONAL_LABEL, PAY_METHOD_LABEL, RECEIPT_DOC_TYPE_LABEL,
  createEntry, expenseComputedTotal, incomeNetFromGross, newId, storeReceipts, updateEntry, validateEntry,
  getCustomCategories, saveCustomCategory, updateCustomCategory, deleteCustomCategory, getCategoryOverrides, saveCategoryOverride, getCategoryLabel, type CustomCategory,
  isBeginningBalanceEntry, isRealChequeEntry, isTransferEntry, isBankTransferEntry, isCashOnHandEntry,
  type Actor, type ChequeStatus, type EntryInput, type ExpenseCategory, type ExpenseEntry, type ExpenseLine, type FundingSource,
  type IncomeDeduction, type IncomeEntry, type IncomeFundSource, type LedgerEntry, type PayMethod, type ReceiptDocType, type ReceiptRef, type IncomeEntryType,
} from '../../utils/ledgerStore';
import { ManageCategoriesModal } from './ManageCategoriesModal';

export interface ProjectOption {
  id: string;
  label: string;
  ref?: string;
  title?: string;
  procuringEntity?: string;
  category?: string;
  abcCents?: number;
  contractPriceCents?: number;
}
/** A cheque an expense can be paid from. `label` already holds cheque no., payer and amount. */
export interface ChequeOption { id: string; label: string; projectId: string; remainingCents: number }

export type AccountType = 'BANK' | 'E_WALLET' | 'CASH';

/** A registered company bank or e-wallet account (established via Add Balance, income or transfer records). */
export interface CompanyAccount {
  type?: AccountType;
  provider?: string;
  bankName: string;
  accountNumber: string;
  accountName?: string;
  label: string;
}
export type CompanyBankAccount = CompanyAccount;

export interface EwalletBrand {
  id: string;
  name: string;
  tagline: string;
  badgeColor: string;
  placeholder: string;
}

export const PHILIPPINE_EWALLETS_CATALOG: EwalletBrand[] = [
  { id: 'GCASH', name: 'GCash', tagline: 'Globe Telecom Mobile Wallet', badgeColor: 'bg-blue-600 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'MAYA', name: 'Maya', tagline: 'Maya Wallet & Digital Bank', badgeColor: 'bg-emerald-600 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'GRABPAY', name: 'GrabPay', tagline: 'GrabPay Mobile Wallet', badgeColor: 'bg-emerald-700 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'SHOPEEPAY', name: 'ShopeePay', tagline: 'ShopeePay Electronic Wallet', badgeColor: 'bg-orange-600 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'PALAWANPAY', name: 'PalawanPay', tagline: 'Palawan Pawnshop Digital Wallet', badgeColor: 'bg-amber-600 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'COINS_PH', name: 'Coins.ph', tagline: 'Coins.ph Electronic Peso Wallet', badgeColor: 'bg-sky-600 text-white', placeholder: '09XX-XXX-XXXX' },
  { id: 'SEABANK', name: 'SeaBank', tagline: 'SeaBank Wallet & Online Banking', badgeColor: 'bg-orange-500 text-white', placeholder: '09XX-XXX-XXXX / Acct #' },
  { id: 'GOTYME', name: 'GoTyme', tagline: 'GoTyme Bank Digital Account', badgeColor: 'bg-teal-600 text-white', placeholder: '09XX-XXX-XXXX / Acct #' },
  { id: 'STARPAY', name: 'StarPay', tagline: 'StarPay Electronic Money', badgeColor: 'bg-yellow-600 text-slate-950', placeholder: '09XX-XXX-XXXX' },
];

export const PHILIPPINE_EWALLETS = PHILIPPINE_EWALLETS_CATALOG.map((w) => w.name);
interface FormCommon {
  tenantId: string;
  actor: Actor;
  projects: ProjectOption[];
  defaultProjectId: string;
  onClose(): void;
  onSaved(entry: LedgerEntry): void;
}

// ───────────────────────────── shared look ─────────────────────────────

const inputCls = 'w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60';
const labelCls = 'block text-xs font-semibold text-slate-300 mb-1';
const sectionCls = 'rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-4 space-y-3';
const smallBtn = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer disabled:opacity-50';

const todayStr = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmtSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`;
const MONEY_HINT = 'Enter an amount like 1,234.56 (at most 2 decimals).';

const Field: React.FC<{
  label: string; required?: boolean; hint?: string; error?: string; className?: string;
  children: (id: string, describedBy?: string) => React.ReactNode;
}> = ({ label, required, hint, error, className, children }) => {
  const id = useId();
  const note = error || hint;
  return (
    <div className={className}>
      <label htmlFor={id} className={labelCls}>{label}{required && <span className="text-rose-400"> *</span>}</label>
      {children(id, note ? `${id}-note` : undefined)}
      {note && <p id={`${id}-note`} className={`mt-1 text-[11px] ${error ? 'text-rose-400' : 'text-slate-500'}`}>{note}</p>}
    </div>
  );
};

const TextField: React.FC<{
  label: string; value: string; onChange(v: string): void; required?: boolean; hint?: string; list?: string; type?: string;
  max?: string; placeholder?: string; className?: string; disabled?: boolean;
}> = ({ label, value, onChange, required, hint, list, type = 'text', max, placeholder, className, disabled }) => (
  <Field label={label} required={required} hint={hint} className={className}>
    {(id, d) => (
      <input id={id} aria-describedby={d} aria-required={required} className={inputCls} type={type} list={list} max={max} placeholder={placeholder}
        value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    )}
  </Field>
);

const SelectField: React.FC<{
  label: string; value: string; onChange(v: string): void; options: [string, string][]; required?: boolean; className?: string; placeholder?: string;
}> = ({ label, value, onChange, options, required, className, placeholder }) => (
  <Field label={label} required={required} className={className}>
    {(id) => (
      <select id={id} aria-required={required} className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
        {placeholder && <option value="" disabled>{placeholder}</option>}
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    )}
  </Field>
);

const MoneyInput: React.FC<{
  label: string; value: string; onChange(v: string): void; required?: boolean; hint?: string; className?: string; placeholder?: string;
}> = ({ label, value, onChange, required, hint, className, placeholder }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const bad = value.trim() !== '' && !value.endsWith('.') && parsePesos(value) === null;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const input = inputRef.current;
    const oldPos = input?.selectionStart ?? raw.length;
    const nonCommasBefore = raw.slice(0, oldPos).replace(/,/g, '').length;

    const formatted = formatMoneyString(raw);
    onChange(formatted);

    requestAnimationFrame(() => {
      if (!inputRef.current) return;
      let newPos = 0;
      let count = 0;
      for (let i = 0; i < formatted.length; i++) {
        if (formatted[i] !== ',') {
          count++;
        }
        if (count === nonCommasBefore) {
          newPos = i + 1;
          break;
        }
      }
      if (newPos > formatted.length) newPos = formatted.length;
      inputRef.current.setSelectionRange(newPos, newPos);
    });
  };

  const handleBlur = () => {
    if (value.trim()) {
      const formatted = formatMoneyOnBlur(value);
      if (formatted !== value) {
        onChange(formatted);
      }
    }
  };

  return (
    <Field label={label} required={required} hint={hint} error={bad ? MONEY_HINT : undefined} className={className}>
      {(id, d) => (
        <input ref={inputRef} id={id} aria-describedby={d} aria-invalid={bad} aria-required={required} inputMode="decimal" autoComplete="off"
          className={`${inputCls} text-right font-mono ${bad ? 'border-rose-500' : ''}`} placeholder={placeholder ?? '0.00'}
          value={value} onChange={handleChange} onBlur={handleBlur} />
      )}
    </Field>
  );
};

const NotesField: React.FC<{ value: string; onChange(v: string): void }> = ({ value, onChange }) => (
  <Field label="Notes (optional)">
    {(id) => <textarea id={id} rows={2} className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} />}
  </Field>
);

const ProjectSelect: React.FC<{ value: string; onChange(v: string): void; options: ProjectOption[]; hint?: string }> = ({ value, onChange, options, hint }) => (
  <Field label="Project" required hint={hint} className="sm:col-span-2">
    {(id, d) => (
      <select id={id} aria-describedby={d} aria-required className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="" disabled>— Choose the project —</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
    )}
  </Field>
);

const OPERATIONAL_OPTION: ProjectOption = { id: GENERAL_PROJECT, label: OPERATIONAL_LABEL };

/** Real projects, plus (expenses only) the Operational choice. The entry's own project stays listed when editing, even a removed project. */
const projectOptions = (projects: ProjectOption[], current: string, existing?: LedgerEntry, operational = false): ProjectOption[] => {
  const out = projects.filter((p) => p.id !== GENERAL_PROJECT);
  if (operational) out.unshift(OPERATIONAL_OPTION);
  if (existing && current && !out.some((p) => p.id === current)) {
    out.push({
      id: current, label: current === GENERAL_PROJECT ? 'General / no project (old entry)' : existing.projectTitle || existing.projectRef || current,
      ref: existing.projectRef, title: existing.projectTitle,
    });
  }
  return out;
};
/** No project is pre-selected unless the screen already works inside a real one (or Operational, for expenses). */
const startProject = (projects: ProjectOption[], def: string, existing?: LedgerEntry, operational = false) =>
  existing?.projectId ?? ((def === GENERAL_PROJECT ? operational : projects.some((p) => p.id === def)) ? def : '');

/** Always-visible summary of what the entry is bound to. */
const TiedTo: React.FC<{ project?: string; source?: string; sourceOk: boolean }> = ({ project, source, sourceOk }) => {
  const ok = !!project && sourceOk;
  return (
    <div role="status" aria-live="polite" className={`sticky top-0 z-10 rounded-xl border px-3 py-2 text-xs backdrop-blur ${ok ? 'border-emerald-700/70 bg-emerald-950/80 text-emerald-200' : 'border-amber-700/70 bg-amber-950/80 text-amber-200'}`}>
      <span className="font-bold uppercase tracking-wider text-[10px] mr-2">Tied to</span>
      <span className="block sm:inline"><strong>Project:</strong> {project || 'not chosen'}</span>
      <span className="hidden sm:inline mx-2 opacity-50">|</span>
      <span className="block sm:inline"><strong>Source of funds:</strong> {source || 'not chosen'}</span>
    </div>
  );
};

// ───────────────────────────── receipts ─────────────────────────────

const ReceiptPicker: React.FC<{
  kept: ReceiptRef[]; files: File[]; disabled: boolean; onAdd(files: File[]): void; onRemoveFile(i: number): void; onRemoveKept(id: string): void;
}> = ({ kept, files, disabled, onAdd, onRemoveFile, onRemoveKept }) => {
  const [over, setOver] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const add = (list: FileList | null) => { if (list && list.length) onAdd(Array.from(list)); };
  const none = kept.length === 0 && files.length === 0;
  return (
    <div className={sectionCls}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h3 className="text-sm font-bold text-white flex items-center gap-1.5"><Paperclip className="w-4 h-4 text-blue-400" /> Receipts &amp; proof</h3>
        <div className="flex gap-2">
          <button type="button" disabled={disabled} className={smallBtn} onClick={() => pick.current?.click()}><Plus className="w-3.5 h-3.5" /> Choose files</button>
          <button type="button" disabled={disabled} className={smallBtn} onClick={() => cam.current?.click()}><Camera className="w-3.5 h-3.5" /> Take photo</button>
        </div>
      </div>
      <input ref={pick} type="file" multiple hidden accept="image/png,image/jpeg,image/webp,application/pdf" aria-label="Choose receipt files" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <input ref={cam} type="file" hidden accept="image/png,image/jpeg,image/webp" capture="environment" aria-label="Take a photo of the receipt" onChange={(e) => { add(e.target.files); e.target.value = ''; }} />
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); if (!disabled) add(e.dataTransfer.files); }}
        className={`rounded-lg border-2 border-dashed px-3 py-4 text-center text-xs ${over ? 'border-blue-400 bg-blue-950/30 text-blue-200' : 'border-slate-700 text-slate-400'}`}
      >
        Drop PDF, JPG, PNG or WEBP files here (max 12 MB each)
      </div>
      {none && <p className="text-xs text-amber-400">No receipt attached — you can add it later by editing</p>}
      {(kept.length > 0 || files.length > 0) && (
        <ul className="space-y-1.5">
          {kept.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200">
              <span className="flex items-center gap-1.5 min-w-0"><FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" /><span className="truncate">{r.name}</span><span className="text-slate-500 shrink-0">{fmtSize(r.size)} · saved</span></span>
              <button type="button" disabled={disabled} aria-label={`Remove ${r.name}`} className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer" onClick={() => onRemoveKept(r.id)}><X className="w-3.5 h-3.5" /></button>
            </li>
          ))}
          {files.map((f, i) => (
            <li key={fileKey(f)} className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 border border-blue-900/60 px-2.5 py-1.5 text-xs text-slate-200">
              <span className="flex items-center gap-1.5 min-w-0"><FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" /><span className="truncate">{f.name}</span><span className="text-slate-500 shrink-0">{fmtSize(f.size)} · will be saved</span></span>
              <button type="button" disabled={disabled} aria-label={`Remove ${f.name}`} className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer" onClick={() => onRemoveFile(i)}><X className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// ───────────────────────────── dedicated cheque documents picker ─────────────────────────────

const CHEQUE_DOC_SLOTS: { type: ReceiptDocType; label: string; desc: string; icon: string }[] = [
  { type: 'VOUCHER', label: 'Disbursement Voucher (DV)', desc: 'Itemized agency deductions (5% VAT, EWT, retention)', icon: '📄' },
  { type: 'BIR_2307', label: 'BIR Form 2307', desc: 'Certificate of Creditable Tax Withheld at Source', icon: '📋' },
  { type: 'CHEQUE_IMAGE', label: 'Cheque Image (Front & Back)', desc: 'Scanned copy or clear photo of the physical cheque', icon: '💳' },
  { type: 'SERVICE_INVOICE', label: 'Service Invoice / Billing', desc: 'Issued billing statement or official receipt', icon: '🧾' },
  { type: 'OTHER', label: 'Supporting Documents', desc: 'Notice of Award, Contract, Progress accomplishment report', icon: '📎' },
];

export const ChequeDocumentsPicker: React.FC<{
  kept: ReceiptRef[];
  files: File[];
  disabled?: boolean;
  onAdd(files: File[]): void;
  onRemoveFile(index: number): void;
  onRemoveKept(id: string): void;
}> = ({ kept, files, disabled, onAdd, onRemoveFile, onRemoveKept }) => {
  const fileInputs = useRef<Record<string, HTMLInputElement | null>>({});

  const handleSlotUpload = (docType: ReceiptDocType, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const tagged: File[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      // Attach docType metadata to the File object
      (f as unknown as { docType: ReceiptDocType }).docType = docType;
      tagged.push(f);
    }
    onAdd(tagged);
  };

  return (
    <div className={sectionCls} aria-label="Cheque and payment documents">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
            <FileCheck className="w-4 h-4 text-emerald-400" />
            Cheque &amp; Disbursement Documents (Voucher, 2307, Cheque Photo, Invoice)
          </label>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Attach official supporting files for full COA / BIR audit compliance.
          </p>
        </div>
        <span className="text-[11px] font-mono font-semibold text-slate-300 bg-slate-900 border border-slate-700/80 px-2 py-0.5 rounded-full">
          {kept.length + files.length} file{kept.length + files.length === 1 ? '' : 's'} attached
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
        {CHEQUE_DOC_SLOTS.map((slot) => {
          const slotKept = kept.filter((r) => r.docType === slot.type || (!r.docType && slot.type === 'OTHER'));
          const slotFiles = files.filter((f) => (f as unknown as { docType?: ReceiptDocType }).docType === slot.type || (!(f as unknown as { docType?: ReceiptDocType }).docType && slot.type === 'OTHER'));
          const count = slotKept.length + slotFiles.length;

          return (
            <div
              key={slot.type}
              className={`rounded-xl border p-3 flex flex-col justify-between transition ${
                count > 0
                  ? 'border-emerald-600/60 bg-emerald-950/20 shadow-sm'
                  : 'border-slate-800 bg-slate-900/40 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <span className="text-sm">{slot.icon}</span> {slot.label}
                  </span>
                  {count > 0 ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-900/70 text-emerald-300 border border-emerald-700/60">
                      ✓ {count} {count === 1 ? 'file' : 'files'}
                    </span>
                  ) : (
                    <span className="text-[10px] text-slate-500 font-mono">Optional</span>
                  )}
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5">{slot.desc}</p>
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <input
                  ref={(el) => { fileInputs.current[slot.type] = el; }}
                  type="file"
                  multiple
                  hidden
                  disabled={disabled}
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  aria-label={`Upload ${slot.label}`}
                  onChange={(e) => {
                    handleSlotUpload(slot.type, e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => fileInputs.current[slot.type]?.click()}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer transition ${
                    count > 0
                      ? 'border-emerald-700 bg-emerald-900/50 hover:bg-emerald-800/60 text-emerald-100'
                      : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200'
                  } ${disabled ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>{count > 0 ? `Upload more` : `Upload ${slot.label.split(' (')[0]}`}</span>
                </button>
              </div>

              {count > 0 && (
                <ul className="mt-2 space-y-1 border-t border-slate-800/80 pt-1.5">
                  {slotKept.map((r) => (
                    <li key={r.id} className="flex items-center justify-between gap-1 text-[11px] bg-slate-950/70 px-2 py-1 rounded border border-slate-800">
                      <span className="truncate text-slate-300" title={r.name}>{r.name}</span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onRemoveKept(r.id)}
                        className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                        title="Remove file"
                        aria-label={`Remove ${r.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                  {slotFiles.map((f) => {
                    const idx = files.indexOf(f);
                    return (
                      <li key={fileKey(f)} className="flex items-center justify-between gap-1 text-[11px] bg-blue-950/40 px-2 py-1 rounded border border-blue-900/50">
                        <span className="truncate text-blue-200" title={f.name}>{f.name} ({fmtSize(f.size)})</span>
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => onRemoveFile(idx)}
                          className="text-slate-500 hover:text-rose-400 p-0.5 cursor-pointer"
                          title="Remove file"
                          aria-label={`Remove ${f.name}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ───────────────────────────── save flow shared by both forms ─────────────────────────────

interface Built { errors: string[]; input?: EntryInput }

/** Receipt state + the one save routine: store files first, then create/update, surfacing every error. */
function useSaver(a: { tenantId: string; actor: Actor; id: string; existing?: LedgerEntry; onSaved(e: LedgerEntry): void; onClose(): void }) {
  const [kept, setKept] = useState<ReceiptRef[]>(a.existing?.receipts ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);
  const nextIndex = useRef(a.existing?.receipts.length ?? 0);

  const addFiles = (list: File[]) => {
    dirty.current = true;
    setFiles((prev) => {
      const seen = new Set(prev.map(fileKey));
      return [...prev, ...list.filter((f) => !seen.has(fileKey(f)))];
    });
  };
  const removeFile = (i: number) => { dirty.current = true; setFiles((p) => p.filter((_, k) => k !== i)); };
  const removeKept = (id: string) => { dirty.current = true; setKept((p) => p.filter((r) => r.id !== id)); };

  const save = async (build: () => Built) => {
    if (saving) return;
    const built = build();
    if (built.errors.length || !built.input) { setErrors(built.errors.length ? built.errors : ['Please check the form.']); return; }
    setSaving(true);
    setErrors([]);
    try {
      let receipts = kept;
      if (files.length) {
        const r = await storeReceipts(a.tenantId, a.id, files, nextIndex.current);
        if (!r.ok) { setErrors(r.errors); return; }
        nextIndex.current += files.length;
        receipts = [...kept, ...r.value];
        setKept(receipts); // stored: a retry after a validation error must not store them twice
        setFiles([]);
      }
      const input = { ...built.input, receipts } as EntryInput;
      const res = a.existing ? updateEntry(a.tenantId, a.id, input, a.actor, new Date(), a.existing.revision) : createEntry(input, a.tenantId, a.actor);
      if (!res.ok) { setErrors(res.errors); return; }
      dirty.current = false;
      a.onSaved(res.value);
      a.onClose();
    } catch (e) {
      setErrors([e instanceof Error ? e.message : 'Unexpected error while saving.']);
    } finally {
      setSaving(false);
    }
  };
  return { kept, files, errors, saving, dirty, addFiles, removeFile, removeKept, save };
}

const Shell: React.FC<{
  title: string; accent: 'emerald' | 'rose' | 'blue' | 'amber'; saving: boolean; errors: string[]; dirty: React.MutableRefObject<boolean>;
  onClose(): void; onSubmit(): void; submitLabel: string; footerLabel: string; footerValue: string; children: React.ReactNode;
}> = ({ title, accent, saving, errors, dirty, onClose, onSubmit, submitLabel, footerLabel, footerValue, children }) => {
  const dialog = useRef<HTMLDivElement>(null);
  const errBox = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const tryClose = () => {
    if (saving) return;
    if (dirty.current && !window.confirm('Discard the unsaved changes?')) return;
    onClose();
  };
  const tryCloseRef = useRef(tryClose);
  tryCloseRef.current = tryClose;
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') tryCloseRef.current(); };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => { dialog.current?.querySelector<HTMLElement>('select, input, textarea')?.focus(); }, []);
  useEffect(() => { if (errors.length) errBox.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [errors]);
  const tone = accent === 'emerald' ? 'text-emerald-300' : accent === 'blue' ? 'text-blue-300' : accent === 'amber' ? 'text-amber-300' : 'text-rose-300';
  return (
    <div
      className="fixed inset-0 z-200 bg-black/80 backdrop-blur-sm flex items-stretch sm:items-center justify-center sm:p-4 overflow-y-auto"
      onClick={(e) => { if (e.target === e.currentTarget) tryClose(); }}
    >
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="bg-slate-900 border border-slate-700 sm:rounded-2xl shadow-2xl w-full max-w-3xl flex flex-col max-h-dvh sm:max-h-[94vh]">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between shrink-0">
          <h2 id={titleId} className={`text-base font-bold ${tone}`}>{title}</h2>
          <button type="button" onClick={tryClose} aria-label="Close" className="p-1.5 text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <form className="flex flex-col min-h-0 flex-1" noValidate
          onChange={() => { dirty.current = true; }}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault(); }}
          onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
          <div className="p-3 sm:p-4 space-y-4 overflow-y-auto flex-1">
            {errors.length > 0 && (
              <div ref={errBox} role="alert" className="rounded-xl border border-rose-700 bg-rose-950/60 p-3 text-xs text-rose-200">
                <p className="font-bold mb-1">Not saved — please fix:</p>
                <ul className="list-disc pl-4 space-y-0.5">{errors.map((er, i) => <li key={i}>{er}</li>)}</ul>
              </div>
            )}
            {children}
          </div>
          <div className="px-4 py-3 border-t border-slate-800 bg-slate-950 flex items-center justify-between gap-3 flex-wrap shrink-0">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">{footerLabel}</p>
              <p className={`text-xl font-black font-mono ${tone}`}>{footerValue}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={tryClose} disabled={saving} className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 text-sm font-semibold hover:bg-slate-800 cursor-pointer disabled:opacity-50">Cancel</button>
              <button type="submit" disabled={saving} className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold cursor-pointer disabled:opacity-60">{saving ? 'Saving…' : submitLabel}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

// ───────────────────────────── expense ─────────────────────────────

interface LineDraft {
  id: string;
  description: string;
  qty: string;
  unit: string;
  brand: string;
  model: string;
  serialNo: string;
  macAddress: string;
  firmware: string;
  notes: string;
  tagToInventory: boolean;
  warehouse: string;
  inventoryCategory: 'IT_EQUIPMENT' | 'CONSTRUCTION_MATERIALS' | 'TOOLS_EQUIPMENT' | 'OFFICE_EQUIPMENT' | 'SUPPLIES_CONSUMABLES' | 'OTHER';
  itemPhoto: string;
  open: boolean;
}
const blankLine = (): LineDraft => ({
  id: newId(),
  description: '',
  qty: '1',
  unit: '',
  brand: '',
  model: '',
  serialNo: '',
  macAddress: '',
  firmware: '',
  notes: '',
  tagToInventory: false,
  warehouse: '',
  inventoryCategory: 'IT_EQUIPMENT',
  itemPhoto: '',
  open: false,
});
const isBlankLine = (l: LineDraft) =>
  !(l.description.trim() || l.unit.trim() || l.brand.trim() || l.model.trim() || l.serialNo.trim() || l.macAddress.trim() || l.firmware.trim() || l.notes.trim() || l.tagToInventory || l.itemPhoto) &&
  (l.qty.trim() === '' || l.qty.trim() === '1');

function parseLines(drafts: LineDraft[]): { lines: ExpenseLine[]; errors: string[] } {
  const lines: ExpenseLine[] = [];
  const errors: string[] = [];
  drafts.forEach((d, i) => {
    if (isBlankLine(d)) return;
    const n = i + 1;
    const before = errors.length;
    if (!d.description.trim()) errors.push(`Item ${n}: description is required.`);
    const q = parseQty(d.qty);
    const u = parsePesos(d.unit);
    if (q === null) errors.push(`Item ${n}: quantity must be above 0 with at most 3 decimals.`);
    if (u === null) errors.push(`Item ${n}: unit price must be an amount with at most 2 decimals.`);
    if (q === null || u === null) return;
    const t = lineTotal(q, u);
    if (t === null) errors.push(`Item ${n}: quantity × unit price is too large.`);
    if (t === null || errors.length > before) return;
    lines.push({
      id: d.id,
      description: d.description.trim(),
      qtyMilli: q,
      unitCents: u,
      totalCents: t,
      brand: d.brand.trim() || undefined,
      model: d.model.trim() || undefined,
      serialNo: d.serialNo.trim() || undefined,
      macAddress: d.macAddress.trim() || undefined,
      firmware: d.firmware.trim() || undefined,
      notes: d.notes.trim() || undefined,
      tagToInventory: Boolean(d.tagToInventory),
      warehouse: d.warehouse || (d.tagToInventory ? 'Warehouse 1' : undefined),
      inventoryCategory: d.inventoryCategory || (d.tagToInventory ? 'IT_EQUIPMENT' : undefined),
      itemPhoto: d.itemPhoto || undefined,
    });
  });
  return { lines, errors };
}

const LineRow: React.FC<{ index: number; d: LineDraft; onChange(p: Partial<LineDraft>): void; onRemove(): void; tenantId?: string }> = ({ index, d, onChange, onRemove, tenantId = '' }) => {
  const base = useId();
  const q = parseQty(d.qty);
  const u = parsePesos(d.unit);
  const total = q !== null && u !== null ? lineTotal(q, u) : null;
  const n = index + 1;
  const mini = 'block text-[10px] font-semibold text-slate-400 mb-0.5';
  const bad = (v: string, ok: boolean) => (v.trim() !== '' && !ok ? 'border-rose-500' : '');
  const [compressing, setCompressing] = useState(false);
  const availableWarehouses = React.useMemo(() => listWarehouses(tenantId), [tenantId]);
  const [isTypingNewWh, setIsTypingNewWh] = useState(false);

  const handlePhotoUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const file = fileList[0];
    setCompressing(true);
    try {
      const prepared = await prepareUpload(file);
      onChange({ itemPhoto: prepared.dataUrl });
    } catch (e) {
      console.error('Failed to compress line item photo', e);
    } finally {
      setCompressing(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2.5 space-y-2">
      <div className="grid grid-cols-12 gap-2 items-end">
        <div className="col-span-12 sm:col-span-5">
          <label htmlFor={`${base}-d`} className={mini}>Item {n} — what was bought</label>
          <input id={`${base}-d`} className={inputCls} value={d.description} onChange={(e) => onChange({ description: e.target.value })} />
        </div>
        <div className="col-span-4 sm:col-span-2">
          <label htmlFor={`${base}-q`} className={mini}>Qty</label>
          <input id={`${base}-q`} inputMode="decimal" className={`${inputCls} text-right font-mono ${bad(d.qty, q !== null)}`} value={d.qty} onChange={(e) => onChange({ qty: e.target.value })} />
        </div>
        <div className="col-span-5 sm:col-span-3">
          <label htmlFor={`${base}-u`} className={mini}>Unit price (₱)</label>
          <input
            id={`${base}-u`}
            inputMode="decimal"
            placeholder="0.00"
            className={`${inputCls} text-right font-mono ${bad(d.unit, u !== null && !d.unit.endsWith('.'))}`}
            value={d.unit}
            onChange={(e) => onChange({ unit: formatMoneyString(e.target.value) })}
            onBlur={() => d.unit && onChange({ unit: formatMoneyOnBlur(d.unit) })}
          />
        </div>
        <div className="col-span-3 sm:col-span-2 text-right">
          <span className={mini}>Line total</span>
          <p className="py-2 text-sm font-mono font-bold text-slate-100" aria-live="polite">{total === null ? '—' : formatPesos(total)}</p>
        </div>
      </div>

      <div className="flex items-center justify-between flex-wrap gap-2">
        <button type="button" className={smallBtn} aria-expanded={d.open} onClick={() => onChange({ open: !d.open })}>
          {d.open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          <span>Technical specs &amp; Inventory tracking</span>
          {d.tagToInventory && (
            <span className="ml-1.5 px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-950 text-amber-300 border border-amber-600/50">
              📦 {d.warehouse}
            </span>
          )}
        </button>

        <label className="flex items-center gap-1.5 text-xs font-semibold text-amber-300 cursor-pointer bg-amber-950/40 px-2 py-1 rounded-md border border-amber-800/50 hover:bg-amber-950/70">
          <input
            type="checkbox"
            checked={d.tagToInventory}
            onChange={(e) => onChange({ tagToInventory: e.target.checked, open: e.target.checked ? true : d.open })}
            className="rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-amber-500"
          />
          <Boxes className="w-3.5 h-3.5 text-amber-400" />
          <span>Tag to Inventory System</span>
        </label>

        <button type="button" className="p-1.5 text-slate-400 hover:text-rose-300 cursor-pointer" aria-label={`Remove item ${n}`} onClick={onRemove}>
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      {d.open && (
        <div className="space-y-2.5 pt-1 border-t border-slate-800/80 animate-fadeIn">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div>
              <label htmlFor={`${base}-brand`} className={mini}>Brand</label>
              <input id={`${base}-brand`} className={inputCls} placeholder="e.g. Hikvision / Dahua" value={d.brand} onChange={(e) => onChange({ brand: e.target.value })} spellCheck={false} />
            </div>
            <div>
              <label htmlFor={`${base}-model`} className={mini}>Model</label>
              <input id={`${base}-model`} className={inputCls} placeholder="e.g. DS-2CD2143G2-I" value={d.model} onChange={(e) => onChange({ model: e.target.value })} spellCheck={false} />
            </div>
            <div>
              <label htmlFor={`${base}-serial`} className={mini}>Serial Number</label>
              <input id={`${base}-serial`} className={inputCls} placeholder="e.g. SN-882947192" value={d.serialNo} onChange={(e) => onChange({ serialNo: e.target.value })} spellCheck={false} />
            </div>
            <div>
              <label htmlFor={`${base}-mac`} className={mini}>MAC Address</label>
              <input id={`${base}-mac`} className={inputCls} placeholder="e.g. 00:1A:2B:3C:4D:5E" value={d.macAddress} onChange={(e) => onChange({ macAddress: e.target.value })} spellCheck={false} />
            </div>
            <div>
              <label htmlFor={`${base}-firmware`} className={mini}>Firmware Version</label>
              <input id={`${base}-firmware`} className={inputCls} placeholder="e.g. v5.7.1 build 2209" value={d.firmware} onChange={(e) => onChange({ firmware: e.target.value })} spellCheck={false} />
            </div>
            <div className="col-span-1 sm:col-span-3">
              <label htmlFor={`${base}-notes`} className={mini}>Item Notes / Specs</label>
              <input id={`${base}-notes`} className={inputCls} placeholder="e.g. 4MP WDR Fixed Dome Network Camera" value={d.notes} onChange={(e) => onChange({ notes: e.target.value })} />
            </div>
          </div>

          {/* Inventory Warehouse Allocation & Compressed Picture Upload */}
          {d.tagToInventory && (
            <div className="p-2.5 rounded-lg bg-amber-950/20 border border-amber-700/50 grid grid-cols-1 sm:grid-cols-3 gap-2 items-center">
              <div>
                <label className={mini}>Storage Location / Warehouse</label>
                {!isTypingNewWh ? (
                  <select
                    value={d.warehouse || (availableWarehouses[0]?.name ?? '')}
                    onChange={(e) => {
                      if (e.target.value === '__NEW__') {
                        setIsTypingNewWh(true);
                        onChange({ warehouse: '' });
                      } else {
                        onChange({ warehouse: e.target.value });
                      }
                    }}
                    className={inputCls}
                  >
                    {availableWarehouses.map((w) => (
                      <option key={w.id} value={w.name}>
                        {w.name} {w.location ? `(${w.location})` : ''}
                      </option>
                    ))}
                    <option value="Direct Site Delivery">Direct Site Delivery (Project)</option>
                    <option value="__NEW__">+ Add / Type New Warehouse...</option>
                  </select>
                ) : (
                  <div className="space-y-1">
                    <input
                      type="text"
                      className={inputCls}
                      placeholder="Type warehouse name (e.g. Main Yard)"
                      value={d.warehouse}
                      onChange={(e) => onChange({ warehouse: e.target.value })}
                      autoFocus
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      onClick={() => setIsTypingNewWh(false)}
                      className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer underline"
                    >
                      ← Pick from existing warehouses
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className={mini}>Inventory Category</label>
                <select
                  value={d.inventoryCategory}
                  onChange={(e) => onChange({ inventoryCategory: e.target.value as any })}
                  className={inputCls}
                >
                  <option value="IT_EQUIPMENT">IT Equipment (CCTV, Switches, Servers)</option>
                  <option value="CONSTRUCTION_MATERIALS">Construction Materials</option>
                  <option value="TOOLS_EQUIPMENT">Tools &amp; Heavy Equipment</option>
                  <option value="OFFICE_EQUIPMENT">Office Equipment</option>
                  <option value="SUPPLIES_CONSUMABLES">Supplies &amp; Consumables</option>
                  <option value="OTHER">Other Assets</option>
                </select>
              </div>

              <div>
                <label className={mini}>Item Picture (Auto-Compressed)</label>
                <div className="flex items-center gap-2">
                  <label className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold cursor-pointer flex items-center gap-1.5 transition">
                    <Camera className="w-3.5 h-3.5 text-blue-400" />
                    <span>{compressing ? 'Compressing...' : d.itemPhoto ? 'Replace Photo' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={(e) => handlePhotoUpload(e.target.files)}
                      disabled={compressing}
                    />
                  </label>
                  {d.itemPhoto && (
                    <div className="relative group">
                      <img src={d.itemPhoto} alt="Item thumbnail" className="w-8 h-8 rounded object-cover border border-slate-700" />
                      <button
                        type="button"
                        onClick={() => onChange({ itemPhoto: '' })}
                        className="absolute -top-1 -right-1 p-0.5 bg-rose-600 rounded-full text-white text-[9px] hover:bg-rose-500"
                        title="Remove photo"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ALL_PHILIPPINE_BANKS = [
  'Land Bank of the Philippines (LBP)',
  'Development Bank of the Philippines (DBP)',
  'Al-Amanah Islamic Investment Bank of the Philippines (Amanah Bank)',
  'Overseas Filipino Bank (OFBank)',
  'BDO Unibank',
  'Bank of the Philippine Islands (BPI)',
  'Metropolitan Bank & Trust Company (Metrobank)',
  'China Banking Corporation (China Bank)',
  'Rizal Commercial Banking Corporation (RCBC)',
  'Security Bank Corporation',
  'Union Bank of the Philippines (UnionBank)',
  'Philippine National Bank (PNB)',
  'EastWest Banking Corporation (EastWest Bank)',
  'Asia United Bank (AUB)',
  'Bank of Commerce (BankCom)',
  'Philippine Bank of Communications (PBCom)',
  'Philippine Trust Company (Philtrust Bank)',
  'Robinsons Bank Corporation',
  'Maybank Philippines',
  'CTBC Bank (Philippines)',
  'CIMB Bank Philippines',
  'Standard Chartered Bank Philippines',
  'HSBC Philippines',
  'Philippine Savings Bank (PSBank)',
  'BDO Network Bank',
  'BPI Direct BanKo',
  'City Savings Bank',
  'China Bank Savings',
  'Sterling Bank of Asia',
  'Producers Savings Bank',
  'Philippine Business Bank (PBB)',
  'UCPB Savings Bank',
  'Wealth Development Bank',
];

export const COMMON_BANKS = ALL_PHILIPPINE_BANKS;

const PAY_OPTIONS = Object.entries(PAY_METHOD_LABEL) as [PayMethod, string][];

export const ExpenseFormModal: React.FC<FormCommon & {
  existing?: ExpenseEntry;
  suppliers: string[];
  cheques: ChequeOption[];
  bankAccounts?: CompanyBankAccount[];
}> = ({
  tenantId, actor, projects, defaultProjectId, existing, suppliers, cheques, bankAccounts = [], onClose, onSaved,
}) => {
  const [id] = useState(() => existing?.id ?? newId());
  const s = useSaver({ tenantId, actor, id, existing, onSaved, onClose });
  const [projectId, setProjectId] = useState(() => startProject(projects, defaultProjectId, existing, true));
  const [date, setDate] = useState(existing?.date ?? todayStr());
  const [supplier, setSupplier] = useState(existing?.supplier ?? '');
  const [supplierTin, setSupplierTin] = useState(existing?.supplierTin ?? '');
  const [receiptNo, setReceiptNo] = useState(existing?.receiptNo ?? '');
  const [category, setCategory] = useState<ExpenseCategory>(existing?.category ?? 'MATERIALS');
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>(() => getCustomCategories(tenantId));
  const [overrides, setOverrides] = useState<Record<string, string>>(() => getCategoryOverrides(tenantId));
  const [showManageCategories, setShowManageCategories] = useState(false);
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatError, setNewCatError] = useState('');
  const [showEditCurrentCat, setShowEditCurrentCat] = useState(false);
  const [editCatName, setEditCatName] = useState('');
  const [editCatError, setEditCatError] = useState('');
  const [confirmDeleteCurrent, setConfirmDeleteCurrent] = useState(false);

  useEffect(() => {
    const handler = () => {
      setCustomCategories(getCustomCategories(tenantId));
      setOverrides(getCategoryOverrides(tenantId));
    };
    window.addEventListener('bidocs:categories_updated', handler);
    return () => window.removeEventListener('bidocs:categories_updated', handler);
  }, [tenantId]);

  const handleAddCategory = () => {
    const trimmed = newCatName.trim();
    if (!trimmed) {
      setNewCatError('Please enter a category name.');
      return;
    }
    const created = saveCustomCategory(tenantId, trimmed, actor?.name);
    if (created) {
      setCustomCategories(getCustomCategories(tenantId));
      setCategory(created.id);
      setNewCatName('');
      setNewCatError('');
      setShowAddCategory(false);
    }
  };

  const handleStartEditCurrent = () => {
    const currentLbl = customCategories.find((c) => c.id === category)?.label || overrides[category] || CATEGORY_LABEL[category] || category;
    setEditCatName(currentLbl);
    setEditCatError('');
    setShowEditCurrentCat(true);
    setShowAddCategory(false);
    setConfirmDeleteCurrent(false);
  };

  const handleSaveEditCurrent = () => {
    const trimmed = editCatName.trim();
    if (!trimmed) {
      setEditCatError('Category label cannot be empty.');
      return;
    }
    const isCustom = customCategories.some((c) => c.id === category);
    if (isCustom) {
      updateCustomCategory(tenantId, category, trimmed, actor?.name);
    } else {
      saveCategoryOverride(tenantId, category, trimmed, actor?.name);
    }
    setCustomCategories(getCustomCategories(tenantId));
    setOverrides(getCategoryOverrides(tenantId));
    setShowEditCurrentCat(false);
    setEditCatName('');
  };

  const handleDeleteCurrent = () => {
    const isCustom = customCategories.some((c) => c.id === category);
    if (isCustom) {
      deleteCustomCategory(tenantId, category, actor?.name);
      setCustomCategories(getCustomCategories(tenantId));
      setCategory('MATERIALS');
      setConfirmDeleteCurrent(false);
    }
  };
  const [description, setDescription] = useState(existing?.description ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() => (existing?.lines ?? []).map((l) => ({
    id: l.id,
    description: l.description,
    qty: qtyToInput(l.qtyMilli),
    unit: centavosToInput(l.unitCents),
    brand: l.brand ?? '',
    model: l.model ?? '',
    serialNo: l.serialNo ?? '',
    macAddress: l.macAddress ?? '',
    firmware: l.firmware ?? '',
    notes: l.notes ?? '',
    tagToInventory: l.tagToInventory ?? false,
    warehouse: (l.warehouse as any) || 'Warehouse 1',
    inventoryCategory: (l.inventoryCategory as any) || 'IT_EQUIPMENT',
    itemPhoto: l.itemPhoto ?? '',
    open: Boolean(l.brand || l.model || l.serialNo || l.macAddress || l.firmware || l.notes || l.tagToInventory || l.itemPhoto),
  })));
  const nz = (c?: number) => (c ? centavosToInput(c) : '');
  const [delivery, setDelivery] = useState(nz(existing?.deliveryCents));
  const [vat, setVat] = useState(nz(existing?.vatCents));
  const [vatIncluded, setVatIncluded] = useState(existing && existing.lines.length > 0 ? existing.vatIncluded : true);
  const [discount, setDiscount] = useState(nz(existing?.discountCents));
  const [amount, setAmount] = useState(existing && existing.lines.length === 0 ? centavosToInput(existing.amountCents) : '');
  const [paymentMethod, setPaymentMethod] = useState<PayMethod>(existing?.paymentMethod ?? 'CASH');
  const [bankName, setBankName] = useState(existing?.bankName ?? '');
  const [referenceNo, setReferenceNo] = useState(existing?.referenceNo ?? '');
  const [fundingSource, setFundingSource] = useState<FundingSource>(existing?.fundingSource ?? 'COMPANY_CASH');
  const [fundingDetail, setFundingDetail] = useState(existing?.fundingDetail ?? '');
  const [fundedBy, setFundedBy] = useState(existing?.fundedByIncomeId ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');

  const opts = projectOptions(projects, projectId, existing, true);
  const hasItems = lines.some((l) => !isBlankLine(l));
  const parsed = parseLines(lines);
  const calc = () => {
    const errs: string[] = [];
    const part = (v: string, label: string) => {
      if (!v.trim()) return 0;
      const c = parsePesos(v);
      if (c === null) errs.push(`${label} is not a valid amount (max 2 decimals).`);
      return c ?? 0;
    };
    let amountCents = 0;
    let deliveryCents = 0, discountCents = 0;
    const vatCents = part(vat, 'VAT');
    if (hasItems) {
      errs.push(...parsed.errors);
      deliveryCents = part(delivery, 'Delivery');
      discountCents = part(discount, 'Discount');
      if (!errs.length) {
        const t = expenseComputedTotal({ lines: parsed.lines, deliveryCents, vatCents, vatIncluded, discountCents });
        if (t === null) errs.push('Items, delivery, VAT and discount give an invalid total (is the discount larger than the total?).');
        else amountCents = t;
      }
    } else {
      const v = parsePesos(amount);
      if (v === null) errs.push('Enter the amount paid (up to 2 decimals).');
      else amountCents = v;
    }
    if (errs.length === 0 && vatCents > amountCents) errs.push('VAT cannot be more than the total paid.');
    return { errs, amountCents, deliveryCents, vatCents, discountCents };
  };
  const live = calc();
  const totalOk = live.errs.length === 0 && live.amountCents > 0;
  const subtotal = hasItems && parsed.errors.length === 0 ? sumCentavos(parsed.lines.map((l) => l.totalCents)) : null;

  // VAT helpers: the amount the 12% is worked out from (items + delivery − discount, or the typed amount)
  const deliveryC = delivery.trim() ? parsePesos(delivery) : 0;
  const discountC = discount.trim() ? parsePesos(discount) : 0;
  const basis: number | null = (() => {
    if (hasItems) {
      if (subtotal === null || deliveryC === null || discountC === null) return null;
      const b = (sumCentavos([subtotal, deliveryC]) ?? 0) - discountC;
      return b > 0 ? b : null;
    }
    const a = parsePesos(amount);
    return a !== null && a > 0 ? a : null;
  })();
  const vatOnTopMode = hasItems && !vatIncluded;
  const computeVat = () => {
    if (basis === null) return;
    const v = vatOnTopMode ? vatOnTop(basis) : vatInside(basis);
    if (v !== null) setVat(centavosToInput(v));
  };
  const vatNow = vat.trim() === '' ? 0 : parsePesos(vat);
  const showVatSummary = totalOk && vatNow !== null && vatNow <= live.amountCents;
  const vatNeedsPaper = vatNow !== null && vatNow > 0 && (!supplierTin.trim() || !receiptNo.trim());

  const needsBank = paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE';
  const needsRef = needsBank || paymentMethod === 'E_WALLET';
  const refLabel = paymentMethod === 'CHEQUE' ? 'Cheque number' : paymentMethod === 'BANK_TRANSFER' ? 'Transfer reference no.' : 'E-wallet reference no.';
  const detailLabel = ({
    COMPANY_BANK: 'Which company bank account paid for this',
    COMPANY_EWALLET: 'Which company e-wallet account paid for this (e.g. GCash / Maya)',
    OWNER_ADVANCE: 'Whose personal funds (will be repaid to them)',
    LOAN: 'Which loan / credit line',
    OTHER: 'Specify the funding source',
  } as Record<string, string>)[fundingSource];
  const fromCheque = fundingSource === 'PROJECT_PROCEEDS';
  const chosenCheque = cheques.find((c) => c.id === fundedBy);
  const sameProject = cheques.filter((c) => c.projectId === projectId);
  const otherProject = cheques.filter((c) => c.projectId !== projectId);
  // editing: this entry's own earlier amount is already counted as "used" on its cheque, so give it back
  const chequeLeft = chosenCheque ? chosenCheque.remainingCents + (existing && existing.fundedByIncomeId === chosenCheque.id ? existing.amountCents : 0) : null;
  const overspend = chequeLeft !== null && totalOk && live.amountCents > chequeLeft;
  const chequeText = (c: ChequeOption) => `${c.label} · left ${formatPesos(c.remainingCents)}`;
  const sourceOk = fromCheque ? !!chosenCheque : !detailLabel || fundingDetail.trim() !== '';
  const sourceText = `${FUNDING_LABEL[fundingSource]}${fromCheque ? (chosenCheque ? ` — ${chosenCheque.label}` : '') : fundingDetail.trim() ? ` — ${fundingDetail.trim()}` : ''}`;

  const build = (): Built => {
    const c = calc();
    const opt = opts.find((o) => o.id === projectId);
    const input = {
      id, kind: 'EXPENSE', projectId, projectRef: opt?.ref, projectTitle: opt?.title, date, supplier, supplierTin, receiptNo, category, description,
      lines: hasItems ? parsed.lines : [], deliveryCents: c.deliveryCents, vatCents: c.vatCents, vatIncluded: hasItems ? vatIncluded : true, discountCents: c.discountCents, amountCents: c.amountCents,
      paymentMethod, bankName: needsBank ? bankName : undefined, referenceNo: needsRef ? referenceNo : undefined, fundingSource,
      fundingDetail: detailLabel ? fundingDetail : undefined, fundedByIncomeId: fromCheque ? fundedBy || undefined : undefined, notes, receipts: [],
    } as EntryInput;
    if (c.errs.length === 0) return { errors: [], input };
    // unparsable amounts: also list the other missing fields now, minus complaints caused only by the placeholder amounts
    const rest = validateEntry(input).filter((m) => !/Amount must be greater|does not equal|line total|^Item \d+:/.test(m));
    return { errors: [...c.errs, ...rest] };
  };

  return (
    <Shell title={existing ? 'Edit expense' : 'Record expense'} accent="rose" saving={s.saving} errors={s.errors} dirty={s.dirty} onClose={onClose}
      onSubmit={() => void s.save(build)} submitLabel={existing ? 'Save changes' : 'Save expense'} footerLabel="Total paid" footerValue={totalOk ? formatPesos(live.amountCents) : '—'}>
      <TiedTo project={opts.find((o) => o.id === projectId)?.label} source={sourceOk ? sourceText : undefined} sourceOk={sourceOk} />
      <datalist id={`${id}-suppliers`}>{suppliers.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id={`${id}-expense-banks`}>
        {bankAccounts.map((b) => <option key={b.bankName} value={b.bankName} />)}
        {COMMON_BANKS.map((b) => <option key={b} value={b} />)}
      </datalist>
      <datalist id={`${id}-company-banks`}>
        {bankAccounts.map((b) => <option key={b.label} value={b.label} />)}
        {COMMON_BANKS.map((b) => <option key={b} value={b} />)}
      </datalist>

      {/* 1st Step: Project or Operational / Misc Expense */}
      <section className={`${sectionCls} space-y-3`} aria-label="Project selection">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-5 h-5 rounded-full bg-blue-600/30 text-blue-400 text-xs font-bold flex items-center justify-center">1</span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Expense Classification &amp; Project Assignment</h3>
          </div>
          <span className="text-[10px] uppercase font-bold text-slate-400">
            {projectId === GENERAL_PROJECT ? '🏢 Company Overhead' : '💼 Bidding Project'}
          </span>
        </div>

        {/* Quick Segmented Toggle: Operational vs Project Expense */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 bg-slate-950 rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => setProjectId(GENERAL_PROJECT)}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer ${
              projectId === GENERAL_PROJECT
                ? 'bg-blue-600 text-white shadow-sm ring-1 ring-blue-400'
                : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>🏢 Operational Expense (Company-Wide)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (projectId === GENERAL_PROJECT) {
                const firstProj = opts.find((o) => o.id !== GENERAL_PROJECT);
                setProjectId(firstProj ? firstProj.id : '');
              }
            }}
            className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer ${
              projectId !== GENERAL_PROJECT
                ? 'bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-400'
                : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>💼 Project Expense (Specific Bid Project)</span>
          </button>
        </div>

        {projectId !== GENERAL_PROJECT ? (
          <div className="space-y-1">
            <label className={labelCls}>Select Bid Project to charge expense to</label>
            <ProjectSelect
              value={projectId}
              onChange={setProjectId}
              options={opts.filter((o) => o.id !== GENERAL_PROJECT)}
              hint="All procurement materials, equipment, site labor, and subcon expenses will be logged directly to this project's cost ledger and COGS."
            />
          </div>
        ) : (
          <div className="p-2.5 rounded-lg bg-blue-950/30 border border-blue-800/50 text-[11px] text-blue-300 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
            <span>Tagged as <strong>Company-Wide Operational Expense</strong> (office utilities, rent, general tools, licenses, permits, legal, administrative).</span>
          </div>
        )}
      </section>

      {/* 2nd Step: Where did the fund come from? */}
      <section className={`${sectionCls} space-y-3`} aria-label="Funding source">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-emerald-600/30 text-emerald-400 text-xs font-bold flex items-center justify-center">2</span>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Where did the fund come from? (Funding Source &amp; Payment)</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <SelectField
            label="Funding source (whose money paid for it)"
            value={fundingSource}
            onChange={(v) => {
              const fs = v as FundingSource;
              setFundingSource(fs);
              if (fs !== 'PROJECT_PROCEEDS') setFundedBy('');
              if (fs === 'COMPANY_CASH') setPaymentMethod('CASH');
              else if (fs === 'COMPANY_EWALLET') setPaymentMethod('E_WALLET');
              else if (fs === 'COMPANY_BANK') setPaymentMethod('BANK_TRANSFER');
            }}
            options={Object.entries(FUNDING_LABEL)}
            required
          />
          <SelectField
            label="How did you pay"
            value={paymentMethod}
            onChange={(v) => {
              const pm = v as PayMethod;
              setPaymentMethod(pm);
              if (pm === 'E_WALLET' && (fundingSource === 'COMPANY_CASH' || fundingSource === 'COMPANY_BANK')) {
                setFundingSource('COMPANY_EWALLET');
              } else if (pm === 'BANK_TRANSFER' && (fundingSource === 'COMPANY_CASH' || fundingSource === 'COMPANY_EWALLET')) {
                setFundingSource('COMPANY_BANK');
              } else if (pm === 'CASH' && (fundingSource === 'COMPANY_BANK' || fundingSource === 'COMPANY_EWALLET')) {
                setFundingSource('COMPANY_CASH');
              }
            }}
            options={PAY_OPTIONS}
            required
          />
          {needsBank && (
            <TextField
              label={fundingSource === 'COMPANY_EWALLET' ? 'E-Wallet Provider' : 'Bank used'}
              value={bankName}
              onChange={setBankName}
              list={fundingSource === 'COMPANY_EWALLET' ? undefined : `${id}-expense-banks`}
              placeholder={fundingSource === 'COMPANY_EWALLET' ? 'e.g. GCash, Maya, GrabPay' : 'e.g. BDO Unibank'}
              required
            />
          )}
          {needsRef && (
            <TextField
              label={
                fundingSource === 'COMPANY_EWALLET' || paymentMethod === 'E_WALLET'
                  ? `${bankName || 'E-Wallet'} Reference No. / Transaction ID`
                  : refLabel
              }
              value={referenceNo}
              onChange={setReferenceNo}
              placeholder={fundingSource === 'COMPANY_EWALLET' ? 'e.g. GCash Ref # 10023456789' : undefined}
              required
            />
          )}
          {detailLabel && (
            <div className="sm:col-span-2 space-y-2">
              <TextField
                label={
                  fundingSource === 'COMPANY_EWALLET'
                    ? 'Specific Company E-Wallet (Provider, Mobile Number & Account Name)'
                    : detailLabel
                }
                value={fundingDetail}
                onChange={setFundingDetail}
                list={`${id}-company-banks`}
                placeholder={fundingSource === 'COMPANY_EWALLET' ? 'e.g. GCash — Mobile # 0917-123-4567 (Company Purchasing)' : undefined}
                required
              />

              {/* Specific E-Wallet Quick Selection */}
              {fundingSource === 'COMPANY_EWALLET' && (
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                  <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-blue-400" /> Choose Specific Registered E-Wallet:
                  </span>
                  {bankAccounts.filter((b) => b.type === 'E_WALLET' || /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay|seabank|gotyme/i.test(b.bankName || b.label)).length === 0 ? (
                    <p className="text-[11px] text-amber-300">
                      No e-wallet registered yet. You can type your specific e-wallet details above, or use "Add Balance" to register an e-wallet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {bankAccounts
                        .filter((b) => b.type === 'E_WALLET' || /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay|seabank|gotyme/i.test(b.bankName || b.label))
                        .map((b) => (
                          <button
                            key={b.label}
                            type="button"
                            onClick={() => {
                              setFundingDetail(b.label);
                              setBankName(b.provider || b.bankName || 'GCash');
                            }}
                            className={`p-2 rounded-xl text-left border transition cursor-pointer flex items-center gap-2 ${
                              fundingDetail === b.label
                                ? 'border-blue-500 bg-blue-950/70 text-white ring-1 ring-blue-500'
                                : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white'
                            }`}
                          >
                            <span className="text-base">📱</span>
                            <div className="min-w-0 flex-1">
                              <strong className="block text-xs font-bold truncate text-white">{b.provider || b.bankName}</strong>
                              <span className="block text-[11px] font-mono text-emerald-400 truncate">{b.accountNumber}</span>
                            </div>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Specific Bank Account Quick Selection */}
              {fundingSource === 'COMPANY_BANK' && bankAccounts.filter((b) => b.type !== 'E_WALLET' && !/gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay|seabank|gotyme/i.test(b.bankName || b.label)).length > 0 && (
                <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2">
                  <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-blue-400" /> Choose Specific Company Bank Account:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {bankAccounts
                      .filter((b) => b.type !== 'E_WALLET' && !/gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay|seabank|gotyme/i.test(b.bankName || b.label))
                      .map((b) => (
                        <button
                          key={b.label}
                          type="button"
                          onClick={() => {
                            setFundingDetail(b.label);
                            setBankName(b.bankName);
                          }}
                          className={`p-2 rounded-xl text-left border transition cursor-pointer flex items-center gap-2 ${
                            fundingDetail === b.label
                              ? 'border-blue-500 bg-blue-950/70 text-white ring-1 ring-blue-500'
                              : 'border-slate-800 bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`}
                        >
                          <span className="text-base">🏦</span>
                          <div className="min-w-0 flex-1">
                            <strong className="block text-xs font-bold truncate text-white">{b.bankName}</strong>
                            <span className="block text-[11px] font-mono text-blue-300 truncate">{b.accountNumber}</span>
                          </div>
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
          {fromCheque && (
            <Field label="Which cheque paid for this" required className="sm:col-span-2">
              {(fid) => cheques.length === 0 ? (
                <p id={fid} className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-300">No cheque recorded yet — record the cheque first, or choose another funding source.</p>
              ) : (
                <select id={fid} aria-required className={inputCls} value={fundedBy} onChange={(e) => setFundedBy(e.target.value)}>
                  <option value="" disabled>— Choose the cheque —</option>
                  {sameProject.map((c) => <option key={c.id} value={c.id}>{chequeText(c)}</option>)}
                  {otherProject.length > 0 && <optgroup label="Other projects' cheques">{otherProject.map((c) => <option key={c.id} value={c.id}>{chequeText(c)}</option>)}</optgroup>}
                </select>
              )}
            </Field>
          )}
          {fromCheque && overspend && chequeLeft !== null && (
            <p role="alert" className="sm:col-span-2 rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-300">
              This expense ({formatPesos(live.amountCents)}) is more than what is left on that cheque ({formatPesos(chequeLeft)}).
            </p>
          )}
        </div>
      </section>

      {/* 3rd Step: Details of Expenses */}
      <section className={`${sectionCls} space-y-3`} aria-label="Details of expenses">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-full bg-purple-600/30 text-purple-400 text-xs font-bold flex items-center justify-center">3</span>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Details of Expenses</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TextField label="Date paid" type="date" max={todayStr()} value={date} onChange={setDate} required />
          <div>
            <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
              <label htmlFor={`${id}-category`} className={labelCls}>Category <span className="text-rose-400">*</span></label>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddCategory((v) => !v);
                    setShowEditCurrentCat(false);
                    setConfirmDeleteCurrent(false);
                    setNewCatError('');
                  }}
                  className="text-[11px] px-2 py-0.5 rounded bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/40 font-bold flex items-center gap-1 cursor-pointer transition shadow-xs"
                  title="Add new expense category"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Category</span>
                </button>
                <button
                  type="button"
                  onClick={handleStartEditCurrent}
                  className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 font-semibold flex items-center gap-1 cursor-pointer transition shadow-xs"
                  title="Edit or rename currently selected category"
                >
                  <Pencil className="w-3 h-3 text-cyan-400" />
                  <span>Edit</span>
                </button>
                {customCategories.some((c) => c.id === category) && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDeleteCurrent((v) => !v);
                      setShowAddCategory(false);
                      setShowEditCurrentCat(false);
                    }}
                    className="text-[11px] px-2 py-0.5 rounded bg-rose-950/60 hover:bg-rose-900/60 text-rose-300 border border-rose-800/60 font-semibold flex items-center gap-1 cursor-pointer transition shadow-xs"
                    title="Delete currently selected custom category"
                  >
                    <Trash2 className="w-3 h-3 text-rose-400" />
                    <span>Delete</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowManageCategories(true)}
                  className="text-[11px] px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 font-medium flex items-center gap-1 cursor-pointer transition shadow-xs"
                  title="Open full category manager (Add, Edit, Delete all categories)"
                >
                  <FolderTree className="w-3 h-3 text-purple-400" />
                  <span>Manage All</span>
                </button>
              </div>
            </div>

            <select
              id={`${id}-category`}
              className={inputCls}
              value={category}
              onChange={(e) => {
                if (e.target.value === '__ADD_NEW__') {
                  setShowAddCategory(true);
                  setShowEditCurrentCat(false);
                  setConfirmDeleteCurrent(false);
                  setNewCatError('');
                } else if (e.target.value === '__MANAGE_ALL__') {
                  setShowManageCategories(true);
                } else {
                  setCategory(e.target.value as ExpenseCategory);
                  setConfirmDeleteCurrent(false);
                  setShowEditCurrentCat(false);
                }
              }}
              required
            >
              <optgroup label="Standard Categories">
                {Object.entries(CATEGORY_LABEL).map(([val, lbl]) => (
                  <option key={val} value={val}>{overrides[val] ? `${overrides[val]} (${lbl})` : lbl}</option>
                ))}
              </optgroup>
              {customCategories.length > 0 && (
                <optgroup label="Custom Categories">
                  {customCategories.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </optgroup>
              )}
              <option value="__ADD_NEW__">+ Add new category...</option>
              <option value="__MANAGE_ALL__">⚙️ Manage all categories (Add / Edit / Delete)...</option>
            </select>

            {/* Quick action buttons row beneath select */}
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400 flex-wrap gap-1">
              <span className="font-mono text-[10px]">
                Active: <span className="text-white font-semibold">{customCategories.find((c) => c.id === category)?.label || overrides[category] || CATEGORY_LABEL[category] || category}</span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleStartEditCurrent}
                  className="text-cyan-400 hover:text-cyan-300 font-semibold cursor-pointer flex items-center gap-0.5"
                  title="Rename this category"
                >
                  <Pencil className="w-2.5 h-2.5" /> Edit
                </button>
                {customCategories.some((c) => c.id === category) && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCurrent(true)}
                    className="text-rose-400 hover:text-rose-300 font-semibold cursor-pointer flex items-center gap-0.5"
                    title="Delete this custom category"
                  >
                    <Trash2 className="w-2.5 h-2.5" /> Delete
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowManageCategories(true)}
                  className="text-blue-400 hover:text-blue-300 font-semibold cursor-pointer"
                >
                  Manage All →
                </button>
              </div>
            </div>
          </div>

          {/* Delete Confirmation Box */}
          {confirmDeleteCurrent && (
            <div className="sm:col-span-2 p-3 rounded-xl bg-rose-950/80 border border-rose-600/70 space-y-2 animate-fadeIn shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-rose-200 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  Confirm Delete Custom Category: "{customCategories.find((c) => c.id === category)?.label || category}"?
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCurrent(false)}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer p-0.5"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] text-rose-300/90">
                Are you sure you want to delete this category? Existing expense records will be preserved.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Yes, Delete Category</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteCurrent(false)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Edit Category Inline Form */}
          {showEditCurrentCat && (
            <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-950/90 border border-cyan-500/60 space-y-2.5 animate-fadeIn shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Pencil className="w-3.5 h-3.5 text-cyan-400" />
                  Edit / Rename Category: "{category}"
                </span>
                <button
                  type="button"
                  onClick={() => { setShowEditCurrentCat(false); setEditCatError(''); }}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer p-0.5"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] text-slate-400">
                Rename this category. The updated label will be reflected across all project reports and expense ledgers.
              </p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={editCatName}
                  onChange={(e) => { setEditCatName(e.target.value); setEditCatError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSaveEditCurrent(); } }}
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500 font-medium"
                  placeholder="Enter updated category name..."
                  autoFocus
                />
                <button
                  type="button"
                  onClick={handleSaveEditCurrent}
                  className="px-3.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center justify-center gap-1 shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => { setShowEditCurrentCat(false); setEditCatError(''); }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
              {editCatError && <p className="text-[11px] text-rose-400 font-medium">{editCatError}</p>}
            </div>
          )}

          {/* Add Category Inline Form */}
          {showAddCategory && (
            <div className="sm:col-span-2 p-3.5 rounded-xl bg-slate-950/90 border border-blue-500/60 space-y-2.5 animate-fadeIn shadow-lg">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-blue-400" /> Add Custom Expense Category
                </span>
                <button
                  type="button"
                  onClick={() => { setShowAddCategory(false); setNewCatError(''); }}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer p-0.5"
                >
                  ✕
                </button>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Add an expense category tailored to your business (e.g. Fuel &amp; Gasoline, Safety &amp; PPE, Food &amp; Accommodations, Utilities, Professional Fees). It will be saved and available across all project reports and filters.
              </p>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  placeholder="e.g. Fuel &amp; Gasoline"
                  value={newCatName}
                  onChange={(e) => { setNewCatName(e.target.value); setNewCatError(''); }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCategory(); } }}
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 font-medium"
                />
                <button
                  type="button"
                  onClick={handleAddCategory}
                  className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold transition cursor-pointer shadow flex items-center justify-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Save &amp; Select
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAddCategory(false); setNewCatError(''); }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
              {newCatError && <p className="text-[11px] text-rose-400 font-medium">{newCatError}</p>}
              {customCategories.length > 0 && (
                <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="text-slate-500 font-semibold uppercase mr-1">Existing custom categories:</span>
                  {customCategories.map((c) => (
                    <span
                      key={c.id}
                      className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300 flex items-center gap-1.5"
                    >
                      <span>{c.label}</span>
                      <button
                        type="button"
                        onClick={() => {
                          deleteCustomCategory(tenantId, c.id);
                          setCustomCategories(getCustomCategories(tenantId));
                          if (category === c.id) setCategory('MATERIALS');
                        }}
                        className="text-slate-400 hover:text-rose-400 cursor-pointer font-bold"
                        title="Remove custom category"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          <TextField label={category === 'PENALTY' ? 'Payee (who was the penalty paid to)' : 'Supplier / payee name'} value={supplier} onChange={setSupplier} list={`${id}-suppliers`} required
            hint="Names you entered before are suggested as you type; a new name is saved with this expense." />
          <TextField label="Supplier TIN (optional)" value={supplierTin} onChange={setSupplierTin} />
          <TextField label="Receipt / invoice no. (optional)" value={receiptNo} onChange={setReceiptNo} hint="The number printed on the supplier's receipt." />
          <TextField label="What did you buy" value={description} onChange={setDescription} required className="sm:col-span-2" placeholder="e.g. 8 IP cameras with mounting accessories" />
        </div>
      </section>

      <section className={sectionCls} aria-label="Items bought">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-bold text-white">Items (optional)</h3>
          <button type="button" className={smallBtn} onClick={() => setLines((p) => [...p, blankLine()])}><Plus className="w-3.5 h-3.5" /> Add item</button>
        </div>
        {lines.length === 0 && <p className="text-xs text-slate-500">List each item with serial number, model and firmware if you want a detailed record. Without items you enter one amount below.</p>}
        {lines.map((l, i) => (
          <LineRow key={l.id} index={i} d={l} tenantId={tenantId} onChange={(p) => setLines((all) => all.map((x) => (x.id === l.id ? { ...x, ...p } : x)))} onRemove={() => setLines((all) => all.filter((x) => x.id !== l.id))} />
        ))}
        {hasItems ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div><span className={labelCls}>Items subtotal</span><p className="py-2 font-mono text-sm text-slate-100">{subtotal === null ? '—' : formatPesos(subtotal)}</p></div>
            <MoneyInput label="Delivery" value={delivery} onChange={setDelivery} />
            <MoneyInput label="Discount" value={discount} onChange={setDiscount} />
            <div className="sm:col-span-3 rounded-lg bg-slate-900 border border-rose-900/50 px-3 py-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-300">Total paid (items + delivery {vatIncluded ? '' : '+ VAT '}− discount)</span>
              <span className="text-2xl font-black font-mono text-rose-300" aria-live="polite">{totalOk ? formatPesos(live.amountCents) : '—'}</span>
            </div>
          </div>
        ) : (
          <MoneyInput label="Amount paid (₱)" required value={amount} onChange={setAmount} className="sm:max-w-xs" />
        )}
      </section>

      <section className={sectionCls} aria-label="VAT">
        <h3 className="text-sm font-bold text-white">VAT <span className="font-normal text-slate-400">(optional)</span></h3>
        <p className="text-xs text-slate-500">Skip this if the supplier is not VAT-registered or the receipt shows no VAT. Nothing here is required to save.</p>
        {hasItems ? (
          <fieldset className="space-y-1.5">
            <legend className={labelCls}>How is VAT shown on the receipt?</legend>
            <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
              <input type="radio" name={`${id}-vatmode`} className="accent-blue-500" checked={vatIncluded} onChange={() => setVatIncluded(true)} />
              Item prices already include VAT
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
              <input type="radio" name={`${id}-vatmode`} className="accent-blue-500" checked={!vatIncluded} onChange={() => setVatIncluded(false)} />
              VAT is added on top of the item prices
            </label>
          </fieldset>
        ) : (
          <p className="text-xs text-slate-500">The VAT is the part of the amount you paid (the receipt total already includes it). Enter 0 if the supplier is not VAT-registered.</p>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <MoneyInput label="VAT amount (₱)" value={vat} onChange={setVat} hint="Optional. Leave blank if there is no VAT." className="w-full sm:w-56" />
          <div className="flex gap-2 pb-0.5">
            <button type="button" className={smallBtn} onClick={computeVat} disabled={basis === null}
              title={basis === null ? 'Enter the amount or the items first' : vatOnTopMode ? `${VAT_RATE_PERCENT}% of ${formatPesos(basis)}` : `${VAT_RATE_PERCENT}/${100 + VAT_RATE_PERCENT} of ${formatPesos(basis)}`}>
              Compute {VAT_RATE_PERCENT}% VAT
            </button>
            <button type="button" className={smallBtn} onClick={() => setVat('')}>No VAT</button>
          </div>
        </div>
        {showVatSummary && (
          <p className="text-xs font-mono text-slate-300" aria-live="polite">
            Amount excluding VAT {formatPesos(live.amountCents - (vatNow ?? 0))} · VAT {formatPesos(vatNow ?? 0)} · Total paid {formatPesos(live.amountCents)}
          </p>
        )}
        {vatNow !== null && vatNow > live.amountCents && live.amountCents > 0 && (
          <p role="alert" className="text-xs text-rose-300">VAT cannot be more than the total paid.</p>
        )}
        {vatNeedsPaper && (
          <p className="rounded-lg border border-amber-700/60 bg-amber-950/40 px-3 py-2 text-xs text-amber-300">
            Input VAT can only be claimed with the supplier's TIN and the receipt / invoice number.
          </p>
        )}
      </section>



      <ReceiptPicker kept={s.kept} files={s.files} disabled={s.saving} onAdd={s.addFiles} onRemoveFile={s.removeFile} onRemoveKept={s.removeKept} />
      <NotesField value={notes} onChange={setNotes} />

      <ManageCategoriesModal
        isOpen={showManageCategories}
        onClose={() => setShowManageCategories(false)}
        tenantId={tenantId}
        onSelectCategory={(catId) => setCategory(catId)}
      />
    </Shell>
  );
};

// ───────────────────────────── income (cheque received) ─────────────────────────────

interface DedDraft { id: string; label: string; amount: string }
const STATUS_OPTIONS = Object.entries(CHEQUE_STATUS_LABEL) as [ChequeStatus, string][];
const QUICK_DEDUCTIONS = ['5% final VAT', '1% EWT', '2% EWT', 'Retention 10%'];

export const IncomeFormModal: React.FC<FormCommon & {
  existing?: IncomeEntry;
  defaultIncomeType?: IncomeEntryType;
  payers: string[];
  bankAccounts?: CompanyBankAccount[];
}> = ({
  tenantId, actor, projects, defaultProjectId, existing, defaultIncomeType, payers, bankAccounts = [], onClose, onSaved,
}) => {
  const [id] = useState(() => existing?.id ?? newId());
  const s = useSaver({ tenantId, actor, id, existing, onSaved, onClose });
  const withheld = existing?.grossCents !== undefined;
  const [incomeType, setIncomeType] = useState<IncomeEntryType>(() => {
    if (existing?.incomeType) return existing.incomeType;
    if (defaultIncomeType) return defaultIncomeType;
    if (isBeginningBalanceEntry(existing)) return 'BEGINNING_BALANCE';
    if (isTransferEntry(existing)) return 'TRANSFER';
    if (existing?.paymentMethod === 'BANK_TRANSFER') return 'BANK_TRANSFER';
    if (existing?.paymentMethod === 'CASH') return 'CASH_ON_HAND';
    return 'CHEQUE';
  });
  const [projectId, setProjectId] = useState(() => startProject(projects, defaultProjectId, existing));
  const [date, setDate] = useState(existing?.date ?? todayStr());
  const [payer, setPayer] = useState(existing?.payer ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [paymentMethod, setPaymentMethod] = useState<PayMethod>(() => {
    if (existing?.paymentMethod) return existing.paymentMethod;
    if (incomeType === 'BANK_TRANSFER') return 'BANK_TRANSFER';
    if (incomeType === 'CASH_ON_HAND') return 'CASH';
    return 'CHEQUE';
  });
  const [chequeNo, setChequeNo] = useState(existing?.chequeNo ?? '');
  const [bankName, setBankName] = useState(existing?.bankName ?? existing?.issuingBank ?? '');
  const [chequeDate, setChequeDate] = useState(existing?.chequeDate ?? '');
  const [voucherNo, setVoucherNo] = useState(existing?.voucherNo ?? '');
  const [status, setStatus] = useState<ChequeStatus>(existing?.status ?? 'RECEIVED');
  const [fundSource, setFundSource] = useState<IncomeFundSource | ''>(existing?.fundSource ?? '');
  const [fundDetail, setFundDetail] = useState(existing?.fundSourceDetail ?? '');
  const [depositDate, setDepositDate] = useState(existing?.depositDate ?? '');
  const [depositTime, setDepositTime] = useState(existing?.depositTime ?? '');
  const [depositAccount, setDepositAccount] = useState(() => {
    if (existing?.depositAccount) return existing.depositAccount;
    if (bankAccounts.length > 0) return bankAccounts[0].label;
    return '';
  });
  const [withholding, setWithholding] = useState<boolean>(withheld || true);
  const [gross, setGross] = useState(withheld ? centavosToInput(existing!.grossCents!) : '');
  const [deds, setDeds] = useState<DedDraft[]>(() => (existing?.deductions ?? []).map((d) => ({ id: d.id, label: d.label, amount: centavosToInput(d.amountCents) })));
  const [amount, setAmount] = useState(existing && !withheld ? centavosToInput(existing.amountCents) : '');
  const [retentionOption, setRetentionOption] = useState<'NONE' | 'CASH_10' | 'BOND'>('NONE');
  const [isDelayed, setIsDelayed] = useState(existing?.penaltyCents !== undefined && existing.penaltyCents > 0);
  const [delayDays, setDelayDays] = useState('0');
  const [notes, setNotes] = useState(existing?.notes ?? '');

  const opts = projectOptions(projects, projectId, existing);
  const selectedProj = opts.find((o) => o.id === projectId);
  const isCheque = paymentMethod === 'CHEQUE';
  const needsBank = isCheque || paymentMethod === 'BANK_TRANSFER';
  const showRef = paymentMethod !== 'CASH';
  const refLabel = isCheque ? 'Cheque no.' : paymentMethod === 'BANK_TRANSFER' ? 'Reference no.' : 'Reference no. (optional)';
  const deposited = status === 'DEPOSITED' || status === 'CLEARED';
  const fundSourceOk = !fundSource || fundSource !== 'OTHER' || fundDetail.trim() !== '';
  const fundSourceText = fundSource ? `${INCOME_FUND_LABEL[fundSource]}${fundDetail.trim() ? ` — ${fundDetail.trim()}` : ''}` : '';

  // Auto-populate procuring entity & project title when project changes
  const handleProjectSelect = (newProjId: string) => {
    setProjectId(newProjId);
    const proj = opts.find((p) => p.id === newProjId);
    if (!proj) return;
    if (proj.procuringEntity && (!payer || payers.includes(payer) || payer.toLowerCase().includes('procuring entity') || payer === '—')) {
      setPayer(proj.procuringEntity);
    }
    if (proj.title && (!description || description.toLowerCase().includes('progress billing') || description.toLowerCase().includes('final payment'))) {
      setDescription(`Progress billing / Payment for ${proj.title}`);
    }
    if (proj.contractPriceCents && !gross) {
      setGross(centavosToInput(proj.contractPriceCents));
    }
  };

  const handleAutoComputeDeductions = () => {
    let grossVal = parsePesos(gross);
    if ((grossVal === null || grossVal <= 0) && selectedProj?.contractPriceCents) {
      grossVal = selectedProj.contractPriceCents;
      setGross(centavosToInput(grossVal));
    }
    if (grossVal === null || grossVal <= 0) {
      alert('Please enter the gross billed / awarded contract amount first.');
      return;
    }

    const category = selectedProj?.category || 'Infrastructure';
    const delayNum = isDelayed ? parseInt(delayDays, 10) || 0 : 0;
    const computed = computeGovernmentDeductions(grossVal, category, {
      retentionPct: retentionOption === 'CASH_10' ? 10 : 0,
      retentionBond: retentionOption === 'BOND',
      delayDays: delayNum,
    });

    const newRows: DedDraft[] = [];
    if (computed.vat5Cents > 0) {
      newRows.push({
        id: newId(),
        label: '5% Final Withholding VAT',
        amount: centavosToInput(computed.vat5Cents),
      });
    }
    if (computed.ewtCents > 0) {
      newRows.push({
        id: newId(),
        label: `${computed.ewtRatePct}% Expanded Withholding Tax (EWT - ${computed.ewtRatePct === 2 ? 'Infra' : 'Goods'})`,
        amount: centavosToInput(computed.ewtCents),
      });
    }
    if (computed.retentionCents > 0) {
      newRows.push({
        id: newId(),
        label: 'Retention (10% Cash Deduction)',
        amount: centavosToInput(computed.retentionCents),
      });
    }
    if (computed.penaltyCents > 0) {
      newRows.push({
        id: newId(),
        label: `Delay Penalty / Liquidated Damages (${delayNum} days)`,
        amount: centavosToInput(computed.penaltyCents),
      });
    }

    setWithholding(true);
    setDeds(newRows);
  };

  const calc = () => {
    const errs: string[] = [];
    const rows: IncomeDeduction[] = [];
    let amountCents = 0;
    let grossCents: number | undefined;
    if (withholding) {
      const g = parsePesos(gross);
      if (g === null) errs.push('Enter the gross amount billed (up to 2 decimals).');
      deds.forEach((r, i) => {
        if (!r.label.trim() && !r.amount.trim()) return;
        const a = parsePesos(r.amount);
        if (a === null) errs.push(`Deduction ${i + 1}: enter a valid amount (up to 2 decimals).`);
        else rows.push({ id: r.id, label: r.label, amountCents: a });
      });
      if (g !== null && errs.length === 0) {
        const net = incomeNetFromGross(g, rows);
        if (net === null) errs.push('Deductions are larger than the gross amount billed.');
        else { amountCents = net; grossCents = g; }
      }
    } else {
      const v = parsePesos(amount);
      if (v === null) errs.push('Enter the cheque amount (up to 2 decimals).');
      else amountCents = v;
    }
    return { errs, rows, amountCents, grossCents };
  };
  const live = calc();
  const totalOk = live.errs.length === 0 && live.amountCents > 0;
  const grossLive = withholding ? parsePesos(gross) : null;
  const dedLive = sumCentavos(live.rows.map((r) => r.amountCents));

  // Live breakdown values for government preview
  const vatableBaseLive = grossLive !== null ? (grossLive - (vatInside(grossLive) ?? 0)) : null;
  const vat12Live = grossLive !== null ? (vatInside(grossLive) ?? 0) : null;

  const awardCentsLive = parsePesos(gross) ?? (selectedProj?.contractPriceCents ?? null);
  const abcCents = selectedProj?.abcCents;
  const varianceLive = abcCents !== undefined && awardCentsLive !== null ? abcCents - awardCentsLive : null;

  const category = selectedProj?.category || 'Infrastructure';
  const isInfra = category.toLowerCase().includes('infra');
  const delayNum = isDelayed ? parseInt(delayDays, 10) || 0 : 0;
  const computedDefaults = grossLive !== null && grossLive > 0
    ? computeGovernmentDeductions(grossLive, category, {
        retentionPct: retentionOption === 'CASH_10' ? 10 : 0,
        retentionBond: retentionOption === 'BOND',
        delayDays: delayNum,
      })
    : null;

  let vat5Found = 0;
  let ewtFound = 0;
  let retentionFound = 0;
  let penaltyFound = 0;

  for (const r of deds) {
    const c = parsePesos(r.amount) ?? 0;
    const l = r.label.toLowerCase();
    if (l.includes('5%') || l.includes('final vat') || l.includes('w.tax 5') || l.includes('vat 5')) {
      vat5Found += c;
    } else if (l.includes('2%') || l.includes('1%') || l.includes('ewt')) {
      ewtFound += c;
    } else if (l.includes('retention')) {
      retentionFound += c;
    } else if (l.includes('penalty') || l.includes('delay') || l.includes('liquidated')) {
      penaltyFound += c;
    }
  }

  const dispVat5 = vat5Found > 0 ? vat5Found : (computedDefaults?.vat5Cents ?? 0);
  const dispEwt = ewtFound > 0 ? ewtFound : (computedDefaults?.ewtCents ?? 0);
  const dispRetention = retentionFound > 0 ? retentionFound : (computedDefaults?.retentionCents ?? 0);
  const dispPenalty = penaltyFound > 0 ? penaltyFound : (computedDefaults?.penaltyCents ?? 0);

  const build = (): Built => {
    const c = calc();
    const opt = opts.find((o) => o.id === projectId);

    // Extract breakdown tags for reports
    let vat5Cents: number | undefined;
    let ewt2Cents: number | undefined;
    let ewt1Cents: number | undefined;
    let retentionCents: number | undefined;
    let penaltyCents: number | undefined;

    for (const row of c.rows) {
      const l = row.label.toLowerCase();
      if (l.includes('5%') || l.includes('final vat') || l.includes('w.tax 5') || l.includes('vat 5')) {
        vat5Cents = (vat5Cents ?? 0) + row.amountCents;
      } else if (l.includes('2%') || (l.includes('ewt') && (opt?.category || '').toLowerCase().includes('infra'))) {
        ewt2Cents = (ewt2Cents ?? 0) + row.amountCents;
      } else if (l.includes('1%') || l.includes('ewt')) {
        ewt1Cents = (ewt1Cents ?? 0) + row.amountCents;
      } else if (l.includes('retention')) {
        retentionCents = (retentionCents ?? 0) + row.amountCents;
      } else if (l.includes('penalty') || l.includes('liquidated') || l.includes('delay') || l.includes('damage')) {
        penaltyCents = (penaltyCents ?? 0) + row.amountCents;
      }
    }

    const isBal = incomeType === 'BEGINNING_BALANCE';
    const input = {
      id,
      kind: 'INCOME',
      incomeType,
      projectId: isBal ? GENERAL_PROJECT : projectId,
      projectRef: isBal ? undefined : opt?.ref,
      projectTitle: isBal ? OPERATIONAL_LABEL : opt?.title,
      date,
      payer: payer.trim() || (isBal ? 'Company Capital / Opening Funds' : 'Payer'),
      description: description.trim() || (isBal ? 'Beginning Balance / Capital' : 'Payment received'),
      paymentMethod,
      chequeNo: isBal ? (chequeNo.trim() || 'OPENING-BAL') : (showRef ? chequeNo : undefined),
      bankName: needsBank ? bankName : undefined,
      issuingBank: needsBank ? bankName : undefined,
      chequeDate: isCheque && chequeDate ? chequeDate : undefined,
      voucherNo: isBal ? undefined : voucherNo,
      amountCents: c.amountCents,
      grossCents: isBal ? undefined : c.grossCents,
      deductions: isBal ? [] : (withholding ? c.rows : []),
      status,
      abcCents: isBal ? undefined : opt?.abcCents,
      contractPriceCents: isBal ? undefined : (parsePesos(gross) ?? opt?.contractPriceCents),
      vat5Cents: isBal ? undefined : vat5Cents,
      ewt2Cents: isBal ? undefined : ewt2Cents,
      ewt1Cents: isBal ? undefined : ewt1Cents,
      retentionCents: isBal ? undefined : retentionCents,
      penaltyCents: isBal ? undefined : penaltyCents,
      fundSource: isBal ? 'OTHER' : (fundSource || undefined),
      fundSourceDetail: isBal ? 'Starting Balance / Capital Contribution' : fundDetail,
      depositDate: deposited ? depositDate || undefined : undefined,
      depositTime: deposited ? depositTime || undefined : undefined,
      depositAccount: depositAccount.trim() || undefined,
      notes,
      receipts: [],
    } as EntryInput;
    if (c.errs.length === 0) return { errors: [], input };
    const rest = validateEntry(input).filter((m) => !/Amount must be greater|cheque amount is|Gross|^Deduction \d+:|Deductions are/.test(m));
    return { errors: [...c.errs, ...rest] };
  };

  const onStatus = (v: string) => {
    setStatus(v as ChequeStatus);
    if ((v === 'DEPOSITED' || v === 'CLEARED') && !depositDate) {
      setDepositDate(todayStr());
      const now = new Date();
      setDepositTime(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`);
    }
  };
  const addDed = (label = '') => setDeds((p) => [...p, { id: newId(), label, amount: '' }]);

  const modalTitle = existing
    ? 'Edit Transaction / Payment Received'
    : incomeType === 'BEGINNING_BALANCE'
      ? 'Record Beginning Balance / Capital'
      : incomeType === 'BANK_TRANSFER'
        ? 'Record Bank Transfer Inflow'
        : incomeType === 'CASH_ON_HAND'
          ? 'Record Cash Inflow'
          : 'Record Government Cheque / Payment Received';

  const footerText = incomeType === 'BEGINNING_BALANCE'
    ? 'Starting balance amount'
    : incomeType === 'BANK_TRANSFER'
      ? 'Bank transfer amount'
      : incomeType === 'CASH_ON_HAND'
        ? 'Cash received'
        : 'Cheque amount received';

  return (
    <Shell
      title={modalTitle}
      accent={incomeType === 'BEGINNING_BALANCE' ? 'blue' : incomeType === 'BANK_TRANSFER' ? 'blue' : 'emerald'}
      saving={s.saving}
      errors={s.errors}
      dirty={s.dirty}
      onClose={onClose}
      onSubmit={() => void s.save(build)}
      submitLabel={existing ? 'Save changes' : 'Save payment & record'}
      footerLabel={footerText}
      footerValue={totalOk ? formatPesos(live.amountCents) : '—'}
    >
      {/* Transaction Nature Selector */}
      <section className={`${sectionCls} space-y-2`} aria-label="Transaction Type Selection">
        <label className={labelCls}>Transaction Nature / Fund Inflow Type</label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => {
              setIncomeType('CHEQUE');
              setPaymentMethod('CHEQUE');
            }}
            className={`p-2.5 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
              incomeType === 'CHEQUE'
                ? 'bg-emerald-950/80 border-emerald-500 text-white ring-1 ring-emerald-500'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Banknote className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate">Cheque Received</span>
              <span className="block text-[10px] text-slate-400">Physical Cheque</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setIncomeType('BANK_TRANSFER');
              setPaymentMethod('BANK_TRANSFER');
            }}
            className={`p-2.5 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
              incomeType === 'BANK_TRANSFER'
                ? 'bg-sky-950/80 border-sky-500 text-white ring-1 ring-sky-500'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Landmark className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate">Bank Transfer</span>
              <span className="block text-[10px] text-slate-400">EFT / ADA / Direct</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setIncomeType('CASH_ON_HAND');
              setPaymentMethod('CASH');
            }}
            className={`p-2.5 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
              incomeType === 'CASH_ON_HAND'
                ? 'bg-amber-950/80 border-amber-500 text-white ring-1 ring-amber-500'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Wallet className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate">Cash on Hand</span>
              <span className="block text-[10px] text-slate-400">Physical Cash</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setIncomeType('BEGINNING_BALANCE');
              setProjectId(GENERAL_PROJECT);
              setWithholding(false);
              setDeds([]);
              if (!description || description.includes('Progress billing')) {
                setDescription('Beginning Balance / Starting Capital');
              }
            }}
            className={`p-2.5 rounded-xl border text-left transition cursor-pointer flex items-center gap-2 ${
              incomeType === 'BEGINNING_BALANCE'
                ? 'bg-cyan-950/80 border-cyan-500 text-white ring-1 ring-cyan-500'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Coins className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate">Beginning Balance</span>
              <span className="block text-[10px] text-slate-400">Capital / Opening</span>
            </div>
          </button>
        </div>

        {incomeType === 'BEGINNING_BALANCE' && (
          <div className="p-2.5 rounded-lg bg-cyan-950/30 border border-cyan-800/50 text-[11px] text-cyan-200">
            ⚖️ <strong>Starting Balance / Opening Capital</strong> is recorded as company opening capital / operating funds. It is not a taxable client billing and does NOT generate Output VAT or government tax deductions.
          </div>
        )}
      </section>

      <TiedTo project={incomeType === 'BEGINNING_BALANCE' ? 'General Company Capital' : selectedProj?.label} source={fundSourceOk && fundSourceText ? fundSourceText : undefined} sourceOk={fundSourceOk} />
      <datalist id={`${id}-payers`}>{payers.map((n) => <option key={n} value={n} />)}</datalist>
      <datalist id={`${id}-all-ph-banks`}>{ALL_PHILIPPINE_BANKS.map((b) => <option key={b} value={b} />)}</datalist>
      <datalist id={`${id}-company-banks`}>
        {bankAccounts.map((b) => <option key={b.label} value={b.label} />)}
        {ALL_PHILIPPINE_BANKS.map((b) => <option key={b} value={b} />)}
      </datalist>

      {/* Project details & ABC vs Awarded Contract Banner */}
      {selectedProj && selectedProj.id !== GENERAL_PROJECT && (
        <section className="rounded-xl border border-blue-900/60 bg-blue-950/25 p-3.5 space-y-2.5" aria-label="Project reference and procurement comparison">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-blue-200">Tagged Project:</span>
              <span className="font-mono text-xs text-slate-100 font-semibold">{selectedProj.ref || selectedProj.id}</span>
              {selectedProj.category && (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-blue-900/60 text-blue-300 border border-blue-700/60">
                  {selectedProj.category}
                </span>
              )}
            </div>
            {selectedProj.procuringEntity && (
              <span className="text-[11px] text-slate-300">
                Procuring Entity: <strong className="text-white">{selectedProj.procuringEntity}</strong>
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1.5 border-t border-blue-900/40">
            <div className="bg-slate-950/70 p-2.5 rounded-lg border border-slate-800 flex flex-col justify-between">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">Approved Budget (ABC)</span>
              <span className="font-mono font-bold text-slate-100 text-sm">
                {selectedProj.abcCents ? formatPesos(selectedProj.abcCents) : '—'}
              </span>
              <span className="text-[10px] text-slate-500 font-sans block mt-1">Agency budget ceiling</span>
            </div>

            <div className="bg-slate-950/80 p-2.5 rounded-lg border border-emerald-900/60 focus-within:ring-2 focus-within:ring-emerald-500/70">
              <label htmlFor={`${id}-award-contract-input`} className="text-[10px] uppercase font-bold text-emerald-400 block mb-1">
                Awarded Contract Price (₱) *
              </label>
              <input
                id={`${id}-award-contract-input`}
                type="text"
                value={gross}
                onChange={(e) => {
                  const raw = e.target.value.replace(/[^0-9.]/g, '');
                  const parts = raw.split('.');
                  const clean = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : raw;
                  setGross(clean);
                }}
                onBlur={() => {
                  if (gross.trim()) setGross(formatMoneyOnBlur(gross));
                }}
                placeholder={selectedProj.contractPriceCents ? centavosToInput(selectedProj.contractPriceCents) : '0.00'}
                className="w-full bg-slate-900 border border-emerald-700/60 rounded px-2.5 py-1 text-sm font-mono font-bold text-emerald-300 focus:outline-none focus:border-emerald-400 placeholder-slate-600"
              />
              <span className="text-[10px] text-emerald-400/80 block mt-1 font-sans">Type / adjust awarded amount</span>
            </div>

            <div className="col-span-1 bg-slate-950/70 p-2.5 rounded-lg border border-slate-800 flex flex-col justify-between">
              <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">ABC vs Award Variance</span>
              <div className="font-mono font-bold text-sm">
                {varianceLive !== null ? (
                  varianceLive >= 0 ? (
                    <span className="text-emerald-300">Savings: {formatPesos(varianceLive)}</span>
                  ) : (
                    <span className="text-rose-300">Exceeded: {formatPesos(Math.abs(varianceLive))}</span>
                  )
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </div>
              {abcCents && awardCentsLive ? (
                <span className="text-[10px] text-slate-400 font-mono block mt-1">
                  {varianceLive !== null && varianceLive >= 0
                    ? `${((varianceLive / abcCents) * 100).toFixed(2)}% savings for agency`
                    : `${((Math.abs(varianceLive ?? 0) / abcCents) * 100).toFixed(2)}% over ABC`}
                </span>
              ) : (
                <span className="text-[10px] text-slate-500 font-sans block mt-1">Variance against ABC</span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Basic Payment Details */}
      <section className={`${sectionCls} grid grid-cols-1 sm:grid-cols-2 gap-3`} aria-label="Payment details">
        <ProjectSelect value={projectId} onChange={handleProjectSelect} options={opts} />
        <TextField label="Date received" type="date" max={todayStr()} value={date} onChange={setDate} required />
        <TextField
          label="Procuring entity name (paid by)"
          value={payer}
          onChange={setPayer}
          list={`${id}-payers`}
          required
          placeholder="e.g. Barangay Bayog / City of Pasay / DPWH"
        />
        <TextField
          label="What it is for (Project title / Billing details)"
          value={description}
          onChange={setDescription}
          required
          className="sm:col-span-2"
          placeholder="e.g. Progress billing no. 1 / Final payment for CCTV installation"
        />
        <SelectField label="How was it paid to you" value={paymentMethod} onChange={(v) => setPaymentMethod(v as PayMethod)} options={PAY_OPTIONS} required />
        {showRef && <TextField label={refLabel} value={chequeNo} onChange={setChequeNo} required={paymentMethod === 'CHEQUE' || paymentMethod === 'BANK_TRANSFER'} />}
        {needsBank && (
          <TextField
            label={isCheque ? 'Issuing bank (Bank the cheque is drawn on)' : 'Payer Bank'}
            list={`${id}-all-ph-banks`}
            value={bankName}
            onChange={setBankName}
            required
            placeholder="Select from Philippine banks or type bank name"
          />
        )}
        {isCheque && <TextField label="Date of cheque (as printed on cheque)" type="date" value={chequeDate} onChange={setChequeDate} required />}
        <TextField label="Disbursement voucher / OR no. (optional)" value={voucherNo} onChange={setVoucherNo} placeholder="e.g. DV-2026-11-0089" />
        <SelectField label="Cheque status" value={status} onChange={onStatus} options={STATUS_OPTIONS} required />

        {/* Company Bank & Account Number where the cheque / payment is received / deposited */}
        {(isCheque || paymentMethod === 'BANK_TRANSFER') && (
          <div className="sm:col-span-2 rounded-xl border border-blue-900/60 bg-blue-950/20 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label className="text-xs font-bold text-blue-200 flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-blue-400" />
                Company Bank &amp; Account Number {deposited && <span className="text-rose-400">*</span>}
              </label>
              {bankAccounts.length > 0 ? (
                <span className="text-[11px] text-blue-300 font-semibold bg-blue-900/50 px-2 py-0.5 rounded-full border border-blue-700/60">
                  {bankAccounts.length} company bank {bankAccounts.length > 1 ? 'accounts' : 'account'} available
                </span>
              ) : (
                <span className="text-[11px] text-amber-300/90 font-medium">
                  Add bank in &quot;Add Balance&quot; to auto-save here
                </span>
              )}
            </div>

            {bankAccounts.length > 0 && (
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-300 block">
                  Select your company bank account:
                </span>
                <div className="flex flex-wrap gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = depositAccount === b.label || (depositAccount.includes(b.bankName) && (b.accountNumber ? depositAccount.includes(b.accountNumber) : true));
                    return (
                      <button
                        key={b.label}
                        type="button"
                        onClick={() => setDepositAccount(b.label)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition flex items-center gap-1.5 cursor-pointer ${
                          isSelected
                            ? 'border-blue-400 bg-blue-900/90 text-white ring-2 ring-blue-500/50 shadow-md font-bold'
                            : 'border-slate-700 bg-slate-900/80 text-slate-300 hover:bg-slate-800 hover:text-white'
                        }`}
                      >
                        <Building2 className={`w-3.5 h-3.5 ${isSelected ? 'text-blue-300' : 'text-slate-400'}`} />
                        <span><strong>{b.bankName}</strong>{b.accountNumber ? ` · Acct # ${b.accountNumber}` : ''}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className={`grid grid-cols-1 ${deposited ? 'sm:grid-cols-3' : ''} gap-3 pt-0.5`}>
              <Field
                label={deposited ? 'Deposited to (Company Bank & Account No.)' : 'Designated Company Bank & Account No.'}
                required={deposited}
                hint={deposited ? 'Company account where this cheque was deposited and credited.' : 'Company bank account where this cheque will be deposited.'}
              >
                {(aid) => (
                  <input
                    id={aid}
                    list={`${id}-company-banks`}
                    value={depositAccount}
                    onChange={(e) => setDepositAccount(e.target.value)}
                    placeholder="e.g. BDO Unibank — Acct # 1234-5678-90"
                    className={inputCls}
                    required={deposited}
                  />
                )}
              </Field>

              {deposited && (
                <>
                  <TextField
                    label="Date deposited / credited"
                    type="date"
                    max={todayStr()}
                    value={depositDate}
                    onChange={setDepositDate}
                    required
                  />
                  <TextField
                    label="Time deposited / credited"
                    type="time"
                    value={depositTime}
                    onChange={setDepositTime}
                    hint="Exact credited time"
                  />
                </>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {deposited
                ? 'Records exact deposit date, time, and company bank account for real-time clearing register.'
                : 'Designate company bank account for automatic tracking upon clearing.'}
            </p>
          </div>
        )}

        <SelectField
          label="Source of funds (optional)"
          value={fundSource}
          onChange={(v) => setFundSource(v as IncomeFundSource)}
          placeholder="— Optional —"
          options={Object.entries(INCOME_FUND_LABEL)}
        />
        <TextField
          label="Fund source detail (optional)"
          value={fundDetail}
          onChange={setFundDetail}
          required={fundSource === 'OTHER'}
          placeholder="e.g. 20% Development Fund 2026"
        />
      </section>

      {/* Taxes, Withholdings & Deductions (Auto-computed & Manual override) */}
      <section className={sectionCls} aria-label="Amount and Withholding Deductions">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-100 cursor-pointer">
            <input type="checkbox" checked={withholding} onChange={(e) => setWithholding(e.target.checked)} className="w-4 h-4 accent-blue-500" />
            Procuring entity withheld taxes &amp; deductions (Gross Contract Price / 1.12 formula)
          </label>
          <span className="text-xs text-slate-400 font-mono">Standard BIR / COA Government Deductions</span>
        </div>

        {withholding ? (
          <div className="space-y-3.5">
            <div className="flex flex-wrap items-end gap-3">
              <MoneyInput
                label="Gross / Awarded Contract Amount (₱)"
                required
                value={gross}
                onChange={setGross}
                className="w-full sm:max-w-xs"
                placeholder={selectedProj?.contractPriceCents ? centavosToInput(selectedProj.contractPriceCents) : '0.00'}
              />
              <button
                type="button"
                onClick={handleAutoComputeDeductions}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs shadow-md cursor-pointer transition"
                title="Automatically compute 5% W.Tax, 2% or 1% EWT, Retention, and Penalties based on Award Contract / 1.12"
              >
                <Calculator className="w-4 h-4" />
                <span>Auto-Calculate Deductions (Award / 1.12)</span>
              </button>
            </div>

            {/* Deduction Options: Retention & Penalties */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="font-semibold text-slate-300 block mb-1">Retention Option:</label>
                <div className="flex flex-wrap gap-2">
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                    <input type="radio" name="retention" checked={retentionOption === 'NONE'} onChange={() => setRetentionOption('NONE')} />
                    <span>None (Progress billing)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                    <input type="radio" name="retention" checked={retentionOption === 'CASH_10'} onChange={() => setRetentionOption('CASH_10')} />
                    <span>10% Cash retention</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer text-slate-300">
                    <input type="radio" name="retention" checked={retentionOption === 'BOND'} onChange={() => setRetentionOption('BOND')} />
                    <span>Retention Bond issued (No cash deduction)</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="font-semibold text-slate-300 flex items-center gap-1.5 mb-1 cursor-pointer">
                  <input type="checkbox" checked={isDelayed} onChange={(e) => setIsDelayed(e.target.checked)} className="w-3.5 h-3.5 accent-rose-500" />
                  <span>Project Delay / Liquidated Damages</span>
                </label>
                {isDelayed && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="text-slate-400">Delayed by:</span>
                    <input
                      type="number"
                      min="1"
                      max="365"
                      value={delayDays}
                      onChange={(e) => setDelayDays(e.target.value)}
                      className="w-20 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-slate-100 font-mono text-xs"
                    />
                    <span className="text-slate-400">day(s) (1/10 of 1% per day)</span>
                  </div>
                )}
              </div>
            </div>

            {/* Live Government Tax Breakdown Preview Table */}
            {grossLive !== null && grossLive > 0 && (
              <div className="rounded-xl border border-blue-900/60 bg-blue-950/30 p-3 space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between text-blue-200 font-bold border-b border-blue-900/50 pb-1 font-sans">
                  <span>COA / BIR Computation Preview</span>
                  <span className="text-[11px] text-blue-300">Category: {selectedProj?.category || 'Infrastructure'}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Award Contract (Gross)</span>
                    <span className="text-slate-100 font-bold">{formatPesos(grossLive)}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Net of VAT Base (/ 1.12)</span>
                    <span className="text-blue-300 font-bold">{vatableBaseLive !== null ? formatPesos(vatableBaseLive) : '—'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">12% VAT Component</span>
                    <span className="text-slate-300">{vat12Live !== null ? formatPesos(vat12Live) : '—'}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block font-sans">Total Deductions</span>
                    <span className="text-rose-300 font-bold">{dedLive !== null ? formatPesos(dedLive) : '—'}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Editable Deductions Rows (Manual override to match physical voucher) */}
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 items-center">
                <span className="text-xs text-slate-400">Add deduction manually:</span>
                {QUICK_DEDUCTIONS.map((q) => <button key={q} type="button" className={smallBtn} onClick={() => addDed(q)}><Plus className="w-3 h-3" /> {q}</button>)}
                <button type="button" className={smallBtn} onClick={() => addDed()}><Plus className="w-3 h-3" /> Other</button>
              </div>
              {deds.map((r, i) => (
                <div key={r.id} className="grid grid-cols-12 gap-2 items-end bg-slate-950/40 p-1.5 rounded-lg border border-slate-800">
                  <TextField
                    label={`Deduction ${i + 1} label`}
                    value={r.label}
                    onChange={(v) => setDeds((all) => all.map((x) => (x.id === r.id ? { ...x, label: v } : x)))}
                    className="col-span-12 sm:col-span-7"
                  />
                  <MoneyInput
                    label="Amount withheld (₱)"
                    value={r.amount}
                    onChange={(v) => setDeds((all) => all.map((x) => (x.id === r.id ? { ...x, amount: v } : x)))}
                    className="col-span-10 sm:col-span-4"
                  />
                  <button
                    type="button"
                    className="col-span-2 sm:col-span-1 p-2 mb-0.5 text-slate-400 hover:text-rose-300 cursor-pointer"
                    aria-label={`Remove deduction ${i + 1}`}
                    onClick={() => setDeds((all) => all.filter((x) => x.id !== r.id))}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Detailed Voucher / Cheque Amount & Tax Breakdown Summary matching spreadsheet */}
            <div className="rounded-xl border border-emerald-900/60 bg-gradient-to-br from-slate-950 via-emerald-950/20 to-slate-900 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-900/40 pb-2">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
                    Cheque Amount &amp; Deduction Summary
                  </span>
                </div>
                <span className="text-[11px] font-mono text-slate-400">
                  Award Contract / 1.12 = Net of VAT Base
                </span>
              </div>

              {/* Horizontal spreadsheet-like accounting summary */}
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono min-w-[620px]">
                  <thead>
                    <tr className="text-slate-400 text-left border-b border-slate-800">
                      <th className="pb-1.5 font-sans font-semibold text-slate-200">Award Contract (Gross)</th>
                      <th className="pb-1.5 font-sans font-semibold text-blue-300">Less VAT Base (/1.12)</th>
                      <th className="pb-1.5 font-sans font-semibold text-slate-400">12% VAT</th>
                      <th className="pb-1.5 font-sans font-semibold text-rose-300">5% W.Tax</th>
                      <th className="pb-1.5 font-sans font-semibold text-rose-300">{isInfra ? '2% EWT (Infra)' : '1% EWT (Goods)'}</th>
                      {dispRetention > 0 && <th className="pb-1.5 font-sans font-semibold text-rose-300">Retention</th>}
                      {dispPenalty > 0 && <th className="pb-1.5 font-sans font-semibold text-rose-300">Penalty</th>}
                      <th className="pb-1.5 font-sans font-bold text-emerald-400 text-right">Cheque Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="align-middle">
                      <td className="py-2.5 font-bold text-slate-100">{grossLive !== null ? formatPesos(grossLive) : '—'}</td>
                      <td className="py-2.5 text-blue-300">{vatableBaseLive !== null ? formatPesos(vatableBaseLive) : '—'}</td>
                      <td className="py-2.5 text-slate-300">{vat12Live !== null ? formatPesos(vat12Live) : '—'}</td>
                      <td className="py-2.5 text-rose-300">{dispVat5 > 0 ? formatPesos(dispVat5) : '—'}</td>
                      <td className="py-2.5 text-rose-300">{dispEwt > 0 ? formatPesos(dispEwt) : '—'}</td>
                      {dispRetention > 0 && <td className="py-2.5 text-rose-300">{formatPesos(dispRetention)}</td>}
                      {dispPenalty > 0 && <td className="py-2.5 text-rose-300">{formatPesos(dispPenalty)}</td>}
                      <td className="py-2.5 font-black font-mono text-emerald-300 text-right text-base">
                        {totalOk ? formatPesos(live.amountCents) : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Bottom Cheque Amount Banner */}
              <div className="rounded-lg bg-slate-900/90 border border-emerald-700/60 p-3 flex flex-wrap items-center justify-between gap-3 shadow-inner">
                <div className="space-y-0.5">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 block font-sans">
                    Cheque Face Value (Net Amount Credited to Company)
                  </span>
                  <span className="text-xs text-slate-300 font-mono">
                    Award Contract ({grossLive !== null ? formatPesos(grossLive) : '₱0.00'}) − Total Deductions ({dedLive !== null ? formatPesos(dedLive) : '₱0.00'})
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold text-emerald-400 block font-sans">Cheque Amount</span>
                  <span className="text-2xl font-black font-mono text-emerald-300 tracking-tight" aria-live="polite">
                    {totalOk ? formatPesos(live.amountCents) : '—'}
                  </span>
                </div>
              </div>

              {grossLive !== null && dedLive !== null && dedLive > grossLive && (
                <p role="alert" className="text-xs text-rose-400 font-bold bg-rose-950/60 p-2 rounded border border-rose-800">
                  Deductions ({formatPesos(dedLive)}) are larger than the Awarded Contract gross ({formatPesos(grossLive)}).
                </p>
              )}
            </div>
          </div>
        ) : (
          <MoneyInput label="Cheque face value (₱)" required value={amount} onChange={setAmount} className="sm:max-w-xs" />
        )}
      </section>

      {/* Categorized Document Upload Slots */}
      <ChequeDocumentsPicker
        kept={s.kept}
        files={s.files}
        disabled={s.saving}
        onAdd={s.addFiles}
        onRemoveFile={s.removeFile}
        onRemoveKept={s.removeKept}
      />

      <NotesField value={notes} onChange={setNotes} />
    </Shell>
  );
};

// ───────────────────────────── balance (cash on hand or bank) ─────────────────────────────

const BALANCE_CLASSIFICATIONS = [
  'Initial / Starting Balance',
  'Owner Capital / Equity Injection',
  'Revolving Fund / Cash Advance',
  'Bank Transfer / Deposit Inflow',
  'Working Capital / Partner Inflow',
  'Other Cash Balance',
];

export const BalanceFormModal: React.FC<FormCommon & { existing?: IncomeEntry }> = ({
  tenantId, actor, existing, onClose, onSaved,
}) => {
  const [id] = useState(() => existing?.id ?? newId());
  const s = useSaver({ tenantId, actor, id, existing, onSaved, onClose });

  const existingIsEwallet = existing?.paymentMethod === 'E_WALLET' ||
    (existing?.depositAccount ? /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|starpay/i.test(existing.depositAccount) : false);
  const existingIsBank = !existingIsEwallet && (existing?.paymentMethod === 'BANK_TRANSFER' || (existing?.bankName !== undefined && existing.bankName !== '') || (existing?.depositAccount && existing.depositAccount !== 'Cash on Hand'));

  const [accountType, setAccountType] = useState<AccountType>(() => {
    if (!existing) return 'BANK';
    if (existingIsEwallet) return 'E_WALLET';
    if (existingIsBank) return 'BANK';
    return 'CASH';
  });

  const [date, setDate] = useState(existing?.date ?? todayStr());

  // Bank fields
  const [bankName, setBankName] = useState(() => {
    if (existing?.bankName && !existingIsEwallet) return existing.bankName;
    if (existing?.depositAccount && existing.depositAccount !== 'Cash on Hand' && !existingIsEwallet) {
      const parts = existing.depositAccount.split(' — Acct # ');
      return parts[0] || 'BDO Unibank';
    }
    return 'BDO Unibank';
  });
  const [customBank, setCustomBank] = useState('');
  const [accountNumber, setAccountNumber] = useState(() => {
    if (existing?.depositAccount && existing.depositAccount !== 'Cash on Hand' && !existingIsEwallet) {
      const parts = existing.depositAccount.split(' — Acct # ');
      return parts.length > 1 ? parts[1] : (existing.depositAccount !== existing.bankName ? existing.depositAccount : '');
    }
    return '';
  });

  // E-Wallet fields
  const [ewalletProvider, setEwalletProvider] = useState<string>(() => {
    if (existingIsEwallet && existing?.bankName) return existing.bankName;
    if (existingIsEwallet && existing?.depositAccount) {
      const matched = PHILIPPINE_EWALLETS.find((p) => existing.depositAccount?.toLowerCase().includes(p.toLowerCase()));
      if (matched) return matched;
    }
    return 'GCash';
  });
  const [customEwallet, setCustomEwallet] = useState('');
  const [mobileNumber, setMobileNumber] = useState(() => {
    if (existingIsEwallet && existing?.depositAccount) {
      const m = existing.depositAccount.match(/09\d{2}[-\s]?\d{3}[-\s]?\d{4}|\d{10,12}/);
      if (m) return m[0];
    }
    return '';
  });
  const [walletAccountName, setWalletAccountName] = useState(() => {
    if (existingIsEwallet && existing?.payer) {
      const p = existing.payer.split(' — ');
      return p.length > 1 ? p[1] : '';
    }
    return '';
  });
  const [walletNickname, setWalletNickname] = useState(() => {
    if (existingIsEwallet && existing?.depositAccount) {
      const match = existing.depositAccount.match(/\[(.*?)\]/);
      if (match) return match[1];
    }
    return '';
  });

  const [referenceNo, setReferenceNo] = useState(
    existing?.chequeNo && !['OPENING-BAL', 'OPENING-EWALLET', 'CASH-ON-HAND'].includes(existing.chequeNo)
      ? existing.chequeNo
      : ''
  );

  // Cash on hand fields
  const [custodian, setCustodian] = useState(() => {
    if (existing?.payer && !existingIsBank && !existingIsEwallet) return existing.payer;
    return 'Cash on Hand';
  });

  // Classification & Amount
  const [classification, setClassification] = useState(() => {
    if (existing?.fundSourceDetail) {
      const match = BALANCE_CLASSIFICATIONS.find((c) => existing.fundSourceDetail?.includes(c));
      if (match) return match;
    }
    return 'Initial / Starting Balance';
  });
  const [amount, setAmount] = useState(() => (existing ? formatMoneyOnBlur(centavosToInput(existing.amountCents)) : ''));
  const [description, setDescription] = useState(existing?.description ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');

  const isBank = accountType === 'BANK';
  const isEWallet = accountType === 'E_WALLET';
  const isCash = accountType === 'CASH';

  const effectiveBankName = bankName === 'OTHER' ? customBank : bankName;
  const effectiveEwallet = ewalletProvider === 'OTHER' ? customEwallet : ewalletProvider;

  // Auto-generate sensible default description when user changes type or classification
  useEffect(() => {
    if (!existing) {
      const targetName = isEWallet
        ? `${effectiveEwallet || 'E-Wallet'}${mobileNumber ? ` (${mobileNumber})` : ''}`
        : isBank
          ? (effectiveBankName || 'Bank Account')
          : 'Cash on Hand';
      setDescription(`${classification} — ${targetName}`);
    }
  }, [isEWallet, isBank, effectiveBankName, effectiveEwallet, mobileNumber, classification, existing]);

  const amountCents = parsePesos(amount);
  const totalOk = amountCents !== null && amountCents > 0;

  const build = (): Built => {
    const errs: string[] = [];
    if (!amount.trim() || amountCents === null || amountCents <= 0) {
      errs.push('Enter a valid balance amount greater than ₱0.00.');
    }
    if (isBank) {
      if (!effectiveBankName.trim()) errs.push('Enter or choose the bank name.');
    } else if (isEWallet) {
      if (!effectiveEwallet.trim()) errs.push('Enter or choose the e-wallet provider.');
      if (!mobileNumber.trim()) errs.push('Enter the e-wallet mobile or account number.');
    }

    const payer = isEWallet
      ? `${effectiveEwallet}${walletAccountName.trim() ? ` — ${walletAccountName.trim()}` : ''}${mobileNumber.trim() ? ` (${mobileNumber.trim()})` : ''}`
      : isBank
        ? `${effectiveBankName}${accountNumber.trim() ? ` (${accountNumber.trim()})` : ''}`
        : (custodian.trim() || 'Cash on Hand');

    const desc = description.trim() || `${classification} — ${isEWallet ? effectiveEwallet : isBank ? effectiveBankName : 'Cash on Hand'}`;

    const depositAccount = isEWallet
      ? `${effectiveEwallet} — Mobile # ${mobileNumber.trim()}${walletAccountName.trim() ? ` (${walletAccountName.trim()})` : ''}${walletNickname.trim() ? ` [${walletNickname.trim()}]` : ''}`
      : isBank
        ? (accountNumber.trim() ? `${effectiveBankName} — Acct # ${accountNumber.trim()}` : effectiveBankName)
        : 'Cash on Hand';

    const input: EntryInput = {
      id,
      kind: 'INCOME',
      incomeType: 'BEGINNING_BALANCE',
      projectId: GENERAL_PROJECT,
      projectTitle: OPERATIONAL_LABEL,
      date,
      payer,
      description: desc,
      paymentMethod: isEWallet ? 'E_WALLET' : isBank ? 'BANK_TRANSFER' : 'CASH',
      chequeNo: referenceNo.trim() || undefined,
      bankName: isEWallet ? effectiveEwallet : isBank ? effectiveBankName : undefined,
      voucherNo: referenceNo.trim() || undefined,
      amountCents: amountCents ?? 0,
      grossCents: undefined,
      deductions: [],
      status: 'CLEARED',
      fundSource: undefined,
      fundSourceDetail: `${classification} (${isEWallet ? `E-Wallet: ${effectiveEwallet} · ${mobileNumber.trim()}${walletNickname.trim() ? ` [${walletNickname.trim()}]` : ''}` : isBank ? (effectiveBankName ? `${effectiveBankName} Acct # ${accountNumber.trim()}` : 'Bank Account') : 'Cash on Hand'})`,
      depositDate: date,
      depositAccount,
      notes: notes.trim() || undefined,
      receipts: [],
    };

    if (errs.length > 0) return { errors: errs };
    const valErrs = validateEntry(input, { allowGeneral: true });
    return { errors: valErrs, input };
  };

  const accountSummaryName = isEWallet
    ? `${effectiveEwallet || 'E-Wallet'}${mobileNumber ? ` (${mobileNumber})` : ''}`
    : isBank
      ? (effectiveBankName || 'Bank Account')
      : 'Cash on Hand';

  return (
    <Shell
      title={existing ? 'Edit Starting Balance' : 'Starting Bank & Cash Balance / Capital'}
      accent="amber"
      saving={s.saving}
      errors={s.errors}
      dirty={s.dirty}
      onClose={onClose}
      onSubmit={() => void s.save(build)}
      submitLabel={existing ? 'Save changes' : 'Add balance to ledger'}
      footerLabel="Available balance to add"
      footerValue={totalOk ? formatPesos(amountCents) : '—'}
    >
      <div role="status" aria-live="polite" className="sticky top-0 z-10 rounded-xl border px-3 py-2 text-xs backdrop-blur border-amber-700/70 bg-amber-950/80 text-amber-200 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-1.5">
          <Coins className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="font-bold uppercase tracking-wider text-[10px]">Starting Balance Account</span>
          <span className="hidden sm:inline mx-1 opacity-50">|</span>
          <span><strong>Account:</strong> {accountSummaryName}</span>
        </div>
        <span className="text-[11px] text-amber-300 font-mono">0% Output VAT · Non-taxable</span>
      </div>

      <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-800/60 text-xs text-amber-200 flex items-start gap-2.5">
        <Coins className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-bold">⚖️ Starting Bank &amp; Cash Balance / Capital Inflow</p>
          <p className="text-[11px] text-amber-300/90 leading-relaxed">
            Record your company opening capital, bank balances, or initial cash on hand. This is strictly non-taxable (exempt from 12% Output VAT and BIR withholding) and is kept permanently separate from project client cheques.
          </p>
        </div>
      </div>

      {/* Account Type Selection (Bank vs E-Wallet vs Cash on Hand) */}
      <section className={sectionCls} aria-label="Account selection">
        <label className={labelCls}>Select where this balance is held:</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <button
            type="button"
            onClick={() => setAccountType('BANK')}
            className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 cursor-pointer ${
              isBank
                ? 'border-sky-500 bg-sky-950/40 text-sky-200 ring-2 ring-sky-500/50'
                : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-900 hover:border-slate-700'
            }`}
          >
            <Landmark className={`w-6 h-6 shrink-0 mt-0.5 ${isBank ? 'text-sky-400' : 'text-slate-400'}`} />
            <div>
              <strong className="block text-sm font-bold text-white">Bank Account</strong>
              <span className="text-xs text-slate-400 block mt-0.5">
                Starting bank balance (BDO, BPI, Landbank, etc.) for transfers &amp; checks.
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setAccountType('E_WALLET')}
            className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 cursor-pointer ${
              isEWallet
                ? 'border-purple-500 bg-purple-950/40 text-purple-200 ring-2 ring-purple-500/50'
                : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-900 hover:border-slate-700'
            }`}
          >
            <Smartphone className={`w-6 h-6 shrink-0 mt-0.5 ${isEWallet ? 'text-purple-400' : 'text-slate-400'}`} />
            <div>
              <strong className="block text-sm font-bold text-white">E-Wallet</strong>
              <span className="text-xs text-slate-400 block mt-0.5">
                Digital wallets (GCash, Maya, etc.) used for direct expense payments &amp; transfers.
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setAccountType('CASH')}
            className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 cursor-pointer ${
              isCash
                ? 'border-amber-500 bg-amber-950/40 text-amber-200 ring-2 ring-amber-500/50'
                : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:bg-slate-900 hover:border-slate-700'
            }`}
          >
            <Wallet className={`w-6 h-6 shrink-0 mt-0.5 ${isCash ? 'text-amber-400' : 'text-slate-400'}`} />
            <div>
              <strong className="block text-sm font-bold text-white">Cash on Hand</strong>
              <span className="text-xs text-slate-400 block mt-0.5">
                Physical petty cash box or custodian funds ready for cash expenses.
              </span>
            </div>
          </button>
        </div>
      </section>

      {/* Account Details & Source */}
      <section className={`${sectionCls} grid grid-cols-1 sm:grid-cols-2 gap-3`} aria-label="Account details">
        <TextField label="Date established / recorded" type="date" max={todayStr()} value={date} onChange={setDate} required />
        <SelectField
          label="Balance classification"
          value={classification}
          onChange={setClassification}
          options={BALANCE_CLASSIFICATIONS.map((c) => [c, c])}
          required
        />

        {isBank && (
          <>
            <SelectField
              label="Bank name"
              value={bankName}
              onChange={setBankName}
              options={[
                ...COMMON_BANKS.map((b) => [b, b] as [string, string]),
                ['OTHER', 'Other Bank (specify)'],
              ]}
              required
            />
            {bankName === 'OTHER' && (
              <TextField label="Specify bank name" value={customBank} onChange={setCustomBank} required placeholder="e.g. Veterans Bank" />
            )}
            <TextField label="Account number / description (optional)" value={accountNumber} onChange={setAccountNumber} placeholder="e.g. Current Acct # 1234-5678-90" />
            <TextField label="Reference / deposit slip no. (optional)" value={referenceNo} onChange={setReferenceNo} placeholder="e.g. DEP-2026-001" />
          </>
        )}

        {isEWallet && (
          <div className="sm:col-span-2 space-y-3">
            <div>
              <label className={labelCls}>
                Choose Philippine E-Wallet Provider <span className="text-rose-400">*</span>
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                {PHILIPPINE_EWALLETS_CATALOG.map((ew) => {
                  const isSelected = ewalletProvider === ew.name;
                  return (
                    <button
                      key={ew.id}
                      type="button"
                      onClick={() => {
                        setEwalletProvider(ew.name);
                        setCustomEwallet('');
                      }}
                      className={`p-2 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? 'border-purple-500 bg-purple-950/60 ring-2 ring-purple-500/50 shadow-sm'
                          : 'border-slate-800 bg-slate-900/60 hover:bg-slate-900 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${ew.badgeColor}`}>
                          {ew.name}
                        </span>
                        {isSelected && <span className="text-purple-400 text-xs">✓</span>}
                      </div>
                      <span className="text-[10px] text-slate-400 leading-tight truncate">{ew.tagline}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setEwalletProvider('OTHER')}
                  className={`p-2 rounded-xl border text-left transition cursor-pointer flex flex-col justify-between ${
                    ewalletProvider === 'OTHER'
                      ? 'border-purple-500 bg-purple-950/60 ring-2 ring-purple-500/50 shadow-sm'
                      : 'border-slate-800 bg-slate-900/60 hover:bg-slate-900 hover:border-slate-700'
                  }`}
                >
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-700 text-slate-200">
                    Other E-Wallet
                  </span>
                  <span className="text-[10px] text-slate-400 leading-tight">Specify Custom</span>
                </button>
              </div>
            </div>

            {ewalletProvider === 'OTHER' && (
              <TextField
                label="Specify custom e-wallet provider"
                value={customEwallet}
                onChange={setCustomEwallet}
                required
                placeholder="e.g. StarPay, NetBank"
              />
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <TextField
                label="Registered Mobile / Account Number"
                value={mobileNumber}
                onChange={setMobileNumber}
                required
                placeholder={
                  PHILIPPINE_EWALLETS_CATALOG.find((w) => w.name === ewalletProvider)?.placeholder || '09XX-XXX-XXXX'
                }
              />
              <TextField
                label="Designated Nickname / Purpose Tag (optional)"
                value={walletNickname}
                onChange={setWalletNickname}
                placeholder="e.g. Main Purchasing, Site Petty Cash"
                hint="Helps differentiate between multiple company e-wallets"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <TextField
                label="Registered Account Name (optional)"
                value={walletAccountName}
                onChange={setWalletAccountName}
                placeholder="e.g. Quantum Cloud Corp / Juan Dela Cruz"
              />
              <TextField
                label="Reference / Initial Balance Slip No. (optional)"
                value={referenceNo}
                onChange={setReferenceNo}
                placeholder="e.g. GCash Ref / Wallet ID"
              />
            </div>

            {/* Live Specific E-Wallet Profile Preview */}
            <div className="rounded-xl border border-purple-800/60 bg-gradient-to-r from-purple-950/50 via-slate-900/80 to-purple-950/30 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-[10px] uppercase font-bold tracking-wider text-purple-300">
                <span className="flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-purple-400" /> Specific E-Wallet Account Profile
                </span>
                <span className="text-slate-400 font-mono">Ledger Identified</span>
              </div>
              <div className="flex items-center gap-2 pt-0.5">
                <span className="font-bold text-white text-sm">
                  {effectiveEwallet || 'E-Wallet'}
                </span>
                {mobileNumber.trim() && (
                  <span className="text-slate-200 font-mono bg-purple-900/50 px-2 py-0.5 rounded border border-purple-700/50 text-[11px]">
                    {mobileNumber.trim()}
                  </span>
                )}
                {walletNickname.trim() && (
                  <span className="bg-indigo-950/80 text-indigo-300 px-2 py-0.5 rounded border border-indigo-700/60 font-semibold text-[11px]">
                    [{walletNickname.trim()}]
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Registered to: <strong className="text-slate-200">{walletAccountName.trim() || 'Company Account'}</strong>. This wallet will be selectable for expense disbursements and inter-bank/e-wallet transfers.
              </p>
            </div>
          </div>
        )}

        {isCash && (
          <TextField
            label="Location / Custodian (optional)"
            value={custodian}
            onChange={setCustodian}
            placeholder="e.g. Office Cash Box / Petty Cash Custodian"
            className="sm:col-span-2"
          />
        )}

        <TextField
          label="Description / Purpose"
          value={description}
          onChange={setDescription}
          required
          className="sm:col-span-2"
          placeholder={isEWallet ? 'e.g. Initial Starting Balance — GCash' : isBank ? 'e.g. Initial Starting Balance — BDO' : 'e.g. Initial Starting Balance — Cash on Hand'}
        />
      </section>

      {/* Amount Section with Automatic Comma & Decimal Separator */}
      <section className={sectionCls} aria-label="Balance Amount">
        <MoneyInput
          label="Starting balance amount (₱)"
          required
          value={amount}
          onChange={setAmount}
          className="sm:max-w-xs"
          placeholder="0.00"
        />
        <p className="text-xs text-slate-400">
          This balance will be recorded as available funds in your ledger, so money out (expenses) can be deducted with an accurate running balance.
        </p>
      </section>

      <ReceiptPicker kept={s.kept} files={s.files} disabled={s.saving} onAdd={s.addFiles} onRemoveFile={s.removeFile} onRemoveKept={s.removeKept} />
      <NotesField value={notes} onChange={setNotes} />
    </Shell>
  );
};

// ───────────────────────────── fund transfer modal ─────────────────────────────

export interface TransferFormModalProps {
  tenantId: string;
  actor: Actor;
  bankAccounts?: CompanyBankAccount[];
  onClose(): void;
  onSaved(outflow: LedgerEntry, inflow: LedgerEntry, feeEntry?: LedgerEntry): void;
}

const TRANSFER_CHANNELS = [
  { id: 'INSTAPAY', label: 'InstaPay (Instant up to ₱50,000)', defaultFee: '15.00' },
  { id: 'PESONET', label: 'PESONet (Same-day batch, high amount)', defaultFee: '50.00' },
  { id: 'INTERNAL_BANK', label: 'Internal Bank Transfer (Same Bank)', defaultFee: '0.00' },
  { id: 'E_WALLET', label: 'E-Wallet Transfer / Cash-in (GCash / Maya)', defaultFee: '0.00' },
  { id: 'ATM_CASH', label: 'ATM / Cash Deposit or Withdrawal', defaultFee: '0.00' },
  { id: 'OTHER', label: 'Other transfer channel', defaultFee: '0.00' },
];

export const TransferFormModal: React.FC<TransferFormModalProps> = ({
  tenantId, actor, bankAccounts = [], onClose, onSaved,
}) => {
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState(() => {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });

  // Source ("From")
  const [fromAccount, setFromAccount] = useState<string>(() => {
    if (bankAccounts.length > 0) return bankAccounts[0].label;
    return 'Cash on Hand';
  });

  // Destination ("To")
  const [toMode, setToMode] = useState<'REGISTERED' | 'NEW'>('REGISTERED');
  const [toAccount, setToAccount] = useState<string>(() => {
    if (bankAccounts.length > 1) return bankAccounts[1].label;
    return 'Cash on Hand';
  });

  // Destination (New Account)
  const [newKind, setNewKind] = useState<'BANK' | 'E_WALLET'>('E_WALLET');
  const [newProvider, setNewProvider] = useState('GCash');
  const [newCustomProvider, setNewCustomProvider] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [newName, setNewName] = useState('');

  // Amount & Channel
  const [amount, setAmount] = useState('');
  const [channel, setChannel] = useState('INSTAPAY');
  const [fee, setFee] = useState('15.00');
  const [referenceNo, setReferenceNo] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');

  // Receipt files
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  // Computed destination label
  const effectiveNewProvider = newProvider === 'OTHER' ? newCustomProvider.trim() : newProvider;
  const destinationLabel = toMode === 'REGISTERED'
    ? toAccount
    : (newKind === 'E_WALLET'
      ? `${effectiveNewProvider || 'E-Wallet'} — Mobile # ${newNumber.trim()}${newName.trim() ? ` (${newName.trim()})` : ''}`
      : `${effectiveNewProvider || 'Bank'} — Acct # ${newNumber.trim()}${newName.trim() ? ` (${newName.trim()})` : ''}`);

  // Auto-generate description
  useEffect(() => {
    const fromShort = fromAccount.split(' — ')[0];
    const toShort = destinationLabel.split(' — ')[0];
    const chObj = TRANSFER_CHANNELS.find((c) => c.id === channel);
    const chName = chObj ? chObj.label.split(' (')[0] : channel;
    setDescription(`Fund Transfer: ${fromShort} → ${toShort} via ${chName}`);
  }, [fromAccount, destinationLabel, channel]);

  const amountCents = parsePesos(amount);
  const feeCents = fee.trim() ? (parsePesos(fee) ?? 0) : 0;
  const totalDeductedCents = (amountCents ?? 0) + feeCents;

  const handleChannelChange = (ch: string) => {
    setChannel(ch);
    const found = TRANSFER_CHANNELS.find((c) => c.id === ch);
    if (found) setFee(found.defaultFee);
  };

  const applyPreset = (type: 'WITHDRAW_CASH' | 'DEPOSIT_CASH' | 'BANK_TO_EWALLET') => {
    if (type === 'WITHDRAW_CASH') {
      const firstBank = bankAccounts.find((b) => b.type === 'BANK' || !/gcash|maya|grabpay|shopeepay|palawanpay/i.test(b.label));
      if (firstBank) setFromAccount(firstBank.label);
      setToMode('REGISTERED');
      setToAccount('Cash on Hand');
      setChannel('OVER_THE_COUNTER');
      setFee('0.00');
      setDescription('ATM / Over-the-Counter Cash Withdrawal from Bank to Cash on Hand');
    } else if (type === 'DEPOSIT_CASH') {
      setFromAccount('Cash on Hand');
      const firstBank = bankAccounts.find((b) => b.type === 'BANK' || !/gcash|maya|grabpay|shopeepay|palawanpay/i.test(b.label));
      if (firstBank) {
        setToMode('REGISTERED');
        setToAccount(firstBank.label);
      }
      setChannel('OVER_THE_COUNTER');
      setFee('0.00');
      setDescription('Cash on Hand Deposit to Company Bank Account');
    } else if (type === 'BANK_TO_EWALLET') {
      const firstBank = bankAccounts.find((b) => b.type === 'BANK');
      if (firstBank) setFromAccount(firstBank.label);
      const firstEw = bankAccounts.find((b) => b.type === 'E_WALLET' || /gcash|maya/i.test(b.label));
      if (firstEw) {
        setToMode('REGISTERED');
        setToAccount(firstEw.label);
      } else {
        setToMode('NEW');
        setNewKind('E_WALLET');
        setNewProvider('GCash');
      }
      setChannel('INSTAPAY');
      setFee('15.00');
    }
  };

  const handleSave = async () => {
    setErrors([]);
    const errs: string[] = [];
    if (!amount.trim() || amountCents === null || amountCents <= 0) {
      errs.push('Enter a valid transfer amount greater than ₱0.00.');
    }
    if (fromAccount === destinationLabel) {
      errs.push('Source account and destination account cannot be the same.');
    }
    if (toMode === 'NEW') {
      if (!effectiveNewProvider) errs.push('Enter the bank or e-wallet provider name.');
      if (!newNumber.trim()) errs.push('Enter the account or mobile number.');
    }
    if (fee.trim() && parsePesos(fee) === null) {
      errs.push('Transfer fee must be a valid peso amount.');
    }

    if (errs.length > 0) {
      setErrors(errs);
      return;
    }

    setSaving(true);
    try {
      const isFromCash = fromAccount === 'Cash on Hand';
      const isFromEw = /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i.test(fromAccount);
      const fromMethod: PayMethod = isFromCash ? 'CASH' : isFromEw ? 'E_WALLET' : 'BANK_TRANSFER';
      const fromFundSource: FundingSource = isFromCash ? 'COMPANY_CASH' : isFromEw ? 'COMPANY_EWALLET' : 'COMPANY_BANK';

      const isToCash = destinationLabel === 'Cash on Hand';
      const isToEw = toMode === 'NEW'
        ? newKind === 'E_WALLET'
        : /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i.test(destinationLabel);
      const toMethod: PayMethod = isToCash ? 'CASH' : isToEw ? 'E_WALLET' : 'BANK_TRANSFER';

      const chObj = TRANSFER_CHANNELS.find((c) => c.id === channel);
      const chName = chObj ? chObj.label.split(' (')[0] : channel;

      const outflowId = newId();
      const inflowId = newId();
      const feeId = feeCents > 0 ? newId() : null;

      // 1. Outflow Expense from Source Account
      const outflowInput: EntryInput = {
        id: outflowId,
        kind: 'EXPENSE',
        projectId: GENERAL_PROJECT,
        projectTitle: OPERATIONAL_LABEL,
        date,
        category: 'OVERHEAD',
        supplier: `Transfer to ${destinationLabel}`,
        description: description.trim() || `Fund Transfer: ${fromAccount} → ${destinationLabel}`,
        amountCents: amountCents ?? 0,
        deliveryCents: 0,
        vatCents: 0,
        vatIncluded: true,
        discountCents: 0,
        lines: [],
        paymentMethod: fromMethod,
        bankName: !isFromCash ? fromAccount.split(' — ')[0] : undefined,
        referenceNo: referenceNo.trim() || undefined,
        fundingSource: fromFundSource,
        fundingDetail: `Transfer out to ${destinationLabel} (${chName} at ${time})`,
        receipts: [],
        notes: notes.trim() || undefined,
      };

      const outRes = createEntry(outflowInput, tenantId, actor);
      if (!outRes.ok) {
        setErrors(outRes.errors);
        setSaving(false);
        return;
      }

      // 2. Inflow Deposit into Destination Account
      const inflowInput: EntryInput = {
        id: inflowId,
        kind: 'INCOME',
        incomeType: 'TRANSFER',
        projectId: GENERAL_PROJECT,
        projectTitle: OPERATIONAL_LABEL,
        date,
        payer: `${fromAccount} (Internal Transfer)`,
        description: description.trim() || `Fund Transfer: ${fromAccount} → ${destinationLabel}`,
        paymentMethod: toMethod,
        bankName: !isToCash ? destinationLabel.split(' — ')[0] : undefined,
        chequeNo: referenceNo.trim() || 'TRANSFER-IN',
        voucherNo: referenceNo.trim() || undefined,
        amountCents: amountCents ?? 0,
        grossCents: undefined,
        deductions: [],
        status: 'CLEARED',
        fundSource: 'OTHER',
        fundSourceDetail: `Internal Transfer from ${fromAccount} (${chName} at ${time})`,
        depositDate: date,
        depositAccount: destinationLabel,
        receipts: [],
        notes: notes.trim() || undefined,
      };

      const inRes = createEntry(inflowInput, tenantId, actor);
      if (!inRes.ok) {
        setErrors(inRes.errors);
        setSaving(false);
        return;
      }

      // 3. Optional Transfer Fee Expense
      let feeEntry: LedgerEntry | undefined;
      if (feeId && feeCents > 0) {
        const feeInput: EntryInput = {
          id: feeId,
          kind: 'EXPENSE',
          projectId: GENERAL_PROJECT,
          projectTitle: OPERATIONAL_LABEL,
          date,
          category: 'PERMITS_FEES',
          supplier: `Transfer Fee (${chName})`,
          description: `Transfer fee: ${fromAccount} → ${destinationLabel} (${chName})`,
          amountCents: feeCents,
          deliveryCents: 0,
          vatCents: 0,
          vatIncluded: true,
          discountCents: 0,
          lines: [],
          paymentMethod: fromMethod,
          bankName: !isFromCash ? fromAccount.split(' — ')[0] : undefined,
          referenceNo: referenceNo.trim() || undefined,
          fundingSource: fromFundSource,
          fundingDetail: `Transfer fee on transfer to ${destinationLabel}`,
          receipts: [],
          notes: notes.trim() || undefined,
        };

        const feeRes = createEntry(feeInput, tenantId, actor);
        if (feeRes.ok) {
          feeEntry = feeRes.value;
        }
      }

      // Upload proof files if any
      if (files.length > 0) {
        await storeReceipts(tenantId, outflowId, files).catch(() => undefined);
        await storeReceipts(tenantId, inflowId, files).catch(() => undefined);
      }

      recordAuditLog({
        tenantId,
        actor: { id: actor.id, name: actor.name },
        action: 'TRANSFER',
        entityType: 'TRANSFER',
        entityId: `${outflowId}->${inflowId}`,
        entityName: `Transfer: ${fromAccount} → ${destinationLabel}`,
        summary: `${actor.name} transferred ${formatPesos(amountCents ?? 0)} from ${fromAccount} to ${destinationLabel} via ${chName}${feeCents > 0 ? ` (Fee: ${formatPesos(feeCents)})` : ''}`,
        details: {
          fromAccount,
          destinationLabel,
          channel: chName,
          amountCents,
          feeCents,
          referenceNo: referenceNo.trim() || undefined,
        },
      });

      onSaved(outRes.value, inRes.value, feeEntry);
      onClose();
    } catch (e) {
      setErrors([e instanceof Error ? e.message : 'Failed to record fund transfer.']);
    } finally {
      setSaving(false);
    }
  };

  const fromIsEwallet = /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i.test(fromAccount);
  const fromIsCash = fromAccount === 'Cash on Hand';
  const toIsEwallet = /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i.test(destinationLabel);
  const toIsCash = destinationLabel === 'Cash on Hand';

  const dirtyRef = useRef(false);
  dirtyRef.current = !!amount || !!referenceNo;

  return (
    <Shell
      title="Transfer funds (Bank to Bank, E-Wallet &amp; Cash)"
      accent="blue"
      saving={saving}
      errors={errors}
      dirty={dirtyRef}
      onClose={onClose}
      onSubmit={() => void handleSave()}
      submitLabel="Complete transfer"
      footerLabel="Total transfer out"
      footerValue={amountCents ? formatPesos(totalDeductedCents) : '—'}
    >
      {/* Quick Transfer Presets */}
      <section className={`${sectionCls} space-y-2`} aria-label="Quick Presets">
        <label className={labelCls}>Quick Transfer &amp; Withdrawal Presets</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => applyPreset('WITHDRAW_CASH')}
            className="p-2.5 rounded-xl border border-amber-800/60 bg-amber-950/30 hover:bg-amber-950/60 text-amber-200 text-left transition cursor-pointer flex items-center gap-2 group"
          >
            <Wallet className="w-4 h-4 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate group-hover:text-amber-100">Withdraw to Cash on Hand</span>
              <span className="block text-[10px] text-amber-400/80">From Bank → Cash (₱0 Fee)</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => applyPreset('DEPOSIT_CASH')}
            className="p-2.5 rounded-xl border border-sky-800/60 bg-sky-950/30 hover:bg-sky-950/60 text-sky-200 text-left transition cursor-pointer flex items-center gap-2 group"
          >
            <Landmark className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate group-hover:text-sky-100">Deposit Cash to Bank</span>
              <span className="block text-[10px] text-sky-400/80">From Cash → Bank (₱0 Fee)</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => applyPreset('BANK_TO_EWALLET')}
            className="p-2.5 rounded-xl border border-purple-800/60 bg-purple-950/30 hover:bg-purple-950/60 text-purple-200 text-left transition cursor-pointer flex items-center gap-2 group"
          >
            <Smartphone className="w-4 h-4 text-purple-400 shrink-0" />
            <div className="min-w-0">
              <span className="block text-xs font-bold truncate group-hover:text-purple-100">Bank to E-Wallet</span>
              <span className="block text-[10px] text-purple-400/80">From Bank → GCash/Maya</span>
            </div>
          </button>
        </div>
      </section>

      {/* Route Header Banner */}
      <div className="rounded-xl border border-indigo-700/60 bg-gradient-to-r from-indigo-950/80 via-slate-900/80 to-blue-950/80 p-3 sm:p-4 text-xs">
        <div className="flex items-center justify-between flex-wrap gap-2 pb-2 border-b border-indigo-900/60">
          <span className="font-bold uppercase tracking-wider text-[10px] text-indigo-300 flex items-center gap-1.5">
            <ArrowLeftRight className="w-4 h-4 text-indigo-400" /> Internal Balance Movement
          </span>
          <span className="text-[11px] text-slate-400 font-mono">Net Company Impact: {feeCents > 0 ? `−${formatPesos(feeCents)} (fee)` : '₱0.00'}</span>
        </div>
        <div className="flex items-center justify-between gap-3 pt-3 flex-wrap sm:flex-nowrap">
          <div className="flex-1 min-w-36 bg-slate-900/80 p-2.5 rounded-lg border border-slate-700">
            <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">FROM (Source)</span>
            <div className="font-semibold text-slate-100 flex items-center gap-1.5 truncate">
              <span>{fromIsEwallet ? '📱' : fromIsCash ? '💵' : '🏦'}</span>
              <span className="truncate">{fromAccount}</span>
            </div>
          </div>
          <div className="flex flex-col items-center justify-center shrink-0 px-1">
            <ArrowLeftRight className="w-5 h-5 text-indigo-400" />
            <span className="text-[10px] text-indigo-300 font-mono mt-0.5">{channel}</span>
          </div>
          <div className="flex-1 min-w-36 bg-slate-900/80 p-2.5 rounded-lg border border-slate-700">
            <span className="text-[10px] uppercase font-bold text-slate-400 block mb-0.5">TO (Destination)</span>
            <div className="font-semibold text-slate-100 flex items-center gap-1.5 truncate">
              <span>{toIsEwallet ? '📱' : toIsCash ? '💵' : '🏦'}</span>
              <span className="truncate">{destinationLabel}</span>
            </div>
          </div>
        </div>
      </div>

      {/* 1. Source Account ("Transfer from") */}
      <section className={sectionCls} aria-label="Source account">
        <label className={labelCls}>1. Where is the money coming FROM (Source)?</label>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => setFromAccount('Cash on Hand')}
            className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer flex items-center gap-2 transition ${
              fromAccount === 'Cash on Hand'
                ? 'border-emerald-500 bg-emerald-950/60 text-emerald-200 ring-2 ring-emerald-500/50'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <span>💵</span> Cash on Hand
          </button>
          {bankAccounts.map((b) => {
            const isEw = b.type === 'E_WALLET' || /gcash|maya/i.test(b.bankName);
            const active = fromAccount === b.label;
            return (
              <button
                key={`from-${b.label}`}
                type="button"
                onClick={() => setFromAccount(b.label)}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer flex items-center gap-2 transition ${
                  active
                    ? 'border-blue-500 bg-blue-950/60 text-blue-200 ring-2 ring-blue-500/50'
                    : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <span>{isEw ? '📱' : '🏦'}</span>
                <span>{b.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Destination Account ("Transfer to") */}
      <section className={sectionCls} aria-label="Destination account">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <label className={labelCls}>2. Where is the money going TO (Destination)?</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setToMode('REGISTERED')}
              className={`text-xs px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                toMode === 'REGISTERED' ? 'border-blue-500 bg-blue-950/60 text-blue-200' : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              Select Existing
            </button>
            <button
              type="button"
              onClick={() => setToMode('NEW')}
              className={`text-xs px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                toMode === 'NEW' ? 'border-purple-500 bg-purple-950/60 text-purple-200' : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              + Enter Other Account / E-Wallet
            </button>
          </div>
        </div>

        {toMode === 'REGISTERED' ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => setToAccount('Cash on Hand')}
              disabled={fromAccount === 'Cash on Hand'}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer flex items-center gap-2 transition disabled:opacity-40 ${
                toAccount === 'Cash on Hand'
                  ? 'border-emerald-500 bg-emerald-950/60 text-emerald-200 ring-2 ring-emerald-500/50'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <span>💵</span> Cash on Hand
            </button>
            {bankAccounts.map((b) => {
              const isEw = b.type === 'E_WALLET' || /gcash|maya/i.test(b.bankName);
              const active = toAccount === b.label;
              const disabled = fromAccount === b.label;
              return (
                <button
                  key={`to-${b.label}`}
                  type="button"
                  disabled={disabled}
                  onClick={() => setToAccount(b.label)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer flex items-center gap-2 transition disabled:opacity-40 ${
                    active
                      ? 'border-blue-500 bg-blue-950/60 text-blue-200 ring-2 ring-blue-500/50'
                      : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span>{isEw ? '📱' : '🏦'}</span>
                  <span>{b.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div className="sm:col-span-2 flex gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="dest-type"
                  checked={newKind === 'E_WALLET'}
                  onChange={() => { setNewKind('E_WALLET'); setNewProvider('GCash'); }}
                  className="accent-purple-500"
                />
                📱 E-Wallet (GCash, Maya, etc.)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="radio"
                  name="dest-type"
                  checked={newKind === 'BANK'}
                  onChange={() => { setNewKind('BANK'); setNewProvider('BDO Unibank'); }}
                  className="accent-blue-500"
                />
                🏦 Bank Account
              </label>
            </div>

            {newKind === 'E_WALLET' ? (
              <>
                <SelectField
                  label="E-Wallet Provider"
                  value={newProvider}
                  onChange={setNewProvider}
                  options={[
                    ...PHILIPPINE_EWALLETS.map((w) => [w, w] as [string, string]),
                    ['OTHER', 'Other Provider (specify)'],
                  ]}
                  required
                />
                {newProvider === 'OTHER' && (
                  <TextField label="Specify provider" value={newCustomProvider} onChange={setNewCustomProvider} required />
                )}
                <TextField label="Mobile / Account number" value={newNumber} onChange={setNewNumber} placeholder="e.g. 0917-888-9999" required />
                <TextField label="Recipient name (optional)" value={newName} onChange={setNewName} placeholder="e.g. Field Custodian / Supplier" />
              </>
            ) : (
              <>
                <SelectField
                  label="Bank name"
                  value={newProvider}
                  onChange={setNewProvider}
                  options={[
                    ...COMMON_BANKS.map((b) => [b, b] as [string, string]),
                    ['OTHER', 'Other Bank (specify)'],
                  ]}
                  required
                />
                {newProvider === 'OTHER' && (
                  <TextField label="Specify bank name" value={newCustomProvider} onChange={setNewCustomProvider} required />
                )}
                <TextField label="Account number" value={newNumber} onChange={setNewNumber} placeholder="e.g. 1234-5678-90" required />
                <TextField label="Account name (optional)" value={newName} onChange={setNewName} placeholder="e.g. Quantum Cloud Corp" />
              </>
            )}
          </div>
        )}
      </section>

      {/* 3. Transfer Amount & Channel */}
      <section className={`${sectionCls} space-y-3`} aria-label="Transfer details">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <MoneyInput
            label="Transfer Amount (₱)"
            required
            value={amount}
            onChange={setAmount}
            placeholder="0.00"
          />

          <SelectField
            label="Transfer Channel / Route"
            value={channel}
            onChange={handleChannelChange}
            options={TRANSFER_CHANNELS.map((c) => [c.id, c.label])}
            required
          />

          <div>
            <MoneyInput
              label="Transfer Fee (₱)"
              value={fee}
              onChange={setFee}
              hint="Fee charged by the bank/provider (₱0 if free)."
            />
            <div className="flex gap-1.5 pt-1">
              {['0.00', '10.00', '15.00', '25.00'].map((fVal) => (
                <button
                  key={fVal}
                  type="button"
                  onClick={() => setFee(fVal)}
                  className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border cursor-pointer ${
                    fee === fVal ? 'border-blue-500 bg-blue-950 text-blue-300' : 'border-slate-700 bg-slate-800 text-slate-400'
                  }`}
                >
                  {fVal === '0.00' ? 'Free (₱0)' : `₱${fVal}`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <TextField label="Date" type="date" max={todayStr()} value={date} onChange={setDate} required />
            <TextField label="Time" type="time" value={time} onChange={setTime} required />
          </div>

          <TextField
            label="Transaction Ref / Trace No. (optional)"
            value={referenceNo}
            onChange={setReferenceNo}
            placeholder="e.g. InstaPay Trace # or GCash Ref"
          />

          <TextField
            label="Description / Memo"
            value={description}
            onChange={setDescription}
            className="sm:col-span-2"
          />
        </div>

        {amountCents !== null && amountCents > 0 && (
          <div className="rounded-lg bg-slate-900 border border-indigo-900/60 p-3 font-mono text-xs space-y-1">
            <div className="flex justify-between text-slate-300">
              <span>Transfer amount transferred</span>
              <span className="font-bold text-slate-100">{formatPesos(amountCents)}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Transfer fee</span>
              <span>{feeCents > 0 ? formatPesos(feeCents) : '₱0.00 (Free)'}</span>
            </div>
            <div className="border-t border-slate-800 pt-1 flex justify-between font-bold text-sm text-indigo-300">
              <span>Total deducted from {fromAccount.split(' — ')[0]}</span>
              <span>{formatPesos(totalDeductedCents)}</span>
            </div>
          </div>
        )}
      </section>

      {/* Proof / Screenshots */}
      <section className={sectionCls} aria-label="Transfer proof">
        <label className={labelCls}>Transfer screenshot or deposit slip (optional)</label>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          multiple
          onChange={async (e) => {
            if (e.target.files && e.target.files.length > 0) {
              const array = Array.from(e.target.files);
              const compressed = await Promise.all(
                array.map(async (f) => {
                  try {
                    const prep = await prepareUpload(f);
                    return new File([prep.result.blob], prep.fileName, { type: prep.mime });
                  } catch {
                    return f;
                  }
                })
              );
              setFiles((prev) => [...prev, ...compressed]);
            }
          }}
          className="block w-full text-xs text-slate-400 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-slate-800 file:text-slate-200 hover:file:bg-slate-700 cursor-pointer"
        />
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2 pt-1">
            {files.map((f, idx) => (
              <li key={`${f.name}-${idx}`} className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-200 border border-slate-700">
                <FileText className="w-3.5 h-3.5 text-blue-400" />
                <span className="truncate max-w-44">{f.name}</span>
                <button type="button" onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-rose-400 ml-1">
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <NotesField value={notes} onChange={setNotes} />
    </Shell>
  );
};
