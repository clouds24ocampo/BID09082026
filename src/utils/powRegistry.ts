/**
 * Registry of every POW / Quotation / Invoice / Delivery Receipt the user has saved or created from scratch.
 * Documents live in localStorage under `bidocs_pow_<tenantId>_<scope>`; the scope is a stable id
 * (project ref for project POWs, a generated id for free-form ones).
 *
 * Linking to a project is done from the Document Vault by tracking number (see `linkPowToProject`);
 * the POW tab itself never selects a project.
 */

import { recordAuditLog, type AuditAction, type AuditEntityType } from "./auditStore";
import {
  computePowRecordTotals,
  computeSimpleTotals,
  createBlankSimpleDoc,
  normalizeSimpleDoc,
  simpleDocFromPowRecord,
  simpleDocFromSimple,
  MODE_LABEL,
  type PowDocumentMode,
  type SimpleDocData,
  type SimpleDocMode,
} from "./powDocs";
import { migrateLegacyItems } from "./powPricing";

export type { PowDocumentMode } from "./powDocs";

export interface SavedPowSummary {
  /** Storage scope (the part of the key after the tenant id). */
  scope: string;
  key: string;
  title: string;
  /** Customer / procuring entity, for search. */
  customer: string;
  refNo: string;
  trackingNumber?: string;
  mode: PowDocumentMode;
  itemCount: number;
  materialTotal: number;
  grandTotal?: number;
  deliveryPeriod?: string;
  /** DRAFT / PENDING_APPROVAL / APPROVED (POW, Quotation) or DRAFT / ISSUED / PAID (Invoice, DR). */
  status: string;
  linkedProject: boolean;
  linkedProjectRef: string;
  savedAt: number;
  createdAt: number;
  deletedAt: number;
}

export interface StorageLike {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const prefixFor = (tenantId: string) => `bidocs_pow_${tenantId || "default"}_`;

export function sanitizeScope(s: string): string {
  return s.replace(/[^a-zA-Z0-9]/g, "_");
}

// --- time (Asia/Manila) + reference numbers ---------------------------------------------

/** Date and time parts of `now` in the Philippines (UTC+8, no DST), independent of the computer's time zone. */
export function manilaStamp(now: Date = new Date()): { date: string; time: string; isoDate: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const y = get("year");
  const mo = get("month");
  const d = get("day");
  return { date: `${y}${mo}${d}`, time: `${get("hour")}${get("minute")}`, isoDate: `${y}-${mo}-${d}` };
}

const MODE_FALLBACK_PREFIX: Record<PowDocumentMode, string> = {
  POW: "POW",
  QUOTATION: "QUOT",
  INVOICE: "INV",
  DELIVERY_RECEIPT: "DR",
};

/**
 * Automatic reference no.: first 3 (or 6) letters/digits of the procuring entity (customer for Invoice / DR),
 * then the creation date and time in Asia/Manila: `ABC-20261120-1432`. With no name typed yet the document type
 * prefix is used (POW / QUOT / INV / DR).
 */
export function generateAutoRefNo(
  procuringEntity: string,
  now: Date = new Date(),
  mode: PowDocumentMode = "POW",
  letters: 3 | 6 = 3,
): string {
  const { date, time } = manilaStamp(now);
  const clean = (procuringEntity || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  const prefix = clean ? clean.slice(0, letters === 6 ? 6 : 3) : MODE_FALLBACK_PREFIX[mode];
  return `${prefix}-${date}-${time}`;
}

/**
 * Immutable tracking identifier: YYYY-MM-DD-HHmm-XXXX (Asia/Manila date/time + 4 random alphanumerics).
 * Example: 2026-11-20-1432-8F2K
 */
export function generateTrackingId(date: Date = new Date()): string {
  const { isoDate, time } = manilaStamp(date);
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let rand = "";
  for (let i = 0; i < 4; i++) rand += chars.charAt(Math.floor(Math.random() * chars.length));
  return `${isoDate}-${time}-${rand}`;
}

const cleanTracking = (t: string) => String(t || "").trim().replace(/^(POW|RFQ|QUOT)-?/i, "");

// --- audit -----------------------------------------------------------------------------

type PowAuditKind = "CREATE" | "UPDATE" | "DELETE" | "DOWNLOAD" | "IMPORT" | "LINK" | "DUPLICATE" | "RESTORE";

const ENTITY_FOR_MODE: Record<PowDocumentMode, AuditEntityType> = {
  POW: "POW",
  QUOTATION: "QUOTATION",
  INVOICE: "INVOICE",
  DELIVERY_RECEIPT: "DELIVERY_RECEIPT",
};

function auditActionFor(kind: PowAuditKind, mode: PowDocumentMode): AuditAction {
  const pow = mode === "POW" || mode === "QUOTATION";
  switch (kind) {
    case "CREATE":
    case "DUPLICATE":
      return mode === "INVOICE" ? "INVOICE_CREATE" : mode === "DELIVERY_RECEIPT" ? "DELIVERY_RECEIPT_CREATE" : "POW_CREATE";
    case "UPDATE":
      return mode === "INVOICE" ? "INVOICE_UPDATE" : pow ? "POW_UPDATE" : "UPDATE";
    case "DELETE":
      return pow ? "POW_DELETE" : "DOCUMENT_DELETE";
    case "IMPORT":
      return "POW_IMPORT";
    case "RESTORE":
      return "RESTORE";
    case "DOWNLOAD":
      // the audit store may not list a download action yet: stored as-is, the chain does not validate action names
      return "DOCUMENT_DOWNLOAD" as AuditAction;
    default:
      return "UPDATE";
  }
}

/** One audit entry for a POW / Quotation / Invoice / DR event. Never throws (auditing must not break saving). */
export function auditPowEvent(p: {
  tenantId: string;
  kind: PowAuditKind;
  mode: PowDocumentMode;
  entityId: string;
  name: string;
  actor?: string;
  summary?: string;
  details?: Record<string, unknown>;
}): void {
  try {
    const label = MODE_LABEL[p.mode];
    const verb: Record<PowAuditKind, string> = {
      CREATE: "Created",
      UPDATE: "Saved",
      DELETE: "Deleted",
      DOWNLOAD: "Downloaded",
      IMPORT: "Imported items into",
      LINK: "Linked to a project",
      DUPLICATE: "Duplicated",
      RESTORE: "Restored",
    };
    recordAuditLog({
      tenantId: p.tenantId || "default",
      actor: { name: p.actor || "Authorized User" },
      action: auditActionFor(p.kind === "LINK" ? "UPDATE" : p.kind, p.mode),
      entityType: ENTITY_FOR_MODE[p.mode],
      entityId: p.entityId,
      entityName: `${label}: ${p.name}`,
      summary: p.summary || `${verb[p.kind]} ${label} ${p.name}`,
      details: { mode: p.mode, event: p.kind, ...(p.details || {}) },
    });
  } catch {
    /* audit must never break the document flow */
  }
}

// --- reading --------------------------------------------------------------------------

const isDoc = (p: any): boolean => !!p && typeof p === "object" && !Array.isArray(p) && !!p.docMode;

const modeOf = (p: any): PowDocumentMode =>
  p.docMode === "QUOTATION" || p.docMode === "INVOICE" || p.docMode === "DELIVERY_RECEIPT" ? p.docMode : "POW";

const isSimple = (m: PowDocumentMode): m is SimpleDocMode => m === "INVOICE" || m === "DELIVERY_RECEIPT";

/** Items of a record with the pre-rework migration applied (the editor does the same when it loads). */
function withMigratedItems(p: any): any {
  return !p.ratesVersion && Array.isArray(p.items) && p.items.length > 0 ? { ...p, items: migrateLegacyItems(p.items) } : p;
}

const blankSimple = (mode: SimpleDocMode): SimpleDocData =>
  createBlankSimpleDoc(mode, { refNo: "", docNo: "", trackingNumber: "", now: 0, date: "" });

function summarize(key: string, prefix: string, p: any): SavedPowSummary {
  const mode = modeOf(p);
  const scope = key.slice(prefix.length);
  const base = {
    scope,
    key,
    mode,
    linkedProject: !!(p.linkedProjectRef || p.selectedOppId),
    linkedProjectRef: String(p.linkedProjectRef || ""),
    savedAt: Number(p.savedAt) || 0,
    createdAt: Number(p.createdAt) || 0,
    deletedAt: Number(p.deletedAt) || 0,
  };
  if (isSimple(mode)) {
    const d = normalizeSimpleDoc(p, blankSimple(mode));
    const t = computeSimpleTotals(d);
    return {
      ...base,
      title: d.customerName || (mode === "INVOICE" ? "Untitled Invoice" : "Untitled Delivery Receipt"),
      customer: d.customerName,
      refNo: d.refNo || d.docNo,
      trackingNumber: cleanTracking(d.trackingNumber),
      itemCount: d.lines.length,
      materialTotal: t.gross,
      grandTotal: t.total,
      deliveryPeriod: "",
      status: d.status,
    };
  }
  const items: any[] = Array.isArray(p.items) ? p.items : [];
  let grandTotal = Number(p.grandTotal) || Number(p.totals?.grandTotal) || 0;
  if (!grandTotal && items.length) {
    try {
      grandTotal = computePowRecordTotals(withMigratedItems(p)).grandTotal;
    } catch {
      grandTotal = 0;
    }
  }
  return {
    ...base,
    title: String(p.projectTitle || (mode === "QUOTATION" ? "Untitled Quotation" : "Untitled POW")),
    customer: String(p.procuringEntity || ""),
    refNo: String((mode === "QUOTATION" ? p.rfqNumber : "") || p.projectRefNo || ""),
    trackingNumber: cleanTracking(p.trackingNumber || p.rfqNumber || p.projectRefNo || ""),
    itemCount: items.length,
    materialTotal: items.reduce((a, it) => a + (Number(it?.materialCost) || 0), 0),
    grandTotal,
    deliveryPeriod: String(p.deliveryPeriod || ""),
    status: String(p.approvalStatus || "DRAFT"),
  };
}

export function listSavedPows(
  tenantId: string,
  store: StorageLike = localStorage,
  opts: { includeDeleted?: boolean } = {},
): SavedPowSummary[] {
  const prefix = prefixFor(tenantId);
  const out: SavedPowSummary[] = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const p = JSON.parse(store.getItem(key) || "null");
        if (!isDoc(p)) continue;
        if (p.deletedAt && !opts.includeDeleted) continue;
        out.push(summarize(key, prefix, p));
      } catch {
        /* skip corrupt entry */
      }
    }
  } catch {
    /* storage blocked */
  }
  return out.sort((a, b) => b.savedAt - a.savedAt || a.title.localeCompare(b.title));
}

/** Raw stored record of a document (null when missing / corrupt). */
export function readSavedPow(tenantId: string, scope: string, store: StorageLike = localStorage): any | null {
  try {
    const p = JSON.parse(store.getItem(prefixFor(tenantId) + scope) || "null");
    return isDoc(p) ? p : null;
  } catch {
    return null;
  }
}

function writeRecord(tenantId: string, scope: string, rec: unknown, store: StorageLike): void {
  store.setItem(prefixFor(tenantId) + scope, JSON.stringify(rec));
}

// --- creating -------------------------------------------------------------------------

function uniqueScope(tenantId: string, refNo: string, store: StorageLike): string {
  let scope = sanitizeScope(refNo);
  const prefix = prefixFor(tenantId);
  while (store.getItem(prefix + scope) !== null) scope += "_";
  return scope;
}

/** Empty free-form document record of any of the four types. 100% blank: nothing is invented. */
export function createBlankPow(
  tenantId: string,
  now: Date = new Date(),
  store: StorageLike = localStorage,
  mode: PowDocumentMode = "POW",
  actor?: string,
): { scope: string; refNo: string } {
  const refNo = generateAutoRefNo("", now, mode);
  const scope = uniqueScope(tenantId, refNo, store);
  const tracking = generateTrackingId(now);
  if (isSimple(mode)) {
    const seq = refNo.replace(/^[A-Z0-9]+-/, "");
    const blank = createBlankSimpleDoc(mode, {
      refNo,
      docNo: `${mode === "INVOICE" ? "INV" : "DR"}-${seq}`,
      trackingNumber: tracking,
      now: now.getTime(),
      date: manilaStamp(now).isoDate,
    });
    writeRecord(tenantId, scope, { ...blank, savedAt: now.getTime() }, store);
  } else {
    writeRecord(
      tenantId,
      scope,
      {
        docMode: mode,
        // 100% clean slate: empty inputs with placeholder hints (the list falls back to "Untitled")
        projectTitle: "",
        projectRefNo: refNo,
        refAuto: true,
        refLetters: 3,
        trackingNumber: tracking,
        procuringEntity: "",
        implementingOffice: "",
        projectLocation: "",
        sourceOfFunds: "",
        projectDurationDays: "",
        appropriationAmount: 0,
        abcMode: "pow",
        targetStartDate: "",
        targetCompletionDate: "",
        contractorName: "",
        contractorAddress: "",
        contractorTin: "",
        contractorPhilgeps: "",
        rfqNumber: "",
        priceValidity: "",
        deliveryPeriod: "",
        paymentTerms: "",
        warrantyTerms: "",
        canvasserName: "",
        canvasserTitle: "",
        canvasserOffice: "",
        signatoryName: "",
        signatoryTitle: "",
        scopeChosen: false,
        ratesVersion: 2,
        items: [],
        labor: null,
        attachments: [],
        createdAt: now.getTime(),
        savedAt: now.getTime(),
      },
      store,
    );
  }
  auditPowEvent({
    tenantId,
    kind: "CREATE",
    mode,
    entityId: refNo,
    name: refNo,
    actor,
    summary: `Created new blank ${MODE_LABEL[mode]}: ${refNo}`,
    details: { scope, refNo },
  });
  return { scope, refNo };
}

/**
 * New Invoice / DR whose items are copied from a saved POW, Quotation, Invoice (or DR). The copy is independent:
 * editing it never touches the source. Returns null when the source does not exist.
 */
export function createSimpleDocFromSource(
  tenantId: string,
  sourceScope: string,
  target: SimpleDocMode,
  now: Date = new Date(),
  store: StorageLike = localStorage,
  company?: { name?: string; address?: string; tin?: string },
  actor?: string,
): { scope: string; refNo: string } | null {
  const src = readSavedPow(tenantId, sourceScope, store);
  if (!src || src.deletedAt) return null;
  const srcMode = modeOf(src);
  const refNo = generateAutoRefNo("", now, target);
  const scope = uniqueScope(tenantId, refNo, store);
  const seq = refNo.replace(/^[A-Z0-9]+-/, "");
  const base = createBlankSimpleDoc(target, {
    refNo,
    docNo: `${target === "INVOICE" ? "INV" : "DR"}-${seq}`,
    trackingNumber: generateTrackingId(now),
    now: now.getTime(),
    date: manilaStamp(now).isoDate,
    seller: { sellerName: company?.name, sellerAddress: company?.address, sellerTin: company?.tin },
  });
  const doc = isSimple(srcMode)
    ? simpleDocFromSimple(normalizeSimpleDoc(src, blankSimple(srcMode)), target, base)
    : simpleDocFromPowRecord(withMigratedItems(src), target, base);
  writeRecord(tenantId, scope, { ...doc, savedAt: now.getTime() }, store);
  auditPowEvent({
    tenantId,
    kind: "IMPORT",
    mode: target,
    entityId: refNo,
    name: refNo,
    actor,
    summary: `Created ${MODE_LABEL[target]} ${refNo} from ${MODE_LABEL[srcMode]} ${String(src.refNo || src.projectRefNo || sourceScope)}`,
    details: { scope, sourceScope, sourceMode: srcMode, itemCount: doc.lines.length },
  });
  return { scope, refNo };
}

/** Independent copy with a fresh tracking id and reference; approvals, project link and attachments are not copied. */
export function duplicateSavedPow(
  tenantId: string,
  scope: string,
  now: Date = new Date(),
  store: StorageLike = localStorage,
  actor?: string,
): { scope: string; refNo: string } | null {
  const src = readSavedPow(tenantId, scope, store);
  if (!src || src.deletedAt) return null;
  const mode = modeOf(src);
  const refNo = generateAutoRefNo(String(src.procuringEntity || src.customerName || ""), now, mode, src.refLetters === 6 ? 6 : 3);
  const newScope = uniqueScope(tenantId, refNo, store);
  const copy: any = {
    ...src,
    trackingNumber: generateTrackingId(now),
    createdAt: now.getTime(),
    savedAt: now.getTime(),
    approvalStatus: "DRAFT",
    submittedByUserName: "",
    submittedByRole: "",
    submittedAt: "",
    approvedByUserName: "",
    approvedByRole: "",
    approvedAt: "",
    approvalNotes: "",
    linkedProjectRef: "",
    linkedAt: 0,
    selectedOppId: "",
    deletedAt: 0,
    attachments: [],
    refAuto: true,
  };
  if (isSimple(mode)) {
    copy.refNo = refNo;
    copy.docNo = `${mode === "INVOICE" ? "INV" : "DR"}-${refNo.replace(/^[A-Z0-9]+-/, "")}`;
    copy.status = "DRAFT";
  } else {
    copy.projectRefNo = refNo;
    if (mode === "QUOTATION") copy.rfqNumber = refNo;
    copy.deliveryReceiptNo = "";
  }
  writeRecord(tenantId, newScope, copy, store);
  auditPowEvent({
    tenantId,
    kind: "DUPLICATE",
    mode,
    entityId: refNo,
    name: refNo,
    actor,
    summary: `Duplicated ${MODE_LABEL[mode]} ${String(src.projectRefNo || src.refNo || scope)} as ${refNo}`,
    details: { scope: newScope, sourceScope: scope },
  });
  return { scope: newScope, refNo };
}

// --- deleting -------------------------------------------------------------------------

/** Hard remove of a record (only for an unused blank document the user replaced with a new one). */
export function deleteSavedPow(tenantId: string, scope: string, store: StorageLike = localStorage): void {
  store.removeItem(prefixFor(tenantId) + scope);
}

/** Soft delete: the record stays in storage with `deletedAt` and disappears from every list. Audited. */
export function softDeleteSavedPow(
  tenantId: string,
  scope: string,
  now: Date = new Date(),
  store: StorageLike = localStorage,
  actor?: string,
): boolean {
  const rec = readSavedPow(tenantId, scope, store);
  if (!rec) return false;
  writeRecord(tenantId, scope, { ...rec, deletedAt: now.getTime() }, store);
  const s = summarize(prefixFor(tenantId) + scope, prefixFor(tenantId), rec);
  auditPowEvent({
    tenantId,
    kind: "DELETE",
    mode: s.mode,
    entityId: s.refNo || scope,
    name: s.refNo || s.title,
    actor,
    summary: `Deleted ${MODE_LABEL[s.mode]} ${s.refNo || scope} (${s.title}); kept as a soft-deleted record`,
    details: { scope, trackingNumber: s.trackingNumber },
  });
  return true;
}

export function restoreSavedPow(
  tenantId: string,
  scope: string,
  store: StorageLike = localStorage,
  actor?: string,
): boolean {
  const rec = readSavedPow(tenantId, scope, store);
  if (!rec) return false;
  writeRecord(tenantId, scope, { ...rec, deletedAt: 0 }, store);
  const s = summarize(prefixFor(tenantId) + scope, prefixFor(tenantId), rec);
  auditPowEvent({ tenantId, kind: "RESTORE", mode: s.mode, entityId: s.refNo || scope, name: s.refNo || s.title, actor });
  return true;
}

// --- Document Vault linking (by tracking number) ----------------------------------------------

/** POWs and Quotations that are not linked to any project yet (the Document Vault picker lists these). */
export function listUnlinkedPows(tenantId: string, store: StorageLike = localStorage): SavedPowSummary[] {
  return listSavedPows(tenantId, store).filter((p) => !p.linkedProject && (p.mode === "POW" || p.mode === "QUOTATION"));
}

/** POWs / Quotations already linked to this project ref. */
export function listPowsLinkedToProject(tenantId: string, projectRef: string, store: StorageLike = localStorage): SavedPowSummary[] {
  const ref = projectRef.trim().toLowerCase();
  if (!ref) return [];
  return listSavedPows(tenantId, store).filter((p) => p.linkedProjectRef.trim().toLowerCase() === ref);
}

/** Exact tracking-number lookup (the "POW-" / "RFQ-" / "QUOT-" prefix and letter case are ignored). */
export function findPowByTrackingNumber(
  tenantId: string,
  tracking: string,
  store: StorageLike = localStorage,
): SavedPowSummary | null {
  const q = cleanTracking(tracking).toLowerCase();
  if (!q) return null;
  return (
    listSavedPows(tenantId, store).find(
      (p) => (p.mode === "POW" || p.mode === "QUOTATION") && (p.trackingNumber || "").toLowerCase() === q,
    ) || null
  );
}

/** Marks the document as linked to a project ref (Document Vault). Returns false when the document is missing. */
export function linkPowToProject(
  tenantId: string,
  scope: string,
  projectRef: string,
  now: Date = new Date(),
  store: StorageLike = localStorage,
  actor?: string,
): boolean {
  const ref = projectRef.trim();
  const rec = readSavedPow(tenantId, scope, store);
  if (!rec || !ref) return false;
  writeRecord(tenantId, scope, { ...rec, linkedProjectRef: ref, linkedAt: now.getTime() }, store);
  const s = summarize(prefixFor(tenantId) + scope, prefixFor(tenantId), rec);
  auditPowEvent({
    tenantId,
    kind: "LINK",
    mode: s.mode,
    entityId: s.refNo || scope,
    name: s.refNo || s.title,
    actor,
    summary: `Linked ${MODE_LABEL[s.mode]} ${s.refNo || scope} (tracking ${s.trackingNumber || "-"}) to project ${ref}`,
    details: { scope, projectRef: ref, trackingNumber: s.trackingNumber },
  });
  return true;
}

export function unlinkPowFromProject(
  tenantId: string,
  scope: string,
  store: StorageLike = localStorage,
  actor?: string,
): boolean {
  const rec = readSavedPow(tenantId, scope, store);
  if (!rec) return false;
  const was = String(rec.linkedProjectRef || "");
  writeRecord(tenantId, scope, { ...rec, linkedProjectRef: "", linkedAt: 0, selectedOppId: "" }, store);
  const s = summarize(prefixFor(tenantId) + scope, prefixFor(tenantId), rec);
  auditPowEvent({
    tenantId,
    kind: "LINK",
    mode: s.mode,
    entityId: s.refNo || scope,
    name: s.refNo || s.title,
    actor,
    summary: `Unlinked ${MODE_LABEL[s.mode]} ${s.refNo || scope} from project ${was || "-"}`,
    details: { scope, projectRef: was },
  });
  return true;
}

// --- Section VI import ----------------------------------------------------------------

export interface PowImportItem {
  id: string;
  description: string;
  quantity: string;
  unitAmount: string;
  total: string;
  delivered: string;
}

export interface PowImportRecord {
  scope: string;
  key: string;
  trackingNumber: string;
  title: string;
  refNo: string;
  docMode: "POW" | "QUOTATION";
  itemCount: number;
  items: PowImportItem[];
  materialTotal: number;
  grandTotal: number;
  deliveryPeriod: string;
  savedAt: number;
  laborService?: {
    description: string;
    percentage: number;
    customAmount: string;
  } | null;
}

/**
 * Loads all saved Program of Works (POWs) / Quotations with fully mapped deliverable items,
 * ready to be imported into Section VI.
 */
export function listPowsForImport(tenantId: string, store: StorageLike = localStorage): PowImportRecord[] {
  const prefix = prefixFor(tenantId);
  const out: PowImportRecord[] = [];
  const fmtPeso = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  try {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      try {
        const raw = store.getItem(key);
        if (!raw) continue;
        const p = JSON.parse(raw);
        if (!isDoc(p) || p.deletedAt) continue;
        const mode = modeOf(p);
        if (mode !== "POW" && mode !== "QUOTATION") continue;

        const rawItems: any[] = Array.isArray(p.items) ? p.items : [];
        const tracking = String(p.trackingNumber || p.rfqNumber || p.projectRefNo || key.slice(prefix.length)).replace(
          /^(POW|RFQ|QUOT)-?/i,
          "",
        );

        const deliveryStr =
          p.deliveryPeriod ||
          (p.projectDurationDays ? `${p.projectDurationDays} Calendar Days` : "") ||
          "30 Calendar Days upon receipt of NTP";

        const totals = computePowRecordTotals(withMigratedItems(p));
        let computedMaterialTotal = 0;
        const convertedItems: PowImportItem[] = totals.rows.map((row, idx) => {
          computedMaterialTotal += Number(rawItems[idx]?.materialCost) || 0;
          const desc =
            mode === "QUOTATION" && row.brandModel
              ? `${row.description || `Item ${idx + 1}`} (Brand/Model: ${row.brandModel})`
              : row.description || `Item ${idx + 1}`;
          return {
            id: (idx + 1).toString(),
            description: desc,
            quantity: `${row.quantity} ${row.unit.trim() || "Unit"}`.trim(),
            unitAmount: `PHP ${fmtPeso(row.unitCost)}`,
            total: `PHP ${fmtPeso(row.totalCost)}`,
            delivered: deliveryStr,
          };
        });

        const grandTotalVal =
          Number(p.grandTotal) || Number(p.totals?.grandTotal) || Number(p.appropriationAmount) || totals.grandTotal;

        let laborService: PowImportRecord["laborService"] = null;
        if (p.labor && typeof p.labor === "object") {
          laborService = {
            description: p.labor.description || "Labor and Installation Services",
            percentage: Number(p.labor.percentage) || 35,
            customAmount: p.labor.customAmount ? String(p.labor.customAmount) : "",
          };
        }

        out.push({
          scope: key.slice(prefix.length),
          key,
          trackingNumber: tracking,
          title: String(p.projectTitle || (mode === "QUOTATION" ? "Untitled Quotation" : "Untitled Program of Work")),
          refNo: String(p.projectRefNo || ""),
          docMode: mode,
          itemCount: convertedItems.length,
          items: convertedItems,
          materialTotal: computedMaterialTotal,
          grandTotal: grandTotalVal,
          deliveryPeriod: deliveryStr,
          savedAt: Number(p.savedAt) || 0,
          laborService,
        });
      } catch {
        /* skip corrupt */
      }
    }
  } catch {
    /* storage blocked */
  }

  return out.sort((a, b) => b.savedAt - a.savedAt || a.title.localeCompare(b.title));
}

/**
 * Searches for a specific Program of Work by its Tracking ID number, Project Ref, or Scope.
 */
export function findPowByTrackingId(
  tenantId: string,
  trackingId: string,
  store: StorageLike = localStorage,
): PowImportRecord | null {
  const query = trackingId.trim().toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
  if (!query) return null;

  const list = listPowsForImport(tenantId, store);
  const found = list.find((p) => {
    const cleanTrack = p.trackingNumber.trim().toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
    const cleanRef = p.refNo.trim().toLowerCase();
    const cleanScope = p.scope.trim().toLowerCase();
    return (
      cleanTrack === query || cleanRef === query || cleanScope === query || cleanTrack.includes(query) || cleanRef.includes(query)
    );
  });
  return found || null;
}

/** yyyy-mm-dd of a timestamp in Asia/Manila (dashboard date filter). */
export function manilaDay(ts: number): string {
  return ts > 0 ? manilaStamp(new Date(ts)).isoDate : "";
}

