/**
 * On-Command AI Document Builder for BiDOCS:
 * Creates schema-valid Programs of Work (POW), Project Quotations, Sales/Service Invoices,
 * and Delivery Receipts from natural-language commands OR structured inputs.
 *
 * Uses BiDOCS's exact centavo-exact pricing engine (powPricing, powDocs, powRegistry),
 * auto-generates Procuring Entity Reference Numbers & immutable Tracking IDs,
 * records every creation to the cryptographic Audit Trail, and saves cleanly so the
 * POW Editor can open, sign, and export neat PDF/Word files with zero extra work.
 */
import type { Tenant, User } from "../types";
import { hasActionPermission, hasTabAccess } from "../types";
import {
  auditPowEvent,
  createBlankPow,
  createSimpleDocFromSource,
  findPowByTrackingId,
  generateAutoRefNo,
  generateTrackingId,
  listSavedPows,
  manilaStamp,
  readSavedPow,
  sanitizeScope,
  type PowDocumentMode,
  type StorageLike,
} from "./powRegistry";
import {
  computePowRecordTotals,
  computeSimpleTotals,
  createBlankSimpleDoc,
  MODE_LABEL,
  newLineId,
  normalizeSimpleDoc,
  resolveAbc,
  type AbcMode,
  type SimpleDocData,
  type SimpleLine,
} from "./powDocs";
import {
  autoRateFields,
  ocmRateFor,
  roundCentavos,
  type DiscountSpec,
  type ExcludableLine,
  type PowCategory,
} from "./powPricing";
import { DEFAULT_LABOR_DESCRIPTION, type PowLabor } from "./powLabor";

export interface ParsedLineItem {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  brandModel?: string;
}

export interface AiPowCommandSpec {
  mode: PowDocumentMode;
  procuringEntity: string;
  projectTitle: string;
  location?: string;
  durationDays?: string;
  category: PowCategory;
  abcMode: AbcMode;
  manualAbc?: number;
  refLetters: 3 | 6;
  customRefNo?: string;
  items: ParsedLineItem[];
  labor?: {
    enabled: boolean;
    percentage?: number;
    customAmount?: number;
    description?: string;
  };
  discount?: DiscountSpec;
  vatable: boolean;
  mcitOn: boolean;
  excludedTaxes: ExcludableLine[];
  paymentTerms?: string;
  deliveryPeriod?: string;
  warrantyTerms?: string;
  /** For Invoice / DR converted from an existing POW or Quotation. */
  sourceRefOrTracking?: string;
  docTitle?: string;
  remarks?: string;
}

export interface CreatedDocumentResult {
  ok: true;
  mode: PowDocumentMode;
  modeLabel: string;
  scope: string;
  refNo: string;
  trackingNumber: string;
  title: string;
  customer: string;
  itemCount: number;
  grandTotal: number;
  abcAmount: number;
  discountAmount: number;
  vatable: boolean;
  summaryLines: string[];
}

export interface DocumentCreationError {
  ok: false;
  error: string;
}

export type AiDocumentResult = CreatedDocumentResult | DocumentCreationError;

// ───────────────────────────── Natural-Language Parser ─────────────────────────────

const parseMoney = (raw: string): number => {
  const cleaned = raw.replace(/[₱,\s]/g, "").toLowerCase();
  const m = cleaned.match(/^(\d+(?:\.\d+)?)(k|m)?$/);
  if (!m) return 0;
  let n = parseFloat(m[1]);
  if (m[2] === "k") n *= 1_000;
  if (m[2] === "m") n *= 1_000_000;
  return Number.isFinite(n) && n >= 0 ? roundCentavos(n) : 0;
};

const KNOWN_UNITS =
  "units?|pcs?|pieces?|sets?|bags?|cu\\.?m|sq\\.?m|l\\.m\\.?|kg|kgs?|tons?|liters?|ltrs?|boxes?|rolls?|lots?|l\\.s\\.?|packs?|pairs?|gallons?|gals?|drums?|sheets?|lengths?|meters?|m|ft|bundles?|bottles?|cans?|kits?|licenses?|seats?|months?|days?";

/**
 * Parses one item fragment like:
 * - "500 bags Portland Cement @ 280"
 * - "20 units Dell Latitude Laptop (Intel i7) at 45,000"
 * - "CCTV Camera System x 10 @ 6500"
 * - "Concrete Mixing @ 85000"
 */
export function parseLineItemSegment(raw: string): ParsedLineItem | null {
  const s = raw.trim().replace(/^[-•*]\s*/, "").replace(/^\d+[.)]\s+/, "").trim();
  if (!s || s.length < 3) return null;

  // Extract price at the end: "@ 45,000", "at ₱45,000", "= 45000", "PHP 45,000", "P45,000"
  const priceRe = /(?:@|\bat\b|=|php|₱|\bp(?=\d))\s*₱?\s*([\d,]+(?:\.\d+)?[km]?)(?:\s*(?:each|\/\w+|per\s+\w+))?\s*$/i;
  const priceMatch = s.match(priceRe);
  if (!priceMatch) return null;

  const unitPrice = parseMoney(priceMatch[1]);
  if (unitPrice <= 0) return null;

  let head = s.slice(0, priceMatch.index).trim().replace(/[-–:,]+$/, "").trim();
  if (!head) return null;

  let quantity = 1;
  let unit = "unit";

  // Pattern A: leading "<qty> <unit> <description>"
  const leadUnitRe = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s+(${KNOWN_UNITS})\\b\\s*(?:of\\s+)?(.+)$`, "i");
  const mA = head.match(leadUnitRe);
  if (mA) {
    quantity = Math.max(0.01, parseFloat(mA[1]) || 1);
    unit = mA[2];
    head = mA[3].trim();
  } else {
    // Pattern B: leading "<qty>x <description>" or "<qty> <description>"
    const leadQtyRe = /^(\d+(?:\.\d+)?)\s*(?:x\s*)?([A-Za-z].+)$/i;
    const mB = head.match(leadQtyRe);
    if (mB) {
      quantity = Math.max(0.01, parseFloat(mB[1]) || 1);
      head = mB[2].trim();
    } else {
      // Pattern C: trailing "x <qty> [<unit>]"
      const trailRe = new RegExp(`^(.+?)\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)(?:\\s+(${KNOWN_UNITS}))?$`, "i");
      const mC = head.match(trailRe);
      if (mC) {
        head = mC[1].trim();
        quantity = Math.max(0.01, parseFloat(mC[2]) || 1);
        if (mC[3]) unit = mC[3];
      }
    }
  }

  // Optional "(Brand/Model)" or "[Brand/Model]"
  let brandModel: string | undefined;
  const bmMatch = head.match(/\(([^)]{2,60})\)\s*$/);
  if (bmMatch) {
    brandModel = bmMatch[1].trim();
    head = head.slice(0, bmMatch.index).trim();
  }

  if (!head) return null;
  return {
    description: head,
    quantity,
    unit,
    unitPrice,
    ...(brandModel ? { brandModel } : {}),
  };
}

/**
 * Parses a natural-language user command into a structured AiPowCommandSpec.
 * Example:
 *   "Create a POW for DPWH Region III - Road Rehabilitation, ABC 2,500,000, 60 days, Infra:
 *    500 bags Portland Cement @ 280, 120 cu.m Washed Sand @ 1200, labor 35%"
 */
export function parsePowCommand(command: string): AiPowCommandSpec {
  const text = command.trim();
  const lower = text.toLowerCase();

  // 1. Detect document mode
  let mode: PowDocumentMode = "POW";
  let docTitle: string | undefined;
  if (/\b(?:delivery\s*receipt|\bdr\b)\b/i.test(text)) {
    mode = "DELIVERY_RECEIPT";
    docTitle = "DELIVERY RECEIPT";
  } else if (/\b(?:service\s*invoice|sales\s*invoice|\binvoice\b)\b/i.test(text)) {
    mode = "INVOICE";
    docTitle = /\bservice\s*invoice\b/i.test(text) ? "SERVICE INVOICE" : "SALES INVOICE";
  } else if (/\b(?:quotation|quote|rfq)\b/i.test(text)) {
    mode = "QUOTATION";
  }

  // 2. Check if converting from an existing POW / Quotation ("from POW ABC-2026..." / "from tracking ...")
  let sourceRefOrTracking: string | undefined;
  const fromMatch = text.match(
    /\bfrom\s+(?:pow|quotation|quote|invoice|tracking(?:\s*(?:no|number|id))?|ref(?:\s*(?:no|number))?)?\s*#?\s*([A-Za-z0-9][A-Za-z0-9_-]{3,})/i,
  );
  if (fromMatch && (mode === "INVOICE" || mode === "DELIVERY_RECEIPT")) {
    sourceRefOrTracking = fromMatch[1].trim();
  }

  // 3. Category (INFRA vs GOODS)
  const category: PowCategory =
    /\b(infra|infrastructure|civil\s*works|road|building|bridge|construction|rehab|rehabilitation|drainage|concrete|masonry)\b/i.test(
      text,
    )
      ? "INFRA"
      : "GOODS";

  // 4. Tax toggles & exclusions
  const vatable = !/\b(non[- ]?vat|remove\s+vat|no\s+vat|without\s+vat|exempt\s+vat)\b/i.test(lower);
  const mcitOn = !/\b(remove\s+mcit|no\s+mcit|without\s+mcit|exclude\s+mcit)\b/i.test(lower);
  const excludedTaxes: ExcludableLine[] = [];
  if (/\b(remove|no|without|exclude)\s+ocm\b/i.test(lower)) excludedTaxes.push("ocm");
  if (/\b(remove|no|without|exclude)\s+(?:w\.?\s*tax|withholding)\b/i.test(lower)) excludedTaxes.push("wTax");
  if (/\b(remove|no|without|exclude)\s+(?:ew\.?\s*tax|ewt)\b/i.test(lower)) excludedTaxes.push("ewTax");
  if (/\b(remove|no|without|exclude)\s+retention\b/i.test(lower)) excludedTaxes.push("retention");
  if (/\b(remove|no|without|exclude)\s+(?:w\.?m\.?|markup)\b/i.test(lower)) excludedTaxes.push("markup");
  if (/\b(remove|no|without|exclude)\s+(?:equip(?:ment)?\s*)?warranty\b/i.test(lower)) excludedTaxes.push("warranty");
  if (/\b(remove|no|without|exclude)\s+(?:delivery|shipping)\b/i.test(lower)) excludedTaxes.push("delivery");

  // 5. Discount
  let discount: DiscountSpec | undefined;
  const pctDisc = text.match(/(?:(\d+(?:\.\d+)?)\s*%\s*discount|discount\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%)/i);
  const amtDisc = text.match(/discount\s*(?:of\s*)?(?:php|₱|p)?\s*([\d,]+(?:\.\d+)?[km]?)(?!\s*%)/i);
  if (pctDisc) {
    discount = { type: "percent", value: parseFloat(pctDisc[1] || pctDisc[2]) || 0 };
  } else if (amtDisc) {
    discount = { type: "amount", value: parseMoney(amtDisc[1]) };
  }

  // 6. Labor
  let labor: AiPowCommandSpec["labor"];
  const laborPct = text.match(/\blabor\s*(?:at|of)?\s*(\d+(?:\.\d+)?)\s*%/i);
  const laborAmt = text.match(/\blabor\s*(?:at|of|=)?\s*(?:php|₱|p)?\s*([\d,]+(?:\.\d+)?[km]?)(?!\s*%)/i);
  if (laborPct) {
    labor = { enabled: true, percentage: parseFloat(laborPct[1]) || 35, description: DEFAULT_LABOR_DESCRIPTION };
  } else if (laborAmt) {
    const amt = parseMoney(laborAmt[1]);
    if (amt > 0) labor = { enabled: true, customAmount: amt, description: DEFAULT_LABOR_DESCRIPTION };
  } else if (/\bwith\s+labor\b/i.test(lower)) {
    labor = { enabled: true, percentage: 35, description: DEFAULT_LABOR_DESCRIPTION };
  }

  // 7. ABC Amount (manual vs auto)
  let abcMode: AbcMode = "pow";
  let manualAbc: number | undefined;
  const abcMatch = text.match(/\babc\s*(?:amount|budget|=|is|of|:)?\s*(?:php|₱|p)?\s*([\d,]+(?:\.\d+)?[km]?)/i);
  if (abcMatch) {
    const val = parseMoney(abcMatch[1]);
    if (val > 0) {
      abcMode = "manual";
      manualAbc = val;
    }
  }

  // 8. Duration & Location & Ref Letters
  const durMatch = text.match(/\b(\d{1,4})\s*(?:calendar\s*)?days?\b/i);
  const durationDays = durMatch ? durMatch[1] : undefined;
  const locMatch = text.match(/\b(?:location|site|at\s+location)\s*[:=-]\s*([^,;\n]+)/i);
  const location = locMatch ? locMatch[1].trim() : undefined;
  const refLetters: 3 | 6 = /\b6[- ]?letters?\b/i.test(lower) ? 6 : 3;

  // 9. Procuring Entity & Project Title
  let procuringEntity = "";
  let projectTitle = "";

  // Explicit labeled fields first
  const entityLabel = text.match(/\b(?:procuring\s*entity|agency|client|customer)\s*[:=-]\s*([^,;\n]+)/i);
  const titleLabel = text.match(/\b(?:project\s*title|project|title)\s*[:=-]\s*([^,;\n]+)/i);
  if (entityLabel) procuringEntity = entityLabel[1].trim();
  if (titleLabel) projectTitle = titleLabel[1].trim();

  // Natural phrasing: "Create POW for <Entity> - <Title>, ..." or "Create POW for <Title>"
  if (!procuringEntity || !projectTitle) {
    const forMatch = text.match(
      /\bfor\s+([^:\n]+?)(?=\s*(?::|,|;|\babc\b|\blabor\b|\bdiscount\b|\bitems?\b|\bwith\b|\bremove\b|\bnon[- ]?vat\b|\d+\s*(?:calendar\s*)?days?|$))/i,
    );
    if (forMatch) {
      const chunk = forMatch[1].trim();
      const dashSplit = chunk.split(/\s+[-–—]\s+/);
      if (dashSplit.length >= 2) {
        if (!procuringEntity) procuringEntity = dashSplit[0].trim();
        if (!projectTitle) projectTitle = dashSplit.slice(1).join(" - ").trim();
      } else {
        if (!procuringEntity) procuringEntity = chunk;
        if (!projectTitle) projectTitle = chunk;
      }
    }
  }

  // 10. Parse Line Items (split on newlines, semicolons, or commas after ":" / "items:" / "with:")
  const items: ParsedLineItem[] = [];
  const itemSection = text.includes(":") ? text.slice(text.indexOf(":") + 1) : text;
  const rawSegments = itemSection
    .split(
      /[\n;]+|,(?=\s*(?:[-•*]|\d+(?:\.\d+)?\s*(?:%|x\b|[a-z])|[A-Za-z][^,@]*@|(?:labor|discount|abc|remove|exclude|non[- ]?vat|no\s+vat|without\s+vat|location|duration)\b))/i,
    )
    .map((x) => x.trim())
    .filter(Boolean);

  for (const seg of rawSegments) {
    // Skip metadata segments (labor / discount / abc / remove vat)
    if (/^(?:labor|discount|abc|remove|exclude|non[- ]?vat|no\s+vat|location|duration)/i.test(seg)) continue;
    const parsed = parseLineItemSegment(seg);
    if (parsed) items.push(parsed);
  }

  return {
    mode,
    procuringEntity,
    projectTitle,
    location,
    durationDays,
    category,
    abcMode,
    manualAbc,
    refLetters,
    items,
    labor,
    discount,
    vatable,
    mcitOn,
    excludedTaxes,
    sourceRefOrTracking,
    docTitle,
  };
}

// ───────────────────────────── Document Creator ─────────────────────────────

function uniqueScope(tenantId: string, refNo: string, store: StorageLike): string {
  let scope = sanitizeScope(refNo);
  const prefix = `bidocs_pow_${tenantId || "default"}_`;
  while (store.getItem(prefix + scope) !== null) scope += "_";
  return scope;
}

/**
 * Creates & persists a POW, Quotation, Sales Invoice, or Delivery Receipt for the active tenant.
 * Strictly enforces RBAC permissions and records an immutable Audit Trail entry.
 */
export function createDocumentFromAiSpec(
  tenant: Tenant,
  user: User,
  spec: AiPowCommandSpec,
  store: StorageLike = localStorage,
  now: Date = new Date(),
): AiDocumentResult {
  if (!hasTabAccess(user, "pow") || !hasActionPermission(user, "canCreateDocuments")) {
    return {
      ok: false,
      error: "Permission denied: your role does not have permission to create POW / Quotation / Invoice / DR documents.",
    };
  }

  const tenantId = tenant.id;
  const actor = user.fullName || user.email || "Authorized User";
  const prefix = `bidocs_pow_${tenantId}_`;

  // ── Case A: Convert existing POW / Quotation into Invoice or Delivery Receipt ──
  if ((spec.mode === "INVOICE" || spec.mode === "DELIVERY_RECEIPT") && spec.sourceRefOrTracking) {
    const found = findPowByTrackingId(tenantId, spec.sourceRefOrTracking, store);
    if (!found) {
      const available = listSavedPows(tenantId, store)
        .filter((p) => p.mode === "POW" || p.mode === "QUOTATION")
        .slice(0, 5)
        .map((p) => `${p.refNo} (${p.title})`)
        .join(", ");
      return {
        ok: false,
        error: `Could not find a saved POW or Quotation matching "${spec.sourceRefOrTracking}".${available ? ` Available: ${available}` : ""}`,
      };
    }

    const made = createSimpleDocFromSource(
      tenantId,
      found.scope,
      spec.mode,
      now,
      store,
      { name: tenant.companyName, address: tenant.address, tin: tenant.tin },
      actor,
    );
    if (!made) {
      return { ok: false, error: "Source document could not be copied." };
    }

    const raw = readSavedPow(tenantId, made.scope, store);
    const blank = createBlankSimpleDoc(spec.mode, {
      refNo: made.refNo,
      docNo: made.refNo,
      trackingNumber: raw?.trackingNumber || generateTrackingId(now),
      now: now.getTime(),
      date: manilaStamp(now).isoDate,
    });
    const doc: SimpleDocData = normalizeSimpleDoc(raw, blank);
    if (spec.docTitle) doc.docTitle = spec.docTitle;
    if (spec.discount && spec.discount.value > 0) doc.discount = spec.discount;
    if (!spec.vatable) doc.vatOn = false;
    if (spec.remarks) doc.remarks = spec.remarks;

    store.setItem(prefix + made.scope, JSON.stringify({ ...doc, savedAt: now.getTime(), createdByAi: true }));
    const totals = computeSimpleTotals(doc);
    notifyPowUpdated();

    return {
      ok: true,
      mode: spec.mode,
      modeLabel: MODE_LABEL[spec.mode],
      scope: made.scope,
      refNo: doc.refNo,
      trackingNumber: doc.trackingNumber,
      title: doc.customerName || found.title,
      customer: doc.customerName,
      itemCount: doc.lines.length,
      grandTotal: totals.total,
      abcAmount: totals.total,
      discountAmount: totals.discount,
      vatable: doc.vatOn,
      summaryLines: [
        `Converted from ${MODE_LABEL[found.docMode]} ${found.refNo} (${doc.lines.length} line item${doc.lines.length === 1 ? "" : "s"}).`,
        ...(totals.discount > 0 ? [`Discount applied: ₱${totals.discount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`] : []),
        `VAT: ${doc.vatOn ? `${doc.vatRate}%` : "Removed / Exempt"}`,
      ],
    };
  }

  // ── Case B: Direct Sales Invoice / Delivery Receipt ───────────────────────────
  if (spec.mode === "INVOICE" || spec.mode === "DELIVERY_RECEIPT") {
    const refNo = spec.customRefNo?.trim() || generateAutoRefNo(spec.procuringEntity, now, spec.mode, spec.refLetters);
    const scope = uniqueScope(tenantId, refNo, store);
    const tracking = generateTrackingId(now);
    const seq = refNo.replace(/^[A-Z0-9]+-/, "");
    const doc = createBlankSimpleDoc(spec.mode, {
      refNo,
      docNo: `${spec.mode === "INVOICE" ? "INV" : "DR"}-${seq}`,
      trackingNumber: tracking,
      now: now.getTime(),
      date: manilaStamp(now).isoDate,
      seller: {
        sellerName: tenant.companyName,
        sellerAddress: tenant.address,
        sellerTin: tenant.tin,
      },
    });
    doc.refAuto = !spec.customRefNo;
    doc.refLetters = spec.refLetters;
    if (spec.docTitle) doc.docTitle = spec.docTitle;
    doc.customerName = spec.procuringEntity || spec.projectTitle || "";
    doc.customerAddress = spec.location || "";
    doc.deliveryAddress = spec.location || "";
    doc.remarks = spec.remarks || (spec.projectTitle && spec.projectTitle !== doc.customerName ? `Re: ${spec.projectTitle}` : "");
    doc.vatOn = spec.mode === "INVOICE" ? spec.vatable : false;
    if (spec.discount && spec.discount.value > 0) doc.discount = spec.discount;
    doc.signatory = {
      name: tenant.authorizedSignatory?.name || "",
      title: tenant.authorizedSignatory?.title || "",
    };
    doc.lines = spec.items.map(
      (it, idx): SimpleLine => ({
        id: newLineId(),
        itemNo: String(idx + 1),
        description: it.brandModel ? `${it.description} (${it.brandModel})` : it.description,
        unit: it.unit || "unit",
        quantity: it.quantity,
        unitPrice: it.unitPrice,
      }),
    );

    store.setItem(prefix + scope, JSON.stringify({ ...doc, savedAt: now.getTime(), createdByAi: true }));
    auditPowEvent({
      tenantId,
      kind: "CREATE",
      mode: spec.mode,
      entityId: refNo,
      name: refNo,
      actor,
      summary: `BiDOCS AI created ${MODE_LABEL[spec.mode]} ${refNo} for ${doc.customerName || "Customer"} (${doc.lines.length} items)`,
      details: { scope, refNo, trackingNumber: tracking, createdByAi: true, itemCount: doc.lines.length },
    });
    const totals = computeSimpleTotals(doc);
    notifyPowUpdated();

    return {
      ok: true,
      mode: spec.mode,
      modeLabel: MODE_LABEL[spec.mode],
      scope,
      refNo,
      trackingNumber: tracking,
      title: doc.customerName || MODE_LABEL[spec.mode],
      customer: doc.customerName,
      itemCount: doc.lines.length,
      grandTotal: totals.total,
      abcAmount: totals.total,
      discountAmount: totals.discount,
      vatable: doc.vatOn,
      summaryLines: [
        `Document No.: ${doc.docNo} | Tracking: ${tracking}`,
        `${doc.lines.length} line item${doc.lines.length === 1 ? "" : "s"} | VAT: ${doc.vatOn ? `${doc.vatRate}%` : "Off"}`,
      ],
    };
  }

  // ── Case C: Program of Work (POW) or Project Quotation ────────────────────────
  const hasAnyContent =
    Boolean(spec.procuringEntity || spec.projectTitle || spec.items.length > 0 || spec.manualAbc);

  if (!hasAnyContent) {
    const blank = createBlankPow(tenantId, now, store, spec.mode, actor);
    const saved = readSavedPow(tenantId, blank.scope, store);
    notifyPowUpdated();
    return {
      ok: true,
      mode: spec.mode,
      modeLabel: MODE_LABEL[spec.mode],
      scope: blank.scope,
      refNo: blank.refNo,
      trackingNumber: String(saved?.trackingNumber || ""),
      title: MODE_LABEL[spec.mode],
      customer: "",
      itemCount: 0,
      grandTotal: 0,
      abcAmount: 0,
      discountAmount: 0,
      vatable: true,
      summaryLines: [`Created blank ${MODE_LABEL[spec.mode]} ready to fill in the editor.`],
    };
  }

  const refNo = spec.customRefNo?.trim() || generateAutoRefNo(spec.procuringEntity, now, spec.mode, spec.refLetters);
  const scope = uniqueScope(tenantId, refNo, store);
  const tracking = generateTrackingId(now);

  // Build exact PowItem rows with autoRateFields
  const rawMaterialSum = spec.items.reduce((sum, it) => sum + roundCentavos(it.quantity * it.unitPrice), 0);
  const ocmRate = ocmRateFor(rawMaterialSum);
  const rateDefaults = autoRateFields(spec.category);

  const powItems = spec.items.map((it, idx) => ({
    id: `ai-item-${now.getTime().toString(36)}-${idx + 1}`,
    itemNo: `Item ${idx + 1}`,
    part: spec.category === "INFRA" ? "PART I - CIVIL WORKS & MATERIALS" : "PART I - GOODS & EQUIPMENT",
    description: it.description,
    brandModel: it.brandModel || "",
    quantity: it.quantity,
    unit: it.unit || "unit",
    materialCost: roundCentavos(it.quantity * it.unitPrice),
    ocmRate: rateDefaults.ocmRate,
    ocmAuto: true,
    taxRate: rateDefaults.taxRate,
    profitRate: rateDefaults.profitRate,
    vatRate: rateDefaults.vatRate,
    retentionRate: rateDefaults.retentionRate,
    warrantyRate: rateDefaults.warrantyRate,
    equipWarrantyRate: rateDefaults.equipWarrantyRate,
    deliveryRate: rateDefaults.deliveryRate,
    mcitRate: rateDefaults.mcitRate,
    statementOfCompliance: "COMPLY",
  }));

  const labor: PowLabor | null = spec.labor?.enabled
    ? {
        description: spec.labor.description || DEFAULT_LABOR_DESCRIPTION,
        mode: spec.labor.customAmount && spec.labor.customAmount > 0 ? "amount" : "pct",
        pct: spec.labor.percentage ?? 35,
        amount: spec.labor.customAmount ?? 0,
      }
    : null;

  const record: Record<string, unknown> = {
    docMode: spec.mode,
    projectTitle: spec.projectTitle || (spec.procuringEntity ? `${spec.procuringEntity} — ${MODE_LABEL[spec.mode]}` : ""),
    projectRefNo: refNo,
    rfqNumber: spec.mode === "QUOTATION" ? refNo : "",
    refAuto: !spec.customRefNo,
    refLetters: spec.refLetters,
    trackingNumber: tracking,
    procuringEntity: spec.procuringEntity,
    implementingOffice: spec.procuringEntity,
    projectLocation: spec.location || "",
    sourceOfFunds: "",
    projectDurationDays: spec.durationDays || (spec.mode === "POW" ? "30" : ""),
    deliveryPeriod: spec.deliveryPeriod || (spec.durationDays ? `${spec.durationDays} Calendar Days` : "30 Calendar Days"),
    paymentTerms: spec.paymentTerms || (spec.mode === "QUOTATION" ? "30 Days upon Delivery & Inspection" : ""),
    warrantyTerms: spec.warrantyTerms || (spec.mode === "QUOTATION" ? "1 Year Standard Warranty" : ""),
    projectTaxCategory: spec.category,
    taxType: spec.vatable ? "VAT" : "NON_VAT",
    mcitOn: spec.mcitOn,
    mcitRate: 2,
    excludedTaxes: spec.excludedTaxes,
    discount: spec.discount && spec.discount.value > 0 ? spec.discount : { type: "percent", value: 0 },
    abcMode: spec.abcMode,
    appropriationAmount: spec.abcMode === "manual" ? spec.manualAbc || 0 : 0,
    contractorName: tenant.companyName,
    contractorAddress: tenant.address,
    contractorTin: tenant.tin,
    contractorPhilgeps: tenant.philgepsPlatinumNo,
    signatoryName: tenant.authorizedSignatory?.name || "",
    signatoryTitle: tenant.authorizedSignatory?.title || "",
    approvalStatus: "DRAFT",
    scopeChosen: true,
    ratesVersion: 2,
    items: powItems,
    labor,
    attachments: [],
    createdAt: now.getTime(),
    savedAt: now.getTime(),
    createdByAi: true,
  };

  const totals = computePowRecordTotals(record);
  const abcAmount = resolveAbc(spec.abcMode, spec.manualAbc || 0, totals.grandTotal);
  record.grandTotal = totals.grandTotal;
  record.appropriationAmount = abcAmount;

  store.setItem(prefix + scope, JSON.stringify(record));
  auditPowEvent({
    tenantId,
    kind: "CREATE",
    mode: spec.mode,
    entityId: refNo,
    name: refNo,
    actor,
    summary: `BiDOCS AI created ${MODE_LABEL[spec.mode]} ${refNo} for ${spec.procuringEntity || "Client"} (${powItems.length} items, ₱${totals.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })})`,
    details: {
      scope,
      refNo,
      trackingNumber: tracking,
      category: spec.category,
      itemCount: powItems.length,
      grandTotal: totals.grandTotal,
      abcAmount,
      createdByAi: true,
    },
  });
  notifyPowUpdated();

  return {
    ok: true,
    mode: spec.mode,
    modeLabel: MODE_LABEL[spec.mode],
    scope,
    refNo,
    trackingNumber: tracking,
    title: String(record.projectTitle || MODE_LABEL[spec.mode]),
    customer: spec.procuringEntity,
    itemCount: powItems.length,
    grandTotal: totals.grandTotal,
    abcAmount,
    discountAmount: totals.discount,
    vatable: totals.vatable,
    summaryLines: [
      `Category: ${spec.category} | OCM Tier: ${ocmRate}% | VAT: ${totals.vatable ? "12% VAT" : "NON-VAT"}`,
      `ABC (${spec.abcMode === "manual" ? "Manual" : "Auto POW Total"}): ₱${abcAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`,
      ...(totals.labor ? [`Labor Included: ₱${totals.labor.amount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`] : []),
      ...(totals.discount > 0 ? [`Discount Applied: ₱${totals.discount.toLocaleString("en-US", { minimumFractionDigits: 2 })}`] : []),
      ...(spec.excludedTaxes.length > 0 ? [`Removed Taxes/Add-ons: ${spec.excludedTaxes.join(", ")}`] : []),
    ],
  };
}

/** Saves the target POW scope in sessionStorage so opening the POW tab jumps straight into that document. */
export const OPEN_POW_TARGET_KEY = "bidocs_open_pow_target";

export function queueOpenPowTarget(scope: string, mode: PowDocumentMode): void {
  try {
    sessionStorage.setItem(OPEN_POW_TARGET_KEY, JSON.stringify({ scope, mode, ts: Date.now() }));
  } catch {
    /* ignore */
  }
}

export function consumeOpenPowTarget(): { scope: string; mode: PowDocumentMode } | null {
  try {
    const raw = sessionStorage.getItem(OPEN_POW_TARGET_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(OPEN_POW_TARGET_KEY);
    const parsed = JSON.parse(raw) as { scope?: string; mode?: PowDocumentMode };
    if (parsed?.scope && parsed?.mode) return { scope: parsed.scope, mode: parsed.mode };
  } catch {
    /* ignore */
  }
  return null;
}

function notifyPowUpdated(): void {
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("bidocs:pow-updated"));
    }
  } catch {
    /* ignore */
  }
}
