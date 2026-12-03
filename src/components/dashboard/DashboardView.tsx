// cspell:words PhilGEPS, COSH, BOSH, FSIC, BPLO, NIRC, PCAB, CIAP, centavos
import React from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  ArrowDownLeft,
  Banknote,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileCheck,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderKanban,
  Info,
  Layers,
  Paperclip,
  Receipt,
  ReceiptText,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Wallet,
  X,
  XCircle,
  Landmark,
  Coins,
  Smartphone,
  Boxes,
  Warehouse,
  History,
  Award,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { loadVaultItems } from '../../utils/vaultIndexedDB';
import {
  listEntries,
  GENERAL_PROJECT,
  OPERATIONAL_LABEL,
  CATEGORY_LABEL,
  PAY_METHOD_LABEL,
  FUNDING_LABEL,
  INCOME_FUND_LABEL,
  isBeginningBalanceEntry,
  isRealChequeEntry,
  isTransferEntry,
  type Actor,
  type LedgerEntry,
} from '../../utils/ledgerStore';
import { formatPesos } from '../../utils/ledgerMoney';
import {
  listInventoryItems,
  listWarehouses,
  getWarehouseName,
  type InventoryItem,
  type WarehouseInfo,
} from '../../utils/inventoryStore';
import { auditEvent, getAuditLogs, verifyAuditIntegrity } from '../../utils/auditStore';
import { TodayAuditFeed } from '../audit/TodayAuditFeed';
import { listUnifiedProjects, countUnified, STAGE_LABEL as PROJECT_STAGE_LABEL, STAGE_ORDER as PROJECT_STAGE_ORDER, type UnifiedProject } from '../../utils/projectStatus';
import { hasTabAccess } from '../../types';
import {
  computeDashboard,
  emptyRaw,
  pctOf,
  readTenantStorage,
  STAGE_LABEL,
  EXPIRY_WINDOW_DAYS,
  normRef,
  type ApprovalStatus,
  type DashboardData,
  type ProjectRow,
  type ProjectStage,
  type RawTenantData,
  type SlotState,
  type DocSlot,
} from '../../utils/dashboardAnalytics';
import { BorderBeam } from '../common/BorderBeam';
import { EntryDetailModal } from '../ledger/EntryDetailModal';
import {
  exportMasterTransactionsPdf,
  exportAuditTrailPdf,
} from '../../utils/reportPdfGenerators';

interface DashboardViewProps {
  setActiveTab: (tab: string) => void;
}

// Same events the rest of the app uses to say "stored data changed" (sync applies, other tabs, approvals, merges).
const REFRESH_EVENTS = [
  'storage',
  'focus',
  'bidocs:ledger-updated',
  'bidocs:approval_updated',
  'bidocs:merged_packages_updated',
  'bidocs:tenants-updated',
  'bidocs:inventory_updated',
];

const card = 'min-w-0 rounded-2xl border border-slate-700/70 bg-slate-900/80 p-4 sm:p-5';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym: string) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1] ?? m} ${y}`; };
const dateLabel = (ms: number | null) => (ms === null ? 'No deadline' : new Date(ms).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }));
const daysText = (d: number | null) => (d === null ? '' : d < 0 ? `${-d}d overdue` : d === 0 ? 'today' : `${d}d left`);

// Colours are never the only signal: every series also has a text label and a number next to it.
const STAGE_CLASS: Record<ProjectStage, string> = {
  OPEN: 'bg-sky-400', AWAITING_RESULT: 'bg-amber-400', WON: 'bg-emerald-400', LOST: 'bg-rose-400',
  DISQUALIFIED: 'bg-fuchsia-400', CANCELLED: 'bg-slate-500', CLOSED: 'bg-slate-400',
};
const STATUS_LABEL: Record<ApprovalStatus, string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Pending approval', APPROVED: 'Approved' };
const STATUS_CLASS: Record<ApprovalStatus, string> = { DRAFT: 'bg-slate-400', PENDING_APPROVAL: 'bg-amber-400', APPROVED: 'bg-emerald-400' };
const TYPE_LABEL = { QUOTATION: 'Quotations', POW: 'Program of Works', TOR: 'Terms of Reference', BIDDING_PACKAGE: 'Bid packages' } as const;

const SLOT_STYLE: Record<SlotState, { cls: string; label: string; Icon: React.ElementType }> = {
  valid: { cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200', label: 'On file', Icon: CheckCircle2 },
  expiring: { cls: 'border-amber-500/50 bg-amber-500/10 text-amber-200', label: 'Expiring', Icon: Clock },
  expired: { cls: 'border-rose-500/50 bg-rose-500/10 text-rose-200', label: 'Expired', Icon: XCircle },
  missing: { cls: 'border-slate-700 bg-slate-800/60 text-slate-300', label: 'Missing', Icon: AlertTriangle },
};

interface ClassADocDefinition {
  code: string;
  shortName: string;
  fullName: string;
  statutoryBasis: string;
  description: string;
  issuingAgency: string;
  validityPeriod: string;
  isOptional: boolean;
}

const CLASS_A_DETAILS: Record<string, ClassADocDefinition> = {
  'DOC-1': {
    code: 'DOC-1',
    shortName: 'PhilGEPS / mGEPS Certificate',
    fullName: 'PhilGEPS / mGEPS Platinum Certificate of Registration (Annex A)',
    statutoryBasis: 'RA 9184 & 2016 Revised IRR Section 23.1(a)(ii) / RA 12009',
    description: 'Mandatory electronic registration in the Philippine Government Electronic Procurement System (PhilGEPS / mGEPS) certifying active Platinum membership and verified Annex A Class A documents.',
    issuingAgency: 'Procurement Service - PhilGEPS / mGEPS (PS-DBM)',
    validityPeriod: 'Annual renewal (1 year from date of issuance)',
    isOptional: false,
  },
  'DOC-2': {
    code: 'DOC-2',
    shortName: 'DTI or SEC Certificate',
    fullName: 'Certificate of Registration from SEC, DTI, or CDA',
    statutoryBasis: 'RA 9184 Section 23.1(a)(i)',
    description: 'Proof of legal personality: DTI Business Name Certificate for sole proprietorships, SEC Certificate of Incorporation/Articles for corporations/partnerships, or CDA for cooperatives.',
    issuingAgency: 'Securities and Exchange Commission (SEC) / DTI / CDA',
    validityPeriod: 'DTI: 5 years; SEC/CDA: Perpetual unless revoked',
    isOptional: false,
  },
  'DOC-3': {
    code: 'DOC-3',
    shortName: 'Business Permit',
    fullName: "Mayor's / Business Permit",
    statutoryBasis: 'RA 9184 Section 23.1(a)(ii)',
    description: 'Valid Mayor’s or Business permit issued by the city or municipality where the principal place of business is located.',
    issuingAgency: 'Local Government Unit (City / Municipality BPLO)',
    validityPeriod: 'Annual (Calendar year ending December 31)',
    isOptional: false,
  },
  'DOC-4': {
    code: 'DOC-4',
    shortName: 'Barangay Business Permit',
    fullName: 'Barangay Business Clearance',
    statutoryBasis: 'Local Government Code of 1991 (RA 7160 Section 152)',
    description: 'Clearance from the host barangay certifying that the business is duly recorded and compliant with community regulations.',
    issuingAgency: 'Host Barangay Government',
    validityPeriod: 'Annual (1 calendar year)',
    isOptional: false,
  },
  'DOC-5': {
    code: 'DOC-5',
    shortName: 'Business Plate',
    fullName: 'Business Plate & Local Business Tax Receipt',
    statutoryBasis: 'Local Government Code / City Revenue Ordinance',
    description: 'Proof of issuance of annual business plate and official receipt for local taxes and regulatory fees.',
    issuingAgency: "City / Municipal Treasurer's Office",
    validityPeriod: 'Annual',
    isOptional: false,
  },
  'DOC-6': {
    code: 'DOC-6',
    shortName: 'BIR Certificate of Registration',
    fullName: 'BIR Certificate of Registration (BIR Form 2303)',
    statutoryBasis: 'National Internal Revenue Code (NIRC) Section 236',
    description: 'Official tax registration certificate specifying registered business activities, tax types (Income, 12% VAT, Withholding), and RDO jurisdiction.',
    issuingAgency: 'Bureau of Internal Revenue (BIR Revenue District Office)',
    validityPeriod: 'Perpetual unless tax type or business address changes',
    isOptional: false,
  },
  'DOC-7': {
    code: 'DOC-7',
    shortName: 'BIR Tax Clearance for Bidding',
    fullName: 'Tax Clearance Certificate for Bidding Purposes (EO 398)',
    statutoryBasis: 'Executive Order No. 398, Series of 2005 & BIR Regulations',
    description: 'Official clearance from the BIR National Office certifying that the bidder has no outstanding tax liabilities and has filed all returns.',
    issuingAgency: 'BIR National Office - Collection Enforcement Division',
    validityPeriod: 'Six (6) months to one (1) year as indicated on clearance',
    isOptional: false,
  },
  'DOC-8': {
    code: 'DOC-8',
    shortName: 'PCAB License',
    fullName: 'Philippine Contractors Accreditation Board (PCAB) License',
    statutoryBasis: 'Republic Act No. 4566 & RA 9184 for Infrastructure',
    description: 'Mandatory license for all government infrastructure works, certifying contractor classification, category, and allowable single contract capacity.',
    issuingAgency: 'PCAB / CIAP (DTI Attached Agency)',
    validityPeriod: 'Contracting fiscal year (July 1 to June 30)',
    isOptional: false,
  },
  'DOC-9': {
    code: 'DOC-9',
    shortName: 'DOLE COSH or BOSH',
    fullName: 'DOLE Certified Safety & Health Officer Certificate (COSH / BOSH)',
    statutoryBasis: 'DOLE DO 198-18 (RA 11058) & DO 13-98 Guidelines',
    description: 'Mandatory certificate of training completion for Construction Safety & Health (COSH) or Basic Safety & Health (BOSH) by accredited safety officer.',
    issuingAgency: 'DOLE Accredited Occupational Safety & Health Organizations',
    validityPeriod: 'Perpetual training qualification with periodic safety refresher',
    isOptional: false,
  },
  'DOC-10': {
    code: 'DOC-10',
    shortName: 'Occupancy Permit',
    fullName: 'Certificate of Occupancy (Building Clearance)',
    statutoryBasis: 'National Building Code of the Philippines (PD 1096)',
    description: 'Official clearance from the Building Official confirming that the office or workshop facility conforms to building standards.',
    issuingAgency: 'City / Municipal Office of the Building Official (OBO)',
    validityPeriod: 'Permanent for the premises unless altered',
    isOptional: true,
  },
  'DOC-11': {
    code: 'DOC-11',
    shortName: 'Sanitary Permit',
    fullName: 'Sanitary Permit / Municipal Health Clearance',
    statutoryBasis: 'Code on Sanitation of the Philippines (PD 856)',
    description: 'Certification that the business establishment maintains required sanitary standards and municipal health clearance.',
    issuingAgency: 'City / Municipal Health Department',
    validityPeriod: 'Annual (Calendar year)',
    isOptional: true,
  },
  'DOC-12': {
    code: 'DOC-12',
    shortName: 'Fire Permit',
    fullName: 'Fire Safety Inspection Certificate (FSIC)',
    statutoryBasis: 'Revised Fire Code of the Philippines (RA 9514)',
    description: 'Annual inspection certification issued by the BFP confirming compliance with fire safety rules and emergency equipment.',
    issuingAgency: 'Bureau of Fire Protection (BFP)',
    validityPeriod: 'Annual (Valid for 1 year from issuance)',
    isOptional: true,
  },
  'DOC-13': {
    code: 'DOC-13',
    shortName: 'Secretary Certificate',
    fullName: "Secretary's Certificate / Board Resolution / SPA",
    statutoryBasis: 'RA 9184 2016 Revised IRR Section 25.3',
    description: 'Notarized board resolution or Special Power of Attorney designating the authorized representative with authority to sign and bind the firm.',
    issuingAgency: 'Corporate Secretary / Sole Proprietor / Notary Public',
    validityPeriod: 'Valid for the specific bidding project or designated period',
    isOptional: false,
  },
  'DOC-14': {
    code: 'DOC-14',
    shortName: 'Joint Venture Agreement',
    fullName: 'Joint Venture Agreement (JVA) or Notarized Intent',
    statutoryBasis: 'RA 9184 Section 23.1(b) / 24.1(b)',
    description: 'Executed agreement between joint venture partners specifying equity shares, lead partner, and joint & several liability.',
    issuingAgency: 'Joint Venture Partners / Notary Public',
    validityPeriod: 'Valid for the duration of the joint venture contract',
    isOptional: true,
  },
  'DOC-15': {
    code: 'DOC-15',
    shortName: 'Annual Financial Statement',
    fullName: 'Audited Financial Statements (AFS) Stamped Received by BIR',
    statutoryBasis: 'RA 9184 Section 23.1(a)(vi) (NFCC Computation)',
    description: 'Audited balance sheet and income statement stamped received by the BIR or Authorized Agent Bank for computing Net Financial Contracting Capacity.',
    issuingAgency: 'Independent Certified Public Accountant (CPA) / BIR',
    validityPeriod: 'Preceding calendar / fiscal year',
    isOptional: false,
  },
};

interface SelectedProjectInfo {
  id: string;
  ref: string;
  title: string;
  entity?: string;
  kind?: string;
  abcCents?: number;
  deadline?: number | null;
  daysLeft?: number | null;
  stage?: ProjectStage | string;
  generatedForms?: number;
  packageDocs?: number;
  mergedPdfs?: number;
  packageApproval?: ApprovalStatus | null;
  isOperational?: boolean;
}

const Section: React.FC<{
  title: string;
  icon: React.ReactNode;
  action?: { label: string; tab: string };
  go: (t: string) => void;
  children: React.ReactNode;
}> = ({ title, icon, action, go, children }) => (
  <section className={`${card} space-y-4`} aria-label={title}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-sm font-bold text-white flex items-center gap-2 min-w-0">
        {icon}
        <span className="truncate">{title}</span>
      </h2>
      {action && (
        <button
          type="button"
          onClick={() => go(action.tab)}
          className="shrink-0 text-xs font-semibold text-blue-300 hover:text-blue-200 flex items-center gap-1 cursor-pointer transition-colors"
          title={`Open ${action.label}`}
        >
          {action.label}
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
    {children}
  </section>
);

const Kpi: React.FC<{
  label: string;
  value: string;
  sub?: string;
  tone?: 'in' | 'out' | 'warn' | 'neutral';
  onClick?: () => void;
  clickableHint?: string;
}> = ({ label, value, sub, tone = 'neutral', onClick, clickableHint }) => {
  const color = tone === 'in' ? 'text-emerald-300' : tone === 'out' ? 'text-rose-300' : tone === 'warn' ? 'text-amber-300' : 'text-white';
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">{label}</p>
        {onClick && <ArrowUpRight className="w-3.5 h-3.5 text-slate-500 group-hover:text-blue-300 transition-colors shrink-0" />}
      </div>
      <p className={`mt-1 text-xl sm:text-2xl font-black font-mono break-words ${color}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] text-slate-400 break-words group-hover:text-slate-300 transition-colors">{sub}</p>}
      {clickableHint && (
        <p className="mt-1.5 text-[10px] text-blue-400 font-semibold opacity-70 group-hover:opacity-100 transition-opacity">
          {clickableHint} →
        </p>
      )}
    </>
  );
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={`${card} text-left cursor-pointer hover:border-slate-500 hover:bg-slate-900 transition-all group`}
      title={clickableHint || `Click to view details for ${label}`}
    >
      {body}
    </button>
  ) : (
    <div className={card}>{body}</div>
  );
};

/** One bar split into labelled segments, with a clickable legend. */
const StackedBar: React.FC<{
  segments: { key: string; label: string; value: number; cls: string }[];
  ariaLabel: string;
  onClickSegment?: (segmentKey: string, label: string) => void;
}> = ({ segments, ariaLabel, onClickSegment }) => {
  const live = segments.filter((s) => s.value > 0);
  const total = live.reduce((a, s) => a + s.value, 0);
  if (!total) return null;
  return (
    <div className="space-y-2">
      <div
        role="img"
        aria-label={`${ariaLabel}: ${live.map((s) => `${s.label} ${s.value}`).join(', ')}`}
        className="flex h-3 w-full overflow-hidden rounded-full bg-slate-800"
      >
        {live.map((s) => (
          <div
            key={s.key}
            className={`${s.cls} ${onClickSegment ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
            style={{ width: `${(s.value / total) * 100}%` }}
            title={onClickSegment ? `${s.label}: ${s.value} (Click to filter / view)` : `${s.label}: ${s.value}`}
            onClick={onClickSegment ? () => onClickSegment(s.key, s.label) : undefined}
          />
        ))}
      </div>
      <ul className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-300">
        {live.map((s) => (
          <li
            key={s.key}
            onClick={onClickSegment ? () => onClickSegment(s.key, s.label) : undefined}
            className={`flex items-center gap-2 min-w-0 ${
              onClickSegment ? 'cursor-pointer hover:text-white group p-0.5 -mx-0.5 rounded hover:bg-slate-800/50 transition-colors' : ''
            }`}
            title={onClickSegment ? `Filter / view ${s.label}` : undefined}
          >
            <span className={`h-2.5 w-2.5 shrink-0 rounded-sm ${s.cls} ${onClickSegment ? 'group-hover:scale-110 transition-transform' : ''}`} aria-hidden />
            <span className="truncate">{s.label}</span>
            <span className="ml-auto font-mono font-bold text-white">{s.value}</span>
            {onClickSegment && <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-slate-300" />}
          </li>
        ))}
      </ul>
    </div>
  );
};

const BarRow: React.FC<{
  label: string;
  value: string;
  pct: number;
  cls: string;
  onClick?: () => void;
  title?: string;
}> = ({ label, value, pct, cls, onClick, title }) => {
  const content = (
    <div className={`space-y-1 w-full ${onClick ? 'group p-1.5 -mx-1.5 rounded-lg hover:bg-slate-800/60 cursor-pointer transition-colors' : ''}`} title={title}>
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className={`min-w-0 truncate text-slate-300 ${onClick ? 'group-hover:text-blue-300 group-hover:font-medium transition-colors flex items-center gap-1.5' : ''}`}>
          {onClick && <span className="w-1.5 h-1.5 rounded-full bg-blue-400 opacity-0 group-hover:opacity-100 transition-opacity" />}
          {label}
        </span>
        <span className="shrink-0 font-mono font-bold text-white flex items-center gap-1">
          {value}
          {onClick && <ChevronRight className="w-3 h-3 text-slate-500 group-hover:text-blue-300 opacity-60 group-hover:opacity-100 transition-opacity" />}
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden" aria-hidden>
        <div className={`h-2 rounded-full ${cls} ${onClick ? 'group-hover:brightness-110 transition-all' : ''}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );

  return onClick ? (
    <button type="button" onClick={onClick} className="w-full text-left cursor-pointer">
      {content}
    </button>
  ) : (
    content
  );
};

const Empty: React.FC<{ text: string; cta?: string; onClick?: () => void }> = ({ text, cta, onClick }) => (
  <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-4 text-xs text-slate-400 space-y-2">
    <p>{text}</p>
    {cta && onClick && <button type="button" onClick={onClick} className="font-semibold text-blue-300 hover:text-blue-200 cursor-pointer">{cta}</button>}
  </div>
);

const Ring: React.FC<{ pct: number; label: string; onClick?: () => void }> = ({ pct, label, onClick }) => {
  const r = 34, c = 2 * Math.PI * r;
  const svg = (
    <svg viewBox="0 0 84 84" className="h-24 w-24 shrink-0 transition-transform duration-200 group-hover:scale-105" role="img" aria-label={`${label}: ${pct}%`}>
      <circle cx="42" cy="42" r={r} fill="none" strokeWidth="9" className="stroke-slate-800" />
      <circle
        cx="42"
        cy="42"
        r={r}
        fill="none"
        strokeWidth="9"
        strokeLinecap="round"
        className={pct >= 80 ? 'stroke-emerald-400' : pct >= 50 ? 'stroke-amber-400' : 'stroke-rose-400'}
        strokeDasharray={`${(pct / 100) * c} ${c}`}
        transform="rotate(-90 42 42)"
      />
      <text x="42" y="47" textAnchor="middle" className="fill-white text-[17px] font-black">{pct}%</text>
    </svg>
  );

  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className="group cursor-pointer p-1 rounded-2xl hover:bg-slate-800/40 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500"
      title="Click to open Document Vault"
    >
      {svg}
    </button>
  ) : (
    svg
  );
};

export const DashboardView: React.FC<DashboardViewProps> = ({ setActiveTab }) => {
  const { currentTenant, currentUser } = useAuth();
  const tenantId = currentTenant?.id || '';
  const brandColor = currentTenant?.brandColor || '#1e40af';

  const [raw, setRaw] = React.useState<RawTenantData>(emptyRaw);
  const [ledger, setLedger] = React.useState<ReturnType<typeof listEntries>>([]);
  const [vaultItems, setVaultItems] = React.useState<any[]>([]);
  const [inventoryItems, setInventoryItems] = React.useState<InventoryItem[]>(() =>
    tenantId ? listInventoryItems(tenantId) : []
  );
  const [warehouses, setWarehouses] = React.useState<WarehouseInfo[]>(() =>
    tenantId ? listWarehouses(tenantId) : []
  );
  // Bid projects and direct (negotiated) projects together, as the Project Status tab counts them.
  const [unifiedProjects, setUnifiedProjects] = React.useState<UnifiedProject[]>(() => (tenantId ? listUnifiedProjects(tenantId) : []));
  const [now, setNow] = React.useState(() => Date.now());

  // Interactive Modal States
  const [selectedProject, setSelectedProject] = React.useState<SelectedProjectInfo | null>(null);
  const [selectedSlot, setSelectedSlot] = React.useState<DocSlot | null>(null);
  const [openEntryId, setOpenEntryId] = React.useState<string | null>(null);
  const [projectTxSearch, setProjectTxSearch] = React.useState('');

  const actor: Actor = React.useMemo(() => ({
    id: currentUser?.id || 'anonymous',
    name: currentUser?.fullName || 'User',
  }), [currentUser]);

  const reloadData = React.useCallback(() => {
    try { setRaw(readTenantStorage(tenantId, localStorage)); } catch { setRaw(emptyRaw()); }
    try { setLedger(tenantId ? listEntries(tenantId) : []); } catch { setLedger([]); }
    try { setUnifiedProjects(tenantId ? listUnifiedProjects(tenantId) : []); } catch { setUnifiedProjects([]); }
    try { setInventoryItems(tenantId ? listInventoryItems(tenantId) : []); } catch { setInventoryItems([]); }
    try { setWarehouses(tenantId ? listWarehouses(tenantId) : []); } catch { setWarehouses([]); }
    setNow(Date.now());
    loadVaultItems(tenantId)
      .then((items) => { setVaultItems(Array.isArray(items) ? items : []); })
      .catch(() => {
        let fallback: any[] = [];
        try { const p = JSON.parse(localStorage.getItem(`bidocs_vault_items_${tenantId}`) || '[]'); if (Array.isArray(p)) fallback = p; } catch { /* corrupt: show as empty */ }
        setVaultItems(fallback);
      });
  }, [tenantId]);

  React.useEffect(() => {
    reloadData();
    REFRESH_EVENTS.forEach((e) => window.addEventListener(e, reloadData));
    return () => { REFRESH_EVENTS.forEach((e) => window.removeEventListener(e, reloadData)); };
  }, [reloadData]);

  const d: DashboardData = React.useMemo(() => computeDashboard(raw, vaultItems, ledger, now), [raw, vaultItems, ledger, now]);
  const { projects: p, vault: v, quotes: q, money: m } = d;
  const s = m.summary;
  const go = setActiveTab;

  // Inventory Asset Analytics
  const totalInventoryAssetCents = React.useMemo(() => {
    return inventoryItems.reduce((acc, it) => acc + (it.totalCostCents || 0), 0);
  }, [inventoryItems]);

  const allocatedInventoryAssetCents = React.useMemo(() => {
    return inventoryItems
      .filter((it) => it.status === 'ALLOCATED_TO_PROJECT' || it.status === 'DELIVERED_TO_PROJECT' || it.status === 'CONSUMED')
      .reduce((acc, it) => acc + (it.totalCostCents || 0), 0);
  }, [inventoryItems]);

  const inStockInventoryCount = React.useMemo(() => {
    return inventoryItems.filter((it) => it.status === 'IN_STOCK').length;
  }, [inventoryItems]);

  const inStockAssetCents = React.useMemo(() => {
    return inventoryItems
      .filter((it) => it.status === 'IN_STOCK')
      .reduce((acc, it) => acc + (it.totalCostCents || 0), 0);
  }, [inventoryItems]);

  // Bidding Procurement Analytics
  const unifiedCounts = React.useMemo(() => countUnified(unifiedProjects), [unifiedProjects]);
  const wonCount = p.byStage.WON || 0;
  const lostCount = p.byStage.LOST || 0;
  const disqualifiedCount = p.byStage.DISQUALIFIED || 0;
  const resolvedCount = wonCount + lostCount + disqualifiedCount;
  const winRatePct = resolvedCount > 0 ? Math.round((wonCount / resolvedCount) * 100) : 0;
  const wonAbcCents = React.useMemo(() => {
    return p.rows.filter((r) => r.stage === 'WON').reduce((acc, r) => acc + (r.abcCents || 0), 0);
  }, [p.rows]);

  const stageSegments = (Object.keys(STAGE_LABEL) as ProjectStage[]).map((k) => ({
    key: k, label: STAGE_LABEL[k], value: p.byStage[k] ?? 0, cls: STAGE_CLASS[k],
  }));
  const kindMax = Math.max(0, ...Object.values(p.byKind).map((n) => n ?? 0));
  const fundingRows = Object.entries(s.incomeBySource).filter(([, c]) => (c ?? 0) > 0);
  const fundingMax = Math.max(0, ...fundingRows.map(([, c]) => c ?? 0));

  const getProjectLabel = React.useCallback((projectId: string) => {
    if (projectId === GENERAL_PROJECT) return OPERATIONAL_LABEL;
    const opp = raw.opportunities.find((o) => {
      const refs = [o.philgepsRefNo, o.projectReferenceNumber, o.refNo, o.id].map(normRef).filter(Boolean);
      return o.id === projectId || refs.includes(normRef(projectId));
    });
    if (opp) return opp.title || opp.biddingProjectTitle || opp.philgepsRefNo || projectId;
    return projectId;
  }, [raw.opportunities]);

  const openProjectModal = (r: ProjectRow) => {
    setSelectedProject({
      id: r.id,
      ref: r.ref,
      title: r.title,
      entity: r.entity,
      kind: r.kind,
      abcCents: r.abcCents,
      deadline: r.deadline,
      daysLeft: r.daysLeft,
      stage: r.stage,
      generatedForms: r.generatedForms,
      packageDocs: r.packageDocs,
      mergedPdfs: r.mergedPdfs,
      packageApproval: r.packageApproval,
      isOperational: false,
    });
    setProjectTxSearch('');
  };

  const openProjectBySummaryRow = (r: { id: string; label: string; incomeCents: number; spentCents: number; netCents: number }) => {
    if (r.id === GENERAL_PROJECT || r.label === OPERATIONAL_LABEL) {
      setSelectedProject({
        id: GENERAL_PROJECT,
        ref: 'GENERAL',
        title: OPERATIONAL_LABEL,
        entity: 'Company Internal Operations',
        kind: 'Operational Overhead',
        abcCents: 0,
        deadline: null,
        daysLeft: null,
        stage: 'WON',
        generatedForms: 0,
        packageDocs: 0,
        mergedPdfs: 0,
        packageApproval: null,
        isOperational: true,
      });
      setProjectTxSearch('');
      return;
    }

    const existing = p.rows.find((x) => x.id === r.id || x.ref === r.id || normRef(x.ref) === normRef(r.id) || normRef(x.id) === normRef(r.id));
    if (existing) {
      openProjectModal(existing);
    } else {
      setSelectedProject({
        id: r.id,
        ref: r.id,
        title: r.label,
        entity: 'Procuring Entity / Client',
        kind: 'Bidding Project',
        abcCents: r.incomeCents,
        deadline: null,
        daysLeft: null,
        stage: 'OPEN',
        generatedForms: 0,
        packageDocs: 0,
        mergedPdfs: 0,
        packageApproval: null,
        isOperational: false,
      });
      setProjectTxSearch('');
    }
  };

  // Transactions linked to selected project
  const projectTxs = React.useMemo(() => {
    if (!selectedProject) return [];
    if (selectedProject.isOperational || selectedProject.id === GENERAL_PROJECT) {
      return ledger.filter((e) => e.projectId === GENERAL_PROJECT);
    }
    const targetRefs = [
      selectedProject.id,
      selectedProject.ref,
      normRef(selectedProject.id),
      normRef(selectedProject.ref),
    ].filter(Boolean);

    return ledger.filter((e) => {
      if (e.projectId === GENERAL_PROJECT) return false;
      const entryRef = normRef(e.projectId);
      return (
        e.projectId === selectedProject.id ||
        e.projectId === selectedProject.ref ||
        targetRefs.includes(entryRef) ||
        targetRefs.includes(e.projectId)
      );
    });
  }, [selectedProject, ledger]);

  const filteredProjectTxs = React.useMemo(() => {
    if (!projectTxSearch.trim()) return projectTxs;
    const q = projectTxSearch.toLowerCase();
    return projectTxs.filter((tx) => {
      const ref = tx.kind === 'INCOME' ? tx.chequeNo : tx.receiptNo;
      const party = tx.kind === 'INCOME' ? tx.payer : tx.supplier;
      const text = [tx.date, tx.kind, ref, party, tx.description].filter(Boolean).join(' ').toLowerCase();
      return text.includes(q);
    });
  }, [projectTxs, projectTxSearch]);

  const projectIncomeCents = projectTxs
    .filter((e) => e.kind === 'INCOME' && e.status !== 'BOUNCED')
    .reduce((sum, e) => sum + (e.amountCents ?? 0), 0);
  const projectSpentCents = projectTxs
    .filter((e) => e.kind === 'EXPENSE')
    .reduce((sum, e) => sum + (e.amountCents ?? 0), 0);
  const projectNetCents = projectIncomeCents - projectSpentCents;

  // Selected entry for full detail modal
  const activeDetailEntry = React.useMemo(() => {
    if (!openEntryId) return null;
    return ledger.find((e) => e.id === openEntryId) ?? null;
  }, [openEntryId, ledger]);

  // Files in vault matching selected document slot
  const matchingVaultFiles = React.useMemo(() => {
    if (!selectedSlot) return [];
    return vaultItems.filter((it) => {
      const code = String(it.documentCode || '').toUpperCase().trim();
      return code === selectedSlot.code;
    });
  }, [selectedSlot, vaultItems]);

  return (
    <div className="space-y-5 animate-fadeIn min-w-0">
      {/* Welcome */}
      <div className="relative overflow-hidden rounded-3xl border border-slate-700/60 bg-linear-to-br from-slate-900/90 via-[#0b1020]/95 to-slate-900/90 p-5 sm:p-7 shadow-2xl">
        <BorderBeam size={260} duration={9} colorFrom={brandColor} colorTo="#8b5cf6" borderWidth={1.8} />
        <div className="relative z-10 space-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-md text-xs font-mono font-bold text-white shadow-sm" style={{ backgroundColor: brandColor }}>{currentTenant?.brandCode || 'BIDOCS'}</span>
            <span className="text-xs text-slate-300 font-mono">TIN: {currentTenant?.tin || 'Not Configured'}</span>
          </div>
          <h1 className="text-xl sm:text-3xl font-black text-white tracking-tight break-words">
            Welcome back, <span className="text-shimmer">{currentUser?.fullName || 'User'}</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-300 break-words">
            Live analytics for <strong className="text-white font-semibold">{currentTenant?.companyName || 'your company'}</strong>: projects, documents, quotations, income and expenses. Every metric, chart, and transaction row is clickable for full itemized drill-down.
          </p>
        </div>
      </div>

      {/* Quick Official PDF Reports Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-900/80 border border-slate-800 shadow-sm">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <FileCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Official Reports (100% Transaction-Accurate Legal PDF):</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() =>
              exportMasterTransactionsPdf({
                tenantName: currentTenant?.companyName || 'Company',
                entries: ledger,
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-950/80 hover:bg-blue-900 text-blue-200 border border-blue-700/60 text-xs font-bold cursor-pointer transition shadow-xs"
            title="Download unified chronological Master Transaction Ledger report in PDF"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>Export Master Ledger (PDF)</span>
          </button>
          {hasTabAccess(currentUser, 'audit-trail') && (
          <button
            type="button"
            onClick={() => {
              const logs = getAuditLogs(tenantId);
              exportAuditTrailPdf({
                tenantName: currentTenant?.companyName || 'Company',
                logs,
                integrity: verifyAuditIntegrity(tenantId),
              });
              auditEvent({
                action: 'EXPORT', entityType: 'REPORT', entityId: 'audit-trail-pdf', entityName: 'Audit trail PDF',
                summary: `Exported ${logs.length} audit records to PDF from the dashboard`, details: { format: 'PDF', records: logs.length },
              });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-950/80 hover:bg-purple-900 text-purple-200 border border-purple-700/60 text-xs font-bold cursor-pointer transition shadow-xs"
            title="Download tamper-evident SHA-256 digital footprint audit trail report in PDF"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-purple-400" />
            <span>Export Audit Trail (PDF)</span>
          </button>
          )}
        </div>
      </div>

      {/* Needs attention */}
      {d.alerts.length > 0 && (
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-2" aria-label="Needs attention">
          {d.alerts.map((a, i) => {
            const tone = a.level === 'danger' ? 'border-rose-500/50 bg-rose-500/10 text-rose-100 hover:bg-rose-500/20' : a.level === 'warn' ? 'border-amber-500/40 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20' : 'border-sky-500/40 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20';
            const Icon = a.level === 'danger' ? ShieldAlert : a.level === 'warn' ? AlertTriangle : Info;
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => go(a.tab)}
                  className={`w-full flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-medium cursor-pointer transition-all shadow-xs ${tone}`}
                  title={`Open ${a.tab.toUpperCase()} to address this alert`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words flex-1">{a.text}</span>
                  <span className="text-[10px] uppercase font-bold tracking-wider shrink-0 opacity-80 flex items-center gap-0.5">
                    Resolve <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Headline numbers */}
      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* 1. Live Bank Balance */}
        <Kpi
          label="Live Bank Balance"
          value={formatPesos(s.liveBankBalanceCents)}
          sub={`Cleared: ${formatPesos(s.clearedChequesCents)} · Starting: ${formatPesos(s.bankStartingBalanceCents)}`}
          tone="in"
          onClick={() => go('ledger')}
          clickableHint="Open Ledger Cash & Bank Center"
        />

        {/* 2. Total Liquid Funds */}
        <Kpi
          label="Total Liquid Funds"
          value={formatPesos(s.totalLiquidFundsCents)}
          sub={`Bank: ${formatPesos(s.liveBankBalanceCents)} · Cash: ${formatPesos(s.liveCashBalanceCents)} · E-Wallet: ${formatPesos(s.liveEWalletBalanceCents)}`}
          tone="in"
          onClick={() => go('ledger')}
          clickableHint="View Liquid Funds Breakdown"
        />

        {/* 3. Cheques Received */}
        <Kpi
          label="Cheques Received"
          value={formatPesos(s.chequesReceivedCents)}
          sub={`Cleared: ${formatPesos(s.clearedChequesCents)} · Pending: ${formatPesos(s.pendingChequesCents)}`}
          tone="in"
          onClick={() => go('ledger')}
          clickableHint="Open Cheque Clearing Register"
        />

        {/* 4. Expenses Disbursed */}
        <Kpi
          label="Expenses Disbursed"
          value={formatPesos(s.spentCents)}
          sub={`Net Cost ${formatPesos(s.spentCents - s.vat.totalCents)} · VAT ${formatPesos(s.vat.totalCents)}`}
          tone="out"
          onClick={() => go('ledger')}
          clickableHint="Open Expenses Breakdown"
        />

        {/* 5. Net Cash Flow */}
        <Kpi
          label="Net Cash Flow"
          value={formatPesos(s.netCents)}
          tone={s.netCents < 0 ? 'out' : 'in'}
          sub={`Operating Margin across ${s.counts.income + s.counts.expense} transactions`}
          onClick={() => go('ledger')}
          clickableHint="Open Master Balance"
        />

        {/* 6. Bidding Pipeline ABC */}
        <Kpi
          label="Bidding Pipeline ABC"
          value={formatPesos(p.totalAbcCents)}
          sub={`${p.openCount} Open · ${p.awaitingResult} Awaiting · ${winRatePct}% Win Rate`}
          onClick={() => go('opportunities')}
          clickableHint="Open Opportunity Finder"
        />

        {/* 7. Class A Vault Completeness */}
        <Kpi
          label="Class A Vault Docs"
          value={`${v.completenessPct}%`}
          sub={`${v.requiredPresent}/${v.requiredTotal} on file · ${v.uploadedFiles} uploaded`}
          tone={v.expiry.length ? 'warn' : 'neutral'}
          onClick={() => go('vault')}
          clickableHint="Open Document Vault"
        />

        {/* 8. Multi-Warehouse Inventory */}
        <Kpi
          label="Inventory Assets"
          value={formatPesos(totalInventoryAssetCents)}
          sub={`${inventoryItems.length} items across ${warehouses.length} warehouse${warehouses.length === 1 ? '' : 's'}`}
          onClick={() => go('inventory')}
          clickableHint="Open Multi-Warehouse Inventory"
        />
      </div>

      {/* Quick Liquid Cash & Bank Allocation Command Bar */}
      <div className="rounded-2xl border border-slate-700/70 bg-slate-900/90 p-3 sm:p-4 shadow-md">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-xs font-bold text-white uppercase tracking-wider">Treasury &amp; Real-Time Liquid Balances</h3>
              <p className="text-[11px] text-slate-400">Total liquid reserves allocated across corporate bank accounts, field cash, and e-wallets</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 flex items-center gap-1 cursor-pointer transition shrink-0"
          >
            <span>Open Cash &amp; Bank Accounts</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-3 pt-3 border-t border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <Landmark className="w-3 h-3 text-blue-400" /> Bank Accounts
            </span>
            <span className="font-mono font-bold text-white text-sm block mt-0.5 group-hover:text-blue-300 transition">
              {formatPesos(s.liveBankBalanceCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">Cleared &amp; starting</span>
          </button>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <Coins className="w-3 h-3 text-amber-400" /> Cash on Hand
            </span>
            <span className="font-mono font-bold text-white text-sm block mt-0.5 group-hover:text-amber-300 transition">
              {formatPesos(s.liveCashBalanceCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">Petty / field cash</span>
          </button>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <Smartphone className="w-3 h-3 text-violet-400" /> E-Wallets / RFID
            </span>
            <span className="font-mono font-bold text-white text-sm block mt-0.5 group-hover:text-violet-300 transition">
              {formatPesos(s.liveEWalletBalanceCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">GCash, Maya, Autosweep</span>
          </button>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <Clock className="w-3 h-3 text-emerald-400" /> Cheques Clearing
            </span>
            <span className="font-mono font-bold text-emerald-300 text-sm block mt-0.5 group-hover:underline">
              {formatPesos(s.pendingChequesCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">In clearing window</span>
          </button>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <ShieldCheck className="w-3 h-3 text-indigo-400" /> Tax Deductions
            </span>
            <span className="font-mono font-bold text-white text-sm block mt-0.5 group-hover:text-indigo-300 transition">
              {formatPesos(s.deductionsCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">5% VAT &amp; 2% EWT</span>
          </button>
          <button
            type="button"
            onClick={() => go('ledger')}
            className="p-2.5 rounded-xl bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 text-left transition cursor-pointer group"
          >
            <span className="text-[10px] text-slate-400 font-semibold block flex items-center gap-1">
              <Receipt className="w-3 h-3 text-rose-400" /> Claimable VAT
            </span>
            <span className="font-mono font-bold text-emerald-300 text-sm block mt-0.5 group-hover:underline">
              {formatPesos(s.vat.claimableCents)}
            </span>
            <span className="text-[10px] text-slate-500 block truncate">12% Input VAT</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Projects */}
        <Section title="Projects" icon={<FolderKanban className="w-4 h-4 text-sky-300" />} action={{ label: 'Open finder', tab: 'opportunities' }} go={go}>
          {p.total === 0 && unifiedCounts.total === 0 ? (
            <Empty text="No projects yet. Log a PhilGEPS / mGEPS opportunity to start tracking deadlines, ABC and bid packages." cta="Find opportunities" onClick={() => go('opportunities')} />
          ) : (
            <>
              {/* Every project: bid and direct */}
              <button
                type="button"
                onClick={() => go('project-profile')}
                className="w-full text-left p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 hover:border-sky-600/60 transition cursor-pointer text-xs"
                aria-label="Open Project Status"
              >
                <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="font-mono font-black text-white text-sm">{unifiedCounts.total} {unifiedCounts.total === 1 ? 'project' : 'projects'}</span>
                  <span className="text-slate-400">{unifiedCounts.bid} bid, {unifiedCounts.direct} direct</span>
                  <span className="text-emerald-300">{unifiedCounts.won} won or running, {formatPesos(Math.round(unifiedCounts.wonValue * 100))}</span>
                </span>
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-slate-400">
                  {PROJECT_STAGE_ORDER.filter((st) => unifiedCounts.byStage[st] > 0).map((st) => (
                    <span key={st}>{PROJECT_STAGE_LABEL[st]} {unifiedCounts.byStage[st]}</span>
                  ))}
                </span>
              </button>

              {/* Procurement Win Rate & Pipeline Intelligence */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block flex items-center gap-1">
                    <Award className="w-3 h-3 text-amber-400" /> Win Rate
                  </span>
                  <span className="font-mono font-black text-amber-300 text-sm mt-0.5 block">{winRatePct}%</span>
                  <span className="text-[10px] text-slate-500">{wonCount} won of {resolvedCount || p.total}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Won Contracts</span>
                  <span className="font-mono font-bold text-emerald-300 text-sm mt-0.5 block">{formatPesos(wonAbcCents)}</span>
                  <span className="text-[10px] text-slate-500">{wonCount} awards</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Open Pipeline</span>
                  <span className="font-mono font-bold text-sky-300 text-sm mt-0.5 block">{formatPesos(p.openAbcCents)}</span>
                  <span className="text-[10px] text-slate-500">{p.openCount} bids active</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Total ABC Value</span>
                  <span className="font-mono font-bold text-white text-sm mt-0.5 block">{formatPesos(p.totalAbcCents)}</span>
                  <span className="text-[10px] text-slate-500">{p.total} total logged</span>
                </div>
              </div>

              <StackedBar
                ariaLabel="Projects by stage"
                segments={stageSegments}
                onClickSegment={() => go('opportunities')}
              />
              <div className="space-y-2">
                <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">By procurement type</p>
                {(Object.entries(p.byKind) as [string, number][]).map(([k, n]) => (
                  <BarRow
                    key={k}
                    label={k}
                    value={String(n)}
                    pct={pctOf(n, kindMax)}
                    cls="bg-violet-400"
                    onClick={() => go('opportunities')}
                    title={`Click to filter opportunities by ${k}`}
                  />
                ))}
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">Upcoming deadlines</p>
                  <span className="text-[10px] text-blue-400 font-semibold">Click project for itemized details &amp; ledger</span>
                </div>
                {p.upcoming.length === 0 ? <p className="text-xs text-slate-400">No open project has an upcoming deadline.</p> : (
                  <ul className="space-y-1.5">
                    {p.upcoming.map((r) => (
                      <li key={r.id}>
                        <button
                          type="button"
                          onClick={() => openProjectModal(r)}
                          className="w-full flex items-start justify-between gap-3 rounded-lg bg-slate-800/60 hover:bg-slate-800 hover:border-slate-600 border border-transparent px-3 py-2 text-xs text-left cursor-pointer transition-all group"
                          title={`Click to view itemized project details & transactions for ${r.title}`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-semibold text-slate-100 group-hover:text-blue-300 transition-colors">
                              {r.title}
                            </span>
                            <span className="block truncate text-slate-400 font-mono">
                              {r.ref} · {formatPesos(r.abcCents)}
                            </span>
                          </span>
                          <span className="shrink-0 text-right">
                            <span className="block text-slate-300">{dateLabel(r.deadline)}</span>
                            <span className={`block font-mono font-bold ${(r.daysLeft ?? 99) <= 7 ? 'text-amber-300' : 'text-slate-400'}`}>
                              {daysText(r.daysLeft)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </Section>

        {/* Documents */}
        <Section title="Documents" icon={<FileCheck className="w-4 h-4 text-purple-300" />} action={{ label: 'Open vault', tab: 'vault' }} go={go}>
          <div className="flex items-center gap-4">
            <Ring pct={v.completenessPct} label="Required Class A documents on file and valid" onClick={() => go('vault')} />
            <div className="min-w-0 text-xs text-slate-300 space-y-0.5">
              <button type="button" onClick={() => go('vault')} className="text-left hover:text-white cursor-pointer block">
                <span className="font-mono font-bold text-white">{v.requiredPresent}/{v.requiredTotal}</span> required Class A documents on file
              </button>
              <p><span className="font-mono font-bold text-white">{v.optionalPresent}</span> optional on file</p>
              <p><span className="font-mono font-bold text-white">{v.totalFiles}</span> vault items · {v.projectLinked} project-linked · {v.companyWide} company-wide</p>
              <p><span className="font-mono font-bold text-white">{v.uploadedFiles}</span> uploaded · <span className="font-mono font-bold text-white">{d.generatedForms}</span> generated forms</p>
            </div>
          </div>
          <ul className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-1.5" aria-label="Class A documents DOC-1 to DOC-15">
            {v.slots.map((slot) => {
              const st = SLOT_STYLE[slot.state];
              return (
                <li key={slot.code}>
                  <button
                    type="button"
                    onClick={() => setSelectedSlot(slot)}
                    className={`w-full text-left flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer hover:border-blue-400 hover:shadow-md transition-all active:scale-[0.99] group ${st.cls}`}
                    title={`Click to view statutory requirement & files for ${slot.code} (${slot.name})`}
                  >
                    <st.Icon className="w-3.5 h-3.5 shrink-0 group-hover:scale-110 transition-transform" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="font-mono font-bold">{slot.code}</span> {slot.name}{slot.optional ? ' (optional)' : ''}
                    </span>
                    <span className="shrink-0 font-semibold flex items-center gap-1">
                      {st.label}{slot.daysLeft !== null && slot.state !== 'valid' ? ` ${slot.daysLeft < 0 ? `${-slot.daysLeft}d ago` : `${slot.daysLeft}d`}` : ''}
                      <ChevronRight className="w-3 h-3 opacity-60 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {v.totalFiles === 0 && <Empty text="The vault is empty. Upload DOC-1 to DOC-15 once and reuse them in every bid." cta="Upload documents" onClick={() => go('vault')} />}
          {v.expiry.length > 0 && <p className="text-[11px] text-amber-300 font-medium">Expired or expiring within {EXPIRY_WINDOW_DAYS} days: {v.expiry.slice(0, 3).map((e) => e.name).join(', ')}{v.expiry.length > 3 ? ` and ${v.expiry.length - 3} more` : ''}.</p>}
        </Section>
      </div>

      {/* Bid package readiness */}
      <Section title="Bid package readiness by project" icon={<FileText className="w-4 h-4 text-blue-300" />} action={{ label: 'Open bid builder', tab: 'bids' }} go={go}>
        {p.total === 0 ? <Empty text="Package status appears here once a project is logged." /> : (
          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {p.rows.slice(0, 8).map((r: ProjectRow) => {
              const stateText = r.packageApproval === 'APPROVED' ? 'Approved for submission' : r.packageApproval === 'PENDING_APPROVAL' ? 'Pending approval' : r.mergedPdfs > 0 ? 'Merged, not approved' : r.packageDocs > 0 ? 'Assembling' : 'Not started';
              const tone = r.packageApproval === 'APPROVED' ? 'text-emerald-300' : r.packageDocs > 0 || r.mergedPdfs > 0 ? 'text-amber-300' : 'text-slate-400';
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => openProjectModal(r)}
                    className="w-full text-left rounded-lg bg-slate-800/60 hover:bg-slate-800 hover:border-slate-600 border border-transparent px-3 py-2 text-xs space-y-1 min-w-0 cursor-pointer transition-all group"
                    title={`Click to view itemized project details & financial ledger for ${r.title}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold text-slate-100 group-hover:text-blue-300 transition-colors">
                        {r.title}
                      </span>
                      <span className={`shrink-0 font-bold ${tone}`}>{stateText}</span>
                    </div>
                    <p className="text-slate-400 break-words">
                      {STAGE_LABEL[r.stage]} · {r.packageDocs} doc{r.packageDocs === 1 ? '' : 's'} · {r.mergedPdfs} merged · {r.generatedForms} form{r.generatedForms === 1 ? '' : 's'}
                    </p>
                    <div className="pt-0.5 flex items-center justify-between text-[11px] text-blue-400 opacity-80 group-hover:opacity-100 transition-opacity">
                      <span className="font-mono">{r.ref} · {formatPesos(r.abcCents)}</span>
                      <span className="flex items-center gap-0.5 font-semibold">View project transactions →</span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {p.rows.length > 8 && <p className="text-[11px] text-slate-400">Showing 8 of {p.rows.length} projects. Click any project above to drill down.</p>}
      </Section>

      {/* Quotations */}
      <Section title="Quotations, POW and approvals" icon={<Receipt className="w-4 h-4 text-amber-300" />} action={{ label: 'Open POW / quotation', tab: 'pow' }} go={go}>
        {q.total === 0 ? (
          <Empty text="No quotation, POW or approval record has been created yet." cta="Create a quotation" onClick={() => go('pow')} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-4 min-w-0">
              <StackedBar
                ariaLabel="All documents by approval status"
                segments={(Object.keys(STATUS_LABEL) as ApprovalStatus[]).map((k) => ({
                  key: k, label: STATUS_LABEL[k], value: q.byStatus[k], cls: STATUS_CLASS[k],
                }))}
                onClickSegment={() => go('pow')}
              />
              <div className="space-y-2">
                {(Object.keys(TYPE_LABEL) as (keyof typeof TYPE_LABEL)[]).filter((t) => Object.values(q.byType[t]).some((n) => n > 0)).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => go('pow')}
                    className="w-full flex items-center justify-between gap-3 text-xs p-1.5 -mx-1.5 rounded-lg hover:bg-slate-800/60 cursor-pointer transition-colors group text-left"
                    title={`Open ${TYPE_LABEL[t]} in POW / RFQ Matrix`}
                  >
                    <span className="text-slate-300 group-hover:text-amber-300 transition-colors flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 opacity-60 group-hover:opacity-100" />
                      {TYPE_LABEL[t]}
                    </span>
                    <span className="font-mono text-slate-200">{q.byType[t].DRAFT} draft · {q.byType[t].PENDING_APPROVAL} pending · {q.byType[t].APPROVED} approved</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => go('pow')}
                className="w-full text-left p-2 rounded-xl bg-slate-800/40 hover:bg-slate-800 border border-slate-700 text-xs text-slate-300 cursor-pointer transition-colors flex items-center justify-between"
              >
                <span>Approved quotation and POW value:</span>
                <span className="font-mono font-bold text-white flex items-center gap-1">
                  {formatPesos(q.approvedCents)} <ArrowUpRight className="w-3.5 h-3.5 text-blue-300" />
                </span>
              </button>
            </div>
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between">
                <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">Latest activity</p>
                <span className="text-[10px] text-amber-300 font-semibold">Click to open</span>
              </div>
              <ul className="space-y-1.5">
                {q.recent.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => go('pow')}
                      className="w-full text-left flex items-start justify-between gap-3 rounded-lg bg-slate-800/60 hover:bg-slate-800 hover:border-slate-600 border border-transparent px-3 py-2 text-xs cursor-pointer transition-all group"
                      title={`Click to open ${TYPE_LABEL[r.docType]} in POW & RFQ Matrix`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-slate-100 group-hover:text-amber-300 transition-colors">
                          {r.title || r.id}
                        </span>
                        <span className="block truncate text-slate-400">
                          {TYPE_LABEL[r.docType]} · {r.id}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="flex items-center justify-end gap-1.5 font-semibold text-slate-200">
                          <span className={`h-2 w-2 rounded-full ${STATUS_CLASS[r.status]}`} aria-hidden />
                          {STATUS_LABEL[r.status]}
                        </span>
                        {r.totalCents > 0 && <span className="block font-mono text-slate-400">{formatPesos(r.totalCents)}</span>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Section>

      {/* Income and expenses */}
      <Section title="Income and expenses" icon={<Wallet className="w-4 h-4 text-emerald-300" />} action={{ label: 'Open ledger', tab: 'ledger' }} go={go}>
        {!m.hasData ? (
          <Empty text="No income or expense entries yet. Record cheques received and what you spent to see totals, VAT and profit per project." cta="Open the ledger" onClick={() => go('ledger')} />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="space-y-5 min-w-0">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">By month (last {m.months.length})</p>
                  <span className="text-[10px] text-emerald-300 font-semibold">Click to view in Ledger</span>
                </div>
                {m.months.map((mo) => (
                  <div key={mo.month} className="space-y-1">
                    <p className="text-xs text-slate-300 font-bold">{monthLabel(mo.month)}</p>
                    <BarRow
                      label="Received"
                      value={formatPesos(mo.incomeCents)}
                      pct={pctOf(mo.incomeCents, m.monthMax)}
                      cls="bg-emerald-400"
                      onClick={() => go('ledger')}
                      title={`Filter Ledger to ${mo.month} Cheques Received`}
                    />
                    <BarRow
                      label="Spent"
                      value={formatPesos(mo.spentCents)}
                      pct={pctOf(mo.spentCents, m.monthMax)}
                      cls="bg-rose-400"
                      onClick={() => go('ledger')}
                      title={`Filter Ledger to ${mo.month} Expenses`}
                    />
                  </div>
                ))}
              </div>
              {fundingRows.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">Cheques by funding source</p>
                    <span className="text-[10px] text-sky-300 font-semibold">Click to filter</span>
                  </div>
                  {fundingRows.map(([k, c]) => (
                    <BarRow
                      key={k}
                      label={k.replace(/_/g, ' ').toLowerCase()}
                      value={formatPesos(c ?? 0)}
                      pct={pctOf(c ?? 0, fundingMax)}
                      cls="bg-sky-400"
                      onClick={() => go('ledger')}
                      title={`Filter Ledger by funding source: ${k}`}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-5 min-w-0">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">By project</p>
                  <span className="text-[10px] text-blue-400 font-semibold">Click project for itemized transactions</span>
                </div>
                <ul className="space-y-1.5">
                  {m.byProject.slice(0, 6).map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => openProjectBySummaryRow(r)}
                        className="w-full text-left rounded-lg bg-slate-800/60 hover:bg-slate-800 hover:border-slate-600 border border-transparent px-3 py-2 text-xs space-y-0.5 cursor-pointer transition-all group"
                        title={`Click to view all itemized financial transactions for ${r.label}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate font-semibold text-slate-100 group-hover:text-blue-300 transition-colors flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-400 opacity-60 group-hover:opacity-100" />
                            {r.label}
                          </p>
                          <span className="text-[10px] text-blue-400 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 flex items-center gap-0.5">
                            View transactions →
                          </span>
                        </div>
                        <p className="flex flex-wrap justify-between gap-x-3 font-mono">
                          <span className="text-emerald-300">In {formatPesos(r.incomeCents)}</span>
                          <span className="text-rose-300">Out {formatPesos(r.spentCents)}</span>
                          <span className={r.netCents < 0 ? 'text-rose-300' : 'text-white'}>Net {formatPesos(r.netCents)}</span>
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-xs">
                {[
                  { label: 'Billed before deductions', val: formatPesos(s.grossBilledCents), tab: 'ledger', title: 'Open Ledger to view gross billing' },
                  { label: 'Withholding / deductions', val: formatPesos(s.deductionsCents), tab: 'ledger', title: 'Open Ledger to view government tax deductions (5% VAT, 2% EWT)' },
                  { label: 'Input VAT claimable', val: formatPesos(s.vat.claimableCents), tab: 'ledger', title: 'Open Ledger BIR 12% VAT Tax Center (Form 2550Q)' },
                  { label: 'VAT not claimable yet', val: formatPesos(s.vat.unclaimable.cents), tab: 'ledger', title: 'Open Ledger to review missing TIN/OR' },
                  { label: 'Owed back to owner', val: formatPesos(s.ownerAdvanceCents), tab: 'ledger', title: 'Open Ledger to view owner advances' },
                  { label: 'Bounced cheques', val: formatPesos(s.incomeBouncedCents), tab: 'ledger', title: 'Open Ledger to view cheque register' },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => go(item.tab)}
                    className="rounded-lg bg-slate-800/60 hover:bg-slate-800 hover:border-slate-600 border border-transparent px-3 py-2 min-w-0 text-left cursor-pointer transition-all group"
                    title={item.title}
                  >
                    <dt className="text-slate-400 group-hover:text-blue-300 transition-colors flex items-center justify-between text-[11px]">
                      <span className="truncate">{item.label}</span>
                      <ArrowUpRight className="w-3 h-3 text-slate-500 group-hover:text-blue-300 transition-colors" />
                    </dt>
                    <dd className="font-mono font-bold text-white break-words mt-0.5">{item.val}</dd>
                  </button>
                ))}
              </dl>
              <button
                type="button"
                onClick={() => go('ledger')}
                className={`w-full text-left flex items-center justify-between gap-1.5 text-xs p-2 rounded-lg hover:bg-slate-800/60 cursor-pointer transition-colors ${s.reconciliation.ok ? 'text-emerald-300' : 'text-rose-300'}`}
                title="Click to view full centavo-by-centavo reconciliation check in Ledger"
              >
                <span className="flex items-center gap-1.5">
                  {s.reconciliation.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden /> : <XCircle className="w-4 h-4 shrink-0" aria-hidden />}
                  {s.reconciliation.ok ? `All ${s.counts.income + s.counts.expense} entries reconcile to the centavo` : 'Totals do not reconcile, open the ledger'}
                </span>
                <span className="text-[11px] text-slate-400 flex items-center gap-0.5">Open ledger reconciliation →</span>
              </button>
            </div>
          </div>
        )}
      </Section>

      {/* ─────────────────────────────────────────────────────────────
          SECTION: MULTI-WAREHOUSE INVENTORY & SITE ASSET MANAGEMENT
          ───────────────────────────────────────────────────────────── */}
      <Section
        title="Multi-Warehouse Inventory & Site Assets"
        icon={<Boxes className="w-4 h-4 text-emerald-400" />}
        action={{ label: 'Open inventory', tab: 'inventory' }}
        go={go}
      >
        {inventoryItems.length === 0 ? (
          <Empty
            text="No inventory or equipment items logged yet. Add equipment, optical tools, and materials to track storage locations and project job-site delivery."
            cta="Add an inventory item"
            onClick={() => go('inventory')}
          />
        ) : (
          <div className="space-y-4">
            {/* Top inventory valuation grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block flex items-center gap-1">
                  <Warehouse className="w-3 h-3 text-indigo-400" /> Total Asset Valuation
                </span>
                <span className="font-mono font-black text-indigo-200 text-sm sm:text-base mt-0.5 block">
                  {formatPesos(totalInventoryAssetCents)}
                </span>
                <span className="text-[10px] text-slate-500">{inventoryItems.length} registered assets</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" /> Available in Stock
                </span>
                <span className="font-mono font-bold text-emerald-300 text-sm sm:text-base mt-0.5 block">
                  {formatPesos(inStockAssetCents)}
                </span>
                <span className="text-[10px] text-slate-500">{inStockInventoryCount} ready for deployment</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block flex items-center gap-1">
                  <Truck className="w-3 h-3 text-amber-400" /> Allocated / COGS
                </span>
                <span className="font-mono font-bold text-amber-300 text-sm sm:text-base mt-0.5 block">
                  {formatPesos(allocatedInventoryAssetCents)}
                </span>
                <span className="text-[10px] text-slate-500">Expensed to active projects</span>
              </div>
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800">
                <span className="text-[10px] uppercase font-bold text-slate-400 block flex items-center gap-1">
                  <Building2 className="w-3 h-3 text-blue-400" /> Storage Facilities
                </span>
                <span className="font-mono font-bold text-white text-sm sm:text-base mt-0.5 block">
                  {warehouses.length} {warehouses.length === 1 ? 'Warehouse' : 'Warehouses'}
                </span>
                <span className="text-[10px] text-slate-500">Multi-warehouse registry</span>
              </div>
            </div>

            {/* Warehouse facilities breakdown */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400">Warehouse Storage Facilities</p>
                <span className="text-[10px] text-emerald-400 font-semibold cursor-pointer" onClick={() => go('inventory')}>
                  Manage warehouses →
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {warehouses.map((wh) => {
                  const whItems = inventoryItems.filter((it) => it.warehouse === wh.id || it.warehouse === wh.name);
                  const whCents = whItems.reduce((acc, it) => acc + (it.totalCostCents || 0), 0);
                  return (
                    <button
                      key={wh.id}
                      type="button"
                      onClick={() => go('inventory')}
                      className="p-3 rounded-xl bg-slate-800/60 hover:bg-slate-800 border border-slate-700/80 text-left transition cursor-pointer group"
                      title={`Open Inventory for ${wh.name}`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-white text-xs truncate group-hover:text-emerald-300 transition">
                          {wh.name}
                        </span>
                        <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-slate-900 text-slate-300">
                          {whItems.length} items
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 truncate mt-0.5">{wh.location || 'Storage Facility'}</p>
                      <div className="mt-2 flex items-baseline justify-between border-t border-slate-700/60 pt-1.5">
                        <span className="text-[10px] text-slate-500">Asset Value:</span>
                        <span className="font-mono font-bold text-emerald-300 text-xs">{formatPesos(whCents)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Section>

      {/* ─────────────────────────────────────────────────────────────
          SECTION: SYSTEM-WIDE CRYPTOGRAPHIC AUDIT TRAIL
          ───────────────────────────────────────────────────────────── */}
      <Section
        title="System-Wide Cryptographic Audit Trail & Digital Footprints"
        icon={<History className="w-4 h-4 text-sky-400" />}
        action={{ label: 'Open audit trail', tab: 'audit-trail' }}
        go={go}
      >
        <TodayAuditFeed tenantId={tenantId} canView={hasTabAccess(currentUser, 'audit-trail')} go={go} />
      </Section>

      <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
        <Banknote className="w-3.5 h-3.5" aria-hidden />
        Updates automatically when data changes. Every chart, pill, and card is interactive. Figures cover this company only.
      </p>

      {/* ─────────────────────────────────────────────────────────────
          MODAL 1: ITEMIZED PROJECT & TRANSACTIONS MODAL
          ───────────────────────────────────────────────────────────── */}
      {selectedProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs animate-fadeIn" role="dialog" aria-modal="true">
          <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-6 bg-slate-950/80 border-b border-slate-800 flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-blue-950 text-blue-300 border border-blue-700/60">
                    {selectedProject.ref}
                  </span>
                  {selectedProject.kind && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-950 text-violet-300 border border-violet-700/60">
                      {selectedProject.kind}
                    </span>
                  )}
                  {selectedProject.stage && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-800 text-slate-200 border border-slate-700">
                      {STAGE_LABEL[selectedProject.stage as ProjectStage] || selectedProject.stage}
                    </span>
                  )}
                </div>
                <h2 className="text-base sm:text-xl font-bold text-white break-words">
                  {selectedProject.title}
                </h2>
                {selectedProject.entity && (
                  <p className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-slate-500" />
                    <span>Procuring Entity: <strong className="text-slate-200">{selectedProject.entity}</strong></span>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedProject(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
              {/* Top Project Metrics Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/80">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Approved Budget (ABC)</p>
                  <p className="text-sm sm:text-base font-black font-mono text-white mt-0.5">{formatPesos(selectedProject.abcCents ?? 0)}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/80">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Cheques Received</p>
                  <p className="text-sm sm:text-base font-black font-mono text-emerald-300 mt-0.5">{formatPesos(projectIncomeCents)}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/80">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Money Spent</p>
                  <p className="text-sm sm:text-base font-black font-mono text-rose-300 mt-0.5">{formatPesos(projectSpentCents)}</p>
                </div>
                <div className="p-3 rounded-xl bg-slate-800/60 border border-slate-700/80">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Net Project Cashflow</p>
                  <p className={`text-sm sm:text-base font-black font-mono mt-0.5 ${projectNetCents >= 0 ? 'text-blue-300' : 'text-amber-300'}`}>
                    {formatPesos(projectNetCents)}
                  </p>
                </div>
              </div>

              {/* Package Documents & Deadlines Bar */}
              {!selectedProject.isOperational && (
                <div className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 font-medium">
                    <span className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      Deadline: <strong className="text-white font-mono">{dateLabel(selectedProject.deadline != null ? selectedProject.deadline : null)}</strong>
                      {selectedProject.daysLeft != null && (
                        <span className={`px-1.5 py-0.2 rounded font-mono font-bold ${(selectedProject.daysLeft ?? 99) <= 7 ? 'bg-amber-950 text-amber-300' : 'bg-slate-800 text-slate-300'}`}>
                          {daysText(selectedProject.daysLeft ?? null)}
                        </span>
                      )}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span>Package: <strong className="text-white">{selectedProject.packageDocs ?? 0}</strong> docs</span>
                    <span className="text-slate-600">|</span>
                    <span>Merged PDFs: <strong className="text-white">{selectedProject.mergedPdfs ?? 0}</strong></span>
                    <span className="text-slate-600">|</span>
                    <span>Generated forms: <strong className="text-white">{selectedProject.generatedForms ?? 0}</strong></span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProject(null);
                        go('bids');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs flex items-center gap-1 cursor-pointer transition shadow"
                    >
                      <span>Bid Package Builder</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Itemized Financial Transactions Table */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-purple-400" />
                    <h3 className="text-sm font-bold text-white">
                      Itemized Financial Transactions ({filteredProjectTxs.length})
                    </h3>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {filteredProjectTxs.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          exportMasterTransactionsPdf({
                            tenantName: currentTenant?.companyName || 'Company',
                            entries: filteredProjectTxs,
                            filterSummary: `Project: ${selectedProject.title}`,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-950/80 hover:bg-blue-900 text-blue-200 border border-blue-700/60 text-xs font-bold cursor-pointer transition shadow-xs"
                        title="Download official PDF report for these project transactions"
                      >
                        <Download className="w-3.5 h-3.5 text-blue-400" />
                        <span>Export PDF</span>
                      </button>
                    )}

                    {projectTxs.length > 0 && (
                      <div className="relative w-full sm:w-64">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5" />
                        <input
                          type="text"
                          value={projectTxSearch}
                          onChange={(e) => setProjectTxSearch(e.target.value)}
                          placeholder="Search cheque #, OR #, payee..."
                          className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    )}
                  </div>
                </div>

                {projectTxs.length === 0 ? (
                  <div className="p-8 rounded-2xl border border-dashed border-slate-700 bg-slate-950/40 text-center space-y-3">
                    <Wallet className="w-8 h-8 text-slate-500 mx-auto" />
                    <p className="text-sm font-semibold text-slate-300">No financial transactions recorded for this project yet</p>
                    <p className="text-xs text-slate-400 max-w-md mx-auto">
                      Record cheques received from the agency or project expenses in the Ledger. They will automatically be tracked and itemized here.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProject(null);
                        go('ledger');
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow transition"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      <span>Record Cheque / Expense in Ledger</span>
                    </button>
                  </div>
                ) : filteredProjectTxs.length === 0 ? (
                  <div className="p-4 rounded-xl border border-slate-800 bg-slate-950/40 text-center text-xs text-slate-400">
                    No transactions match your search filter "{projectTxSearch}".
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
                    <table className="w-full text-xs min-w-[640px]">
                      <thead className="bg-slate-900/90 text-slate-400 text-left border-b border-slate-800">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Date</th>
                          <th className="py-2.5 px-3 font-semibold">Type</th>
                          <th className="py-2.5 px-3 font-semibold">Reference #</th>
                          <th className="py-2.5 px-3 font-semibold">Payer / Supplier</th>
                          <th className="py-2.5 px-3 font-semibold">Category / Source</th>
                          <th className="py-2.5 px-3 text-right font-semibold">Amount</th>
                          <th className="py-2.5 px-3 text-center font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredProjectTxs.map((tx) => (
                          <tr
                            key={tx.id}
                            onClick={() => setOpenEntryId(tx.id)}
                            className="hover:bg-slate-800/80 cursor-pointer transition-colors group"
                            title="Click to view full transaction breakdown, taxes withheld, and audit trail"
                          >
                            <td className="py-2.5 px-3 font-mono text-slate-300 group-hover:text-white">{tx.date}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                isTransferEntry(tx)
                                  ? 'bg-indigo-950 text-indigo-300 border border-indigo-700/60'
                                  : isBeginningBalanceEntry(tx)
                                    ? 'bg-cyan-950 text-cyan-300 border border-cyan-700/60'
                                    : tx.kind === 'INCOME'
                                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
                                      : 'bg-rose-950 text-rose-300 border border-rose-700/60'
                              }`}>
                                {isTransferEntry(tx)
                                  ? 'Transfer'
                                  : isBeginningBalanceEntry(tx)
                                    ? 'Starting Balance'
                                    : tx.kind === 'INCOME'
                                      ? 'Cheque Received'
                                      : 'Expense Spent'}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-200 group-hover:text-blue-300 font-semibold">
                              {tx.kind === 'INCOME' ? tx.chequeNo || 'No Cheque #' : tx.receiptNo || 'No OR / Receipt'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-200 truncate max-w-44">
                              {tx.kind === 'INCOME' ? tx.payer || 'Government Agency / Client' : tx.supplier || 'Payee'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-400">
                              {tx.kind === 'INCOME'
                                ? (INCOME_FUND_LABEL[tx.fundSource as keyof typeof INCOME_FUND_LABEL] ?? tx.fundSource)
                                : (CATEGORY_LABEL[tx.category] ?? tx.category)}
                            </td>
                            <td className={`py-2.5 px-3 text-right font-mono font-bold ${tx.kind === 'INCOME' ? 'text-emerald-300' : 'text-rose-300'}`}>
                              {tx.kind === 'INCOME' ? `+${formatPesos(tx.amountCents)}` : `−${formatPesos(tx.amountCents)}`}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenEntryId(tx.id);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-blue-600/80 hover:bg-blue-600 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition shadow-xs"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>Details</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 sm:p-5 bg-slate-950/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedProject(null);
                    go('ledger');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition border border-slate-700"
                >
                  <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Open Full Ledger</span>
                </button>
                {!selectedProject.isOperational && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProject(null);
                      go('opportunities');
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition border border-slate-700"
                  >
                    <FolderKanban className="w-3.5 h-3.5 text-sky-400" />
                    <span>Open in Finder</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedProject(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          MODAL 2: CLASS A DOCUMENT DETAIL MODAL (DOC-1 to DOC-15)
          ───────────────────────────────────────────────────────────── */}
      {selectedSlot && (() => {
        const detail = CLASS_A_DETAILS[selectedSlot.code] || {
          code: selectedSlot.code,
          shortName: selectedSlot.name,
          fullName: selectedSlot.name,
          statutoryBasis: 'RA 9184 & 2016 Revised IRR Section 23.1',
          description: 'Class A Eligibility Document required for Philippine Government Procurement.',
          issuingAgency: 'Competent Philippine Authority',
          validityPeriod: 'Periodic validity as stated on document',
          isOptional: selectedSlot.optional,
        };
        const st = SLOT_STYLE[selectedSlot.state];
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs animate-fadeIn" role="dialog" aria-modal="true">
            <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl overflow-hidden">
              {/* Header */}
              <div className="p-4 sm:p-6 bg-slate-950/80 border-b border-slate-800 flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-purple-950 text-purple-300 border border-purple-700/60">
                      {detail.code}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border flex items-center gap-1.5 ${st.cls}`}>
                      <st.Icon className="w-3.5 h-3.5" />
                      {st.label} {selectedSlot.daysLeft !== null && selectedSlot.state !== 'valid' ? `(${selectedSlot.daysLeft < 0 ? `${-selectedSlot.daysLeft}d overdue` : `${selectedSlot.daysLeft}d left`})` : ''}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-800 text-slate-300">
                      {detail.isOptional ? 'Optional Supplementary' : 'Mandatory Class A'}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-xl font-bold text-white break-words">
                    {detail.fullName}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSlot(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="p-4 sm:p-6 overflow-y-auto space-y-4 text-xs">
                {/* Legal and Statutory Context */}
                <div className="p-3.5 rounded-xl bg-slate-800/60 border border-slate-700 space-y-2">
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Statutory Procurement Basis</p>
                  <p className="font-semibold text-slate-200">{detail.statutoryBasis}</p>
                  <p className="text-slate-300 leading-relaxed">{detail.description}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                    <p className="text-[10px] uppercase font-bold text-slate-400">Issuing Authority</p>
                    <p className="font-semibold text-slate-200">{detail.issuingAgency}</p>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-800 space-y-1">
                    <p className="text-[10px] uppercase font-bold text-slate-400">Validity &amp; Renewal Rule</p>
                    <p className="font-semibold text-slate-200">{detail.validityPeriod}</p>
                  </div>
                </div>

                {/* Vault Status & Matching Files */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Document Vault Status ({matchingVaultFiles.length} file{matchingVaultFiles.length === 1 ? '' : 's'} linked)
                  </h3>
                  {matchingVaultFiles.length === 0 ? (
                    <div className="p-3.5 rounded-xl border border-dashed border-amber-700/60 bg-amber-950/20 text-amber-200 space-y-2">
                      <p className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        No file currently attached for {detail.code} in Document Vault
                      </p>
                      <p className="text-amber-300/80">
                        Upload this document once in Document Vault so it can be reused across all your PhilGEPS / mGEPS bid packages.
                      </p>
                    </div>
                  ) : (
                    <ul className="space-y-1.5">
                      {matchingVaultFiles.map((f, idx) => (
                        <li key={idx} className="p-2.5 rounded-xl bg-slate-800/70 border border-slate-700 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-100 truncate flex items-center gap-1.5">
                              <FileCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              {f.name || f.fileName || `${detail.shortName} file`}
                            </p>
                            <p className="text-[11px] text-slate-400">
                              {f.expiryDate ? `Expires: ${f.expiryDate}` : 'No expiry set'} · {f.isCompanyWide ? 'Company-wide' : 'Project-linked'}
                            </p>
                          </div>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950 text-emerald-300 border border-emerald-700/50 shrink-0">
                            On File
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="p-4 sm:p-5 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSlot(null);
                    go('vault');
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition shadow"
                >
                  <FileCheck className="w-3.5 h-3.5" />
                  <span>Open in Document Vault</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSlot(null)}
                  className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold cursor-pointer transition"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ─────────────────────────────────────────────────────────────
          MODAL 3: FULL ENTRY DETAIL MODAL (ITEMIZED TRANSACTION VIEW)
          ───────────────────────────────────────────────────────────── */}
      {activeDetailEntry && (
        <EntryDetailModal
          entry={activeDetailEntry}
          projectLabel={getProjectLabel(activeDetailEntry.projectId)}
          tenantId={tenantId}
          actor={actor}
          allEntries={ledger}
          onOpenEntry={(id) => setOpenEntryId(id)}
          onClose={() => setOpenEntryId(null)}
          canEdit={false}
          canVoid={false}
        />
      )}
    </div>
  );
};
