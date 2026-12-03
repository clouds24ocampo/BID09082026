/**
 * Small reusable controls of the POW module: signature (draw / upload), company logo, discount,
 * taxes panel, ABC (auto / manual) and the reference no. field. Used by the POW / Quotation editor
 * and by the Invoice / Delivery Receipt editor.
 */
import React, { useEffect, useRef, useState } from "react";
import { ImagePlus, PenLine, Trash2, Upload, RefreshCw, X } from "lucide-react";
import { prepareUpload } from "../../../utils/fileCompression";
import type { AbcMode } from "../../../utils/powDocs";
import {
  EXCLUDABLE_LINES,
  type DiscountSpec,
  type ExcludableLine,
} from "../../../utils/powPricing";

const inputCls =
  "bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none";
const btnCls =
  "px-2.5 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer transition flex items-center gap-1.5";

/** Stored images stay small: a logo or signature above this many characters of data URL is refused. */
export const MAX_IMAGE_DATA_URL = 450_000;

/** The logo that prints: this document's own upload wins; else the company profile logo when allowed. */
export function effectiveLogo(logo: string, useTenantLogo: boolean, tenantLogo?: string): string {
  if (logo) return logo;
  return useTenantLogo && tenantLogo ? tenantLogo : "";
}

/** PNG / JPG upload, compressed through the app's shared upload pipeline. Throws a user-readable Error. */
export async function readImageFile(file: File, maxEdge: number, tenantId?: string): Promise<string> {
  if (!/^image\/(png|jpe?g)$/i.test(file.type) && !/\.(png|jpe?g)$/i.test(file.name)) {
    throw new Error("Please choose a PNG or JPG image.");
  }
  const prepared = await prepareUpload(file, { tenantId, maxEdge });
  const url = prepared.dataUrl;
  if (!url.startsWith("data:image/")) throw new Error("That file could not be read as an image.");
  if (url.length > MAX_IMAGE_DATA_URL) throw new Error("That image is too large. Please use a smaller one.");
  return url;
}

// --- signature --------------------------------------------------------------------

interface SignatureFieldProps {
  label?: string;
  value?: string;
  onChange: (next: string | undefined) => void;
  tenantId?: string;
}

/** Draw a signature (mouse / touch / pen) or upload an image; removable. Printed above the name line. */
export const SignatureField: React.FC<SignatureFieldProps> = ({ label = "Signature", value, onChange, tenantId }) => {
  const [drawing, setDrawing] = useState(false);
  const [err, setErr] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawn = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!drawing) return;
    const c = canvasRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0b1b4d";
    drawn.current = false;
  }, [drawing]);

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    last.current = pos(e);
    const ctx = canvasRef.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = "#0b1b4d";
    ctx.fill();
    drawn.current = true;
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return;
    const p = pos(e);
    const ctx = canvasRef.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const up = () => {
    last.current = null;
  };
  const clear = () => {
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    drawn.current = false;
  };
  const save = () => {
    const c = canvasRef.current;
    if (!c || !drawn.current) {
      setErr("Draw your signature first.");
      return;
    }
    setErr("");
    onChange(c.toDataURL("image/png"));
    setDrawing(false);
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      setErr("");
      onChange(await readImageFile(f, 420, tenantId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="space-y-1.5" data-testid="signature-field">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] font-semibold uppercase text-slate-400">{label}</span>
        {value ? (
          <img src={value} alt="Signature" className="h-9 max-w-[140px] object-contain bg-white rounded border border-slate-600 px-1" />
        ) : (
          <span className="text-[10px] text-slate-500 italic">none (sign by hand after printing)</span>
        )}
        <button type="button" onClick={() => setDrawing((v) => !v)} className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-blue-300 border-slate-700`}>
          <PenLine className="w-3 h-3" /> Draw
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-emerald-300 border-slate-700`}>
          <Upload className="w-3 h-3" /> Upload
        </button>
        {value && (
          <button type="button" onClick={() => onChange(undefined)} className={`${btnCls} bg-red-950/40 hover:bg-red-900/40 text-red-300 border-red-500/30`}>
            <Trash2 className="w-3 h-3" /> Remove
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
      </div>
      {drawing && (
        <div className="p-2 rounded-lg bg-slate-950 border border-slate-700 space-y-2 max-w-md">
          <canvas
            ref={canvasRef}
            width={420}
            height={140}
            data-testid="signature-canvas"
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            onPointerLeave={up}
            style={{ touchAction: "none", cursor: "crosshair" }}
            className="w-full h-auto rounded bg-white border border-slate-500"
          />
          <div className="flex items-center gap-2">
            <button type="button" onClick={save} className={`${btnCls} bg-blue-600 hover:bg-blue-500 text-white border-blue-500`}>
              Use signature
            </button>
            <button type="button" onClick={clear} className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700`}>
              Clear
            </button>
            <button type="button" onClick={() => setDrawing(false)} className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700`}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {err && <p className="text-[10px] text-red-400">{err}</p>}
    </div>
  );
};

/** Signature image above a printed name line (renders nothing but the spacer when there is no signature). */
export const PrintedSignature: React.FC<{ src?: string; height?: number }> = ({ src, height = 38 }) =>
  src ? (
    <img src={src} alt="" style={{ height: `${height}px`, maxWidth: "100%", objectFit: "contain", display: "block", margin: "0 auto" }} />
  ) : null;

// --- logo -----------------------------------------------------------------------------

interface LogoFieldProps {
  logo: string;
  useTenantLogo: boolean;
  tenantLogo?: string;
  onChange: (next: { logo: string; useTenantLogo: boolean }) => void;
  tenantId?: string;
}

/** Company logo for the document header: the company-profile logo by default, or an upload for this document only. */
export const LogoField: React.FC<LogoFieldProps> = ({ logo, useTenantLogo, tenantLogo, onChange, tenantId }) => {
  const [err, setErr] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const shown = effectiveLogo(logo, useTenantLogo, tenantLogo);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      setErr("");
      onChange({ logo: await readImageFile(f, 480, tenantId), useTenantLogo });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="logo-field">
      <span className="text-[11px] font-semibold text-slate-400 uppercase">Company logo</span>
      {shown ? (
        <img src={shown} alt="Company logo" className="h-9 max-w-[120px] object-contain bg-white rounded border border-slate-600 px-1" />
      ) : (
        <span className="text-[10px] text-slate-500 italic">no logo</span>
      )}
      <button type="button" onClick={() => fileRef.current?.click()} className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-blue-300 border-slate-700`}>
        <ImagePlus className="w-3 h-3" /> Upload logo (PNG / JPG)
      </button>
      {tenantLogo && (logo || !useTenantLogo) && (
        <button
          type="button"
          onClick={() => onChange({ logo: "", useTenantLogo: true })}
          className={`${btnCls} bg-slate-800 hover:bg-slate-700 text-emerald-300 border-slate-700`}
        >
          <RefreshCw className="w-3 h-3" /> Use company profile logo
        </button>
      )}
      {shown && (
        <button
          type="button"
          onClick={() => onChange({ logo: "", useTenantLogo: false })}
          className={`${btnCls} bg-red-950/40 hover:bg-red-900/40 text-red-300 border-red-500/30`}
        >
          <X className="w-3 h-3" /> Remove
        </button>
      )}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
      {err && <span className="text-[10px] text-red-400">{err}</span>}
    </div>
  );
};

/** Printed company logo (hidden when there is none). */
export const PrintedLogo: React.FC<{ src: string; height?: number }> = ({ src, height = 54 }) =>
  src ? <img src={src} alt="Company logo" style={{ height: `${height}px`, maxWidth: "180px", objectFit: "contain" }} /> : null;

// --- discount -------------------------------------------------------------------------

export const DiscountField: React.FC<{ value: DiscountSpec; onChange: (d: DiscountSpec) => void; note?: string }> = ({
  value,
  onChange,
  note,
}) => (
  <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="discount-field">
    <span className="text-[11px] font-semibold text-slate-400 uppercase">Discount</span>
    <select
      value={value.type}
      onChange={(e) => onChange({ type: e.target.value === "amount" ? "amount" : "percent", value: value.value })}
      className={`${inputCls} py-1`}
      aria-label="Discount type"
    >
      <option value="percent">% off</option>
      <option value="amount">₱ amount</option>
    </select>
    <input
      type="number"
      min={0}
      max={value.type === "percent" ? 100 : undefined}
      step="0.01"
      value={value.value || ""}
      placeholder="0"
      onChange={(e) => {
        const n = parseFloat(e.target.value);
        onChange({ type: value.type, value: Number.isFinite(n) && n > 0 ? (value.type === "percent" ? Math.min(100, n) : n) : 0 });
      }}
      className={`${inputCls} w-24 text-right font-mono`}
      aria-label="Discount value"
    />
    <span className="text-[10px] text-slate-500">{note || "taken off before taxes"}</span>
  </div>
);

// --- taxes panel (POW / Quotation) ----------------------------------------------------------

const LINE_LABEL: Record<ExcludableLine, string> = {
  ocm: "OCM (Overhead, Contingencies, Misc.)",
  wTax: "W.Tax (Withholding Tax)",
  ewTax: "EW.Tax (Expanded Withholding Tax)",
  retention: "Retention (RET)",
  markup: "W.M mark up on materials",
  warranty: "Warranty (equipment)",
  delivery: "Delivery / shipping",
};

interface TaxesPanelProps {
  vatable: boolean;
  onVatable: (v: boolean) => void;
  mcitOn: boolean;
  onMcit: (v: boolean) => void;
  excluded: readonly ExcludableLine[];
  onToggle: (k: ExcludableLine, included: boolean) => void;
}

/** Tick = the line is part of the price. Untick = removed from rows, totals, print and legend. */
export const TaxesPanel: React.FC<TaxesPanelProps> = ({ vatable, onVatable, mcitOn, onMcit, excluded, onToggle }) => {
  const box = "flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer select-none";
  const removed = EXCLUDABLE_LINES.filter((k) => excluded.includes(k)).length + (vatable ? 0 : 1) + (mcitOn ? 0 : 1);
  return (
    <details className="rounded-xl bg-slate-900/80 border border-slate-800 text-xs" data-testid="taxes-panel">
      <summary className="px-3 py-2 cursor-pointer font-semibold text-slate-200 flex items-center gap-2">
        Taxes &amp; add-on lines
        <span className="text-[10px] font-normal text-slate-400">
          {removed === 0 ? "all included" : `${removed} removed`} (tick = included, untick = removed)
        </span>
      </summary>
      <div className="px-3 pb-3 flex flex-wrap gap-2">
        <label className={box}>
          <input type="checkbox" checked={vatable} onChange={(e) => onVatable(e.target.checked)} aria-label="Include VAT" />
          <span>VAT (12% on top)</span>
        </label>
        <label className={box}>
          <input type="checkbox" checked={mcitOn} onChange={(e) => onMcit(e.target.checked)} aria-label="Include MCIT" />
          <span>MCIT (on final total)</span>
        </label>
        {EXCLUDABLE_LINES.map((k) => (
          <label key={k} className={box}>
            <input
              type="checkbox"
              checked={!excluded.includes(k)}
              onChange={(e) => onToggle(k, e.target.checked)}
              aria-label={`Include ${LINE_LABEL[k]}`}
            />
            <span>{LINE_LABEL[k]}</span>
          </label>
        ))}
      </div>
    </details>
  );
};

// --- ABC ---------------------------------------------------------------------------------------

interface AbcFieldProps {
  mode: AbcMode;
  manual: number;
  powTotal: number;
  value: number;
  onMode: (m: AbcMode) => void;
  onManual: (n: number) => void;
}

const peso = (n: number) => `₱${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Approved Budget for the Contract: follows the document total, or is typed in. */
export const AbcField: React.FC<AbcFieldProps> = ({ mode, manual, powTotal, value, onMode, onManual }) => (
  <div data-testid="abc-field">
    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">Approved Budget for the Contract (ABC)</label>
    <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800 w-max mb-1">
      {(
        [
          ["pow", "Use POW total"],
          ["manual", "Manual amount"],
        ] as const
      ).map(([m, label]) => (
        <button
          key={m}
          type="button"
          onClick={() => onMode(m)}
          aria-pressed={mode === m}
          className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer transition ${
            mode === m ? "bg-blue-600 text-white shadow" : "text-slate-400 hover:text-white"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
    {mode === "manual" ? (
      <input
        type="number"
        min={0}
        step="0.01"
        value={manual || ""}
        placeholder="Type the ABC amount"
        onChange={(e) => onManual(Math.max(0, parseFloat(e.target.value) || 0))}
        className={`${inputCls} w-full font-mono`}
        aria-label="ABC amount"
      />
    ) : (
      <div className={`${inputCls} w-full font-mono text-emerald-300`} title="Follows the total of this document automatically">
        {peso(powTotal)} <span className="text-[10px] text-slate-500 font-sans">(auto)</span>
      </div>
    )}
    <p className="text-[10px] text-slate-500 mt-0.5">Printed ABC: {peso(value)}</p>
  </div>
);

// --- reference no. --------------------------------------------------------------------------------

interface RefNoFieldProps {
  label: string;
  value: string;
  auto: boolean;
  letters: 3 | 6;
  /** What the letters come from (procuring entity / customer). */
  sourceLabel: string;
  onEdit: (v: string) => void;
  onAuto: () => void;
  onLetters: (n: 3 | 6) => void;
}

/** Auto-generated reference no. (ABC-20261120-1432) that the user may still edit by hand. */
export const RefNoField: React.FC<RefNoFieldProps> = ({ label, value, auto, letters, sourceLabel, onEdit, onAuto, onLetters }) => (
  <div data-testid="refno-field">
    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">{label}</label>
    <input
      type="text"
      value={value}
      placeholder="Auto-generated"
      onChange={(e) => onEdit(e.target.value)}
      className={`${inputCls} w-full font-mono`}
    />
    <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] text-slate-400">
      <span className={`px-1.5 py-0.5 rounded font-bold ${auto ? "bg-emerald-500/20 text-emerald-300" : "bg-amber-500/20 text-amber-300"}`}>
        {auto ? "AUTO" : "EDITED"}
      </span>
      <span>letters of {sourceLabel}:</span>
      {([3, 6] as const).map((n) => (
        <button
          key={n}
          type="button"
          onClick={() => onLetters(n)}
          aria-pressed={letters === n}
          className={`px-1.5 py-0.5 rounded font-bold cursor-pointer ${letters === n ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
        >
          {n}
        </button>
      ))}
      {!auto && (
        <button type="button" onClick={onAuto} className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 font-semibold cursor-pointer">
          Auto-generate again
        </button>
      )}
    </div>
  </div>
);
