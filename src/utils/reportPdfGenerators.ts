import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatPesos } from "./ledgerMoney";
import type { AuditLogEntry } from "./auditStore";
import type { LedgerEntry } from "./ledgerStore";
import type { InventoryItem, WarehouseInfo } from "./inventoryStore";

const LEGAL_PORTRAIT_PT: [number, number] = [612, 936];

/** Draw common header across official report PDFs */
function drawReportHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  tenantName: string,
  badgeText?: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();

  // Top banner line
  doc.setFillColor(30, 41, 59);
  doc.rect(36, 36, pageWidth - 72, 3, "F");

  // Company Name
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(tenantName.toUpperCase() || "BIDOCS BIDDING MANAGEMENT SYSTEM", 36, 55);

  // Report Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(30, 64, 175);
  doc.text(title.toUpperCase(), 36, 70);

  // Subtitle / Scope
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(subtitle, 36, 82);

  // Right-aligned Date & Badge
  const nowStr = new Date().toLocaleString("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${nowStr}`, pageWidth - 36, 55, { align: "right" });

  if (badgeText) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(16, 185, 129);
    doc.text(badgeText, pageWidth - 36, 68, { align: "right" });
  }

  // Divider
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.5);
  doc.line(36, 88, pageWidth - 36, 88);

  return 96;
}

/** Draw common footer on every page */
function applyPageFooters(doc: jsPDF, reportCode: string) {
  const pageCount = (doc as any).internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);

    // Left: verification tag
    doc.text(
      `BiDOCS Official Verification Record · ${reportCode}`,
      36,
      pageHeight - 24
    );

    // Right: page numbering
    doc.text(`Page ${i} of ${pageCount}`, pageWidth - 36, pageHeight - 24, {
      align: "right",
    });

    // Thin footer rule
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.5);
    doc.line(36, pageHeight - 30, pageWidth - 36, pageHeight - 30);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. AUDIT TRAIL REPORT (DIGITAL FOOTPRINT)
// ─────────────────────────────────────────────────────────────────────────────

export interface AuditReportPdfParams {
  tenantName: string;
  logs: AuditLogEntry[];
  integrity: { valid: boolean; total: number; tamperedSequence?: number };
  filterSummary?: string;
}

export function exportAuditTrailPdf(params: AuditReportPdfParams): void {
  const { tenantName, logs, integrity, filterSummary } = params;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: LEGAL_PORTRAIT_PT,
  });

  const subtitle = filterSummary
    ? `System-Wide Immutable Digital Footprint · Filters: ${filterSummary}`
    : "System-Wide Immutable Digital Footprint · Whole System Scope";

  const sealBadge = integrity.valid
    ? `✓ SHA-256 SEAL VALID (${integrity.total} BLOCKS)`
    : `⚠ HASH MISMATCH AT #${integrity.tamperedSequence || 1}`;

  const startY = drawReportHeader(
    doc,
    "System-Wide Audit Trail & Digital Footprint Report",
    subtitle,
    tenantName,
    sealBadge
  );

  const tableBody = logs.map((log) => [
    `#${String(log.sequence).padStart(4, "0")}`,
    `${log.date}\n${log.time}`,
    `${log.actor.name}\n(${log.actor.role || "User"})`,
    log.action,
    `${log.entityType}\n${log.entityName || ""}`,
    log.summary,
    `${log.hash.slice(0, 8)}...${log.hash.slice(-6)}`,
  ]);

  autoTable(doc, {
    startY,
    margin: { left: 36, right: 36, top: 40, bottom: 45 },
    head: [["Seq #", "Timestamp", "Actor & Role", "Action", "Module / Entity", "Activity Summary", "SHA-256 Hash"]],
    body: tableBody,
    showHead: "everyPage",
    pageBreak: "auto",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 7.5,
      textColor: [30, 41, 59],
      cellPadding: 3,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
      overflow: "linebreak",
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 35, halign: "center", fontStyle: "bold" },
      1: { cellWidth: 55, halign: "center" },
      2: { cellWidth: 70 },
      3: { cellWidth: 50, halign: "center", fontStyle: "bold" },
      4: { cellWidth: 75 },
      5: { cellWidth: "auto" },
      6: { cellWidth: 65, halign: "center", font: "courier" },
    },
  });

  applyPageFooters(doc, "AUDIT-TRAIL-DIGITAL-FOOTPRINT");
  doc.save(`audit-trail-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. MASTER TRANSACTION LEDGER REPORT
// ─────────────────────────────────────────────────────────────────────────────

export interface MasterTxPdfParams {
  tenantName: string;
  entries: LedgerEntry[];
  filterSummary?: string;
}

export function exportMasterTransactionsPdf(params: MasterTxPdfParams): void {
  const { tenantName, entries, filterSummary } = params;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: LEGAL_PORTRAIT_PT,
  });

  const subtitle = filterSummary
    ? `Unified Master Transaction Ledger · ${filterSummary}`
    : "Unified Chronological Master Transaction Ledger & Itemized Disbursements";

  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  const tableBody = entries.map((e) => {
    const isInc = e.kind === "INCOME";
    const isExp = e.kind === "EXPENSE";
    if (!e.voided) {
      if (isInc && e.status !== "BOUNCED") totalIncomeCents += e.amountCents;
      if (isExp) totalExpenseCents += e.amountCents;
    }

    const typeDesc = isInc
      ? e.paymentMethod === "CHEQUE"
        ? `Cheque #${e.chequeNo || "—"}`
        : "Opening Balance"
      : e.projectId === "GENERAL"
      ? "Operational Expense"
      : "Project Expense";

    const party = isInc ? e.payer : (e as any).supplier || e.description;
    const ref = isInc ? e.bankName || "—" : (e as any).referenceNo || "—";
    const statusText = e.voided ? "VOIDED" : isInc ? e.status : "DISBURSED";
    const vatAmount = "vatCents" in e ? (e as any).vatCents : 0;

    return [
      e.date,
      typeDesc,
      party,
      e.projectId,
      ref,
      formatPesos(vatAmount),
      formatPesos(e.amountCents),
      statusText,
    ];
  });

  const startY = drawReportHeader(
    doc,
    "Master Financial Transaction Ledger",
    subtitle,
    tenantName,
    `Total Income: ${formatPesos(totalIncomeCents)} · Total Spent: ${formatPesos(totalExpenseCents)}`
  );

  autoTable(doc, {
    startY,
    margin: { left: 36, right: 36, top: 40, bottom: 45 },
    head: [["Date", "Transaction Type", "Payee / Source", "Project", "Reference", "VAT (₱)", "Amount (₱)", "Status"]],
    body: tableBody,
    showHead: "everyPage",
    pageBreak: "auto",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      textColor: [30, 41, 59],
      cellPadding: 3.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8,
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 50, halign: "center" },
      1: { cellWidth: 85 },
      2: { cellWidth: "auto" },
      3: { cellWidth: 60 },
      4: { cellWidth: 60 },
      5: { cellWidth: 50, halign: "right" },
      6: { cellWidth: 60, halign: "right", fontStyle: "bold" },
      7: { cellWidth: 50, halign: "center", fontStyle: "bold" },
    },
  });

  applyPageFooters(doc, "MASTER-TRANSACTIONS-LEDGER");
  doc.save(`master-transactions-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. CHEQUE REGISTER & PROCUREMENT INCOME REPORT
// ─────────────────────────────────────────────────────────────────────────────

export interface ChequeRegisterPdfParams {
  tenantName: string;
  cheques: LedgerEntry[];
}

export function exportChequeRegisterPdf(params: ChequeRegisterPdfParams): void {
  const { tenantName, cheques } = params;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: LEGAL_PORTRAIT_PT,
  });

  let totalCents = 0;
  const tableBody = cheques.map((c) => {
    if (c.kind !== "INCOME") return [];
    if (!c.voided && c.status !== "BOUNCED") totalCents += c.amountCents;

    return [
      c.chequeNo || "—",
      c.bankName || "—",
      c.date,
      c.depositDate || "Pending",
      c.payer,
      c.projectId,
      formatPesos(c.amountCents),
      c.voided ? "VOIDED" : c.status,
    ];
  }).filter((r) => r.length > 0);

  const startY = drawReportHeader(
    doc,
    "Procurement Cheque Register & Clearing Report",
    "Chronological Registry of Government and Client Project Cheques",
    tenantName,
    `Total Value: ${formatPesos(totalCents)}`
  );

  autoTable(doc, {
    startY,
    margin: { left: 36, right: 36, top: 40, bottom: 45 },
    head: [["Cheque #", "Bank Name", "Issue Date", "Deposit Date", "Payer Entity", "Project", "Amount (₱)", "Status"]],
    body: tableBody,
    showHead: "everyPage",
    pageBreak: "auto",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 3.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [6, 95, 70],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 55, fontStyle: "bold" },
      1: { cellWidth: 70 },
      2: { cellWidth: 50, halign: "center" },
      3: { cellWidth: 55, halign: "center" },
      4: { cellWidth: "auto" },
      5: { cellWidth: 60 },
      6: { cellWidth: 65, halign: "right", fontStyle: "bold" },
      7: { cellWidth: 50, halign: "center", fontStyle: "bold" },
    },
  });

  applyPageFooters(doc, "CHEQUE-REGISTER-AUDIT");
  doc.save(`cheque-register-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. ITEMIZED EXPENSES BREAKDOWN REPORT
// ─────────────────────────────────────────────────────────────────────────────

export interface ExpensesPdfParams {
  tenantName: string;
  expenses: LedgerEntry[];
  categoryFilter?: string;
}

export function exportExpensesBreakdownPdf(params: ExpensesPdfParams): void {
  const { tenantName, expenses, categoryFilter } = params;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: LEGAL_PORTRAIT_PT,
  });

  let totalCents = 0;
  const tableBody = expenses.map((e) => {
    if (e.kind !== "EXPENSE") return [];
    if (!e.voided) totalCents += e.amountCents;

    return [
      e.date,
      e.category || "General",
      (e as any).supplier || "—",
      e.description,
      e.projectId,
      (e as any).referenceNo || "—",
      formatPesos("vatCents" in e ? (e as any).vatCents : 0),
      formatPesos(e.amountCents),
    ];
  }).filter((r) => r.length > 0);

  const subtitle = categoryFilter
    ? `Itemized Disbursements · Category: ${categoryFilter}`
    : "Comprehensive Itemized Disbursements (Materials, Labor, Transport, Accommodation, Meals)";

  const startY = drawReportHeader(
    doc,
    "Itemized Expenses Breakdown Report",
    subtitle,
    tenantName,
    `Total Disbursed: ${formatPesos(totalCents)}`
  );

  autoTable(doc, {
    startY,
    margin: { left: 36, right: 36, top: 40, bottom: 45 },
    head: [["Date", "Category", "Supplier / Payee", "Description", "Project", "Reference", "VAT (₱)", "Total (₱)"]],
    body: tableBody,
    showHead: "everyPage",
    pageBreak: "auto",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 3.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [124, 45, 18],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 50, halign: "center" },
      1: { cellWidth: 70 },
      2: { cellWidth: 80 },
      3: { cellWidth: "auto" },
      4: { cellWidth: 55 },
      5: { cellWidth: 55 },
      6: { cellWidth: 50, halign: "right" },
      7: { cellWidth: 60, halign: "right", fontStyle: "bold" },
    },
  });

  applyPageFooters(doc, "EXPENSES-ITEMIZED-AUDIT");
  doc.save(`expenses-breakdown-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. MULTI-WAREHOUSE INVENTORY & ASSETS REPORT
// ─────────────────────────────────────────────────────────────────────────────

export interface InventoryPdfParams {
  tenantName: string;
  items: InventoryItem[];
  warehouses: WarehouseInfo[];
}

export function exportInventoryReportPdf(params: InventoryPdfParams): void {
  const { tenantName, items, warehouses } = params;
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "pt",
    format: LEGAL_PORTRAIT_PT,
  });

  const warehouseMap = new Map(warehouses.map((w) => [w.id, w.name]));
  let totalAssetValuationCents = 0;

  const tableBody = items.map((it) => {
    const costCents = it.unitCostCents || 0;
    totalAssetValuationCents += costCents;
    const whName = it.warehouse ? warehouseMap.get(it.warehouse) || it.warehouse : "Unassigned";

    return [
      it.name,
      it.category || "General",
      it.serialNo || "—",
      it.macAddress || "—",
      `${it.brand || ""} ${it.model || ""}`.trim() || "—",
      whName,
      formatPesos(costCents),
      it.projectId ? `Issued: ${it.projectTitle || it.projectId}` : "In Stock",
    ];
  });

  const startY = drawReportHeader(
    doc,
    "Multi-Warehouse Inventory & Asset Valuation Report",
    `Comprehensive Registry of Physical Equipment, Optical Tools, and Site Assets across ${warehouses.length} Warehouse Facilities`,
    tenantName,
    `Total Valuation: ${formatPesos(totalAssetValuationCents)} · Total Items: ${items.length}`
  );

  autoTable(doc, {
    startY,
    margin: { left: 36, right: 36, top: 40, bottom: 45 },
    head: [["Asset / Item Name", "Category", "Serial #", "MAC Address", "Brand / Model", "Warehouse", "Unit Cost (₱)", "Status"]],
    body: tableBody,
    showHead: "everyPage",
    pageBreak: "auto",
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8,
      cellPadding: 3.5,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    headStyles: {
      fillColor: [19, 78, 74],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      halign: "center",
    },
    columnStyles: {
      0: { cellWidth: 90, fontStyle: "bold" },
      1: { cellWidth: 60 },
      2: { cellWidth: 65, font: "courier" },
      3: { cellWidth: 65, font: "courier" },
      4: { cellWidth: 70 },
      5: { cellWidth: 65 },
      6: { cellWidth: 60, halign: "right", fontStyle: "bold" },
      7: { cellWidth: 60, halign: "center" },
    },
  });

  applyPageFooters(doc, "INVENTORY-ASSET-AUDIT");
  doc.save(`inventory-assets-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}
