import React from "react";
import { Stamp } from "lucide-react";
import { WATERMARK_POSITIONS, type WatermarkSettings } from "../../../utils/powWatermark";

interface Props {
  value: WatermarkSettings;
  onChange: (next: WatermarkSettings) => void;
  /** Text that will be printed (procuring entity, project name/scope, ref / id). */
  lines: string[];
}

/** On/off switch and 3 x 3 position picker for the watermark on all generated POW documents. */
export const PowWatermarkControl: React.FC<Props> = ({ value, onChange, lines }) => (
  <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 flex flex-wrap items-center gap-4" data-testid="pow-watermark">
    <div className="flex items-center gap-2">
      <Stamp className="w-4 h-4 text-slate-400" />
      <span className="text-xs font-bold uppercase tracking-wide text-slate-200">Watermark</span>
      <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        On all generated documents
      </label>
    </div>
    <div
      className={`grid grid-cols-3 gap-1 ${value.enabled ? "" : "opacity-40 pointer-events-none"}`}
      role="radiogroup"
      aria-label="Watermark position"
    >
      {WATERMARK_POSITIONS.map((p) => (
        <button
          key={p.value}
          type="button"
          role="radio"
          aria-checked={value.position === p.value}
          title={p.label}
          onClick={() => onChange({ ...value, position: p.value })}
          className={`w-16 py-1 text-[10px] rounded border cursor-pointer ${
            value.position === p.value
              ? "bg-blue-600 border-blue-400 text-white"
              : "bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700"
          }`}
        >
          {p.label}
        </button>
      ))}
    </div>
    <div className="text-[11px] text-slate-400 min-w-0 flex-1">
      {lines.length ? lines.map((l, i) => <div key={i} className="truncate">{l}</div>) : "Fill in the procuring entity, project title and ref no."}
    </div>
  </div>
);

export default PowWatermarkControl;
