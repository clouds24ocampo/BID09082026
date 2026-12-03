import React, { useState, useMemo, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ShieldCheck,
  Search,
  History,
  Clock,
  ExternalLink,
  ChevronRight,
  DollarSign,
  FileText,
  RotateCcw,
} from 'lucide-react';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  manilaDate,
  manilaTime,
  getAuditLogs,
  ensureSessionAuditLog,
  type AuditLogEntry,
} from '../../utils/auditStore';
import { actionTone } from './auditUi';
import { useAuditLive } from './useAuditLive';
import { listEntries, type LedgerEntry } from '../../utils/ledgerStore';
import { EntryDetailModal } from '../ledger/EntryDetailModal';
import { AuditDetailPanel } from './AuditDetailPanel';
import { useAuth } from '../../context/AuthContext';

interface TodayAuditFeedProps {
  tenantId: string;
  /** Whether the signed-in user may see the audit trail (Audit Trail tab permission). Denied by default. */
  canView: boolean;
  go: (tab: string) => void;
}

const FIRST = 25;

/** Live "what happened today" real-time audit feed and backtrack explorer for the dashboard. */
export const TodayAuditFeed: React.FC<TodayAuditFeedProps> = ({ tenantId, canView, go }) => {
  const { currentUser } = useAuth();
  const live = useAuditLive(canView ? tenantId : '');
  const [feedMode, setFeedMode] = useState<'TODAY' | 'BACKTRACK'>('TODAY');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [openLog, setOpenLog] = useState<AuditLogEntry | null>(null);
  const [ledgerEntryId, setLedgerEntryId] = useState<string | null>(null);

  // Guarantee login footprint is registered in the chain for today
  useEffect(() => {
    if (tenantId && currentUser && canView) {
      ensureSessionAuditLog(tenantId, {
        id: currentUser.id,
        name: currentUser.fullName,
        role: currentUser.role,
        email: currentUser.email,
      });
    }
  }, [tenantId, currentUser?.id, canView]);

  const ledgerEntries = useMemo(() => (tenantId ? listEntries(tenantId) : []), [tenantId, live.version]);
  const ledgerIds = useMemo(() => new Set(ledgerEntries.map((e) => e.id)), [ledgerEntries]);
  const ledgerEntry = useMemo(
    () => (ledgerEntryId ? ledgerEntries.find((e) => e.id === ledgerEntryId) ?? null : null),
    [ledgerEntries, ledgerEntryId],
  );

  const allLogs = useMemo(() => {
    if (!tenantId || !canView) return [];
    const raw = getAuditLogs(tenantId);
    return [...raw].reverse();
  }, [tenantId, canView, live.version]);

  const { integrity, summary, todayLogs } = live;

  // Filter logs according to mode and search query (declared unconditionally before any early return)
  const displayedLogs = useMemo(() => {
    if (!canView) return [];
    let source = feedMode === 'TODAY' ? todayLogs : allLogs;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      source = source.filter(
        (l) =>
          l.summary.toLowerCase().includes(q) ||
          l.entityName.toLowerCase().includes(q) ||
          l.actor.name.toLowerCase().includes(q) ||
          l.action.toLowerCase().includes(q) ||
          l.entityType.toLowerCase().includes(q) ||
          l.hash.toLowerCase().includes(q) ||
          JSON.stringify(l.details || {}).toLowerCase().includes(q),
      );
    }
    return source;
  }, [canView, feedMode, todayLogs, allLogs, searchQuery]);

  if (!canView) {
    return (
      <p className="rounded-xl border border-dashed border-slate-700 p-4 text-xs text-slate-400">
        The cryptographic audit trail is visible to owners, managers, and authorized auditors.
      </p>
    );
  }

  const rows = showAll ? displayedLogs : displayedLogs.slice(0, FIRST);
  const topActions = Object.entries(summary.byAction).sort((a, b) => b[1] - a[1]).slice(0, 4);

  return (
    <div className="space-y-4">
      {/* Cryptographic Hash Chain Status Banner */}
      <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/80 p-4 text-xs sm:flex-row sm:items-center shadow-lg">
        <div className="flex min-w-0 items-start gap-3">
          {integrity.valid ? (
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              <ShieldCheck className="h-5 w-5" aria-hidden />
            </div>
          ) : (
            <div className="p-2 rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/30">
              <AlertTriangle className="h-5 w-5" aria-hidden />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-white text-sm">System-Wide Cryptographic Hash Chain</span>
              <span
                role="status"
                className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  integrity.valid
                    ? 'border-emerald-700/60 bg-emerald-950/80 text-emerald-300'
                    : 'border-rose-700/60 bg-rose-950/80 text-rose-300'
                }`}
              >
                {integrity.valid ? 'SHA-256 VERIFIED' : `TAMPERED at #${integrity.tamperedSequence ?? 1}`}
              </span>
              {integrity.valid && <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden />}
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {integrity.valid
                ? `${integrity.total} sequential digital footprints permanently sealed with SHA-256 hashes. Tamper-evident & non-repudiable.`
                : integrity.reason}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => go('audit-trail')}
            className="flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-sky-600/20 transition cursor-pointer"
          >
            <span>Full Audit Trail View</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {live.unsavedWrites > 0 && (
        <p role="alert" className="rounded-xl border border-amber-700/70 bg-amber-950/60 p-3 text-xs font-semibold text-amber-200">
          {live.unsavedWrites} audit record(s) queued for retry.
        </p>
      )}

      {/* Real-Time Live Feed Controls & Backtrack Mode Switch */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setFeedMode('TODAY')}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              feedMode === 'TODAY'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span>Today's Real-Time Trail ({live.today})</span>
          </button>

          <button
            type="button"
            onClick={() => setFeedMode('BACKTRACK')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              feedMode === 'BACKTRACK'
                ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Backtrack Full History ({allLogs.length})</span>
          </button>
        </div>

        {/* Search Bar for Backtracking */}
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" aria-hidden />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={feedMode === 'TODAY' ? "Filter today's events..." : 'Backtrack user, plate, voucher, ref...'}
            className="w-full rounded-xl border border-slate-800 bg-slate-900/90 py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Daily Summary & Actions Breakdown */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-slate-300 font-semibold flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-blue-400" />
            {feedMode === 'TODAY' ? (
              <>
                <span>Today's Activity:</span>
                <span className="text-white font-bold">{summary.total}</span> events by{' '}
                <span className="text-white font-bold">{summary.users}</span> active user(s)
              </>
            ) : (
              <>
                <span>Matching Records:</span>
                <span className="text-white font-bold">{displayedLogs.length}</span> of {allLogs.length} historical events
              </>
            )}
          </span>

          {feedMode === 'TODAY' && (
            <span className="text-[10px] text-slate-500 font-mono">
              Auto-rolls over to next day at 00:00 Manila time
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {topActions.map(([action, n]) => (
            <span
              key={action}
              className="rounded-lg border border-slate-800 bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-slate-300"
            >
              {AUDIT_ACTION_LABELS[action as keyof typeof AUDIT_ACTION_LABELS] ?? action}: {n}
            </span>
          ))}
        </div>
      </div>

      {/* Log Feed Rows */}
      {displayedLogs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400 space-y-1">
          <History className="w-6 h-6 mx-auto text-slate-600 mb-1" />
          <p className="font-semibold text-slate-300">
            {feedMode === 'TODAY'
              ? `No activity recorded yet for today (${live.today}).`
              : 'No historical records match your search filter.'}
          </p>
          <p className="text-[11px] text-slate-500">
            Sign-ins, financial transactions, vehicle dispatches, and document edits appear here instantly in real time.
          </p>
        </div>
      ) : (
        <ul className="space-y-1.5" aria-label="Real-time audit trail events">
          {rows.map((log) => {
            const hasLedger = Boolean(ledgerIds.has(log.entityId) || (log.details?.entryId && ledgerIds.has(String(log.details.entryId))));

            return (
              <li key={log.id}>
                <div
                  onClick={() => setOpenLog(log)}
                  className="grid w-full cursor-pointer grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 rounded-xl border border-slate-800 bg-slate-900/60 hover:bg-slate-850 hover:border-slate-700 p-2.5 sm:px-3.5 transition group"
                  title={`Click to view full audited transaction (Record #${log.sequence})`}
                >
                  <div className="font-mono text-[11px] text-slate-400 flex items-center gap-1.5">
                    <span className="text-slate-200 font-medium">{manilaDate(log.timestamp) || log.date}</span>
                    <span className="text-slate-500">{manilaTime(log.timestamp) || log.time}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap sm:flex-nowrap">
                      <span className="truncate font-bold text-white text-xs shrink-0 max-w-[10rem]">
                        {log.actor.name}
                      </span>
                      <span
                        className={`w-fit whitespace-nowrap rounded border px-1.5 py-0.2 text-[10px] font-bold ${actionTone(
                          log.action,
                        )}`}
                      >
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </span>
                      <span className="text-slate-400 text-xs truncate">
                        <span className="text-slate-500 font-semibold">{AUDIT_ENTITY_LABELS[log.entityType] ?? log.entityType}:</span>{' '}
                        <span className="text-sky-300 font-medium group-hover:underline">{log.entityName}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                      {hasLedger && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const id = ledgerIds.has(log.entityId) ? log.entityId : String(log.details?.entryId);
                            setLedgerEntryId(id);
                          }}
                          className="px-2 py-1 rounded bg-emerald-700/80 hover:bg-emerald-600 text-white text-[10px] font-bold transition flex items-center gap-1 shadow-xs cursor-pointer"
                          title="View transaction voucher & receipts directly"
                        >
                          <DollarSign className="w-3 h-3" />
                          <span>View Tx</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenLog(log);
                        }}
                        className="px-2.5 py-1 rounded bg-slate-800 hover:bg-blue-600 text-slate-300 hover:text-white text-[11px] font-semibold transition flex items-center gap-1 cursor-pointer"
                      >
                        <span>Details</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {displayedLogs.length > FIRST && (
        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="cursor-pointer text-xs font-bold text-sky-400 hover:text-sky-300 transition"
          >
            {showAll ? 'Show fewer rows' : `Show all ${displayedLogs.length} events`}
          </button>
          <span className="text-[11px] text-slate-500">
            Showing {rows.length} of {displayedLogs.length}
          </span>
        </div>
      )}

      {/* Interactive Audit Record & Transaction Details Modal */}
      {openLog && (
        <AuditDetailPanel
          log={openLog}
          tenantId={tenantId}
          integrity={integrity}
          ledgerEntryIds={ledgerIds}
          onOpenLedger={(id) => setLedgerEntryId(id)}
          onNavigate={(tab) => go(tab)}
          onClose={() => setOpenLog(null)}
        />
      )}

      {/* Direct Ledger Voucher & Receipt Inspection Modal */}
      {ledgerEntry && (
        <EntryDetailModal
          entry={ledgerEntry}
          projectLabel={ledgerEntry.projectId}
          tenantId={tenantId}
          actor={{ id: currentUser?.id || 'audit-viewer', name: currentUser?.fullName || 'Audit viewer' }}
          allEntries={ledgerEntries}
          onOpenEntry={(id) => setLedgerEntryId(id)}
          onClose={() => setLedgerEntryId(null)}
          canEdit={false}
          canVoid={false}
        />
      )}
    </div>
  );
};
