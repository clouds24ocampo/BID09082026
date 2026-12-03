import React from 'react';
import { X, Download, CheckCircle2, Lock, Unlock } from 'lucide-react';
import VaultErrorBoundary from '../../common/VaultErrorBoundary';
import type { Tenant } from '../../../types';
import { effectiveAmount, parseMoney, resolveContractAmount, ResolvedAmount } from '../../../utils/paymentAmounts';

/** Props every statutory template modal receives from StatutoryModalHost. */
export interface PaymentFormProps {
  tenant?: Tenant | null;
  activeProjectRefNo?: string;
  activeProjectTitle?: string;
  activeProcuringEntity?: string;
  procuringEntityAddress?: string;
  procuringEntityContactPerson?: string;
  headOfProcuringEntity?: string;
  headOfProcuringEntityPosition?: string;
  solicitationNumber?: string;
  contractAmount?: number;
  projectLocation?: string;
  onSaveAndComplete?: (fileDataUrl?: string, customName?: string, projectRefNo?: string, projectTitle?: string) => void;
  onClose?: () => void;
}

// Shared chrome for the final-payment forms (same look as the sibling statutory templates).

export const INPUT_CLS = 'w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white';

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <div className={className}>
    <label className="text-[10px] font-semibold text-slate-400 uppercase">{label}</label>
    {children}
  </div>
);

export const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl space-y-3">
    <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider">{title}</h3>
    {children}
  </div>
);

export const peso = (n: number): string =>
  '₱ ' + (Number.isFinite(n) ? n : 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Contract amount for a payment form: the Financial Bid Form total (else Detailed Estimates / project record / ABC),
 * with an explicit, flagged manual override. `legacy` is a contractAmount saved by an older version of the form:
 * it is only honoured (as an override) when no bid-derived amount exists.
 */
export const useContractAmount = (tenantId: string, projectRef: string, fallbackAbc = 0, saved?: { override?: number | null; legacy?: number }) => {
  const resolved: ResolvedAmount = React.useMemo(
    () => resolveContractAmount(tenantId, projectRef, fallbackAbc), // eslint-disable-line react-hooks/exhaustive-deps
    [tenantId, projectRef, fallbackAbc],
  );
  const initial = saved?.override != null ? saved.override : (resolved.source === 'abc' || resolved.source === 'none') && (saved?.legacy || 0) > 0 ? saved!.legacy! : null;
  const [override, setOverride] = React.useState<number | null>(initial ?? null);
  const [unlocked, setUnlocked] = React.useState<boolean>(initial != null);
  const eff = effectiveAmount(resolved, override);
  return {
    resolved, override, unlocked,
    unlock: () => { setUnlocked(true); setOverride((o) => (o == null ? resolved.amount : o)); },
    relock: () => { setUnlocked(false); setOverride(null); },
    setOverride: (v: number) => setOverride(parseMoney(v)),
    ...eff,
  };
};
export type ContractAmountState = ReturnType<typeof useContractAmount>;

/** Visible "from Bid Form" indicator + explicit unlock-to-override control. */
export const ContractAmountField: React.FC<{ amt: ContractAmountState; label?: string }> = ({ amt, label = 'Contract amount' }) => {
  const fromBid = amt.resolved.source === 'bid_form';
  const tone = amt.overridden ? 'bg-red-500/15 text-red-300 border-red-500/40'
    : fromBid ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
    : amt.resolved.source === 'none' || amt.resolved.source === 'abc' ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
    : 'bg-blue-500/15 text-blue-300 border-blue-500/40';
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-950 p-2.5" data-testid="contract-amount-field">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[10px] font-semibold text-slate-400 uppercase">{label}</label>
        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${tone}`} data-testid="contract-amount-badge">
          {amt.overridden ? 'MANUAL OVERRIDE' : amt.resolved.label.toUpperCase()}
        </span>
      </div>
      {amt.unlocked ? (
        <input
          type="number" min={0} step="0.01" aria-label={label}
          className="w-full mt-1 bg-slate-900 border border-red-500/50 rounded px-2 py-1 text-xs text-white font-mono"
          value={amt.override ?? ''} onChange={(e) => amt.setOverride(Number(e.target.value))}
        />
      ) : (
        <p className="mt-1 text-sm font-mono font-bold text-white">{peso(amt.amount)}</p>
      )}
      {amt.overridden && <p className="mt-1 text-[10px] text-red-300">Differs from the {amt.resolved.label.replace('From ', '')} value of {peso(amt.original)}. The override is flagged on the form.</p>}
      {amt.resolved.source === 'abc' && !amt.overridden && <p className="mt-1 text-[10px] text-amber-300">Save the Financial Bid Form (or Detailed Estimates) to use the real contract amount.</p>}
      <button
        type="button" onClick={amt.unlocked ? amt.relock : amt.unlock}
        className="mt-1.5 text-[10px] text-blue-400 hover:text-blue-300 flex items-center gap-1 cursor-pointer"
      >
        {amt.unlocked ? <><Lock className="w-3 h-3" /> Lock and use {amt.resolved.amount > 0 ? 'the source amount' : 'source'}</> : <><Unlock className="w-3 h-3" /> Unlock to edit (flagged as manual)</>}
      </button>
    </div>
  );
};

/** Small note printed on the form when the amount was manually overridden. */
export const OverrideNote: React.FC<{ amt: ContractAmountState }> = ({ amt }) =>
  amt.overridden ? <p className="text-[9px] text-slate-500 italic">* Manually overridden; Financial Bid Form amount: {peso(amt.original)}</p> : null;

/** One 816x1248px Legal sheet. `data-legal-page` is how the PDF step finds the pages. */
export const LegalPage: React.FC<{ children: React.ReactNode; page: number; pages: number }> = ({ children, page, pages }) => (
  <div
    data-legal-page
    className="bg-white text-slate-900 p-12 shadow-2xl rounded-sm flex flex-col text-[12px] leading-relaxed mb-6"
    style={{ width: 816, height: 1248, boxSizing: 'border-box', overflow: 'hidden' }}
  >
    <div className="flex-1 min-h-0">{children}</div>
    <div className="pt-2 border-t border-slate-200 flex justify-end text-[9px] text-slate-400 font-mono">
      <span>Page {page} of {pages}</span>
    </div>
  </div>
);

interface ShellProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  isSaving: boolean;
  onDownload: () => void;
  onSave: () => void;
  onClose?: () => void;
  controls: React.ReactNode;
  children: React.ReactNode; // preview pages
}

export const FormShell: React.FC<ShellProps> = ({ title, subtitle, icon, isSaving, onDownload, onSave, onClose, controls, children }) => (
  <div className="flex flex-col h-full bg-slate-950 text-slate-100 font-sans">
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-3.5 bg-slate-900 border-b border-slate-800 shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="p-2 bg-blue-600/20 text-blue-400 rounded-lg border border-blue-500/30 shrink-0">{icon}</div>
        <div>
          <h2 className="text-sm font-bold text-white tracking-wide">{title}</h2>
          <p className="text-[11px] text-slate-400 font-mono">{subtitle}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          onClick={onDownload}
          disabled={isSaving}
          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border border-slate-700 cursor-pointer disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5 text-blue-400" />
          <span>Download PDF</span>
        </button>
        <button
          onClick={onSave}
          disabled={isSaving}
          className="px-4 py-1.5 bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-lg shadow-blue-600/30 border border-blue-400/40 cursor-pointer disabled:opacity-50"
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>{isSaving ? 'Saving...' : 'Save & Attach to Vault'}</span>
        </button>
        {onClose && (
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>
    </div>
    <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-0">
      <div className="lg:col-span-5 p-5 overflow-y-auto border-r border-slate-800 space-y-4 bg-slate-900/40">{controls}</div>
      <div className="lg:col-span-7 p-6 overflow-y-auto bg-slate-950 flex flex-col items-center">{children}</div>
    </div>
  </div>
);

export const FormModalFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto font-sans">
    <div className="bg-slate-950 border border-slate-800 rounded-2xl w-full max-w-7xl overflow-hidden shadow-2xl animate-scaleIn my-auto max-h-[96vh] h-[94vh] flex flex-col">
      <VaultErrorBoundary>{children}</VaultErrorBoundary>
    </div>
  </div>
);

/** Shared download + save-to-vault plumbing for forms made of `[data-legal-page]` sheets. */
export const useLegalPdfActions = (
  rootId: string,
  fileBase: string,
  generate: (pages: HTMLElement[]) => Promise<string>,
  persist: () => void,
  onSaveAndComplete?: (dataUrl: string) => void,
  onClose?: () => void,
) => {
  const [isSaving, setIsSaving] = React.useState(false);

  const build = async (): Promise<string | null> => {
    const root = document.getElementById(rootId);
    if (!root) return null;
    try {
      setIsSaving(true);
      persist();
      return await generate(Array.from(root.querySelectorAll<HTMLElement>('[data-legal-page]')));
    } catch (err) {
      console.error(`[${fileBase}] Generate PDF error:`, err);
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const download = async () => {
    const dataUrl = await build();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${fileBase}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const save = async () => {
    const dataUrl = await build();
    if (dataUrl && onSaveAndComplete) onSaveAndComplete(dataUrl);
    if (dataUrl && onClose) onClose();
  };

  return { isSaving, download, save };
};

// ── Prepared by / Approved by (name, position, date) ──────────────────────
export interface Signoff { name: string; position: string; date: string }
export interface SignoffPair { prepared: Signoff; approved: Signoff }
export const emptySignoffs = (preparedName = '', preparedPosition = ''): SignoffPair => ({
  prepared: { name: preparedName, position: preparedPosition, date: '' },
  approved: { name: '', position: '', date: '' },
});
/** Merge a saved (possibly partial / absent) pair over the defaults. */
export const mergeSignoffs = (saved: Partial<SignoffPair> | null | undefined, base: SignoffPair): SignoffPair => ({
  prepared: { ...base.prepared, ...(saved?.prepared || {}) },
  approved: { ...base.approved, ...(saved?.approved || {}) },
});

/** Printed block for the bottom of a sheet. */
export const SignoffBlock: React.FC<{ value: SignoffPair }> = ({ value }) => (
  <div className="grid grid-cols-2 gap-10 text-center text-[10.5px]" data-testid="signoff-block">
    {([['Prepared by', value.prepared], ['Approved by', value.approved]] as const).map(([role, p]) => (
      <div key={role}>
        <p className="text-slate-500 text-left mb-7">{role}:</p>
        <p className="border-t border-slate-900 pt-1 font-bold uppercase">{p.name || ' '}</p>
        <p className="text-slate-600">{p.position || ' '}</p>
        <p className="text-slate-500 text-left mt-1">Date: {p.date || '____________'}</p>
      </div>
    ))}
  </div>
);

/** Editor for the two sign-offs. */
export const SignoffControls: React.FC<{ value: SignoffPair; onChange: (v: SignoffPair) => void }> = ({ value, onChange }) => (
  <Panel title="Prepared by / Approved by">
    {([['prepared', 'Prepared by'], ['approved', 'Approved by']] as const).map(([k, label]) => (
      <div key={k} className="grid grid-cols-3 gap-2">
        <Field label={label}><input className={INPUT_CLS} value={value[k].name} onChange={(e) => onChange({ ...value, [k]: { ...value[k], name: e.target.value } })} /></Field>
        <Field label="Position"><input className={INPUT_CLS} value={value[k].position} onChange={(e) => onChange({ ...value, [k]: { ...value[k], position: e.target.value } })} /></Field>
        <Field label="Date"><input className={INPUT_CLS} type="date" value={value[k].date} onChange={(e) => onChange({ ...value, [k]: { ...value[k], date: e.target.value } })} /></Field>
      </div>
    ))}
  </Panel>
);
