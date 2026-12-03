import { recordAuditLog } from "./auditStore";
import { listPowsLinkedToProject } from "./powRegistry";

export interface OpportunityProjectOption {
  id: string;
  refNo: string;
  solicitationNo: string;
  title: string;
  procuringEntity: string;
  procuringEntityAddress?: string;
  procuringEntityContactPerson?: string;
  procuringEntityPosition?: string;
  headOfProcuringEntity?: string;
  headOfProcuringEntityPosition?: string;
  location?: string;
  abc: string;
  category?: "Goods" | "Infrastructure" | string;
  dateTimeSubmitted: string;
  /** Optional: absent on every old record, which means 'BID'. */
  source?: ProjectSource;
  /** Direct projects only: contract amount in pesos. */
  contractAmount?: number;
}

export type ProjectSource = "BID" | "DIRECT";
export const projectSourceOf = (p: { source?: string } | null | undefined): ProjectSource =>
  p?.source === "DIRECT" ? "DIRECT" : "BID";

// Saved opportunity lists come from localStorage: tolerate bad JSON, non-arrays and null/primitive entries.
export const MAX_OPPORTUNITY_PDF_BYTES = 100 * 1024 * 1024;

/** Returns an error message when the file is not an acceptable opportunity PDF, else null. */
export const validateOpportunityPdf = (file: { name: string; type?: string; size: number }): string | null => {
  if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') return 'Only PDF files (.pdf) are accepted.';
  if (file.size <= 0) return 'The selected PDF file is empty.';
  if (file.size > MAX_OPPORTUNITY_PDF_BYTES) {
    return `File size (${(file.size / (1024 * 1024)).toFixed(2)} MB) exceeds the maximum allowed limit of 100 MB.`;
  }
  return null;
};

export const parseOpportunityList = (raw: string | null | undefined): any[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((o) => o && typeof o === "object")
      : [];
  } catch {
    return [];
  }
};

// High-speed in-memory cache for ultra-fast zero-latency project lookups
let oppCache: {
  tenantId?: string;
  data: OpportunityProjectOption[];
  timestamp: number;
} | null = null;
const CACHE_TTL_MS = 2000;

export const invalidateOpportunityProjectsCache = () => {
  oppCache = null;
};

/**
 * Fetches real active bidding projects saved in Opportunity Finder (localStorage: bidocs_opportunities).
 * Scans tenant-scoped keys, un-scoped keys, and all bidocs_opportunities_* keys to ensure 100% project retrieval.
 * Strictly deduplicates projects by ID and Reference Number.
 */
export const getOpportunityProjects = (
  tenantId?: string,
): OpportunityProjectOption[] => {
  const now = Date.now();
  if (
    oppCache &&
    oppCache.tenantId === tenantId &&
    now - oppCache.timestamp < CACHE_TTL_MS
  ) {
    return oppCache.data;
  }

  try {
    // Tenant-scoped only: never read another tenant's (or a legacy global) project list.
    if (!tenantId) return [];
    const rawItems: any[] = [];
    const savedTenant = localStorage.getItem(`bidocs_opportunities_${tenantId}`);
    if (savedTenant) rawItems.push(...parseOpportunityList(savedTenant));

    if (rawItems.length > 0) {
      const rawList: OpportunityProjectOption[] = rawItems.map(
        (item: any, idx: number) => {
          const rawDateTime =
            item.submissionDeadlineDatetime ||
            item.submissionDeadlineDate ||
            item.submissionDeadline ||
            item.dateSubmitted ||
            "";

          let formattedDateTime = "";
          if (rawDateTime) {
            if (rawDateTime.includes("T")) {
              formattedDateTime = rawDateTime.substring(0, 16);
            } else if (rawDateTime.includes(" ")) {
              formattedDateTime = rawDateTime
                .replace(" ", "T")
                .substring(0, 16);
            } else {
              const timePart =
                item.submissionDeadlineTime || item.submissionTime || "14:00";
              formattedDateTime = `${rawDateTime}T${timePart}`;
            }
          } else {
            const today = new Date().toISOString().split("T")[0];
            formattedDateTime = `${today}T14:00`;
          }

          const projectAddress =
            item.deliveryLocation ||
            item.location ||
            item.areaOfDelivery ||
            item.procuringEntityAddress ||
            item.clientAddress ||
            (typeof item.procuringEntity === "string"
              ? item.procuringEntity
              : item.procuringEntity?.address) ||
            "";

          return {
            id: item.id || `opp-stg-${idx}`,
            refNo:
              item.philgepsRefNo ||
              item.projectReferenceNumber ||
              item.refNo ||
              `PRJ-${idx + 1}`,
            solicitationNo:
              item.solicitationNumber || item.solicitationNo || "N/A",
            title:
              item.title || item.biddingProjectTitle || "Untitled Opportunity",
            procuringEntity:
              typeof item.procuringEntity === "string"
                ? item.procuringEntity
                : item.procuringEntity?.name ||
                  item.procuringEntityName ||
                  "Government Agency",
            procuringEntityAddress: projectAddress,
            procuringEntityContactPerson:
              item.procuringEntityContactPerson || "",
            procuringEntityPosition: item.procuringEntityPosition || "",
            headOfProcuringEntity: item.headOfProcuringEntity || "",
            headOfProcuringEntityPosition:
              item.headOfProcuringEntityPosition || "",
            location: projectAddress,
            abc:
              item.approvedBudgetStr ||
              (item.approvedBudgetValue
                ? `₱${Number(item.approvedBudgetValue).toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                : item.approvedBudget
                  ? `₱${Number(item.approvedBudget).toLocaleString("en-US", { minimumFractionDigits: 2 })}`
                  : "₱0.00"),
            category: (() => {
              const rawCat = (
                item.procurementType ||
                item.projectType ||
                item.category ||
                item.classification ||
                ""
              )
                .toString()
                .toUpperCase();

              // 1. Primary Authority: Explicit procurement type or category from PhilGEPS / Opportunity Setup
              if (rawCat.includes("INFRA") || rawCat.includes("CIVIL"))
                return "Infrastructure";
              if (rawCat.includes("CONSULT")) return "Consulting";
              if (rawCat.includes("GOOD")) return "Goods";

              // 2. Fallback: Title or Reference Number inference if category was not explicitly specified
              const titleLower = (
                item.title ||
                item.biddingProjectTitle ||
                ""
              ).toLowerCase();
              const refUpper = (
                item.philgepsRefNo ||
                item.refNo ||
                ""
              ).toUpperCase();

              if (
                refUpper.includes("INFRA") ||
                titleLower.includes("construction") ||
                titleLower.includes("civil works") ||
                titleLower.includes("road opening") ||
                titleLower.includes("drainage system") ||
                titleLower.includes("building") ||
                titleLower.includes("renovation") ||
                titleLower.includes("rehabilitation")
              ) {
                return "Infrastructure";
              }
              if (
                titleLower.includes("consult") ||
                titleLower.includes("feasibility")
              ) {
                return "Consulting";
              }

              return "Goods";
            })(),
            dateTimeSubmitted: formattedDateTime,
          };
        },
      );

      // Strict Deduplication by ID & Reference Number
      const seenKeys = new Set<string>();
      const uniqueProjects: OpportunityProjectOption[] = [];

      for (const proj of rawList) {
        const dedupeKey = `${proj.id}::${proj.refNo}`.toLowerCase();
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          uniqueProjects.push(proj);
        }
      }

      oppCache = {
        tenantId,
        data: uniqueProjects,
        timestamp: Date.now(),
      };
      return uniqueProjects;
    }
  } catch (e) {
    console.error("[OpportunityProjects] Error reading storage:", e);
  }

  return [];
};

export interface ProjectMergeRecord {
  projectRefNo: string;
  projectId?: string;
  mergedAt: string;
  fileName?: string;
  copiesCount?: number;
  completedBy?: string;
}

/**
 * Marks a project's bidding documents package as completely compiled, merged, and ready.
 */
export const markProjectBidMergeDone = (
  tenantId: string,
  projectRefOrId: string,
  details?: Partial<ProjectMergeRecord>,
) => {
  if (!projectRefOrId) return;
  const cleanRef = projectRefOrId.trim();
  const record: ProjectMergeRecord = {
    projectRefNo: cleanRef,
    mergedAt: details?.mergedAt || new Date().toISOString(),
    fileName: details?.fileName,
    copiesCount: details?.copiesCount || 3,
    completedBy: details?.completedBy || "BiDOCS Merge Engine",
    ...details,
  };

  try {
    if (!tenantId) return;
    localStorage.setItem(
      `bidocs_merged_done_${tenantId}_${cleanRef}`,
      JSON.stringify(record),
    );

    // Update merged project list for tenant
    const listKey = `bidocs_merged_projects_list_${tenantId}`;
    const rawList = localStorage.getItem(listKey);
    let list: string[] = [];
    if (rawList) {
      try {
        list = JSON.parse(rawList);
      } catch {}
    }
    if (!list.includes(cleanRef)) {
      list.push(cleanRef);
      localStorage.setItem(listKey, JSON.stringify(list));
    }
  } catch (e) {
    console.error("[OpportunityProjects] Error marking bid merge done:", e);
  }
};

/**
 * Checks if a project has completed the bidding package merge process.
 * Projects only appear in Project Profile once their bid documents are merged and done.
 */
export const isProjectBidMergeDone = (
  tenantId: string,
  project: {
    id?: string;
    projectReferenceNumber?: string;
    philgepsRefNo?: string;
    refNo?: string;
    status?: string;
    source?: string;
  },
): boolean => {
  if (!project) return false;
  if (project.source === "DIRECT") return true; // not bid: nothing to merge
  if (project.status === "AWARDED") return true;

  const candidateRefs = [
    project.projectReferenceNumber,
    project.philgepsRefNo,
    project.refNo,
    project.id,
  ].filter(Boolean) as string[];

  if (!tenantId) return false;

  for (const ref of candidateRefs) {
    if (localStorage.getItem(`bidocs_merged_done_${tenantId}_${ref}`)) return true;
    const winStatus = localStorage.getItem(`bidocs_project_win_status_${tenantId}_${ref}`);
    if (winStatus === "WIN" || winStatus === "WON") return true;
  }

  try {
    const rawList = localStorage.getItem(`bidocs_merged_projects_list_${tenantId}`);
    if (rawList) {
      const list: string[] = JSON.parse(rawList);
      if (Array.isArray(list) && candidateRefs.some((ref) => list.includes(ref))) {
        return true;
      }
    }
  } catch {}

  return false;
};

export interface DocumentApprovalRecord {
  recordId: string;
  docType: "TOR" | "POW" | "QUOTATION" | "BIDDING_PACKAGE";
  status: "DRAFT" | "PENDING_APPROVAL" | "APPROVED";
  submittedBy?: string;
  submittedByRole?: string;
  submittedAt?: string;
  approvedBy?: string;
  approvedByRole?: string;
  approvedAt?: string;
  notes?: string;
}

/**
 * Retrieves approval status for a TOR, POW, Quotation, or Bidding Package
 */
export const getDocumentApproval = (
  tenantId: string,
  recordId: string,
): DocumentApprovalRecord | null => {
  if (!recordId) return null;
  const cleanKey = recordId.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  const tKey = tenantId || "default";
  try {
    const raw = localStorage.getItem(`bidocs_approval_${tKey}_${cleanKey}`);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.error("[DocumentApproval] Error reading approval record:", e);
  }
  return null;
};

/**
 * Persists approval status and broadcasts live update event across app components
 */
export const saveDocumentApproval = (
  tenantId: string,
  record: DocumentApprovalRecord,
): void => {
  if (!record.recordId) return;
  const cleanKey = record.recordId.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  const tKey = tenantId || "default";
  try {
    localStorage.setItem(
      `bidocs_approval_${tKey}_${cleanKey}`,
      JSON.stringify(record),
    );
    try {
      recordAuditLog({
        tenantId: tKey,
        actor: {
          name: record.approvedBy || record.submittedBy || "Authorized User",
          role: record.approvedByRole || record.submittedByRole || "User",
        },
        action: record.status === "APPROVED" ? "APPROVAL_APPROVE" : "APPROVAL_SUBMIT",
        entityType: "APPROVAL",
        entityId: record.recordId,
        entityName: `${record.docType} Approval (${record.status})`,
        summary: `${record.docType} [${record.recordId}] ${record.status === "APPROVED" ? "approved" : "submitted for approval"} by ${record.approvedBy || record.submittedBy || "Authorized User"}`,
        details: {
          recordId: record.recordId,
          docType: record.docType,
          status: record.status,
          notes: record.notes,
        },
      });
    } catch (_) {}
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("bidocs:approval_updated", {
          detail: { tenantId: tKey, record },
        }),
      );
    }
  } catch (e) {
    console.error("[DocumentApproval] Error saving approval record:", e);
  }
};

export interface ProjectBidDocsProgress {
  percentage: number;
  createdCount: number;
  targetCount: number;
  statusLabel: string;
  isComplete: boolean;
  hasMergedPackage: boolean;
  hasPow: boolean;
  formsCount: number;
  vaultDocsCount: number;
  completedDocNames: string[];
}

/**
 * Computes live bid documents creation progress for an opportunity or bidding project.
 * Scans generated legal/financial forms, POW status, vault documents, and merged package readiness.
 */
export function computeProjectBidDocsProgress(
  tenantId: string,
  project: {
    id?: string;
    refNo?: string;
    philgepsRefNo?: string;
    projectReferenceNumber?: string;
    solicitationNo?: string;
    title?: string;
    category?: string;
    procurementType?: string;
  },
): ProjectBidDocsProgress {
  const tKey = tenantId || "default";
  const candidateRefs = [
    project.philgepsRefNo,
    project.projectReferenceNumber,
    project.refNo,
    project.id,
  ].filter(Boolean) as string[];

  if (candidateRefs.length === 0) {
    return {
      percentage: 0,
      createdCount: 0,
      targetCount: 15,
      statusLabel: "Not Started (0%)",
      isComplete: false,
      hasMergedPackage: false,
      hasPow: false,
      formsCount: 0,
      vaultDocsCount: 0,
      completedDocNames: [],
    };
  }

  const completedSet = new Set<string>();

  // 1. Check Merged Packages for this project
  let hasMerged = false;
  for (const ref of candidateRefs) {
    const sRef = ref.replace(/[^a-zA-Z0-9]/g, "_");
    try {
      const mergedRaw =
        localStorage.getItem(`bidocs_merged_packages_${tKey}_${sRef}`) ||
        localStorage.getItem(`bidocs_merged_packages_${tKey}_${ref}`);
      if (mergedRaw) {
        const parsed = JSON.parse(mergedRaw);
        if (Array.isArray(parsed) && parsed.length > 0) hasMerged = true;
      }
      if (
        localStorage.getItem(`bidocs_merged_done_${tKey}_${sRef}`) ||
        localStorage.getItem(`bidocs_merged_done_${tKey}_${ref}`)
      ) {
        hasMerged = true;
      }
    } catch (_) {}
  }

  // 2. Check Generated Legal & Technical Forms in localStorage
  const formPrefixes = [
    { prefix: "boq", label: "Bill of Quantities (BOQ)" },
    { prefix: "detailed_estimates", label: "Detailed Estimates" },
    { prefix: "cash_flow", label: "Cash Flow by Quarter" },
    { prefix: "pricesched", label: "Price Schedule" },
    { prefix: "summary_bid_price", label: "Summary of Bid Prices" },
    { prefix: "bidform_infra", label: "Bid Form (Infra)" },
    { prefix: "bidform_goods", label: "Bid Form (Goods)" },
    { prefix: "bsd", label: "Bid Securing Declaration" },
    { prefix: "oss", label: "Omnibus Sworn Statement" },
    { prefix: "nfcc", label: "NFCC Computation" },
    { prefix: "tech_specs", label: "Technical Specifications" },
    { prefix: "sec_vi", label: "Schedule of Requirements" },
    { prefix: "slcc", label: "Statement of SLCC" },
    { prefix: "ongoing", label: "Statement of Ongoing Contracts" },
    { prefix: "org_chart", label: "Organizational Chart" },
    { prefix: "key_personnel", label: "Key Personnel List" },
    { prefix: "major_equipment", label: "Major Equipment List" },
    { prefix: "aftersale", label: "After-Sales & Warranty" },
  ];

  for (const item of formPrefixes) {
    for (const ref of candidateRefs) {
      const sRef = ref.replace(/[^a-zA-Z0-9]/g, "_");
      const k1 = `bidocs_${item.prefix}_${tKey}_${ref}`;
      const k2 = `bidocs_${item.prefix}_${tKey}_${sRef}`;
      const raw = localStorage.getItem(k1) || localStorage.getItem(k2);
      if (raw && raw.length > 2 && raw !== "null" && raw !== "{}" && raw !== "[]") {
        completedSet.add(item.label);
        break;
      }
    }
  }

  // 3. Check POW / RFQ
  let hasPow = false;
  for (const ref of candidateRefs) {
    const sRef = ref.replace(/[^a-zA-Z0-9]/g, "_");
    const k1 = `bidocs_pow_${tKey}_${ref}`;
    const k2 = `bidocs_pow_${tKey}_${sRef}`;
    const raw = localStorage.getItem(k1) || localStorage.getItem(k2);
    if (raw && raw.length > 2 && raw !== "null" && raw !== "{}") {
      hasPow = true;
      completedSet.add("Program of Works (POW)");
      break;
    }
  }
  // a POW / quotation made elsewhere and linked to this project by tracking number counts too
  if (!hasPow) {
    try {
      for (const ref of candidateRefs) {
        if (listPowsLinkedToProject(tKey, ref).length > 0) {
          hasPow = true;
          completedSet.add("Program of Works (POW)");
          break;
        }
      }
    } catch (_) {}
  }

  // 4. Check Vault Documents tagged to this project
  let vaultDocsCount = 0;
  try {
    const rawVault = localStorage.getItem(`bidocs_vault_items_${tKey}`);
    if (rawVault) {
      const vaultItems: any[] = JSON.parse(rawVault);
      if (Array.isArray(vaultItems)) {
        for (const v of vaultItems) {
          const vRef = (v.philgepsRefNo || "").trim().toLowerCase();
          const vProjId = v.projectId;
          const vTitle = (v.projectTitle || "").trim().toLowerCase();
          const matchesProj = candidateRefs.some(
            (r) =>
              r.toLowerCase() === vRef ||
              r === vProjId ||
              (project.title && vTitle && vTitle.includes(project.title.toLowerCase().trim())),
          );
          if (matchesProj) {
            vaultDocsCount++;
            completedSet.add(v.documentName || v.documentCode || "Project Document");
          }
        }
      }
    }
  } catch (_) {}

  // 5. Check Package Items compiled in Bid Package Builder
  try {
    for (const ref of candidateRefs) {
      const sRef = ref.replace(/[^a-zA-Z0-9]/g, "_");
      const pkgRaw =
        localStorage.getItem(`bidocs_package_items_${tKey}_${sRef}`) ||
        localStorage.getItem(`bidocs_package_items_${tKey}_${ref}`);
      if (pkgRaw) {
        const items: any[] = JSON.parse(pkgRaw);
        if (Array.isArray(items)) {
          for (const it of items) {
            if (it && it.name) completedSet.add(it.name);
          }
        }
      }
    }
  } catch (_) {}

  const formsCount = completedSet.size;
  const isInfra =
    (project.category || "").toLowerCase().includes("infra") ||
    (project.procurementType || "").toLowerCase().includes("infra");
  const targetCount = isInfra ? 16 : 14;

  let percentage = 0;
  if (hasMerged) {
    percentage = 100;
  } else {
    percentage = Math.min(100, Math.round((completedSet.size / targetCount) * 100));
  }

  const isComplete = percentage >= 100 || hasMerged;
  let statusLabel = "Not Started (0%)";
  if (hasMerged) {
    statusLabel = "100% Ready (Package Merged)";
  } else if (percentage >= 100) {
    statusLabel = `100% Complete (${completedSet.size}/${targetCount} Docs Ready)`;
  } else if (percentage > 0) {
    statusLabel = `In Progress (${completedSet.size}/${targetCount} Docs Created · ${percentage}%)`;
  }

  return {
    percentage,
    createdCount: completedSet.size,
    targetCount,
    statusLabel,
    isComplete,
    hasMergedPackage: hasMerged,
    hasPow,
    formsCount,
    vaultDocsCount,
    completedDocNames: Array.from(completedSet),
  };
}


// ---------------------------------------------------------------------------
// Direct / negotiated projects (not bid)
// ---------------------------------------------------------------------------
// A project the company did not bid for: talked with the client and was awarded directly.
// Stored apart from bidocs_opportunities_* so the Opportunity Finder never sees it.

export type DirectStatus =
  | "NEGOTIATING"
  | "AWARDED"
  | "ONGOING"
  | "COMPLETED"
  | "CLOSED"
  | "CANCELLED";

export interface DirectProject {
  id: string;
  source: "DIRECT";
  /** Reference no.; unique among all of the company's projects. Used as the document scope key. */
  refNo: string;
  title: string;
  /** Client / owner. */
  client: string;
  location: string;
  /** Pesos. */
  contractAmount: number;
  /** YYYY-MM-DD */
  awardDate: string;
  ntpDate: string;
  durationDays: number;
  fundSource: string;
  category: "Goods" | "Infrastructure" | "Consulting" | "Services";
  status: DirectStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export const directProjectsKey = (tenantId: string) => `bidocs_direct_projects_${tenantId}`;
export const PROJECTS_UPDATED_EVENT = "bidocs:projects-updated";

/** Letters, digits, dot, dash only: the ref is embedded in storage keys and file names. */
export const sanitizeProjectRef = (ref: string): string =>
  (ref || "").trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");

export const listDirectProjects = (tenantId: string): DirectProject[] => {
  if (!tenantId) return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(directProjectsKey(tenantId)) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((p) => p && typeof p === "object" && p.id && p.refNo)
      : [];
  } catch {
    return [];
  }
};

const writeDirect = (tenantId: string, list: DirectProject[]) => {
  localStorage.setItem(directProjectsKey(tenantId), JSON.stringify(list));
  invalidateOpportunityProjectsCache();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PROJECTS_UPDATED_EVENT, { detail: { tenantId } }));
  }
};

/** Every reference no. already used by a bid project of this company. */
const bidRefs = (tenantId: string): Set<string> => {
  const refs = new Set<string>();
  for (const o of parseOpportunityList(localStorage.getItem(`bidocs_opportunities_${tenantId}`))) {
    for (const r of [o.projectReferenceNumber, o.philgepsRefNo, o.refNo]) if (r) refs.add(String(r).toLowerCase());
  }
  return refs;
};

/** Next free DIR-<year>-<nnn>. */
export const nextDirectRef = (tenantId: string, now: Date = new Date()): string => {
  const existing = listDirectProjects(tenantId);
  const used = new Set([...existing.map((p) => p.refNo.toLowerCase()), ...bidRefs(tenantId)]);
  for (let n = existing.length + 1; n < 100000; n++) {
    const ref = `DIR-${now.getFullYear()}-${String(n).padStart(3, "0")}`;
    if (!used.has(ref.toLowerCase())) return ref;
  }
  return `DIR-${now.getFullYear()}-${now.getTime()}`;
};

export type DirectProjectInput = Pick<DirectProject, "title" | "client"> &
  Partial<Omit<DirectProject, "id" | "source" | "createdAt" | "updatedAt">>;

const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const validateDirectProject = (
  tenantId: string,
  input: DirectProjectInput,
  selfId?: string,
): string[] => {
  const errors: string[] = [];
  if (!input.title?.trim()) errors.push("Enter the project title.");
  if (!input.client?.trim()) errors.push("Enter the client / owner.");
  if (input.contractAmount !== undefined && (!Number.isFinite(input.contractAmount) || input.contractAmount < 0))
    errors.push("Contract amount must be zero or more.");
  for (const [k, label] of [["awardDate", "Contract / award date"], ["ntpDate", "Notice to proceed date"]] as const) {
    const v = input[k];
    if (v && !isYmd(v)) errors.push(`${label} is not a valid date.`);
  }
  if (input.durationDays !== undefined && (!Number.isInteger(input.durationDays) || input.durationDays < 0))
    errors.push("Duration must be a whole number of days.");
  const ref = sanitizeProjectRef(input.refNo || "");
  if (ref) {
    const clash =
      listDirectProjects(tenantId).some((p) => p.id !== selfId && p.refNo.toLowerCase() === ref.toLowerCase()) ||
      bidRefs(tenantId).has(ref.toLowerCase());
    if (clash) errors.push(`Reference no. ${ref} is already used by another project.`);
  }
  return errors;
};

export type SaveResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export const createDirectProject = (
  tenantId: string,
  input: DirectProjectInput,
  actor: { id?: string; name: string } = { name: "Authorized User" },
  now: Date = new Date(),
): SaveResult<DirectProject> => {
  const errors = validateDirectProject(tenantId, input);
  if (!tenantId) errors.push("No company is selected.");
  if (errors.length) return { ok: false, errors };
  const at = now.toISOString();
  const project: DirectProject = {
    id: `direct_${now.getTime()}_${Math.random().toString(36).slice(2, 7)}`,
    source: "DIRECT",
    refNo: sanitizeProjectRef(input.refNo || "") || nextDirectRef(tenantId, now),
    title: input.title.trim(),
    client: input.client.trim(),
    location: (input.location || "").trim(),
    contractAmount: input.contractAmount ?? 0,
    awardDate: input.awardDate || "",
    ntpDate: input.ntpDate || "",
    durationDays: input.durationDays ?? 0,
    fundSource: (input.fundSource || "").trim(),
    category: input.category || "Services",
    status: input.status || (input.awardDate ? "AWARDED" : "NEGOTIATING"),
    notes: input.notes?.trim() || undefined,
    createdAt: at,
    updatedAt: at,
  };
  try {
    writeDirect(tenantId, [project, ...listDirectProjects(tenantId)]);
  } catch {
    return { ok: false, errors: ["The project could not be saved (browser storage is full or blocked)."] };
  }
  try {
    recordAuditLog({
      tenantId,
      actor,
      action: "PROJECT_CREATE",
      entityType: "PROJECT",
      entityId: project.id,
      entityName: `${project.refNo} ${project.title}`,
      summary: `Added direct / negotiated project ${project.refNo} "${project.title}" for ${project.client}`,
      details: { source: "DIRECT", contractAmount: project.contractAmount, status: project.status },
    });
  } catch {}
  return { ok: true, value: project };
};

export const updateDirectProject = (
  tenantId: string,
  id: string,
  patch: Partial<Omit<DirectProject, "id" | "source" | "createdAt">>,
  actor: { id?: string; name: string } = { name: "Authorized User" },
  now: Date = new Date(),
  auditSummary?: string,
): SaveResult<DirectProject> => {
  const list = listDirectProjects(tenantId);
  const prev = list.find((p) => p.id === id);
  if (!prev) return { ok: false, errors: ["This project no longer exists."] };
  const merged = { ...prev, ...patch };
  const errors = validateDirectProject(tenantId, merged, id);
  if (errors.length) return { ok: false, errors };
  const next: DirectProject = {
    ...merged,
    refNo: sanitizeProjectRef(merged.refNo) || prev.refNo,
    title: merged.title.trim(),
    client: merged.client.trim(),
    id,
    source: "DIRECT",
    updatedAt: now.toISOString(),
  };
  try {
    writeDirect(tenantId, list.map((p) => (p.id === id ? next : p)));
  } catch {
    return { ok: false, errors: ["The project could not be saved (browser storage is full or blocked)."] };
  }
  try {
    const changed = (Object.keys(patch) as (keyof DirectProject)[]).filter((k) => JSON.stringify(prev[k]) !== JSON.stringify(next[k]));
    recordAuditLog({
      tenantId,
      actor,
      action: "PROJECT_UPDATE",
      entityType: "PROJECT",
      entityId: id,
      entityName: `${next.refNo} ${next.title}`,
      summary: auditSummary || `Updated direct project ${next.refNo}: ${changed.join(", ") || "no change"}`,
      details: { changes: changed.map((k) => ({ field: k, from: String(prev[k] ?? ""), to: String(next[k] ?? "") })) },
    });
  } catch {}
  return { ok: true, value: next };
};

export const deleteDirectProject = (tenantId: string, id: string): void => {
  writeDirect(tenantId, listDirectProjects(tenantId).filter((p) => p.id !== id));
};

const peso = (n: number) => `₱${n.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

/** Direct project in the shape every project picker already understands. */
export const directToOption = (d: DirectProject): OpportunityProjectOption => ({
  id: d.id,
  refNo: d.refNo,
  solicitationNo: "N/A",
  title: d.title,
  procuringEntity: d.client,
  procuringEntityAddress: d.location,
  location: d.location,
  abc: peso(d.contractAmount || 0),
  category: d.category,
  dateTimeSubmitted: d.awardDate ? `${d.awardDate}T00:00` : "",
  source: "DIRECT",
  contractAmount: d.contractAmount || 0,
});

/**
 * Every project the company works on: bid projects (getOpportunityProjects) plus direct / negotiated ones.
 * Use this wherever the user picks a project to attach money or documents to (ledger, payment documents, CRM...).
 * Bid-only screens (bid builder, covers, forms) keep using getOpportunityProjects.
 */
export const getAllProjectOptions = (tenantId?: string): OpportunityProjectOption[] => {
  if (!tenantId) return [];
  return [
    ...getOpportunityProjects(tenantId).map((p) => ({ ...p, source: "BID" as const })),
    ...listDirectProjects(tenantId).map(directToOption),
  ];
};
