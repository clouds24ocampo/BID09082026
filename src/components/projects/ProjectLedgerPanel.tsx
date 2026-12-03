import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpenCheck, CheckCircle2, Paperclip, Plus, Receipt, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { canUserEditTransactions, canUserInputExpenses, canUserDeleteTransactions } from '../../types';
import { formatPesos } from '../../utils/ledgerMoney';
import {
  CATEGORY_LABEL, getBudget, listEntries, type ExpenseEntry, type LedgerEntry,
} from '../../utils/ledgerStore';
import { filterEntries } from '../../utils/ledgerSummary';
import { projectLedgerTotals, type UnifiedProject } from '../../utils/projectStatus';
import {
  acknowledgeMigrationSummary, migrateLegacyProjectExpenses, pendingMigrationSummary, type MigrationSummary,
} from '../../utils/legacyExpenseMigration';
import { ExpenseFormModal, type ProjectOption } from '../ledger/EntryForms';
import { EntryDetailModal } from '../ledger/EntryDetailModal';
import { deriveChequeOptions, deriveCompanyBankAccounts, deriveSuppliers } from '../ledger/expenseFormContext';

/**
 * The Expenses tab of Project Status. It owns no data: every number and row is read from the ledger
 * (the Income & Expenses tab's store) for this project, and "Add expense" opens that tab's own expense form.
 */
export const ProjectLedgerPanel: React.FC<{
  tenantId: string;
  project: UnifiedProject;
  openLedgerTab?: () => void;
}> = ({ tenantId, project, openLedgerTab }) => {
  const { currentUser } = useAuth();
  const actor = useMemo(() => ({ id: currentUser?.id || 'user', name: currentUser?.fullName || 'User' }), [currentUser]);
  const allowAdd = canUserInputExpenses(currentUser);
  const allowEdit = canUserEditTransactions(currentUser);
  const allowVoid = canUserDeleteTransactions(currentUser);

  const [entries, setEntries] = useState<LedgerEntry[]>(() => listEntries(tenantId));
  const [form, setForm] = useState<null | { existing?: ExpenseEntry }>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showVoided, setShowVoided] = useState(true);
  const [migration, setMigration] = useState<MigrationSummary | null>(() => pendingMigrationSummary(tenantId));

  const reload = useCallback(() => setEntries(listEntries(tenantId)), [tenantId]);

  // one-time move of the old Project Status expense lists into the ledger (safe to repeat: see legacyExpenseMigration)
  useEffect(() => {
    let alive = true;
    migrateLegacyProjectExpenses(tenantId, actor)
      .then(() => { if (alive) { setMigration(pendingMigrationSummary(tenantId)); reload(); } })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [tenantId, actor, reload]);

  // same tab (custom event) and other tabs / synced devices (storage event)
  useEffect(() => {
    reload();
    const onStorage = (e: StorageEvent) => { if (!e.key || e.key.startsWith('bidocs_ledger')) reload(); };
    window.addEventListener('bidocs:ledger-updated', reload);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('bidocs:ledger-updated', reload);
      window.removeEventListener('storage', onStorage);
    };
  }, [reload]);

  const money = useMemo(() => projectLedgerTotals(entries, project.id), [entries, project.id]);
  const rows = useMemo(
    () => filterEntries(entries, { projectId: project.id })
      .filter((e): e is ExpenseEntry => e.kind === 'EXPENSE' && (showVoided || !e.voided))
      .sort((a, b) => (a.date === b.date ? b.createdAt.localeCompare(a.createdAt) : b.date.localeCompare(a.date))),
    [entries, project.id, showVoided],
  );
  const withReceipt = rows.filter((e) => !e.voided && e.receipts.length > 0).length;
  const liveCount = rows.filter((e) => !e.voided).length;

  const projectOption: ProjectOption = useMemo(() => {
    const budget = getBudget(tenantId, project.id);
    const contract = budget?.contractCents ?? (project.contractAmount > 0 ? Math.round(project.contractAmount * 100) : undefined);
    return {
      id: project.id,
      label: `${project.refNo ? `${project.refNo} · ` : ''}${project.title}`,
      ref: project.refNo,
      title: project.title,
      procuringEntity: project.client,
      category: project.category,
      abcCents: project.abc > 0 ? Math.round(project.abc * 100) : undefined,
      contractPriceCents: contract,
    };
  }, [tenantId, project]);

  const budgetBase = project.contractAmount > 0 ? Math.round(project.contractAmount * 100) : 0;
  const spentPct = budgetBase > 0 ? (money.spentCents / budgetBase) * 100 : 0;
  const opened = openId ? entries.find((e) => e.id === openId) ?? null : null;

  const tile = 'p-3.5 bg-slate-950/70 border border-slate-800 rounded-xl space-y-1';
  const tileLabel = 'text-[10px] font-mono uppercase text-slate-400 font-bold block';

  return (
    <div className="space-y-4" data-testid="project-ledger-panel">
      {migration && (
        <div role="status" className="rounded-xl border border-sky-700/60 bg-sky-950/40 p-3.5 text-xs text-sky-100 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <p className="font-bold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-sky-400" /> Your old project expenses were moved into Income &amp; Expenses</p>
            <button type="button" aria-label="Dismiss" onClick={() => { acknowledgeMigrationSummary(tenantId); setMigration(null); }} className="text-sky-300 hover:text-white cursor-pointer"><X className="w-4 h-4" /></button>
          </div>
          <p>
            {migration.migrated} expense{migration.migrated === 1 ? '' : 's'} ({formatPesos(migration.totalCents)}) now live in one place. They show here and in the Income &amp; Expenses tab, and are counted once.
            {migration.alreadyInLedger > 0 && ` ${migration.alreadyInLedger} were already there.`} The old lists are kept as a backup and no longer used.
          </p>
          <ul className="list-disc pl-5 font-mono text-[11px] text-sky-200">
            {migration.projects.map((p) => <li key={p.scope}>{p.title}: {p.count} expense{p.count === 1 ? '' : 's'}, {formatPesos(p.cents)}</li>)}
          </ul>
          {migration.skipped.length > 0 && (
            <div className="rounded-lg border border-amber-700/60 bg-amber-950/40 p-2 text-amber-200">
              <p className="font-bold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> {migration.skipped.length} could not be moved (still in the backup):</p>
              <ul className="list-disc pl-5 font-mono text-[11px]">
                {migration.skipped.map((s, i) => <li key={i}>{s.description || s.id} ({formatPesos(Math.round(s.amount * 100))}): {s.reason}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Receipt className="w-4 h-4 text-cyan-400" /> Project Expenses &amp; Income
          </h3>
          <p className="text-xs text-slate-400">
            Read live from Income &amp; Expenses. Add an expense here or there: it is the same record, so both tabs always agree.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {openLedgerTab && (
            <button type="button" onClick={openLedgerTab} className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <BookOpenCheck className="w-3.5 h-3.5 text-emerald-400" /> Open Income &amp; Expenses
            </button>
          )}
          {allowAdd && (
            <button type="button" onClick={() => setForm({})} className="px-3.5 py-1.5 bg-linear-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-cyan-600/20 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add expense
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={tile}>
          <span className={tileLabel}>Income received</span>
          <p className="text-lg font-bold font-mono text-emerald-300" data-testid="ledger-income">{formatPesos(money.incomeCents)}</p>
        </div>
        <div className={tile}>
          <span className={tileLabel}>Total expenses</span>
          <p className="text-lg font-bold font-mono text-cyan-300" data-testid="ledger-spent">{formatPesos(money.spentCents)}</p>
        </div>
        <div className={tile}>
          <span className={tileLabel}>Net (income − expenses)</span>
          <p className={`text-lg font-bold font-mono ${money.netCents < 0 ? 'text-rose-300' : 'text-white'}`} data-testid="ledger-net">{formatPesos(money.netCents)}</p>
        </div>
        <div className={tile}>
          <span className={tileLabel}>{project.source === 'DIRECT' ? '% of contract amount' : '% of contract / ABC'}</span>
          <p className="text-lg font-bold font-mono text-amber-300">{budgetBase > 0 ? `${spentPct.toFixed(2)}%` : '—'}</p>
          <p className="text-[10px] text-slate-500 font-mono">{withReceipt} / {liveCount} with receipt</p>
        </div>
      </div>

      <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer w-fit">
        <input type="checkbox" checked={showVoided} onChange={(e) => setShowVoided(e.target.checked)} /> Show voided entries
      </label>

      <div className="border border-slate-800 rounded-xl overflow-hidden bg-slate-950/40">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-900/90 text-[10px] font-mono uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Category</th>
                <th className="p-3">Supplier / description</th>
                <th className="p-3">OR / Invoice #</th>
                <th className="p-3">Paid from</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Receipt</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {rows.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500 text-xs">No expenses recorded for this project yet. Use "Add expense".</td></tr>
              ) : rows.map((e) => (
                <tr key={e.id} onClick={() => setOpenId(e.id)} className={`cursor-pointer hover:bg-slate-900/40 transition ${e.voided ? 'opacity-60' : ''}`}>
                  <td className="p-3 font-mono text-slate-300 whitespace-nowrap">{e.date}</td>
                  <td className="p-3 whitespace-nowrap"><span className="px-2 py-0.5 bg-slate-800 text-slate-300 text-[10px] font-mono rounded">{CATEGORY_LABEL[e.category] || e.category}</span></td>
                  <td className="p-3 max-w-xs">
                    <span className={`font-medium text-white ${e.voided ? 'line-through' : ''}`}>{e.supplier}</span>
                    <span className="block text-slate-400 truncate">{e.description}</span>
                    {e.voided && <span className="text-[10px] font-bold text-rose-300">VOIDED: {e.voided.reason}</span>}
                  </td>
                  <td className="p-3 font-mono text-slate-400 whitespace-nowrap">{e.receiptNo || '—'}</td>
                  <td className="p-3 text-slate-400 max-w-40 truncate">{e.fundingDetail || e.fundingSource}</td>
                  <td className={`p-3 font-mono font-bold text-right whitespace-nowrap ${e.voided ? 'text-slate-500 line-through' : 'text-emerald-400'}`}>{formatPesos(e.amountCents)}</td>
                  <td className="p-3 whitespace-nowrap text-slate-400">
                    {e.receipts.length > 0 ? <span className="inline-flex items-center gap-1 text-emerald-300"><Paperclip className="w-3 h-3" />{e.receipts.length}</span> : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {form && (
        <ExpenseFormModal
          tenantId={tenantId} actor={actor}
          projects={[projectOption]}
          suppliers={deriveSuppliers(entries)}
          cheques={deriveChequeOptions(entries)}
          bankAccounts={deriveCompanyBankAccounts(entries)}
          defaultProjectId={project.id}
          existing={form.existing}
          onClose={() => setForm(null)}
          onSaved={(en) => { reload(); setOpenId(en.id); }}
        />
      )}
      {opened && (
        <EntryDetailModal
          entry={opened} projectLabel={projectOption.label} tenantId={tenantId} actor={actor} allEntries={entries}
          onOpenEntry={(id) => setOpenId(id)} onClose={() => setOpenId(null)}
          onEdit={(en) => { setOpenId(null); if (en.kind === 'EXPENSE') setForm({ existing: en }); }}
          onChanged={() => reload()} canEdit={allowEdit} canVoid={allowVoid}
        />
      )}
    </div>
  );
};

export default ProjectLedgerPanel;
