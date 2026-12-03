import React, { useState, useEffect, useMemo, useRef } from "react";
import { prepareUpload } from '../../../utils/fileCompression';
import {
  Tenant,
  PhilGEPSOpportunity,
  ProcurementType,
  isApproverRole,
  isAmoOrPresidentRole,
  getRoleDisplayName,
} from "../../../types";
import { useAuth } from "../../../context/AuthContext";
import html2canvas from "html2canvas";
import {
  getDocumentApproval,
  saveDocumentApproval,
  DocumentApprovalRecord,
} from "../../../utils/opportunityProjects";
import {
  savePdfData,
  loadPdfData,
  deletePdfData,
} from "../../../utils/vaultIndexedDB";
import {
  buildMergedThreeLayerPdfDataUrl,
  ExportDocumentUnit,
} from "../../../utils/pdfExportEngine";
import { numberToWords } from "../../../utils/numberToWords";
import {
  applyAutoRates,
  autoRateFields,
  computeRowPricing,
  migrateLegacyItems,
  describeRates,
  ocmTierFor,
  resolveRates,
  shouldShowApprovalWorkflow,
  summarizePricing,
  summaryLineText,
  type PricingOptions,
} from "../../../utils/powPricing";
import { POW_LEGEND, legendExample } from "../../../utils/powLegend";
import { createBlankPowState, isPowDocEmpty } from "../../../utils/powBlankState";
import { MODE_LABEL, resolveAbc, powFileName, type AbcMode } from "../../../utils/powDocs";
import {
  NO_DISCOUNT,
  allocateDiscount,
  discountLabel,
  normalizeDiscount,
  normalizeExcluded,
  type DiscountSpec,
  type ExcludableLine,
} from "../../../utils/powPricing";
import {
  AbcField,
  DiscountField,
  LogoField,
  PrintedLogo,
  PrintedSignature,
  RefNoField,
  SignatureField,
  TaxesPanel,
  effectiveLogo,
} from "./PowDocExtras";
import {
  DEFAULT_LABOR_DESCRIPTION,
  LABOR_PCT_PRESETS,
  PRESET_LABOR_DESCRIPTIONS,
  computeLaborLine,
  laborBaseAmount,
  normalizeLabor,
  type PowLabor,
} from "../../../utils/powLabor";
import {
  bytesToDataUrl,
  canvasToFullPagePdf,
  collectBreakYs,
  downloadWordDoc,
  safeFileStem,
  triggerDownload,
} from "../../../utils/powExport";
import VaultErrorBoundary from "../../common/VaultErrorBoundary";
import { FolderOpen } from "lucide-react";
import PowDashboard from "./PowDashboard";
import PowSimpleDoc from "./PowSimpleDoc";
import PowWatermarkControl from "./PowWatermarkControl";
import { buildWatermarkLines, normalizeWatermark, DEFAULT_WATERMARK, type WatermarkSettings, type WatermarkSpec } from "../../../utils/powWatermark";
import PowAttachments, { MAX_ATTACHMENT_BYTES, normalizeAttachments, type PowAttachment } from "./PowAttachments";
import {
  auditPowEvent,
  generateAutoRefNo,
  generateTrackingId,
  createBlankPow,
  createSimpleDocFromSource,
  deleteSavedPow,
  duplicateSavedPow,
  listSavedPows,
  softDeleteSavedPow,
  type PowDocumentMode,
  type SavedPowSummary,
} from "../../../utils/powRegistry";
import { recordDebouncedAudit } from "../../../utils/auditStore";
import { consumeOpenPowTarget } from "../../../utils/bidocsAiDocuments";
import ApprovalGateModal from "../../common/ApprovalGateModal";
import {
  X,
  Download,
  Plus,
  Trash2,
  FileCheck,
  CheckCircle2,
  Building2,
  FileSpreadsheet,
  DollarSign,
  Briefcase,
  Sparkles,
  Layers,
  Calculator,
  Eye,
  FileText,
  ShieldCheck,
  Tag,
  Receipt,
  UserCheck,
  Truck,
  RefreshCw,
  RotateCcw,
  ChevronDown,
  ArrowRight,
  Lock,
} from "lucide-react";

export type { PowDocumentMode };
export type TaxType = "VATABLE" | "NON_VAT";
export type ProjectTaxCategory = "GOODS" | "INFRA";

export interface TaxCalculationResult {
  isVatable: boolean;
  isInfra: boolean;
  grossAmount: number;
  netBase: number;
  outputVat12: number;
  finalVatRate: number; // 5% or 0%
  finalVat5: number;
  ewtRate: number; // 1% for Goods, 2% for Infra
  ewtAmount: number;
  retentionRate: number; // Statutory retention (standard: 0% - 5%, RA 9184 & RA 12009)
  retentionAmount: number;
  totalDeductions: number;
  netPayable: number;
}

/**
 * Computes statutory Philippine Government taxes & deductions under BIR & RA 9184 / RA 12009:
 * - When VATable: Net base = Direct Cost / 1.12; 5% Final Withholding VAT applies.
 * - When Non-VAT: Net base = Direct Cost; 0% VAT applies.
 * - EWT (Income Withholding Tax): 1% if Goods & Supply; 2% if Infrastructure & Civil Works.
 * - Retention Money: Statutory retention (typically 1% up to 5% pursuant to RA 9184 & RA 12009).
 * Also applied symmetrically to Labor Cost at the bottom.
 */
export function computeStatutoryTaxes(
  amount: number,
  taxType: TaxType = "VATABLE",
  projectCategory: ProjectTaxCategory = "GOODS",
  retentionPercent: number = 1,
  exclude: { retention?: boolean; ewt?: boolean } = {},
): TaxCalculationResult {
  const grossAmount = Math.max(0, amount || 0);
  const isVatable = taxType === "VATABLE";
  const isInfra = projectCategory === "INFRA";
  const ewtRate = exclude.ewt ? 0 : isInfra ? 2 : 1; // 1% Goods, 2% Infra (0 when the user removed EW.Tax)
  const finalVatRate = isVatable ? 5 : 0;
  const retentionRate = exclude.retention
    ? 0
    : typeof retentionPercent === "number" && !isNaN(retentionPercent) && retentionPercent >= 0
      ? retentionPercent
      : 1;

  // Direct / Labor Cost Base: direct cost / 1.12 if VATable
  const netBase = isVatable ? grossAmount / 1.12 : grossAmount;
  const outputVat12 = isVatable ? (grossAmount / 1.12) * 0.12 : 0;

  // 5% Final Withholding VAT
  const finalVat5 = isVatable ? (grossAmount / 1.12) * (finalVatRate / 100) : 0;

  // Expanded Withholding Tax (EWT: 1% Goods, 2% Infra on net base)
  const ewtAmount = netBase * (ewtRate / 100);

  // Statutory Retention Money (% of gross amount, typically 1% up to 5% pursuant to RA 9184 & RA 12009)
  const retentionAmount = grossAmount * (retentionRate / 100);

  // Total Statutory Deductions
  const totalDeductions = finalVat5 + ewtAmount + retentionAmount;

  // Net Disbursable / Take-Home
  const netPayable = grossAmount - totalDeductions;

  return {
    isVatable,
    isInfra,
    grossAmount,
    netBase,
    outputVat12,
    finalVatRate,
    finalVat5,
    ewtRate,
    ewtAmount,
    retentionRate,
    retentionAmount,
    totalDeductions,
    netPayable,
  };
}

export interface PowItem {
  id: string;
  itemNo: string;
  part: string;
  description: string;
  brandModel?: string; // Brand & Model specification for quotation
  quantity: number;
  unit: string;
  materialCost: number;
  /** @deprecated Ignored. Direct cost is materials only; old saved values are treated as 0 (see utils/powPricing.ts). */
  laborCost?: number;
  /** @deprecated Ignored. Direct cost is materials only; old saved values are treated as 0 (see utils/powPricing.ts). */
  equipmentCost?: number;
  ocmRate: number; // % Overhead, Contingency, Misc (standard: 8% - 12%)
  taxRate?: number; // % Withholding Tax (standard: 5%)
  profitRate: number; // % EW.TAX (standard: 2% infra, 1% goods)
  vatRate: number; // % Value Added Tax (standard: 5% - 12%)
  retentionRate?: number; // % Statutory Retention (standard: 0% - 5%, RA 9184 & RA 12009)
  warrantyRate?: number; // % W.M mark up on materials (default 10)
  equipWarrantyRate?: number; // % Warranty (equipment), default 25, of materials
  mcitRate?: number; // % MCIT per row, default 2 (global ON/OFF switch)
  deliveryRate?: number; // % Delivery / shipping, default 6, of direct cost
  ocmAuto?: boolean; // true = OCM follows the ABC tier (12/9/7/6%); false/undefined keeps ocmRate
  directUnitPrice?: number; // Direct quotation unit price override if desired
  unitCost?: number; // Custom modified unit cost override
  customUnitCost?: number; // Custom modified unit cost override
  statementOfCompliance?: string; // e.g. "COMPLY" / "BIDDER COMPLIED"
}

export type PowTabType = "matrix" | "summary" | "signatories" | "dr" | "print";

export interface PowModalProps {
  /** Fixed storage scope for a document from the "My POWs" list (stays put even if the ref no. is edited). */
  docScope?: string;
  /** Pure blank document: even a linked project's data is not pre-filled (explicit New). */
  startBlank?: boolean;
  /**
   * "New POW" / "New Quotation": the host opens a brand-new blank document. `replaced` carries the storage
   * keys of the document being replaced and whether it was empty (so the host can drop an unused blank).
   */
  onNewDocument?: (
    mode: PowDocumentMode,
    replaced: { storageKey: string; torKey: string; wasEmpty: boolean },
  ) => void;
  item?: { id: string; code: string; name: string };
  tenant?: Tenant | null;
  activeProjectRefNo?: string;
  activeProjectTitle?: string;
  activeProcuringEntity?: string;
  procuringEntityAddress?: string;
  procuringEntityContactPerson?: string;
  headOfProcuringEntity?: string;
  headOfProcuringEntityPosition?: string;
  solicitationNumber?: string;
  contractAmount?: number;
  projectLocation?: string;
  dateTimeSubmitted?: string;
  initialMode?: "POW" | "QUOTATION";
  /** Which New buttons the editor offers (the project dialog only offers POW / Quotation). */
  newModes?: PowDocumentMode[];
  /** Dashboard download: export once loaded, then report back. */
  autoExport?: "pdf" | "word";
  onAutoExportDone?: () => void;
  onNavigateToDashboard?: () => void;
  initialTab?: PowTabType;
  onSaveAndComplete?: (
    fileDataUrl?: string,
    customName?: string,
    projectRefNo?: string,
    projectTitle?: string,
  ) => void;
  onClose?: () => void;
  setActiveTab?: (tab: string) => void;
}

const fmtPeso = (val: number): string => {
  if (val === 0 || isNaN(val)) return "0.00";
  return val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

interface UnitCostInputProps {
  calculatedValue: number;
  customValue?: number;
  onChange: (val: number | undefined) => void;
  isQuotation?: boolean;
}

const UnitCostInput: React.FC<UnitCostInputProps> = ({
  calculatedValue,
  customValue,
  onChange,
  isQuotation = false,
}) => {
  const isCustom = customValue !== undefined && customValue !== null;
  const activeValue = isCustom ? customValue : calculatedValue;

  const formatWithCommas = (val: number) => {
    if (val === 0 || isNaN(val) || !isFinite(val)) return "0.00";
    return val.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  const [isFocused, setIsFocused] = useState(false);
  const [textValue, setTextValue] = useState("");

  const handleFocus = () => {
    setIsFocused(true);
    setTextValue(
      activeValue !== undefined && !isNaN(activeValue)
        ? String(Number(activeValue.toFixed(2)))
        : ""
    );
  };

  const handleBlur = () => {
    setIsFocused(false);
    const cleaned = textValue.replace(/,/g, "").trim();
    if (cleaned === "") {
      onChange(undefined);
      return;
    }
    const parsed = parseFloat(cleaned);
    if (!isNaN(parsed) && parsed >= 0) {
      const currentCalculatedRounded = Number(calculatedValue.toFixed(2));
      if (isCustom || Math.abs(parsed - currentCalculatedRounded) > 0.001) {
        onChange(parsed);
      }
    } else {
      setTextValue(String(Number(activeValue.toFixed(2))));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.currentTarget.blur();
    } else if (e.key === "Escape") {
      setIsFocused(false);
      setTextValue(String(Number(activeValue.toFixed(2))));
    }
  };

  const displayString = isFocused ? textValue : formatWithCommas(activeValue);

  return (
    <div className="flex items-center justify-end gap-1">
      <input
        type="text"
        inputMode="decimal"
        value={displayString}
        onFocus={handleFocus}
        onChange={(e) => setTextValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={`w-28 bg-slate-950 border rounded px-1.5 py-1 text-xs text-right font-mono font-bold transition ${
          isCustom
            ? "border-emerald-500 text-emerald-300 ring-1 ring-emerald-500/30"
            : isQuotation
            ? "border-slate-800 text-emerald-400 focus:border-emerald-500"
            : "border-slate-800 text-slate-200 focus:border-blue-500"
        }`}
        title={
          isCustom
            ? "Modified Unit Cost (click reset to revert to formula)"
            : isQuotation
            ? "Modify unit quotation price"
            : "Calculated Unit Cost (modify here directly)"
        }
      />
      {isCustom && (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          className="text-slate-500 hover:text-amber-400 p-0.5 rounded cursor-pointer transition"
          title="Reset to auto-calculated unit cost"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      )}
    </div>
  );
};

/**
 * Generates an automatic immutable tracking identifier in statutory datetime format:
 * YYYY-MM-DD-HHmm-[ALPHANUMERIC]
 * Example: 2026-01-01-1300-8F2K (Year 2026, Month 01, Day 01, Time 13:00 / 1pm, 4-character alphanumeric)
 * Cannot be edited nor changed.
 */
export const generateDateTimeTrackingId = (date = new Date()): string => generateTrackingId(date);

export function getPowCompletionMessage(
  docMode: PowDocumentMode,
  hasProjectCallback: boolean,
): string {
  const label =
    docMode === "POW" ? "Program of Work (POW)" : "Formal Price Quotation";

  if (hasProjectCallback) {
    return `${label} saved to this project's statutory records next to the Terms of Reference (TOR) and not added to the bidding document vault.`;
  }
  return `${label} saved to project records next to the TOR. It was not submitted to the bidding document vault.`;
}

// ─── Standard Presets ─────────────────────────────────────────────────────────

const PRESET_ROAD_DRAINAGE: PowItem[] = [
  {
    id: "pow-rd-1",
    itemNo: "A.1.1(8)",
    part: "PART A: FACILITIES FOR THE ENGINEER",
    description: "Provision of Field Office for the Engineer (Rental Basis)",
    brandModel: "Standard Site Facility",
    quantity: 5.0,
    unit: "mo.",
    materialCost: 125000,
    ocmRate: 8,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "pow-rd-2",
    itemNo: "B.5",
    part: "PART B: OTHER GENERAL REQUIREMENTS",
    description:
      "Project Billboard / Signboard (8ft x 8ft DPWH & COA Specifications)",
    brandModel: 'Tarpaulin on 1/2" Marine Plywood w/ Coco Lumber Frame',
    quantity: 2.0,
    unit: "ea.",
    materialCost: 18000,
    ocmRate: 8,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "pow-rd-3",
    itemNo: "B.7(2)",
    part: "PART B: OTHER GENERAL REQUIREMENTS",
    description:
      "Occupational Safety and Health Program (PPE, First Aid, Safety Signages)",
    brandModel: "DOLE-OSH Certified Standard Kit",
    quantity: 1.0,
    unit: "l.s.",
    materialCost: 120000,
    ocmRate: 8,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "pow-rd-4",
    itemNo: "101(1)",
    part: "PART C: EARTHWORK",
    description:
      "Clearing and Grubbing (with Disposal of Unsuitable Materials)",
    brandModel: "Heavy Equipment Clearing",
    quantity: 3200.0,
    unit: "sq.m.",
    materialCost: 176000,
    ocmRate: 9,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "pow-rd-5",
    itemNo: "200(1)",
    part: "PART D: SUBBASE AND BASE COURSE",
    description:
      "Aggregate Subbase Course (200mm compacted thickness, Item 200 specifications)",
    brandModel: "DPWH Item 200 Calibrated Aggregates",
    quantity: 640.0,
    unit: "cu.m.",
    materialCost: 1036800,
    ocmRate: 8,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "pow-rd-6",
    itemNo: "311(1)a",
    part: "PART E: SURFACE COURSES",
    description:
      "Portland Cement Concrete Pavement (Unreinforced, 280mm thk, 14 days, Class A)",
    brandModel: "Ready-Mix Concrete (3,500 psi @ 14 days)",
    quantity: 3200.0,
    unit: "sq.m.",
    materialCost: 4736000,
    ocmRate: 7,
    taxRate: 5,
    profitRate: 2,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
];

const PRESET_GOODS_QUOTATION: PowItem[] = [
  {
    id: "quote-1",
    itemNo: "Item 1",
    part: "IT EQUIPMENT & COMPUTING HARDWARE",
    description:
      "Executive Workstation Laptop (Core i7-13th Gen / Ryzen 7, 32GB DDR5, 1TB NVMe SSD, Win 11 Pro)",
    brandModel: "Dell Latitude 5540 / Lenovo ThinkPad E16 Gen 2",
    quantity: 8,
    unit: "units",
    materialCost: 535000,
    ocmRate: 4,
    taxRate: 5,
    profitRate: 1,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "quote-2",
    itemNo: "Item 2",
    part: "OFFICE AUTOMATION & PRINTING",
    description:
      "Heavy-Duty Network Monochrome Laser Multi-Function Printer (A4/Legal Duplex, ADF, 42 ppm, Network/Wi-Fi)",
    brandModel: "HP LaserJet Enterprise MFP M528dn",
    quantity: 3,
    unit: "units",
    materialCost: 173000,
    ocmRate: 4,
    taxRate: 5,
    profitRate: 1,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "quote-3",
    itemNo: "Item 3",
    part: "POWER BACKUP & VOLTAGE REGULATION",
    description:
      "1500VA / 900W Line-Interactive Uninterruptible Power Supply (UPS) with Automatic Voltage Regulation (AVR)",
    brandModel: "APC Smart-UPS SMC1500IC",
    quantity: 8,
    unit: "units",
    materialCost: 125000,
    ocmRate: 4,
    taxRate: 5,
    profitRate: 1,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
  {
    id: "quote-4",
    itemNo: "Item 4",
    part: "TECHNICAL SERVICES & DEPLOYMENT",
    description:
      "Delivery, On-site Hardware Staging, OS Licensing Activation, Local Domain Integration, and User Orientation",
    brandModel: "Turnkey Technical Implementation",
    quantity: 1,
    unit: "l.s.",
    materialCost: 40000,
    ocmRate: 4,
    taxRate: 5,
    profitRate: 1,
    vatRate: 5,
    retentionRate: 0,
    warrantyRate: 0,
    statementOfCompliance: "COMPLY",
  },
];

export const POWModalContent: React.FC<PowModalProps> = ({
  docScope,
  startBlank = false,
  onNewDocument,
  newModes = ["POW", "QUOTATION"],
  autoExport,
  onAutoExportDone,
  tenant,
  activeProjectRefNo = "",
  activeProjectTitle = "",
  activeProcuringEntity = "",
  procuringEntityContactPerson = "",
  headOfProcuringEntity: propHeadOfProcuringEntity = "",
  headOfProcuringEntityPosition: propHeadOfProcuringEntityPosition = "",
  contractAmount: propContractAmount = 0,
  projectLocation: propProjectLocation = "",
  initialMode = "POW",
  initialTab,
  onNavigateToDashboard,
  onSaveAndComplete,
  onClose,
  setActiveTab: setAppActiveTab,
}) => {
  const todayStr = new Date().toLocaleDateString("en-PH", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const { currentUser, users: tenantUsers } = useAuth();

  // A new document is 100% blank. Only real data is pre-filled (company, current user as "Prepared by",
  // and a linked project's own data); an explicit New (startBlank) ignores even the project data.
  const [blank] = useState(() =>
    createBlankPowState(initialMode, {
      project: startBlank
        ? undefined
        : {
            refNo: activeProjectRefNo,
            title: activeProjectTitle,
            procuringEntity: activeProcuringEntity,
            location: propProjectLocation,
            contractAmount: propContractAmount,
            contactPerson: procuringEntityContactPerson,
            headOfProcuringEntity: propHeadOfProcuringEntity,
            headPosition: propHeadOfProcuringEntityPosition,
          },
      company: {
        name: tenant?.companyName,
        address: tenant?.address,
        tin: tenant?.tin,
        philgeps: tenant?.philgepsPlatinumNo,
        signatoryName: tenant?.authorizedSignatory?.name,
        signatoryTitle: tenant?.authorizedSignatory?.title,
      },
      preparedBy: currentUser?.fullName,
    }),
  );

  // Mode: Program of Work vs Formal Price Quotation (RFQ). Fixed for the life of this document;
  // "New POW" / "New Quotation" start a separate blank document instead of relabelling this one.
  const [docMode, setDocMode] = useState<PowDocumentMode>(initialMode);


  // Government Header Fields (blank: the inputs show placeholder hints only)
  const [procuringEntity, setProcuringEntity] = useState<string>(blank.procuringEntity);
  const [implementingOffice, setImplementingOffice] = useState<string>(blank.implementingOffice);
  const [projectTitle, setProjectTitle] = useState<string>(blank.projectTitle);
  const [projectRefNo, setProjectRefNo] = useState<string>(blank.projectRefNo);
  const [projectLocation, setProjectLocation] = useState<string>(blank.projectLocation);
  const [sourceOfFunds, setSourceOfFunds] = useState<string>(blank.sourceOfFunds);
  const [projectDurationDays, setProjectDurationDays] = useState<string>(blank.projectDurationDays);
  const [appropriationAmount, setAppropriationAmount] = useState<number>(blank.appropriationAmount);
  const [targetStartDate, setTargetStartDate] = useState<string>(blank.targetStartDate);
  const [targetCompletionDate, setTargetCompletionDate] = useState<string>(blank.targetCompletionDate);
  const [contractorName, setContractorName] = useState<string>(blank.contractorName);
  const [contractorAddress, setContractorAddress] = useState<string>(blank.contractorAddress);
  const [contractorTin, setContractorTin] = useState<string>(blank.contractorTin);
  const [contractorPhilgeps, setContractorPhilgeps] = useState<string>(blank.contractorPhilgeps);

  // Quotation Specific Fields
  const [canvassDate] = useState<string>(todayStr);
  const [priceValidity, setPriceValidity] = useState<string>(blank.priceValidity);
  const [deliveryPeriod, setDeliveryPeriod] = useState<string>(blank.deliveryPeriod);
  const [paymentTerms, setPaymentTerms] = useState<string>(blank.paymentTerms);
  const [warrantyTerms, setWarrantyTerms] = useState<string>(blank.warrantyTerms);
  const [canvasserName, setCanvasserName] = useState<string>(blank.canvasserName);

  // Unique Document Tracking Identifier: System Auto-Generated, strictly immutable (YYYY-MM-DD-HHmm-XXXX)
  const [trackingNumber, setTrackingNumber] = useState<string>(() =>
    generateDateTimeTrackingId(),
  );

  // Statutory Tax Regime & Government Deductions (BIR / RA 9184 / RA 12009)
  // VATable (Base = Direct Cost / 1.12) vs Non-VAT (Base = Direct Cost)
  const [taxType, setTaxType] = useState<TaxType>("VATABLE");
  // Goods (5% VAT + 1% EWT + Retention) vs Infra (5% VAT + 2% EWT + Retention)
  const [projectTaxCategory, setProjectTaxCategory] =
    useState<ProjectTaxCategory>(initialMode === "POW" ? "INFRA" : "GOODS");
  // Statutory Retention Money (standard: 0% to 5%, RA 9184 & RA 12009)
  const [retentionRate, setRetentionRate] = useState<number>(5);

  // Optional sheet-level labor line (opt-in via the toolbar "Add Labor" button). null = no labor anywhere.
  const [labor, setLabor] = useState<PowLabor | null>(null);
  const [laborDraft, setLaborDraft] = useState<PowLabor | null>(null);
  const [showLaborModal, setShowLaborModal] = useState<boolean>(false);
  // Goods vs Infra must be chosen before the matrix is created; every auto rate follows it.
  const [scopeChosen, setScopeChosen] = useState<boolean>(false);
  // MCIT 2% on the final total, clickable ON/OFF (new docs default ON, legacy docs load OFF)
  const [mcitOn, setMcitOn] = useState<boolean>(true);
  const [mcitRate, setMcitRate] = useState<number>(2);
  // Output format for the Download buttons
  const [downloadFormat, setDownloadFormat] = useState<"pdf" | "word" | "both">("both");
  const [showDownloadMenu, setShowDownloadMenu] = useState<boolean>(false);
  // Delivery Receipt: optional receiver / inspector (blank => hand-written lines on the printout)
  const [drReceivedByName, setDrReceivedByName] = useState<string>("");
  const [drInspectedByName, setDrInspectedByName] = useState<string>("");
  // Reference no.: auto from the procuring entity + creation time until the user types over it
  const [refAuto, setRefAuto] = useState<boolean>(!blank.projectRefNo);
  const [refLetters, setRefLetters] = useState<3 | 6>(3);
  const [createdAt, setCreatedAt] = useState<number>(() => Date.now());
  // ABC: follows the document total, or a typed amount (appropriationAmount holds the typed amount)
  const [abcMode, setAbcMode] = useState<AbcMode>(blank.appropriationAmount > 0 ? "manual" : "pow");
  // Document discount (before taxes) and the add-on lines the user removed
  const [discount, setDiscount] = useState<DiscountSpec>(NO_DISCOUNT);
  const [excludedTaxes, setExcludedTaxes] = useState<ExcludableLine[]>([]);
  // Company logo (per document override; default = company profile logo) and drawn / uploaded signatures
  const [logo, setLogo] = useState<string>("");
  const [useTenantLogo, setUseTenantLogo] = useState<boolean>(true);
  const [signatures, setSignatures] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState<boolean>(false);
  const [saveSuccessModal, setSaveSuccessModal] = useState<boolean>(false);
  const lastSig = useRef<string | null>(null);
  const autoSaving = useRef<boolean>(false);

  // The approval row / AMO-President check only exists once a second account was created.
  const showApproval = shouldShowApprovalWorkflow(tenantUsers?.length);

  // Approval Workflow State (fresh: nothing approved, nobody named)
  const [approvalStatus, setApprovalStatus] = useState<
    "DRAFT" | "PENDING_APPROVAL" | "APPROVED"
  >(blank.approvalStatus);
  const [submittedByUserName, setSubmittedByUserName] = useState<string>(blank.submittedByUserName);
  const [submittedByRole, setSubmittedByRole] = useState<string>(blank.submittedByRole);
  const [submittedAt, setSubmittedAt] = useState<string>(blank.submittedAt);
  const [approvedByUserName, setApprovedByUserName] = useState<string>(blank.approvedByUserName);
  const [approvedByRole, setApprovedByRole] = useState<string>(blank.approvedByRole);
  const [approvedAt, setApprovedAt] = useState<string>(blank.approvedAt);
  const [approvalNotes, setApprovalNotes] = useState<string>(blank.approvalNotes);
  const [showApprovalGateModal, setShowApprovalGateModal] =
    useState<boolean>(false);
  const [deliveryReceiptNo, setDeliveryReceiptNo] = useState<string>(
    () => `DR-${generateDateTimeTrackingId()}`,
  );
  const [syncNotification, setSyncNotification] = useState<string>("");
  const [isExportingDr, setIsExportingDr] = useState<boolean>(false);

  // Items
  // No sample rows: presets are only applied when the user clicks a Quick Preset button.
  const [items, setItems] = useState<PowItem[]>(blank.items as PowItem[]);
  const [expandedCostId, setExpandedCostId] = useState<string | null>(null);

  // Active View Tab: 'matrix' | 'summary' | 'signatories' | 'tor' | 'dr' | 'print'
  const [activeTab, setActiveTab] = useState<PowTabType>(
    initialTab || (initialMode === "POW" ? "matrix" : "matrix"),
  );

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    try {
      const f = localStorage.getItem("bidocs_pow_download_format");
      if (f === "pdf" || f === "word" || f === "both") setDownloadFormat(f);
    } catch {
      /* preference only */
    }
  }, []);

  // Terms of Reference (TOR) Upload & PDF Storage
  const [torPdfDataUrl, setTorPdfDataUrl] = useState<string>("");
  const [torPdfFileName, setTorPdfFileName] = useState<string>("");
  const [torPdfFileSize, setTorPdfFileSize] = useState<string>("");
  const [torPdfUploadDate, setTorPdfUploadDate] = useState<string>("");
  const appendTorToPdf = true;
  const [attachments, setAttachments] = useState<PowAttachment[]>([]);
  const [attachBusy, setAttachBusy] = useState<boolean>(false);
  const [watermark, setWatermark] = useState<WatermarkSettings>(DEFAULT_WATERMARK);
  const [showTorPreviewModal, setShowTorPreviewModal] =
    useState<boolean>(false);

  // Signatories (POW Standard 4-Tier Hierarchy): empty, except the current user as "Prepared by"
  const [preparedByName, setPreparedByName] = useState<string>(blank.preparedByName);
  const [preparedByTitle, setPreparedByTitle] = useState<string>(blank.preparedByTitle);
  const [preparedByPrc, setPreparedByPrc] = useState<string>(blank.preparedByPrc);
  const [checkedByName, setCheckedByName] = useState<string>(blank.checkedByName);
  const [checkedByTitle, setCheckedByTitle] = useState<string>(blank.checkedByTitle);
  const [checkedByOffice, setCheckedByOffice] = useState<string>(blank.checkedByOffice);
  const [recommendingApprovalName, setRecommendingApprovalName] = useState<string>(blank.recommendingApprovalName);
  const [recommendingApprovalTitle, setRecommendingApprovalTitle] = useState<string>(blank.recommendingApprovalTitle);
  const [recommendingApprovalOffice, setRecommendingApprovalOffice] = useState<string>(blank.recommendingApprovalOffice);
  const [approvedByName, setApprovedByName] = useState<string>(blank.approvedByName);
  const [approvedByTitle, setApprovedByTitle] = useState<string>(blank.approvedByTitle);
  const [approvedByOffice, setApprovedByOffice] = useState<string>(blank.approvedByOffice);

  // Signatories (Quotation Standard)
  const [canvasserTitle, setCanvasserTitle] = useState<string>(blank.canvasserTitle);
  const [canvasserOffice, setCanvasserOffice] = useState<string>(blank.canvasserOffice);
  const [signatoryName, setSignatoryName] = useState<string>(blank.signatoryName);
  const [signatoryTitle, setSignatoryTitle] = useState<string>(blank.signatoryTitle);

  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [printOrientation, setPrintOrientation] = useState<
    "landscape" | "portrait"
  >("landscape");

  // Storage scope is fixed when the document opens: editing the reference no. never moves the document.
  const [projectScopeKey] = useState<string>(() =>
    (docScope || activeProjectRefNo || "default").replace(/[^a-zA-Z0-9]/g, "_"),
  );

  // Mathematical Calculations (pure math lives in utils/powPricing.ts; money rounded to centavos per line)
  const pricingOpts: PricingOptions = useMemo(
    () => ({ vatable: taxType === "VATABLE", mcitOn, excluded: excludedTaxes }),
    [taxType, mcitOn, excludedTaxes],
  );
  const taxExclusions = useMemo(
    () => ({ retention: excludedTaxes.includes("retention"), ewt: excludedTaxes.includes("ewTax") }),
    [excludedTaxes],
  );

  // Document discount comes off the materials BEFORE any tax / add-on; rows with a typed unit price keep their price.
  const discountAlloc = useMemo(
    () =>
      allocateDiscount(
        items.map((it) => it.materialCost || 0),
        discount,
        items.map(
          (it) =>
            (typeof it.customUnitCost === "number" && !isNaN(it.customUnitCost) && it.customUnitCost > 0) ||
            (typeof it.unitCost === "number" && !isNaN(it.unitCost) && it.unitCost > 0),
        ),
      ),
    [items, discount],
  );
  const itemsGrossMaterial = useMemo(
    () => Math.round(items.reduce((a, it) => a + (it.materialCost || 0), 0) * 100) / 100,
    [items],
  );
  const itemsMaterialTotal = useMemo(
    () => Math.round(discountAlloc.net.reduce((a, b) => a + b, 0) * 100) / 100,
    [discountAlloc],
  );
  // OCM tier basis: total direct cost of the whole program = materials (+ labor when added)
  const ocmBasis = itemsMaterialTotal + laborBaseAmount(labor, itemsMaterialTotal);
  const ocmTier = ocmTierFor(ocmBasis);

  // Optional labor priced as one extra line (see utils/powLabor.ts); null when no labor was added
  const laborLine = useMemo(
    () =>
      computeLaborLine(
        labor,
        itemsMaterialTotal,
        projectTaxCategory,
        ocmTier.rate,
        mcitRate,
        pricingOpts,
      ),
    [labor, itemsMaterialTotal, projectTaxCategory, ocmTier.rate, mcitRate, pricingOpts],
  );

  const calculatedRows = useMemo(() => {
    return items.map((it, idx) => {
      const netMaterial = discountAlloc.net[idx] ?? it.materialCost;
      const baseRates = resolveRates(it, projectTaxCategory, ocmTier.rate, mcitRate);
      // a removed line shows 0% everywhere (matrix, print, legend)
      const off = (k: ExcludableLine) => excludedTaxes.includes(k);
      const rates = {
        ...baseRates,
        ocmRate: off("ocm") ? 0 : baseRates.ocmRate,
        wTaxRate: off("wTax") ? 0 : baseRates.wTaxRate,
        ewTaxRate: off("ewTax") ? 0 : baseRates.ewTaxRate,
        retentionRate: off("retention") ? 0 : baseRates.retentionRate,
        markupRate: off("markup") ? 0 : baseRates.markupRate,
        equipWarrantyRate: off("warranty") ? 0 : baseRates.equipWarrantyRate,
        deliveryRate: off("delivery") ? 0 : baseRates.deliveryRate,
      };
      const res = computeRowPricing(
        {
          materialCost: netMaterial,
          quantity: it.quantity,
          rates,
          customUnitCost:
            typeof it.customUnitCost === "number" && !isNaN(it.customUnitCost)
              ? it.customUnitCost
              : typeof it.unitCost === "number" && !isNaN(it.unitCost)
                ? it.unitCost
                : undefined,
        },
        pricingOpts,
      );
      const isCustomUnitCost =
        (typeof it.customUnitCost === "number" && it.customUnitCost > 0) ||
        (typeof it.unitCost === "number" && it.unitCost > 0);

      // Item Statutory Tax Calculation (deduction schedule)
      const itemTax = computeStatutoryTaxes(res.directCost, taxType, projectTaxCategory, retentionRate, taxExclusions);
      const materialTax = computeStatutoryTaxes(netMaterial || 0, taxType, "GOODS", retentionRate, taxExclusions);

      return {
        ...it,
        netMaterial,
        // resolved (effective) rates, used by the matrix inputs and the printed sheet
        ocmRate: rates.ocmRate,
        ocmAuto: rates.ocmAuto,
        taxRate: rates.wTaxRate,
        profitRate: rates.ewTaxRate,
        vatRate: rates.vatRate,
        vatRateApplied: pricingOpts.vatable ? rates.vatRate : 0,
        retentionRate: rates.retentionRate,
        warrantyRate: rates.markupRate,
        equipWarrantyRate: rates.equipWarrantyRate,
        deliveryRate: rates.deliveryRate,
        mcitRate: rates.mcitRate,
        rates,
        pricing: res,
        directCost: res.directCost,
        ocmCost: res.ocmCost,
        taxCost: res.wTaxCost,
        profitCost: res.ewTaxCost,
        vatCost: res.vatCost,
        retentionCost: res.retentionCost,
        warrantyCost: res.markupCost,
        equipWarrantyCost: res.equipWarrantyCost,
        deliveryCost: res.deliveryCost,
        mcitCost: res.mcitCost,
        indirectCost: res.indirectCost,
        totalCost: res.totalCost,
        unitCost: res.unitCost,
        isCustomUnitCost,
        itemTax,
        materialTax,
      };
    });
  }, [items, discountAlloc, excludedTaxes, taxType, projectTaxCategory, retentionRate, taxExclusions, ocmTier.rate, pricingOpts, mcitRate]);

  const totals = useMemo(() => {
    const summary = summarizePricing(
      [
        ...calculatedRows.map((r) => ({
          materialCost: r.netMaterial,
          rates: r.rates,
          result: r.pricing,
        })),
        ...(laborLine
          ? [
              {
                materialCost: laborLine.base,
                labor: { pctText: laborLine.pctText },
                rates: laborLine.rates,
                result: laborLine.result,
              },
            ]
          : []),
      ],
      pricingOpts,
      discountAlloc.discount > 0
        ? { gross: itemsGrossMaterial, amount: discountAlloc.discount, label: discountLabel(discount) }
        : undefined,
    );
    const totalMaterial = summary.totalMaterial;
    const totalLabor = summary.totalLabor;
    // Delivered goods only (the Delivery Receipt lists item rows, not labor)
    const goodsTotal =
      Math.round((summary.grandTotal - (laborLine?.result.totalCost ?? 0)) * 100) / 100;
    const totalDirect = summary.totalDirect;
    const totalOcm = summary.totalOcm;
    const totalTax = summary.totalWTax;
    const totalProfit = summary.totalEwTax;
    const totalVat = summary.totalVat;
    const totalRetention = summary.totalRetention;
    const totalWarranty = summary.totalMarkup;
    const grandTotal = summary.grandTotal;
    const totalIndirect = Math.round((grandTotal - totalDirect) * 100) / 100;

    // Comprehensive Statutory Tax & Retention Schedule (Direct Cost)
    const directCostTax = computeStatutoryTaxes(
      totalDirect,
      taxType,
      projectTaxCategory,
      retentionRate,
      taxExclusions,
    );

    // Comprehensive Materials Specific Tax Schedule (Goods: 1% EWT, 5% VAT, Retention)
    const materialsTax = computeStatutoryTaxes(
      totalMaterial,
      taxType,
      "GOODS",
      retentionRate,
      taxExclusions,
    );

    const rowsWithWeight = calculatedRows.map((r) => ({
      ...r,
      weightPercent: grandTotal > 0 ? (r.totalCost / grandTotal) * 100 : 0,
    }));

    return {
      summary,
      totalMaterial,
      totalLabor,
      goodsTotal,
      laborLine,
      totalDirect,
      totalOcm,
      totalTax,
      totalProfit,
      totalVat,
      totalRetention,
      totalWarranty,
      totalEquipWarranty: summary.totalEquipWarranty,
      totalDelivery: summary.totalDelivery,
      totalMcit: summary.totalMcit,
      totalIndirect,
      grandTotal,
      rowsWithWeight,
      // Materials Tax & Retention
      materialsTax,
      materialsNetBase: materialsTax.netBase,
      materialsFinalVat5: materialsTax.finalVat5,
      materialsEwt: materialsTax.ewtAmount,
      materialsRetention: materialsTax.retentionAmount,
      materialsTotalDeductions: materialsTax.totalDeductions,
      netMaterialsPayable: materialsTax.netPayable,
      // Direct Cost Tax & Retention
      directCostTax,
      // Convenience aliases
      isVatable: directCostTax.isVatable,
      isInfra: directCostTax.isInfra,
      ewtRate: directCostTax.ewtRate,
      finalVatRate: directCostTax.finalVatRate,
      retentionRate: directCostTax.retentionRate,
      directCostNetBase: directCostTax.netBase,
      directCostFinalVat5: directCostTax.finalVat5,
      directCostEwt: directCostTax.ewtAmount,
      directCostRetention: directCostTax.retentionAmount,
      directCostTotalDeductions: directCostTax.totalDeductions,
      directCostNetPayable: directCostTax.netPayable,
    };
  }, [calculatedRows, laborLine, taxType, projectTaxCategory, retentionRate, taxExclusions, pricingOpts, discountAlloc, itemsGrossMaterial, discount]);

  const printLogo = effectiveLogo(logo, useTenantLogo, tenant?.logoUrl);
  const setSignature = (k: string, v?: string) =>
    setSignatures((cur) => {
      const n = { ...cur };
      if (v) n[k] = v;
      else delete n[k];
      return n;
    });

  // The ABC that is stored and printed: the document total (auto) or the typed amount
  const abcValue = resolveAbc(abcMode, appropriationAmount, totals.grandTotal);

  // Load from Storage
  useEffect(() => {
    const tenantId = tenant?.id || "default";
    if (tenant?.companyName) setContractorName(tenant.companyName);
    if (tenant?.address) setContractorAddress(tenant.address);
    if (tenant?.tin) setContractorTin(tenant.tin);
    if (tenant?.philgepsPlatinumNo)
      setContractorPhilgeps(tenant.philgepsPlatinumNo);
    if (tenant?.authorizedSignatory?.name)
      setSignatoryName(tenant.authorizedSignatory.name);
    if (tenant?.authorizedSignatory?.title)
      setSignatoryTitle(tenant.authorizedSignatory.title);

    const storageKey = `bidocs_pow_${tenantId}_${projectScopeKey}`;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.docMode) setDocMode(parsed.docMode);
        if (parsed.procuringEntity !== undefined) setProcuringEntity(parsed.procuringEntity);
        if (parsed.implementingOffice !== undefined)
          setImplementingOffice(parsed.implementingOffice);
        if (parsed.projectTitle !== undefined) setProjectTitle(parsed.projectTitle);
        if (parsed.projectRefNo !== undefined || parsed.rfqNumber) setProjectRefNo(parsed.projectRefNo || parsed.rfqNumber || "");
        if (parsed.projectLocation !== undefined) setProjectLocation(parsed.projectLocation);
        if (parsed.sourceOfFunds !== undefined) setSourceOfFunds(parsed.sourceOfFunds);
        if (parsed.projectDurationDays !== undefined)
          setProjectDurationDays(parsed.projectDurationDays);
        {
          const manualAmt = Number(parsed.abcManual ?? parsed.appropriationAmount) || 0;
          setAppropriationAmount(manualAmt);
          setAbcMode(parsed.abcMode === "manual" || (parsed.abcMode === undefined && manualAmt > 0) ? "manual" : "pow");
        }
        setRefAuto(parsed.refAuto === true);
        setRefLetters(parsed.refLetters === 6 ? 6 : 3);
        if (Number(parsed.createdAt) > 0) setCreatedAt(Number(parsed.createdAt));
        setDiscount(normalizeDiscount(parsed.discount));
        setExcludedTaxes(normalizeExcluded(parsed.excludedTaxes));
        setLogo(typeof parsed.logo === "string" && parsed.logo.startsWith("data:image/") ? parsed.logo : "");
        setUseTenantLogo(parsed.useTenantLogo === undefined ? true : Boolean(parsed.useTenantLogo));
        if (parsed.signatures && typeof parsed.signatures === "object") {
          const sg: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed.signatures)) {
            if (typeof v === "string" && v.startsWith("data:image/")) sg[k] = v;
          }
          setSignatures(sg);
        }
        if (parsed.targetStartDate !== undefined) setTargetStartDate(parsed.targetStartDate);
        if (parsed.targetCompletionDate !== undefined)
          setTargetCompletionDate(parsed.targetCompletionDate);
        if (parsed.contractorName !== undefined) setContractorName(parsed.contractorName);
        if (parsed.priceValidity !== undefined) setPriceValidity(parsed.priceValidity);
        if (parsed.deliveryPeriod !== undefined) setDeliveryPeriod(parsed.deliveryPeriod);
        if (parsed.paymentTerms !== undefined) setPaymentTerms(parsed.paymentTerms);
        if (parsed.warrantyTerms !== undefined) setWarrantyTerms(parsed.warrantyTerms);
        if (parsed.canvasserName !== undefined) setCanvasserName(parsed.canvasserName);
        if (Array.isArray(parsed.items)) {
          // Docs saved before the pricing rework (no ratesVersion) keep their numbers: new columns = 0.
          setItems(
            parsed.items.length > 0 && !parsed.ratesVersion
              ? migrateLegacyItems(parsed.items)
              : parsed.items,
          );
        }
        // A saved doc already has its matrix, so the Goods/Infra question is settled.
        setScopeChosen(parsed.scopeChosen !== undefined ? Boolean(parsed.scopeChosen) : false);
        // labor is optional: old docs have none
        setLabor(normalizeLabor(parsed.labor));
        setMcitOn(parsed.ratesVersion ? parsed.mcitOn !== false : false);
        if (typeof parsed.mcitRate === "number") setMcitRate(parsed.mcitRate);
        if (typeof parsed.drReceivedByName === "string")
          setDrReceivedByName(parsed.drReceivedByName);
        if (typeof parsed.drInspectedByName === "string")
          setDrInspectedByName(parsed.drInspectedByName);
        setAttachments(normalizeAttachments(parsed.attachments));
        if (parsed.torPdfFileName) setTorPdfFileName(parsed.torPdfFileName);
        if (parsed.torPdfFileSize) setTorPdfFileSize(parsed.torPdfFileSize);
        if (parsed.torPdfUploadDate)
          setTorPdfUploadDate(parsed.torPdfUploadDate);
        if (parsed.preparedByName) setPreparedByName(parsed.preparedByName);
        if (parsed.preparedByTitle) setPreparedByTitle(parsed.preparedByTitle);
        if (parsed.preparedByPrc) setPreparedByPrc(parsed.preparedByPrc);
        if (parsed.checkedByName) setCheckedByName(parsed.checkedByName);
        if (parsed.checkedByTitle) setCheckedByTitle(parsed.checkedByTitle);
        if (parsed.checkedByOffice) setCheckedByOffice(parsed.checkedByOffice);
        if (parsed.recommendingApprovalName)
          setRecommendingApprovalName(parsed.recommendingApprovalName);
        if (parsed.recommendingApprovalTitle)
          setRecommendingApprovalTitle(parsed.recommendingApprovalTitle);
        if (parsed.recommendingApprovalOffice)
          setRecommendingApprovalOffice(parsed.recommendingApprovalOffice);
        if (parsed.approvedByName) setApprovedByName(parsed.approvedByName);
        if (parsed.approvedByTitle) setApprovedByTitle(parsed.approvedByTitle);
        if (parsed.approvedByOffice)
          setApprovedByOffice(parsed.approvedByOffice);
        if (parsed.canvasserTitle) setCanvasserTitle(parsed.canvasserTitle);
        if (parsed.canvasserOffice) setCanvasserOffice(parsed.canvasserOffice);
        if (parsed.signatoryName) setSignatoryName(parsed.signatoryName);
        if (parsed.signatoryTitle) setSignatoryTitle(parsed.signatoryTitle);
        if (parsed.trackingNumber) {
          // Strip any POW or RFQ in the beginning
          const cleanTracking = parsed.trackingNumber.replace(
            /^(POW|RFQ|QUOT)-?/i,
            "",
          );
          const isOldDummy =
            /^\d{4}-\d{2}-\d{3,4}$/.test(cleanTracking) ||
            cleanTracking === "2026-INFRA-001" ||
            cleanTracking === "2026-09-0022" ||
            cleanTracking === "2026-09-001" ||
            /^(POW|RFQ)/i.test(parsed.trackingNumber);
          if (
            isOldDummy ||
            !/^\d{4}-\d{2}-\d{2}-\d{4}-[A-Z0-9]+/i.test(cleanTracking)
          ) {
            const upgraded = generateDateTimeTrackingId();
            setTrackingNumber(upgraded);
            setDeliveryReceiptNo(`DR-${upgraded}`);
          } else {
            setTrackingNumber(cleanTracking);
            if (parsed.deliveryReceiptNo) {
              setDeliveryReceiptNo(
                parsed.deliveryReceiptNo.replace(
                  /^DR-(POW|RFQ|QUOT)-?/i,
                  "DR-",
                ),
              );
            } else {
              setDeliveryReceiptNo(`DR-${cleanTracking}`);
            }
          }
        }

        if (isAmoOrPresidentRole(currentUser?.role)) {
          setApprovalStatus("APPROVED");
        } else if (parsed.approvalStatus) {
          setApprovalStatus(parsed.approvalStatus);
        }
        if (parsed.submittedByUserName)
          setSubmittedByUserName(parsed.submittedByUserName);
        if (parsed.submittedByRole) setSubmittedByRole(parsed.submittedByRole);
        if (parsed.submittedAt) setSubmittedAt(parsed.submittedAt);
        if (parsed.approvedByName || parsed.approvedByUserName)
          setApprovedByUserName(
            parsed.approvedByUserName || parsed.approvedByName,
          );
        if (parsed.approvedByRole) setApprovedByRole(parsed.approvedByRole);
        if (parsed.approvedAt) setApprovedAt(parsed.approvedAt);
        if (parsed.approvalNotes) setApprovalNotes(parsed.approvalNotes);

        if (parsed.taxType) setTaxType(parsed.taxType);
        if (parsed.projectTaxCategory)
          setProjectTaxCategory(parsed.projectTaxCategory);
        if (parsed.retentionRate !== undefined)
          setRetentionRate(parsed.retentionRate);

        // Check canonical approval record
        const activeTrack =
          parsed.trackingNumber?.replace(/^(POW|RFQ|QUOT)-?/i, "") ||
          trackingNumber;
        const appRec = getDocumentApproval(tenantId, activeTrack);
        if (appRec) {
          if (isAmoOrPresidentRole(currentUser?.role)) {
            setApprovalStatus("APPROVED");
          } else {
            setApprovalStatus(appRec.status);
          }
          if (appRec.submittedBy) setSubmittedByUserName(appRec.submittedBy);
          if (appRec.submittedByRole)
            setSubmittedByRole(appRec.submittedByRole);
          if (appRec.submittedAt) setSubmittedAt(appRec.submittedAt);
          if (appRec.approvedBy) setApprovedByUserName(appRec.approvedBy);
          if (appRec.approvedByRole) setApprovedByRole(appRec.approvedByRole);
          if (appRec.approvedAt) setApprovedAt(appRec.approvedAt);
          if (appRec.notes) setApprovalNotes(appRec.notes);
        }
      }
    } catch (e) {
      console.error("[POW] Storage load error:", e);
    }
    setLoaded(true);

    // Load TOR PDF from IndexedDB
    const torDbKey = `proj_pow_tor_pdf_${tenantId}_${projectScopeKey}`;
    loadPdfData(torDbKey)
      .then((data) => {
        if (data) setTorPdfDataUrl(data);
      })
      .catch(console.error);

  }, [tenant, activeProjectRefNo, projectScopeKey]);

  const handleSaveState = (
    customItems?: PowItem[],
    newTorName?: string,
    overrideMode?: PowDocumentMode,
    customSignatories?: {
      preparedByName?: string;
      preparedByTitle?: string;
      preparedByPrc?: string;
      checkedByName?: string;
      checkedByTitle?: string;
      checkedByOffice?: string;
      recommendingApprovalName?: string;
      recommendingApprovalTitle?: string;
      recommendingApprovalOffice?: string;
      approvedByName?: string;
      approvedByTitle?: string;
      approvedByOffice?: string;
      canvasserName?: string;
      canvasserTitle?: string;
      canvasserOffice?: string;
      signatoryName?: string;
      signatoryTitle?: string;
    },
    customTracking?: {
      trackingNumber?: string;
      approvalStatus?: "DRAFT" | "PENDING_APPROVAL" | "APPROVED";
      submittedByUserName?: string;
      submittedByRole?: string;
      submittedAt?: string;
      approvedByUserName?: string;
      approvedByRole?: string;
      approvedAt?: string;
      approvalNotes?: string;
      deliveryReceiptNo?: string;
    },
    customTax?: {
      taxType?: TaxType;
      projectTaxCategory?: ProjectTaxCategory;
      retentionRate?: number;
    },
    extra?: {
      scopeChosen?: boolean;
      mcitOn?: boolean;
      labor?: PowLabor | null;
      attachments?: PowAttachment[];
      drReceivedByName?: string;
      drInspectedByName?: string;
    },
  ) => {
    const tenantId = tenant?.id || "default";
    const storageKey = `bidocs_pow_${tenantId}_${projectScopeKey}`;
    const payload = {
      docMode: overrideMode || docMode,
      taxType: customTax?.taxType !== undefined ? customTax.taxType : taxType,
      projectTaxCategory:
        customTax?.projectTaxCategory !== undefined
          ? customTax.projectTaxCategory
          : projectTaxCategory,
      retentionRate:
        customTax?.retentionRate !== undefined
          ? customTax.retentionRate
          : retentionRate,
      procuringEntity,
      implementingOffice,
      projectTitle,
      projectRefNo,
      projectLocation,
      sourceOfFunds,
      projectDurationDays,
      appropriationAmount: abcValue,
      targetStartDate,
      targetCompletionDate,
      contractorName,
      contractorAddress,
      contractorTin,
      contractorPhilgeps,
      rfqNumber: (overrideMode || docMode) === "QUOTATION" ? projectRefNo : "",
      canvassDate,
      priceValidity,
      deliveryPeriod,
      paymentTerms,
      warrantyTerms,
      trackingNumber:
        customTracking?.trackingNumber !== undefined
          ? customTracking.trackingNumber
          : trackingNumber,
      approvalStatus:
        customTracking?.approvalStatus !== undefined
          ? customTracking.approvalStatus
          : approvalStatus,
      submittedByUserName:
        customTracking?.submittedByUserName !== undefined
          ? customTracking.submittedByUserName
          : submittedByUserName,
      submittedByRole:
        customTracking?.submittedByRole !== undefined
          ? customTracking.submittedByRole
          : submittedByRole,
      submittedAt:
        customTracking?.submittedAt !== undefined
          ? customTracking.submittedAt
          : submittedAt,
      approvedByUserName:
        customTracking?.approvedByUserName !== undefined
          ? customTracking.approvedByUserName
          : approvedByUserName,
      approvedByRole:
        customTracking?.approvedByRole !== undefined
          ? customTracking.approvedByRole
          : approvedByRole,
      approvedAt:
        customTracking?.approvedAt !== undefined
          ? customTracking.approvedAt
          : approvedAt,
      approvalNotes:
        customTracking?.approvalNotes !== undefined
          ? customTracking.approvalNotes
          : approvalNotes,
      deliveryReceiptNo:
        customTracking?.deliveryReceiptNo !== undefined
          ? customTracking.deliveryReceiptNo
          : deliveryReceiptNo,
      canvasserName:
        customSignatories?.canvasserName !== undefined
          ? customSignatories.canvasserName
          : canvasserName,
      canvasserTitle:
        customSignatories?.canvasserTitle !== undefined
          ? customSignatories.canvasserTitle
          : canvasserTitle,
      canvasserOffice:
        customSignatories?.canvasserOffice !== undefined
          ? customSignatories.canvasserOffice
          : canvasserOffice,
      items: customItems || items,
      torPdfFileName: newTorName !== undefined ? newTorName : torPdfFileName,
      torPdfFileSize,
      torPdfUploadDate,
      preparedByName:
        customSignatories?.preparedByName !== undefined
          ? customSignatories.preparedByName
          : preparedByName,
      preparedByTitle:
        customSignatories?.preparedByTitle !== undefined
          ? customSignatories.preparedByTitle
          : preparedByTitle,
      preparedByPrc:
        customSignatories?.preparedByPrc !== undefined
          ? customSignatories.preparedByPrc
          : preparedByPrc,
      checkedByName:
        customSignatories?.checkedByName !== undefined
          ? customSignatories.checkedByName
          : checkedByName,
      checkedByTitle:
        customSignatories?.checkedByTitle !== undefined
          ? customSignatories.checkedByTitle
          : checkedByTitle,
      checkedByOffice:
        customSignatories?.checkedByOffice !== undefined
          ? customSignatories.checkedByOffice
          : checkedByOffice,
      recommendingApprovalName:
        customSignatories?.recommendingApprovalName !== undefined
          ? customSignatories.recommendingApprovalName
          : recommendingApprovalName,
      recommendingApprovalTitle:
        customSignatories?.recommendingApprovalTitle !== undefined
          ? customSignatories.recommendingApprovalTitle
          : recommendingApprovalTitle,
      recommendingApprovalOffice:
        customSignatories?.recommendingApprovalOffice !== undefined
          ? customSignatories.recommendingApprovalOffice
          : recommendingApprovalOffice,
      approvedByName:
        customSignatories?.approvedByName !== undefined
          ? customSignatories.approvedByName
          : approvedByName,
      approvedByTitle:
        customSignatories?.approvedByTitle !== undefined
          ? customSignatories.approvedByTitle
          : approvedByTitle,
      approvedByOffice:
        customSignatories?.approvedByOffice !== undefined
          ? customSignatories.approvedByOffice
          : approvedByOffice,
      signatoryName:
        customSignatories?.signatoryName !== undefined
          ? customSignatories.signatoryName
          : signatoryName,
      signatoryTitle:
        customSignatories?.signatoryTitle !== undefined
          ? customSignatories.signatoryTitle
          : signatoryTitle,
      ratesVersion: 2,
      refAuto,
      refLetters,
      createdAt,
      abcMode,
      abcManual: appropriationAmount,
      discount,
      excludedTaxes,
      logo,
      useTenantLogo,
      signatures,
      grandTotal: totals.grandTotal,
      savedAt: Date.now(),
      attachments: extra?.attachments ?? attachments,
      scopeChosen: extra?.scopeChosen ?? scopeChosen,
      mcitOn: extra?.mcitOn ?? mcitOn,
      labor: extra && "labor" in extra ? extra.labor : labor,
      mcitRate,
      drReceivedByName: extra?.drReceivedByName ?? drReceivedByName,
      drInspectedByName: extra?.drInspectedByName ?? drInspectedByName,
    };
    try {
      // nothing changed since the last write: do not touch the "last saved" time
      const sig = JSON.stringify({ ...payload, savedAt: 0 });
      if (sig === lastSig.current) return;
      const first = lastSig.current === null;
      lastSig.current = sig;
      if (first && autoSaving.current) return; // just opened: remember the state, write nothing
      // keep fields this editor does not own (project link, soft delete ...)
      let existing: Record<string, unknown> = {};
      try {
        existing = JSON.parse(localStorage.getItem(storageKey) || "{}") || {};
      } catch {
        /* corrupt: overwritten */
      }
      localStorage.setItem(storageKey, JSON.stringify({ ...existing, ...payload }));
      try {
        const powItems = payload.items || [];
        const modeLabel = payload.docMode === "QUOTATION" ? "Quotation / RFQ" : "Program of Works (POW)";
        const powTitle = payload.projectTitle || payload.projectRefNo || projectScopeKey;
        recordDebouncedAudit(
          `pow_${tenantId}_${projectScopeKey}`,
          {
            tenantId,
            actor: { name: payload.preparedByName || "Authorized User" },
            action: "POW_UPDATE",
            entityType: payload.docMode === "QUOTATION" ? "QUOTATION" : "POW",
            entityId: projectScopeKey,
            entityName: `${modeLabel}: ${powTitle}`,
            summary: `Updated ${modeLabel} ${powTitle} (${powItems.length} items, duration: ${payload.projectDurationDays || "N/A"} days)`,
            details: {
              scope: projectScopeKey,
              docMode: payload.docMode,
              itemCount: powItems.length,
              refNo: payload.projectRefNo,
              durationDays: payload.projectDurationDays,
              appropriation: payload.appropriationAmount,
            },
          },
          2500,
        );
      } catch (_) {}
    } catch (e) {
      console.error("[POW] Save state error:", e);
    }
  };

  const handleApplySignatoryPreset = (
    type: "dpwh" | "lgu" | "company" | "reset",
  ) => {
    if (type === "dpwh") {
      const pName = "Engr. Mark Angelo D. Santos";
      const pTitle = "Project Engineer / Cost Estimator";
      const pPrc = "PRC Reg. No. 0149822 | PTR No. 8921044";
      const cName = "Engr. Carmela R. Bautista";
      const cTitle = "Chief, Planning & Design Section";
      const cOffice = "Planning & Design Section";
      const rName = "Engr. Roberto M. Gomez";
      const rTitle = "BAC Chairperson / Assistant District Engineer";
      const rOffice = "Bids and Awards Committee";
      const aName = propHeadOfProcuringEntity || "Hon. Juanito C. Dela Cruz";
      const aTitle =
        propHeadOfProcuringEntityPosition || "District Engineer / HOPE";
      const aOffice = "Office of the District Engineer";

      setPreparedByName(pName);
      setPreparedByTitle(pTitle);
      setPreparedByPrc(pPrc);
      setCheckedByName(cName);
      setCheckedByTitle(cTitle);
      setCheckedByOffice(cOffice);
      setRecommendingApprovalName(rName);
      setRecommendingApprovalTitle(rTitle);
      setRecommendingApprovalOffice(rOffice);
      setApprovedByName(aName);
      setApprovedByTitle(aTitle);
      setApprovedByOffice(aOffice);

      handleSaveState(undefined, undefined, undefined, {
        preparedByName: pName,
        preparedByTitle: pTitle,
        preparedByPrc: pPrc,
        checkedByName: cName,
        checkedByTitle: cTitle,
        checkedByOffice: cOffice,
        recommendingApprovalName: rName,
        recommendingApprovalTitle: rTitle,
        recommendingApprovalOffice: rOffice,
        approvedByName: aName,
        approvedByTitle: aTitle,
        approvedByOffice: aOffice,
      });
    } else if (type === "lgu") {
      const pName = "Engr. Dexter S. Tan";
      const pTitle = "City Engineer's Office / Estimator";
      const pPrc = "PRC Reg. No. 0188732 | PTR No. 9104521";
      const cName = "Engr. Luisa M. Soriano";
      const cTitle = "Assistant City Engineer";
      const cOffice = "City Engineering Office";
      const rName = "Atty. Gerardo P. Ramos";
      const rTitle = "BAC Chairperson / City Administrator";
      const rOffice = "City Bids and Awards Committee";
      const aName = "Hon. Maria Corazon E. Santos";
      const aTitle = "City Mayor / Head of Procuring Entity";
      const aOffice = "Office of the City Mayor";

      setPreparedByName(pName);
      setPreparedByTitle(pTitle);
      setPreparedByPrc(pPrc);
      setCheckedByName(cName);
      setCheckedByTitle(cTitle);
      setCheckedByOffice(cOffice);
      setRecommendingApprovalName(rName);
      setRecommendingApprovalTitle(rTitle);
      setRecommendingApprovalOffice(rOffice);
      setApprovedByName(aName);
      setApprovedByTitle(aTitle);
      setApprovedByOffice(aOffice);

      handleSaveState(undefined, undefined, undefined, {
        preparedByName: pName,
        preparedByTitle: pTitle,
        preparedByPrc: pPrc,
        checkedByName: cName,
        checkedByTitle: cTitle,
        checkedByOffice: cOffice,
        recommendingApprovalName: rName,
        recommendingApprovalTitle: rTitle,
        recommendingApprovalOffice: rOffice,
        approvedByName: aName,
        approvedByTitle: aTitle,
        approvedByOffice: aOffice,
      });
    } else if (type === "company") {
      if (tenant?.authorizedSignatory?.name) {
        setSignatoryName(tenant.authorizedSignatory.name);
      }
      if (tenant?.authorizedSignatory?.title) {
        setSignatoryTitle(tenant.authorizedSignatory.title);
      }
      handleSaveState(undefined, undefined, undefined, {
        signatoryName: tenant?.authorizedSignatory?.name || signatoryName,
        signatoryTitle: tenant?.authorizedSignatory?.title || signatoryTitle,
      });
    } else if (type === "reset") {
      setPreparedByName("");
      setPreparedByTitle("");
      setPreparedByPrc("");
      setCheckedByName("");
      setCheckedByTitle("");
      setCheckedByOffice("");
      setRecommendingApprovalName("");
      setRecommendingApprovalTitle("");
      setRecommendingApprovalOffice("");
      setApprovedByName("");
      setApprovedByTitle("");
      setApprovedByOffice("");
      handleSaveState(undefined, undefined, undefined, {
        preparedByName: "",
        preparedByTitle: "",
        preparedByPrc: "",
        checkedByName: "",
        checkedByTitle: "",
        checkedByOffice: "",
        recommendingApprovalName: "",
        recommendingApprovalTitle: "",
        recommendingApprovalOffice: "",
        approvedByName: "",
        approvedByTitle: "",
        approvedByOffice: "",
      });
    }
  };

  // "New POW" / "New Quotation": never relabels this document. The host opens a separate, 100% blank one;
  // this one stays saved exactly as it is (it is auto-saved on every edit).
  const handleNewDocument = (mode: PowDocumentMode) => {
    const wasEmpty = isPowDocEmpty({
      items,
      labor,
      texts: [
        procuringEntity,
        implementingOffice,
        projectTitle,
        projectRefNo,
        projectLocation,
        sourceOfFunds,
        projectDurationDays,
        priceValidity,
        deliveryPeriod,
        paymentTerms,
        warrantyTerms,
        canvasserName,
        checkedByName,
        recommendingApprovalName,
        approvedByName,
      ],
    });
    const label = MODE_LABEL[mode];
    if (
      !wasEmpty &&
      !window.confirm(
        `Start a new blank ${label}? Everything in the current one is already saved and stays in the POW transactions list; only what you have not saved yet is lost.`,
      )
    ) {
      return;
    }
    const tenantId = tenant?.id || "default";
    onNewDocument?.(mode, {
      storageKey: `bidocs_pow_${tenantId}_${projectScopeKey}`,
      torKey: `proj_pow_tor_pdf_${tenantId}_${projectScopeKey}`,
      wasEmpty,
    });
  };

  const handleSubmitForApproval = () => {
    // If the active user is the AMO / President, they are the highest authority of the system:
    // Auto-approve immediately without pending approval barrier
    if (
      isAmoOrPresidentRole(currentUser?.role) ||
      isApproverRole(currentUser?.role)
    ) {
      handleApproveAndSync("Officially authorized and approved by AMO / President");
      return;
    }

    const tenantKey = tenant?.id || "default";
    const nowStr = new Date().toLocaleString("en-PH");
    const subName =
      currentUser?.fullName || preparedByName || "Technical Estimator";
    const subRole = currentUser?.role
      ? getRoleDisplayName(currentUser.role)
      : "Technical Estimator";

    setApprovalStatus("PENDING_APPROVAL");
    setSubmittedByUserName(subName);
    setSubmittedByRole(subRole);
    setSubmittedAt(nowStr);

    const rec: DocumentApprovalRecord = {
      recordId: trackingNumber,
      docType: docMode === "POW" ? "POW" : "QUOTATION",
      status: "PENDING_APPROVAL",
      submittedBy: subName,
      submittedByRole: subRole,
      submittedAt: nowStr,
    };
    saveDocumentApproval(tenantKey, rec);

    handleSaveState(undefined, undefined, undefined, undefined, {
      approvalStatus: "PENDING_APPROVAL",
      submittedByUserName: subName,
      submittedByRole: subRole,
      submittedAt: nowStr,
    });

    setSyncNotification(
      `📩 Submitted for Approval! Tracking ID [${trackingNumber}] has been sent to AMO / President for review.`,
    );
  };

  const handleRevertToDraft = () => {
    const tenantKey = tenant?.id || "default";
    setApprovalStatus("DRAFT");
    const rec: DocumentApprovalRecord = {
      recordId: trackingNumber,
      docType: docMode === "POW" ? "POW" : "QUOTATION",
      status: "DRAFT",
    };
    saveDocumentApproval(tenantKey, rec);
    handleSaveState(undefined, undefined, undefined, undefined, {
      approvalStatus: "DRAFT",
    });
    setSyncNotification(`Document status reverted to DRAFT.`);
  };

  const handleApproveAndSync = (customNotes?: string) => {
    const tenantKey = tenant?.id || "default";
    const nowStr = new Date().toLocaleString("en-PH");
    const appName =
      currentUser?.fullName ||
      approvedByName ||
      "Authorized Managing Officer (AMO) / President";
    const appRole = currentUser?.role
      ? getRoleDisplayName(currentUser.role)
      : "AMO / President / Company Owner";

    setApprovalStatus("APPROVED");
    setApprovedAt(nowStr);
    setApprovedByUserName(appName);
    setApprovedByRole(appRole);
    if (customNotes) setApprovalNotes(customNotes);

    const rec: DocumentApprovalRecord = {
      recordId: trackingNumber,
      docType: docMode === "POW" ? "POW" : "QUOTATION",
      status: "APPROVED",
      submittedBy: submittedByUserName || preparedByName,
      submittedByRole: submittedByRole || "Technical Estimator",
      submittedAt: submittedAt,
      approvedBy: appName,
      approvedByRole: appRole,
      approvedAt: nowStr,
      notes: customNotes || approvalNotes,
    };
    saveDocumentApproval(tenantKey, rec);

    const registryKey = `bidocs_approved_pow_rfq_registry_${tenantKey}`;
    let registry: any[] = [];
    try {
      const existing = localStorage.getItem(registryKey);
      if (existing) registry = JSON.parse(existing);
    } catch (e) {}

    const currentRecord = {
      id: trackingNumber,
      trackingNumber,
      docMode,
      approvalStatus: "APPROVED",
      approvedAt: nowStr,
      approvedByName: appName,
      approvedByTitle: appRole,
      projectRefNo,
      projectTitle,
      procuringEntity,
      itemCount: items.length,
      grandTotal: totals.grandTotal,
      deliveryReceiptNo: `DR-${trackingNumber.replace(/^(POW|RFQ|QUOT)-/i, "")}`,
    };

    const filtered = registry.filter(
      (r: any) => r.trackingNumber !== trackingNumber,
    );
    filtered.push(currentRecord);
    try {
      localStorage.setItem(registryKey, JSON.stringify(filtered));
    } catch (e) {}

    {
      // Delivery Receipt record (Section VI is fed from Section VI itself, by tracking number)
      // 📦 AUTO-INPUT INTO DELIVERY RECEIPT (DR)
      const drNum = `DR-${trackingNumber.replace(/^(POW|RFQ|QUOT)-/i, "")}`;
      setDeliveryReceiptNo(drNum);

      const drRecord = {
        drNumber: drNum,
        referenceTrackingNo: trackingNumber,
        docMode,
        dateDelivered: todayStr,
        procuringEntity,
        deliveryLocation: projectLocation,
        contractorName,
        contractorAddress,
        contractorTin,
        contractorPhilgeps,
        canvasserName,
        items: calculatedRows.map((it, idx) => ({
          itemNo: it.itemNo || `Item ${idx + 1}`,
          description: it.description,
          brandModel: it.brandModel || "Compliant with TOR Specs",
          quantity: it.quantity,
          unit: it.unit,
          unitPrice:
            it.unitCost ||
            (it.quantity > 0 ? it.totalCost / it.quantity : it.totalCost),
          totalAmount: it.totalCost,
        })),
        totalAmount: totals.goodsTotal,
        signatories: {
          deliveredByName: signatoryName,
          deliveredByTitle: signatoryTitle,
          // optional: blank => the printed DR leaves hand-written name / signature / date lines
          receivedByName: drReceivedByName.trim(),
          receivedByTitle: "Authorized Receiving Personnel",
          inspectedByName: drInspectedByName.trim(),
        },
      };

      const drKeys = [
        projectScopeKey ? `bidocs_dr_${tenantKey}_${projectScopeKey}` : "",
        projectRefNo ? `bidocs_dr_${tenantKey}_${projectRefNo}` : "",
      ].filter(Boolean);

      drKeys.forEach((k) => {
        try {
          localStorage.setItem(k, JSON.stringify(drRecord));
        } catch (e) {}
      });

      setSyncNotification(
        `✅ Approved [${trackingNumber}] by ${appName}! Official Delivery Receipt ${drNum} generated and ready for direct purchase delivery.`,
      );
    }

    handleSaveState(undefined, undefined, undefined, undefined, {
      approvalStatus: "APPROVED",
      approvedAt: nowStr,
      approvedByUserName: appName,
      approvedByRole: appRole,
      approvalNotes: customNotes || approvalNotes,
    });
  };

  // --- Attached PDFs (stored in IndexedDB, not localStorage, so large files work) ---
  const watermarkKey = `bidocs_pow_wm_${tenant?.id || "default"}_${projectScopeKey}`;
  useEffect(() => {
    try {
      const raw = localStorage.getItem(watermarkKey);
      setWatermark(raw ? normalizeWatermark(JSON.parse(raw)) : DEFAULT_WATERMARK);
    } catch {
      setWatermark(DEFAULT_WATERMARK);
    }
  }, [watermarkKey]);
  const handleWatermarkChange = (next: WatermarkSettings) => {
    setWatermark(next);
    try {
      localStorage.setItem(watermarkKey, JSON.stringify(next));
    } catch {
      /* preference only */
    }
  };
  /** Procuring entity + project name/scope + project ref/id, or undefined when the watermark is off. */
  const watermarkSpec = (): WatermarkSpec | undefined => {
    if (!watermark.enabled) return undefined;
    const lines = buildWatermarkLines(procuringEntity, projectTitle, projectRefNo);
    return lines.length ? { lines, position: watermark.position } : undefined;
  };

  const attachmentDbKey = (id: string) => `pow_att_${tenant?.id || "default"}_${projectScopeKey}_${id}`;

  const readAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });

  const handleAttachFiles = async (files: File[]) => {
    setAttachBusy(true);
    const added: PowAttachment[] = [];
    try {
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
          alert(`"${file.name}" is not a PDF and was skipped.`);
          continue;
        }
        if (file.size > MAX_ATTACHMENT_BYTES) {
          alert(`"${file.name}" is larger than 500 MB and was skipped.`);
          continue;
        }
        try {
          const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await savePdfData(attachmentDbKey(id), await readAsDataUrl(file));
          added.push({ id, name: file.name, size: file.size, uploadedAt: new Date().toISOString() });
        } catch (e) {
          console.error("[POW] attachment upload failed", e);
          alert(`"${file.name}" could not be saved (browser storage may be full).`);
        }
      }
    } finally {
      setAttachBusy(false);
    }
    if (added.length) {
      const next = [...attachments, ...added];
      setAttachments(next);
      handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, { attachments: next });
    }
  };

  const handleRemoveAttachment = async (a: PowAttachment) => {
    if (!window.confirm(`Remove "${a.name}" from this document?`)) return;
    await deletePdfData(attachmentDbKey(a.id)).catch(console.error);
    const next = attachments.filter((x) => x.id !== a.id);
    setAttachments(next);
    handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, { attachments: next });
  };

  const handleViewAttachment = async (a: PowAttachment) => {
    const data = await loadPdfData(attachmentDbKey(a.id)).catch(() => undefined);
    if (!data) {
      alert("This attachment could not be loaded.");
      return;
    }
    const blob = await (await fetch(data)).blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const handleAddItem = () => {
    const defaultMat = 50000;
    const newItem: PowItem = {
      id: `pow-item-${Date.now()}`,
      itemNo: `Item ${items.length + 1}`,
      part:
        docMode === "POW"
          ? "PART B: OTHER GENERAL REQUIREMENTS"
          : "GENERAL SPECIFICATIONS",
      description:
        docMode === "POW"
          ? "New Scope of Work / Construction Activity"
          : "Brand New Equipment / Delivery & Services",
      brandModel:
        docMode === "QUOTATION" ? "Standard OEM / Compliant Model" : "",
      quantity: 1.0,
      unit: docMode === "POW" ? "l.s." : "units",
      materialCost: defaultMat,
      ...autoRateFields(projectTaxCategory),
      retentionRate: retentionRate !== undefined ? retentionRate : 5,
      statementOfCompliance: "COMPLY",
    };
    const updated = [...items, newItem];
    setItems(updated);
    handleSaveState(updated);
  };

  const handleRemoveItem = (id: string) => {
    const updated = items.filter((it) => it.id !== id);
    setItems(updated);
    handleSaveState(updated);
  };

  const handleUpdateItem = (id: string, field: keyof PowItem, val: any) => {
    const updated = items.map((it) =>
      it.id === id ? { ...it, [field]: val } : it,
    );
    setItems(updated);
    handleSaveState(updated);
  };

  const handleUpdateItemMultiple = (id: string, updates: Partial<PowItem>) => {
    const updated = items.map((it) =>
      it.id === id ? { ...it, ...updates } : it,
    );
    setItems(updated);
    handleSaveState(updated);
  };

  const handleRetentionRateChange = (pct: number, autoApplyToAll = false) => {
    const clamped = Math.max(0, Math.min(10, Math.round(pct * 10) / 10));
    setRetentionRate(clamped);
    if (autoApplyToAll) {
      const updated = items.map((it) => ({
        ...it,
        retentionRate: clamped,
        ...(it.customUnitCost !== undefined ? { customUnitCost: undefined } : {}),
      }));
      setItems(updated);
      handleSaveState(
        updated,
        undefined,
        undefined,
        undefined,
        undefined,
        { retentionRate: clamped },
      );
    } else {
      handleSaveState(
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { retentionRate: clamped },
      );
    }
  };

  // Step 1 of a new matrix: Goods or Infra. Every automatic rate follows this choice.
  const handleChooseScope = (cat: ProjectTaxCategory) => {
    const updated = applyAutoRates(items, cat);
    setProjectTaxCategory(cat);
    setItems(updated);
    setScopeChosen(true);
    handleSaveState(
      updated,
      undefined,
      undefined,
      undefined,
      undefined,
      { projectTaxCategory: cat },
      { scopeChosen: true },
    );
  };

  // ─── Optional labor line ("Add Labor" button, matrix toolbar only) ───────────
  const laborTotalFor = (next: PowLabor | null): number => {
    const tier = ocmTierFor(itemsMaterialTotal + laborBaseAmount(next, itemsMaterialTotal));
    return (
      computeLaborLine(next, itemsMaterialTotal, projectTaxCategory, tier.rate, mcitRate, pricingOpts)
        ?.result.totalCost ?? 0
    );
  };

  const openLaborModal = () => {
    setLaborDraft(
      labor ?? { description: DEFAULT_LABOR_DESCRIPTION, mode: "pct", pct: 35, amount: 0 },
    );
    setShowLaborModal(true);
  };

  const handleSaveLabor = () => {
    if (!laborDraft) return;
    if (!(laborBaseAmount(laborDraft, itemsMaterialTotal) > 0)) {
      alert(
        laborDraft.mode === "pct"
          ? "Enter a labor % above 0 (and add materials first), or switch to a fixed amount."
          : "Enter a labor amount above 0.",
      );
      return;
    }
    const next: PowLabor = {
      ...laborDraft,
      description: laborDraft.description.trim() || DEFAULT_LABOR_DESCRIPTION,
    };
    setLabor(next);
    setShowLaborModal(false);
    handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, {
      labor: next,
    });
    setSyncNotification(
      `Labor added: ₱${fmtPeso(laborBaseAmount(next, itemsMaterialTotal))} before taxes (priced with OCM, W.Tax, EW.Tax, RET, VAT${mcitOn ? ", MCIT" : ""}).`,
    );
  };

  const handleRemoveLabor = () => {
    setLabor(null);
    setShowLaborModal(false);
    setLaborDraft(null);
    handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, {
      labor: null,
    });
    setSyncNotification("Labor removed.");
  };

  /** Resets every row to the automatic rates (OCM tier, W.Tax 5, EW.Tax 1/2, VAT 12, RET 5, W.M 10, Warranty 25, Delivery 6). */
  const handleApplyAutoRatesAll = () => {
    const updated = applyAutoRates(items, projectTaxCategory).map((it) => ({
      ...it,
      ...(it.customUnitCost !== undefined ? { customUnitCost: undefined } : {}),
    }));
    setItems(updated);
    setRetentionRate(5);
    handleSaveState(
      updated,
      undefined,
      undefined,
      undefined,
      undefined,
      { retentionRate: 5 },
    );
    setSyncNotification(
      `Auto rates applied to ${updated.length} rows (${projectTaxCategory === "INFRA" ? "Infra" : "Goods"}).`,
    );
  };

  // The print sheets only exist while their tab is open; switch to it (and wait for the render) when needed.
  const ensureSheet = async (
    id: string,
    tab: PowTabType,
  ): Promise<HTMLElement | null> => {
    let el = document.getElementById(id);
    if (el) return el;
    setActiveTab(tab);
    for (let i = 0; i < 40 && !el; i++) {
      await new Promise((r) => setTimeout(r, 50));
      el = document.getElementById(id);
    }
    return el;
  };

  // Legal page: 13" x 8.5" (936 x 612 pt) landscape or portrait
  const powPageSize = () =>
    printOrientation === "landscape"
      ? { pageWidth: 936, pageHeight: 612 }
      : { pageWidth: 612, pageHeight: 936 };

  const generatePowPdfDataUrl = async (): Promise<string | null> => {
    const printArea = await ensureSheet("pow-print-sheet", "print");
    if (!printArea) return null;

    const canvas = await html2canvas(printArea, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      backgroundColor: "#ffffff",
    });

    // Fills the page width with a small margin and flows over as many pages as needed (no tiny centered block).
    const powPdfBytes = await canvasToFullPagePdf(canvas, {
      ...powPageSize(),
      breakYs: collectBreakYs(printArea, 2),
      watermark: watermarkSpec(),
    });
    const powDataUrl = await bytesToDataUrl(powPdfBytes);

    // If append TOR PDF is enabled and uploaded, combine them seamlessly
    const attachmentUnits: ExportDocumentUnit[] = [];
    for (const a of attachments) {
      const data = await loadPdfData(attachmentDbKey(a.id)).catch(() => undefined);
      if (data) attachmentUnits.push({ title: `Attachment: ${a.name}`, fileSource: data });
    }

    if ((appendTorToPdf && torPdfDataUrl) || attachmentUnits.length > 0) {
      const units: ExportDocumentUnit[] = [
        {
          title:
            docMode === "POW"
              ? "Program of Work (POW) Statutory Sheet"
              : "Price Quotation (RFQ) Formal Sheet",
          fileSource: powDataUrl,
        },
        ...(appendTorToPdf && torPdfDataUrl
          ? [{ title: "Attached Terms of Reference (TOR)", fileSource: torPdfDataUrl }]
          : []),
        ...attachmentUnits,
      ];

      const mergedDataUrl = await buildMergedThreeLayerPdfDataUrl(
        units,
        `${projectRefNo}_${docMode === "POW" ? "PROGRAM_OF_WORK" : "PRICE_QUOTATION"}_COMPLETE.pdf`,
      );
      return mergedDataUrl;
    }

    return powDataUrl;
  };

  const downloadPowPdf = async (): Promise<boolean> => {
    const dataUrl = await generatePowPdfDataUrl();
    if (!dataUrl) {
      alert("Could not generate document PDF. Please check form fields.");
      return false;
    }
    triggerDownload(dataUrl, powFileName(projectRefNo, docMode, "pdf", trackingNumber));
    return true;
  };

  const downloadPowWord = async (): Promise<boolean> => {
    const sheet = await ensureSheet("pow-print-sheet", "print");
    if (!sheet) {
      alert("Could not build the Word document. Please open the print sheet and retry.");
      return false;
    }
    downloadWordDoc(sheet, powFileName(projectRefNo, docMode, "doc", trackingNumber), {
      title: docMode === "POW" ? "Program of Work" : "Price Quotation",
      ...powPageSize(),
      watermark: watermarkSpec(),
    });
    return true;
  };

  /** One click: PDF, Word, or both files. */
  const handleDownload = async (format: "pdf" | "word" | "both") => {
    setShowDownloadMenu(false);
    setDownloadFormat(format);
    try {
      localStorage.setItem("bidocs_pow_download_format", format);
    } catch {
      /* preference only */
    }
    setIsExporting(true);
    try {
      if (format !== "word") await downloadPowPdf();
      if (format !== "pdf") {
        if (format === "both") await new Promise((r) => setTimeout(r, 400));
        await downloadPowWord();
      }
      auditPowEvent({
        tenantId: tenant?.id || "default",
        kind: "DOWNLOAD",
        mode: docMode,
        entityId: projectRefNo || trackingNumber,
        name: projectRefNo || projectTitle || trackingNumber,
        actor: currentUser?.fullName,
        summary: `Downloaded ${MODE_LABEL[docMode]} ${projectRefNo} (${format === "both" ? "PDF + Word" : format.toUpperCase()})`,
        details: { refNo: projectRefNo, trackingNumber, format },
      });
    } catch (e) {
      console.error("[POW] Download error:", e);
      alert("Failed to compile the document.");
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadDrPdf = async () => {
    setIsExportingDr(true);
    try {
      const printArea = await ensureSheet("dr-print-sheet", "dr");
      if (!printArea) {
        alert("Delivery receipt print sheet not found.");
        return;
      }
      // Legal Portrait: 612pt x 936pt (8.5" x 13" at 72dpi)
      const canvas = await html2canvas(printArea, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: "#ffffff",
      });
      const pdfBytes = await canvasToFullPagePdf(canvas, {
        pageWidth: 612,
        pageHeight: 936,
        breakYs: collectBreakYs(printArea, 2),
        watermark: watermarkSpec(),
      });
      triggerDownload(await bytesToDataUrl(pdfBytes), powFileName(projectRefNo || deliveryReceiptNo, "DELIVERY_RECEIPT", "pdf"));
    } catch (e) {
      console.error("[DR] Download PDF error:", e);
      alert("Failed to compile Delivery Receipt PDF.");
    } finally {
      setIsExportingDr(false);
    }
  };

  const handleDownloadDrWord = async () => {
    setIsExportingDr(true);
    try {
      const printArea = await ensureSheet("dr-print-sheet", "dr");
      if (!printArea) {
        alert("Delivery receipt print sheet not found.");
        return;
      }
      downloadWordDoc(printArea, powFileName(projectRefNo || deliveryReceiptNo, "DELIVERY_RECEIPT", "doc"), {
        title: "Delivery Receipt",
        pageWidth: 612,
        pageHeight: 936,
        watermark: watermarkSpec(),
      });
    } catch (e) {
      console.error("[DR] Download Word error:", e);
      alert("Failed to build Delivery Receipt Word file.");
    } finally {
      setIsExportingDr(false);
    }
  };

  /**
   * Save: stores the document and shows it in the POW transactions list. It never downloads anything.
   * (Only the project dialog, which hands a PDF to the project records through onSaveAndComplete, builds one.)
   */
  const handleSaveAndCompleteFlow = async () => {
    setIsSaving(true);
    try {
      handleSaveState();
      const tenantId = tenant?.id || "default";
      if (onSaveAndComplete) {
        const finalPdf = await generatePowPdfDataUrl();
        onSaveAndComplete(
          finalPdf || undefined,
          `${projectRefNo} - ${docMode === "POW" ? "Program of Work (POW)" : "Formal Price Quotation (RFQ)"} with TOR`,
          projectRefNo,
          projectTitle,
        );
      }
      auditPowEvent({
        tenantId,
        kind: "UPDATE",
        mode: docMode,
        entityId: projectRefNo || trackingNumber,
        name: projectRefNo || projectTitle || trackingNumber,
        actor: currentUser?.fullName || preparedByName || "User",
        summary: `Saved ${docMode === "POW" ? "Program of Work" : "Price Quotation"}: ${projectRefNo} (₱${totals.grandTotal.toLocaleString("en-US", { minimumFractionDigits: 2 })})`,
        details: { refNo: projectRefNo, trackingNumber, grandTotal: totals.grandTotal, itemCount: items.length },
      });
      setSyncNotification(
        `Saved ${projectRefNo || trackingNumber}. Find it under POW transactions (Dashboard); download it from there or from the Download menu when you want a file.`,
      );
      setSaveSuccessModal(true);
    } catch (e) {
      console.error("[POW] Save error:", e);
      alert("Failed to save document.");
    } finally {
      setIsSaving(false);
    }
  };

  // Autosave: state changes are written shortly after the last edit (never downloads anything)
  const saveRef = useRef(handleSaveState);
  saveRef.current = handleSaveState;
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => {
      autoSaving.current = true;
      try {
        saveRef.current();
      } finally {
        autoSaving.current = false;
      }
    }, 500);
    return () => clearTimeout(t);
  });

  // The reference follows the procuring entity until the user types over it
  useEffect(() => {
    if (!loaded || !refAuto) return;
    const r = generateAutoRefNo(procuringEntity, new Date(createdAt), docMode, refLetters);
    if (r !== projectRefNo) setProjectRefNo(r);
  }, [loaded, refAuto, procuringEntity, refLetters, createdAt, docMode]);

  // Dashboard "Download": export once loaded, then report back
  const exportRan = useRef(false);
  useEffect(() => {
    if (!autoExport || !loaded || exportRan.current) return;
    exportRan.current = true;
    const t = setTimeout(async () => {
      await handleDownload(autoExport);
      onAutoExportDone?.();
    }, 700);
    return () => clearTimeout(t);
  }, [loaded, autoExport]);

  /** One DR signature column. Blank name => empty line to be written by hand after printing. */
  const renderDrSignature = (
    title: string,
    name: string,
    role: string,
    org: string,
    sig?: string,
  ) => (
    <div>
      <p className="uppercase text-slate-500 mb-1">{title}</p>
      <p className="text-[7pt]">{role}</p>
      <p className="text-[6.5pt] text-slate-500 mb-2">{org}</p>
      {(
        [
          ["Name", name],
          ["Signature", ""],
          ["Date", ""],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="mt-3">
          {label === "Signature" && sig ? <PrintedSignature src={sig} height={30} /> : null}
          <p
            className="font-bold uppercase border-b border-black text-center"
            style={{ minHeight: "22px", paddingBottom: "2px" }}
          >
            {value}
          </p>
          <p className="text-[6.5pt] text-slate-500">{label}</p>
        </div>
      ))}
    </div>
  );

  /** Printed labor scope and amount in words (only when labor was added). */
  const renderLaborNote = () =>
    labor && totals.laborLine ? (
      <div className="text-[7.5pt] border border-black p-2 mb-4 bg-slate-50" data-pdf-break>
        <p className="font-bold underline mb-0.5">LABOR</p>
        <p className="italic">Scope: {labor.description}</p>
        <p>
          Labor before taxes: <strong>₱{fmtPeso(totals.laborLine.base)}</strong> ({totals.laborLine.pctText}) ·
          priced with OCM {totals.laborLine.rates.ocmRate}%, W.Tax {totals.laborLine.rates.wTaxRate}%, EW.Tax{" "}
          {totals.laborLine.rates.ewTaxRate}%, RET {totals.laborLine.rates.retentionRate}%
          {pricingOpts.vatable ? `, VAT ${totals.laborLine.rates.vatRate}%` : ""}
          {mcitOn ? `, MCIT ${totals.laborLine.rates.mcitRate}%` : ""} = <strong>₱{fmtPeso(totals.laborLine.result.totalCost)}</strong>
        </p>
        <p className="font-semibold">
          Labor amount in words: {labor.wordsOverride?.trim() || numberToWords(totals.laborLine.base)}
        </p>
      </div>
    ) : null;

  /** "How to read this sheet": plain-English meaning of every column (see utils/powLegend.ts). */
  const renderPowLegend = (variant: "screen" | "print") => {
    // removed taxes / add-ons disappear from the legend too
    const legendHidden = new Set<string>([
      ...(excludedTaxes.includes("ocm") ? ["OCM%"] : []),
      ...(excludedTaxes.includes("wTax") ? ["W.Tax%"] : []),
      ...(excludedTaxes.includes("ewTax") ? ["EW.TAX%"] : []),
      ...(excludedTaxes.includes("retention") ? ["RET%"] : []),
      ...(excludedTaxes.includes("markup") ? ["W.M%"] : []),
      ...(excludedTaxes.includes("warranty") ? ["Warr.%"] : []),
      ...(excludedTaxes.includes("delivery") ? ["Deliv.%"] : []),
      ...(taxType === "NON_VAT" ? ["VAT%"] : []),
      ...(!mcitOn ? ["MCIT%"] : []),
    ]);
    const print = variant === "print";
    const cell = print ? "border border-black p-1 align-top" : "border border-slate-700 px-3 py-1.5 align-top";
    return (
      <table
        className={
          print
            ? "w-full text-[6.5pt] border-collapse border border-black mb-4"
            : "w-full text-xs border-collapse border border-slate-700 text-slate-300"
        }
        data-pdf-break
      >
        <thead>
          <tr className={print ? "bg-slate-100 font-bold" : "bg-slate-800 font-bold text-slate-200"}>
            <th colSpan={3} className={`${cell} text-left uppercase`}>
              How to read this sheet / Meaning of columns
            </th>
          </tr>
          <tr className={print ? "bg-slate-50 font-bold" : "bg-slate-900 font-bold text-slate-200"}>
            <th className={`${cell} text-left w-40`}>Column</th>
            <th className={`${cell} text-left`}>What it means</th>
            <th className={`${cell} text-left`}>How this sheet computes it</th>
          </tr>
        </thead>
        <tbody>
          {POW_LEGEND.filter((e) => !legendHidden.has(e.key)).map((e) => (
            <tr key={e.key}>
              <td className={`${cell} font-bold`}>
                {e.key} <span className="font-normal">({e.name})</span>
              </td>
              <td className={cell}>{e.meaning}</td>
              <td className={cell}>{e.how}</td>
            </tr>
          ))}
          {labor && totals.laborLine && (
            <tr>
              <td className={`${cell} font-bold`}>Labor <span className="font-normal">(optional line)</span></td>
              <td className={cell}>Labor cost you added for this job, shown as its own line.</td>
              <td className={cell}>
                Base = % of total materials or a fixed amount, then OCM, W.Tax, EW.Tax, RET, VAT (and MCIT if ON) are
                added like any other line. W.M, Warr. and Deliv. do not apply to labor.
              </td>
            </tr>
          )}
          <tr>
            <td colSpan={3} className={`${cell} italic`}>
              {legendExample()}
            </td>
          </tr>
        </tbody>
      </table>
    );
  };

  /** Bottom-of-sheet totals with percentages: shown on screen and printed on PDF / Word. */
  const renderPricingSummary = (variant: "screen" | "print") => {
    const s = totals.summary;
    const rateOf = (pick: (r: (typeof calculatedRows)[number]["rates"]) => number) =>
      describeRates(calculatedRows.map((r) => pick(r.rates)));
    const taxDetail: [string, string, number][] = [
      ["W.Tax", rateOf((x) => x.wTaxRate), s.totalWTax],
      ["EW.Tax", rateOf((x) => x.ewTaxRate), s.totalEwTax],
      [
        "VAT",
        taxType === "VATABLE" ? rateOf((x) => x.vatRate) : "0%",
        s.totalVat,
      ],
    ];
    const print = variant === "print";
    const cell = print
      ? "border border-black p-1"
      : "border border-slate-700 px-3 py-1.5";
    return (
      <table
        className={
          print
            ? "w-full text-[8pt] border-collapse border border-black mb-4"
            : "w-full text-xs border-collapse border border-slate-700 text-slate-200"
        }
        data-pdf-break
      >
        <thead>
          <tr className={print ? "bg-slate-100 font-bold" : "bg-slate-800 font-bold"}>
            <th colSpan={2} className={`${cell} text-left uppercase`}>
              Summary of Costs (with rates)
            </th>
            <th className={`${cell} text-right w-40`}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((l) => (
            <React.Fragment key={l.key}>
              <tr>
                <td colSpan={2} className={`${cell} text-left font-semibold`}>
                  {summaryLineText(l)}
                </td>
                <td className={`${cell} text-right font-mono`}>₱{fmtPeso(l.amount)}</td>
              </tr>
              {l.key === "taxes" &&
                taxDetail.map(([name, pct, amt]) => (
                  <tr key={name}>
                    <td className={`${cell} w-8`} />
                    <td className={`${cell} text-left italic`}>
                      {name} ({pct})
                    </td>
                    <td className={`${cell} text-right font-mono`}>₱{fmtPeso(amt)}</td>
                  </tr>
                ))}
            </React.Fragment>
          ))}
          <tr className={print ? "bg-slate-100 font-bold" : "bg-slate-800 font-bold"}>
            <td colSpan={2} className={`${cell} text-right uppercase`}>
              {docMode === "POW" ? "Total Program of Work" : "Total Quotation Offer"}
              {pricingOpts.vatable ? " (VAT 12% on top)" : " (Non-VAT)"}
            </td>
            <td className={`${cell} text-right font-mono`}>₱{fmtPeso(s.grandTotal)}</td>
          </tr>
        </tbody>
      </table>
    );
  };

  const renderSignatoriesEditor = (context: "full-tab" | "embedded") => (
    <div
      className={`p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-6 ${context === "embedded" ? "mt-6 shadow-xl" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-blue-500/20 text-blue-400 flex items-center justify-center font-bold">
            <UserCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <span>
                {docMode === "POW"
                  ? "Statutory Signatories & Approvals (4-Tier Hierarchy)"
                  : "Quotation Canvass & Bidder Signatories"}
              </span>
              <span className="text-[10px] font-normal px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                Live Synchronized
              </span>
            </h3>
            <p className="text-xs text-slate-400">
              {docMode === "POW"
                ? "Update the 4 official signatories below (names, designations, PRC licenses, offices). Changes appear live on the document and Legal PDF."
                : "Update the official Government Canvasser and Bidder Authorized Representative details."}
            </p>
          </div>
        </div>

        {docMode === "POW" && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400 font-medium">
              Quick Presets:
            </span>
            <button
              type="button"
              onClick={() => handleApplySignatoryPreset("dpwh")}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-blue-400 border border-slate-700 cursor-pointer transition"
            >
              DPWH Standard
            </button>
            <button
              type="button"
              onClick={() => handleApplySignatoryPreset("lgu")}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-purple-400 border border-slate-700 cursor-pointer transition"
            >
              LGU Standard
            </button>
            <button
              type="button"
              onClick={() => handleApplySignatoryPreset("reset")}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-400 border border-slate-700 cursor-pointer transition"
            >
              Clear All
            </button>
          </div>
        )}
      </div>

      {docMode === "POW" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Tier 1: Prepared By */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                1. Prepared by
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                Estimator
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Full Name &amp; Title
              </label>
              <input
                type="text"
                value={preparedByName}
                onChange={(e) => {
                  setPreparedByName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    preparedByName: e.target.value,
                  });
                }}
                placeholder="e.g. Engr. Mark Angelo D. Santos"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Designation / Role
              </label>
              <input
                type="text"
                value={preparedByTitle}
                onChange={(e) => {
                  setPreparedByTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    preparedByTitle: e.target.value,
                  });
                }}
                placeholder="e.g. Project Engineer / Cost Estimator"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                PRC / PTR Registration
              </label>
              <input
                type="text"
                value={preparedByPrc}
                onChange={(e) => {
                  setPreparedByPrc(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    preparedByPrc: e.target.value,
                  });
                }}
                placeholder="e.g. PRC Reg. No. 0149822 | PTR No. 8921044"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Tier 2: Checked & Reviewed By */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                2. Checked / Reviewed by
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                Section Chief
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Full Name &amp; Title
              </label>
              <input
                type="text"
                value={checkedByName}
                onChange={(e) => {
                  setCheckedByName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    checkedByName: e.target.value,
                  });
                }}
                placeholder="e.g. Engr. Carmela R. Bautista"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Designation / Role
              </label>
              <input
                type="text"
                value={checkedByTitle}
                onChange={(e) => {
                  setCheckedByTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    checkedByTitle: e.target.value,
                  });
                }}
                placeholder="e.g. Chief, Planning & Design Section"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Office / Division
              </label>
              <input
                type="text"
                value={checkedByOffice}
                onChange={(e) => {
                  setCheckedByOffice(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    checkedByOffice: e.target.value,
                  });
                }}
                placeholder="e.g. Planning & Design Section"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Tier 3: Recommending Approval */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                3. Recommending Approval
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                BAC Chair
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Full Name &amp; Title
              </label>
              <input
                type="text"
                value={recommendingApprovalName}
                onChange={(e) => {
                  setRecommendingApprovalName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    recommendingApprovalName: e.target.value,
                  });
                }}
                placeholder="e.g. Engr. Roberto M. Gomez"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Designation / Role
              </label>
              <input
                type="text"
                value={recommendingApprovalTitle}
                onChange={(e) => {
                  setRecommendingApprovalTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    recommendingApprovalTitle: e.target.value,
                  });
                }}
                placeholder="e.g. BAC Chairperson / Assistant District Engineer"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Office / Committee
              </label>
              <input
                type="text"
                value={recommendingApprovalOffice}
                onChange={(e) => {
                  setRecommendingApprovalOffice(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    recommendingApprovalOffice: e.target.value,
                  });
                }}
                placeholder="e.g. Bids and Awards Committee"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-amber-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Tier 4: Approved by HOPE */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-purple-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-purple-500" />
                4. Approved by
              </span>
              <span className="text-[10px] text-slate-500 font-mono">HOPE</span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Full Name &amp; Title
              </label>
              <input
                type="text"
                value={approvedByName}
                onChange={(e) => {
                  setApprovedByName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    approvedByName: e.target.value,
                  });
                }}
                placeholder="e.g. Hon. Juanito C. Dela Cruz"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-purple-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Designation / Role
              </label>
              <input
                type="text"
                value={approvedByTitle}
                onChange={(e) => {
                  setApprovedByTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    approvedByTitle: e.target.value,
                  });
                }}
                placeholder="e.g. Head of Procuring Entity (HOPE) / District Engineer"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-purple-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Office / Entity
              </label>
              <input
                type="text"
                value={approvedByOffice}
                onChange={(e) => {
                  setApprovedByOffice(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    approvedByOffice: e.target.value,
                  });
                }}
                placeholder="e.g. Head of the Procuring Entity"
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-purple-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      ) : (
        /* Quotation Signatories (Canvasser & Bidder AMO) */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Canvassed by */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Canvassed &amp; Acknowledged by
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                Government Side
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Canvasser Name
              </label>
              <input
                type="text"
                value={canvasserName}
                onChange={(e) => {
                  setCanvasserName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    canvasserName: e.target.value,
                  });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Designation / Role
              </label>
              <input
                type="text"
                value={canvasserTitle}
                onChange={(e) => {
                  setCanvasserTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    canvasserTitle: e.target.value,
                  });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Procuring Agency / Unit
              </label>
              <input
                type="text"
                value={canvasserOffice}
                onChange={(e) => {
                  setCanvasserOffice(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    canvasserOffice: e.target.value,
                  });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {/* Submitted by Bidder */}
          <div className="p-4 rounded-xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-blue-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                Submitted by (Authorized Managing Officer)
              </span>
              <span className="text-[10px] text-slate-500 font-mono">
                Bidder Side
              </span>
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Signatory Full Name
              </label>
              <input
                type="text"
                value={signatoryName}
                onChange={(e) => {
                  setSignatoryName(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    signatoryName: e.target.value,
                  });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-medium focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                Position / Official Title
              </label>
              <input
                type="text"
                value={signatoryTitle}
                onChange={(e) => {
                  setSignatoryTitle(e.target.value);
                  handleSaveState(undefined, undefined, undefined, {
                    signatoryTitle: e.target.value,
                  });
                }}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  Company TIN
                </label>
                <input
                  type="text"
                  value={contractorTin}
                  onChange={(e) => {
                    setContractorTin(e.target.value);
                    handleSaveState();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  PhilGEPS No.
                </label>
                <input
                  type="text"
                  value={contractorPhilgeps}
                  onChange={(e) => {
                    setContractorPhilgeps(e.target.value);
                    handleSaveState();
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}
      <div className="pt-4 border-t border-slate-800 space-y-3">
        <p className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
          Signatures (draw with mouse / finger, or upload an image) - printed above each name line
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(docMode === "POW"
            ? ([
                ["preparedBy", "Prepared by"],
                ["checkedBy", "Checked / Reviewed by"],
                ["recommending", "Recommending Approval"],
                ["approvedBy", "Approved by"],
              ] as const)
            : ([
                ["canvasser", "Canvassed & Acknowledged by"],
                ["submitter", "Submitted by / Authorized Representative"],
              ] as const)
          ).map(([k, label]) => (
            <SignatureField key={k} label={label} value={signatures[k]} tenantId={tenant?.id} onChange={(v) => setSignature(k, v)} />
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full max-h-[92vh] bg-slate-950 text-slate-100 rounded-2xl overflow-hidden border border-slate-800 shadow-2xl">
      {/* Top Header Bar */}
      <div className="px-3 sm:px-6 py-4 bg-slate-900 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 shrink-0 rounded-xl flex items-center justify-center font-bold border transition ${
              docMode === "POW"
                ? "bg-blue-600/20 border-blue-500/30 text-blue-400"
                : "bg-emerald-600/20 border-emerald-500/30 text-emerald-400"
            }`}
          >
            {docMode === "POW" ? (
              <FileSpreadsheet className="w-5 h-5" />
            ) : (
              <Receipt className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-white tracking-wide">
                {docMode === "POW"
                  ? "PROGRAM OF WORK (POW)"
                  : "FORMAL PRICE QUOTATION (RFQ)"}
              </h2>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                  docMode === "POW"
                    ? "bg-blue-500/20 text-blue-400 border-blue-500/30"
                    : "bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
                }`}
              >
                {docMode === "POW"
                  ? "RA 9184 & RA 12009 / DPWH Standard"
                  : "Section 53.9 SVP / Sec 52 Shopping"}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {docMode === "POW"
                ? "Itemized Detailed Cost Estimate and Direct vs Indirect Markups"
                : "Official Government Supplier Price Canvass, Brand/Model Specifications, and Delivery Undertaking"}
            </p>
          </div>
        </div>

        {/* Dual Mode Switcher & Top Actions */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* This document's type + explicit New buttons (each starts a separate, 100% blank document) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                docMode === "POW"
                  ? "bg-blue-600/20 text-blue-300 border-blue-500/40"
                  : "bg-emerald-600/20 text-emerald-300 border-emerald-500/40"
              }`}
            >
              {docMode === "POW" ? "POW" : "RFQ"}
            </span>
            {onNewDocument &&
              newModes.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => handleNewDocument(m)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 text-white shadow cursor-pointer transition ${
                    m === "POW" ? "bg-blue-600 hover:bg-blue-500" : m === "QUOTATION" ? "bg-emerald-600 hover:bg-emerald-500" : m === "INVOICE" ? "bg-violet-600 hover:bg-violet-500" : "bg-amber-600 hover:bg-amber-500"
                  }`}
                  title={`Start a brand-new blank ${MODE_LABEL[m]}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{m === "POW" ? "New POW" : m === "QUOTATION" ? "New Quotation" : m === "INVOICE" ? "New Invoice" : "New DR"}</span>
                </button>
              ))}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowDownloadMenu((v) => !v)}
              disabled={isExporting}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition disabled:opacity-50 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 shadow-sm"
              title="Download as PDF, Word, or both"
              aria-haspopup="menu"
              aria-expanded={showDownloadMenu}
            >
              <Download className="w-4 h-4 text-emerald-400" />
              <span>{isExporting ? "Compiling..." : "Download"}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
            {showDownloadMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1 w-56 z-40 rounded-xl border border-slate-700 bg-slate-900 shadow-2xl p-1 text-xs"
              >
                {(
                  [
                    ["both", "PDF + Word (2 files)"],
                    ["pdf", "PDF only (.pdf)"],
                    ["word", "Word only (.doc)"],
                  ] as const
                ).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    role="menuitem"
                    onClick={() => handleDownload(fmt)}
                    className={`w-full text-left px-3 py-2 rounded-lg cursor-pointer transition hover:bg-slate-800 ${
                      downloadFormat === fmt ? "text-emerald-300 font-bold" : "text-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={handleSaveAndCompleteFlow}
            disabled={isSaving}
            className={`px-4 py-1.5 rounded-xl text-xs font-semibold text-white shadow-lg flex items-center gap-2 cursor-pointer transition disabled:opacity-50 ${
              docMode === "POW"
                ? "bg-blue-600 hover:bg-blue-500 shadow-blue-600/20"
                : "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/20"
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {isSaving
                ? "Saving..."
                : "Save"}
            </span>
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer transition"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Tracking Identifier & Workflow Routing Strip */}
      <div className="px-3 sm:px-6 py-2.5 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-blue-400" />
            <span>TRACKING ID:</span>
          </span>
          <div className="flex items-center gap-1.5">
            <div
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700/80 text-white font-mono font-bold text-xs select-all shadow-inner cursor-default"
              title="System Auto-Generated Immutable Tracking ID (Cannot be edited or changed)"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="text-blue-300 tracking-wider font-extrabold">
                {trackingNumber.replace(/^(POW|RFQ|QUOT)-?/i, "")}
              </span>
              <span className="text-[9px] font-sans font-semibold text-slate-400 bg-slate-800/90 px-1.5 py-0.5 rounded border border-slate-700/60 uppercase tracking-tight">
                Immutable
              </span>
            </div>
          </div>

        </div>

        {/* Approval Status & Role-Based Actions */}
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0 max-w-full">
          {showApproval ? (
          <>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-400 font-medium">
              Approval:
            </span>
            <span
              className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border flex items-center gap-1.5 ${
                approvalStatus === "APPROVED" || isAmoOrPresidentRole(currentUser?.role)
                  ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/30"
                  : approvalStatus === "PENDING_APPROVAL"
                    ? "bg-blue-500/20 text-blue-300 border-blue-500/30"
                    : "bg-amber-500/20 text-amber-300 border-amber-500/30"
              }`}
            >
              {approvalStatus === "APPROVED" || isAmoOrPresidentRole(currentUser?.role) ? (
                <>
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  <span>
                    APPROVED ({approvedByUserName || currentUser?.fullName || "AMO / President"})
                  </span>
                </>
              ) : approvalStatus === "PENDING_APPROVAL" ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                  <span>PENDING OWNER APPROVAL</span>
                </>
              ) : (
                <>
                  <Lock className="w-3 h-3 text-amber-400" />
                  <span>DRAFT (NEEDS APPROVAL)</span>
                </>
              )}
            </span>
          </div>

          {/* Role-Adaptive Approval Controls */}
          {isAmoOrPresidentRole(currentUser?.role) || isApproverRole(currentUser?.role) ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleApproveAndSync()}
                className={`px-3.5 py-1 rounded-lg text-xs font-bold text-white shadow-md flex items-center gap-1.5 cursor-pointer transition ${
                  approvalStatus === "APPROVED"
                    ? "bg-emerald-700 hover:bg-emerald-600 shadow-emerald-700/20"
                    : "bg-emerald-600 hover:bg-emerald-500 shadow-emerald-600/30 ring-1 ring-emerald-400/50"
                }`}
                title="AMO / President Direct System Executive Authorization"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>
                  {approvalStatus === "APPROVED"
                    ? "AMO / President Approved ✓"
                    : "Authorize & Approve Print ✓"}
                </span>
              </button>
              {approvalStatus === "APPROVED" && (
                <button
                  type="button"
                  onClick={handleRevertToDraft}
                  className="px-2 py-1 rounded text-[10px] font-semibold text-slate-400 hover:text-slate-200 bg-slate-800 hover:bg-slate-700 transition cursor-pointer"
                  title="Revert status to draft for revisions"
                >
                  Revert
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              {approvalStatus === "DRAFT" && (
                <button
                  type="button"
                  onClick={handleSubmitForApproval}
                  className="px-3.5 py-1 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-600/25 flex items-center gap-1.5 cursor-pointer transition"
                  title="Submit to Company Owner or Higher Manager for review and print approval"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>Submit for Owner Approval ➔</span>
                </button>
              )}
              {approvalStatus === "PENDING_APPROVAL" && (
                <button
                  type="button"
                  onClick={() => setShowApprovalGateModal(true)}
                  className="px-3 py-1 rounded-lg text-xs font-semibold text-blue-300 bg-blue-950/60 border border-blue-500/40 flex items-center gap-1.5 cursor-pointer hover:bg-blue-900/40 transition"
                  title="Document is pending owner approval. Click to view status or switch account."
                >
                  <Lock className="w-3.5 h-3.5 text-blue-400" />
                  <span>Pending Owner Review</span>
                </button>
              )}
              {approvalStatus === "APPROVED" && (
                <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-950/40 border border-emerald-500/30">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Authorized to Print</span>
                </span>
              )}
            </div>
          )}
          </>
          ) : (
            /* Single-user tenant: no approval row / AMO-President check, just prepared by the owner. */
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400 font-medium">
                Prepared by: {currentUser?.fullName || preparedByName}
              </span>
              {(
                <button
                  type="button"
                  onClick={() =>
                    handleApproveAndSync("Prepared and issued by the company owner")
                  }
                  className="px-3 py-1 rounded-lg text-xs font-bold text-white bg-slate-700 hover:bg-slate-600 border border-slate-600 flex items-center gap-1.5 cursor-pointer transition"
                  title="Generate the Delivery Receipt for this direct purchase"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>Generate Delivery Receipt</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Statutory Tax Regime & BIR Withholding Deductions Bar */}
      <div className="px-3 sm:px-6 py-2 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
        <div className="flex flex-wrap items-center gap-4">
          {/* VAT Status Switch */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <DollarSign className="w-3.5 h-3.5 text-emerald-400" />
              <span>Tax Regime:</span>
            </span>
            <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setTaxType("VATABLE");
                  handleSaveState(
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { taxType: "VATABLE" },
                  );
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                  taxType === "VATABLE"
                    ? "bg-blue-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
                title="VATable: 12% VAT is added on top of the subtotal of each line"
              >
                <span>🏢 VATable (12% VAT on top)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTaxType("NON_VAT");
                  handleSaveState(
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { taxType: "NON_VAT" },
                  );
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                  taxType === "NON_VAT"
                    ? "bg-amber-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
                title="Non-VAT: Net Base = Direct Cost; 0% VAT"
              >
                <span>📄 Non-VAT (Exempt / 0% VAT)</span>
              </button>
            </div>
          </div>

          {/* Project Procurement Category: Goods vs Infra */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
              <Briefcase className="w-3.5 h-3.5 text-purple-400" />
              <span>Procurement Class:</span>
            </span>
            <div className="flex items-center bg-slate-950 p-0.5 rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setProjectTaxCategory("GOODS");
                  const updatedItems = items.map((it) => ({
                    ...it,
                    profitRate: it.profitRate === 2 || it.profitRate === 8 ? 1 : it.profitRate,
                    taxRate: it.taxRate ?? 5,
                  }));
                  setItems(updatedItems);
                  handleSaveState(
                    updatedItems,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { projectTaxCategory: "GOODS" },
                  );
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                  projectTaxCategory === "GOODS"
                    ? "bg-purple-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
                title="Goods & Supply: 5% Final VAT + 1% EW.TAX + 5% W.Tax"
              >
                <span>📦 Goods (1% EW.TAX + 5% W.Tax)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setProjectTaxCategory("INFRA");
                  const updatedItems = items.map((it) => ({
                    ...it,
                    profitRate: it.profitRate === 1 || it.profitRate === 8 ? 2 : it.profitRate,
                    taxRate: it.taxRate ?? 5,
                  }));
                  setItems(updatedItems);
                  handleSaveState(
                    updatedItems,
                    undefined,
                    undefined,
                    undefined,
                    undefined,
                    { projectTaxCategory: "INFRA" },
                  );
                }}
                className={`px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1 transition cursor-pointer ${
                  projectTaxCategory === "INFRA"
                    ? "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
                title="Infrastructure & Civil Works: 5% Final VAT + 2% EWT + Retention"
              >
                <span>🏗️ Infra (2% EW.TAX + 5% W.Tax)</span>
              </button>
            </div>
          </div>

          {/* Statutory Retention Control (Can be 1% up to 5%, RA 9184 & RA 12009) */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-[11px]">
            <div
              className="flex items-center gap-1 px-1.5 text-amber-300 font-semibold"
              title="Statutory Retention Money (RA 9184 & RA 12009: typically 1% up to 5% held until warranty/acceptance)"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="text-[10px] font-bold uppercase">RET:</span>
            </div>
            <div className="flex items-center gap-1">
              {[0, 1, 2, 3, 5].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => handleRetentionRateChange(pct, true)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer ${
                    retentionRate === pct
                      ? "bg-amber-500 text-black shadow-sm font-black"
                      : "text-slate-400 hover:text-white hover:bg-slate-800"
                  }`}
                  title={`Set Retention Money to ${pct}% (RA 9184 / RA 12009) and apply to all rows`}
                >
                  {pct}%
                </button>
              ))}
              <div className="flex items-center pl-1 border-l border-slate-800">
                <input
                  type="number"
                  min="0"
                  max="10"
                  step="0.5"
                  value={retentionRate}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    if (!isNaN(val)) {
                      handleRetentionRateChange(val, false);
                    }
                  }}
                  className="w-10 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-amber-300 text-right font-mono font-bold focus:border-amber-400 focus:outline-none"
                  title="Custom Retention % (standard: 1% up to 5% pursuant to RA 9184 & RA 12009)"
                />
                <span className="text-[10px] text-slate-400 pl-0.5 pr-1">%</span>
              </div>
            </div>
          </div>
          {/* MCIT 2% on the final total - clickable ON / OFF */}
          <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800 text-[11px]">
            <button
              type="button"
              onClick={() => {
                const next = !mcitOn;
                setMcitOn(next);
                handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, {
                  mcitOn: next,
                });
              }}
              aria-pressed={mcitOn}
              className={`px-2 py-0.5 rounded text-[10px] font-black transition cursor-pointer ${
                mcitOn ? "bg-rose-500 text-white shadow-sm" : "bg-slate-800 text-slate-400 hover:text-white"
              }`}
              title="MCIT (Minimum Corporate Income Tax) on the final total cost. OFF = no MCIT on any row. ON = each row uses its own MCIT% (default 2%)."
            >
              MCIT {mcitOn ? "ON" : "OFF"}
            </button>
          </div>

          {/* OCM tier hint + reset to auto rates */}
          <div className="flex items-center gap-1.5 bg-slate-950 px-2 py-1 rounded-lg border border-slate-800 text-[11px]">
            <span
              className="text-sky-300 font-semibold"
              title="OCM (Overhead, Contingencies and Miscellaneous) tier by total direct cost: up to 5M = 12%, 5M-50M = 9%, 50M-150M = 7%, above 150M = 6%"
            >
              OCM tier: {ocmTier.rate}%
            </span>
            <span className="text-slate-500 hidden 2xl:inline">
              (₱{fmtPeso(ocmBasis)} {ocmTier.label})
            </span>
            <button
              type="button"
              onClick={handleApplyAutoRatesAll}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold text-slate-200 border border-slate-700 cursor-pointer"
              title="Reset every row to automatic rates (OCM tier, W.Tax 5%, EW.Tax 1%/2%, VAT 12%, RET 5%, W.M 10%, Warranty 25%, Delivery 6%)"
            >
              Auto rates
            </button>
          </div>
        </div>

        {/* Live Statutory Tax Summary Pill */}
        <div className="hidden xl:flex items-center gap-3 text-[11px] font-mono text-slate-300 bg-slate-950 px-3 py-1 rounded-lg border border-slate-800">
          <span>
            Base:{" "}
            <strong className="text-white">
              {taxType === "VATABLE" ? "12% VAT on top" : "No VAT"}
            </strong>
          </span>
          <span className="text-slate-600">•</span>
          <span>
            Deductions:{" "}
            <strong className="text-emerald-400">
              {taxType === "VATABLE" ? "12% VAT" : "0% VAT"}
            </strong>{" "}
            +{" "}
            <strong className="text-purple-400">
              {projectTaxCategory === "INFRA" ? "2% EWT" : "1% EWT"}
            </strong>{" "}
            + <strong className="text-amber-400">{retentionRate}% Ret</strong>
          </span>
        </div>
      </div>

      {/* Sync Confirmation Banner */}
      {syncNotification && (
        <div className="px-3 sm:px-6 py-2.5 bg-emerald-950/70 border-b border-emerald-500/40 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-300 shrink-0">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold">{syncNotification}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSyncNotification("")}
              className="p-1 text-emerald-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Navigation Sub-Tabs */}
      <div className="px-3 sm:px-6 py-2 bg-slate-900/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 max-w-full overflow-x-auto [&>button]:shrink-0 [&>button]:whitespace-nowrap">
          <button
            onClick={() => setActiveTab("matrix")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition ${
              activeTab === "matrix"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>
              {docMode === "POW"
                ? "POW Scope Matrix"
                : "Itemized Quotation Offer"}{" "}
              ({items.length} Items)
            </span>
          </button>

          <button
            onClick={() => setActiveTab("summary")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition ${
              activeTab === "summary"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>
              {docMode === "POW" ? "Cost Analysis" : "Commercial Terms"}
            </span>
          </button>

          <button
            onClick={() => setActiveTab("signatories")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition ${
              activeTab === "signatories"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            <UserCheck className="w-3.5 h-3.5 text-blue-400" />
            <span>Signatories &amp; Approvals</span>
          </button>

          <button
            onClick={() => setActiveTab("dr")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition ${
              activeTab === "dr"
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            <Truck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Delivery Receipt (DR)</span>
          </button>

          <button
            onClick={() => setActiveTab("print")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-2 cursor-pointer transition ${
              activeTab === "print"
                ? "bg-blue-600 text-white shadow-sm"
                : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
            }`}
          >
            <Eye className="w-3.5 h-3.5 text-emerald-400" />
            <span>
              {docMode === "POW" ? "POW Print Sheet" : "Quotation Form"}
            </span>
          </button>
        </div>
      </div>

      {/* Main Content Body */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Project Header Config Box */}
        <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              Procuring Entity / Agency
            </label>
            <input
              type="text"
              value={procuringEntity}
              placeholder="e.g. Department / LGU / Agency name"
              onChange={(e) => {
                setProcuringEntity(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              Implementing Office / End-User
            </label>
            <input
              type="text"
              value={implementingOffice}
              placeholder="e.g. Implementing office / end-user"
              onChange={(e) => {
                setImplementingOffice(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              Project Name / Scope
            </label>
            <input
              type="text"
              value={projectTitle}
              placeholder="e.g. Name of the project or scope"
              onChange={(e) => {
                setProjectTitle(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-medium"
            />
          </div>

          <RefNoField
            label={docMode === "POW" ? "Project Ref / Contract ID" : "RFQ / Quotation Reference No."}
            value={projectRefNo}
            auto={refAuto}
            letters={refLetters}
            sourceLabel="procuring entity"
            onEdit={(v) => {
              setProjectRefNo(v);
              setRefAuto(false);
            }}
            onAuto={() => setRefAuto(true)}
            onLetters={(n) => {
              setRefLetters(n);
              setRefAuto(true);
            }}
          />

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              Project Location
            </label>
            <input
              type="text"
              value={projectLocation}
              placeholder="e.g. City / Province"
              onChange={(e) => {
                setProjectLocation(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              {docMode === "POW"
                ? "Duration / Calendar Days"
                : "Price Validity"}
            </label>
            <input
              type="text"
              value={docMode === "POW" ? projectDurationDays : priceValidity}
              placeholder="e.g. 150 Calendar Days"
              onChange={(e) => {
                if (docMode === "POW") setProjectDurationDays(e.target.value);
                else setPriceValidity(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
              {docMode === "POW" ? "Source of Funds" : "Delivery Period"}
            </label>
            <input
              type="text"
              value={docMode === "POW" ? sourceOfFunds : deliveryPeriod}
              placeholder="e.g. Source of funds / delivery period"
              onChange={(e) => {
                if (docMode === "POW") setSourceOfFunds(e.target.value);
                else setDeliveryPeriod(e.target.value);
                handleSaveState();
              }}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
            />
          </div>
        </div>

        {/* ABC, discount, taxes, logo */}
        <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <AbcField
            mode={abcMode}
            manual={appropriationAmount}
            powTotal={totals.grandTotal}
            value={abcValue}
            onMode={setAbcMode}
            onManual={setAppropriationAmount}
          />
          <div className="space-y-3">
            <DiscountField
              value={discount}
              onChange={setDiscount}
              note={`off the materials before taxes${discountAlloc.discount > 0 ? `: -₱${fmtPeso(discountAlloc.discount)}` : ""}`}
            />
            <LogoField
              logo={logo}
              useTenantLogo={useTenantLogo}
              tenantLogo={tenant?.logoUrl}
              tenantId={tenant?.id}
              onChange={(v) => {
                setLogo(v.logo);
                setUseTenantLogo(v.useTenantLogo);
              }}
            />
          </div>
          <div className="md:col-span-2">
            <TaxesPanel
              vatable={taxType === "VATABLE"}
              onVatable={(v) => setTaxType(v ? "VATABLE" : "NON_VAT")}
              mcitOn={mcitOn}
              onMcit={setMcitOn}
              excluded={excludedTaxes}
              onToggle={(k, included) =>
                setExcludedTaxes((cur) => (included ? cur.filter((x) => x !== k) : cur.includes(k) ? cur : [...cur, k]))
              }
            />
          </div>
        </div>

        {/* STEP 0: Goods or Infra - asked once, before the matrix is created */}
        {activeTab === "matrix" && !scopeChosen && (
          <div className="p-8 rounded-2xl bg-slate-900 border border-blue-500/40 shadow-xl max-w-3xl mx-auto text-center space-y-5">
            <Layers className="w-8 h-8 text-blue-400 mx-auto" />
            <div>
              <h3 className="text-base font-bold text-white">
                Is this POW for Goods or Infrastructure?
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Pick one before the matrix is created. Every rate below is then computed automatically
                (EW.Tax 1% Goods / 2% Infra, W.Tax 5%, VAT 12%, Retention 5%, W.M 10%, Warranty 25%,
                Delivery 6%, OCM by amount tier, MCIT 2%). You can still edit any row afterwards.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => handleChooseScope("GOODS")}
                className={`p-5 rounded-xl border text-left cursor-pointer transition hover:bg-slate-800 ${
                  projectTaxCategory === "GOODS" ? "border-purple-500 bg-purple-500/10" : "border-slate-700 bg-slate-950"
                }`}
              >
                <span className="block text-sm font-bold text-purple-300">📦 Goods &amp; Services</span>
                <span className="block text-[11px] text-slate-400 mt-1">EW.Tax 1% · supply of equipment, IT, general goods</span>
              </button>
              <button
                type="button"
                onClick={() => handleChooseScope("INFRA")}
                className={`p-5 rounded-xl border text-left cursor-pointer transition hover:bg-slate-800 ${
                  projectTaxCategory === "INFRA" ? "border-indigo-500 bg-indigo-500/10" : "border-slate-700 bg-slate-950"
                }`}
              >
                <span className="block text-sm font-bold text-indigo-300">🏗️ Infrastructure</span>
                <span className="block text-[11px] text-slate-400 mt-1">EW.Tax 2% · civil works, roads, buildings</span>
              </button>
            </div>
          </div>
        )}

        {/* TAB 1: MASTER MATRIX (POW OR QUOTATION) */}
        {activeTab === "matrix" && scopeChosen && (
          <div className="space-y-4">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-300">
                  Quick Presets:
                </span>
                {docMode === "POW" ? (
                  <>
                    <button
                      onClick={() => {
                        {
                          const next = applyAutoRates(PRESET_ROAD_DRAINAGE, projectTaxCategory);
                          setItems(next);
                          handleSaveState(next);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-blue-400 border border-slate-700 cursor-pointer"
                    >
                      Road &amp; Drainage POW
                    </button>
                    <button
                      onClick={() => {
                        {
                          const next = applyAutoRates(PRESET_GOODS_QUOTATION, projectTaxCategory);
                          setItems(next);
                          handleSaveState(next);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-purple-400 border border-slate-700 cursor-pointer"
                    >
                      IT &amp; General Works POW
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => {
                        {
                          const next = applyAutoRates(PRESET_GOODS_QUOTATION, projectTaxCategory);
                          setItems(next);
                          handleSaveState(next);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-emerald-400 border border-slate-700 cursor-pointer"
                    >
                      IT Equipment RFQ
                    </button>
                    <button
                      onClick={() => {
                        {
                          const next = applyAutoRates(PRESET_ROAD_DRAINAGE, projectTaxCategory);
                          setItems(next);
                          handleSaveState(next);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-blue-400 border border-slate-700 cursor-pointer"
                    >
                      Civil Works RFQ
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={openLaborModal}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold text-blue-300 bg-slate-800 hover:bg-slate-700 border border-blue-500/40 hover:border-blue-400 flex items-center gap-1.5 cursor-pointer transition shadow"
                  title="Add labor: description, % of materials or a fixed amount, with the amount in words"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                  <span>
                    {labor && totals.laborLine
                      ? `Labor ₱${fmtPeso(totals.laborLine.base)} (edit)`
                      : "Add Labor"}
                  </span>
                </button>

                <button
                  onClick={handleAddItem}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer shadow ${
                    docMode === "POW"
                      ? "bg-blue-600 hover:bg-blue-500"
                      : "bg-emerald-600 hover:bg-emerald-500"
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {docMode === "POW" ? "Add POW Item" : "Add Quotation Item"}
                  </span>
                </button>
              </div>
            </div>

            <PowWatermarkControl
              value={watermark}
              onChange={handleWatermarkChange}
              lines={buildWatermarkLines(procuringEntity, projectTitle, projectRefNo)}
            />

            <PowAttachments
              attachments={attachments}
              busy={attachBusy}
              onAdd={handleAttachFiles}
              onView={handleViewAttachment}
              onRemove={handleRemoveAttachment}
            />

            {/* Matrix Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60 shadow">
              {/* min width: with the rate columns the table scrolls sideways instead of squeezing Item No./Qty/Unit */}
              <table className={`w-full text-left border-collapse text-xs ${docMode === "POW" ? "min-w-[1560px]" : ""}`}>
                <thead>
                  <tr className="bg-slate-800/90 text-[11px] text-slate-300 uppercase border-b border-slate-700">
                    <th className="p-2.5 w-20">Item No.</th>
                    <th className="p-2.5 min-w-55">
                      {docMode === "POW"
                        ? "Scope of Work / Description"
                        : "Technical Specifications & Description"}
                    </th>
                    {docMode === "QUOTATION" && (
                      <th className="p-2.5 min-w-37.5">
                        Brand &amp; Model Offered
                      </th>
                    )}
                    <th className="p-2.5 w-16 text-center">Qty</th>
                    <th className="p-2.5 w-16 text-center">Unit</th>
                    {docMode === "POW" ? (
                      <>
                        <th
                          className="p-2.5 text-right w-36 cursor-pointer hover:text-white"
                          title="Direct Cost (EDC) = Materials. Click any row to expand the breakdown editor."
                        >
                          <div>Direct Cost ▾</div>
                          <div className="text-[8px] font-normal text-blue-300 normal-case">
                            Materials
                          </div>
                        </th>
                        <th className="p-2.5 text-right w-16" title="Overhead, Contingencies and Miscellaneous: auto 12% up to 5M, 9% to 50M, 7% to 150M, 6% above">OCM%</th>
                        <th className="p-2.5 text-right w-16">W.Tax%</th>
                        <th className="p-2.5 text-right w-16">EW.TAX%</th>
                        <th className="p-2.5 text-right w-16">VAT%</th>
                        <th
                          className="p-2.5 text-right w-16"
                          title="Statutory Retention Money % (standard: 0% - 5% pursuant to RA 9184 & RA 12009)"
                        >
                          RET%
                        </th>
                        <th
                          className="p-2.5 text-right w-16"
                          title="W.M mark up on materials % (default 10%)"
                        >
                          W.M%
                        </th>
                        <th
                          className="p-2.5 text-right w-16"
                          title="Warranty (equipment) % - default 25% of materials"
                        >
                          Warr.%
                        </th>
                        <th
                          className="p-2.5 text-right w-16"
                          title="Delivery / shipping % of direct cost - default 6%"
                        >
                          Deliv.%
                        </th>
                      </>
                    ) : (
                      <>
                        <th className="p-2.5 text-right w-24">
                          Unit Price (₱)
                        </th>
                        <th className="p-2.5 text-center w-24">Compliance</th>
                      </>
                    )}
                    <th className="p-2.5 text-right w-28">Total Cost</th>
                    {docMode === "POW" && (
                      <th
                        className="p-2.5 text-right w-16"
                        title="MCIT % of the final total cost (default 2%). Only applies while the MCIT switch is ON."
                      >
                        MCIT%
                      </th>
                    )}
                    {docMode === "POW" && (
                      <th className="p-2.5 text-right w-28">Unit Cost</th>
                    )}
                    <th className="p-2.5 text-center w-16">% Wt</th>
                    <th className="p-2.5 text-center w-12">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {totals.rowsWithWeight.map((row) => (
                    <React.Fragment key={row.id}>
                      <tr className="hover:bg-slate-800/40 transition">
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.itemNo}
                          onChange={(e) =>
                            handleUpdateItem(row.id, "itemNo", e.target.value)
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded px-1.5 py-1 text-xs text-white font-mono"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={row.description}
                          onChange={(e) =>
                            handleUpdateItem(
                              row.id,
                              "description",
                              e.target.value,
                            )
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-white"
                        />
                      </td>
                      {docMode === "QUOTATION" && (
                        <td className="p-2">
                          <input
                            type="text"
                            value={row.brandModel || ""}
                            onChange={(e) =>
                              handleUpdateItem(
                                row.id,
                                "brandModel",
                                e.target.value,
                              )
                            }
                            placeholder="e.g. Brand & Model"
                            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-xs text-emerald-300 font-mono"
                          />
                        </td>
                      )}
                      <td className="p-2 text-center">
                        <input
                          type="number"
                          value={row.quantity}
                          onChange={(e) =>
                            handleUpdateItem(
                              row.id,
                              "quantity",
                              parseFloat(e.target.value) || 0,
                            )
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-center text-white font-mono"
                        />
                      </td>
                      <td className="p-2 text-center">
                        <input
                          type="text"
                          value={row.unit}
                          onChange={(e) =>
                            handleUpdateItem(row.id, "unit", e.target.value)
                          }
                          className="w-full bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-center text-slate-300 font-mono"
                        />
                      </td>

                      {docMode === "POW" ? (
                        <>
                          <td className="p-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedCostId(
                                  expandedCostId === row.id ? null : row.id,
                                )
                              }
                              className={`font-mono font-medium text-xs px-2 py-1 rounded cursor-pointer transition flex flex-col items-end gap-0.5 ml-auto border ${
                                expandedCostId === row.id
                                  ? "bg-blue-600/30 text-blue-300 border-blue-500/50 ring-1 ring-blue-500/30"
                                  : "text-slate-200 border-transparent hover:text-white hover:bg-slate-800 hover:border-slate-700"
                              }`}
                              title="Click to view and edit the Materials (Base) breakdown"
                            >
                              <div className="flex items-center gap-1">
                                <span className="font-bold">₱{fmtPeso(row.directCost)}</span>
                                <ChevronDown
                                  className={`w-3 h-3 transition-transform ${
                                    expandedCostId === row.id
                                      ? "rotate-180 text-blue-400"
                                      : "text-slate-400"
                                  }`}
                                />
                              </div>
                              <span className="text-[9px] text-slate-400 font-mono">
                                Materials: ₱{fmtPeso(row.materialCost)}
                              </span>
                            </button>
                          </td>
                          <td className="p-2 text-right">
                            <div className="flex items-center justify-end gap-0.5">
                              <input
                                type="number"
                                value={row.ocmRate}
                                onChange={(e) =>
                                  handleUpdateItemMultiple(row.id, {
                                    ocmRate: parseFloat(e.target.value) || 0,
                                    ocmAuto: false,
                                  })
                                }
                                className={`w-12 bg-slate-950 border rounded px-1 py-1 text-xs text-right font-mono ${
                                  row.ocmAuto
                                    ? "border-sky-600/60 text-sky-300"
                                    : "border-slate-800 text-slate-300"
                                }`}
                                title={
                                  row.ocmAuto
                                    ? `Auto OCM tier ${ocmTier.rate}% (${ocmTier.label}). Type to override.`
                                    : "Manual OCM. Click A to follow the tier again."
                                }
                              />
                              {!row.ocmAuto && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateItem(row.id, "ocmAuto", true)}
                                  className="text-[9px] font-black text-sky-400 hover:text-sky-200 cursor-pointer"
                                  title={`Back to auto tier (${ocmTier.rate}%)`}
                                >
                                  A
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.taxRate ?? 5}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "taxRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="Withholding Tax (5%)"
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.profitRate}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "profitRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title={`EW.TAX % (${projectTaxCategory === "INFRA" ? "2% Infra" : "1% Goods"})`}
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.vatRate}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "vatRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="VAT % (12%, added on top of the row subtotal)"
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              min="0"
                              max="10"
                              step="0.5"
                              value={row.retentionRate !== undefined ? row.retentionRate : 0}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "retentionRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="Retention Money % (standard: 0% - 5% pursuant to RA 9184 & RA 12009)"
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.warrantyRate !== undefined ? row.warrantyRate : 0}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "warrantyRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="W.M mark up on materials % (default 10%)"
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.equipWarrantyRate}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "equipWarrantyRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="Warranty (equipment) % of materials (default 25%)"
                            />
                          </td>
                          <td className="p-2 text-right">
                            <input
                              type="number"
                              value={row.deliveryRate}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "deliveryRate",
                                  parseFloat(e.target.value) || 0,
                                )
                              }
                              className="w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right text-slate-300 font-mono"
                              title="Delivery % of direct cost (default 6%)"
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="p-2 text-right">
                            <UnitCostInput
                              calculatedValue={row.unitCost}
                              customValue={row.customUnitCost}
                              onChange={(val) =>
                                handleUpdateItem(row.id, "customUnitCost", val)
                              }
                              isQuotation={true}
                            />
                          </td>
                          <td className="p-2 text-center">
                            <input
                              type="text"
                              value={row.statementOfCompliance || "COMPLY"}
                              onChange={(e) =>
                                handleUpdateItem(
                                  row.id,
                                  "statementOfCompliance",
                                  e.target.value,
                                )
                              }
                              className="w-20 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-[11px] text-center text-emerald-400 font-bold"
                            />
                          </td>
                        </>
                      )}

                      <td className="p-2 text-right font-mono font-bold text-white">
                        ₱{fmtPeso(row.totalCost)}
                      </td>
                      {docMode === "POW" && (
                        <td className="p-2 text-right">
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={row.mcitRate}
                            onChange={(e) =>
                              handleUpdateItem(
                                row.id,
                                "mcitRate",
                                parseFloat(e.target.value) || 0,
                              )
                            }
                            className={`w-12 bg-slate-950 border border-slate-800 rounded px-1 py-1 text-xs text-right font-mono ${
                              mcitOn ? "text-rose-300" : "text-slate-600"
                            }`}
                            title={
                              mcitOn
                                ? `MCIT ${row.mcitRate}% of this row's final total = ₱${fmtPeso(row.mcitCost)}`
                                : "MCIT switch is OFF: no MCIT on this row"
                            }
                          />
                        </td>
                      )}
                      {docMode === "POW" && (
                        <td className="p-2 text-right">
                          <UnitCostInput
                            calculatedValue={row.unitCost}
                            customValue={row.customUnitCost}
                            onChange={(val) =>
                              handleUpdateItem(row.id, "customUnitCost", val)
                            }
                            isQuotation={false}
                          />
                        </td>
                      )}
                      <td className="p-2 text-center font-mono text-[11px] text-blue-400">
                        {row.weightPercent.toFixed(2)}%
                      </td>
                      <td className="p-2 text-center">
                        <button
                          onClick={() => handleRemoveItem(row.id)}
                          className="p-1 rounded text-red-400 hover:text-red-300 hover:bg-red-500/20 cursor-pointer"
                          title="Remove row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>

                    {/* Collapsible Direct Cost Breakdown Editor (Materials only) */}
                    {expandedCostId === row.id && docMode === "POW" && (
                      <tr className="bg-slate-950/90 border-b border-blue-500/40">
                        <td colSpan={18} className="p-3">
                          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900/90 p-3 rounded-xl border border-slate-800 shadow-inner">
                            <div className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-blue-400 animate-pulse" />
                              <div className="flex flex-col">
                                <span className="text-[11px] font-bold text-blue-400 uppercase tracking-wide">
                                  Item {row.itemNo} Direct Cost Breakdown:
                                </span>
                                <span className="text-[9px] text-slate-400">
                                  Materials are the base for every rate and statutory tax
                                </span>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-4">
                              <div className="flex flex-col gap-1 bg-slate-950 px-2.5 py-1.5 rounded-lg border border-slate-800">
                                <div className="flex items-center gap-1.5">
                                  <label className="text-[11px] font-bold text-blue-300">🧱 Materials (Base):</label>
                                  <span className="text-slate-500 text-xs">₱</span>
                                  <input
                                    type="number"
                                    value={row.materialCost}
                                    onChange={(e) => {
                                      const newMat = parseFloat(e.target.value) || 0;
                                      const updates: Partial<PowItem> = {
                                        materialCost: newMat,
                                        ...(row.customUnitCost !== undefined ? { customUnitCost: undefined } : {}),
                                      };
                                      handleUpdateItemMultiple(row.id, updates);
                                    }}
                                    className="w-28 bg-transparent text-xs text-right font-mono text-white focus:outline-none"
                                    title="Material Cost for this item (base for every rate and tax)"
                                  />
                                </div>
                                <span className="text-[9px] text-slate-500">
                                  Primary Goods Base
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-3">
                              <div className="text-right">
                                <span className="text-[10px] text-slate-400 block uppercase font-semibold">
                                  Item Direct Cost (EDC)
                                </span>
                                <span className="font-mono text-xs font-bold text-emerald-400">
                                  ₱{fmtPeso(row.directCost)}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setExpandedCostId(null)}
                                className="px-2.5 py-1 text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg cursor-pointer transition border border-slate-700"
                              >
                                Close
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
                {labor && totals.laborLine && (
                  <tr className="bg-sky-950/50 border-t-2 border-sky-500/40 font-bold" data-testid="total-material-row">
                    <td
                      colSpan={docMode === "POW" ? 13 : 7}
                      className="p-2.5 text-right uppercase text-xs text-sky-300"
                    >
                      Total Material Cost
                    </td>
                    <td className="p-2.5 text-right font-mono text-sm text-white whitespace-nowrap">
                      ₱{fmtPeso(totals.totalMaterial)}
                    </td>
                    <td colSpan={docMode === "POW" ? 4 : 2} />
                  </tr>
                )}
                {labor && totals.laborLine && (
                  <tr className="bg-blue-950/30 border-t border-blue-500/30">
                    <td className="p-2 font-mono text-xs text-blue-300">Labor</td>
                    <td className="p-2 text-xs text-slate-200" colSpan={docMode === "QUOTATION" ? 2 : 1}>
                      {labor.description}
                      <span className="block text-[10px] text-blue-300 font-mono">
                        {totals.laborLine.pctText}
                      </span>
                    </td>
                    <td className="p-2 text-center font-mono text-xs">1</td>
                    <td className="p-2 text-center text-xs text-slate-300">l.s.</td>
                    {docMode === "POW" ? (
                      <>
                        <td className="p-2 text-right font-mono text-xs text-slate-200">
                          ₱{fmtPeso(totals.laborLine.base)}
                        </td>
                        <td colSpan={8} className="p-2 text-center text-[10px] text-slate-400 font-mono">
                          OCM {totals.laborLine.rates.ocmRate}% · W.Tax {totals.laborLine.rates.wTaxRate}% · EW.Tax{" "}
                          {totals.laborLine.rates.ewTaxRate}% · VAT {pricingOpts.vatable ? totals.laborLine.rates.vatRate : 0}% ·
                          RET {totals.laborLine.rates.retentionRate}%
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="p-2 text-right font-mono text-xs text-emerald-300">
                          ₱{fmtPeso(totals.laborLine.result.unitCost)}
                        </td>
                        <td className="p-2 text-center text-xs text-slate-400">-</td>
                      </>
                    )}
                    <td className="p-2 text-right font-mono font-bold text-white">
                      ₱{fmtPeso(totals.laborLine.result.totalCost)}
                    </td>
                    {docMode === "POW" && (
                      <td className="p-2 text-right font-mono text-xs text-rose-300">
                        {mcitOn ? `${totals.laborLine.rates.mcitRate}%` : "OFF"}
                      </td>
                    )}
                    {docMode === "POW" && (
                      <td className="p-2 text-right font-mono text-xs text-slate-200">
                        ₱{fmtPeso(totals.laborLine.result.unitCost)}
                      </td>
                    )}
                    <td className="p-2 text-center font-mono text-[11px] text-blue-400">
                      {totals.grandTotal > 0
                        ? ((totals.laborLine.result.totalCost / totals.grandTotal) * 100).toFixed(2)
                        : "0.00"}
                      %
                    </td>
                    <td className="p-2 text-center">
                      <button
                        type="button"
                        onClick={handleRemoveLabor}
                        className="p-1 rounded text-red-400 hover:text-red-300 hover:bg-red-500/20 cursor-pointer"
                        title="Remove labor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                )}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-900 font-bold border-t-2 border-slate-700 text-xs">
                    <td
                      colSpan={docMode === "POW" ? 4 : 5}
                      className="p-3 text-right uppercase text-slate-400"
                    >
                      {docMode === "POW"
                        ? "Total Program of Work:"
                        : "Total Quotation Offer:"}
                    </td>
                    {docMode === "POW" && (
                      <>
                        <td className="p-3 text-right font-mono text-slate-200">
                          ₱{fmtPeso(totals.totalDirect)}
                        </td>
                        <td
                          colSpan={8}
                          className="p-3 text-right font-mono text-amber-400"
                        >
                          ₱{fmtPeso(totals.totalIndirect)}
                        </td>
                      </>
                    )}
                    {docMode === "QUOTATION" && <td></td>}
                    <td className="p-3 text-right font-mono text-emerald-400 text-sm">
                      ₱{fmtPeso(totals.grandTotal)}
                    </td>
                    {docMode === "POW" && (
                      <td className="p-3 text-right font-mono text-rose-300 text-[11px]">
                        {mcitOn ? `₱${fmtPeso(totals.totalMcit)}` : ""}
                      </td>
                    )}
                    {docMode === "POW" && <td></td>}
                    <td className="p-3 text-center font-mono text-blue-400">
                      100.00%
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Quick Direct Cost Details & Statutory Tax Panel */}
            <div className="space-y-3">
              {/* Direct Cost Components & Total */}
              <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] uppercase text-blue-400 block font-bold tracking-wider">
                        Total Materials (Base)
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                        Goods Base
                      </span>
                    </div>
                    <span className="font-mono text-sm font-bold text-white">
                      ₱{fmtPeso(totals.totalMaterial)}
                    </span>
                    <span className="text-[9px] text-slate-400 block">
                      Base for every rate &amp; tax
                    </span>
                  </div>
                  {totals.laborLine && (
                    <div>
                      <span className="text-[10px] uppercase text-emerald-400 block font-bold tracking-wider">
                        Total Labor
                      </span>
                      <span className="font-mono text-sm font-bold text-white">
                        ₱{fmtPeso(totals.laborLine.base)}
                      </span>
                      <span className="text-[9px] text-slate-400 block">{totals.laborLine.pctText}</span>
                    </div>
                  )}
                  <div className="border-l border-slate-700 pl-6">
                    <span className="text-[10px] uppercase text-slate-400 block font-semibold">
                      Total Direct Cost (EDC)
                    </span>
                    <span className="font-mono text-sm font-bold text-blue-400">
                      ₱{fmtPeso(totals.totalDirect)}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <span className="text-[10px] uppercase text-slate-400 block font-semibold">
                    {docMode === "POW"
                      ? "Total Program of Work"
                      : "Total Quotation (Inclusive of VAT)"}
                  </span>
                  <span className="font-mono text-base font-black text-emerald-400">
                    ₱{fmtPeso(totals.grandTotal)}
                  </span>
                </div>
              </div>

              {/* Bottom summary: material, shipping, taxes, retention, markup, OCM (+ warranty, MCIT) */}
              {renderPricingSummary("screen")}

              {/* Statutory Government Taxes & Retention Schedule (Direct Cost & Materials) */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <DollarSign className="w-4 h-4 text-emerald-400" />
                    <span className="font-bold text-white uppercase text-[11px] tracking-wide">
                      Government Statutory Tax &amp; Retention Schedule
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/30">
                      {totals.isVatable
                        ? "VATable (Base: Direct Cost ÷ 1.12)"
                        : "Non-VAT (100% Base)"}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                      {totals.isInfra
                        ? "Infrastructure (2% EWT)"
                        : "Goods & Supply (1% EWT)"}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    RA 9184, RA 12009 &amp; BIR Statutory Deductions
                  </span>
                </div>

                {/* Dual schedules: Materials Base Taxes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                  {/* Materials Tax schedule */}
                  <div className="p-3 rounded-lg bg-slate-900/80 border border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-1">
                      <span className="font-bold text-blue-300 uppercase text-[10px]">
                        🧱 Statutory Taxes on Materials (Goods)
                      </span>
                      <span className="font-mono font-bold text-slate-300 text-[10px]">
                        Base: ₱{fmtPeso(totals.totalMaterial)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Net Base ({totals.isVatable ? "÷ 1.12" : "Full"}):</span>
                      <span className="font-mono font-semibold text-slate-200">
                        ₱{fmtPeso(totals.materialsNetBase)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-400">
                      <span>5% Final VAT on Materials:</span>
                      <span className="font-mono font-bold">
                        - ₱{fmtPeso(totals.materialsFinalVat5)}
                      </span>
                    </div>
                    <div className="flex justify-between text-red-400">
                      <span>1% EWT (Goods &amp; Supply):</span>
                      <span className="font-mono font-bold">
                        - ₱{fmtPeso(totals.materialsEwt)}
                      </span>
                    </div>
                    <div className="flex justify-between text-amber-400">
                      <span>{totals.retentionRate}% Retention on Materials:</span>
                      <span className="font-mono font-bold">
                        - ₱{fmtPeso(totals.materialsRetention)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-800 text-emerald-400 font-bold">
                      <span>Net Materials Payable:</span>
                      <span className="font-mono">
                        ₱{fmtPeso(totals.netMaterialsPayable)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Combined Direct Cost Summary Bar */}
                <div className="grid grid-cols-2 md:grid-cols-6 gap-3 pt-1 border-t border-slate-800 text-[11px]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Total Direct Base:
                    </span>
                    <span className="font-mono font-bold text-slate-200">
                      ₱{fmtPeso(totals.directCostNetBase)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      5% Total VAT:
                    </span>
                    <span className="font-mono font-bold text-red-400">
                      - ₱{fmtPeso(totals.directCostFinalVat5)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      {totals.ewtRate}% Total EWT:
                    </span>
                    <span className="font-mono font-bold text-red-400">
                      - ₱{fmtPeso(totals.directCostEwt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      {totals.retentionRate}% Total Retention:
                    </span>
                    <span className="font-mono font-bold text-amber-400">
                      - ₱{fmtPeso(totals.directCostRetention)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Total Deductions:
                    </span>
                    <span className="font-mono font-bold text-red-300">
                      - ₱{fmtPeso(totals.directCostTotalDeductions)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">
                      Net Direct Payable:
                    </span>
                    <span className="font-mono font-bold text-emerald-400">
                      ₱{fmtPeso(totals.directCostNetPayable)}
                    </span>
                  </div>
                </div>
              </div>

              {/* How to read this sheet */}
              {renderPowLegend("screen")}
            </div>
          </div>
        )}

        {/* TAB 2: DIRECT VS INDIRECT COST / COMMERCIAL TERMS */}
        {activeTab === "summary" && (
          <div className="space-y-6">
            {docMode === "POW" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-blue-500" />
                      <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                        A. Direct Costs Breakdown
                      </h3>
                    </div>
                    <span className="font-mono text-sm font-bold text-blue-400">
                      {totals.grandTotal > 0
                        ? (
                            (totals.totalDirect / totals.grandTotal) *
                            100
                          ).toFixed(1)
                        : 0}
                      % of POW
                    </span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <div>
                        <span className="text-slate-200 font-semibold block">
                          1. Total Material Cost (Base):
                        </span>
                        <span className="text-[10px] text-slate-400">
                          Base for every rate and statutory tax
                        </span>
                      </div>
                      <span className="font-mono font-bold text-white text-sm">
                        ₱{fmtPeso(totals.totalMaterial)}
                      </span>
                    </div>
                    {labor && totals.laborLine && (
                      <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                        <span className="text-slate-400">
                          2. Labor ({totals.laborLine.pctText}):
                        </span>
                        <span className="font-mono font-semibold text-white">
                          ₱{fmtPeso(totals.laborLine.base)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between pt-2 text-sm font-bold text-blue-300">
                      <span>Subtotal Direct Cost (EDC):</span>
                      <span className="font-mono">
                        ₱{fmtPeso(totals.totalDirect)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                    <div className="flex items-center gap-2">
                      <span className="w-3 h-3 rounded-full bg-amber-500" />
                      <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                        B. Indirect Costs &amp; Markups
                      </h3>
                    </div>
                    <span className="font-mono text-sm font-bold text-amber-400">
                      {totals.grandTotal > 0
                        ? (
                            (totals.totalIndirect / totals.grandTotal) *
                            100
                          ).toFixed(1)
                        : 0}
                      % of POW
                    </span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        1. Overhead, Contingencies &amp; Misc. (OCM):
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalOcm)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        2. Withholding Tax (W.Tax 5%):
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalTax)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        3. Expanded Withholding Tax (EW.TAX - {projectTaxCategory === "INFRA" ? "2% Infra" : "1% Goods"}):
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalProfit)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        4. Value-Added Tax (VAT 12% on top of the subtotal):
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalVat)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        5. Retention Money (RET):
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalRetention)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">
                        6. W.M Mark Up on Materials:
                      </span>
                      <span className="font-mono font-semibold text-white">
                        ₱{fmtPeso(totals.totalWarranty)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">7. Warranty (Equipment):</span>
                      <span className="font-mono font-semibold text-white">₱{fmtPeso(totals.totalEquipWarranty)}</span>
                    </div>
                    <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                      <span className="text-slate-400">8. Delivery / Shipping for Equipment:</span>
                      <span className="font-mono font-semibold text-white">₱{fmtPeso(totals.totalDelivery)}</span>
                    </div>
                    {mcitOn && (
                      <div className="flex justify-between py-1.5 border-b border-slate-800/60">
                        <span className="text-slate-400">9. MCIT ({mcitRate}% on final total):</span>
                        <span className="font-mono font-semibold text-white">₱{fmtPeso(totals.totalMcit)}</span>
                      </div>
                    )}
                    <div className="flex justify-between pt-2 text-sm font-bold text-amber-300">
                      <span>Subtotal Indirect Cost:</span>
                      <span className="font-mono">
                        ₱{fmtPeso(totals.totalIndirect)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                <div className="flex items-center gap-2 border-b border-slate-800 pb-3">
                  <Receipt className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    Government Commercial Canvass Terms
                  </h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Payment Terms
                    </label>
                    <input
                      type="text"
                      value={paymentTerms}
                      placeholder="e.g. Net 30 days after acceptance"
                      onChange={(e) => {
                        setPaymentTerms(e.target.value);
                        handleSaveState();
                      }}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Warranty Period
                    </label>
                    <input
                      type="text"
                      value={warrantyTerms}
                      placeholder="e.g. 1 year on equipment"
                      onChange={(e) => {
                        setWarrantyTerms(e.target.value);
                        handleSaveState();
                      }}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Canvasser / Authorized Contact
                    </label>
                    <input
                      type="text"
                      value={canvasserName}
                      onChange={(e) => {
                        setCanvasserName(e.target.value);
                        handleSaveState();
                      }}
                      className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Grand Total Comparison Card */}
            <div className="p-6 rounded-2xl bg-linear-to-r from-blue-950/40 via-slate-900 to-slate-900 border border-blue-500/30 flex flex-col md:flex-row items-center justify-between gap-4">
              <div>
                <span className="text-xs font-semibold text-blue-400 uppercase tracking-wide">
                  {docMode === "POW"
                    ? "Official Program of Work Total"
                    : "Total Quotation Offer (VAT Inclusive)"}
                </span>
                <p className="text-2xl font-black text-white font-mono mt-1">
                  ₱{fmtPeso(totals.grandTotal)}
                </p>
                <p className="text-xs text-slate-400 italic mt-0.5">
                  Amount in words: {numberToWords(totals.grandTotal)}
                </p>
              </div>

              <div className="text-right border-t md:border-t-0 md:border-l border-slate-800 pt-3 md:pt-0 md:pl-6">
                <span className="text-xs text-slate-400 uppercase">
                  Approved Budget for Contract (ABC)
                </span>
                <p className="text-lg font-bold text-slate-200 font-mono">
                  ₱{fmtPeso(abcValue)}
                </p>
                <span className="text-[11px] text-emerald-400 font-semibold">
                  Variance to ABC: ₱
                  {fmtPeso(abcValue - totals.grandTotal)} (Within
                  Statutory Limit)
                </span>
              </div>
            </div>

            {/* C. Government Statutory Taxes & Retention Schedule */}
            <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    C. Government Statutory Taxes &amp; Retention Schedule (RA
                    9184 &amp; BIR Compliant)
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded text-[10px] font-bold uppercase border ${
                      totals.isVatable
                        ? "bg-blue-500/20 text-blue-300 border-blue-500/30"
                        : "bg-amber-500/20 text-amber-300 border-amber-500/30"
                    }`}
                  >
                    {totals.isVatable
                      ? "VATable (Direct Cost ÷ 1.12)"
                      : "Non-VAT (100% Direct Base)"}
                  </span>
                  <span className="px-2.5 py-0.5 rounded text-[10px] font-bold uppercase bg-purple-500/20 text-purple-300 border border-purple-500/30">
                    {totals.isInfra
                      ? "Civil Works / Infra (2% EWT)"
                      : "Goods & Supply (1% EWT)"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                <div className="space-y-3 bg-slate-950 p-4 rounded-xl border border-slate-800">
                  <div className="flex justify-between py-1 border-b border-slate-800/80">
                    <span className="text-slate-400">
                      Total Direct Cost (EDC):
                    </span>
                    <span className="font-mono font-bold text-white">
                      ₱{fmtPeso(totals.totalDirect)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800/80">
                    <span className="text-slate-400">
                      Statutory Tax Base (
                      {totals.isVatable ? "Direct Cost ÷ 1.12" : "Full Base"}):
                    </span>
                    <span className="font-mono font-bold text-blue-300">
                      ₱{fmtPeso(totals.directCostNetBase)}
                    </span>
                  </div>
                  {totals.isVatable && (
                    <div className="flex justify-between py-1 border-b border-slate-800/80">
                      <span className="text-slate-400">
                        12% Embedded VAT Component (12% of Net Base):
                      </span>
                      <span className="font-mono text-slate-300">
                        ₱{fmtPeso(totals.directCostTax.outputVat12)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between py-1 border-b border-slate-800/80 text-red-400">
                    <span>
                      1. 5% Final Withholding VAT (
                      {totals.isVatable ? "5% of Net Base" : "0% (Non-VAT)"}):
                    </span>
                    <span className="font-mono font-bold">
                      - ₱{fmtPeso(totals.directCostFinalVat5)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800/80 text-red-400">
                    <span>
                      2. {totals.ewtRate}% Expanded Withholding Tax (EWT):
                    </span>
                    <span className="font-mono font-bold">
                      - ₱{fmtPeso(totals.directCostEwt)}
                    </span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-800/80 text-amber-400">
                    <span>
                      3. {totals.retentionRate}% Mandatory Retention Money (RA 9184 &amp; RA 12009):
                    </span>
                    <span className="font-mono font-bold">
                      - ₱{fmtPeso(totals.directCostRetention)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1 font-bold text-red-300 text-sm">
                    <span>Total Statutory Deductions:</span>
                    <span className="font-mono">
                      - ₱{fmtPeso(totals.directCostTotalDeductions)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col justify-between bg-linear-to-br from-emerald-950/40 via-slate-950 to-slate-950 p-5 rounded-xl border border-emerald-500/30">
                  <div>
                    <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider block mb-1">
                      Net Estimated Direct Disbursement
                    </span>
                    <p className="text-2xl font-black text-white font-mono">
                      ₱{fmtPeso(totals.directCostNetPayable)}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-2 leading-relaxed">
                      This represents the net government payment released to the
                      contractor after BIR mandatory tax withholdings (
                      {totals.isVatable ? "5% VAT + " : ""}
                      {totals.ewtRate}% EWT) and {totals.retentionRate}% statutory retention money
                      pursuant to RA 9184 &amp; RA 12009.
                    </p>
                  </div>
                  <div className="pt-4 border-t border-slate-800/80 mt-4 text-[11px] text-slate-300 space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-400">
                        Retention Released Upon:
                      </span>
                      <strong className="text-amber-300">
                        Final Acceptance &amp; Warranty Security
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">
                        BIR Tax Form Certificate:
                      </span>
                      <strong className="text-white">
                        BIR Form 2307 / 2306
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Embedded Signatories Control */}
            {renderSignatoriesEditor("embedded")}
          </div>
        )}

        {/* TAB 3: SIGNATORIES & APPROVALS HIERARCHY */}
        {activeTab === "signatories" && (
          <div className="space-y-6">{renderSignatoriesEditor("full-tab")}</div>
        )}

        {/* TAB: OFFICIAL DELIVERY RECEIPT (DR) */}
        {activeTab === "dr" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider">
                  Official Delivery Receipt (DR) — For Direct Delivery /
                  Invoicing
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  {deliveryReceiptNo}
                </span>
                {showApproval && (
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                      approvalStatus === "APPROVED"
                        ? "bg-emerald-500/20 text-emerald-300"
                        : "bg-amber-500/20 text-amber-300"
                    }`}
                  >
                    {approvalStatus}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadDrPdf}
                  disabled={isExportingDr}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer shadow transition disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {isExportingDr ? "Compiling..." : "Download DR PDF (Legal)"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadDrWord}
                  disabled={isExportingDr}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 flex items-center gap-1.5 cursor-pointer shadow transition disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5 text-blue-300" />
                  <span>Download DR Word (.doc)</span>
                </button>
              </div>
            </div>

            {/* Optional receiver / inspector: leave blank to write name, signature and date by hand after printing */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Received by (optional)
                </label>
                <input
                  type="text"
                  value={drReceivedByName}
                  onChange={(e) => {
                    setDrReceivedByName(e.target.value);
                    handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, {
                      drReceivedByName: e.target.value,
                    });
                  }}
                  placeholder="Leave blank to sign by hand after printing"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                  Inspected by (optional)
                </label>
                <input
                  type="text"
                  value={drInspectedByName}
                  onChange={(e) => {
                    setDrInspectedByName(e.target.value);
                    handleSaveState(undefined, undefined, undefined, undefined, undefined, undefined, {
                      drInspectedByName: e.target.value,
                    });
                  }}
                  placeholder="Leave blank to sign by hand after printing"
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                />
              </div>
              <p className="md:col-span-2 text-[10px] text-slate-500">
                Blank names print empty Name / Signature / Date lines for the receiver and inspector to fill in.
              </p>
              <SignatureField label="Delivered by signature" value={signatures.submitter} tenantId={tenant?.id} onChange={(v) => setSignature("submitter", v)} />
              <SignatureField label="Received by signature" value={signatures.drReceived} tenantId={tenant?.id} onChange={(v) => setSignature("drReceived", v)} />
              <SignatureField label="Inspected by signature" value={signatures.drInspected} tenantId={tenant?.id} onChange={(v) => setSignature("drInspected", v)} />
            </div>

            {/* Official DR Printable Sheet */}
            <div className="overflow-x-auto flex justify-center py-4 bg-slate-900/40 rounded-xl border border-slate-800">
              <div
                id="dr-print-sheet"
                style={{
                  width: "816px",
                  backgroundColor: "#ffffff",
                  color: "#0f172a",
                  fontFamily: '"Times New Roman", Times, serif',
                  padding: "20px 24px",
                  boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
                }}
                className="select-text"
              >
                {/* Letterhead */}
                <div className="text-center space-y-1 border-b-2 border-black pb-3 mb-4">
                  <div style={{ textAlign: "center" }}>
                        <PrintedLogo src={printLogo} />
                      </div>
                      <h2 className="text-[13pt] font-black uppercase tracking-wide">
                    {contractorName}
                  </h2>
                  <p className="text-[8.5pt] italic">{contractorAddress}</p>
                  <p className="text-[8pt] font-mono">
                    VAT Reg. TIN: {contractorTin} | PhilGEPS / mGEPS Platinum:{" "}
                    {contractorPhilgeps}
                  </p>
                  <div className="pt-2">
                    <h1 className="text-[14pt] font-black uppercase tracking-wider underline">
                      OFFICIAL DELIVERY RECEIPT
                    </h1>
                    <p className="text-[8pt] font-bold uppercase tracking-wider text-slate-700">
                      (PROPERTY &amp; SUPPLY CUSTODIAL RECEIVING COPY)
                    </p>
                  </div>
                </div>

                {/* DR Header Info */}
                <table className="w-full text-[8.5pt] mb-4 border-collapse">
                  <tbody>
                    <tr>
                      <td className="w-28 font-bold py-0.5">Delivered to:</td>
                      <td className="font-bold uppercase py-0.5">
                        {procuringEntity}
                      </td>
                      <td className="w-28 font-bold py-0.5">DR Number:</td>
                      <td className="w-40 font-mono font-bold py-0.5 text-red-700">
                        {deliveryReceiptNo}
                      </td>
                    </tr>
                    <tr>
                      <td className="font-bold py-0.5">Delivery Site:</td>
                      <td className="py-0.5">{projectLocation}</td>
                      <td className="font-bold py-0.5">Delivery Date:</td>
                      <td className="py-0.5">{todayStr}</td>
                    </tr>
                    <tr>
                      <td className="font-bold py-0.5">Project / Order:</td>
                      <td className="py-0.5 uppercase">{projectTitle}</td>
                      <td className="font-bold py-0.5">Reference No.:</td>
                      <td className="font-mono py-0.5 font-bold">
                        {trackingNumber}
                      </td>
                    </tr>
                    <tr>
                      <td className="font-bold py-0.5">Canvasser / Contact:</td>
                      <td className="py-0.5">{canvasserName}</td>
                      <td className="font-bold py-0.5">Payment Terms:</td>
                      <td className="py-0.5">{paymentTerms}</td>
                    </tr>
                  </tbody>
                </table>

                {/* Delivered Items Table */}
                <table className="w-full text-[8pt] border-collapse border border-black mb-4">
                  <thead>
                    <tr className="bg-slate-100 text-center font-bold border-b border-black">
                      <th className="border border-black p-1.5 w-14">Item #</th>
                      <th className="border border-black p-1.5 text-left">
                        Description of Delivered Goods &amp; Brand/Model
                      </th>
                      <th className="border border-black p-1.5 w-16">Qty</th>
                      <th className="border border-black p-1.5 w-14">Unit</th>
                      <th className="border border-black p-1.5 w-24">
                        Unit Price (₱)
                      </th>
                      <th className="border border-black p-1.5 w-28">
                        Total Amount (₱)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {totals.rowsWithWeight.map((it) => (
                      <tr key={it.id} className="border-b border-slate-300">
                        <td className="border border-black p-1.5 text-center font-mono font-semibold">
                          {it.itemNo}
                        </td>
                        <td className="border border-black p-1.5 text-left">
                          <p className="font-semibold">{it.description}</p>
                          {it.brandModel && (
                            <p className="text-[7pt] text-slate-600 font-mono mt-0.5">
                              Brand / Model: {it.brandModel}
                            </p>
                          )}
                        </td>
                        <td className="border border-black p-1.5 text-center font-mono font-bold">
                          {it.quantity.toLocaleString()}
                        </td>
                        <td className="border border-black p-1.5 text-center">
                          {it.unit}
                        </td>
                        <td className="border border-black p-1.5 text-right font-mono">
                          ₱{fmtPeso(it.unitCost)}
                        </td>
                        <td className="border border-black p-1.5 text-right font-mono font-bold">
                          ₱{fmtPeso(it.totalCost)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-100 font-bold border-t-2 border-black">
                      <td
                        colSpan={5}
                        className="border border-black p-1.5 text-right uppercase"
                      >
                        Total Amount of Delivered Goods (VAT Inclusive):
                      </td>
                      <td className="border border-black p-1.5 text-right font-mono text-[9pt]">
                        ₱{fmtPeso(totals.goodsTotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>

                {/* Receiving Acknowledgment Statement */}
                <div className="border border-black p-2.5 text-[7.5pt] mb-6 space-y-1 bg-slate-50">
                  <p className="font-bold underline">
                    RECEIVING AND CUSTODIAL UNDERTAKING:
                  </p>
                  <p>
                    Received from <strong>{contractorName}</strong> the
                    above-described goods, materials, and equipment in brand new
                    condition, complete quantity, and in accordance with the
                    specifications set forth in the purchase request/order.
                  </p>
                  <p className="italic">
                    Total Delivered Amount in Words:{" "}
                    <strong>{numberToWords(totals.goodsTotal)}</strong>
                  </p>
                </div>

                {/* 3 Signatures Block: name (optional), signature and date lines are always printed */}
                <div className="grid grid-cols-3 gap-6 text-[7.5pt] pt-2 border-t border-black text-center">
                  {renderDrSignature("Delivered by / Carrier:", signatoryName, signatoryTitle, contractorName, signatures.submitter)}
                  {renderDrSignature(
                    "Received in Good Order by:",
                    drReceivedByName.trim(),
                    "Property & Supply Custodian / Authorized Receiver",
                    procuringEntity,
                    signatures.drReceived,
                  )}
                  {renderDrSignature(
                    "Inspected & Verified by:",
                    drInspectedByName.trim(),
                    "Inspection & Acceptance Committee (IAR)",
                    "Government Inspection Unit",
                    signatures.drInspected,
                  )}
                </div>

                <div className="pt-4 text-center text-[6.5pt] text-slate-500 border-t border-slate-200 mt-6">
                  Official Delivery Receipt compliant with Republic Act 9184
                  &amp; Republic Act 12009 (NGPA) and COA Circular No. 2023-004.
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: PRINT PREVIEW (POW OR QUOTATION SHEET) */}
        {activeTab === "print" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-slate-400">
                  Print Sheet Orientation:
                </span>
                <button
                  onClick={() => setPrintOrientation("landscape")}
                  className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    printOrientation === "landscape"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  Legal Landscape (13&quot; x 8.5&quot;)
                </button>
                <button
                  onClick={() => setPrintOrientation("portrait")}
                  className={`px-3 py-1 rounded text-xs font-semibold cursor-pointer ${
                    printOrientation === "portrait"
                      ? "bg-blue-600 text-white"
                      : "bg-slate-800 text-slate-400"
                  }`}
                >
                  Legal Portrait (8.5&quot; x 13&quot;)
                </button>
              </div>

              <span className="text-xs text-slate-400 italic">
                {docMode === "POW"
                  ? "Official DPWH / Government POW Layout"
                  : "Official Canvass / Quotation Form Layout"}
              </span>
            </div>

            {/* Official Printable Sheet Container */}
            <div className="overflow-x-auto flex justify-center py-4 bg-slate-900/40 rounded-xl border border-slate-800">
              <div
                id="pow-print-sheet"
                style={{
                  width: printOrientation === "landscape" ? "1248px" : "816px",
                  backgroundColor: "#ffffff",
                  color: "#0f172a",
                  fontFamily: '"Times New Roman", Times, serif',
                  padding: "20px 24px",
                  boxShadow: "0 10px 25px rgba(0,0,0,0.5)",
                }}
                className="select-text"
              >
                {docMode === "POW" ? (
                  /* ─── POW GOVERNMENT SHEET ─── */
                  <>
                    <div className="text-center space-y-1 border-b-2 border-black pb-3 mb-4">
                      <div style={{ textAlign: "center" }}>
                        <PrintedLogo src={printLogo} />
                      </div>
                      <p className="text-[10pt] uppercase tracking-widest font-normal">
                        Republic of the Philippines
                      </p>
                      <p className="text-[12pt] font-bold uppercase tracking-wide">
                        {procuringEntity}
                      </p>
                      <p className="text-[9.5pt] uppercase">
                        {implementingOffice}
                      </p>
                      <p className="text-[9pt] italic">{projectLocation}</p>
                      <div className="pt-2 mb-3">
                        <h1 className="text-[14pt] font-black uppercase tracking-wider underline">
                          PROGRAM OF WORK (POW)
                        </h1>
                        <p className="text-[8.5pt] font-bold uppercase tracking-wider">
                          (DETAILED COST ESTIMATE &amp; SCOPE OF WORK BREAKDOWN)
                        </p>
                      </div>
                    </div>

                    <table className="w-full text-[8.5pt] mb-4 border-collapse">
                      <tbody>
                        <tr>
                          <td className="w-28 font-bold py-0.5">
                            Project Name:
                          </td>
                          <td className="font-bold uppercase py-0.5">
                            {projectTitle}
                          </td>
                          <td className="w-28 font-bold py-0.5">
                            Date Prepared:
                          </td>
                          <td className="w-36 py-0.5">{todayStr}</td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">
                            Project Location:
                          </td>
                          <td className="py-0.5">{projectLocation}</td>
                          <td className="font-bold py-0.5">
                            Project Ref. No.:
                          </td>
                          <td className="font-mono py-0.5 font-bold">
                            {projectRefNo}
                          </td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">
                            Appropriation (ABC):
                          </td>
                          <td className="py-0.5 font-mono font-bold">
                            ₱{fmtPeso(abcValue)}
                          </td>
                          <td className="font-bold py-0.5">Calendar Days:</td>
                          <td className="py-0.5 font-mono">
                            {projectDurationDays}
                          </td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">Source of Funds:</td>
                          <td className="py-0.5">{sourceOfFunds}</td>
                          <td className="font-bold py-0.5">
                            Target Completion:
                          </td>
                          <td className="py-0.5">{targetCompletionDate}</td>
                        </tr>
                      </tbody>
                    </table>

                    <table className="w-full text-[8pt] border-collapse border border-black mb-4">
                      <thead>
                        <tr className="bg-slate-100 text-center font-bold border-b border-black">
                          <th className="border border-black p-1 w-16">
                            Item No.
                          </th>
                          <th className="border border-black p-1 text-left">
                            Description of Work / Specifications
                          </th>
                          <th className="border border-black p-1 w-14">Qty</th>
                          <th className="border border-black p-1 w-12">Unit</th>
                          <th className="border border-black p-1 w-24">
                            Direct Cost
                          </th>
                          <th className="border border-black p-1 w-12">OCM</th>
                          <th className="border border-black p-1 w-12">W.Tax</th>
                          <th className="border border-black p-1 w-12">
                            EW.TAX
                          </th>
                          <th className="border border-black p-1 w-12">VAT</th>
                          <th className="border border-black p-1 w-12">RET</th>
                          <th className="border border-black p-1 w-12">W.M</th>
                          <th className="border border-black p-1 w-12">Warr.</th>
                          <th className="border border-black p-1 w-12">Deliv.</th>
                          <th className="border border-black p-1 w-24">
                            Total Cost
                          </th>
                          <th className="border border-black p-1 w-12">MCIT</th>
                          <th className="border border-black p-1 w-20">
                            Unit Cost
                          </th>
                          <th className="border border-black p-1 w-12">% Wt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {totals.rowsWithWeight.map((it) => (
                          <tr key={it.id} className="border-b border-slate-300">
                            <td className="border border-black p-1 text-center font-mono font-semibold">
                              {it.itemNo}
                            </td>
                            <td className="border border-black p-1 text-left">
                              {it.description}
                            </td>
                            <td className="border border-black p-1 text-center font-mono">
                              {it.quantity.toLocaleString()}
                            </td>
                            <td className="border border-black p-1 text-center">
                              {it.unit}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(it.directCost)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.ocmRate}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.taxRate ?? 5}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.profitRate}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.vatRateApplied}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.retentionRate ?? 0}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.warrantyRate ?? 0}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.equipWarrantyRate}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {it.deliveryRate}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono font-bold">
                              ₱{fmtPeso(it.totalCost)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {mcitOn ? `${it.mcitRate}%` : "OFF"}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(it.unitCost)}
                            </td>
                            <td className="border border-black p-1 text-center font-mono">
                              {it.weightPercent.toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                        {labor && totals.laborLine && (
                          <tr className="bg-slate-100 font-bold border-t-2 border-black">
                            <td
                              colSpan={13}
                              className="border border-black p-1.5 text-right uppercase"
                            >
                              Total Material Cost
                            </td>
                            <td className="border border-black p-1.5 text-right font-mono">
                              ₱{fmtPeso(totals.totalMaterial)}
                            </td>
                            <td colSpan={3} className="border border-black p-1.5" />
                          </tr>
                        )}
                        {labor && totals.laborLine && (
                          <tr className="border-b border-slate-300">
                            <td className="border border-black p-1 text-center font-mono font-semibold">Labor</td>
                            <td className="border border-black p-1 text-left">
                              {labor.description}
                              <span className="block text-[7pt] text-slate-600">{totals.laborLine.pctText}</span>
                            </td>
                            <td className="border border-black p-1 text-center font-mono">1</td>
                            <td className="border border-black p-1 text-center">l.s.</td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(totals.laborLine.base)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">{totals.laborLine.rates.ocmRate}%</td>
                            <td className="border border-black p-1 text-right font-mono">{totals.laborLine.rates.wTaxRate}%</td>
                            <td className="border border-black p-1 text-right font-mono">{totals.laborLine.rates.ewTaxRate}%</td>
                            <td className="border border-black p-1 text-right font-mono">
                              {pricingOpts.vatable ? totals.laborLine.rates.vatRate : 0}%
                            </td>
                            <td className="border border-black p-1 text-right font-mono">{totals.laborLine.rates.retentionRate}%</td>
                            <td className="border border-black p-1 text-right font-mono">-</td>
                            <td className="border border-black p-1 text-right font-mono">-</td>
                            <td className="border border-black p-1 text-right font-mono">-</td>
                            <td className="border border-black p-1 text-right font-mono font-bold">
                              ₱{fmtPeso(totals.laborLine.result.totalCost)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              {mcitOn ? `${totals.laborLine.rates.mcitRate}%` : "OFF"}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(totals.laborLine.result.unitCost)}
                            </td>
                            <td className="border border-black p-1 text-center font-mono">
                              {totals.grandTotal > 0
                                ? ((totals.laborLine.result.totalCost / totals.grandTotal) * 100).toFixed(2)
                                : "0.00"}
                              %
                            </td>
                          </tr>
                        )}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-bold border-t-2 border-black">
                          <td
                            colSpan={4}
                            className="border border-black p-1.5 text-right uppercase"
                          >
                            Total Estimated Cost of Work:
                          </td>
                          <td className="border border-black p-1.5 text-right font-mono">
                            ₱{fmtPeso(totals.totalDirect)}
                          </td>
                          <td
                            colSpan={8}
                            className="border border-black p-1.5 text-right font-mono"
                          >
                            ₱{fmtPeso(totals.totalIndirect)}
                          </td>
                          <td className="border border-black p-1.5 text-right font-mono text-[9pt]">
                            ₱{fmtPeso(totals.grandTotal)}
                          </td>
                          <td className="border border-black p-1.5 text-right font-mono">
                            {mcitOn ? `₱${fmtPeso(totals.totalMcit)}` : "-"}
                          </td>
                          <td className="border border-black p-1.5 text-center">
                            -
                          </td>
                          <td className="border border-black p-1.5 text-center font-mono">
                            100.00%
                          </td>
                        </tr>
                      </tfoot>
                    </table>

                    {renderPricingSummary("print")}

                    {renderLaborNote()}

                    <div className="grid grid-cols-2 gap-4 text-[8pt] border border-black p-2.5 mb-5 bg-slate-50">
                      <div>
                        <p className="font-bold underline mb-1">
                          A. DIRECT COST BREAKDOWN (MATERIALS BASELINE):
                        </p>
                        <div className="flex justify-between py-0.5">
                          <span>Materials Total (Foundation Base):</span>
                          <span className="font-mono font-bold text-blue-950">
                            ₱{fmtPeso(totals.totalMaterial)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1 border-t border-black font-bold">
                          <span>Total Estimated Direct Cost (EDC):</span>
                          <span className="font-mono">
                            ₱{fmtPeso(totals.totalDirect)}
                          </span>
                        </div>
                      </div>

                      <div>
                        <p className="font-bold underline mb-1">
                          B. INDIRECT COST &amp; MARKUPS:
                        </p>
                        <div className="flex justify-between py-0.5">
                          <span>
                            Overhead, Contingencies &amp; Misc. (OCM):
                          </span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalOcm)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>Withholding Tax (W.Tax 5%):</span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalTax)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>
                            Expanded Withholding Tax (EW.TAX - {projectTaxCategory === "INFRA" ? "2% Infra" : "1% Goods"}):
                          </span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalProfit)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>
                            Value Added Tax (12% on top of the subtotal):
                          </span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalVat)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>Statutory Retention Money (RET):</span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalRetention)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>Warranty Mark Up (W.M):</span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.totalWarranty)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1 border-t border-black font-bold">
                          <span>Total Program of Work (Grand Total):</span>
                          <span className="font-mono text-[9pt]">
                            ₱{fmtPeso(totals.grandTotal)}
                          </span>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-black">
                        <p className="font-bold underline mb-1">
                          C. STATUTORY TAXES &amp; RETENTION (
                          {totals.isVatable
                            ? "VATABLE - BASE: DIRECT COST / 1.12"
                            : "NON-VAT"}
                          ):
                        </p>
                        <div className="flex justify-between py-0.5">
                          <span>
                            Direct Cost Tax Base (
                            {totals.isVatable
                              ? "Direct Cost ÷ 1.12"
                              : "Full Base"}
                            ):
                          </span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.directCostNetBase)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-slate-700 text-[7pt]">
                          <span>
                            ↳ Materials Tax Base (Goods - 1% EWT Base):
                          </span>
                          <span className="font-mono">
                            ₱{fmtPeso(totals.materialsNetBase)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>
                            5% Final Withholding VAT (
                            {totals.isVatable ? "5% of Base" : "0%"}):
                          </span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostFinalVat5)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>
                            {totals.ewtRate}% Expanded Withholding Tax (
                            {totals.isInfra ? "2% Infra" : "1% Goods"}):
                          </span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostEwt)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>{totals.retentionRate}% Mandatory Retention Money (RA 9184 &amp; RA 12009):</span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostRetention)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1 border-t border-black font-bold">
                          <span>Net Estimated Direct Disbursement:</span>
                          <span className="font-mono text-emerald-900">
                            ₱{fmtPeso(totals.directCostNetPayable)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {renderPowLegend("print")}

                    <div className="grid grid-cols-4 gap-4 text-[8pt] pt-2 border-t border-black text-center">
                      <div>
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Prepared by:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.preparedBy} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5" style={{ minHeight: "18px" }}>
                          {preparedByName}
                        </p>
                        <p className="text-[7pt]">{preparedByTitle}</p>
                        <p className="text-[6.5pt] text-slate-500">
                          {preparedByPrc}
                        </p>
                      </div>

                      <div>
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Checked / Reviewed by:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.checkedBy} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5" style={{ minHeight: "18px" }}>
                          {checkedByName}
                        </p>
                        <p className="text-[7pt]">{checkedByTitle}</p>
                        <p className="text-[6.5pt] text-slate-500">
                          {checkedByOffice}
                        </p>
                      </div>

                      <div>
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Recommending Approval:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.recommending} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5" style={{ minHeight: "18px" }}>
                          {recommendingApprovalName}
                        </p>
                        <p className="text-[7pt]">
                          {recommendingApprovalTitle}
                        </p>
                        <p className="text-[6.5pt] text-slate-500">
                          {recommendingApprovalOffice}
                        </p>
                      </div>

                      <div>
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Approved by:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.approvedBy} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5" style={{ minHeight: "18px" }}>
                          {approvedByName}
                        </p>
                        <p className="text-[7pt]">{approvedByTitle}</p>
                        <p className="text-[6.5pt] text-slate-500">
                          {approvedByOffice}
                        </p>
                      </div>
                    </div>
                  </>
                ) : (
                  /* ─── FORMAL PRICE QUOTATION (RFQ) SHEET ─── */
                  <>
                    {/* Contractor Letterhead */}
                    <div className="text-center space-y-1 border-b-2 border-black pb-3 mb-4">
                      <div style={{ textAlign: "center" }}>
                        <PrintedLogo src={printLogo} />
                      </div>
                      <h2 className="text-[13pt] font-black uppercase tracking-wide">
                        {contractorName}
                      </h2>
                      <p className="text-[9pt] italic">{contractorAddress}</p>
                      <p className="text-[8pt] font-mono">
                        TIN: {contractorTin} | PhilGEPS / mGEPS Registration No.:{" "}
                        {contractorPhilgeps}
                      </p>
                      <div className="pt-2 mb-3">
                        <h1 className="text-[13pt] font-black uppercase tracking-wider underline">
                          FORMAL PRICE QUOTATION &amp; CANVASS OFFER
                        </h1>
                        <p className="text-[8pt] font-bold uppercase tracking-wider text-slate-600">
                          (Pursuant to Alternative Methods of Procurement under
                          RA 9184 &amp; RA 12009 NGPA)
                        </p>
                      </div>
                    </div>

                    {/* Quotation Details Header */}
                    <table className="w-full text-[8.5pt] mb-4 border-collapse">
                      <tbody>
                        <tr>
                          <td className="w-28 font-bold py-0.5">
                            Procuring Entity:
                          </td>
                          <td className="font-bold uppercase py-0.5">
                            {procuringEntity}
                          </td>
                          <td className="w-28 font-bold py-0.5">
                            Quotation Ref No.:
                          </td>
                          <td className="w-40 font-mono font-bold py-0.5">
                            {projectRefNo}
                          </td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">Project Title:</td>
                          <td className="py-0.5 uppercase">{projectTitle}</td>
                          <td className="font-bold py-0.5">Canvass Date:</td>
                          <td className="py-0.5">{canvassDate}</td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">
                            Delivery Location:
                          </td>
                          <td className="py-0.5">{projectLocation}</td>
                          <td className="font-bold py-0.5">Price Validity:</td>
                          <td className="py-0.5">{priceValidity}</td>
                        </tr>
                        <tr>
                          <td className="font-bold py-0.5">Delivery Period:</td>
                          <td className="py-0.5">{deliveryPeriod}</td>
                          <td className="font-bold py-0.5">Payment Terms:</td>
                          <td className="py-0.5">{paymentTerms}</td>
                        </tr>
                      </tbody>
                    </table>

                    {/* Quotation Items Table */}
                    <table className="w-full text-[8pt] border-collapse border border-black mb-4">
                      <thead>
                        <tr className="bg-slate-100 text-center font-bold border-b border-black">
                          <th className="border border-black p-1 w-14">
                            Item No.
                          </th>
                          <th className="border border-black p-1 text-left">
                            Detailed Technical Specifications &amp; Scope
                          </th>
                          <th className="border border-black p-1 w-44 text-left">
                            Brand &amp; Model Offered
                          </th>
                          <th className="border border-black p-1 w-14">Qty</th>
                          <th className="border border-black p-1 w-12">Unit</th>
                          <th className="border border-black p-1 w-24">
                            Unit Price (₱)
                          </th>
                          <th className="border border-black p-1 w-28">
                            Total Amount (₱)
                          </th>
                          <th className="border border-black p-1 w-16">
                            Compliance
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {totals.rowsWithWeight.map((it) => (
                          <tr key={it.id} className="border-b border-slate-300">
                            <td className="border border-black p-1 text-center font-mono font-semibold">
                              {it.itemNo}
                            </td>
                            <td className="border border-black p-1 text-left">
                              {it.description}
                            </td>
                            <td className="border border-black p-1 text-left font-mono font-semibold text-[7.5pt]">
                              {it.brandModel || "Compliant with TOR"}
                            </td>
                            <td className="border border-black p-1 text-center font-mono">
                              {it.quantity.toLocaleString()}
                            </td>
                            <td className="border border-black p-1 text-center">
                              {it.unit}
                            </td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(it.unitCost)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono font-bold">
                              ₱{fmtPeso(it.totalCost)}
                            </td>
                            <td className="border border-black p-1 text-center font-bold text-[7.5pt]">
                              {it.statementOfCompliance || "COMPLY"}
                            </td>
                          </tr>
                        ))}
                        {labor && totals.laborLine && (
                          <tr className="bg-slate-100 font-bold border-t-2 border-black">
                            <td
                              colSpan={6}
                              className="border border-black p-1.5 text-right uppercase"
                            >
                              Total Material Cost
                            </td>
                            <td className="border border-black p-1.5 text-right font-mono">
                              ₱{fmtPeso(totals.totalMaterial)}
                            </td>
                            <td colSpan={1} className="border border-black p-1.5" />
                          </tr>
                        )}
                        {labor && totals.laborLine && (
                          <tr className="border-b border-slate-300">
                            <td className="border border-black p-1 text-center font-mono font-semibold">Labor</td>
                            <td className="border border-black p-1 text-left">
                              {labor.description}
                              <span className="block text-[7pt] text-slate-600">{totals.laborLine.pctText}</span>
                            </td>
                            <td className="border border-black p-1 text-left font-mono text-[7.5pt]">-</td>
                            <td className="border border-black p-1 text-center font-mono">1</td>
                            <td className="border border-black p-1 text-center">l.s.</td>
                            <td className="border border-black p-1 text-right font-mono">
                              ₱{fmtPeso(totals.laborLine.result.unitCost)}
                            </td>
                            <td className="border border-black p-1 text-right font-mono font-bold">
                              ₱{fmtPeso(totals.laborLine.result.totalCost)}
                            </td>
                            <td className="border border-black p-1 text-center font-bold text-[7.5pt]">-</td>
                          </tr>
                        )}
                      </tbody>
                      <tfoot>
                        <tr className="bg-slate-100 font-bold border-t-2 border-black">
                          <td
                            colSpan={6}
                            className="border border-black p-1.5 text-right uppercase"
                          >
                            Total Quotation Offer (Inclusive of all Taxes,
                            Delivery &amp; Charges):
                          </td>
                          <td className="border border-black p-1.5 text-right font-mono text-[9pt]">
                            ₱{fmtPeso(totals.grandTotal)}
                          </td>
                          <td className="border border-black p-1.5 text-center font-bold">
                            COMPLIED
                          </td>
                        </tr>
                      </tfoot>
                    </table>

                    {renderPricingSummary("print")}

                    {renderLaborNote()}

                    {/* Statutory Taxes Schedule Breakdown */}
                    <div className="grid grid-cols-2 gap-4 text-[7.5pt] border border-black p-2.5 mb-4 bg-slate-50">
                      <div>
                        <p className="font-bold underline mb-1">
                          GOVERNMENT TAXES &amp; RETENTION (
                          {totals.isVatable
                            ? "VATABLE - BASE: DIRECT COST / 1.12"
                            : "NON-VAT REGISTERED"}
                          ):
                        </p>
                        <div className="text-[6.8pt] text-blue-900 bg-blue-50/80 px-1.5 py-0.5 rounded border border-blue-200 mb-1 leading-tight font-medium">
                          Materials Base: ₱{fmtPeso(totals.totalMaterial)}
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>Gross Quotation Amount:</span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.grandTotal)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5">
                          <span>
                            Statutory Net Base (
                            {totals.isVatable ? "Cost ÷ 1.12" : "100% Base"}):
                          </span>
                          <span className="font-mono font-semibold">
                            ₱{fmtPeso(totals.directCostNetBase)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-slate-700 text-[6.8pt]">
                          <span>
                            ↳ Materials Tax Base (Goods - 1% EWT Base):
                          </span>
                          <span className="font-mono">
                            ₱{fmtPeso(totals.materialsNetBase)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>
                            Less: 5% Final Withholding VAT (
                            {totals.isVatable
                              ? "5% of Net Base"
                              : "0% (Non-VAT)"}
                            ):
                          </span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostFinalVat5)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>
                            Less: {totals.ewtRate}% Expanded Withholding Tax (
                            {totals.isInfra ? "2% Infra" : "1% Goods"}):
                          </span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostEwt)}
                          </span>
                        </div>
                        <div className="flex justify-between py-0.5 text-red-800">
                          <span>
                            Less: {totals.retentionRate}% Statutory Retention Money (RA 9184 &amp; RA 12009):
                          </span>
                          <span className="font-mono font-semibold">
                            - ₱{fmtPeso(totals.directCostRetention)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1 border-t border-black font-bold text-slate-900">
                          <span>Total Deductions &amp; Retention:</span>
                          <span className="font-mono">
                            - ₱{fmtPeso(totals.directCostTotalDeductions)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Commercial Undertaking Clauses */}
                    <div className="border border-black p-3 text-[7.5pt] mb-5 space-y-1.5 bg-slate-50">
                      <p className="font-bold underline">
                        TERMS AND CONDITIONS OF QUOTATION:
                      </p>
                      <p>
                        1. All prices quoted above are valid for{" "}
                        <strong>{priceValidity || "________"}</strong> from the date of
                        submission and are inclusive of 12% VAT, government
                        taxes, freight, handling, and delivery to project
                        location.
                      </p>
                      <p>
                        2. Delivery shall be made strictly within{" "}
                        <strong>{deliveryPeriod || "________"}</strong> upon receipt of the
                        approved Purchase Order / Notice to Proceed.
                      </p>
                      <p>
                        3. Warranty coverage: <strong>{warrantyTerms || "________"}</strong>{" "}
                        against defects in materials and workmanship.
                      </p>
                      <p>
                        4. Payment terms: <strong>{paymentTerms || "________"}</strong>{" "}
                        through government check / ADA after final inspection,
                        testing, and acceptance.
                      </p>
                      <p className="italic">
                        Total Quotation Amount in Words:{" "}
                        <strong>{numberToWords(totals.grandTotal)}</strong>
                      </p>
                    </div>

                    {renderPowLegend("print")}

                    {/* Quotation Signatures Block */}
                    <div className="grid grid-cols-2 gap-8 text-[8pt] pt-2 border-t border-black">
                      <div>
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Canvassed &amp; Acknowledged by:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.canvasser} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5" style={{ minHeight: "18px" }}>
                          {canvasserName}
                        </p>
                        <p className="text-[7pt]">
                          {canvasserTitle}
                        </p>
                        <p className="text-[6.5pt] text-slate-500">
                          {canvasserOffice}
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-[7.5pt] uppercase text-slate-500 mb-1">
                          Submitted by / Authorized Representative:
                        </p>
                        <div style={{ minHeight: "36px" }}>
                          <PrintedSignature src={signatures.submitter} />
                        </div>
                        <p className="font-bold uppercase border-b border-black pb-0.5 inline-block min-w-55 text-center">
                          {signatoryName}
                        </p>
                        <p className="text-[7pt]">{signatoryTitle}</p>
                        <p className="text-[6.5pt] text-slate-500">
                          {contractorName} | TIN: {contractorTin}
                        </p>
                      </div>
                    </div>
                  </>
                )}

                {/* Footer Statutory Note */}
                <div className="pt-4 text-center text-[6.5pt] text-slate-500 border-t border-slate-200 mt-4">
                  Official Document generated under Republic Act 9184 and
                  Republic Act 12009 (New Government Procurement Act). All
                  items, unit prices, and indirect markups strictly conform to
                  government statutory guidelines.
                </div>
              </div>
            </div>

            {/* Embedded Live Signatories Editor below Print Sheet */}
            {renderSignatoriesEditor("embedded")}
          </div>
        )}
      </div>

      {/* TOR Preview Modal */}
      {showTorPreviewModal && torPdfDataUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-4xl h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-800 flex items-center justify-between bg-slate-950">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-bold text-white">
                  Terms of Reference (TOR) Preview: {torPdfFileName}
                </span>
              </div>
              <button
                onClick={() => setShowTorPreviewModal(false)}
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 bg-slate-950 p-2">
              <iframe
                src={torPdfDataUrl}
                title="TOR Preview"
                className="w-full h-full rounded border border-slate-800"
              />
            </div>
          </div>
        </div>
      )}



      {/* LABOR (optional): description, % of materials or fixed amount, amount in words */}
      {showLaborModal && laborDraft && (() => {
        const base = laborBaseAmount(laborDraft, itemsMaterialTotal);
        const priced = laborTotalFor(laborDraft);
        const words = laborDraft.wordsOverride?.trim() || (base > 0 ? numberToWords(base) : "Zero Pesos Only");
        const setDraft = (patch: Partial<PowLabor>) =>
          setLaborDraft((d) => (d ? { ...d, ...patch } : d));
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
              <div className="px-6 py-4 border-b border-blue-500/30 flex items-center justify-between shrink-0 bg-slate-950">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-400" /> Labor Cost
                </span>
                <button
                  type="button"
                  onClick={() => setShowLaborModal(false)}
                  className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-6 space-y-4 overflow-y-auto text-xs">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 uppercase mb-1">
                    Labor scope / description
                  </label>
                  <textarea
                    rows={3}
                    value={laborDraft.description}
                    onChange={(e) => setDraft({ description: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {PRESET_LABOR_DESCRIPTIONS.map((pr) => (
                      <button
                        key={pr.pct}
                        type="button"
                        onClick={() => setDraft({ description: pr.text, pct: pr.pct, mode: "pct" })}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-blue-300 cursor-pointer"
                      >
                        {pr.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {(
                    [
                      ["pct", "% of materials"],
                      ["amount", "Fixed amount"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft({ mode: m })}
                      className={`px-3 py-1 rounded-lg font-semibold cursor-pointer border ${
                        laborDraft.mode === m
                          ? "bg-blue-600 text-white border-blue-500"
                          : "bg-slate-950 text-slate-400 border-slate-700"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {laborDraft.mode === "pct" ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {LABOR_PCT_PRESETS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() =>
                          setDraft({
                            pct,
                            description: laborDraft.description.replace(
                              /\(\d+(\.\d+)?% of Materials Cost\)/i,
                              `(${pct}% of Materials Cost)`,
                            ),
                          })
                        }
                        className={`px-2 py-0.5 rounded font-mono font-bold cursor-pointer ${
                          laborDraft.pct === pct ? "bg-blue-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      value={laborDraft.pct}
                      onChange={(e) => setDraft({ pct: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) })}
                      className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-right font-mono text-white"
                    />
                    <span className="text-slate-400">% × materials ₱{fmtPeso(itemsMaterialTotal)}</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">₱</span>
                    <input
                      type="number"
                      min={0}
                      value={laborDraft.amount}
                      onChange={(e) => setDraft({ amount: Math.max(0, parseFloat(e.target.value) || 0) })}
                      className="w-40 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-right font-mono text-white"
                    />
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-slate-400 uppercase mb-1">
                      Labor amount (before taxes) in words
                    </label>
                    <button
                      type="button"
                      onClick={() => setDraft({ wordsOverride: "" })}
                      className="text-[10px] text-blue-400 hover:text-blue-300 underline cursor-pointer"
                    >
                      Auto-sync
                    </button>
                  </div>
                  <input
                    type="text"
                    value={words}
                    onChange={(e) => setDraft({ wordsOverride: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-amber-300"
                  />
                </div>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-300 space-y-0.5">
                  <div className="flex justify-between">
                    <span>Labor before taxes</span>
                    <span>₱{fmtPeso(base)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-300 font-bold">
                    <span>Labor line total (OCM, W.Tax, EW.Tax, RET, VAT{mcitOn ? ", MCIT" : ""} added)</span>
                    <span>₱{fmtPeso(priced)}</span>
                  </div>
                </div>
              </div>

              <div className="px-6 py-3 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0 bg-slate-950">
                {labor ? (
                  <button
                    type="button"
                    onClick={handleRemoveLabor}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-red-300 bg-red-950/40 hover:bg-red-900/40 border border-red-500/30 cursor-pointer"
                  >
                    Remove labor
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowLaborModal(false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveLabor}
                    className="px-4 py-1.5 rounded-lg text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 cursor-pointer"
                  >
                    {labor ? "Update labor" : "Add labor"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 🔒 OWNER / HIGHER MANAGER APPROVAL GATE MODAL */}
      <ApprovalGateModal
        isOpen={showApprovalGateModal}
        onClose={() => setShowApprovalGateModal(false)}
        docTitle={
          docMode === "POW"
            ? "Program of Work (POW)"
            : "Formal Price Quotation (RFQ)"
        }
        trackingOrRefNo={trackingNumber}
        approvalRecord={{
          recordId: trackingNumber,
          docType: docMode === "POW" ? "POW" : "QUOTATION",
          status: approvalStatus,
          submittedBy: submittedByUserName || preparedByName,
          submittedByRole: submittedByRole || "Technical Estimator",
          submittedAt: submittedAt,
          approvedBy: approvedByUserName,
          approvedByRole: approvedByRole,
          approvedAt: approvedAt,
          notes: approvalNotes,
        }}
        onSubmitForApproval={() => {
          handleSubmitForApproval();
          setShowApprovalGateModal(false);
        }}
        onApprove={(notes) => {
          handleApproveAndSync(notes);
          setShowApprovalGateModal(false);
        }}
        onRevertToDraft={() => {
          handleRevertToDraft();
          setShowApprovalGateModal(false);
        }}
      />

      {/* 📥 SAVE SUCCESS MODAL */}
      {saveSuccessModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-md w-full p-6 text-center shadow-2xl space-y-4 animate-scaleIn">
            <div className="w-14 h-14 rounded-full bg-emerald-500/20 text-emerald-400 mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Document Successfully Saved</h3>
              <p className="text-xs text-slate-400 mt-1">
                Saved under Ref: <span className="font-mono text-sky-400 font-bold">{projectRefNo || trackingNumber}</span>
              </p>
            </div>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setSaveSuccessModal(false);
                  handleDownload(downloadFormat);
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-md"
              >
                <Download className="w-4 h-4" /> Download Official File ({downloadFormat.toUpperCase()})
              </button>
              {onNavigateToDashboard && (
                <button
                  type="button"
                  onClick={() => {
                    setSaveSuccessModal(false);
                    onNavigateToDashboard();
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold text-xs flex items-center justify-center gap-2 border border-slate-700 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" /> View All Saved POWs &amp; Transactions
                </button>
              )}
              <button
                type="button"
                onClick={() => setSaveSuccessModal(false)}
                className="w-full py-2 px-4 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-white text-xs font-semibold cursor-pointer"
              >
                Continue Editing
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const PowModal: React.FC<PowModalProps> = (props) => {
  // Dashboard + editor switching is only for the standalone POW tab (not project / dialog usage).
  const standalone = !props.activeProjectRefNo && !props.onClose && !props.docScope;
  const tenantId = props.tenant?.id || "default";
  const { currentUser } = useAuth();
  const actor = currentUser?.fullName;
  const initialTargetRef = useRef(standalone ? consumeOpenPowTarget() : null);
  const [view, setView] = useState<"dashboard" | "editor">(
    !standalone || initialTargetRef.current ? "editor" : "dashboard",
  );
  const [current, setCurrent] = useState<{ scope?: string; nonce: number; mode?: PowDocumentMode; blank?: boolean }>(() =>
    initialTargetRef.current
      ? { scope: initialTargetRef.current.scope, mode: initialTargetRef.current.mode, blank: false, nonce: 1 }
      : { nonce: 0 },
  );
  const [saved, setSaved] = useState<SavedPowSummary[]>(() => (standalone ? listSavedPows(tenantId) : []));
  const [job, setJob] = useState<{ doc: SavedPowSummary; format: "pdf" | "word"; nonce: number } | null>(null);

  const refreshList = () => setSaved(listSavedPows(tenantId));
  const openDoc = (scope?: string, mode?: PowDocumentMode, blank = false) => {
    setCurrent((c) => ({ scope, mode, blank, nonce: c.nonce + 1 }));
    setView("editor");
  };
  const backToDashboard = () => {
    refreshList();
    setView("dashboard");
  };
  const company = { name: props.tenant?.companyName, address: props.tenant?.address, tin: props.tenant?.tin };
  const isSimple = (m?: PowDocumentMode) => m === "INVOICE" || m === "DELIVERY_RECEIPT";
  const newDoc = (mode: PowDocumentMode) => openDoc(createBlankPow(tenantId, new Date(), localStorage, mode, actor).scope, mode);

  const content = isSimple(current.mode) && current.scope ? (
    <VaultErrorBoundary fallbackTitle="Invoice & Delivery Receipt Module">
      <PowSimpleDoc key={current.nonce} tenant={props.tenant} scope={current.scope} onNewDocument={(m) => newDoc(m)} />
    </VaultErrorBoundary>
  ) : (
    <VaultErrorBoundary fallbackTitle="Program of Work & Quotation Module">
      <POWModalContent
        key={current.nonce}
        {...props}
        onNavigateToDashboard={backToDashboard}
        initialMode={(current.mode === "QUOTATION" ? "QUOTATION" : current.mode === "POW" ? "POW" : undefined) ?? props.initialMode}
        docScope={current.scope ?? props.docScope}
        startBlank={current.scope || current.blank ? true : props.startBlank}
        newModes={standalone ? ["POW", "QUOTATION", "INVOICE", "DELIVERY_RECEIPT"] : ["POW", "QUOTATION"]}
        onNewDocument={(mode, replaced) => {
          if (standalone) {
            // The current document stays in the transactions list (it auto-saves); an unused empty one is dropped.
            if (replaced.wasEmpty && current.scope) {
              deleteSavedPow(tenantId, current.scope);
              deletePdfData(replaced.torKey).catch(console.error);
            }
            refreshList();
            newDoc(mode);
          } else if (mode === "POW" || mode === "QUOTATION") {
            // Project / dialog use: this document IS the project's draft, so New replaces it with a clean one.
            try {
              localStorage.removeItem(replaced.storageKey);
            } catch {
              /* storage blocked */
            }
            deletePdfData(replaced.torKey).catch(console.error);
            openDoc(undefined, mode, true);
          }
        }}
      />
    </VaultErrorBoundary>
  );
  if (!standalone) return content;

  if (view === "dashboard") {
    return (
      <>
        <PowDashboard
          docs={saved}
          busyKey={job?.doc.key}
          onNew={newDoc}
          onNewFrom={(target, source) => {
            const made = createSimpleDocFromSource(tenantId, source.scope, target, new Date(), localStorage, company, actor);
            if (made) openDoc(made.scope, target);
            else {
              alert("That document could not be found any more.");
              refreshList();
            }
          }}
          onEdit={(d) => openDoc(d.scope, d.mode)}
          onDuplicate={(d) => {
            const made = duplicateSavedPow(tenantId, d.scope, new Date(), localStorage, actor);
            refreshList();
            if (made) openDoc(made.scope, d.mode);
          }}
          onDownload={(d, format) => setJob({ doc: d, format, nonce: Date.now() })}
          onDelete={(d) => {
            if (!window.confirm(`Delete "${d.title}" (${d.refNo || d.scope})? It is removed from the list and recorded in the audit trail.`)) return;
            softDeleteSavedPow(tenantId, d.scope, new Date(), localStorage, actor);
            refreshList();
          }}
        />
        {job && (
          // Off-screen render of the document so the dashboard can download it without opening it.
          <div aria-hidden style={{ position: "fixed", left: "-9999px", top: "0px", width: "1400px", zIndex: -1 }}>
            {job.doc.mode === "INVOICE" || job.doc.mode === "DELIVERY_RECEIPT" ? (
              <PowSimpleDoc key={job.nonce} tenant={props.tenant} scope={job.doc.scope} autoExport={{ format: job.format }} onAutoExportDone={() => setJob(null)} />
            ) : (
              <POWModalContent
                key={job.nonce}
                tenant={props.tenant}
                docScope={job.doc.scope}
                startBlank
                initialMode={job.doc.mode === "QUOTATION" ? "QUOTATION" : "POW"}
                autoExport={job.format}
                onAutoExportDone={() => setJob(null)}
              />
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <div className="flex items-center gap-2 px-4 py-2 border-b border-slate-800 bg-slate-900/60">
        <button
          type="button"
          onClick={backToDashboard}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" /> POW Transactions
        </button>
        {current.scope && <span className="text-[11px] text-slate-400 font-mono truncate">Editing: {current.scope}</span>}
      </div>
      {content}
    </>
  );
};
export default PowModal;
