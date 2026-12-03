/**
 * A brand-new POW / Quotation starts 100% blank: no items, no labor, empty header fields,
 * no signatories, no approvals, no delivery-receipt names. Only real data is ever pre-filled
 * (the company's own details, the current user as "Prepared by", or a linked project's data).
 * Nothing is invented. Sample rows exist only behind the "Quick Presets" buttons.
 */
import type { PowCategory } from "./powPricing";

export type PowDocMode = "POW" | "QUOTATION";

export interface BlankPowContext {
  /** Real data of a linked project (never used for an explicit "New" blank). */
  project?: {
    refNo?: string;
    title?: string;
    procuringEntity?: string;
    location?: string;
    contractAmount?: number;
    contactPerson?: string;
    headOfProcuringEntity?: string;
    headPosition?: string;
  };
  /** The company's own profile (identity, not document content). */
  company?: {
    name?: string;
    address?: string;
    tin?: string;
    philgeps?: string;
    signatoryName?: string;
    signatoryTitle?: string;
  };
  /** Current user's name, used only as "Prepared by". */
  preparedBy?: string;
}

export function createBlankPowState(mode: PowDocMode, ctx: BlankPowContext = {}) {
  const p = ctx.project ?? {};
  const c = ctx.company ?? {};
  const category: PowCategory = mode === "POW" ? "INFRA" : "GOODS";
  return {
    docMode: mode,
    // header
    procuringEntity: p.procuringEntity ?? "",
    implementingOffice: "",
    projectTitle: p.title ?? "",
    projectRefNo: p.refNo ?? "",
    projectLocation: p.location ?? "",
    sourceOfFunds: "",
    projectDurationDays: "",
    appropriationAmount: p.contractAmount ? Math.round(p.contractAmount * 1.05 * 100) / 100 : 0,
    targetStartDate: "",
    targetCompletionDate: "",
    // company identity
    contractorName: c.name ?? "",
    contractorAddress: c.address ?? "",
    contractorTin: c.tin ?? "",
    contractorPhilgeps: c.philgeps ?? "",
    // quotation fields
    rfqNumber: p.refNo ? `RFQ-${p.refNo}` : "",
    priceValidity: "",
    deliveryPeriod: "",
    paymentTerms: "",
    warrantyTerms: "",
    canvasserName: p.contactPerson ?? "",
    canvasserTitle: "",
    canvasserOffice: "",
    signatoryName: c.signatoryName ?? "",
    signatoryTitle: c.signatoryTitle ?? "",
    // matrix + pricing defaults
    items: [] as unknown[],
    labor: null as null,
    scopeChosen: false,
    taxType: "VATABLE" as const,
    projectTaxCategory: category,
    retentionRate: 5,
    mcitOn: true,
    mcitRate: 2,
    // approvals: fresh
    approvalStatus: "DRAFT" as "DRAFT" | "PENDING_APPROVAL" | "APPROVED",
    submittedByUserName: "",
    submittedByRole: "",
    submittedAt: "",
    approvedByUserName: "",
    approvedByRole: "",
    approvedAt: "",
    approvalNotes: "",
    // signatories
    preparedByName: ctx.preparedBy ?? "",
    preparedByTitle: "",
    preparedByPrc: "",
    checkedByName: "",
    checkedByTitle: "",
    checkedByOffice: "",
    recommendingApprovalName: "",
    recommendingApprovalTitle: "",
    recommendingApprovalOffice: "",
    approvedByName: p.headOfProcuringEntity ?? "",
    approvedByTitle: p.headPosition ?? "",
    approvedByOffice: "",
    // delivery receipt
    drReceivedByName: "",
    drInspectedByName: "",
    // opportunity bridge form
    oppPhilgepsRefNo: "",
    oppTitle: p.title ?? "",
    oppProcuringEntity: p.procuringEntity ?? "",
    oppLocation: p.location ?? "",
    oppAbc: p.contractAmount ? Math.round(p.contractAmount * 1.05 * 100) / 100 : 0,
  };
}

export type BlankPowState = ReturnType<typeof createBlankPowState>;

/** True when the document has nothing typed/added yet (so "New" needs no confirmation). */
export function isPowDocEmpty(d: {
  items: unknown[];
  labor: unknown;
  texts: Array<string | undefined>;
}): boolean {
  return d.items.length === 0 && !d.labor && d.texts.every((t) => !(t ?? "").trim());
}
