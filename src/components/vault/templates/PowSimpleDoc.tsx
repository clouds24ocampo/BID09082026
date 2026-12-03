/**
 * Sales / Service Invoice and Delivery Receipt editor + printed sheet (Legal portrait).
 * Created from scratch, or from a saved POW / Quotation / Invoice (see powRegistry.createSimpleDocFromSource).
 * Pure math lives in utils/powDocs.ts; nothing downloads until the user clicks a Download button.
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Download, Plus, Save, Trash2, FileText, ChevronDown } from "lucide-react";
import type { Tenant } from "../../../types";
import { useAuth } from "../../../context/AuthContext";
import { numberToWords } from "../../../utils/numberToWords";
import {
  MODE_LABEL,
  blankSimpleLine,
  computeSimpleTotals,
  createBlankSimpleDoc,
  lineAmount,
  lineUnitPrice,
  normalizeSimpleDoc,
  powFileName,
  type SignatureBlock,
  type SimpleDocData,
  type SimpleLine,
} from "../../../utils/powDocs";
import { auditPowEvent, generateAutoRefNo, readSavedPow } from "../../../utils/powRegistry";
import { recordDebouncedAudit } from "../../../utils/auditStore";
import { downloadWordDoc, sheetToPdfDataUrl, triggerDownload } from "../../../utils/powExport";
import { DiscountField, LogoField, PrintedLogo, PrintedSignature, RefNoField, SignatureField, effectiveLogo } from "./PowDocExtras";

const PAGE = { pageWidth: 612, pageHeight: 936 } as const;
const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inp =
  "w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none";
const lbl = "block text-[11px] font-semibold text-slate-400 uppercase mb-1";

export type SimpleExportFormat = "pdf" | "word" | "both";

interface Props {
  tenant?: Tenant | null;
  scope: string;
  /** Dashboard "Download": run the export once the document is loaded, then call onAutoExportDone. */
  autoExport?: { format: SimpleExportFormat };
  onAutoExportDone?: () => void;
  onNewDocument?: (mode: "INVOICE" | "DELIVERY_RECEIPT") => void;
}

export const PowSimpleDoc: React.FC<Props> = ({ tenant, scope, autoExport, onAutoExportDone, onNewDocument }) => {
  const { currentUser } = useAuth();
  const tenantId = tenant?.id || "default";
  const storageKey = `bidocs_pow_${tenantId}_${scope}`;
  const raw = useRef<Record<string, unknown>>({});
  const sheetRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<SimpleDocData | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState(false);

  // load once per document: nothing is carried over from another document
  useEffect(() => {
    const rec = readSavedPow(tenantId, scope);
    raw.current = rec ?? {};
    const mode = rec?.docMode === "DELIVERY_RECEIPT" ? "DELIVERY_RECEIPT" : "INVOICE";
    const base = createBlankSimpleDoc(mode, {
      refNo: "",
      docNo: "",
      trackingNumber: "",
      now: Date.now(),
      date: "",
      seller: { sellerName: tenant?.companyName, sellerAddress: tenant?.address, sellerTin: tenant?.tin },
    });
    const d = normalizeSimpleDoc(rec, base);
    setDoc({
      ...d,
      sellerName: d.sellerName || tenant?.companyName || "",
      sellerAddress: d.sellerAddress || tenant?.address || "",
      sellerTin: d.sellerTin || tenant?.tin || "",
    });
  }, [tenantId, scope]);

  const totals = useMemo(() => (doc ? computeSimpleTotals(doc) : null), [doc]);

  const persist = (next: SimpleDocData) => {
    const t = computeSimpleTotals(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ...raw.current, ...next, grandTotal: t.total, savedAt: Date.now() }));
      raw.current = { ...raw.current, ...next };
    } catch (e) {
      console.error("[Invoice/DR] save failed", e);
    }
    recordDebouncedAudit(
      `simpledoc_${tenantId}_${scope}`,
      {
        tenantId,
        actor: { name: currentUser?.fullName || "Authorized User" },
        action: next.docMode === "INVOICE" ? "INVOICE_UPDATE" : "UPDATE",
        entityType: next.docMode,
        entityId: next.refNo || scope,
        entityName: `${MODE_LABEL[next.docMode]}: ${next.refNo}`,
        summary: `Updated ${MODE_LABEL[next.docMode]} ${next.refNo} (${next.lines.length} lines, total PHP ${fmt(t.total)})`,
        details: { scope, lines: next.lines.length, total: t.total },
      },
      2500,
    );
  };

  const update = (patch: Partial<SimpleDocData> | ((d: SimpleDocData) => Partial<SimpleDocData>)) => {
    if (!doc) return;
    const p = typeof patch === "function" ? patch(doc) : patch;
    let next = { ...doc, ...p };
    // the reference follows the customer name until the user edits it by hand
    if (next.refAuto && ("customerName" in p || "refLetters" in p || "refAuto" in p)) {
      next = { ...next, refNo: generateAutoRefNo(next.customerName, new Date(next.createdAt || Date.now()), next.docMode, next.refLetters) };
    }
    setDoc(next);
    persist(next);
  };
  const setLine = (id: string, patch: Partial<SimpleLine>) =>
    update((d) => ({ lines: d.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const setSig = (k: "signatory" | "receivedBy" | "inspectedBy", patch: Partial<SignatureBlock>) =>
    update((d) => ({ [k]: { ...d[k], ...patch } }));

  const download = async (format: SimpleExportFormat) => {
    const el = sheetRef.current;
    if (!el || !doc) return;
    setMenu(false);
    setBusy(true);
    try {
      const ref = doc.refNo || doc.docNo;
      if (format !== "word") {
        triggerDownload(await sheetToPdfDataUrl(el, PAGE), powFileName(ref, doc.docMode, "pdf", doc.trackingNumber));
      }
      if (format !== "pdf") {
        if (format === "both") await new Promise((r) => setTimeout(r, 400));
        downloadWordDoc(el, powFileName(ref, doc.docMode, "doc", doc.trackingNumber), { title: MODE_LABEL[doc.docMode], ...PAGE });
      }
      auditPowEvent({
        tenantId,
        kind: "DOWNLOAD",
        mode: doc.docMode,
        entityId: ref,
        name: ref,
        actor: currentUser?.fullName,
        summary: `Downloaded ${MODE_LABEL[doc.docMode]} ${ref} (${format === "both" ? "PDF + Word" : format.toUpperCase()})`,
        details: { scope, format },
      });
    } catch (e) {
      console.error("[Invoice/DR] export failed", e);
      alert("Failed to compile the document.");
    } finally {
      setBusy(false);
    }
  };

  const ran = useRef(false);
  useEffect(() => {
    if (!autoExport || !doc || ran.current) return;
    ran.current = true;
    const t = setTimeout(async () => {
      await download(autoExport.format);
      onAutoExportDone?.();
    }, 500);
    return () => clearTimeout(t);
  }, [doc, autoExport]);

  if (!doc || !totals) return <div className="p-6 text-sm text-slate-400">Loading…</div>;

  const isInv = doc.docMode === "INVOICE";
  const logo = effectiveLogo(doc.logo, doc.useTenantLogo, tenant?.logoUrl);
  const save = () => {
    persist(doc);
    auditPowEvent({
      tenantId,
      kind: "UPDATE",
      mode: doc.docMode,
      entityId: doc.refNo || scope,
      name: doc.refNo || doc.docNo,
      actor: currentUser?.fullName,
      summary: `Saved ${MODE_LABEL[doc.docMode]} ${doc.refNo} (PHP ${fmt(totals.total)})`,
      details: { scope, total: totals.total, lines: doc.lines.length },
    });
    setNote(`Saved ${doc.refNo}. It is listed under POW transactions (Dashboard); download it there or from the Download menu.`);
  };

  const sigCol = (title: string, k: "signatory" | "receivedBy" | "inspectedBy", role: string) => {
    const b = doc[k];
    return (
      <div style={{ textAlign: "center" }}>
        <p style={{ fontSize: "7.5pt", textTransform: "uppercase", color: "#64748b", marginBottom: "4px" }}>{title}</p>
        <div style={{ minHeight: "40px", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
          <PrintedSignature src={b.signature} />
        </div>
        <p style={{ fontWeight: 700, textTransform: "uppercase", borderBottom: "1px solid #000", minHeight: "20px", paddingBottom: "2px" }}>{b.name}</p>
        <p style={{ fontSize: "7pt" }}>{b.title || role}</p>
        {!b.name && <p style={{ fontSize: "6.5pt", color: "#64748b" }}>Name / Signature / Date</p>}
      </div>
    );
  };

  const cell: React.CSSProperties = { border: "1px solid #000", padding: "4px 5px", verticalAlign: "top", wordBreak: "break-word" };
  const th: React.CSSProperties = { ...cell, background: "#f1f5f9", fontWeight: 700, textAlign: "center" };
  const hasAtp = !!(doc.atpNo || doc.atpDate || doc.serialRange);

  return (
    <div className="flex flex-col h-full max-h-[92vh] bg-slate-950 text-slate-100 rounded-2xl overflow-hidden border border-slate-800" data-testid="pow-simple-doc">
      <div className="px-3 sm:px-6 py-3 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center gap-2">
        <h2 className="text-base font-bold text-white mr-auto">
          {MODE_LABEL[doc.docMode].toUpperCase()}{" "}
          <span className="text-[11px] font-mono text-slate-400 font-normal">{doc.refNo}</span>
        </h2>
        {onNewDocument && (
          <button type="button" onClick={() => onNewDocument(doc.docMode as "INVOICE" | "DELIVERY_RECEIPT")} className="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 bg-violet-600 hover:bg-violet-500 text-white cursor-pointer">
            <Plus className="w-3.5 h-3.5" /> New {isInv ? "Invoice" : "Delivery Receipt"}
          </button>
        )}
        <div className="relative">
          <button type="button" disabled={busy} onClick={() => setMenu((v) => !v)} className="px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer disabled:opacity-50">
            <Download className="w-4 h-4 text-emerald-400" /> {busy ? "Compiling..." : "Download"} <ChevronDown className="w-3 h-3" />
          </button>
          {menu && (
            <div role="menu" className="absolute right-0 mt-1 w-52 z-40 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-1 text-xs">
              {(
                [
                  ["both", "PDF + Word (2 files)"],
                  ["pdf", "PDF only (.pdf)"],
                  ["word", "Word only (.doc)"],
                ] as const
              ).map(([f, l]) => (
                <button key={f} type="button" role="menuitem" onClick={() => download(f)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-800 cursor-pointer">
                  {l}
                </button>
              ))}
            </div>
          )}
        </div>
        <button type="button" onClick={save} className="px-4 py-1.5 rounded-xl text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 flex items-center gap-2 cursor-pointer">
          <Save className="w-4 h-4" /> Save
        </button>
      </div>
      {note && <div className="px-6 py-2 bg-emerald-950/70 border-b border-emerald-500/40 text-xs text-emerald-300">{note}</div>}

      <div className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-5">
        {/* header fields */}
        <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <RefNoField
            label="Reference no. (file name)"
            value={doc.refNo}
            auto={doc.refAuto}
            letters={doc.refLetters}
            sourceLabel="customer"
            onEdit={(v) => update({ refNo: v, refAuto: false })}
            onAuto={() => update({ refAuto: true })}
            onLetters={(n) => update({ refLetters: n })}
          />
          <div>
            <label className={lbl}>{isInv ? "Invoice no." : "DR no."}</label>
            <input className={`${inp} font-mono`} value={doc.docNo} onChange={(e) => update({ docNo: e.target.value })} />
          </div>
          <div>
            <label className={lbl}>Date</label>
            <input type="date" className={inp} value={doc.date} onChange={(e) => update({ date: e.target.value })} />
          </div>
          {isInv && (
            <div>
              <label className={lbl}>Invoice type</label>
              <select className={inp} value={doc.docTitle} onChange={(e) => update({ docTitle: e.target.value })}>
                <option>SALES INVOICE</option>
                <option>SERVICE INVOICE</option>
                <option>BILLING INVOICE</option>
              </select>
            </div>
          )}
          <div>
            <label className={lbl}>Status</label>
            <select className={inp} value={doc.status} onChange={(e) => update({ status: e.target.value as SimpleDocData["status"] })}>
              <option value="DRAFT">Draft</option>
              <option value="ISSUED">Issued</option>
              <option value="PAID">Paid</option>
            </select>
          </div>
          <div>
            <label className={lbl}>PO / reference no.</label>
            <input className={inp} value={doc.poNumber} onChange={(e) => update({ poNumber: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className={lbl}>{isInv ? "Sold to / customer name" : "Delivered to / customer name"}</label>
            <input className={inp} value={doc.customerName} placeholder="Customer or company" onChange={(e) => update({ customerName: e.target.value })} />
          </div>
          <div>
            <label className={lbl}>Customer TIN</label>
            <input className={`${inp} font-mono`} value={doc.customerTin} onChange={(e) => update({ customerTin: e.target.value })} />
          </div>
          <div className="md:col-span-2">
            <label className={lbl}>Customer address</label>
            <input className={inp} value={doc.customerAddress} onChange={(e) => update({ customerAddress: e.target.value })} />
          </div>
          <div>
            <label className={lbl}>Business style</label>
            <input className={inp} value={doc.businessStyle} onChange={(e) => update({ businessStyle: e.target.value })} />
          </div>
          {isInv ? (
            <div>
              <label className={lbl}>Terms</label>
              <input className={inp} value={doc.terms} placeholder="e.g. 30 days" onChange={(e) => update({ terms: e.target.value })} />
            </div>
          ) : (
            <div className="md:col-span-2">
              <label className={lbl}>Delivery address</label>
              <input className={inp} value={doc.deliveryAddress} onChange={(e) => update({ deliveryAddress: e.target.value })} />
            </div>
          )}
          <div>
            <label className={lbl}>Seller name</label>
            <input className={inp} value={doc.sellerName} onChange={(e) => update({ sellerName: e.target.value })} />
          </div>
          <div>
            <label className={lbl}>Seller address</label>
            <input className={inp} value={doc.sellerAddress} onChange={(e) => update({ sellerAddress: e.target.value })} />
          </div>
          <div>
            <label className={lbl}>Seller TIN</label>
            <input className={`${inp} font-mono`} value={doc.sellerTin} onChange={(e) => update({ sellerTin: e.target.value })} />
          </div>
          {isInv && (
            <>
              <div>
                <label className={lbl}>ATP no. (optional)</label>
                <input className={`${inp} font-mono`} value={doc.atpNo} onChange={(e) => update({ atpNo: e.target.value })} />
              </div>
              <div>
                <label className={lbl}>ATP date (optional)</label>
                <input className={inp} value={doc.atpDate} onChange={(e) => update({ atpDate: e.target.value })} />
              </div>
              <div>
                <label className={lbl}>Serial range (optional)</label>
                <input className={`${inp} font-mono`} value={doc.serialRange} onChange={(e) => update({ serialRange: e.target.value })} />
              </div>
            </>
          )}
          <div className="md:col-span-3">
            <LogoField
              logo={doc.logo}
              useTenantLogo={doc.useTenantLogo}
              tenantLogo={tenant?.logoUrl}
              tenantId={tenantId}
              onChange={(v) => update({ logo: v.logo, useTenantLogo: v.useTenantLogo })}
            />
          </div>
        </div>

        {/* lines */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[760px]">
            <thead>
              <tr className="bg-slate-800/90 text-[11px] text-slate-300 uppercase">
                <th className="p-2 w-12 text-left">No.</th>
                <th className="p-2 text-left">Description</th>
                <th className="p-2 w-20 text-center">Qty</th>
                <th className="p-2 w-20 text-center">Unit</th>
                <th className="p-2 w-32 text-right">Unit price (₱)</th>
                <th className="p-2 w-36 text-right">Amount (₱)</th>
                <th className="p-2 w-10" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {doc.lines.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-400">
                    No items yet. Click “Add item”.
                  </td>
                </tr>
              )}
              {doc.lines.map((l) => (
                <tr key={l.id}>
                  <td className="p-1.5"><input className={`${inp} font-mono`} value={l.itemNo} onChange={(e) => setLine(l.id, { itemNo: e.target.value })} /></td>
                  <td className="p-1.5"><input className={inp} value={l.description} placeholder="Item description" onChange={(e) => setLine(l.id, { description: e.target.value })} /></td>
                  <td className="p-1.5">
                    <input type="number" min={0} step="any" className={`${inp} text-center font-mono`} value={l.quantity} onChange={(e) => setLine(l.id, { quantity: Math.max(0, parseFloat(e.target.value) || 0), amountOverride: undefined })} />
                  </td>
                  <td className="p-1.5"><input className={`${inp} text-center`} value={l.unit} onChange={(e) => setLine(l.id, { unit: e.target.value })} /></td>
                  <td className="p-1.5">
                    <input type="number" min={0} step="0.01" className={`${inp} text-right font-mono`} value={lineUnitPrice(l)} onChange={(e) => setLine(l.id, { unitPrice: Math.max(0, parseFloat(e.target.value) || 0), amountOverride: undefined })} />
                  </td>
                  <td className="p-1.5">
                    <input type="number" min={0} step="0.01" className={`${inp} text-right font-mono font-bold`} value={lineAmount(l)} onChange={(e) => setLine(l.id, { amountOverride: Math.max(0, parseFloat(e.target.value) || 0) })} title="Type an amount to override quantity × unit price" />
                  </td>
                  <td className="p-1.5 text-center">
                    <button type="button" aria-label="Remove item" onClick={() => update((d) => ({ lines: d.lines.filter((x) => x.id !== l.id) }))} className="p-1.5 rounded text-red-400 hover:bg-red-950/50 cursor-pointer">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-2 border-t border-slate-800">
            <button type="button" onClick={() => update((d) => ({ lines: [...d.lines, blankSimpleLine(d.lines.length)] }))} className="px-3 py-1.5 rounded-lg text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 flex items-center gap-1.5 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add item
            </button>
          </div>
        </div>

        {/* discount + taxes */}
        <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3 text-xs">
          <DiscountField value={doc.discount} onChange={(d) => update({ discount: d })} note="taken off before VAT; change it any time before delivering" />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={doc.vatOn} onChange={(e) => update({ vatOn: e.target.checked })} /> Include VAT ({doc.vatRate}%)
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={doc.vatInclusive} disabled={!doc.vatOn} onChange={(e) => update({ vatInclusive: e.target.checked })} /> Prices already include VAT
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={doc.ewtOn} onChange={(e) => update({ ewtOn: e.target.checked })} /> Less: withholding tax
            </label>
            {doc.ewtOn && (
              <span className="flex items-center gap-1">
                <input type="number" min={0} step="0.5" value={doc.ewtRate} onChange={(e) => update({ ewtRate: Math.max(0, parseFloat(e.target.value) || 0) })} className={`${inp} w-16 text-right font-mono`} aria-label="Withholding tax rate" /> %
              </span>
            )}
          </div>
          <div>
            <label className={lbl}>Remarks</label>
            <input className={inp} value={doc.remarks} onChange={(e) => update({ remarks: e.target.value })} />
          </div>
        </div>

        {/* signatories */}
        <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          {(
            [
              ["signatory", isInv ? "Authorized signatory" : "Delivered by"],
              ["receivedBy", "Received by (optional)"],
              ...(isInv ? [] : [["inspectedBy", "Inspected by (optional)"] as const]),
            ] as const
          ).map(([k, title]) => (
            <div key={k} className="space-y-2 p-3 rounded-lg bg-slate-950/70 border border-slate-800">
              <p className="text-[11px] font-bold uppercase text-slate-300">{title}</p>
              <input className={inp} placeholder="Full name (blank = sign by hand)" value={doc[k].name} onChange={(e) => setSig(k, { name: e.target.value })} />
              <input className={inp} placeholder="Position / title" value={doc[k].title} onChange={(e) => setSig(k, { title: e.target.value })} />
              <SignatureField value={doc[k].signature} tenantId={tenantId} onChange={(v) => setSig(k, { signature: v })} />
            </div>
          ))}
        </div>

        {/* printed sheet */}
        <div className="overflow-x-auto flex justify-center py-4 bg-slate-900/40 rounded-xl border border-slate-800">
          <div
            ref={sheetRef}
            data-testid="simple-print-sheet"
            style={{ width: "816px", backgroundColor: "#ffffff", color: "#0f172a", fontFamily: '"Times New Roman", Times, serif', padding: "22px 26px", fontSize: "9pt" }}
          >
            <div style={{ textAlign: "center", borderBottom: "2px solid #000", paddingBottom: "8px", marginBottom: "10px" }}>
              {logo && (
                <div style={{ display: "flex", justifyContent: "center", marginBottom: "4px" }}>
                  <PrintedLogo src={logo} />
                </div>
              )}
              <p style={{ fontSize: "13pt", fontWeight: 900, textTransform: "uppercase" }}>{doc.sellerName}</p>
              <p style={{ fontSize: "8.5pt", fontStyle: "italic" }}>{doc.sellerAddress}</p>
              {doc.sellerTin && <p style={{ fontSize: "8pt", fontFamily: "monospace" }}>TIN: {doc.sellerTin}</p>}
              <p style={{ fontSize: "14pt", fontWeight: 900, letterSpacing: "1px", textDecoration: "underline", marginTop: "6px" }}>{doc.docTitle}</p>
            </div>

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "8.5pt", marginBottom: "10px" }}>
              <tbody>
                <tr>
                  <td style={{ width: "110px", fontWeight: 700, padding: "2px 0" }}>{isInv ? "Sold to:" : "Delivered to:"}</td>
                  <td style={{ fontWeight: 700, textTransform: "uppercase", padding: "2px 0" }}>{doc.customerName}</td>
                  <td style={{ width: "100px", fontWeight: 700, padding: "2px 0" }}>{isInv ? "Invoice No.:" : "DR No.:"}</td>
                  <td style={{ width: "150px", fontFamily: "monospace", fontWeight: 700, padding: "2px 0" }}>{doc.docNo}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>Address:</td>
                  <td style={{ padding: "2px 0" }}>{doc.customerAddress}</td>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>Date:</td>
                  <td style={{ padding: "2px 0" }}>{doc.date}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>TIN:</td>
                  <td style={{ fontFamily: "monospace", padding: "2px 0" }}>{doc.customerTin}</td>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>{isInv ? "Terms:" : "PO / Ref.:"}</td>
                  <td style={{ padding: "2px 0" }}>{isInv ? doc.terms : doc.poNumber}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>{isInv ? "Business style:" : "Delivery address:"}</td>
                  <td style={{ padding: "2px 0" }}>{isInv ? doc.businessStyle : doc.deliveryAddress}</td>
                  <td style={{ fontWeight: 700, padding: "2px 0" }}>{isInv ? "PO No.:" : "Terms:"}</td>
                  <td style={{ padding: "2px 0" }}>{isInv ? doc.poNumber : doc.terms}</td>
                </tr>
              </tbody>
            </table>

            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "8.5pt", marginBottom: "8px" }}>
              <thead>
                <tr>
                  <th style={{ ...th, width: "44px" }}>Item</th>
                  <th style={{ ...th, textAlign: "left" }}>Description</th>
                  <th style={{ ...th, width: "52px" }}>Qty</th>
                  <th style={{ ...th, width: "48px" }}>Unit</th>
                  <th style={{ ...th, width: "92px" }}>Unit Price</th>
                  <th style={{ ...th, width: "108px" }}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {doc.lines.map((l, i) => (
                  <tr key={l.id} style={{ pageBreakInside: "avoid" }}>
                    <td style={{ ...cell, textAlign: "center" }}>{l.itemNo}</td>
                    <td style={cell}>{l.description}</td>
                    <td style={{ ...cell, textAlign: "center", fontFamily: "monospace" }}>{l.quantity.toLocaleString()}</td>
                    <td style={{ ...cell, textAlign: "center" }}>{l.unit}</td>
                    <td style={{ ...cell, textAlign: "right", fontFamily: "monospace" }}>{fmt(lineUnitPrice(l))}</td>
                    <td style={{ ...cell, textAlign: "right", fontFamily: "monospace", fontWeight: 700 }}>{fmt(totals.amounts[i])}</td>
                  </tr>
                ))}
                {(
                  [
                    ["Total", totals.gross, !!doc.discount.value || doc.vatOn || doc.ewtOn],
                    ["Less: Discount", -totals.discount, totals.discount > 0],
                    [doc.vatOn ? "VATable Sales (net of VAT)" : "Net Sales", totals.vatableSales, doc.vatOn || totals.discount > 0],
                    [doc.vatInclusive ? `VAT ${doc.vatRate}% (included in total)` : `Add: VAT ${doc.vatRate}%`, totals.vat, doc.vatOn],
                  ] as [string, number, boolean][]
                )
                  .filter(([, , show]) => show)
                  .map(([label, v]) => (
                    <tr key={label} style={{ pageBreakInside: "avoid" }}>
                      <td colSpan={5} style={{ ...cell, textAlign: "right", fontWeight: 700 }}>{label}</td>
                      <td style={{ ...cell, textAlign: "right", fontFamily: "monospace" }}>{v < 0 ? `(${fmt(-v)})` : fmt(v)}</td>
                    </tr>
                  ))}
                <tr style={{ pageBreakInside: "avoid", background: "#f1f5f9" }}>
                  <td colSpan={5} style={{ ...cell, textAlign: "right", fontWeight: 900, textTransform: "uppercase" }}>
                    {doc.vatOn && doc.vatInclusive ? "Total Amount Due (VAT inclusive)" : "Total Amount Due"}
                  </td>
                  <td style={{ ...cell, textAlign: "right", fontFamily: "monospace", fontWeight: 900, fontSize: "10pt" }}>₱{fmt(totals.total)}</td>
                </tr>
                {doc.ewtOn && (
                  <>
                    <tr style={{ pageBreakInside: "avoid" }}>
                      <td colSpan={5} style={{ ...cell, textAlign: "right", fontWeight: 700 }}>Less: Withholding Tax ({doc.ewtRate}%)</td>
                      <td style={{ ...cell, textAlign: "right", fontFamily: "monospace" }}>({fmt(totals.ewt)})</td>
                    </tr>
                    <tr style={{ pageBreakInside: "avoid" }}>
                      <td colSpan={5} style={{ ...cell, textAlign: "right", fontWeight: 900 }}>Net Amount Receivable</td>
                      <td style={{ ...cell, textAlign: "right", fontFamily: "monospace", fontWeight: 900 }}>₱{fmt(totals.netReceivable)}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>

            <p style={{ fontStyle: "italic", fontSize: "8.5pt", marginBottom: "6px" }}>
              Amount in words: <strong>{numberToWords(doc.ewtOn ? totals.netReceivable : totals.total)}</strong>
            </p>
            {doc.remarks && <p style={{ fontSize: "8.5pt", marginBottom: "6px" }}>Remarks: {doc.remarks}</p>}
            {!isInv && (
              <p style={{ fontSize: "8pt", border: "1px solid #000", padding: "5px 6px", marginBottom: "8px" }}>
                Received the above goods in good order and condition.
              </p>
            )}

            <div style={{ display: "grid", gridTemplateColumns: isInv ? "1fr 1fr" : "1fr 1fr 1fr", gap: "22px", fontSize: "8pt", paddingTop: "8px", borderTop: "1px solid #000" }}>
              {sigCol(isInv ? "Authorized signatory:" : "Delivered by:", "signatory", doc.sellerName)}
              {sigCol(isInv ? "Received by (customer):" : "Received in good order by:", "receivedBy", "Customer / authorized receiver")}
              {!isInv && sigCol("Inspected by:", "inspectedBy", "Inspector")}
            </div>

            {hasAtp && (
              <p style={{ fontSize: "6.5pt", color: "#475569", textAlign: "center", marginTop: "10px" }}>
                {[doc.atpNo && `ATP No. ${doc.atpNo}`, doc.atpDate && `Date issued: ${doc.atpDate}`, doc.serialRange && `Series: ${doc.serialRange}`].filter(Boolean).join(" | ")}
              </p>
            )}
          </div>
        </div>
        <p className="text-[10px] text-slate-500 flex items-center gap-1">
          <FileText className="w-3 h-3" /> Nothing downloads until you click Download.
        </p>
      </div>
    </div>
  );
};

export default PowSimpleDoc;
