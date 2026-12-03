/**
 * Pure logic for the Invoice / Delivery Receipt documents and for converting between POW, Quotation,
 * Invoice and Delivery Receipt records. No React, no DOM. Money is centavo-exact (half-up, see powPricing).
 *
 * Saved records live in localStorage as plain JSON (see powRegistry). POW / Quotation records keep their
 * historical shape; Invoice / DR records use the `SimpleDocData` shape below.
 */
import {
  allocateDiscount,
  computeRowPricing,
  discountAmountFor,
  discountLabel,
  normalizeDiscount,
  normalizeExcluded,
  ocmTierFor,
  resolveRates,
  roundCentavos,
  summarizePricing,
  type DiscountSpec,
  type PowCategory,
  type PricingOptions,
} from "./powPricing";
import { computeLaborLine, laborBaseAmount, normalizeLabor } from "./powLabor";

export type PowDocumentMode = "POW" | "QUOTATION" | "INVOICE" | "DELIVERY_RECEIPT";
export type SimpleDocMode = "INVOICE" | "DELIVERY_RECEIPT";

const r2 = roundCentavos;

// --- display names + file names ---------------------------------------------------

export const MODE_LABEL: Record<PowDocumentMode, string> = {
  POW: "Program of Work",
  QUOTATION: "Project Quotation",
  INVOICE: "Sales Invoice",
  DELIVERY_RECEIPT: "Delivery Receipt",
};

/** "Program_of_Work", "Project_Quotation", "Sales_Invoice", "Delivery_Receipt". */
export const MODE_FILE_LABEL: Record<PowDocumentMode, string> = {
  POW: "Program_of_Work",
  QUOTATION: "Project_Quotation",
  INVOICE: "Sales_Invoice",
  DELIVERY_RECEIPT: "Delivery_Receipt",
};

/** Letters, digits, dash and underscore only. */
export function safeStem(s: string, fallback = "DOCUMENT"): string {
  const t = (s || "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return t || fallback;
}

/** `<ref>_Program_of_Work.pdf`, `<ref>_Project_Quotation.pdf`, `<ref>_Sales_Invoice.pdf`, `<ref>_Delivery_Receipt.doc`. */
export function powFileName(refNo: string, mode: PowDocumentMode, ext: "pdf" | "doc", fallbackRef = "DOCUMENT"): string {
  return `${safeStem(refNo, safeStem(fallbackRef))}_${MODE_FILE_LABEL[mode]}.${ext}`;
}

// --- ABC (Approved Budget for the Contract) ----------------------------------------

export type AbcMode = "pow" | "manual";

/** ABC is either the POW total (auto) or a typed amount (manual). Always centavo-exact. */
export function resolveAbc(mode: AbcMode, manualAmount: number, powTotal: number): number {
  return mode === "manual" ? r2(Math.max(0, Number(manualAmount) || 0)) : r2(Math.max(0, powTotal || 0));
}

// --- Invoice / DR model --------------------------------------------------------------

export interface SimpleLine {
  id: string;
  itemNo: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  /** When set, the line amount is this typed amount (qty / price edits clear it). */
  amountOverride?: number;
}

export interface SignatureBlock {
  name: string;
  title: string;
  /** PNG / JPEG data URL, printed above the name line. */
  signature?: string;
}

export interface SimpleDocData {
  docMode: SimpleDocMode;
  /** Invoice no. or DR no. printed on the sheet. */
  /** Heading printed on the sheet, e.g. SALES INVOICE / SERVICE INVOICE / DELIVERY RECEIPT. */
  docTitle: string;
  docNo: string;
  /** File-name / list reference (auto from the customer name unless edited). */
  refNo: string;
  refAuto: boolean;
  refLetters: 3 | 6;
  trackingNumber: string;
  createdAt: number;
  date: string; // yyyy-mm-dd
  terms: string;
  poNumber: string;
  status: "DRAFT" | "ISSUED" | "PAID";
  customerName: string;
  customerAddress: string;
  customerTin: string;
  businessStyle: string;
  deliveryAddress: string;
  sellerName: string;
  sellerAddress: string;
  sellerTin: string;
  /** Optional BIR printing details: blank unless the user types them. */
  atpNo: string;
  atpDate: string;
  serialRange: string;
  lines: SimpleLine[];
  discount: DiscountSpec;
  vatOn: boolean;
  vatRate: number;
  /** true = unit prices already include VAT. */
  vatInclusive: boolean;
  ewtOn: boolean;
  ewtRate: number;
  remarks: string;
  signatory: SignatureBlock;
  receivedBy: SignatureBlock;
  inspectedBy: SignatureBlock;
  logo: string;
  useTenantLogo: boolean;
  source?: { type: PowDocumentMode; ref: string; tracking: string };
}

const nn = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));

export function lineAmount(l: Pick<SimpleLine, "quantity" | "unitPrice" | "amountOverride">): number {
  if (typeof l.amountOverride === "number" && Number.isFinite(l.amountOverride)) return r2(Math.max(0, l.amountOverride));
  return r2(nn(l.quantity) * nn(l.unitPrice));
}

/** Unit price shown next to an overridden amount (informational). */
export function lineUnitPrice(l: SimpleLine): number {
  if (typeof l.amountOverride === "number" && nn(l.quantity) > 0) return r2(l.amountOverride / nn(l.quantity));
  return r2(nn(l.unitPrice));
}

export interface SimpleTotals {
  amounts: number[];
  /** Sum of the lines before discount. */
  gross: number;
  discount: number;
  /** After discount, before / including VAT depending on the price basis. */
  afterDiscount: number;
  /** VATable sales (net of VAT), or plain sales when VAT is off. */
  vatableSales: number;
  vat: number;
  /** Total amount due. */
  total: number;
  ewt: number;
  /** total - withholding tax. */
  netReceivable: number;
}

/** Discount first (before tax), then VAT, then optional withholding tax. Every step rounded half-up to centavos. */
export function computeSimpleTotals(
  d: Pick<SimpleDocData, "lines" | "discount" | "vatOn" | "vatRate" | "vatInclusive" | "ewtOn" | "ewtRate">,
): SimpleTotals {
  const amounts = d.lines.map(lineAmount);
  const gross = r2(amounts.reduce((a, b) => a + b, 0));
  const discount = discountAmountFor(gross, d.discount);
  const afterDiscount = r2(gross - discount);
  const rate = nn(d.vatRate);
  let vatableSales = afterDiscount;
  let vat = 0;
  let total = afterDiscount;
  if (d.vatOn && rate > 0) {
    if (d.vatInclusive) {
      vatableSales = r2(afterDiscount / (1 + rate / 100));
      vat = r2(afterDiscount - vatableSales);
      total = afterDiscount;
    } else {
      vat = r2((afterDiscount * rate) / 100);
      total = r2(afterDiscount + vat);
    }
  }
  const ewt = d.ewtOn ? r2((vatableSales * nn(d.ewtRate)) / 100) : 0;
  return { amounts, gross, discount, afterDiscount, vatableSales, vat, total, ewt, netReceivable: r2(total - ewt) };
}

export function newLineId(): string {
  return `ln-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function blankSimpleLine(index: number): SimpleLine {
  return { id: newLineId(), itemNo: String(index + 1), description: "", unit: "", quantity: 1, unitPrice: 0 };
}

const blankSig = (): SignatureBlock => ({ name: "", title: "" });

/** A 100% empty Invoice / DR. Only `seller*` (the company's own identity) may be pre-filled by the caller. */
export function createBlankSimpleDoc(
  mode: SimpleDocMode,
  opts: { refNo: string; docNo: string; trackingNumber: string; now: number; date: string; seller?: Partial<Pick<SimpleDocData, "sellerName" | "sellerAddress" | "sellerTin">> },
): SimpleDocData {
  return {
    docMode: mode,
    docTitle: mode === "INVOICE" ? "SALES INVOICE" : "DELIVERY RECEIPT",
    docNo: opts.docNo,
    refNo: opts.refNo,
    refAuto: true,
    refLetters: 3,
    trackingNumber: opts.trackingNumber,
    createdAt: opts.now,
    date: opts.date,
    terms: "",
    poNumber: "",
    status: "DRAFT",
    customerName: "",
    customerAddress: "",
    customerTin: "",
    businessStyle: "",
    deliveryAddress: "",
    sellerName: opts.seller?.sellerName ?? "",
    sellerAddress: opts.seller?.sellerAddress ?? "",
    sellerTin: opts.seller?.sellerTin ?? "",
    atpNo: "",
    atpDate: "",
    serialRange: "",
    lines: [],
    discount: { type: "percent", value: 0 },
    // an invoice is VAT-exclusive 12% by default; a DR shows plain amounts
    vatOn: mode === "INVOICE",
    vatRate: 12,
    vatInclusive: false,
    ewtOn: false,
    ewtRate: 1,
    remarks: "",
    signatory: blankSig(),
    receivedBy: blankSig(),
    inspectedBy: blankSig(),
    logo: "",
    useTenantLogo: true,
  };
}

const sigFrom = (v: unknown): SignatureBlock => {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    name: str(o.name),
    title: str(o.title),
    ...(typeof o.signature === "string" && o.signature.startsWith("data:image/") ? { signature: o.signature } : {}),
  };
};

/** Validates a stored Invoice / DR record (anything missing falls back to the blank value). */
export function normalizeSimpleDoc(raw: unknown, base: SimpleDocData): SimpleDocData {
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const lines = Array.isArray(r.lines)
    ? (r.lines as unknown[])
        .filter((x) => x && typeof x === "object")
        .map((x, i): SimpleLine => {
          const l = x as Record<string, unknown>;
          return {
            id: str(l.id) || newLineId(),
            itemNo: str(l.itemNo) || String(i + 1),
            description: str(l.description),
            unit: str(l.unit),
            quantity: nn(l.quantity),
            unitPrice: nn(l.unitPrice),
            ...(typeof l.amountOverride === "number" && Number.isFinite(l.amountOverride) ? { amountOverride: l.amountOverride } : {}),
          };
        })
    : [];
  return {
    ...base,
    docTitle: str(r.docTitle) || base.docTitle,
    docNo: str(r.docNo) || base.docNo,
    refNo: str(r.refNo) || base.refNo,
    refAuto: r.refAuto === undefined ? false : Boolean(r.refAuto),
    refLetters: r.refLetters === 6 ? 6 : 3,
    trackingNumber: str(r.trackingNumber) || base.trackingNumber,
    createdAt: Number(r.createdAt) || base.createdAt,
    date: str(r.date) || base.date,
    terms: str(r.terms),
    poNumber: str(r.poNumber),
    status: r.status === "ISSUED" || r.status === "PAID" ? r.status : "DRAFT",
    customerName: str(r.customerName),
    customerAddress: str(r.customerAddress),
    customerTin: str(r.customerTin),
    businessStyle: str(r.businessStyle),
    deliveryAddress: str(r.deliveryAddress),
    sellerName: str(r.sellerName) || base.sellerName,
    sellerAddress: str(r.sellerAddress) || base.sellerAddress,
    sellerTin: str(r.sellerTin) || base.sellerTin,
    atpNo: str(r.atpNo),
    atpDate: str(r.atpDate),
    serialRange: str(r.serialRange),
    lines,
    discount: normalizeDiscount(r.discount),
    vatOn: r.vatOn === undefined ? base.vatOn : Boolean(r.vatOn),
    vatRate: nn(r.vatRate) || 12,
    vatInclusive: Boolean(r.vatInclusive),
    ewtOn: Boolean(r.ewtOn),
    ewtRate: nn(r.ewtRate) || 1,
    remarks: str(r.remarks),
    signatory: sigFrom(r.signatory),
    receivedBy: sigFrom(r.receivedBy),
    inspectedBy: sigFrom(r.inspectedBy),
    logo: typeof r.logo === "string" && r.logo.startsWith("data:image/") ? r.logo : "",
    useTenantLogo: r.useTenantLogo === undefined ? true : Boolean(r.useTenantLogo),
    ...(r.source && typeof r.source === "object"
      ? { source: { type: (r.source as any).type as PowDocumentMode, ref: str((r.source as any).ref), tracking: str((r.source as any).tracking) } }
      : {}),
  };
}

// --- POW / Quotation record -> totals (same math as the editor) ------------------------

export interface PowRecordTotals {
  rows: {
    id: string;
    itemNo: string;
    description: string;
    brandModel: string;
    unit: string;
    quantity: number;
    unitCost: number;
    totalCost: number;
  }[];
  labor: { description: string; amount: number } | null;
  discount: number;
  grandTotal: number;
  vatable: boolean;
}

/** Recomputes a saved POW / Quotation exactly like the editor does (rates, OCM tier, labor, discount, exclusions). */
export function computePowRecordTotals(rec: any): PowRecordTotals {
  const items: any[] = Array.isArray(rec?.items) ? rec.items : [];
  const category: PowCategory = rec?.projectTaxCategory === "INFRA" ? "INFRA" : "GOODS";
  const modern = !!rec?.ratesVersion;
  const opts: PricingOptions = {
    vatable: rec?.taxType !== "NON_VAT",
    mcitOn: modern ? rec?.mcitOn !== false : false,
    excluded: normalizeExcluded(rec?.excludedTaxes),
  };
  const mcitRate = typeof rec?.mcitRate === "number" ? rec.mcitRate : 2;
  const custom = (it: any): number | undefined =>
    typeof it.customUnitCost === "number" && !isNaN(it.customUnitCost)
      ? it.customUnitCost
      : typeof it.unitCost === "number" && !isNaN(it.unitCost)
        ? it.unitCost
        : undefined;
  const skip = items.map((it) => (custom(it) ?? 0) > 0);
  const alloc = allocateDiscount(items.map((it) => Number(it.materialCost) || 0), normalizeDiscount(rec?.discount), skip);
  const netTotal = r2(alloc.net.reduce((a, b) => a + b, 0));
  const labor = normalizeLabor(rec?.labor);
  const tier = ocmTierFor(netTotal + laborBaseAmount(labor, netTotal));
  const rows = items.map((it, i) => {
    const rates = resolveRates(it, category, tier.rate, mcitRate);
    const res = computeRowPricing(
      { materialCost: alloc.net[i], quantity: Number(it.quantity) || 0, rates, customUnitCost: custom(it) },
      opts,
    );
    return {
      id: String(it.id ?? i),
      itemNo: str(it.itemNo) || `Item ${i + 1}`,
      description: str(it.description),
      brandModel: str(it.brandModel),
      unit: str(it.unit),
      quantity: nn(it.quantity) || 1,
      unitCost: res.unitCost,
      totalCost: res.totalCost,
      rates,
      result: res,
      material: alloc.net[i],
    };
  });
  const laborLine = computeLaborLine(labor, netTotal, category, tier.rate, mcitRate, opts);
  const summary = summarizePricing(
    [
      ...rows.map((r) => ({ materialCost: r.material, rates: r.rates, result: r.result })),
      ...(laborLine
        ? [{ materialCost: laborLine.base, labor: { pctText: laborLine.pctText }, rates: laborLine.rates, result: laborLine.result }]
        : []),
    ],
    opts,
    alloc.discount > 0
      ? { gross: r2(items.reduce((a, it) => a + (Number(it.materialCost) || 0), 0)), amount: alloc.discount, label: discountLabel(normalizeDiscount(rec?.discount)) }
      : undefined,
  );
  return {
    rows: rows.map(({ rates: _r, result: _x, material: _m, ...keep }) => keep),
    labor: laborLine && labor ? { description: labor.description, amount: laborLine.result.totalCost } : null,
    discount: alloc.discount,
    grandTotal: summary.grandTotal,
    vatable: opts.vatable,
  };
}

// --- conversions ------------------------------------------------------------------------

export const toYmd = (d: Date): string => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Lines of a POW / Quotation record: each row's TOTAL cost (all add-ons included) becomes the line amount. */
export function linesFromPowRecord(rec: any, mode: "POW" | "QUOTATION"): SimpleLine[] {
  const t = computePowRecordTotals(rec);
  const lines: SimpleLine[] = t.rows.map((r, i) => ({
    id: newLineId(),
    itemNo: String(i + 1),
    description: mode === "QUOTATION" && r.brandModel ? `${r.description} (Brand/Model: ${r.brandModel})` : r.description,
    unit: r.unit,
    quantity: r.quantity,
    unitPrice: r.unitCost,
    amountOverride: r.totalCost,
  }));
  if (t.labor) {
    lines.push({
      id: newLineId(),
      itemNo: String(lines.length + 1),
      description: t.labor.description || "Labor and installation services",
      unit: "l.s.",
      quantity: 1,
      unitPrice: t.labor.amount,
      amountOverride: t.labor.amount,
    });
  }
  return lines;
}

/** Fresh Invoice / DR filled from a saved POW or Quotation: items copied (editable); nothing else leaks over. */
export function simpleDocFromPowRecord(rec: any, target: SimpleDocMode, base: SimpleDocData): SimpleDocData {
  const src: "POW" | "QUOTATION" = rec?.docMode === "QUOTATION" ? "QUOTATION" : "POW";
  const t = computePowRecordTotals(rec);
  const projectName = str(rec?.projectTitle);
  const entity = str(rec?.procuringEntity);
  return {
    ...base,
    docMode: target,
    customerName: entity,
    customerAddress: str(rec?.projectLocation),
    deliveryAddress: str(rec?.projectLocation),
    sellerName: base.sellerName || str(rec?.contractorName),
    sellerAddress: base.sellerAddress || str(rec?.contractorAddress),
    sellerTin: base.sellerTin || str(rec?.contractorTin),
    terms: src === "QUOTATION" ? str(rec?.paymentTerms) : "",
    remarks: projectName ? `Re: ${projectName}` : "",
    lines: linesFromPowRecord(rec, src),
    // the source prices already carry their taxes: an invoice states the VAT inside the total, a DR shows plain amounts
    vatOn: target === "INVOICE" ? t.vatable : false,
    vatInclusive: true,
    discount: { type: "percent", value: 0 },
    source: {
      type: src,
      ref: str(rec?.projectRefNo) || str(rec?.rfqNumber),
      tracking: str(rec?.trackingNumber),
    },
  };
}

/** Fresh Invoice / DR filled from a saved Invoice (or DR): lines, customer and discount copied, all editable. */
export function simpleDocFromSimple(src: SimpleDocData, target: SimpleDocMode, base: SimpleDocData): SimpleDocData {
  return {
    ...base,
    docMode: target,
    customerName: src.customerName,
    customerAddress: src.customerAddress,
    customerTin: src.customerTin,
    businessStyle: src.businessStyle,
    deliveryAddress: src.deliveryAddress || src.customerAddress,
    poNumber: src.poNumber,
    terms: target === "INVOICE" ? src.terms : "",
    sellerName: src.sellerName,
    sellerAddress: src.sellerAddress,
    sellerTin: src.sellerTin,
    remarks: src.remarks,
    lines: src.lines.map((l) => ({ ...l, id: newLineId() })),
    discount: { ...src.discount },
    vatOn: src.vatOn,
    vatRate: src.vatRate,
    vatInclusive: src.vatInclusive,
    ewtOn: false,
    source: { type: src.docMode, ref: src.docNo || src.refNo, tracking: src.trackingNumber },
  };
}
