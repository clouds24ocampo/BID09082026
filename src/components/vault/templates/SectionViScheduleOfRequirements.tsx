import React, { useState, useEffect, useMemo } from "react";
import { Tenant } from "../../../types";
import { generateSectionViVectorPdf } from "../../../utils/vectorPdfGenerator";
import {
  getOpportunityProjects,
  OpportunityProjectOption,
} from "../../../utils/opportunityProjects";
import {
  autoFitPageChunks,
  calculateRowHeight,
  getAutoFitTypographyClass,
} from "../../../utils/autoFitEngine";
import {
  X,
  Printer,
  Download,
  Plus,
  Trash2,
  Building2,
  CheckCircle2,
  RefreshCw,
  FileSpreadsheet,
  Type,
  Lock,
  FileSignature,
  Sparkles,
  ShieldCheck,
  Link2,
  FolderInput,
  Search,
  Layers,
  Calendar,
  Check,
} from "lucide-react";
import {
  listPowsForImport,
  findPowByTrackingId,
  PowImportRecord,
} from "../../../utils/powRegistry";
import { recordAuditLog } from "../../../utils/auditStore";
import {
  materialsCentsOf,
  servicesCents,
  parseQty,
  parseCents,
  peso,
  isLaborOn as isLaborOnShared,
} from "../../../utils/projectFinancials";

export interface ScheduleItem {
  id: string;
  description: string;
  quantity: string;
  unitAmount: string;
  total: string;
  delivered: string;
}

export interface SectionViScheduleOfRequirementsProps {
  item?: { id: string; code: string; name: string };
  tenant?: Tenant | null;
  activeProjectRefNo?: string;
  activeProjectTitle?: string;
  activeProcuringEntity?: string;
  onSaveAndComplete?: (
    fileDataUrl?: string,
    customName?: string,
    projectRefNo?: string,
    projectTitle?: string,
    projectId?: string,
  ) => void;
  onClose?: () => void;
}

const getNowDateTimeString = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const mins = String(now.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${mins}`;
};

const formatDateTimeDisplay = (raw: string): string => {
  if (!raw) return "N/A";
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return raw;
  }
};

export const computeTotalAmount = (unitStr: string, qtyStr: string): string => {
  if (!unitStr || !qtyStr) return "";
  const q = parseQty(qtyStr);
  const u = parseCents(unitStr);
  if (!(q > 0) || !(u > 0)) return "";
  return `PHP ${peso(Math.round(q * u)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/**
 * Strips currency label ('PHP') for paper/PDF view while formatting clean decimals
 */
export const formatPaperAmount = (val: string | number): string => {
  if (val === undefined || val === null || val === "") return "";
  const num =
    typeof val === "number"
      ? val
      : parseFloat(String(val).replace(/[^0-9.]/g, ""));
  if (isNaN(num)) return "";
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

export const computeTotalQuantity = (itemList: ScheduleItem[]): string => {
  let totalQty = 0;
  let hasValid = false;
  let detectedUnit = "";

  (itemList || []).forEach((it) => {
    if (!it.quantity) return;
    const match = it.quantity.trim().match(/^([0-9.,]+)\s*(.*)$/);
    if (match) {
      const num = parseFloat(match[1].replace(/,/g, ""));
      if (!isNaN(num)) {
        totalQty += num;
        hasValid = true;
        if (!detectedUnit && match[2]) {
          detectedUnit = match[2].trim();
        }
      }
    }
  });

  if (!hasValid) return "0";
  return detectedUnit
    ? `${totalQty.toLocaleString("en-US")} ${detectedUnit}`
    : `${totalQty.toLocaleString("en-US")}`;
};

export const computeTotalUnitAmount = (itemList: ScheduleItem[]): string => {
  let totalUnit = 0;
  let hasValid = false;
  (itemList || []).forEach((it) => {
    if (!it.unitAmount) return;
    const clean = parseFloat(it.unitAmount.replace(/[^0-9.]/g, ""));
    if (!isNaN(clean) && clean > 0) {
      totalUnit += clean;
      hasValid = true;
    }
  });
  if (!hasValid && totalUnit === 0) return "PHP 0.00";
  return `PHP ${totalUnit.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const computeGrandTotalMaterials = (
  itemList: ScheduleItem[],
): string =>
  `PHP ${getNumericGrandTotalMaterials(itemList).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const getNumericGrandTotalMaterials = (
  itemList: ScheduleItem[],
): number => peso(materialsCentsOf(itemList || []));

export const DEFAULT_SERVICES_DESCRIPTION =
  "Logistic, Delivery, Labor, Installation, Cable Pulling, Rough-ins, Cloud Service, Mobile Configuration and User Restriction, Commissioning, CCTV System (35% of Materials Cost) - All kinds of taxes included";

export const getServicesCostAmount = (
  itemList: ScheduleItem[],
  percentage: number = 35,
  customAmountStr?: string,
): number => peso(servicesCents(itemList || [], percentage, customAmountStr));

export const formatDescriptionText = (text: string): string => {
  if (!text) return "";
  let formatted = text;

  // 1. Insert space between lowercase letter/number and uppercase letter (e.g. cablesCable -> cables Cable, 1Lot -> 1 Lot)
  formatted = formatted.replace(/([a-z0-9])([A-Z])/g, "$1 $2");

  // 2. Insert space between uppercase sequence and uppercase+lowercase word (e.g. USB3.0PORTREAR -> USB 3.0 PORT REAR, EXCEPTIONAccessories -> EXCEPTION Accessories)
  formatted = formatted.replace(/([A-Z]{2,})([A-Z][a-z])/g, "$1 $2");

  // 3. Known concatenated uppercase words commonly extracted from procurement specs without spaces
  const gluedKeywords = [
    "WARRANTY",
    "SERVICE",
    "AGREEMENT",
    "COMPREHENSIVE",
    "HARDWARE",
    "NETWORK",
    "INFRASTRUCTURE",
    "INSTALLATION",
    "CONFIGURATION",
    "DEVICES",
    "CABLE",
    "LAYING",
    "TERMINATION",
    "TESTING",
    "PREVENTIVE",
    "MAINTENANCE",
    "TECHNICAL",
    "SUPPORT",
    "EXCEPTION",
    "ACCESSORIES",
    "WORKMANSHIP",
    "STANDARD",
    "EDITION",
    "ENTERPRISE",
    "SERVER",
    "PROCESSOR",
    "MEMORY",
    "STORAGE",
    "CONTROLLER",
    "POWER",
    "SUPPLY",
    "PORT",
    "PORTS",
    "REAR",
    "FRONT",
    "DIMENSION",
    "YEAR",
    "YEARS",
    "MONTH",
    "MONTHS",
    "DAYS",
    "LOT",
    "UNIT",
    "UNITS",
    "SET",
    "SETS",
    "PCS",
    "PIECES",
  ];

  for (const kw of gluedKeywords) {
    const reg1 = new RegExp(`([a-z0-9])(${kw})`, "gi");
    formatted = formatted.replace(reg1, "$1 $2");
    const reg2 = new RegExp(`(${kw})([A-Z][a-z])`, "g");
    formatted = formatted.replace(reg2, "$1 $2");
  }

  // 4. Insert space after punctuation (comma, semicolon, colon, closing parenthesis, period) if directly followed by a word/character without space
  formatted = formatted.replace(/([,:;)])([a-zA-Z0-9])/g, "$1 $2");
  formatted = formatted.replace(/([a-zA-Z0-9])([(])/g, "$1 $2");
  formatted = formatted.replace(/([a-zA-Z0-9])&([a-zA-Z0-9])/g, "$1 & $2");

  // 5. Insert space between letters and numbers when appropriate (e.g. USB3.0 -> USB 3.0, 3000VA -> 3000 VA)
  formatted = formatted.replace(/([a-zA-Z])(\d+)/g, "$1 $2");
  formatted = formatted.replace(/(\d+)([A-Z][a-z]+)/g, "$1 $2");

  // 6. Clean up multiple spaces
  formatted = formatted.replace(/[ \t]+/g, " ");
  return formatted;
};

export const getServicesCostDisplay = (
  itemList: ScheduleItem[],
  percentage: number = 35,
  customAmountStr?: string,
): string => {
  const amount = getServicesCostAmount(itemList, percentage, customAmountStr);
  return `PHP ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export const getGrandTotalWithServicesDisplay = (
  itemList: ScheduleItem[],
  percentage: number = 35,
  customAmountStr?: string,
): string => {
  const materials = getNumericGrandTotalMaterials(itemList);
  const services = getServicesCostAmount(itemList, percentage, customAmountStr);
  const grandTotal = materials + services;
  return `PHP ${grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Labor/services line is ON when it has a percentage or a custom amount (OFF = removed from table and PDF). */
export const isLaborOn = isLaborOnShared;

/** Stored services record (bidocs_sec_vi_services_*). New fields are optional; old records stay valid. */
export const buildServicesRecord = (
  itemList: ScheduleItem[],
  description: string,
  percentage: number,
  customAmount: string,
  prev?: { percentage?: number; customAmount?: string },
) => {
  const on = isLaborOn(percentage, customAmount);
  return {
    description,
    percentage,
    customAmount,
    computedAmount: on
      ? getServicesCostAmount(itemList, percentage, customAmount)
      : 0,
    enabled: on,
    ...(on
      ? {}
      : {
          prevPercentage: prev?.percentage ?? 0,
          prevCustomAmount: prev?.customAmount ?? "",
        }),
  };
};

const defaultDelivery = "30 Calendar Days upon receipt of NTP";
const BLANK_SECTION_VI_ITEMS: ScheduleItem[] = [
  {
    id: "1",
    description: "",
    quantity: "",
    unitAmount: "",
    total: "",
    delivered: defaultDelivery,
  },
];

interface PageRow {
  item: ScheduleItem;
  index: number;
}

interface AutoResizeTextareaProps {
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  className?: string;
}

const AutoResizeTextarea: React.FC<AutoResizeTextareaProps> = ({
  value,
  onChange,
  placeholder,
  className,
}) => {
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);

  const adjustHeight = React.useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.max(26, el.scrollHeight)}px`;
    }
  }, []);

  React.useLayoutEffect(() => {
    adjustHeight();
  }, [value, adjustHeight]);

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      value={value}
      onChange={(e) => {
        onChange(e.target.value);
        adjustHeight();
      }}
      onInput={adjustHeight}
      placeholder={placeholder}
      className={`${className} resize-none overflow-hidden block`}
    />
  );
};

export const SectionViScheduleOfRequirements: React.FC<
  SectionViScheduleOfRequirementsProps
> = ({
  item = {
    id: "sec-vi-req",
    code: "SEC-VI",
    name: "Section VI: Schedule of Requirements",
  },
  tenant,
  activeProjectRefNo = "",
  activeProjectTitle = "",
  activeProcuringEntity = "",
  onSaveAndComplete,
  onClose,
}) => {
  const todayStr = new Date().toISOString().split("T")[0];
  const [isExporting, setIsExporting] = useState(false);

  // Adjustable Table Font Size State ('fine' = 9pt, 'xs' = 10pt, 'sm' = 11pt)
  const [fontSizeMode, setFontSizeMode] = useState<"fine" | "xs" | "sm">("xs");

  // Opportunity Finder Project List State
  const [oppProjects, setOppProjects] = useState<OpportunityProjectOption[]>(
    [],
  );
  const [selectedOppId, setSelectedOppId] = useState<string>("");

  // Document & Project Metadata State
  const [projectRefNo, setProjectRefNo] = useState(activeProjectRefNo);
  const [solicitationNumber, setSolicitationNumber] = useState("SOL-2026-001");
  const [projectTitle, setProjectTitle] = useState(activeProjectTitle);
  const [procuringEntity, setProcuringEntity] = useState(activeProcuringEntity);
  const [dateTimeSubmitted, setDateTimeSubmitted] = useState<string>(
    getNowDateTimeString(),
  );
  const projectScopeKey = selectedOppId || projectRefNo || activeProjectRefNo;

  // Company Details State
  const [companyName] = useState(
    tenant?.companyName || "Bidding Entity Corporate Name",
  );
  const [companyAddress] = useState(
    tenant?.address || "Metro Manila, Philippines",
  );
  const [signatoryName] = useState(
    tenant?.authorizedSignatory?.name || "Authorized Signatory Name",
  );
  const [signatoryTitle] = useState(
    tenant?.authorizedSignatory?.title || "President / General Manager",
  );

  // Items State (Shared & Mirrored with Framework Agreement Page 1)
  const [items, setItems] = useState<ScheduleItem[]>(BLANK_SECTION_VI_ITEMS);

  // Editable Services / Logistics Layer State (Tax Inclusive)
  const [servicesDescription, setServicesDescription] = useState<string>(
    DEFAULT_SERVICES_DESCRIPTION,
  );
  const [servicesPercentage, setServicesPercentage] = useState<number>(35);
  const [servicesCustomAmount, setServicesCustomAmount] = useState<string>("");
  // Values remembered while Labor is unchecked, so re-checking restores them
  const [laborPrev, setLaborPrev] = useState<{
    percentage: number;
    customAmount: string;
  }>({ percentage: 35, customAmount: "" });
  const laborOn = isLaborOn(servicesPercentage, servicesCustomAmount);

  // Approved POW / Quotation Auto-Input Link State
  const [linkedPowIdentifier, setLinkedPowIdentifier] = useState<string>("");
  const [linkedPowApprovedAt, setLinkedPowApprovedAt] = useState<string>("");
  const [linkedPowDocMode, setLinkedPowDocMode] = useState<string>("");
  const [syncBannerMessage, setSyncBannerMessage] = useState<string>("");

  // POW Import State
  const [showImportPowModal, setShowImportPowModal] = useState<boolean>(false);
  const [powSearchQuery, setPowSearchQuery] = useState<string>("");
  const [selectedPowForImport, setSelectedPowForImport] = useState<PowImportRecord | null>(null);
  const [powImportMode, setPowImportMode] = useState<"REPLACE" | "APPEND">("REPLACE");
  const [availablePows, setAvailablePows] = useState<PowImportRecord[]>([]);

  const openImportModal = () => {
    const tenantKey = tenant?.id || "default";
    const list = listPowsForImport(tenantKey);
    setAvailablePows(list);
    setPowSearchQuery("");
    if (linkedPowIdentifier) {
      const cleanLinked = linkedPowIdentifier.trim().toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
      const match = list.find((p) => {
        const trk = p.trackingNumber.trim().toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
        const ref = p.refNo.trim().toLowerCase();
        return trk === cleanLinked || ref === cleanLinked || p.scope.toLowerCase() === cleanLinked;
      });
      setSelectedPowForImport(match || list[0] || null);
    } else if (projectRefNo) {
      const match = list.find((p) => p.refNo === projectRefNo || p.scope === projectScopeKey);
      setSelectedPowForImport(match || list[0] || null);
    } else {
      setSelectedPowForImport(list[0] || null);
    }
    setShowImportPowModal(true);
  };

  const filteredAvailablePows = useMemo(() => {
    if (!powSearchQuery.trim()) return availablePows;
    const q = powSearchQuery.trim().toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
    return availablePows.filter((p) => {
      const trk = p.trackingNumber.toLowerCase().replace(/^(pow|rfq|quot)-?/i, "");
      const ref = p.refNo.toLowerCase();
      const title = p.title.toLowerCase();
      const scope = p.scope.toLowerCase();
      return (
        trk.includes(q) ||
        ref.includes(q) ||
        title.includes(q) ||
        scope.includes(q)
      );
    });
  }, [availablePows, powSearchQuery]);

  const handleConfirmImportPow = () => {
    if (!selectedPowForImport) return;

    const importedItems: ScheduleItem[] = selectedPowForImport.items.map((it, idx) => ({
      id: (idx + 1).toString(),
      description: it.description,
      quantity: it.quantity,
      unitAmount: it.unitAmount,
      total: it.total,
      delivered: it.delivered || "30 Calendar Days upon receipt of NTP",
    }));

    if (importedItems.length === 0) {
      alert("The selected Program of Work does not contain any deliverables.");
      return;
    }

    let finalItems: ScheduleItem[];
    if (powImportMode === "REPLACE" || items.length === 0) {
      finalItems = importedItems;
    } else {
      const offset = items.length;
      const renumbered = importedItems.map((it, idx) => ({
        ...it,
        id: (offset + idx + 1).toString(),
      }));
      finalItems = [...items, ...renumbered];
    }

    setItems(finalItems);
    setLinkedPowIdentifier(selectedPowForImport.trackingNumber);
    setLinkedPowDocMode(selectedPowForImport.docMode);
    setLinkedPowApprovedAt(
      selectedPowForImport.savedAt
        ? new Date(selectedPowForImport.savedAt).toLocaleDateString("en-PH")
        : "",
    );

    // Sync labor if present
    if (selectedPowForImport.laborService) {
      setServicesDescription(selectedPowForImport.laborService.description);
      setServicesPercentage(selectedPowForImport.laborService.percentage);
      setServicesCustomAmount(selectedPowForImport.laborService.customAmount);
    }

    // Persist immediately to active keys
    const tenantKey = tenant?.id || "default";
    const secViKeys = [
      projectScopeKey ? `bidocs_sec_vi_${tenantKey}_${projectScopeKey}` : "",
      selectedOppId ? `bidocs_sec_vi_${tenantKey}_${selectedOppId}` : "",
      projectRefNo ? `bidocs_sec_vi_${tenantKey}_${projectRefNo}` : "",
      `bidocs_sec_vi_${tenantKey}_${selectedPowForImport.trackingNumber}`,
    ].filter(Boolean);

    secViKeys.forEach((k) => {
      try {
        localStorage.setItem(k, JSON.stringify(finalItems));
      } catch (e) {}
    });

    if (selectedPowForImport.laborService) {
      const candidateServiceKeys = [
        projectScopeKey ? `bidocs_sec_vi_services_${tenantKey}_${projectScopeKey}` : "",
        selectedOppId ? `bidocs_sec_vi_services_${tenantKey}_${selectedOppId}` : "",
        projectRefNo ? `bidocs_sec_vi_services_${tenantKey}_${projectRefNo}` : "",
        `bidocs_sec_vi_services_${tenantKey}_${selectedPowForImport.trackingNumber}`,
      ].filter(Boolean);

      const svcPayload = {
        description: selectedPowForImport.laborService.description,
        percentage: selectedPowForImport.laborService.percentage,
        customAmount: selectedPowForImport.laborService.customAmount,
      };
      candidateServiceKeys.forEach((k) => {
        try {
          localStorage.setItem(k, JSON.stringify(svcPayload));
        } catch (e) {}
      });
    }

    const fmtTotal = computeGrandTotalMaterials(finalItems);
    setSyncBannerMessage(
      `✨ Auto-Input Successful! Imported ${importedItems.length} deliverable item(s) from ${
        selectedPowForImport.docMode === "QUOTATION" ? "Quotation" : "Program of Work"
      } [Tracking ID: ${selectedPowForImport.trackingNumber}]. Total Amount: ${fmtTotal}.`,
    );

    // Audit Log
    try {
      recordAuditLog({
        tenantId: tenantKey,
        actor: { name: tenant?.authorizedSignatory?.name || "Authorized Estimator" },
        action: "POW_IMPORT",
        entityType: "POW",
        entityId: selectedPowForImport.trackingNumber,
        entityName: `Section VI: ${projectTitle || projectRefNo || "Schedule of Requirements"}`,
        summary: `Imported ${importedItems.length} items from ${selectedPowForImport.docMode} [Tracking ID: ${selectedPowForImport.trackingNumber}] into Section VI. Total Amount: ${fmtTotal}.`,
        details: {
          trackingNumber: selectedPowForImport.trackingNumber,
          powTitle: selectedPowForImport.title,
          itemCount: importedItems.length,
          totalAmount: fmtTotal,
          projectRefNo,
        },
      });
    } catch (_) {}

    setShowImportPowModal(false);
  };

  // Load real saved opportunity projects from Opportunity Finder
  useEffect(() => {
    const list = getOpportunityProjects(tenant?.id);
    setOppProjects(list);
    if (activeProjectRefNo) {
      const match = list.find(
        (project) => project.refNo === activeProjectRefNo,
      );
      if (match) {
        setSelectedOppId(match.id);
        setProjectRefNo(match.refNo);
        setSolicitationNumber(match.solicitationNo || "SOL-2026-001");
        setProjectTitle(match.title);
        setProcuringEntity(match.procuringEntity);
        if (match.dateTimeSubmitted) {
          setDateTimeSubmitted(match.dateTimeSubmitted);
        }
        return;
      }
      setSelectedOppId("");
      setProjectRefNo(activeProjectRefNo);
      setSolicitationNumber("SOL-2026-001");
      setProjectTitle(activeProjectTitle || "Target Bidding Project");
      setProcuringEntity(activeProcuringEntity || "");
    } else if (list.length > 0) {
      const first = list[0];
      setSelectedOppId(first.id);
      setProjectRefNo(first.refNo);
      setSolicitationNumber(first.solicitationNo || "SOL-2026-001");
      setProjectTitle(first.title);
      setProcuringEntity(first.procuringEntity);
      if (first.dateTimeSubmitted) {
        setDateTimeSubmitted(first.dateTimeSubmitted);
      }
    } else {
      setSelectedOppId("");
      setProjectRefNo("");
      setSolicitationNumber("");
      setProjectTitle("");
      setProcuringEntity("");
    }
  }, [
    tenant?.id,
    activeProjectRefNo,
    activeProjectTitle,
    activeProcuringEntity,
  ]);

  const handleSelectProject = (oppIdOrRef: string) => {
    const found = oppProjects.find(
      (p) => p.id === oppIdOrRef || p.refNo === oppIdOrRef,
    );
    if (found) {
      setSelectedOppId(found.id);
      setProjectRefNo(found.refNo);
      setSolicitationNumber(found.solicitationNo || "SOL-2026-001");
      setProjectTitle(found.title);
      setProcuringEntity(found.procuringEntity);
      if (found.dateTimeSubmitted) {
        setDateTimeSubmitted(found.dateTimeSubmitted);
      }
    }
  };

  // Load shared Section VI data for current project (Strict Project Isolation)
  useEffect(() => {
    if (!projectScopeKey) {
      setItems([]);
      setServicesDescription(DEFAULT_SERVICES_DESCRIPTION);
      setServicesPercentage(35);
      setServicesCustomAmount("");
      return;
    }

    const tenantKey = tenant?.id || "default";
    const candidateKeys = [
      `bidocs_sec_vi_${tenantKey}_${projectScopeKey}`,
      selectedOppId ? `bidocs_sec_vi_${tenantKey}_${selectedOppId}` : "",
      projectRefNo ? `bidocs_sec_vi_${tenantKey}_${projectRefNo}` : "",
    ].filter(Boolean);

    let foundItems: ScheduleItem[] | null = null;
    for (const key of candidateKeys) {
      const saved = localStorage.getItem(key);
      if (saved !== null) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            // Respect stored array even if empty (user deleted all rows)
            foundItems = parsed;
            break;
          }
        } catch (e) {}
      }
    }
    setItems(foundItems !== null ? foundItems : BLANK_SECTION_VI_ITEMS);

    const candidateServiceKeys = [
      `bidocs_sec_vi_services_${tenantKey}_${projectScopeKey}`,
      selectedOppId
        ? `bidocs_sec_vi_services_${tenantKey}_${selectedOppId}`
        : "",
      projectRefNo ? `bidocs_sec_vi_services_${tenantKey}_${projectRefNo}` : "",
    ].filter(Boolean);

    let foundServices = false;
    for (const sKey of candidateServiceKeys) {
      const savedServices = localStorage.getItem(sKey);
      if (savedServices !== null) {
        try {
          const parsedSvc = JSON.parse(savedServices);
          if (parsedSvc) {
            setServicesDescription(
              parsedSvc.description || DEFAULT_SERVICES_DESCRIPTION,
            );
            setServicesPercentage(parsedSvc.percentage ?? 35);
            setServicesCustomAmount(parsedSvc.customAmount || "");
            setLaborPrev({
              percentage: parsedSvc.prevPercentage || 35,
              customAmount: parsedSvc.prevCustomAmount || "",
            });
            foundServices = true;
            break;
          }
        } catch (e) {}
      }
    }
    if (!foundServices) {
      setServicesDescription(DEFAULT_SERVICES_DESCRIPTION);
      setServicesPercentage(35);
      setServicesCustomAmount("");
      setLaborPrev({ percentage: 35, customAmount: "" });
      // Items exist but no labor record was ever saved: store what this screen shows (default labor line), so
      // Section VII, the Framework Agreement List and Form L read exactly the same labor as Section VI.
      if (foundItems && foundItems.length > 0) {
        try {
          const json = JSON.stringify(
            buildServicesRecord(foundItems, DEFAULT_SERVICES_DESCRIPTION, 35, ""),
          );
          new Set(candidateServiceKeys).forEach((k) => localStorage.setItem(k, json));
        } catch (_) {}
      }
    }

    // Check Approved POW/Quotation Registry for this Project Scope
    const regKey = `bidocs_approved_pow_rfq_registry_${tenantKey}`;
    try {
      const rawReg = localStorage.getItem(regKey);
      if (rawReg) {
        const list = JSON.parse(rawReg);
        if (Array.isArray(list)) {
          const match = list
            .slice()
            .reverse()
            .find(
              (entry: any) =>
                entry.approvalStatus === "APPROVED" &&
                ((entry.selectedOppId &&
                  entry.selectedOppId === selectedOppId) ||
                  (entry.projectRefNo &&
                    (entry.projectRefNo === projectRefNo ||
                      entry.projectRefNo === activeProjectRefNo)) ||
                  (entry.projectScopeKey &&
                    entry.projectScopeKey === projectScopeKey)),
            );
          if (match) {
            setLinkedPowIdentifier(match.trackingNumber || match.id);
            setLinkedPowApprovedAt(match.approvedAt || "");
            setLinkedPowDocMode(match.docMode || "POW");
          } else {
            setLinkedPowIdentifier("");
            setLinkedPowApprovedAt("");
            setLinkedPowDocMode("");
          }
        }
      }
    } catch (e) {
      console.error("[Section VI] Registry check error:", e);
    }
  }, [
    projectScopeKey,
    selectedOppId,
    projectRefNo,
    tenant?.id,
    activeProjectRefNo,
  ]);

  // Live Sync Listener from POW / RFQ Auto-Input
  useEffect(() => {
    const handleSyncEvent = (e: Event) => {
      const customEvent = e as CustomEvent;
      const detail = customEvent?.detail;
      if (!detail) return;

      const tenantKey = tenant?.id || "default";
      const candidateKeys = [
        projectScopeKey ? `bidocs_sec_vi_${tenantKey}_${projectScopeKey}` : "",
        selectedOppId ? `bidocs_sec_vi_${tenantKey}_${selectedOppId}` : "",
        projectRefNo ? `bidocs_sec_vi_${tenantKey}_${projectRefNo}` : "",
      ].filter(Boolean);

      for (const key of candidateKeys) {
        const saved = localStorage.getItem(key);
        if (saved !== null) {
          try {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              setItems(parsed);
              break;
            }
          } catch (err) {}
        }
      }

      const candidateServiceKeys = [
        projectScopeKey
          ? `bidocs_sec_vi_services_${tenantKey}_${projectScopeKey}`
          : "",
        selectedOppId
          ? `bidocs_sec_vi_services_${tenantKey}_${selectedOppId}`
          : "",
        projectRefNo
          ? `bidocs_sec_vi_services_${tenantKey}_${projectRefNo}`
          : "",
      ].filter(Boolean);

      for (const sKey of candidateServiceKeys) {
        const savedServices = localStorage.getItem(sKey);
        if (savedServices !== null) {
          try {
            const parsedSvc = JSON.parse(savedServices);
            if (parsedSvc) {
              setServicesDescription(
                parsedSvc.description || DEFAULT_SERVICES_DESCRIPTION,
              );
              setServicesPercentage(parsedSvc.percentage ?? 35);
              setServicesCustomAmount(parsedSvc.customAmount || "");
              setLaborPrev({
                percentage: parsedSvc.prevPercentage || 35,
                customAmount: parsedSvc.prevCustomAmount || "",
              });
              break;
            }
          } catch (err) {}
        }
      }

      if (detail.trackingNumber) {
        setLinkedPowIdentifier(detail.trackingNumber);
        setLinkedPowDocMode(detail.docMode || "POW");
        setSyncBannerMessage(
          `✨ Auto-Input Successful! Synchronized ${detail.itemCount || "all"} item(s) from Approved ${detail.docMode === "QUOTATION" ? "Quotation" : "Program of Work"} [${detail.trackingNumber}].`,
        );
      }
    };

    window.addEventListener("bidocs:section_vi_synced", handleSyncEvent);
    return () => {
      window.removeEventListener("bidocs:section_vi_synced", handleSyncEvent);
    };
  }, [projectScopeKey, selectedOppId, projectRefNo, tenant?.id]);

  const handleManualResyncFromPow = () => {
    const tenantKey = tenant?.id || "default";
    const candidateKeys = [
      projectScopeKey ? `bidocs_sec_vi_${tenantKey}_${projectScopeKey}` : "",
      selectedOppId ? `bidocs_sec_vi_${tenantKey}_${selectedOppId}` : "",
      projectRefNo ? `bidocs_sec_vi_${tenantKey}_${projectRefNo}` : "",
    ].filter(Boolean);

    let foundItems: ScheduleItem[] | null = null;
    for (const key of candidateKeys) {
      const saved = localStorage.getItem(key);
      if (saved !== null) {
        try {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            foundItems = parsed;
            break;
          }
        } catch (e) {}
      }
    }

    if (foundItems && foundItems.length > 0) {
      setItems(foundItems);
      setSyncBannerMessage(
        `✅ Successfully refreshed ${foundItems.length} deliverable items from approved ${linkedPowDocMode === "QUOTATION" ? "Quotation" : "Program of Work"} [${linkedPowIdentifier}].`,
      );
    }
  };

  const saveServicesData = (
    desc: string,
    pct: number,
    customAmt: string,
    prev: { percentage?: number; customAmount?: string } = laborPrev,
  ) => {
    setServicesDescription(desc);
    setServicesPercentage(pct);
    setServicesCustomAmount(customAmt);
    const tenantKey = tenant?.id || "default";
    const keys = new Set([
      projectScopeKey
        ? `bidocs_sec_vi_services_${tenantKey}_${projectScopeKey}`
        : "",
      selectedOppId
        ? `bidocs_sec_vi_services_${tenantKey}_${selectedOppId}`
        : "",
      projectRefNo ? `bidocs_sec_vi_services_${tenantKey}_${projectRefNo}` : "",
    ]);
    const json = JSON.stringify(
      buildServicesRecord(items, desc, pct, customAmt, prev),
    );
    keys.forEach((k) => {
      if (k) localStorage.setItem(k, json);
    });
  };

  /** Labor checkbox: unchecked removes the labor line (table + PDF); checked restores the previous values. */
  const handleToggleLabor = (on: boolean) => {
    if (on) {
      const hasPrev = laborPrev.percentage > 0 || !!laborPrev.customAmount;
      saveServicesData(
        servicesDescription,
        hasPrev ? laborPrev.percentage : 35,
        laborPrev.customAmount,
      );
    } else {
      const prev = {
        percentage: servicesPercentage,
        customAmount: servicesCustomAmount,
      };
      setLaborPrev(prev);
      saveServicesData(servicesDescription, 0, "", prev);
    }
  };

  const saveSharedItems = (newItems: ScheduleItem[]) => {
    setItems(newItems);
    const tenantKey = tenant?.id || "default";
    const keys = new Set([
      projectScopeKey ? `bidocs_sec_vi_${tenantKey}_${projectScopeKey}` : "",
      selectedOppId ? `bidocs_sec_vi_${tenantKey}_${selectedOppId}` : "",
      projectRefNo ? `bidocs_sec_vi_${tenantKey}_${projectRefNo}` : "",
    ]);
    const json = JSON.stringify(newItems);
    keys.forEach((k) => {
      if (k) localStorage.setItem(k, json);
    });

    // Automatically synchronize services computedAmount whenever material items change
    const svcJson = JSON.stringify(
      buildServicesRecord(
        newItems,
        servicesDescription,
        servicesPercentage,
        servicesCustomAmount,
        laborPrev,
      ),
    );
    const svcKeys = new Set([
      projectScopeKey
        ? `bidocs_sec_vi_services_${tenantKey}_${projectScopeKey}`
        : "",
      selectedOppId
        ? `bidocs_sec_vi_services_${tenantKey}_${selectedOppId}`
        : "",
      projectRefNo ? `bidocs_sec_vi_services_${tenantKey}_${projectRefNo}` : "",
    ]);
    svcKeys.forEach((k) => {
      if (k) localStorage.setItem(k, svcJson);
    });
  };

  const handleDeliveredChange = (index: number, newDelivered: string) => {
    let updated: ScheduleItem[];
    if (index === 0) {
      updated = items.map((it) => ({ ...it, delivered: newDelivered }));
    } else {
      updated = items.map((it, idx) =>
        idx === index ? { ...it, delivered: newDelivered } : it,
      );
    }
    saveSharedItems(updated);
  };

  const handleFieldChange = (
    index: number,
    field: keyof ScheduleItem,
    value: string,
  ) => {
    if (field === "delivered") {
      handleDeliveredChange(index, value);
    } else {
      const updated = items.map((it, idx) => {
        if (idx !== index) return it;
        const itemUpdated = { ...it, [field]: value };
        if (field === "unitAmount" || field === "quantity") {
          const computed = computeTotalAmount(
            itemUpdated.unitAmount,
            itemUpdated.quantity,
          );
          if (computed) {
            itemUpdated.total = computed;
          }
        }
        return itemUpdated;
      });
      saveSharedItems(updated);
    }
  };

  const handleAddItem = () => {
    const item1Delivered =
      items.length > 0 ? items[0].delivered : defaultDelivery;
    const newItem: ScheduleItem = {
      id: Date.now().toString(),
      description: "",
      quantity: "",
      unitAmount: "",
      total: "",
      delivered: item1Delivered,
    };
    saveSharedItems([...items, newItem]);
  };

  const handleRemoveItem = (index: number) => {
    const updated = items.filter((_, idx) => idx !== index);
    saveSharedItems(updated);
  };

  const handleClearAllItems = () => {
    if (
      window.confirm(
        "Are you sure you want to clear all item inputs for this project?",
      )
    ) {
      saveSharedItems([]);
    }
  };

  const handleSyncAllWithItem1 = () => {
    if (items.length === 0) return;
    const masterValue = items[0].delivered;
    saveSharedItems(items.map((it) => ({ ...it, delivered: masterValue })));
  };

  const handlePrint = () => {
    window.print();
  };

  const buildPdfData = () => {
    const servicesCost = laborOn
      ? getServicesCostAmount(items, servicesPercentage, servicesCustomAmount)
      : 0;
    return {
      companyName,
      companyAddress,
      projectTitle,
      projectRefNo,
      solicitationNo: solicitationNumber,
      procuringEntity,
      dateTimeSubmitted,
      signatoryName,
      signatoryTitle,
      items,
      servicesDescription: laborOn ? servicesDescription : undefined,
      servicesCost,
      grandTotal: getNumericGrandTotalMaterials(items) + servicesCost,
      totalMaterials: getNumericGrandTotalMaterials(items),
      totalQuantity: computeTotalQuantity(items),
    };
  };

  const handleExportPdf = async () => {
    setIsExporting(true);
    try {
      const fileName = `${projectRefNo || "SEC-VI"}_Section_VI_Schedule_of_Requirements_${todayStr}.pdf`;
      const pdfDataUrl = await generateSectionViVectorPdf(buildPdfData());
      const link = document.createElement("a");
      link.href = pdfDataUrl;
      link.setAttribute("download", fileName);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("PDF export error:", err);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportExcel = () => {
    const cleanProj = (projectRefNo || "PRJ").replace(/[^a-zA-Z0-9]/g, "_");
    const fileName = `${cleanProj}_Section_VI_Schedule_of_Requirements_${todayStr}.csv`;

    let csvContent = "\uFEFF";
    csvContent += `"SECTION VI. SCHEDULE OF REQUIREMENTS"\n`;
    csvContent += `"Company Name:","${companyName.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"Company Address:","${companyAddress.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"PhilGEPS / mGEPS Ref. No.:","${projectRefNo.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"Solicitation No.:","${solicitationNumber.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"Project Title:","${projectTitle.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"Procuring Entity:","${procuringEntity.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"\n`;
    csvContent += `"Submission Date & Time:","${formatDateTimeDisplay(dateTimeSubmitted)}"\n\n`;

    csvContent += `"Item Number","Description","Quantity","Unit Amount","Total","Delivered, Weeks/Months"\n`;

    items.forEach((it, idx) => {
      const itemNum = `"${idx + 1}"`;
      const desc = `"${(it.description || "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      const qty = `"${(it.quantity || "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      const unitAmt = `"${(it.unitAmount || "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      const tot = `"${(it.total || computeTotalAmount(it.unitAmount, it.quantity) || "").replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      const deliv = `"${(it.delivered || defaultDelivery).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
      csvContent += `${itemNum},${desc},${qty},${unitAmt},${tot},${deliv}\n`;
    });

    const totalQtyStr = computeTotalQuantity(items);
    const grandTotalStr = computeGrandTotalMaterials(items);
    const servicesCostStr = getServicesCostDisplay(
      items,
      servicesPercentage,
      servicesCustomAmount,
    );
    const overallGrandTotalStr = getGrandTotalWithServicesDisplay(
      items,
      servicesPercentage,
      servicesCustomAmount,
    );

    csvContent += `"","TOTAL MATERIALS:","${totalQtyStr}","","${grandTotalStr}",""\n`;
    if (laborOn) {
      csvContent += `"","${servicesDescription.replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}","1 Lot","","${servicesCostStr}",""\n`;
    }
    csvContent += `"","GRAND TOTAL REQUIREMENTS${laborOn ? " (MATERIALS + SERVICES)" : ""}:","","","${overallGrandTotalStr}",""\n`;

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSave = async () => {
    setIsExporting(true);
    try {
      const pdfDataUrl = await generateSectionViVectorPdf(buildPdfData());
      if (onSaveAndComplete) {
        onSaveAndComplete(
          pdfDataUrl,
          item.name,
          projectRefNo,
          projectTitle,
          selectedOppId,
        );
      }
    } catch (error) {
      console.error("Failed to generate Section VI PDF:", error);
      if (onSaveAndComplete) {
        onSaveAndComplete(
          undefined,
          item.name,
          projectRefNo,
          projectTitle,
          selectedOppId,
        );
      }
    } finally {
      setIsExporting(false);
    }
  };

  const totalCharactersInDoc = useMemo(() => {
    return items.reduce((sum, it) => sum + (it.description || "").length, 0);
  }, [items]);

  const autoTypographyClass = useMemo(() => {
    return getAutoFitTypographyClass(totalCharactersInDoc, items.length);
  }, [totalCharactersInDoc, items.length]);

  const getTableFontSizeClass = () => {
    if (fontSizeMode === "fine") return "text-[9.5px] leading-tight";
    if (fontSizeMode === "xs") return autoTypographyClass;
    return "text-xs leading-normal";
  };

  const { charsPerLine, lineHeightPx, basePaddingPx } = useMemo(() => {
    if (
      fontSizeMode === "fine" ||
      (fontSizeMode === "xs" &&
        (totalCharactersInDoc > 1800 || items.length > 14))
    ) {
      return { charsPerLine: 72, lineHeightPx: 14.5, basePaddingPx: 8 };
    }
    if (fontSizeMode === "sm") {
      return { charsPerLine: 56, lineHeightPx: 18, basePaddingPx: 10 };
    }
    if (
      fontSizeMode === "xs" &&
      (totalCharactersInDoc > 900 || items.length > 8)
    ) {
      return { charsPerLine: 68, lineHeightPx: 15.5, basePaddingPx: 8 };
    }
    return { charsPerLine: 64, lineHeightPx: 16.5, basePaddingPx: 8 };
  }, [fontSizeMode, totalCharactersInDoc, items.length]);

  // --- DYNAMIC AUTO-FIT PAGE-PACKING ENGINE ---
  // Calibrated for portrait Legal paper with greedy maximal page packing:
  // Maximally fills Page 1 before ever splitting into continuation pages.
  const pageChunks = useMemo<PageRow[][]>(() => {
    if (items.length === 0) return [[]];
    const indexedItems: PageRow[] = items.map((it, idx) => ({
      item: it,
      index: idx,
    }));
    return autoFitPageChunks(
      indexedItems,
      (row) => {
        const formatted = formatDescriptionText(row.item.description || "");
        return calculateRowHeight(
          formatted,
          charsPerLine,
          lineHeightPx,
          basePaddingPx,
          24,
        );
      },
      {
        orientation: "portrait",
        columnCharWidth: charsPerLine,
        headerHeightPx: 185,
        footerHeightPx: 320,
        runningFooterPx: 45,
        continuationTheadHeightPx: 32,
        safetyBufferPx: 30,
        strategy: "greedy",
      },
    );
  }, [items, charsPerLine, lineHeightPx, basePaddingPx]);

  const totalPages = pageChunks.length;

  const pagesList = pageChunks.map((chunk, pIdx) => (
    <div
      key={`sec-6-page-${pIdx}`}
      id={pIdx === 0 ? "section-vi-paper" : `section-vi-paper-p${pIdx + 1}`}
      className="single-page-paper print-document-sheet portrait bg-white text-black p-6 border-2 border-slate-900 shadow-2xl mx-auto rounded-none w-204 min-h-312 h-auto max-w-204 flex flex-col justify-between font-serif mb-8 box-border relative"
    >
      <div className="w-full">
        {/* COMPANY & PROJECT HEADER BLOCK (PAGE 1 ONLY) */}
        {pIdx === 0 ? (
          <div className="mb-2 pb-2 border-b-2 border-slate-900 font-serif">
            {/* Centered Company Name Header */}
            <div className="text-center pb-1.5 border-b border-slate-300">
              <h1 className="text-lg font-bold uppercase tracking-wider text-black font-serif">
                {companyName}
              </h1>
              {companyAddress && (
                <p className="text-xs text-slate-700 font-serif font-medium mt-0.5 uppercase tracking-wide">
                  {companyAddress}
                </p>
              )}
            </div>

            {/* 4-Field Project Information Grid */}
            <div className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs font-serif text-black">
              <div>
                <span className="font-bold">Project Name: </span>
                <span className="font-semibold text-slate-900">
                  {projectTitle || "N/A"}
                </span>
              </div>
              <div>
                <span className="font-bold">Project REF No.: </span>
                <span className="font-mono font-semibold text-blue-950">
                  {projectRefNo || "N/A"}
                </span>
                {linkedPowIdentifier && (
                  <span className="text-[10px] text-slate-600 font-mono ml-1.5 font-normal">
                    ({linkedPowDocMode === "QUOTATION" ? "RFQ" : "POW"} Ref:{" "}
                    {linkedPowIdentifier})
                  </span>
                )}
              </div>
              <div>
                <span className="font-bold">Procuring Entity: </span>
                <span className="text-slate-900">
                  {procuringEntity || "N/A"}
                </span>
              </div>
              <div>
                <span className="font-bold">Submission Date & Time: </span>
                <span className="font-mono font-semibold text-blue-950">
                  {formatDateTimeDisplay(dateTimeSubmitted)}
                </span>
              </div>
              <div>
                <span className="font-bold">Solicitation No.: </span>
                {!isExporting ? (
                  <input
                    type="text"
                    value={solicitationNumber}
                    onChange={(e) => setSolicitationNumber(e.target.value)}
                    placeholder="Solicitation No."
                    aria-label="Solicitation No."
                    className="print:hidden no-export bg-transparent outline-none font-mono font-semibold text-blue-950 border border-slate-200 hover:border-slate-400 focus:bg-amber-50/40 rounded px-1 w-44"
                  />
                ) : null}
                <span
                  className={`${!isExporting ? "hidden print:inline" : "inline"} font-mono font-semibold text-blue-950`}
                >
                  {solicitationNumber || "N/A"}
                </span>
              </div>
            </div>
          </div>
        ) : null}

        {/* FORM TITLE (PAGE 1 ONLY) */}
        {pIdx === 0 ? (
          <div className="mb-2 text-center">
            <h2 className="text-base font-bold uppercase tracking-wide text-black border-b border-black inline-block pb-0.5 font-serif">
              Section VI. Schedule of Requirements
            </h2>
            <p className="text-[11px] font-serif text-slate-700 italic mt-1 text-justify leading-snug">
              The delivery schedule expressed as weeks/months stipulates
              hereafter a delivery date which is the date of delivery to the
              project site.
            </p>
          </div>
        ) : null}

        {/* ITEMS TABLE */}
        <div className="w-full overflow-x-auto">
          <table className="w-full border-collapse border border-black text-xs font-serif table-fixed">
            <colgroup>
              <col className="w-[5%]" />
              <col className="w-[56%]" />
              <col className="w-[5%]" />
              <col className="w-[12%]" />
              <col className="w-[12%]" />
              <col className="w-[10%]" />
            </colgroup>
            {pIdx === 0 ? (
              <thead>
                <tr className="bg-slate-200 border-b border-black text-black font-bold text-center uppercase tracking-wider text-[10.5px]">
                  <th className="border border-black px-1 py-1.5 w-[5%]">
                    Item No.
                  </th>
                  <th className="border border-black px-2 py-1.5 text-left w-[56%]">
                    Description
                  </th>
                  <th className="border border-black px-1 py-1.5 w-[5%]">
                    Qty
                  </th>
                  <th className="border border-black px-1.5 py-1.5 w-[12%]">
                    Unit Cost
                  </th>
                  <th className="border border-black px-1.5 py-1.5 w-[12%]">
                    Total Cost
                  </th>
                  <th className="border border-black px-1.5 py-1.5 w-[10%] text-center">
                    Delivered in,
                  </th>
                </tr>
              </thead>
            ) : (
              <thead>
                <tr className="bg-slate-200 border-b border-black text-black font-bold text-center uppercase tracking-wider text-[10px]">
                  <th className="border border-black px-1 py-1 w-[5%]">
                    Item No.
                  </th>
                  <th className="border border-black px-2 py-1 text-left w-[56%]">
                    Description (Continuation)
                  </th>
                  <th className="border border-black px-1 py-1 w-[5%]">Qty</th>
                  <th className="border border-black px-1.5 py-1 w-[12%]">
                    Unit Cost
                  </th>
                  <th className="border border-black px-1.5 py-1 w-[12%]">
                    Total Cost
                  </th>
                  <th className="border border-black px-1.5 py-1 w-[10%] text-center">
                    Delivered
                  </th>
                </tr>
              </thead>
            )}
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="border border-black px-4 py-8 text-center font-serif text-slate-500 italic"
                  >
                    No items in this schedule for this project. Click "+ Add Row
                    Item" below to add an item.
                  </td>
                </tr>
              ) : (
                chunk.map(({ item: rowItem, index: itemIdx }) => (
                  <tr
                    key={rowItem.id}
                    className="border-b border-black hover:bg-amber-50/20 even:bg-slate-50/30 transition-colors"
                  >
                    {/* 1. Item # */}
                    <td className="border border-black px-1 py-1 text-center font-serif font-bold align-top text-slate-950">
                      <div className="flex items-center justify-center gap-1 pt-0.5">
                        <span className="font-bold text-xs">{itemIdx + 1}</span>
                        {!isExporting && (
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(itemIdx)}
                            className="text-red-400 hover:text-red-700 print:hidden no-export p-0.5 hover:bg-red-50 rounded"
                            title="Delete row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>

                    {/* 2. Description */}
                    <td className="border border-black px-2 py-1 font-serif align-top wrap-break-word">
                      {!isExporting ? (
                        <AutoResizeTextarea
                          value={rowItem.description}
                          onChange={(val) =>
                            handleFieldChange(itemIdx, "description", val)
                          }
                          placeholder="Enter detailed technical specification..."
                          className={`w-full bg-transparent outline-none font-serif text-black placeholder-slate-400 focus:bg-amber-50/40 print:hidden p-0.5 rounded border border-slate-200 hover:border-slate-400 font-normal leading-normal text-justify ${getTableFontSizeClass()}`}
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-slate-950 pt-0.5 whitespace-pre-wrap font-normal wrap-break-word leading-normal text-justify ${getTableFontSizeClass()}`}
                      >
                        {formatDescriptionText(rowItem.description)}
                      </div>
                    </td>

                    {/* 3. Quantity */}
                    <td className="border border-black px-1 py-1 font-serif text-center align-top">
                      {!isExporting ? (
                        <input
                          type="text"
                          value={rowItem.quantity}
                          onChange={(e) =>
                            handleFieldChange(
                              itemIdx,
                              "quantity",
                              e.target.value,
                            )
                          }
                          placeholder="Qty"
                          className={`w-full bg-transparent text-center outline-none font-serif text-black placeholder-slate-400 focus:bg-amber-50/40 print:hidden p-0.5 rounded border border-slate-200 hover:border-slate-400 ${getTableFontSizeClass()}`}
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-black text-center pt-0.5 font-normal wrap-break-word ${getTableFontSizeClass()}`}
                      >
                        {rowItem.quantity || ""}
                      </div>
                    </td>

                    {/* 4. Unit Amount */}
                    <td className="border border-black px-1.5 py-1 font-serif text-center align-top wrap-break-word">
                      {!isExporting ? (
                        <input
                          type="text"
                          value={rowItem.unitAmount}
                          onChange={(e) =>
                            handleFieldChange(
                              itemIdx,
                              "unitAmount",
                              e.target.value,
                            )
                          }
                          onBlur={(e) => {
                            const val = e.target.value.trim();
                            if (val) {
                              const clean = parseFloat(
                                val.replace(/[^0-9.]/g, ""),
                              );
                              if (!isNaN(clean)) {
                                handleFieldChange(
                                  itemIdx,
                                  "unitAmount",
                                  `PHP ${clean.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                                );
                              }
                            }
                          }}
                          placeholder="Unit Amount"
                          className={`w-full bg-transparent text-center outline-none font-serif text-black placeholder-slate-400 focus:bg-amber-50/40 print:hidden p-0.5 rounded border border-slate-200 hover:border-slate-400 ${getTableFontSizeClass()}`}
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-black text-center pt-0.5 font-normal wrap-break-word ${getTableFontSizeClass()}`}
                      >
                        <span className="print:hidden">
                          {!isExporting
                            ? rowItem.unitAmount || ""
                            : formatPaperAmount(rowItem.unitAmount)}
                        </span>
                        <span className="hidden print:inline">
                          {formatPaperAmount(rowItem.unitAmount)}
                        </span>
                      </div>
                    </td>

                    {/* 5. Total Amount */}
                    <td className="border border-black px-1.5 py-1 font-serif text-center align-top wrap-break-word">
                      {!isExporting ? (
                        <input
                          type="text"
                          value={
                            computeTotalAmount(
                              rowItem.unitAmount,
                              rowItem.quantity,
                            ) || rowItem.total
                          }
                          onChange={(e) =>
                            handleFieldChange(itemIdx, "total", e.target.value)
                          }
                          placeholder="Total Amount"
                          className={`w-full bg-transparent text-center outline-none font-serif text-black placeholder-slate-400 focus:bg-amber-50/40 print:hidden p-0.5 rounded border border-slate-200 hover:border-slate-400 font-semibold ${getTableFontSizeClass()}`}
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-black text-center pt-0.5 font-semibold wrap-break-word ${getTableFontSizeClass()}`}
                      >
                        <span className="print:hidden">
                          {!isExporting
                            ? computeTotalAmount(
                                rowItem.unitAmount,
                                rowItem.quantity,
                              ) ||
                              rowItem.total ||
                              ""
                            : formatPaperAmount(
                                computeTotalAmount(
                                  rowItem.unitAmount,
                                  rowItem.quantity,
                                ) || rowItem.total,
                              )}
                        </span>
                        <span className="hidden print:inline">
                          {formatPaperAmount(
                            computeTotalAmount(
                              rowItem.unitAmount,
                              rowItem.quantity,
                            ) || rowItem.total,
                          )}
                        </span>
                      </div>
                    </td>

                    {/* 6. Delivered, Weeks/Months */}
                    <td className="border border-black px-1.5 py-1 font-serif text-center align-top wrap-break-word bg-emerald-50/20">
                      {!isExporting ? (
                        <input
                          type="text"
                          value={rowItem.delivered || ""}
                          onChange={(e) =>
                            handleFieldChange(
                              itemIdx,
                              "delivered",
                              e.target.value,
                            )
                          }
                          placeholder="e.g. 30 Calendar Days"
                          className={`w-full bg-transparent text-center outline-none font-serif text-black placeholder-slate-400 focus:bg-amber-50/40 print:hidden p-0.5 rounded border border-slate-200 hover:border-slate-400 font-medium ${getTableFontSizeClass()}`}
                          title="Delivery Schedule (Editing Line 1 cascades to all rows)"
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-black text-center pt-0.5 font-medium wrap-break-word ${getTableFontSizeClass()}`}
                      >
                        {rowItem.delivered || defaultDelivery}
                      </div>
                    </td>
                  </tr>
                ))
              )}

              {/* Statutory *** NOTHING FOLLOWS *** Security Seal (Final Page after items) */}
              {pIdx === totalPages - 1 && (
                <tr className="border-b border-black text-center font-bold tracking-widest text-[10.5px] bg-slate-100/60 uppercase text-slate-800">
                  <td colSpan={6} className="py-1">
                    *** NOTHING FOLLOWS ***
                  </td>
                </tr>
              )}
            </tbody>

            {/* SUMMARY ROWS (TOTAL MATERIALS, SERVICES, GRAND TOTAL) ONLY ON FINAL PAGE */}
            {pIdx === totalPages - 1 && (
              <tfoot className="border-t-2 border-black font-serif font-bold bg-slate-100/90">
                {/* 1. Subtotal Materials Row */}
                <tr className="border-b border-black">
                  <td
                    colSpan={2}
                    className="border border-black px-3 py-1.5 font-serif text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        {!isExporting && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleAddItem}
                              className="no-export print:hidden inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-sans font-bold text-emerald-700 bg-emerald-100 hover:bg-emerald-200 border border-emerald-400 rounded shadow-xs transition-all cursor-pointer hover:scale-105 active:scale-95"
                              title="Add a new row item to the requirements table"
                            >
                              <Plus className="w-3.5 h-3.5 text-emerald-700" />
                              <span>Add Row Item</span>
                            </button>
                            {items.length > 0 && (
                              <button
                                type="button"
                                onClick={handleClearAllItems}
                                className="no-export print:hidden inline-flex items-center gap-1 px-2 py-0.5 text-xs font-sans font-semibold text-red-600 bg-red-50 hover:bg-red-100 border border-red-300 rounded shadow-xs transition-all cursor-pointer hover:scale-105 active:scale-95"
                                title="Clear all row items for this project"
                              >
                                <Trash2 className="w-3 h-3 text-red-600" />
                                <span>Clear Rows</span>
                              </button>
                            )}
                            <label
                              className="no-export print:hidden inline-flex items-center gap-1 px-2 py-0.5 text-xs font-sans font-semibold text-blue-700 bg-blue-50 border border-blue-300 rounded cursor-pointer select-none"
                              title="Check to include the Labor / services line; uncheck to remove it from the table and the PDF"
                            >
                              <input
                                type="checkbox"
                                checked={laborOn}
                                onChange={(e) =>
                                  handleToggleLabor(e.target.checked)
                                }
                                aria-label="Labor"
                                className="cursor-pointer"
                              />
                              <span>Labor</span>
                            </label>
                          </div>
                        )}
                      </div>
                      <span className="uppercase tracking-wider text-black font-bold font-serif text-xs">
                        TOTAL MATERIALS:
                      </span>
                    </div>
                  </td>
                  <td className="border border-black px-1 py-1.5 text-center font-bold text-black text-xs font-mono wrap-break-word bg-amber-50/70">
                    {computeTotalQuantity(items)}
                  </td>
                  <td className="border border-black px-1.5 py-1.5 text-center text-xs font-serif text-slate-500">
                    —
                  </td>
                  <td className="border border-black px-1.5 py-1.5 text-center font-bold text-black text-xs font-mono wrap-break-word bg-amber-50/90">
                    <span className="print:hidden">
                      {!isExporting
                        ? computeGrandTotalMaterials(items)
                        : formatPaperAmount(computeGrandTotalMaterials(items))}
                    </span>
                    <span className="hidden print:inline">
                      {formatPaperAmount(computeGrandTotalMaterials(items))}
                    </span>
                  </td>
                  <td className="border border-black px-1.5 py-1.5 text-center text-xs font-serif text-slate-500">
                    —
                  </td>
                </tr>

                {/* 2. Services & Logistics Layer Row (Only shown when percentage or custom amount is active) */}
                {laborOn && (
                  <tr className="border-b border-black bg-blue-50/40">
                    <td className="border border-black px-1 py-1 text-center font-serif font-bold text-xs text-slate-950 align-middle">
                      {items.length + 1}
                    </td>
                    <td className="border border-black px-2.5 py-1 text-left font-serif text-xs text-black align-middle">
                      {!isExporting ? (
                        <input
                          type="text"
                          value={servicesDescription}
                          onChange={(e) =>
                            saveServicesData(
                              e.target.value,
                              servicesPercentage,
                              servicesCustomAmount,
                            )
                          }
                          className="w-full bg-transparent outline-none font-serif text-black text-xs focus:bg-amber-50/40 p-0.5 rounded border border-slate-300 print:hidden font-medium"
                          placeholder="Logistics, Installation, Testing & Commissioning Services"
                        />
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-serif text-black text-xs font-medium`}
                      >
                        {formatDescriptionText(servicesDescription) ||
                          "Logistics, Installation, Testing & Commissioning Services"}
                      </div>
                    </td>
                    <td className="border border-black px-1 py-1 text-center font-serif text-xs text-black font-bold align-middle">
                      1 Lot
                    </td>
                    <td className="border border-black px-1.5 py-1 text-center text-xs font-serif text-slate-500 align-middle">
                      —
                    </td>
                    <td className="border border-black px-1.5 py-1 text-center font-bold text-blue-950 text-xs font-mono wrap-break-word bg-blue-50/80 align-middle">
                      {!isExporting ? (
                        <div className="flex flex-col items-center gap-0.5 print:hidden no-export">
                          <input
                            type="text"
                            value={
                              servicesCustomAmount ||
                              (servicesPercentage
                                ? `${servicesPercentage}%`
                                : "")
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val.includes("%")) {
                                const num = parseFloat(val.replace("%", ""));
                                saveServicesData(
                                  servicesDescription,
                                  !isNaN(num) ? num : 35,
                                  "",
                                );
                              } else {
                                saveServicesData(
                                  servicesDescription,
                                  servicesPercentage,
                                  val,
                                );
                              }
                            }}
                            className="w-full bg-transparent text-center outline-none font-mono text-xs text-blue-950 font-bold p-0.5 border border-slate-300 rounded hover:border-slate-500"
                            title="Enter percentage (e.g. 35%) or custom amount"
                          />
                          <span className="text-[9px] text-slate-600 font-mono font-semibold">
                            {getServicesCostDisplay(
                              items,
                              servicesPercentage,
                              servicesCustomAmount,
                            )}
                          </span>
                        </div>
                      ) : null}
                      <div
                        className={`${!isExporting ? "hidden print:block" : "block"} font-mono text-blue-950 text-xs font-bold`}
                      >
                        <span className="print:hidden">
                          {!isExporting
                            ? getServicesCostDisplay(
                                items,
                                servicesPercentage,
                                servicesCustomAmount,
                              )
                            : formatPaperAmount(
                                getServicesCostDisplay(
                                  items,
                                  servicesPercentage,
                                  servicesCustomAmount,
                                ),
                              )}
                        </span>
                        <span className="hidden print:inline">
                          {formatPaperAmount(
                            getServicesCostDisplay(
                              items,
                              servicesPercentage,
                              servicesCustomAmount,
                            ),
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="border border-black px-1.5 py-1 text-center text-xs font-serif text-slate-500 align-middle">
                      —
                    </td>
                  </tr>
                )}

                {/* 3. Grand Total Requirements Row */}
                <tr className="border-b-2 border-black bg-amber-100/90 text-black">
                  <td
                    colSpan={2}
                    className="border border-black px-3 py-2 text-right uppercase tracking-wider text-black font-bold font-serif text-xs"
                  >
                    {laborOn
                      ? "GRAND TOTAL REQUIREMENTS (MATERIALS + SERVICES):"
                      : "GRAND TOTAL REQUIREMENTS:"}
                  </td>
                  <td className="border border-black px-1 py-2 text-center text-xs font-serif text-slate-600">
                    —
                  </td>
                  <td className="border border-black px-1.5 py-2 text-center text-xs font-serif text-slate-600">
                    —
                  </td>
                  <td className="border border-black px-1.5 py-2 text-center font-extrabold text-black text-sm font-mono wrap-break-word bg-amber-200">
                    <span className="print:hidden">
                      {!isExporting
                        ? getGrandTotalWithServicesDisplay(
                            items,
                            servicesPercentage,
                            servicesCustomAmount,
                          )
                        : formatPaperAmount(
                            getGrandTotalWithServicesDisplay(
                              items,
                              servicesPercentage,
                              servicesCustomAmount,
                            ),
                          )}
                    </span>
                    <span className="hidden print:inline">
                      {formatPaperAmount(
                        getGrandTotalWithServicesDisplay(
                          items,
                          servicesPercentage,
                          servicesCustomAmount,
                        ),
                      )}
                    </span>
                  </td>
                  <td className="border border-black px-1.5 py-2 text-center text-xs font-serif text-slate-600">
                    —
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* Document Footer: Signatory Block (Final Page Only) + Running Page Footer on EVERY Page */}
      <div className="w-full shrink-0 mt-auto">
        {/* Signatory Block & GPPB QR Code (Final Page Only) */}
        {pIdx === totalPages - 1 && (
          <div className="mt-2.5 pt-2 border-t border-slate-300 font-serif text-xs mb-1.5 shrink-0">
            <p className="font-bold text-black uppercase text-[10px] mb-1 tracking-wide">
              I hereby certify to comply and deliver all the above requirements:
            </p>
            <div className="flex items-end justify-between signatory-block">
              <div>
                <p className="font-bold text-black uppercase text-[10.5px] tracking-wide">
                  {companyName}
                </p>
                <div className="mt-4 border-b border-black w-60"></div>
                <p className="font-bold text-black mt-1 uppercase text-[11px] tracking-wider">
                  {signatoryName || "AUTHORIZED REPRESENTATIVE"}
                </p>
                <p className="text-slate-700 text-[9.5px] font-medium">
                  {signatoryTitle || "Designation / Authorized Signatory"}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  ));

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto print:p-0 print:bg-white print:static">
      <style>{`
        @media print {
          @page {
            size: 8.5in 13in portrait;
            margin: 0;
          }
          * {
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          header, nav, aside, button, .print\\:hidden, .no-print, .no-export, .sticky {
            display: none !important;
          }
          html, body, #root, .fixed, .backdrop-blur-md, .bg-slate-900, .bg-slate-950 {
            position: static !important;
            background: #ffffff !important;
            color: #000000 !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            height: auto !important;
            overflow: visible !important;
            border: none !important;
            box-shadow: none !important;
          }
          .single-page-paper {
            display: flex !important;
            flex-direction: column !important;
            justify-content: space-between !important;
            position: relative !important;
            width: 8.5in !important;
            max-width: 8.5in !important;
            height: 13in !important;
            max-height: 13in !important;
            min-height: 13in !important;
            margin: 0 !important;
            padding: 0.4in 0.45in !important;
            border: none !important;
            box-shadow: none !important;
            background: #ffffff !important;
            color: #000000 !important;
            overflow: hidden !important;
            box-sizing: border-box !important;
            page-break-after: always !important;
            break-after: page !important;
          }
          .single-page-paper:last-child {
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}</style>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-7xl overflow-hidden shadow-2xl animate-scaleIn my-auto max-h-[96vh] flex flex-col print:border-none print:shadow-none print:max-h-none print:bg-white">
        {/* Top Controls Header Bar */}
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-900/95 sticky top-0 z-20 shrink-0 print:hidden no-export">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-400 border border-blue-500/20 shrink-0">
              <FileSignature className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span>Section VI. Schedule of Requirements</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold uppercase">
                  Legal Portrait Form (8.5" × 13")
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate max-w-xl">
                Automatic Item Numbering • Unit Amount & Total Auto-calc •
                Master Delivery Sync
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openImportModal}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 transition shadow-md flex items-center gap-1.5 border border-indigo-400/40 cursor-pointer"
              title="Import deliverables and total amount from a Program of Work by Tracking ID Number"
            >
              <FolderInput className="w-3.5 h-3.5 text-blue-200" />
              <span>Import Program of Work</span>
            </button>
            <button
              onClick={handleExportExcel}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 transition shadow flex items-center gap-1.5 border border-emerald-500/40 cursor-pointer"
              title="Export table data directly to Microsoft Excel CSV"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export to Excel</span>
            </button>
            <button
              onClick={handleExportPdf}
              disabled={isExporting}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 transition shadow flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExporting ? "Exporting PDF..." : "Export to PDF"}</span>
            </button>
            <button
              onClick={handlePrint}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 transition shadow flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Pages</span>
            </button>
            {onClose && (
              <button
                onClick={onClose}
                className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Container */}
        <div className="p-4 overflow-y-auto flex-1 bg-slate-950 space-y-4 print:p-0 print:bg-white">
          {/* Interactive Screen Controls */}
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3 print:hidden no-export">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex-1 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-blue-300 font-mono text-xs font-bold flex items-center gap-1.5">
                    <Building2 className="w-4 h-4 text-blue-400" />
                    <span>Target Bidding Project:</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={openImportModal}
                      className="px-2.5 py-1 rounded-lg bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-[11px] flex items-center gap-1.5 shadow transition cursor-pointer"
                      title="Import deliverables and total amount from Program of Work by Tracking ID Number"
                    >
                      <FolderInput className="w-3.5 h-3.5 text-blue-200" />
                      <span>Import POW by Tracking ID</span>
                    </button>
                    {linkedPowIdentifier && (
                      <span className="text-[10px] text-blue-300 font-bold font-mono flex items-center gap-1 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/30">
                        <Link2 className="w-3 h-3 text-blue-400" />
                        <span>
                          {linkedPowDocMode === "QUOTATION"
                            ? "Quotation"
                            : "POW"}
                          : {linkedPowIdentifier}
                        </span>
                      </span>
                    )}
                    {projectRefNo && (
                      <span className="text-[10px] text-emerald-400 font-bold font-mono flex items-center gap-1 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/30">
                        <Lock className="w-3 h-3 text-emerald-400" />
                        <span>Strict Isolation Active ({projectRefNo})</span>
                      </span>
                    )}
                  </div>
                </div>
                <select
                  value={selectedOppId || projectRefNo}
                  onChange={(e) => handleSelectProject(e.target.value)}
                  className="w-full bg-slate-950 border border-blue-500/60 rounded-xl px-3.5 py-2.5 text-white font-mono text-xs font-bold focus:outline-none focus:border-blue-400 shadow-inner cursor-pointer"
                >
                  {oppProjects.length === 0 ? (
                    <option value="">
                      -- No Saved Projects in Opportunity Finder --
                    </option>
                  ) : (
                    <>
                      <option value="">
                        -- Select Active Bidding Opportunity / Project --
                      </option>
                      {oppProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          [{p.refNo}] {p.title} — {p.procuringEntity} ({p.abc})
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-4 sm:pt-0 shrink-0">
                <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-mono">
                  <span className="text-slate-400 px-1.5 flex items-center gap-1 text-[11px]">
                    <Type className="w-3.5 h-3.5 text-blue-400" /> Font Size:
                  </span>
                  <button
                    type="button"
                    onClick={() => setFontSizeMode("fine")}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition ${
                      fontSizeMode === "fine"
                        ? "bg-blue-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    9pt
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontSizeMode("xs")}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition ${
                      fontSizeMode === "xs"
                        ? "bg-blue-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    10pt
                  </button>
                  <button
                    type="button"
                    onClick={() => setFontSizeMode("sm")}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold transition ${
                      fontSizeMode === "sm"
                        ? "bg-blue-600 text-white"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    11pt
                  </button>
                </div>

                <button
                  onClick={handleAddItem}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 flex items-center gap-1.5 transition"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Row Item</span>
                </button>
                <button
                  onClick={handleSyncAllWithItem1}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 flex items-center gap-1.5 transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Sync Item 1 Delivery to All</span>
                </button>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-300 text-[11px] flex items-center gap-2">
              <Sparkles className="w-4 h-4 shrink-0 text-purple-400" />
              <span>
                <strong>100% Identical & Mirrored Sync:</strong> Entering
                Quantity and Unit Amount automatically calculates Total cost.
                Automatically synced with Page 1 of Framework Agreement List.
              </span>
            </div>

            {/* Auto-Input / Sync Notification Banner */}
            {syncBannerMessage && (
              <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-300 text-xs flex items-center justify-between shadow">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-semibold">{syncBannerMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSyncBannerMessage("")}
                  className="p-1 text-emerald-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Linked Approved POW / RFQ Card */}
            {linkedPowIdentifier && !syncBannerMessage && (
              <div className="p-3 rounded-xl bg-blue-950/40 border border-blue-500/30 text-blue-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-blue-400 shrink-0" />
                  <span>
                    <strong>
                      Auto-Inputted from Approved{" "}
                      {linkedPowDocMode === "QUOTATION"
                        ? "Quotation (RFQ)"
                        : "Program of Work (POW)"}
                      :
                    </strong>{" "}
                    <span className="font-mono font-bold text-blue-300">
                      [{linkedPowIdentifier}]
                    </span>
                    {linkedPowApprovedAt && (
                      <span className="text-slate-400 ml-1.5 font-mono text-[11px]">
                        ({linkedPowApprovedAt})
                      </span>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleManualResyncFromPow}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-[11px] flex items-center gap-1.5 cursor-pointer transition shadow shrink-0 self-start sm:self-auto"
                  title="Re-synchronize items from approved POW or Quotation"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Re-sync Deliverables</span>
                </button>
              </div>
            )}
          </div>

          {/* OFFICIAL PRINTABLE PAPER DOCUMENT SHEETS */}
          <div id="section-vi-pages-container" className="space-y-6">
            {pagesList}
          </div>
        </div>

        {/* Bottom Modal Actions */}
        <div className="p-4 border-t border-slate-800 flex items-center justify-between bg-slate-900 shrink-0 print:hidden no-export">
          <div className="text-xs text-slate-400 font-mono flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>
              Class A Technical Exhibit — Legal Portrait Standard (8.5" × 13")
            </span>
          </div>

          <div className="flex items-center gap-3">
            {onClose && (
              <button
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-slate-800 transition"
              >
                Cancel
              </button>
            )}
            <button
              onClick={handleSave}
              disabled={isExporting}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 transition shadow-lg flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {isExporting ? "Saving PDF..." : "Save & Complete Section VI"}
              </span>
            </button>
          </div>
        </div>

        {/* 📥 IMPORT PROGRAM OF WORK (POW) BY TRACKING ID MODAL */}
        {showImportPowModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 print:hidden">
            <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
              {/* Modal Header */}
              <div className="px-5 py-4 bg-linear-to-r from-slate-950 via-blue-950/40 to-slate-950 border-b border-slate-800 flex items-start sm:items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 shrink-0 rounded-xl bg-blue-600/20 border border-blue-500/40 text-blue-400 flex items-center justify-center font-bold">
                    <FolderInput className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <span>Import Program of Work (POW) into Section VI</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 font-semibold">
                        Auto-Fill Deliverables &amp; Total
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Search by Tracking ID Number or select an existing POW to automatically input all deliverable items and calculate the total amount.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowImportPowModal(false)}
                  className="p-1.5 shrink-0 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 overflow-y-auto space-y-4 flex-1 text-xs">
                {/* Search Bar */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-blue-400" />
                    <span>Search by Tracking ID Number or Project Reference</span>
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={powSearchQuery}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPowSearchQuery(val);
                        if (val.trim()) {
                          const direct = findPowByTrackingId(tenant?.id || "default", val, localStorage);
                          if (direct) setSelectedPowForImport(direct);
                        }
                      }}
                      placeholder="e.g. 2026-11-19-0134-ABCD, POW-..., or project name..."
                      className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                    />
                  </div>
                </div>

                {/* Grid: Available POWs list (left) + Selected POW details & preview (right) */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  {/* Available POW list */}
                  <div className="lg:col-span-5 space-y-2">
                    <div className="flex items-center justify-between text-slate-400 font-mono text-[11px]">
                      <span className="font-bold uppercase tracking-wider">Available Documents ({filteredAvailablePows.length})</span>
                      <span>Click to Select</span>
                    </div>

                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1 border border-slate-800 rounded-xl p-2 bg-slate-950/40">
                      {filteredAvailablePows.length === 0 ? (
                        <div className="py-8 text-center text-slate-500 space-y-2">
                          <FolderInput className="w-8 h-8 mx-auto text-slate-600" />
                          <p className="text-xs">No Program of Work matching search.</p>
                          <p className="text-[11px] text-slate-600">Ensure a POW is saved or try another Tracking ID number.</p>
                        </div>
                      ) : (
                        filteredAvailablePows.map((pow) => {
                          const isSelected = selectedPowForImport?.key === pow.key;
                          const fmtTotal = `PHP ${pow.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                          return (
                            <div
                              key={pow.key}
                              onClick={() => setSelectedPowForImport(pow)}
                              className={`p-3 rounded-xl border cursor-pointer transition flex flex-col gap-1.5 ${
                                isSelected
                                  ? "bg-blue-950/60 border-blue-500/80 shadow-md shadow-blue-500/10 ring-1 ring-blue-500/40"
                                  : "bg-slate-900/70 border-slate-800 hover:border-slate-700 hover:bg-slate-900"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-blue-500/10 text-blue-300 border border-blue-500/20 font-bold truncate">
                                  ID: {pow.trackingNumber}
                                </span>
                                <span className="text-[10px] font-mono text-emerald-400 font-bold shrink-0">
                                  {fmtTotal}
                                </span>
                              </div>

                              <p className="text-xs font-semibold text-white line-clamp-1">
                                {pow.title}
                              </p>

                              <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono pt-1 border-t border-slate-800/60">
                                <span>{pow.refNo ? `Ref: ${pow.refNo}` : pow.docMode}</span>
                                <span className="text-amber-400 font-bold">{pow.itemCount} Deliverables</span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Selected POW Preview (right) */}
                  <div className="lg:col-span-7 space-y-3">
                    {selectedPowForImport ? (
                      <div className="space-y-3">
                        {/* Summary Card */}
                        <div className="p-3.5 rounded-xl bg-blue-950/30 border border-blue-500/40 space-y-2">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className="text-[10px] font-bold font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 uppercase">
                              Selected {selectedPowForImport.docMode}
                            </span>
                            <span className="text-xs font-mono font-bold text-blue-300">
                              Tracking ID: {selectedPowForImport.trackingNumber}
                            </span>
                          </div>

                          <div>
                            <h4 className="text-sm font-bold text-white">{selectedPowForImport.title}</h4>
                            {selectedPowForImport.refNo && (
                              <p className="text-[11px] text-slate-400 font-mono">Project Ref: {selectedPowForImport.refNo}</p>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-blue-500/20 text-xs font-mono">
                            <div>
                              <span className="text-slate-400 text-[10px] block">Total Deliverables</span>
                              <span className="text-white font-bold">{selectedPowForImport.items.length} Items</span>
                            </div>
                            <div>
                              <span className="text-slate-400 text-[10px] block">Total Amount</span>
                              <span className="text-emerald-400 font-bold text-sm">
                                PHP {selectedPowForImport.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Items Preview Table */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider block">
                            Deliverable Items to Auto-Input ({selectedPowForImport.items.length})
                          </span>
                          <div className="max-h-44 overflow-y-auto border border-slate-800 rounded-xl bg-slate-950">
                            <table className="w-full text-left text-[11px]">
                              <thead className="bg-slate-900 border-b border-slate-800 text-[10px] font-mono text-slate-400 uppercase sticky top-0">
                                <tr>
                                  <th className="p-2 w-10">#</th>
                                  <th className="p-2">Description</th>
                                  <th className="p-2 w-20">Qty</th>
                                  <th className="p-2 w-28 text-right">Unit Price</th>
                                  <th className="p-2 w-28 text-right">Total</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/60 font-mono">
                                {selectedPowForImport.items.map((it, idx) => (
                                  <tr key={idx} className="hover:bg-slate-900/40">
                                    <td className="p-2 text-slate-500">{it.id || idx + 1}</td>
                                    <td className="p-2 font-sans font-medium text-slate-200 truncate max-w-44" title={it.description}>
                                      {it.description}
                                    </td>
                                    <td className="p-2 text-blue-300">{it.quantity}</td>
                                    <td className="p-2 text-right text-slate-400">{it.unitAmount}</td>
                                    <td className="p-2 text-right text-emerald-400 font-bold">{it.total}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        {/* Import Mode Options */}
                        <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
                          <span className="text-slate-400 font-medium">Import Mode:</span>
                          <div className="flex items-center gap-4">
                            <label className="flex items-center gap-1.5 cursor-pointer text-slate-200">
                              <input
                                type="radio"
                                name="powImportMode"
                                checked={powImportMode === "REPLACE"}
                                onChange={() => setPowImportMode("REPLACE")}
                                className="text-blue-600 focus:ring-blue-500"
                              />
                              <span>Replace current items ({selectedPowForImport.items.length} items)</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer text-slate-400 hover:text-slate-200">
                              <input
                                type="radio"
                                name="powImportMode"
                                checked={powImportMode === "APPEND"}
                                onChange={() => setPowImportMode("APPEND")}
                                className="text-blue-600 focus:ring-blue-500"
                              />
                              <span>Append to existing</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-8 rounded-xl border border-dashed border-slate-800 text-center text-slate-500 space-y-2">
                        <FolderInput className="w-8 h-8 mx-auto text-slate-600" />
                        <p className="text-xs font-semibold">Select a Program of Work on the left</p>
                        <p className="text-[11px] text-slate-600">Or type a Tracking ID Number in the search box above to view and import items.</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3.5 bg-slate-950 border-t border-slate-800 flex items-center justify-between shrink-0">
                <button
                  type="button"
                  onClick={() => setShowImportPowModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white transition cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleConfirmImportPow}
                  disabled={!selectedPowForImport || selectedPowForImport.items.length === 0}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 shadow-lg shadow-blue-600/30 cursor-pointer transition"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {selectedPowForImport
                      ? `Import All Items & Set Total Amount (${selectedPowForImport.items.length} Items) ➔`
                      : "Select a POW to Import"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SectionViScheduleOfRequirements;
