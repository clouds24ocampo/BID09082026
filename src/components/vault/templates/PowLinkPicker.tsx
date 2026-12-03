/**
 * Document Vault helper: link a saved POW / Quotation to a project by typing its tracking number,
 * or pick one from the list of POWs / Quotations that are not linked to any project yet.
 * The POW tab itself never selects a project; the link is made here.
 */
import React, { useMemo, useState } from "react";
import { Link2, Unlink } from "lucide-react";
import {
  findPowByTrackingNumber,
  linkPowToProject,
  listPowsLinkedToProject,
  listUnlinkedPows,
  unlinkPowFromProject,
  type SavedPowSummary,
} from "../../../utils/powRegistry";

interface Props {
  tenantId: string;
  /** Project reference (PhilGEPS ref / project ref no.) the document is linked to. */
  projectRef: string;
  onLinked?: (doc: SavedPowSummary) => void;
}

const peso = (n: number) => `₱${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const PowLinkPicker: React.FC<Props> = ({ tenantId, projectRef, onLinked }) => {
  const [tracking, setTracking] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tick, setTick] = useState(0);
  const unlinked = useMemo(() => listUnlinkedPows(tenantId), [tenantId, tick]);
  const linked = useMemo(() => listPowsLinkedToProject(tenantId, projectRef), [tenantId, projectRef, tick]);
  const refresh = () => setTick((n) => n + 1);

  const link = (doc: SavedPowSummary) => {
    if (!projectRef.trim()) {
      setMsg({ ok: false, text: "Open a project first: there is no project reference to link to." });
      return;
    }
    if (doc.linkedProjectRef && doc.linkedProjectRef.toLowerCase() !== projectRef.toLowerCase()) {
      setMsg({ ok: false, text: `Tracking ${doc.trackingNumber} is already linked to project ${doc.linkedProjectRef}.` });
      return;
    }
    if (linkPowToProject(tenantId, doc.scope, projectRef)) {
      setMsg({ ok: true, text: `Linked ${doc.refNo || doc.title} (tracking ${doc.trackingNumber}) to ${projectRef}.` });
      setTracking("");
      refresh();
      onLinked?.({ ...doc, linkedProject: true, linkedProjectRef: projectRef });
    } else {
      setMsg({ ok: false, text: "That document could not be linked." });
    }
  };

  const findAndLink = () => {
    const doc = findPowByTrackingNumber(tenantId, tracking);
    if (!doc) {
      setMsg({ ok: false, text: tracking.trim() ? `No POW or Quotation has tracking number "${tracking.trim()}".` : "Type a tracking number first." });
      return;
    }
    link(doc);
  };

  const row = "flex flex-wrap items-center gap-2 px-3 py-2 border-b border-slate-800 last:border-b-0 text-xs";
  return (
    <div className="rounded-xl border border-slate-700 bg-slate-900 text-slate-200" data-testid="pow-link-picker">
      <div className="px-3 py-2.5 border-b border-slate-800 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase tracking-wide">Link a POW / Quotation by tracking number</span>
        <input
          value={tracking}
          onChange={(e) => setTracking(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && findAndLink()}
          placeholder="e.g. 2026-11-20-1432-8F2K"
          aria-label="Tracking number"
          className="ml-auto bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono w-56 focus:outline-none focus:border-blue-500"
        />
        <button type="button" onClick={findAndLink} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5" /> Link
        </button>
      </div>
      {msg && (
        <p role="status" className={`px-3 py-1.5 text-[11px] ${msg.ok ? "text-emerald-300" : "text-red-300"}`}>
          {msg.text}
        </p>
      )}

      {linked.length > 0 && (
        <div>
          <p className="px-3 pt-2 text-[10px] uppercase font-bold text-slate-400">Linked to this project</p>
          {linked.map((d) => (
            <div key={d.key} className={row}>
              <span className="font-semibold truncate max-w-[16rem]">{d.title}</span>
              <span className="font-mono text-[10px] text-slate-400">#{d.trackingNumber}</span>
              <span className="ml-auto font-mono">{peso(d.grandTotal || d.materialTotal)}</span>
              <button
                type="button"
                onClick={() => {
                  unlinkPowFromProject(tenantId, d.scope);
                  refresh();
                }}
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer flex items-center gap-1"
              >
                <Unlink className="w-3 h-3" /> Unlink
              </button>
            </div>
          ))}
        </div>
      )}

      <div>
        <p className="px-3 pt-2 text-[10px] uppercase font-bold text-slate-400">Not yet linked to any project ({unlinked.length})</p>
        {unlinked.length === 0 && <p className="px-3 py-3 text-[11px] text-slate-500">Every saved POW / Quotation is already linked.</p>}
        {unlinked.map((d) => (
          <div key={d.key} className={row}>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${d.mode === "POW" ? "bg-blue-900/60 text-blue-300" : "bg-emerald-900/60 text-emerald-300"}`}>
              {d.mode === "POW" ? "POW" : "QUOTATION"}
            </span>
            <span className="font-semibold truncate max-w-[16rem]">{d.title}</span>
            <span className="font-mono text-[10px] text-slate-400">#{d.trackingNumber}</span>
            <span className="ml-auto font-mono">{peso(d.grandTotal || d.materialTotal)}</span>
            <button type="button" onClick={() => link(d)} className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer">
              Link here
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};

export default PowLinkPicker;
