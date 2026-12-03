import React, { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus2, Pencil, Search, Trash2, Receipt, Truck, Copy, FileDown, FileText, ChevronDown, X } from "lucide-react";
import { manilaDay, type SavedPowSummary, type PowDocumentMode } from "../../../utils/powRegistry";
import { MODE_LABEL } from "../../../utils/powDocs";

type Filter = "ALL" | PowDocumentMode;
type SimpleTarget = "INVOICE" | "DELIVERY_RECEIPT";

const peso = (n: number) => `₱${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const BADGE: Record<PowDocumentMode, string> = {
  POW: "bg-blue-900/60 text-blue-300 border border-blue-700/60",
  QUOTATION: "bg-emerald-900/60 text-emerald-300 border border-emerald-700/60",
  INVOICE: "bg-violet-900/60 text-violet-300 border border-violet-700/60",
  DELIVERY_RECEIPT: "bg-amber-900/60 text-amber-300 border border-amber-700/60",
};
const SHORT: Record<PowDocumentMode, string> = { POW: "POW", QUOTATION: "QUOTATION", INVOICE: "INVOICE", DELIVERY_RECEIPT: "DR" };

interface Props {
  docs: SavedPowSummary[];
  onNew: (mode: PowDocumentMode) => void;
  /** New Invoice / DR with the items copied from a saved document. */
  onNewFrom: (target: SimpleTarget, source: SavedPowSummary) => void;
  onEdit: (doc: SavedPowSummary) => void;
  onDuplicate: (doc: SavedPowSummary) => void;
  onDownload: (doc: SavedPowSummary, format: "pdf" | "word") => void;
  onDelete: (doc: SavedPowSummary) => void;
  /** Shown while a dashboard download is being compiled. */
  busyKey?: string;
}

/** All POW / Quotation / Invoice / Delivery Receipt transactions: filter, open, duplicate, download, delete. */
export const PowDashboard: React.FC<Props> = ({ docs, onNew, onNewFrom, onEdit, onDuplicate, onDownload, onDelete, busyKey }) => {
  const [filter, setFilter] = useState<Filter>("ALL");
  const [status, setStatus] = useState("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<"" | SimpleTarget>("");
  const [picker, setPicker] = useState<null | { target: SimpleTarget; type: PowDocumentMode }>(null);
  const [pickQuery, setPickQuery] = useState("");
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu && !picker) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu("");
        setPicker(null);
      }
    };
    const onDown = (e: MouseEvent) => {
      if (menu && menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenu("");
      }
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [menu, picker]);

  const stats = useMemo(() => {
    const by = (m: PowDocumentMode) => docs.filter((d) => d.mode === m);
    const sum = (xs: SavedPowSummary[]) => xs.reduce((a, d) => a + (d.grandTotal || d.materialTotal), 0);
    return (["POW", "QUOTATION", "INVOICE", "DELIVERY_RECEIPT"] as const).map((m) => ({ m, n: by(m).length, total: sum(by(m)) }));
  }, [docs]);

  const statuses = useMemo(() => Array.from(new Set(docs.map((d) => d.status))).sort(), [docs]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (filter !== "ALL" && d.mode !== filter) return false;
      if (status !== "ALL" && d.status !== status) return false;
      const day = manilaDay(d.savedAt);
      if (from && (!day || day < from)) return false;
      if (to && (!day || day > to)) return false;
      return !q || `${d.title} ${d.customer} ${d.refNo} ${d.scope} ${d.trackingNumber || ""}`.toLowerCase().includes(q);
    });
  }, [docs, filter, status, from, to, query]);

  const sources = useMemo(() => {
    if (!picker) return [];
    const q = pickQuery.trim().toLowerCase();
    return docs.filter((d) => d.mode === picker.type && (!q || `${d.title} ${d.customer} ${d.refNo} ${d.trackingNumber || ""}`.toLowerCase().includes(q)));
  }, [docs, picker, pickQuery]);

  const card = "rounded-xl border border-slate-700 bg-slate-900 p-3.5";
  const field = "px-2 py-1.5 text-xs rounded-lg bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:ring-1 focus:ring-blue-500";
  const newBtn = "flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg text-white cursor-pointer shadow-sm transition";

  const createFromMenu = (target: SimpleTarget) => {
    const items: { label: string; run: () => void }[] = [
      { label: "Blank (from scratch)", run: () => onNew(target) },
      { label: "From a saved POW…", run: () => setPicker({ target, type: "POW" }) },
      { label: "From a saved Quotation…", run: () => setPicker({ target, type: "QUOTATION" }) },
      ...(target === "DELIVERY_RECEIPT" ? [{ label: "From a saved Invoice…", run: () => setPicker({ target, type: "INVOICE" as PowDocumentMode }) }] : []),
    ];
    return (
      <div role="menu" className="absolute left-0 mt-1 w-56 z-30 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-1 text-xs">
        {items.map((it) => (
          <button
            key={it.label}
            type="button"
            role="menuitem"
            onClick={() => {
              setMenu("");
              setPickQuery("");
              it.run();
            }}
            className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-800 cursor-pointer text-slate-200"
          >
            {it.label}
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="p-3 sm:p-4 space-y-4 text-slate-200 max-w-full" data-testid="pow-dashboard">
      <div className="flex flex-wrap items-center gap-2" ref={menuWrapRef}>
        <h2 className="text-lg font-bold mr-auto">POW Transactions</h2>
        <button type="button" onClick={() => onNew("POW")} className={`${newBtn} bg-blue-600 hover:bg-blue-500`}>
          <FilePlus2 className="w-3.5 h-3.5" /> New POW
        </button>
        <button type="button" onClick={() => onNew("QUOTATION")} className={`${newBtn} bg-emerald-600 hover:bg-emerald-500`}>
          <FilePlus2 className="w-3.5 h-3.5" /> New Quotation
        </button>
        <div className="relative">
          <button type="button" onClick={() => setMenu(menu === "INVOICE" ? "" : "INVOICE")} aria-haspopup="menu" className={`${newBtn} bg-violet-600 hover:bg-violet-500`}>
            <Receipt className="w-3.5 h-3.5" /> New Invoice <ChevronDown className="w-3 h-3" />
          </button>
          {menu === "INVOICE" && createFromMenu("INVOICE")}
        </div>
        <div className="relative">
          <button type="button" onClick={() => setMenu(menu === "DELIVERY_RECEIPT" ? "" : "DELIVERY_RECEIPT")} aria-haspopup="menu" className={`${newBtn} bg-amber-600 hover:bg-amber-500`}>
            <Truck className="w-3.5 h-3.5" /> New Delivery Receipt <ChevronDown className="w-3 h-3" />
          </button>
          {menu === "DELIVERY_RECEIPT" && createFromMenu("DELIVERY_RECEIPT")}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {stats.map(({ m, n, total }) => (
          <div key={m} className={card}>
            <div className="text-[11px] uppercase text-slate-400 font-bold">{MODE_LABEL[m]}</div>
            <div className="text-xl font-bold">{n}</div>
            <div className="text-[11px] text-slate-400 font-mono">Total {peso(total)}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([
          ["ALL", "All"],
          ["POW", "POW"],
          ["QUOTATION", "Quotations"],
          ["INVOICE", "Invoices"],
          ["DELIVERY_RECEIPT", "Delivery Receipts"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            aria-pressed={filter === id}
            className={`px-3 py-1 text-xs font-semibold rounded-lg border cursor-pointer transition ${
              filter === id ? "bg-slate-200 text-slate-900 border-slate-200 font-bold" : "bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={field} aria-label="Filter by status">
          <option value="ALL">Any status</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-[11px] text-slate-400">
          From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} aria-label="Saved from date" />
        </label>
        <label className="flex items-center gap-1 text-[11px] text-slate-400">
          To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={field} aria-label="Saved to date" />
        </label>
        <div className="relative ml-auto min-w-[12rem] flex-1 sm:flex-none">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tracking, ref no, customer..."
            className={`${field} pl-8 w-full sm:w-72 font-mono placeholder-slate-500`}
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-700 overflow-x-auto bg-slate-950/40">
        <table className="w-full text-xs min-w-[860px]">
          <thead className="bg-slate-800 text-slate-300 uppercase text-[10px] tracking-wider">
            <tr>
              <th className="p-2.5 text-left">Title / Customer</th>
              <th className="p-2.5 text-left">Ref / Tracking No.</th>
              <th className="p-2.5 text-left">Type</th>
              <th className="p-2.5 text-left">Status</th>
              <th className="p-2.5 text-right">Items</th>
              <th className="p-2.5 text-right">Total Amount</th>
              <th className="p-2.5 text-left">Last Saved</th>
              <th className="p-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800">
            {shown.length === 0 && (
              <tr>
                <td colSpan={8} className="p-8 text-center text-slate-400">
                  {docs.length === 0
                    ? "Nothing saved yet. Click New POW, New Quotation, New Invoice, or New Delivery Receipt to begin."
                    : "No documents match your filters."}
                </td>
              </tr>
            )}
            {shown.map((d) => (
              <tr key={d.key} className="hover:bg-slate-800/50 transition">
                <td className="p-2.5 font-semibold">
                  <button type="button" onClick={() => onEdit(d)} className="hover:underline text-left cursor-pointer block truncate max-w-xs">
                    {d.title}
                  </button>
                  {d.linkedProjectRef && <span className="text-[10px] text-emerald-400 font-mono block">Linked: {d.linkedProjectRef}</span>}
                </td>
                <td className="p-2.5 font-mono text-[11px] text-slate-300">
                  <div>{d.refNo || d.scope}</div>
                  {d.trackingNumber && <div className="text-[10px] text-slate-500">Track: #{d.trackingNumber}</div>}
                </td>
                <td className="p-2.5">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono uppercase ${BADGE[d.mode]}`}>{SHORT[d.mode]}</span>
                </td>
                <td className="p-2.5 text-[11px] text-slate-300">{d.status.replace(/_/g, " ")}</td>
                <td className="p-2.5 text-right font-mono">{d.itemCount}</td>
                <td className="p-2.5 text-right font-mono font-bold text-slate-100">{peso(d.grandTotal || d.materialTotal)}</td>
                <td className="p-2.5 text-slate-400 text-[11px]">{d.savedAt ? new Date(d.savedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : "—"}</td>
                <td className="p-2.5 text-right whitespace-nowrap">
                  <div className="flex items-center justify-end gap-0.5">
                    <button type="button" title="View / edit" aria-label="View or edit" onClick={() => onEdit(d)} className="p-1.5 rounded-lg text-sky-300 hover:bg-slate-700 cursor-pointer">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" title="Duplicate" aria-label="Duplicate" onClick={() => onDuplicate(d)} className="p-1.5 rounded-lg text-slate-300 hover:bg-slate-700 cursor-pointer">
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" title="Download PDF" aria-label="Download PDF" disabled={busyKey === d.key} onClick={() => onDownload(d, "pdf")} className="p-1.5 rounded-lg text-emerald-300 hover:bg-slate-700 cursor-pointer disabled:opacity-40">
                      <FileDown className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" title="Download Word" aria-label="Download Word" disabled={busyKey === d.key} onClick={() => onDownload(d, "word")} className="p-1.5 rounded-lg text-blue-300 hover:bg-slate-700 cursor-pointer disabled:opacity-40">
                      <FileText className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" title="Delete" aria-label="Delete" onClick={() => onDelete(d)} className="p-1.5 rounded-lg text-red-400 hover:bg-red-950/50 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {busyKey && <p className="text-xs text-emerald-300" role="status">Compiling your download…</p>}

      {picker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-xl max-h-[80vh] flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold">
                New {MODE_LABEL[picker.target]} from a saved {MODE_LABEL[picker.type]}
              </span>
              <button type="button" aria-label="Close" onClick={() => setPicker(null)} className="p-1 rounded text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-800">
              <input value={pickQuery} onChange={(e) => setPickQuery(e.target.value)} placeholder="Search..." className={`${field} w-full`} />
            </div>
            <div className="overflow-y-auto divide-y divide-slate-800">
              {sources.length === 0 && <p className="p-6 text-center text-xs text-slate-400">No saved {MODE_LABEL[picker.type]} found.</p>}
              {sources.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => {
                    const p = picker;
                    setPicker(null);
                    onNewFrom(p.target, s);
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-slate-800 cursor-pointer"
                >
                  <div className="text-xs font-semibold truncate">{s.title}</div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {s.refNo} · {s.itemCount} items · {peso(s.grandTotal || s.materialTotal)}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PowDashboard;
