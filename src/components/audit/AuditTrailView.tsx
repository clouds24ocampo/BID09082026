import React, { useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Database,
  Download,
  FileDown,
  Fingerprint,
  Layers,
  Lock,
  RefreshCw,
  Search,
  UserCheck,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { hasTabAccess } from "../../types";
import {
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  auditEvent,
  auditPresetRange,
  exportAuditCsv,
  manilaDate,
  manilaTime,
  queryAuditTrailOnDemand,
  takeOpenRecord,
  verifyAuditIntegrity,
  getAuditLogs,
  ensureSessionAuditLog,
  type AuditAction,
  type AuditEntityType,
  type AuditFilters,
  type AuditLogEntry,
  type AuditPreset,
} from "../../utils/auditStore";
import { listEntries, type LedgerEntry } from "../../utils/ledgerStore";
import { EntryDetailModal } from "../ledger/EntryDetailModal";
import { exportAuditTrailPdf } from "../../utils/reportPdfGenerators";
import { AuditDetailPanel } from "./AuditDetailPanel";
import { actionTone } from "./auditUi";
import { useAuditLive } from "./useAuditLive";

interface AuditTrailViewProps {
  onNavigateTab?: (tab: string) => void;
}

type PresetKey = AuditPreset | "CUSTOM";
const PRESETS: { key: AuditPreset; label: string }[] = [
  { key: "TODAY", label: "Today" },
  { key: "YESTERDAY", label: "Yesterday" },
  { key: "THIS_MONTH", label: "This month" },
  { key: "THIS_YEAR", label: "This year" },
  { key: "ALL", label: "All records" },
];
const PAGE = 50;

const fieldClass =
  "w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500";
const labelClass = "mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400";

/** Deny by default: the trail is shown only to users whose permissions include the Audit Trail tab. */
export const AuditTrailView: React.FC<AuditTrailViewProps> = (props) => {
  const { currentUser } = useAuth();
  if (!hasTabAccess(currentUser, "audit-trail")) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center" role="alert">
        <Lock className="mx-auto mb-3 h-10 w-10 text-slate-500" aria-hidden />
        <h1 className="text-lg font-bold text-white">Audit Trail is restricted</h1>
        <p className="mt-1 text-sm text-slate-400">Your account does not have permission to view the audit trail. Ask a company owner or manager to grant access.</p>
      </div>
    );
  }
  return <AuditTrailInner {...props} />;
};

const AuditTrailInner: React.FC<AuditTrailViewProps> = ({ onNavigateTab }) => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || "";
  const live = useAuditLive(tenantId);
  const uid = useId();

  // Draft form values; "Search" copies them into `applied`.
  const [searchQuery, setSearchQuery] = useState("");
  const [actionFilter, setActionFilter] = useState<AuditAction | "ALL">("ALL");
  const [entityFilter, setEntityFilter] = useState<AuditEntityType | "ALL">("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Today is the default view. A preset stays a preset (not fixed dates) so it follows the day at Manila midnight.
  const [applied, setApplied] = useState<{ preset: PresetKey; filters: AuditFilters; limit: number }>({
    preset: "TODAY",
    filters: {},
    limit: PAGE,
  });
  const [openLog, setOpenLog] = useState<AuditLogEntry | null>(null);
  const [ledgerEntryId, setLedgerEntryId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "error" | "info"; message: string } | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const range = useMemo(
    () => (applied.preset === "CUSTOM" ? {} : auditPresetRange(applied.preset, live.today)),
    [applied.preset, live.today],
  );
  const effective: AuditFilters = useMemo(() => ({ ...applied.filters, ...range }), [applied.filters, range]);

  // Re-query on every audit change (live.version) so new events appear without a manual refresh.
  const result = useMemo(
    () => queryAuditTrailOnDemand(tenantId, effective, applied.limit),
    // live.version is the change signal; the chain lives in storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tenantId, effective, applied.limit, live.version],
  );
  const ledgerEntries: LedgerEntry[] = useMemo(() => {
    try {
      return tenantId ? listEntries(tenantId) : [];
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, live.version]);
  const ledgerIds = useMemo(() => new Set(ledgerEntries.map((e) => e.id)), [ledgerEntries]);
  const ledgerEntry = ledgerEntryId ? ledgerEntries.find((e) => e.id === ledgerEntryId) ?? null : null;

  // The dashboard can ask for a specific audit record to be opened.
  useEffect(() => {
    const req = takeOpenRecord((r) => !!r.logId);
    if (!req?.logId) return;
    const found = getAuditLogs(tenantId).find((l) => l.id === req.logId);
    if (found) setOpenLog(found);
  }, [tenantId]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (tenantId && currentUser) {
      ensureSessionAuditLog(tenantId, {
        id: currentUser.id,
        name: currentUser.fullName,
        role: currentUser.role,
        email: currentUser.email,
      });
    }
  }, [tenantId, currentUser?.id]);

  const stats = useMemo(() => {
    const actors = new Set<string>();
    const modules = new Set<string>();
    for (const l of result.logs) {
      actors.add(l.actor.id || l.actor.name);
      modules.add(l.entityType);
    }
    return { actors: actors.size, modules: modules.size };
  }, [result.logs]);

  const applyPreset = (preset: AuditPreset) => {
    setDateFrom("");
    setDateTo("");
    if (preset === "TODAY") {
      setSearchQuery("");
      setActionFilter("ALL");
      setEntityFilter("ALL");
      setApplied({ preset: "TODAY", filters: {}, limit: PAGE });
    } else {
      setApplied({ preset, filters: { ...currentFilters() }, limit: PAGE });
    }
  };

  const currentFilters = (): AuditFilters => ({
    search: searchQuery.trim() || undefined,
    action: actionFilter,
    entityType: entityFilter,
  });

  const runSearch = () => {
    const custom = !!(dateFrom || dateTo);
    setApplied({
      preset: custom ? "CUSTOM" : applied.preset === "CUSTOM" ? "ALL" : applied.preset,
      filters: { ...currentFilters(), dateFrom: dateFrom || undefined, dateTo: dateTo || undefined },
      limit: PAGE,
    });
  };

  const resetAll = () => {
    setSearchQuery("");
    setActionFilter("ALL");
    setEntityFilter("ALL");
    setDateFrom("");
    setDateTo("");
    setApplied({ preset: "TODAY", filters: {}, limit: PAGE });
  };

  const label = useMemo(() => {
    const parts: string[] = [];
    if (applied.preset === "CUSTOM") parts.push(`Dates ${effective.dateFrom || "any"} to ${effective.dateTo || "any"}`);
    else if (applied.preset === "TODAY") parts.push(`Today ${live.today}`);
    else if (applied.preset === "ALL") parts.push("All records");
    else parts.push(`${PRESETS.find((p) => p.key === applied.preset)?.label} (${range.dateFrom} to ${range.dateTo})`);
    if (effective.search) parts.push(`Keyword "${effective.search}"`);
    if (effective.entityType && effective.entityType !== "ALL") parts.push(`Module: ${AUDIT_ENTITY_LABELS[effective.entityType]}`);
    if (effective.action && effective.action !== "ALL") parts.push(`Action: ${AUDIT_ACTION_LABELS[effective.action]}`);
    return parts.join(" | ");
  }, [applied.preset, effective, live.today, range]);

  /** Exports cover every matching record, not just the page on screen, and are themselves audited. */
  const matching = () => queryAuditTrailOnDemand(tenantId, effective, Infinity).logs;

  const handleExportCsv = () => {
    const logs = matching();
    if (logs.length === 0) {
      setNotice({ type: "info", message: "Nothing to export for the current filters." });
      return;
    }
    try {
      const blob = new Blob([exportAuditCsv(logs)], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `bidocs-audit-trail-${manilaDate()}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      auditEvent({
        action: "EXPORT",
        entityType: "REPORT",
        entityId: "audit-trail-csv",
        entityName: "Audit trail CSV",
        summary: `Exported ${logs.length} audit records to CSV (${label})`,
        details: { format: "CSV", records: logs.length, filter: label },
      });
      setNotice({ type: "success", message: `Exported ${logs.length} audit records to CSV.` });
    } catch {
      setNotice({ type: "error", message: "Failed to export the audit trail to CSV." });
    }
  };

  const handleExportPdf = () => {
    const logs = matching();
    if (logs.length === 0) {
      setNotice({ type: "info", message: "Nothing to export for the current filters." });
      return;
    }
    try {
      exportAuditTrailPdf({
        tenantName: currentTenant?.companyName || "Company",
        logs,
        integrity: live.integrity,
        filterSummary: label,
      });
      auditEvent({
        action: "EXPORT",
        entityType: "REPORT",
        entityId: "audit-trail-pdf",
        entityName: "Audit trail PDF",
        summary: `Exported ${logs.length} audit records to PDF (${label})`,
        details: { format: "PDF", records: logs.length, filter: label },
      });
      setNotice({ type: "success", message: `Exported ${logs.length} audit records to PDF.` });
    } catch {
      setNotice({ type: "error", message: "Failed to export the audit trail to PDF." });
    }
  };

  const handleVerifyChain = () => {
    setIsVerifying(true);
    try {
      const r = verifyAuditIntegrity(tenantId);
      setNotice(
        r.valid
          ? { type: "success", message: `Chain verified: all ${r.total} records are linked and unaltered.` }
          : { type: "error", message: `Integrity alert: chain broken at record #${r.tamperedSequence ?? 1}. ${r.reason ?? ""}` },
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const hasFilters = applied.preset !== "TODAY" || Object.values(applied.filters).some((v) => v && v !== "ALL");
  const integrity = live.integrity;

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-3 py-4 pb-24 sm:px-6 sm:py-6">
      {notice && (
        <div
          role="status"
          className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-sm font-semibold ${
            notice.type === "success"
              ? "border-emerald-700/80 bg-emerald-950/90 text-emerald-200"
              : notice.type === "error"
              ? "border-rose-700/80 bg-rose-950/90 text-rose-200"
              : "border-blue-700/80 bg-blue-950/90 text-blue-200"
          }`}
        >
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 cursor-pointer rounded bg-black/30 px-2 py-1 text-xs uppercase tracking-wider text-slate-200 hover:bg-black/50">
            Dismiss
          </button>
        </div>
      )}

      {live.unsavedWrites > 0 && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-amber-700/70 bg-amber-950/60 p-3 text-xs font-semibold text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{live.unsavedWrites} audit record(s) could not be saved because browser storage is full or blocked. They will be retried on the next action. Free up storage space.</span>
        </div>
      )}

      <header className="rounded-3xl border border-sky-800/50 bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950/60 p-4 shadow-xl sm:p-6">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-2.5">
              <span className="rounded-xl border border-sky-500/20 bg-sky-500/10 p-2 text-sky-400">
                <Fingerprint className="h-6 w-6" aria-hidden />
              </span>
              <h1 className="text-xl font-black tracking-tight text-white sm:text-2xl">Audit Trail</h1>
            </div>
            <p className="max-w-3xl text-sm leading-relaxed text-slate-300">
              Every sign-in, change, upload, export and approval is recorded here in a tamper-evident chain. Records are never deleted: each day stays searchable by date, and clicking a row shows the full transaction.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleVerifyChain} disabled={isVerifying} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-sky-300 hover:bg-slate-700 hover:text-white disabled:opacity-60">
              <RefreshCw className={`h-3.5 w-3.5 ${isVerifying ? "animate-spin" : ""}`} aria-hidden />
              Verify integrity
            </button>
            <button type="button" onClick={handleExportPdf} className="flex cursor-pointer items-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-xs font-bold text-white hover:bg-rose-600">
              <FileDown className="h-3.5 w-3.5" aria-hidden />
              Export PDF
            </button>
            <button type="button" onClick={handleExportCsv} className="flex cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-500">
              <Download className="h-3.5 w-3.5" aria-hidden />
              Export CSV
            </button>
          </div>
        </div>
      </header>

      <section aria-label="Audit summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={`rounded-2xl border p-4 ${integrity.valid ? "border-emerald-800/60 bg-emerald-950/40" : "border-rose-800/80 bg-rose-950/50"}`}>
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-400"><Lock className="h-3.5 w-3.5" aria-hidden /> Hash chain</span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${integrity.valid ? "border-emerald-700/60 bg-emerald-900/80 text-emerald-300" : "border-rose-700/60 bg-rose-900/80 text-rose-300"}`}>
              {integrity.valid ? "OK" : "Tampered"}
            </span>
          </div>
          <div className="flex items-center gap-2 text-lg font-black text-white">
            {integrity.valid ? <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden /> : <AlertTriangle className="h-5 w-5 text-rose-400" aria-hidden />}
            {integrity.valid ? "Unbroken chain" : "Hash mismatch"}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            {integrity.valid ? `All ${integrity.total} records are chained with SHA-256.` : `Record #${integrity.tamperedSequence ?? 1}: ${integrity.reason ?? "fails verification"}`}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400"><Database className="h-3.5 w-3.5 text-blue-400" aria-hidden /> Matching records</div>
          <div className="font-mono text-2xl font-black text-white">{result.totalMatches}</div>
          <p className="mt-1.5 text-[11px] text-slate-400">{live.summary.total} today | {result.totalInChain} in total</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400"><UserCheck className="h-3.5 w-3.5 text-purple-400" aria-hidden /> Users shown</div>
          <div className="font-mono text-2xl font-black text-white">{stats.actors}</div>
          <p className="mt-1.5 text-[11px] text-slate-400">{live.summary.users} active today</p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-400"><Layers className="h-3.5 w-3.5 text-amber-400" aria-hidden /> Modules shown</div>
          <div className="font-mono text-2xl font-black text-white">{stats.modules}</div>
          <p className="mt-1.5 text-[11px] text-slate-400">Bids, vault, ledger, inventory, settings</p>
        </div>
      </section>

      <section aria-label="Search and filter" className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/90 p-4 shadow-lg sm:p-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Date presets">
          <span className="mr-1 text-[10px] font-bold uppercase text-slate-400">Show</span>
          {PRESETS.map((p) => {
            const on = applied.preset === p.key;
            return (
              <button
                key={p.key}
                type="button"
                aria-pressed={on}
                onClick={() => applyPreset(p.key)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${on ? "border-sky-500 bg-sky-600 text-white" : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white"}`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <form
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            runSearch();
          }}
        >
          <div className="sm:col-span-2 lg:col-span-1">
            <label htmlFor={`${uid}-q`} className={labelClass}>Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" aria-hidden />
              <input id={`${uid}-q`} type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Keyword, user, record, reference" className={`${fieldClass} pl-9`} />
            </div>
          </div>
          <div>
            <label htmlFor={`${uid}-a`} className={labelClass}>Action</label>
            <select id={`${uid}-a`} value={actionFilter} onChange={(e) => setActionFilter(e.target.value as AuditAction | "ALL")} className={fieldClass}>
              <option value="ALL">All actions</option>
              {(Object.keys(AUDIT_ACTION_LABELS) as AuditAction[]).map((a) => (
                <option key={a} value={a}>{AUDIT_ACTION_LABELS[a]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-m`} className={labelClass}>Module</label>
            <select id={`${uid}-m`} value={entityFilter} onChange={(e) => setEntityFilter(e.target.value as AuditEntityType | "ALL")} className={fieldClass}>
              <option value="ALL">All modules</option>
              {(Object.keys(AUDIT_ENTITY_LABELS) as AuditEntityType[]).map((t) => (
                <option key={t} value={t}>{AUDIT_ENTITY_LABELS[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${uid}-f`} className={labelClass}>From date</label>
            <input id={`${uid}-f`} type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={fieldClass} />
          </div>
          <div>
            <label htmlFor={`${uid}-t`} className={labelClass}>To date</label>
            <input id={`${uid}-t`} type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={fieldClass} />
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-5">
            <button type="submit" className="flex cursor-pointer items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-bold text-white hover:bg-sky-500">
              <Search className="h-3.5 w-3.5" aria-hidden /> Search
            </button>
            {hasFilters && (
              <button type="button" onClick={resetAll} className="cursor-pointer rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
                Back to today
              </button>
            )}
            <span className="text-[11px] text-slate-400">Dates are Philippine time (Asia/Manila).</span>
          </div>
        </form>
      </section>

      <section aria-label="Audit records" className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-3 shadow-lg sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2 text-xs text-slate-400">
          <span className="flex items-center gap-2" aria-live="polite">
            <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden />
            Showing <strong className="text-white">{result.logs.length}</strong> of {result.totalMatches} | {label}
          </span>
          {result.totalMatches > result.logs.length && (
            <button type="button" onClick={() => setApplied((a) => ({ ...a, limit: a.limit + PAGE }))} className="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-slate-700 hover:text-white">
              Load {PAGE} more
            </button>
          )}
        </div>

        {result.logs.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <Database className="mx-auto mb-2 h-8 w-8 text-slate-600" aria-hidden />
            <p className="text-sm font-semibold text-slate-300">
              {applied.preset === "TODAY" && !hasFilters ? `No activity recorded yet today (${live.today}).` : "No audit records match these filters."}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {result.totalInChain} records are stored in total. Choose another date or press All records to see them.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Audit records, newest first. Select a row to open the full transaction.</caption>
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <th scope="col" className="px-3 py-3">Time</th>
                  <th scope="col" className="hidden px-3 py-3 md:table-cell">User</th>
                  <th scope="col" className="px-3 py-3">Action</th>
                  <th scope="col" className="px-3 py-3">Module and record</th>
                  <th scope="col" className="hidden px-3 py-3 lg:table-cell">Summary</th>
                  <th scope="col" className="hidden px-3 py-3 xl:table-cell">Hash</th>
                  <th scope="col" className="px-3 py-3"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-200">
                {result.logs.map((log) => (
                  <tr
                    key={log.id}
                    onClick={() => setOpenLog(log)}
                    className="cursor-pointer transition hover:bg-slate-800/50"
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[11px]">
                      <div className="font-semibold text-slate-100">{manilaDate(log.timestamp) || log.date}</div>
                      <div className="text-[10px] text-slate-500">{manilaTime(log.timestamp) || log.time}</div>
                      <div className="mt-0.5 text-[10px] text-slate-500 md:hidden">{log.actor.name}</div>
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 md:table-cell">
                      <span className="block font-semibold text-slate-100">{log.actor.name}</span>
                      {log.actor.role && <span className="block text-[10px] text-slate-400">{log.actor.role}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`inline-block whitespace-nowrap rounded border px-2 py-0.5 text-[10px] font-bold ${actionTone(log.action)}`}>
                        {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                      </span>
                    </td>
                    <td className="max-w-[10rem] px-3 py-2.5 sm:max-w-xs">
                      <span className="block text-[10px] font-bold uppercase text-slate-400">{AUDIT_ENTITY_LABELS[log.entityType] ?? log.entityType}</span>
                      <span className="block truncate font-semibold text-sky-300" title={log.entityName}>{log.entityName}</span>
                    </td>
                    <td className="hidden max-w-md px-3 py-2.5 leading-snug lg:table-cell">{log.summary}</td>
                    <td className="hidden whitespace-nowrap px-3 py-2.5 font-mono text-[11px] text-sky-400 xl:table-cell" title={log.hash}>
                      {log.hash.slice(0, 8)}...{log.hash.slice(-6)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {Boolean(ledgerIds.has(log.entityId) || (log.details?.entryId && ledgerIds.has(String(log.details.entryId)))) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const id = ledgerIds.has(log.entityId) ? log.entityId : String(log.details?.entryId);
                              setLedgerEntryId(id);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-emerald-700/90 hover:bg-emerald-600 px-2 py-1.5 text-[10px] font-bold text-white transition shadow-xs"
                            title={`Open transaction voucher directly for ${log.entityName}`}
                          >
                            <span>View Tx</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenLog(log);
                          }}
                          aria-label={`Open record #${log.sequence}: ${log.entityName}`}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-blue-500 transition shadow-xs"
                        >
                          <span className="hidden sm:inline">Details</span>
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {openLog && (
        <AuditDetailPanel
          log={openLog}
          tenantId={tenantId}
          integrity={integrity}
          ledgerEntryIds={ledgerIds}
          onOpenLedger={(id) => setLedgerEntryId(id)}
          onNavigate={onNavigateTab}
          onClose={() => setOpenLog(null)}
        />
      )}

      {/* Read-only: the audit trail never edits, voids or restores a ledger entry. */}
      {ledgerEntry && (
        <EntryDetailModal
          entry={ledgerEntry}
          projectLabel={ledgerEntry.projectId}
          tenantId={tenantId}
          actor={{ id: "audit-viewer", name: "Audit viewer" }}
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

export default AuditTrailView;
