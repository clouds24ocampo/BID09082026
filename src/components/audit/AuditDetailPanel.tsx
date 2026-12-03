import React, { useEffect, useRef } from 'react';
import { ArrowRight, CheckCircle2, AlertTriangle, ExternalLink, ShieldCheck, X, Receipt, FileText, DollarSign } from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  manilaDate,
  manilaTime,
  requestOpenRecord,
  resolveAuditTarget,
  type AuditIntegrity,
  type AuditLogEntry,
} from '../../utils/auditStore';
import { getInventoryItem, INVENTORY_CATEGORY_LABELS, INVENTORY_STATUS_LABELS } from '../../utils/inventoryStore';
import { formatPesos } from '../../utils/ledgerMoney';
import { getEntry } from '../../utils/ledgerStore';

interface AuditDetailPanelProps {
  log: AuditLogEntry;
  tenantId: string;
  integrity: AuditIntegrity;
  ledgerEntryIds: ReadonlySet<string>;
  onOpenLedger: (entryId: string) => void;
  onNavigate?: (tab: string) => void;
  onClose: () => void;
}

const show = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '(empty)';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 300 ? `${s.slice(0, 300)}...` : s;
};

type Change = { field: string; from: unknown; to: unknown };

/** Before/after pairs recorded with the event: explicit `changes` first, else matching keys of `before` / `after`. */
function readChanges(details: Record<string, unknown> | undefined): Change[] {
  if (!details) return [];
  const changes = details.changes;
  if (changes && typeof changes === 'object') {
    return Object.entries(changes as Record<string, { from?: unknown; to?: unknown }>).map(([field, c]) => ({ field, from: c?.from, to: c?.to }));
  }
  const before = (details.before ?? {}) as Record<string, unknown>;
  const after = (details.after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].map((field) => ({ field, from: before[field], to: after[field] }));
}

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{label}</dt>
    <dd className="mt-1 break-words text-xs font-semibold text-slate-100">{children}</dd>
  </div>
);

export const AuditDetailPanel: React.FC<AuditDetailPanelProps> = ({ log, tenantId, integrity, ledgerEntryIds, onOpenLedger, onNavigate, onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const item = log.entityType === 'INVENTORY' ? getInventoryItem(tenantId, log.entityId) : null;
  const target = resolveAuditTarget(log, { ledgerEntryIds, inventoryItemIds: item ? [item.id] : [] });
  const ledgerId = target.kind === 'LEDGER' ? target.entryId : (log.details?.entryId as string) || (ledgerEntryIds.has(log.entityId) ? log.entityId : null);
  const ledgerEntry = ledgerId ? getEntry(tenantId, ledgerId) : null;
  const changes = readChanges(log.details);
  const brokenHere = !integrity.valid && integrity.tamperedSequence !== undefined && log.sequence >= integrity.tamperedSequence;
  const project = (log.details?.projectTitle ?? log.details?.projectRef ?? log.details?.projectId) as string | undefined;
  const snapshot = log.details ? Object.fromEntries(Object.entries(log.details).filter(([k]) => k !== 'changes' && k !== 'before' && k !== 'after')) : {};

  const openModule = (tab: string) => {
    requestOpenRecord({ entityType: log.entityType, entityId: log.entityId });
    onNavigate?.(tab);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/70" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-detail-title"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-700 bg-slate-900 shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-800 bg-slate-950 px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <p className="font-mono text-[11px] text-slate-400">
              Record #{String(log.sequence).padStart(4, '0')} | {AUDIT_ENTITY_LABELS[log.entityType] ?? log.entityType}
            </p>
            <h2 id="audit-detail-title" className="mt-0.5 break-words text-base font-black text-white">
              {AUDIT_ACTION_LABELS[log.action] ?? log.action}: {log.entityName}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close audit record details"
            className="shrink-0 cursor-pointer rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-xs sm:px-5">
          <p className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-sm font-medium leading-relaxed text-slate-100">{log.summary}</p>

          <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <Field label="Who">
              {log.actor.name}
              <span className="block text-[11px] font-normal text-slate-400">{[log.actor.role, log.actor.email].filter(Boolean).join(' | ') || 'No role recorded'}</span>
            </Field>
            <Field label="When (Philippine time)">
              <span className="font-mono">{manilaDate(log.timestamp) || log.date} {manilaTime(log.timestamp) || log.time}</span>
              <span className="block font-mono text-[10px] font-normal text-slate-500">{log.timestamp}</span>
            </Field>
            <Field label="Module">{AUDIT_ENTITY_LABELS[log.entityType] ?? log.entityType}</Field>
            <Field label="Record ID"><span className="font-mono">{log.entityId || 'none'}</span></Field>
            {project && <Field label="Project / reference">{project}</Field>}
          </dl>

          <section aria-label="Before and after values">
            <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">What changed</h3>
            {changes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-700 p-3 text-slate-400">
                No before/after values were recorded for this event. The summary above is the permanent record.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
                      <th scope="col" className="px-3 py-2">Field</th>
                      <th scope="col" className="px-3 py-2">Before</th>
                      <th scope="col" className="px-3 py-2">After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {changes.map((c) => (
                      <tr key={c.field} className="align-top">
                        <th scope="row" className="whitespace-nowrap px-3 py-2 font-mono text-[11px] font-semibold text-slate-300">{c.field}</th>
                        <td className="break-words px-3 py-2 text-rose-300">{show(c.from)}</td>
                        <td className="break-words px-3 py-2 text-emerald-300">{show(c.to)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="The record today" className="rounded-xl border border-blue-800/60 bg-blue-950/30 p-3.5">
            <h3 className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-300">The record today</h3>
            {(target.kind === 'LEDGER' || ledgerEntry) && (
              <div className="space-y-3">
                {ledgerEntry ? (() => {
                  const e = ledgerEntry as any;
                  const totalCents = typeof e.amountCents === 'number' ? e.amountCents : (typeof e.totalCents === 'number' ? e.totalCents : 0);
                  const refNo = e.referenceNo || e.voucherNo || e.chequeNo || e.id;
                  const partyName = e.payee || e.supplier || e.payer || '(None)';
                  const statusLabel = e.status || (e.cleared ? 'CLEARED' : 'RECORDED');

                  return (
                    <div className="rounded-xl border border-blue-700/60 bg-blue-950/60 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                            <DollarSign className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-bold text-white text-xs">Financial Transaction Details</div>
                            <div className="text-[10px] text-slate-400">Ref: {refNo}</div>
                          </div>
                        </div>
                        <span className="font-mono text-base font-black text-emerald-400">
                          {formatPesos(totalCents)}
                        </span>
                      </div>

                      <dl className="grid grid-cols-2 gap-2.5 text-slate-200 text-xs">
                        <div>
                          <dt className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Classification</dt>
                          <dd className="font-semibold text-slate-100 flex items-center gap-1.5 mt-0.5">
                            <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 text-[10px] font-mono">
                              {ledgerEntry.kind}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                              {statusLabel}
                            </span>
                          </dd>
                        </div>

                        <div>
                          <dt className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Payee / Payer</dt>
                          <dd className="font-semibold text-slate-100 truncate mt-0.5" title={partyName}>
                            {partyName}
                          </dd>
                        </div>

                        {ledgerEntry.projectRef && (
                          <div>
                            <dt className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Project</dt>
                            <dd className="text-slate-300 font-mono text-[11px] truncate mt-0.5">
                              {ledgerEntry.projectRef}
                            </dd>
                          </div>
                        )}

                        {refNo && (
                          <div>
                            <dt className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">Voucher / Check</dt>
                            <dd className="text-slate-300 font-mono text-[11px] truncate mt-0.5">
                              {refNo}
                            </dd>
                          </div>
                        )}
                      </dl>

                      <div className="pt-2.5 border-t border-blue-900/50 flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-[10px] text-slate-400 flex items-center gap-1.5 font-medium">
                          <Receipt className="w-3.5 h-3.5 text-blue-400" />
                          <span>{e.receipts?.length || 0} receipt attachment(s)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenLedger(ledgerEntry.id)}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-bold text-white transition shadow-sm"
                        >
                          <FileText className="h-3.5 w-3.5" aria-hidden />
                          <span>View Full Transaction Voucher</span>
                        </button>
                      </div>
                    </div>
                  );
                })() : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-slate-200">This transaction exists in the ledger. Open it to inspect vouchers, lines, and attached receipts.</p>
                    <button
                      type="button"
                      onClick={() => onOpenLedger(target.kind === 'LEDGER' ? target.entryId : log.entityId)}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 font-bold text-white hover:bg-blue-500"
                    >
                      <span>Open Transaction</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                )}
              </div>
            )}
            {target.kind === 'INVENTORY' && item && (
              <div className="space-y-2">
                <dl className="grid grid-cols-2 gap-2 text-slate-200">
                  <div><dt className="text-[10px] text-slate-400">Item</dt><dd className="font-semibold">{item.name}</dd></div>
                  <div><dt className="text-[10px] text-slate-400">Status</dt><dd className="font-semibold">{INVENTORY_STATUS_LABELS[item.status]}</dd></div>
                  <div><dt className="text-[10px] text-slate-400">Category</dt><dd>{INVENTORY_CATEGORY_LABELS[item.category]}</dd></div>
                  <div><dt className="text-[10px] text-slate-400">Valuation</dt><dd className="font-mono">{formatPesos(item.totalCostCents)}</dd></div>
                  {item.serialNo && <div><dt className="text-[10px] text-slate-400">Serial</dt><dd className="font-mono">{item.serialNo}</dd></div>}
                  {item.macAddress && <div><dt className="text-[10px] text-slate-400">MAC</dt><dd className="font-mono">{item.macAddress}</dd></div>}
                </dl>
                {onNavigate && (
                  <button type="button" onClick={() => openModule('inventory')} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 font-bold text-white hover:bg-blue-500">
                    Open in Inventory <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </div>
            )}
            {target.kind === 'ENTITY_LINK' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-slate-200">This record lives in {target.label}.</p>
                {onNavigate && (
                  <button type="button" onClick={() => openModule(target.tab)} className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 font-bold text-white hover:bg-blue-500">
                    Open in {target.label} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </button>
                )}
              </div>
            )}
            {(target.kind === 'AUDIT_ONLY' || (target.kind === 'INVENTORY' && !item)) && (
              <p className="text-slate-300">
                There is no live record to open. It was deleted, archived, or this event is not tied to a record (for example a sign-in). The stored summary and values on this page are the permanent audit copy.
              </p>
            )}
          </section>

          {Object.keys(snapshot).length > 0 && (
            <details className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-wider text-slate-400">Recorded data</summary>
              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-300">{JSON.stringify(snapshot, null, 2)}</pre>
            </details>
          )}

          <section aria-label="Cryptographic seal" className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px]">
            <p className={`flex items-center gap-1.5 font-sans text-[11px] font-bold uppercase tracking-wider ${brokenHere ? 'text-rose-300' : 'text-emerald-300'}`}>
              {brokenHere ? <AlertTriangle className="h-3.5 w-3.5" aria-hidden /> : <ShieldCheck className="h-3.5 w-3.5" aria-hidden />}
              {brokenHere ? `Chain broken at record #${integrity.tamperedSequence}` : 'Chain verified'}
              {!brokenHere && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />}
            </p>
            <div className="break-all text-sky-300"><span className="text-slate-500">Hash (SHA-256): </span>{log.hash}</div>
            <div className="break-all text-slate-400"><span className="text-slate-500">Previous hash: </span>{log.previousHash}</div>
            {brokenHere && integrity.reason && <p className="font-sans text-rose-300">{integrity.reason}</p>}
          </section>
        </div>
      </aside>
    </div>
  );
};
