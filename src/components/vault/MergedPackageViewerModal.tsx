import React, { useState, useEffect } from 'react';
import { PackageItem, FolderCopyType } from '../bids/bidpackage';
import { DocumentVaultItem, Tenant, isApproverRole, isPreparerRole, getRoleDisplayName } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { DocumentCoverPage } from './DocumentCoverPage';
import { 
  buildMergedThreeLayerPdfDataUrl, 
  ExportDocumentUnit,
  StampColor
} from '../../utils/pdfExportEngine';
import { resolveDocumentPdfAttachment } from '../../utils/systemDocumentPdfGenerator';
import { resolveSavedTemplatePdf } from '../../utils/savedTemplateAttachment';
import { corporateSlotOfRequest, findCorporateVaultDoc, findMayorsPermitVaultDoc, isMayorsPermitRequest } from '../../utils/vaultDocMatch';
import { resolveBidEnvelope } from '../../utils/envelopeClassification';
import { loadPdfData } from '../../utils/vaultIndexedDB';
import { 
  markProjectBidMergeDone, 
  getDocumentApproval, 
  saveDocumentApproval, 
  DocumentApprovalRecord 
} from '../../utils/opportunityProjects';
import { saveProjectMergedPackage, getProjectMergedPackages, loadMergedPackagePdf } from '../../utils/mergedBidPackages';
import { PdfPagesViewer } from './PdfPagesViewer';
import ApprovalGateModal from '../common/ApprovalGateModal';
import { PDFDocument } from 'pdf-lib';
import { isSafeLocalFetchUrl } from '../../utils/safeUrl';
import { pageRangeFor } from '../../utils/packagePageRanges';
import { auditEvent } from '../../utils/auditStore';
import { 
  X, 
  Folder, 
  FolderOpen, 
  Download, 
  FileText, 
  CheckCircle2, 
  Loader2,
  FileStack,
  Copy,
  Stamp,
  Sparkles,
  Layers,
  Eye,
  Maximize2,
  Lock,
  ArrowRight,
} from 'lucide-react';

const STAMP_COLORS: { id: StampColor; label: string; bgClass: string; hex: string }[] = [
  { id: 'blue', label: 'Blue', bgClass: 'bg-blue-600', hex: '#1d4ed8' },
  { id: 'red', label: 'Red', bgClass: 'bg-red-600', hex: '#dc2626' },
  { id: 'purple', label: 'Purple', bgClass: 'bg-purple-600', hex: '#9333ea' },
  { id: 'black', label: 'Black', bgClass: 'bg-zinc-800', hex: '#27272a' },
  { id: 'green', label: 'Green', bgClass: 'bg-emerald-600', hex: '#16a34a' }
];

interface MergedPackageViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: PackageItem[];
  vaultDocs: DocumentVaultItem[];
  tenant: Tenant | null;
  activeProject: any;
  projectRefNo: string;
  projectTitle: string;
  procuringEntity: string;
  activeEnvelope: 'ENVELOPE_1' | 'ENVELOPE_2';
  initialFolderCopy?: FolderCopyType;
}

export const MergedPackageViewerModal: React.FC<MergedPackageViewerModalProps> = ({
  isOpen,
  onClose,
  items,
  vaultDocs,
  tenant,
  activeProject,
  projectRefNo,
  projectTitle,
  procuringEntity,
  activeEnvelope,
  initialFolderCopy = 'ORIGINAL'
}) => {
  const [activeFolder, setActiveFolder] = useState<FolderCopyType>(initialFolderCopy);
  const [selectedEnvelope, setSelectedEnvelope] = useState<'ALL' | 'ENVELOPE_1' | 'ENVELOPE_2'>(activeEnvelope);
  const [compiledPdfs, setCompiledPdfs] = useState<Record<FolderCopyType, string | null>>({
    ORIGINAL: null,
    COPY_1: null,
    COPY_2: null
  });
  const [isCompiling, setIsCompiling] = useState<Record<FolderCopyType, boolean>>({
    ORIGINAL: false,
    COPY_1: false,
    COPY_2: false
  });
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [compileProgress, setCompileProgress] = useState<{
    percent: number;
    status: string;
    currentDoc: number;
    totalDocs: number;
  }>({
    percent: 0,
    status: '',
    currentDoc: 0,
    totalDocs: 0
  });
  const [isExportingAll, setIsExportingAll] = useState<boolean>(false);
  const [isMerging, setIsMerging] = useState<boolean>(false);
  const [mergeIndex, setMergeIndex] = useState<number>(0);
  const [copyResults, setCopyResults] = useState<Record<FolderCopyType, { status: 'pending' | 'running' | 'done' | 'failed'; message?: string }>>({
    ORIGINAL: { status: 'pending' },
    COPY_1: { status: 'pending' },
    COPY_2: { status: 'pending' }
  });
  /** Colour the packages on screen were stamped with (null: nothing merged yet). */
  const [mergedColor, setMergedColor] = useState<StampColor | null>(null);
  const [stampColor, setStampColor] = useState<StampColor>('blue');
  const [docPageCounts, setDocPageCounts] = useState<Record<string, number>>({});

  const tenantId = tenant?.id || '';
  const projectScopeKey = activeProject?.refNo || projectRefNo || 'PRJ-2026';
  const cleanRef = projectScopeKey.replace(/[^a-zA-Z0-9]/g, '_');

  const { currentUser } = useAuth();
  const [approvalRecord, setApprovalRecord] = useState<DocumentApprovalRecord | null>(null);
  const [showApprovalGateModal, setShowApprovalGateModal] = useState<boolean>(false);

  // Load project package approval status
  useEffect(() => {
    if (!isOpen) return;
    const rec = getDocumentApproval(tenantId, projectScopeKey);
    setApprovalRecord(rec);
  }, [tenantId, projectScopeKey, isOpen]);

  const handleSubmitForApproval = () => {
    const nowStr = new Date().toLocaleString('en-PH');
    const subName = currentUser?.fullName || 'Technical Estimator';
    const subRole = currentUser?.role ? getRoleDisplayName(currentUser.role) : 'Bid Manager';
    const rec: DocumentApprovalRecord = {
      recordId: projectScopeKey,
      docType: 'BIDDING_PACKAGE',
      status: 'PENDING_APPROVAL',
      submittedBy: subName,
      submittedByRole: subRole,
      submittedAt: nowStr
    };
    saveDocumentApproval(tenantId, rec);
    setApprovalRecord(rec);
    setStatusMessage('Sealed Bidding Package submitted for Owner review and print authorization.');
  };

  const handleApprovePackage = (notes?: string) => {
    const nowStr = new Date().toLocaleString('en-PH');
    const appName = currentUser?.fullName || tenant?.authorizedSignatory?.name || 'Company Owner';
    const appRole = currentUser?.role ? getRoleDisplayName(currentUser.role) : 'Company Owner';
    const rec: DocumentApprovalRecord = {
      recordId: projectScopeKey,
      docType: 'BIDDING_PACKAGE',
      status: 'APPROVED',
      submittedBy: approvalRecord?.submittedBy || 'Estimator',
      submittedByRole: approvalRecord?.submittedByRole || 'Bid Manager',
      submittedAt: approvalRecord?.submittedAt,
      approvedBy: appName,
      approvedByRole: appRole,
      approvedAt: nowStr,
      notes: notes || approvalRecord?.notes
    };
    saveDocumentApproval(tenantId, rec);
    setApprovalRecord(rec);
    setStatusMessage(`Sealed Bidding Package officially approved for print & BAC submission by ${appName}!`);
  };

  const handleRevertToDraft = () => {
    const rec: DocumentApprovalRecord = {
      recordId: projectScopeKey,
      docType: 'BIDDING_PACKAGE',
      status: 'DRAFT'
    };
    saveDocumentApproval(tenantId, rec);
    setApprovalRecord(rec);
    setStatusMessage('Package status reverted to DRAFT.');
  };

  const envTag = selectedEnvelope === 'ENVELOPE_1'
    ? 'TECHNICAL_LEGAL'
    : 'FINANCIAL';

  // STRICT statutory envelope isolation.
  // Financial proposal documents must NEVER appear inside the TECHNICAL/eligibility folder,
  // and technical documents must NEVER appear inside the FINANCIAL folder.
  const inferEnvelope = (it: PackageItem): 'ENVELOPE_1' | 'ENVELOPE_2' => {
    return resolveBidEnvelope(
      ((it.code || it.id || '') as string),
      it.documentName || '',
      (it as any).envelope
    );
  };

  const currentItems = React.useMemo(() => {
    if (selectedEnvelope === 'ENVELOPE_2') {
      const finItems = items.filter(it => inferEnvelope(it) === 'ENVELOPE_2');
      
      // Ensure all 6 statutory financial documents are present in the Financial Merge:
      // Form L, BOQ, Bid Form, Price Schedule, Summary, and Cash Flow
      const requiredFinDocs: PackageItem[] = [
        {
          id: 'FINANCIAL_BID_FORM_GOODS',
          code: 'GPPB-BIDFORM-GOODS',
          documentName: 'Financial Bid Form (Goods)',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        },
        {
          id: 'BILL_OF_QUANTITIES',
          code: 'BILL_OF_QUANTITIES',
          documentName: 'Bill of Quantities (BOQ Breakdown)',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        },
        {
          id: 'DETAILED_ESTIMATES_FORM_L',
          code: 'DETAILED_ESTIMATES_FORM_L',
          documentName: '(Form L) Detailed Estimates (Direct Labor, Logistics & Equipment)',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        },
        {
          id: 'PRICE_SCHEDULE_GOODS',
          code: 'PRICE_SCHEDULE_GOODS',
          documentName: 'Detailed Price Schedule for Goods (Offered from Abroad / Within Philippines)',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        },
        {
          id: 'SUMMARY_BID_PRICES',
          code: 'SUMMARY_BID_PRICES',
          documentName: 'Summary of Bid Prices & Lump-Sum Breakdown',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        },
        {
          id: 'CASH_FLOW_BY_QUARTER',
          code: 'CASH_FLOW_BY_QUARTER',
          documentName: 'Cash Flow by Quarter and Payment Schedule (SF-INFR-56)',
          category: 'FINANCIAL',
          envelope: 'ENVELOPE_2',
          dateAdded: new Date().toISOString(),
          folderCopy: activeFolder
        }
      ];

      const mergedFinList: PackageItem[] = [...finItems];
      for (const req of requiredFinDocs) {
        const alreadyExists = mergedFinList.some(item => {
          const itemCode = (item.code || item.id || '').toUpperCase();
          const itemName = (item.documentName || '').toLowerCase();
          if (req.id === 'DETAILED_ESTIMATES_FORM_L') {
            return itemCode.includes('DETAILED_ESTIMATE') || itemCode.includes('FORM_L') || itemName.includes('form l') || itemName.includes('detailed estimate');
          }
          if (req.id === 'BILL_OF_QUANTITIES') {
            return itemCode.includes('BOQ') || itemCode.includes('QUANTITIES') || itemName.includes('quantities') || itemName.includes('boq');
          }
          if (req.id?.includes('BID_FORM')) {
            return itemCode.includes('BIDFORM') || itemCode.includes('BID_FORM') || (itemName.includes('bid form') && !itemName.includes('securing'));
          }
          if (req.id === 'PRICE_SCHEDULE_GOODS') {
            return itemCode.includes('PRICE_SCHEDULE') || itemName.includes('price schedule');
          }
          if (req.id === 'SUMMARY_BID_PRICES') {
            return itemCode.includes('SUMMARY_BID') || itemName.includes('summary of bid');
          }
          if (req.id === 'CASH_FLOW_BY_QUARTER') {
            return itemCode.includes('CASH_FLOW') || itemName.includes('cash flow');
          }
          return false;
        });

        if (!alreadyExists) {
          mergedFinList.push(req as PackageItem);
        }
      }
      return mergedFinList;
    }

    // STRICT TECHNICAL & ELIGIBILITY ENVELOPE:
    // Only return documents that are strictly Envelope 1. Zero financial docs!
    return items.filter(it => inferEnvelope(it) === 'ENVELOPE_1');
  }, [items, selectedEnvelope, activeFolder]);

  // Reset compiled PDFs whenever envelope filter changes
  useEffect(() => {
    setCompiledPdfs({ ORIGINAL: null, COPY_1: null, COPY_2: null });
  }, [selectedEnvelope]);

  // Folders configuration
  const folderTabs: { id: FolderCopyType; title: string; badge: string; desc: string; color: string }[] = [
    {
      id: 'ORIGINAL',
      title: 'ORIGINAL BID FILE',
      badge: 'Main Submission',
      desc: 'Official Original Sealed Copy',
      color: 'blue'
    },
    {
      id: 'COPY_1',
      title: 'COPY 1 BID FILE',
      badge: 'Duplicate Copy',
      desc: 'Certified True Copy 1',
      color: 'emerald'
    },
    {
      id: 'COPY_2',
      title: 'COPY 2 BID FILE',
      badge: 'Triplicate Copy',
      desc: 'Certified True Copy 2',
      color: 'purple'
    }
  ];

  // Helper to compute exact page range for each document item in the merged bundle
  const getDocumentPageRange = (itemIndex: number) => {
    const r = pageRangeFor(currentItems.map(it => docPageCounts[it.id] ?? 0), itemIndex);
    return { startPage: r.start, endPage: r.end, pageText: r.text };
  };

  // Comprehensive Resolver for Attached Document Streams (Section VII, Section VI, BSD, OSS, Vault & System-Generated Documents)
  const resolveAttachmentForDoc = async (doc: PackageItem, targetFolderCopy?: FolderCopyType): Promise<string | null> => {
    try {
      // Key Personnel / Major Equipment / Org Chart: print what is saved in the template now (never a stale snapshot).
      const fromSavedTemplate = await resolveSavedTemplatePdf(doc, {
        vaultDocs, tenant, tenantId, projectRefNo, projectTitle, procuringEntity, activeProject,
        folderCopy: targetFolderCopy || doc.folderCopy || activeFolder
      });
      if (fromSavedTemplate) return fromSavedTemplate;

      const codeOrId = ((doc.code || doc.id || '') as string).toUpperCase();
      const docNameLower = (doc.documentName || '').toLowerCase();

      // User Requirement: Bid Securing Declaration / Surety Bond and Omnibus Sworn Statement
      // must ONLY contain the official statutory cover page separator (0 attached pages)
      // so the user can physically attach the original notarized paper documents.
      const isBsdOrOss = codeOrId.includes('BID_SECURING') || codeOrId.includes('BSD') || docNameLower.includes('bid secur') || docNameLower.includes('surety bond') ||
                         codeOrId.includes('OMNIBUS') || codeOrId.includes('OSS') || docNameLower.includes('omnibus') || docNameLower.includes('oss');
      if (isBsdOrOss) {
        return null;
      }

      let targetVaultDocId = doc.vaultDocId;
      let existingDataUrl = (doc as any).fileDataUrl;
      const cleanDocId = doc.id.replace(/^pkg-c[12]-/, '');

      const isTechnicalOrFinancialDoc = [
        'ONGOING_CONTRACTS', 'SLCC_STATEMENT', 'SECTION_VI_REQUIREMENTS', 'TECH_SPECS_SECTION_VII',
        'FRAMEWORK_AGREEMENT_LIST', 'ORGANIZATIONAL_CHART', 'KEY_PERSONNEL', 'MAJOR_EQUIPMENT',
        'AFTERSALES_WARRANTY', 'NFCC_COMPUTATION',
        'FINANCIAL_BID_FORM_GOODS', 'FINANCIAL_BID_FORM_INFRA', 'FINANCIAL_BID_FORM_CONSULTING',
        'BILL_OF_QUANTITIES', 'DETAILED_ESTIMATES_FORM_L', 'PRICE_SCHEDULE_GOODS', 'SUMMARY_BID_PRICES',
        'CASH_FLOW_BY_QUARTER', 'ESTIMATES', 'FORM_L', 'BOQ', 'BID_FORM', 'PRICE_SCHEDULE', 'TECH_SPECS', 'SEC_VI', 'SEC_VII'
      ].some(k => codeOrId.includes(k)) ||
      docNameLower.includes('ongoing') || docNameLower.includes('slcc') || docNameLower.includes('single largest') ||
      (!docNameLower.includes('section vii') && (docNameLower.includes('section vi') || docNameLower.includes('schedule of req'))) ||
      docNameLower.includes('section vii') || docNameLower.includes('technical spec') ||
      docNameLower.includes('framework agreement') || docNameLower.includes('fal') ||
      docNameLower.includes('org chart') || docNameLower.includes('organizational chart') ||
      docNameLower.includes('key personnel') || docNameLower.includes('personnel') || docNameLower.includes('manpower') ||
      docNameLower.includes('equipment') || docNameLower.includes('machinery') ||
      docNameLower.includes('after-sale') || docNameLower.includes('aftersales') || docNameLower.includes('warranty') ||
      docNameLower.includes('nfcc') || docNameLower.includes('contracting capacity') ||
      docNameLower.includes('bid form') ||
      docNameLower.includes('bill of quantities') || docNameLower.includes('boq') ||
      docNameLower.includes('detailed estimate') || docNameLower.includes('form l') || docNameLower.includes('form (l)') ||
      docNameLower.includes('price schedule') ||
      docNameLower.includes('summary of bid') || docNameLower.includes('summary bid') ||
      docNameLower.includes('cash flow');

      // Sanitize: If technical or financial doc has a targetVaultDocId pointing to corporate DOC-1..DOC-15 or another project, strip it
      if (isTechnicalOrFinancialDoc && targetVaultDocId && vaultDocs) {
        const linked = vaultDocs.find(v => v.id === targetVaultDocId);
        if (linked) {
          const vCode = (linked?.documentCode || '').toUpperCase();
          const isCorp = ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode);
          const vRef = (linked.philgepsRefNo || '').trim().toLowerCase();
          const vRefDigits = vRef.replace(/[^0-9]/g, '');
          const curRef = (projectRefNo || '').trim().toLowerCase();
          const curRefDigits = curRef.replace(/[^0-9]/g, '');
          const isSameProj = (curRef && vRef && (vRef === curRef || (curRefDigits.length >= 6 && vRefDigits === curRefDigits))) ||
            (activeProject?.id && linked.projectId === activeProject.id) ||
            (projectTitle && linked.projectTitle && projectTitle.toLowerCase().trim() === linked.projectTitle.toLowerCase().trim());

          if (isCorp || !isSameProj) {
            targetVaultDocId = undefined;
            existingDataUrl = undefined;
          }
        }
      }

      // Sanitize: If PhilGEPS doc has a targetVaultDocId pointing to Cash Flow or financial doc, strip it
      const isPhilgepsDoc = codeOrId.includes('PHILGEPS') || docNameLower.includes('philgeps');
      if (isPhilgepsDoc && targetVaultDocId && vaultDocs) {
        const linked = vaultDocs.find(v => v.id === targetVaultDocId);
        const vCode = (linked?.documentCode || '').toUpperCase();
        const vName = (linked?.documentName || '').toLowerCase();
        if (vCode.includes('SF-INFR') || vCode.includes('CASH') || vName.includes('cash flow') || vName.includes('cashflow') || linked?.category === 'FINANCIAL') {
          targetVaultDocId = undefined;
          existingDataUrl = undefined;
        }
      }

      if (!targetVaultDocId && vaultDocs && vaultDocs.length > 0 && !isTechnicalOrFinancialDoc) {
        const dName = (doc.documentName || '').toLowerCase();
        const match = findCorporateVaultDoc(vaultDocs, doc.documentName, doc.code, tenantId) || (corporateSlotOfRequest(doc.documentName, doc.code) ? undefined : vaultDocs.find(v =>
          (v.id && (v.id === doc.id || v.id === doc.code || v.id === cleanDocId)) ||
          ((v as any).code && doc.code && (v as any).code.toLowerCase() === doc.code.toLowerCase()) ||
          (v.documentName && doc.documentName && v.documentName.trim().toLowerCase() === doc.documentName.trim().toLowerCase()) ||
          ((dName.includes('philgeps') || (doc.code && doc.code.includes('PHILGEPS'))) && 
           !v.documentCode?.toUpperCase().includes('SF-INFR') && !v.documentCode?.toUpperCase().includes('CASH') &&
           !(v.documentName || '').toLowerCase().includes('cash flow') && !(v.documentName || '').toLowerCase().includes('cashflow') &&
           (v.category as any) !== 'FINANCIAL' &&
           (v.documentCode === 'DOC-1' || v.documentCode === 'PHILGEPS_PLATINUM' || (v.documentName || '').toLowerCase().includes('platinum') || ((v.documentName || '').toLowerCase().includes('philgeps') && (v.documentName || '').toLowerCase().includes('certificate')))) ||
          (((dName.includes('sec ') || dName.includes('securities') || dName.includes('dti') || dName.includes('sec registration')) && !dName.includes('section') && !dName.includes('secretary')) && (v.documentCode === 'DOC-2' || ((v.documentName || '').toLowerCase().includes('incorporation') || (v.documentName || '').toLowerCase().includes('securities and exchange') || (v.documentName || '').toLowerCase().includes('dti') || ((v.documentName || '').toLowerCase().includes('sec') && !(v.documentName || '').toLowerCase().includes('secretary') && !(v.documentName || '').toLowerCase().includes('section'))) && !(v.documentName || '').toLowerCase().includes('philgeps') && !(v.documentName || '').toLowerCase().includes('bir') && !(v.documentName || '').toLowerCase().includes('secretary') && v.documentCode !== 'DOC-13')) ||
          (isMayorsPermitRequest(doc.documentName, doc.code) && v === findMayorsPermitVaultDoc(vaultDocs || [])) ||
          (((dName.includes('bir') || dName.includes('2303')) && (dName.includes('registration') || dName.includes('certificate') || dName.includes('cor') || dName.includes('2303')) && !dName.includes('clearance')) && (v.documentCode === 'DOC-6' || (v.documentName || '').toLowerCase().includes('2303') || ((v.documentName || '').toLowerCase().includes('bir') && (v.documentName || '').toLowerCase().includes('registration')))) ||
          (dName.includes('tax') && (v.documentCode === 'DOC-7' || (v.documentName || '').toLowerCase().includes('clearance')) && v.documentCode !== 'DOC-6' && !(v.documentName || '').toLowerCase().includes('2303')) ||
          (dName.includes('audited') && (v.documentCode === 'DOC-15' || (v.documentName || '').toLowerCase().includes('audited'))) ||
          (dName.includes('pcab') && (v.documentCode === 'DOC-8' || (v.documentName || '').toLowerCase().includes('pcab')) && v.documentCode !== 'DOC-6' && !(v.documentName || '').toLowerCase().includes('bir') && !(v.documentName || '').toLowerCase().includes('2303')) ||
          ((dName.includes('secretary') || dName.includes('board res') || dName.includes('spa')) && !dName.includes('section') && (v.documentCode === 'DOC-13' || (v.documentName || '').toLowerCase().includes('secretary') || (v.documentName || '').toLowerCase().includes('spa'))) ||
          (dName.includes('joint') && (v.documentCode === 'DOC-14' || (v.documentName || '').toLowerCase().includes('joint') || (v.documentName || '').toLowerCase().includes('jva')))
        ));
        if (match) {
          targetVaultDocId = match.id;
          if (match.fileDataUrl && !existingDataUrl) {
            existingDataUrl = match.fileDataUrl;
          }
        }
      }

      if (!existingDataUrl && targetVaultDocId && !isTechnicalOrFinancialDoc) {
        try {
          const dbData = await loadPdfData(targetVaultDocId);
          if (dbData) existingDataUrl = dbData;
        } catch (_) {}
      }
      if (!existingDataUrl && doc.id && !isTechnicalOrFinancialDoc) {
        try {
          const dbData = await loadPdfData(doc.id) || await loadPdfData(cleanDocId);
          if (dbData) existingDataUrl = dbData;
        } catch (_) {}
      }

      const effectiveDoc = {
        ...doc,
        vaultDocId: targetVaultDocId,
        fileDataUrl: existingDataUrl
      };

      return await resolveDocumentPdfAttachment(effectiveDoc, {
        vaultDocs,
        tenant,
        tenantId,
        projectRefNo,
        projectTitle,
        procuringEntity,
        activeProject,
        folderCopy: targetFolderCopy || effectiveDoc.folderCopy || activeFolder
      });
    } catch (err) {
      console.warn(`[MergedPackageViewerModal] Could not generate attachment for ${doc.documentName}:`, err);
      return null;
    }
  };

  // Measures the real page count of every attached PDF (drives the Table of Contents page ranges).
  const countAttachedPages = async (attachment: string | null): Promise<number> => {
    if (!attachment) return 0;
    try {
      let bytes: ArrayBuffer | Uint8Array;
      if (attachment.startsWith('data:') || attachment.startsWith('JVBERi0') || (!attachment.includes('://') && !attachment.startsWith('blob:') && attachment.length > 50)) {
        const b64 = (attachment.includes(',') ? attachment.split(',')[1] : attachment).replace(/\s+/g, '');
        const bin = atob(b64);
        const u8 = new Uint8Array(bin.length);
        for (let b = 0; b < bin.length; b++) u8[b] = bin.charCodeAt(b);
        bytes = u8;
      } else {
        if (!isSafeLocalFetchUrl(attachment)) return 0;
        bytes = await (await fetch(attachment)).arrayBuffer();
      }
      return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
    } catch (_) {
      return 0;
    }
  };

  // Builds ONE folder copy (cover separators + attached PDFs, stamped in the chosen colour) and returns its data URL.
  const buildCopyPdf = async (
    folderCopy: FolderCopyType,
    resolvedAttachments: (string | null)[],
    color: StampColor,
    onProgress: (p: { percent: number; status: string; currentDoc: number; totalDocs: number }) => void
  ): Promise<{ dataUrl: string; pageCount: number; outputFileName: string }> => {
    const units: ExportDocumentUnit[] = [];

    // 1. FIRST PAGE: Table of Contents & Statutory Checklist for this Folder Copy
    const tocElem = document.getElementById(`preview-toc-${folderCopy}`) as HTMLElement | null;
    if (tocElem) {
      units.push({
        title: `Table of Contents (${folderCopy})`,
        coverElement: tocElem,
        fileDataUrl: null,
        documentName: `Table of Contents — ${folderCopy}`
      });
    }

    // 2. Subsequent Pages: Included Documents with Cover Separators and Attached PDF Streams
    for (let i = 0; i < currentItems.length; i++) {
      const doc = currentItems[i];
      // Cover Page Element rendered specifically for this folder copy (with prefix fallbacks)
      const coverElem = (
        document.getElementById(`preview-cover-${folderCopy}-${doc.id}`) ||
        document.getElementById(`preview-cover-${folderCopy}-${doc.id.replace(/^pkg-c[12]-/, '')}`) ||
        document.getElementById(`cover-page-render-${doc.id}`) ||
        document.getElementById(`cover-page-render-${doc.id.replace(/^pkg-c[12]-/, '')}`)
      ) as HTMLElement | null;

      units.push({
        title: doc.documentName,
        coverElement: coverElem || null,
        fileDataUrl: resolvedAttachments[i] || null,
        documentName: doc.documentName,
        documentCode: doc.code || (doc as any).documentCode,
        fileName: doc.fileName
      });
    }

    const outputFileName = `${cleanRef}_${folderCopy}_${envTag}_MERGED_PACKAGE.pdf`;
    const dataUrl = await buildMergedThreeLayerPdfDataUrl(units, outputFileName, onProgress, {
      folderCopy,
      submissionDate: activeProject?.dateTimeSubmitted || (activeProject as any)?.submissionDeadline || 'August 30, 2026',
      companyName: tenant?.companyName,
      signatoryName: tenant?.authorizedSignatory?.name || 'Authorized Managing Officer',
      signatoryTitle: tenant?.authorizedSignatory?.title || (tenant?.authorizedSignatory as any)?.designation || 'President',
      projectRefNo: projectRefNo || activeProject?.refNo || 'PhilGEPS-2026',
      projectTitle: projectTitle || activeProject?.title || 'Target Procurement Project',
      stampColor: color
    });
    return { dataUrl, pageCount: units.length, outputFileName };
  };

  // ONE ACTION: merges ORIGINAL, COPY 1 and COPY 2 in one run (in that order), all with the same stamp colour,
  // one progress bar, and a result per copy. A copy that fails leaves nothing half-saved; the others are kept.
  const handleMergeAllCopies = async () => {
    if (isMerging || currentItems.length === 0) {
      if (currentItems.length === 0) setStatusMessage('No documents in this selection yet.');
      return;
    }
    const color = stampColor;
    const order: FolderCopyType[] = ['ORIGINAL', 'COPY_1', 'COPY_2'];
    setIsMerging(true);
    setMergeIndex(0);
    setCompileProgress({ percent: 0, status: 'Preparing documents & cover sheets...', currentDoc: 0, totalDocs: 0 });
    setCopyResults({ ORIGINAL: { status: 'pending' }, COPY_1: { status: 'pending' }, COPY_2: { status: 'pending' } });
    setStatusMessage(`Merging ORIGINAL, COPY 1 and COPY 2 (${currentItems.length} documents each, ${color} stamp)...`);

    let resolved: (string | null)[] = [];
    try {
      // The attached files are the same for every copy: resolve and measure them once.
      resolved = await Promise.all(currentItems.map((doc) => resolveAttachmentForDoc(doc, 'ORIGINAL')));
      const counts: { [docId: string]: number } = {};
      for (let i = 0; i < currentItems.length; i++) counts[currentItems[i].id] = await countAttachedPages(resolved[i]);
      setDocPageCounts((prev) => ({ ...prev, ...counts }));
      await new Promise((r) => setTimeout(r, 150)); // let the Table of Contents re-render with the exact page ranges
    } catch (err) {
      console.error('Error preparing merged package:', err);
      setCopyResults({ ORIGINAL: { status: 'failed', message: 'Could not prepare documents.' }, COPY_1: { status: 'failed', message: 'Not started.' }, COPY_2: { status: 'failed', message: 'Not started.' } });
      setStatusMessage('Could not prepare the documents for merging.');
      setIsMerging(false);
      return;
    }

    const built: Partial<Record<FolderCopyType, string>> = {};
    const targetProjectRef = projectRefNo || activeProject?.refNo || cleanRef;
    const envelopeForRecord = selectedEnvelope === 'ALL' ? 'ALL_ENVELOPES' : selectedEnvelope;
    for (let idx = 0; idx < order.length; idx++) {
      const copy = order[idx];
      setMergeIndex(idx);
      setCompileProgress({ percent: 0, status: 'Starting...', currentDoc: 0, totalDocs: 0 });
      setCopyResults((prev) => ({ ...prev, [copy]: { status: 'running' } }));
      setIsCompiling((prev) => ({ ...prev, [copy]: true }));
      try {
        const out = await buildCopyPdf(copy, resolved, color, (p) => {
          setCompileProgress(p);
          setStatusMessage(`${copy.replace('_', ' ')}: ${p.status}`);
        });
        built[copy] = out.dataUrl;
        setCompiledPdfs((prev) => ({ ...prev, [copy]: out.dataUrl }));
        setCopyResults((prev) => ({ ...prev, [copy]: { status: 'done' } }));
        if (tenant?.id && targetProjectRef) {
          await saveProjectMergedPackage(tenant.id, targetProjectRef, {
            id: `merged_${tenant.id}_${targetProjectRef.replace(/[^a-zA-Z0-9_-]/g, '_')}_${copy}_${envelopeForRecord}`,
            tenantId: tenant.id,
            projectRefNo: targetProjectRef,
            projectTitle: projectTitle || activeProject?.title || 'Target Procurement Project',
            envelope: envelopeForRecord,
            folderCopy: copy,
            fileName: out.outputFileName,
            fileSizeBytes: Math.round((out.dataUrl.length * 3) / 4),
            pageCount: out.pageCount,
            mergedAt: new Date().toISOString(),
            documentCount: currentItems.length,
            scope: 'CURRENT_FOLDER',
            stampColor: color
          }, out.dataUrl);
        }
      } catch (err) {
        console.error(`Error merging ${copy}:`, err);
        setCompiledPdfs((prev) => ({ ...prev, [copy]: null }));
        setCopyResults((prev) => ({ ...prev, [copy]: { status: 'failed', message: err instanceof Error ? err.message : 'Merge failed.' } }));
      } finally {
        setIsCompiling((prev) => ({ ...prev, [copy]: false }));
      }
    }

    const okCount = order.filter((c) => !!built[c]).length;
    if (okCount > 0) setMergedColor(color);
    if (okCount === 3 && tenant?.id && targetProjectRef) {
      markProjectBidMergeDone(tenant.id, targetProjectRef, {
        fileName: `${cleanRef}_${envTag}_MERGED_PACKAGE.pdf`,
        copiesCount: 3,
        completedBy: tenant.authorizedSignatory?.name || 'BiDOCS 3-Copy Engine'
      });
    }
    setStatusMessage(okCount === 3
      ? 'All 3 copies (ORIGINAL, COPY 1, COPY 2) merged and saved. Review them below, then download.'
      : `${okCount} of 3 copies merged. ${order.filter((c) => !built[c]).map((c) => c.replace('_', ' ')).join(', ')} failed: press Merge to try again.`);
    auditEvent({ action: 'MERGE', entityType: 'BID_PACKAGE', entityId: projectRefNo || cleanRef, entityName: projectRefNo || cleanRef, summary: `Merged ${okCount} of 3 bid package copies (stamp colour ${stampColor})` });
    setCompileProgress((p) => ({ ...p, percent: okCount === 3 ? 100 : p.percent }));
    setIsMerging(false);
  };

  // Show packages merged earlier (saved per copy with the colour they were stamped in) so they can be viewed again.
  useEffect(() => {
    if (!isOpen || !tenant?.id) return;
    let alive = true;
    const ref = projectRefNo || activeProject?.refNo || cleanRef;
    const env = selectedEnvelope === 'ALL' ? 'ALL_ENVELOPES' : selectedEnvelope;
    (async () => {
      const saved = getProjectMergedPackages(tenant.id, ref).filter((r) => r.envelope === env && r.scope === 'CURRENT_FOLDER');
      const next: Record<FolderCopyType, string | null> = { ORIGINAL: null, COPY_1: null, COPY_2: null };
      let color: StampColor | undefined;
      for (const copy of ['ORIGINAL', 'COPY_1', 'COPY_2'] as FolderCopyType[]) {
        const rec = saved.find((r) => r.folderCopy === copy);
        if (!rec) continue;
        const data = await loadMergedPackagePdf(rec.id).catch(() => undefined);
        if (data) { next[copy] = data; color = color || rec.stampColor; }
      }
      if (!alive) return;
      setCompiledPdfs(next);
      if (color) { setStampColor(color); setMergedColor(color); } else setMergedColor(null);
    })();
    return () => { alive = false; };
  }, [isOpen, selectedEnvelope, tenant?.id, projectRefNo]);

  if (!isOpen) return null;

  const handleStampColorChange = (newColor: StampColor) => {
    if (isMerging) return;
    setStampColor(newColor);
  };

  // Single Download Trigger (only on click; a copy that is not merged yet cannot be downloaded)
  const handleDownloadCopy = async (folderCopy: FolderCopyType) => {
    if (isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED') {
      setShowApprovalGateModal(true);
      return;
    }

    const dataUrl = compiledPdfs[folderCopy];
    if (!dataUrl) {
      setStatusMessage(`${folderCopy.replace('_', ' ')} is not merged yet. Press "Merge All 3 Copies" first.`);
      return;
    }

    const outputFileName = `${cleanRef}_${folderCopy}_${envTag}_MERGED_PACKAGE.pdf`;
    // A blob URL downloads reliably for large packages (very long data: URLs are refused by some browsers).
    let bytes: Uint8Array;
    try {
      const payload = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const bin = /;base64,/i.test(dataUrl.slice(0, 80)) ? atob(payload.replace(/[^A-Za-z0-9+/=]/g, '')) : decodeURIComponent(payload);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } catch (_) {
      setStatusMessage(`Could not read the ${folderCopy.replace('_', ' ')} PDF for download (starts with "${dataUrl.slice(0, 40)}"). Merge again.`);
      return;
    }
    const blobUrl = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = outputFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    auditEvent({ action: 'DOWNLOAD', entityType: 'BID_PACKAGE', entityId: projectRefNo || cleanRef, entityName: outputFileName, summary: `Downloaded ${outputFileName}` });
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  // Batch Download All 3 Copies
  const handleDownloadAllThreeCopies = async () => {
    if (isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED') {
      setShowApprovalGateModal(true);
      return;
    }

    setIsExportingAll(true);
    const copies: FolderCopyType[] = ['ORIGINAL', 'COPY_1', 'COPY_2'];
    for (let idx = 0; idx < copies.length; idx++) {
      const copy = copies[idx];
      setStatusMessage(`[Step ${idx + 1}/3] Downloading ${copy.replace('_', ' ')} package...`);
      await handleDownloadCopy(copy);
      // Small pause between downloads to let browser handle files cleanly
      await new Promise(r => setTimeout(r, 600));
    }
    setStatusMessage('All 3 sealed packages (ORIGINAL, COPY 1, COPY 2) successfully downloaded!');
    setIsExportingAll(false);
  };

  const allMerged = !!(compiledPdfs.ORIGINAL && compiledPdfs.COPY_1 && compiledPdfs.COPY_2);
  const overallPercent = Math.min(100, Math.round((mergeIndex * 100 + Math.max(0, Math.min(100, compileProgress.percent))) / 3));

  const currentPdfDataUrl = compiledPdfs[activeFolder];

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-6xl overflow-hidden shadow-2xl animate-scaleIn my-auto max-h-[96vh] flex flex-col">
        
        {/* TOP HEADER */}
        <div className="p-4 sm:p-5 border-b border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900/95 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
              <FileStack className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-black text-white leading-tight">
                  Merged Bid Packages Folder
                </h3>
                <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 font-mono font-bold border border-emerald-500/30 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" /> {currentItems.length} of {currentItems.length} Files Preserved (100% Complete)
                </span>
                <div className="inline-flex items-center bg-slate-800 p-0.5 rounded-lg border border-slate-700">
                  <button
                    type="button"
                    onClick={() => setSelectedEnvelope('ENVELOPE_1')}
                    className={`text-[10px] font-mono px-3 py-1 rounded transition cursor-pointer flex items-center gap-1.5 ${
                      selectedEnvelope === 'ENVELOPE_1'
                        ? 'bg-blue-600 text-white font-bold shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>Envelope 1 (Technical & Legal)</span>
                    <span className="opacity-75">({items.filter(i => inferEnvelope(i) === 'ENVELOPE_1').length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEnvelope('ENVELOPE_2')}
                    className={`text-[10px] font-mono px-3 py-1 rounded transition cursor-pointer flex items-center gap-1.5 ${
                      selectedEnvelope === 'ENVELOPE_2'
                        ? 'bg-emerald-600 text-white font-bold shadow'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>Envelope 2 (Financial Proposal)</span>
                    <span className="opacity-75">({currentItems.length})</span>
                  </button>
                </div>
              </div>
              <p className="text-xs text-slate-400 mt-0.5 truncate max-w-xl">
                Project: <span className="text-slate-200 font-medium">{projectTitle || activeProject?.title}</span> ({projectScopeKey})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Approval Status Badge & Executive Controls */}
            <div className="flex items-center gap-2 mr-1">
              <span className={`px-2.5 py-1 rounded-lg text-[10.5px] font-bold uppercase tracking-wider border flex items-center gap-1.5 ${
                approvalRecord?.status === 'APPROVED'
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : approvalRecord?.status === 'PENDING_APPROVAL'
                  ? 'bg-blue-500/20 text-blue-300 border-blue-500/40'
                  : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
              }`}>
                {approvalRecord?.status === 'APPROVED' ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>APPROVED ({approvalRecord.approvedBy || 'Owner'})</span>
                  </>
                ) : approvalRecord?.status === 'PENDING_APPROVAL' ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                    <span>PENDING APPROVAL</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5 text-amber-400" />
                    <span>DRAFT (REQUIRES APPROVAL)</span>
                  </>
                )}
              </span>

              {isApproverRole(currentUser?.role) ? (
                approvalRecord?.status !== 'APPROVED' ? (
                  <button
                    type="button"
                    onClick={() => handleApprovePackage()}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 shadow-md shadow-emerald-600/30 ring-1 ring-emerald-400/50 flex items-center gap-1.5 cursor-pointer transition"
                    title="Authorize and officially approve sealed bidding package for printing"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Approve for Official Print ✓</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRevertToDraft}
                    className="px-2 py-1 rounded text-[10px] font-semibold text-slate-400 hover:text-slate-200 bg-slate-800 hover:bg-slate-700 transition cursor-pointer"
                    title="Revert package status to draft"
                  >
                    Revert
                  </button>
                )
              ) : (
                approvalRecord?.status === 'DRAFT' && (
                  <button
                    type="button"
                    onClick={handleSubmitForApproval}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-600/30 flex items-center gap-1.5 cursor-pointer transition"
                    title="Submit sealed package to Company Owner for approval before printing"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>Submit for Owner Approval ➔</span>
                  </button>
                )
              )}
            </div>

            {/* Download This Copy Button */}
            <button
              onClick={() => handleDownloadCopy(activeFolder)}
              disabled={isMerging || !currentPdfDataUrl}
              className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition shadow flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED'
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/40'
                  : 'bg-blue-600 hover:bg-blue-500'
              }`}
              title={
                isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED'
                  ? 'Owner / Manager approval required before downloading'
                  : `Download ${activeFolder} merged package`
              }
            >
              {isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED' ? (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                Download {activeFolder} PDF
                {isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED' ? ' 🔒' : ''}
              </span>
            </button>

            {/* Download All 3 Copies Button */}
            <button
              onClick={handleDownloadAllThreeCopies}
              disabled={isExportingAll || isMerging || !allMerged}
              className={`px-4 py-2 rounded-xl text-xs font-bold text-white transition shadow-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50 border ${
                isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED'
                  ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-500/40'
                  : 'bg-linear-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 shadow-purple-950/40 border-purple-400/30'
              }`}
              title={
                isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED'
                  ? 'Owner / Manager approval required before downloading 3 copies'
                  : 'Download all 3 copies (ORIGINAL, COPY 1, COPY 2)'
              }
            >
              {isExportingAll ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-purple-200" />
              ) : isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED' ? (
                <Lock className="w-3.5 h-3.5 text-amber-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-purple-200" />
              )}
              <span>
                Download All 3 Copies
                {isPreparerRole(currentUser?.role) && approvalRecord?.status !== 'APPROVED' ? ' 🔒' : ''}
              </span>
            </button>

            <button
              onClick={onClose}
              className="text-slate-400 hover:text-white p-2 rounded-xl bg-slate-800 hover:bg-slate-700 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 3 FOLDERS NAVIGATION TABS & STAMP COLOR SELECTOR */}
        <div className="px-4 sm:px-6 py-2.5 bg-slate-950/80 border-b border-slate-800 shrink-0 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-bold text-slate-300 flex items-center gap-2">
              <Folder className="w-3.5 h-3.5 text-purple-400" />
              <span>Submission Packages:</span>
              <button
                type="button"
                onClick={handleMergeAllCopies}
                disabled={isMerging || currentItems.length === 0}
                className="ml-1 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-linear-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 transition shadow flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title="Merge ORIGINAL, COPY 1 and COPY 2 in one run with the stamp colour chosen here"
              >
                {isMerging ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                <span>{isMerging ? 'Merging...' : allMerged ? 'Merge Again (3 Copies)' : 'Merge All 3 Copies'}</span>
              </button>
            </div>

            {/* STAMP COLOR SELECTOR (Blue, Red, Purple, Black, Green) */}
            <div className="flex flex-wrap items-center gap-2 bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-800 shadow-sm max-w-full">
              <span className="text-[11px] font-mono font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Stamp className="w-3.5 h-3.5 text-amber-400" />
                Rubber Stamp Color:
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {STAMP_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleStampColorChange(c.id)}
                    disabled={isMerging}
                    aria-pressed={stampColor === c.id}
                    className={`px-2.5 py-1 rounded-lg text-[10.5px] font-mono font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      stampColor === c.id
                        ? 'bg-white text-slate-950 shadow-md scale-105 ring-2 ring-purple-400 font-black'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                    }`}
                    title={`Stamp all 3 copies ${c.label} (choose before merging)`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${c.bgClass} inline-block border border-white/40`} />
                    <span>{c.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {folderTabs.map((tab) => {
              const isSelected = activeFolder === tab.id;
              const isReady = !!compiledPdfs[tab.id];
              const isLoading = isCompiling[tab.id];

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveFolder(tab.id)}
                  className={`p-3 rounded-xl border text-left transition-all duration-200 cursor-pointer flex items-center justify-between gap-3 ${
                    isSelected
                      ? tab.id === 'ORIGINAL'
                        ? 'bg-blue-950/50 border-blue-500/80 ring-1 ring-blue-500/60 shadow-lg'
                        : tab.id === 'COPY_1'
                          ? 'bg-emerald-950/50 border-emerald-500/80 ring-1 ring-emerald-500/60 shadow-lg'
                          : 'bg-purple-950/50 border-purple-500/80 ring-1 ring-purple-500/60 shadow-lg'
                      : 'bg-slate-900/60 border-slate-800 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`p-2 rounded-lg ${
                      isSelected 
                        ? 'bg-white/10 text-white' 
                        : 'bg-slate-800 text-slate-400'
                    }`}>
                      {isSelected ? <FolderOpen className="w-4 h-4" /> : <Folder className="w-4 h-4" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{tab.title}</span>
                        <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                          {tab.badge}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 truncate">{tab.desc}</p>
                    </div>
                  </div>

                  <div className="shrink-0 text-right">
                    {isLoading ? (
                      <div className="flex items-center gap-1 text-[10px] text-purple-400 font-mono">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>Compiling</span>
                      </div>
                    ) : isReady ? (
                      <span className="text-[10px] font-mono text-emerald-400 font-bold flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Ready</span>
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono text-slate-500">Pending</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* MAIN BODY: SPLIT VIEW (DOCUMENTS SEQUENCE ON LEFT, INTERACTIVE PDF VIEWER ON RIGHT) */}
        <div className="flex-1 overflow-y-auto lg:overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-0 min-h-0 lg:min-h-137.5">
          
          {/* LEFT SIDEBAR: Arranged Documents Checklist */}
          <div className="order-2 lg:order-1 lg:col-span-4 border-r border-slate-800 bg-slate-950/50 p-4 lg:overflow-y-auto space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <span className="text-xs font-bold text-slate-300">
                Package Contents ({items.length} Documents)
              </span>
              <span className="text-[10px] font-mono text-slate-500">
                Exact Arranged Sequence
              </span>
            </div>

            <div className="space-y-2">
              {items.map((doc, idx) => (
                <div
                  key={doc.id}
                  className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center gap-2.5"
                >
                  <span className="w-5 h-5 rounded bg-slate-800 text-blue-400 font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                    #{idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-white truncate">{doc.documentName}</p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={`text-[9px] font-mono px-1.5 py-0.2 rounded font-bold ${
                        doc.category === 'LEGAL'
                          ? 'bg-amber-500/10 text-amber-300 border border-amber-500/30'
                          : doc.category === 'TECHNICAL'
                            ? 'bg-blue-500/10 text-blue-300 border border-blue-500/30'
                            : 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/30'
                      }`}>
                        {doc.category}
                      </span>
                      <span className="text-[9px] text-slate-400">Cover Separator + Attached File</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 rounded-xl bg-blue-950/30 border border-blue-500/30 text-[11px] text-blue-300 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-blue-400" />
                <span>Automatic 100% Synchronization</span>
              </p>
              <p className="text-slate-400 text-[10px] leading-relaxed">
                All 3 copies (Original, Copy 1, Copy 2) share the identical document list and order, each cleanly formatted with their official copy file designation and page-of-pages pagination.
              </p>
            </div>
          </div>

          {/* RIGHT VIEWPORT: merge progress / in-app page-by-page viewer */}
          <div className="order-1 lg:order-2 lg:col-span-8 bg-slate-950 flex flex-col items-center justify-center p-3 relative overflow-hidden h-[75vh] min-h-[420px] lg:h-auto lg:min-h-0">
            {isMerging ? (
              <div className="w-full max-w-md p-5 sm:p-8 bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl space-y-5 animate-fadeIn" role="status" aria-live="polite">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20 animate-pulse shrink-0">
                      <Layers className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-white leading-tight">
                        Merging all 3 copies ({stampColor} stamp)
                      </h4>
                      <p className="text-[11px] text-slate-400 font-mono mt-0.5 truncate">
                        {compileProgress.currentDoc > 0
                          ? `${folderTabs[mergeIndex]?.id.replace('_', ' ')}: document ${compileProgress.currentDoc} of ${compileProgress.totalDocs || currentItems.length}`
                          : 'Preparing documents & cover sheets...'}
                      </p>
                    </div>
                  </div>
                  <span className="text-2xl font-black font-mono text-purple-400 shrink-0">{overallPercent}%</span>
                </div>

                <div className="space-y-1.5">
                  <div className="w-full h-3 bg-slate-950 rounded-full overflow-hidden border border-slate-800 p-0.5 relative shadow-inner" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overallPercent} aria-label="Merge progress">
                    <div
                      className="h-full rounded-full bg-linear-to-r from-blue-500 via-indigo-500 to-purple-500 transition-all duration-300 ease-out shadow-[0_0_12px_rgba(168,85,247,0.6)]"
                      style={{ width: `${overallPercent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                    <span>PDF Merging Engine</span>
                    <span>Legal 8.5" × 13"</span>
                  </div>
                </div>

                <ul className="space-y-1.5">
                  {folderTabs.map((t) => {
                    const r = copyResults[t.id];
                    return (
                      <li key={t.id} className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-300 p-2 rounded-lg bg-slate-950/80 border border-slate-800">
                        <span className="truncate">{t.id.replace('_', ' ')}</span>
                        <span className={r.status === 'done' ? 'text-emerald-400' : r.status === 'failed' ? 'text-red-400' : r.status === 'running' ? 'text-purple-300' : 'text-slate-500'}>
                          {r.status === 'running' ? 'Merging...' : r.status === 'done' ? 'Done' : r.status === 'failed' ? 'Failed' : 'Waiting'}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center gap-2.5 text-xs font-mono text-slate-300">
                  <Loader2 className="w-4 h-4 text-purple-400 animate-spin shrink-0" />
                  <span className="truncate">{compileProgress.status || statusMessage || 'Processing documents...'}</span>
                </div>
              </div>
            ) : currentPdfDataUrl ? (
              <div className="w-full h-full flex flex-col rounded-xl overflow-hidden border border-slate-800 bg-slate-900 shadow-2xl min-h-[420px]">
                <div className="px-3 sm:px-4 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-300 font-medium flex-wrap">
                    <Eye className="w-3.5 h-3.5 text-blue-400" />
                    <span>Preview: <strong className="text-white">{activeFolder.replace('_', ' ')}</strong></span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded uppercase font-bold text-white bg-slate-800 border border-slate-700 flex items-center gap-1">
                      <span className={`w-2 h-2 rounded-full ${STAMP_COLORS.find(c => c.id === (mergedColor || stampColor))?.bgClass}`} />
                      Stamp: {(mergedColor || stampColor).toUpperCase()}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
                    ✓ Legal 8.5" × 13" bundle
                  </span>
                </div>
                <div className="flex-1 min-h-0">
                  <PdfPagesViewer
                    source={currentPdfDataUrl}
                    fileName={`${cleanRef}_${activeFolder}_${envTag}_MERGED_PACKAGE.pdf`}
                    onDownload={() => handleDownloadCopy(activeFolder)}
                  />
                </div>
              </div>
            ) : items.length === 0 ? (
              <div className="text-center space-y-3 p-8 text-slate-500">
                <FileText className="w-12 h-12 mx-auto text-slate-600" />
                <p className="text-xs text-slate-300 font-bold">No documents added to this envelope yet.</p>
                <p className="text-[11px] text-slate-500">Click "Add Completed Docs" or "From Vault" in the Bid Package screen to populate this folder.</p>
              </div>
            ) : (
              <div className="w-full max-w-md text-center space-y-4 p-6 sm:p-8 bg-slate-900 border border-slate-800 rounded-2xl">
                <FileStack className="w-10 h-10 mx-auto text-purple-400" />
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-white">Ready to merge 3 copies</h4>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Pick the stamp colour above, then press Merge. ORIGINAL, COPY 1 and COPY 2 are built together, all stamped in the colour you chose.
                  </p>
                </div>
                {Object.values(copyResults).some((r) => r.status === 'failed') && (
                  <ul className="space-y-1 text-left" role="alert">
                    {folderTabs.filter((t) => copyResults[t.id].status === 'failed').map((t) => (
                      <li key={t.id} className="text-[11px] font-mono text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-2.5 py-1.5">
                        {t.id.replace('_', ' ')} failed{copyResults[t.id].message ? `: ${copyResults[t.id].message}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  onClick={handleMergeAllCopies}
                  className="w-full px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-linear-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 transition shadow cursor-pointer flex items-center justify-center gap-2"
                >
                  <Layers className="w-4 h-4" />
                  <span>Merge All 3 Copies ({stampColor} stamp)</span>
                </button>
              </div>
            )}
          </div>

        </div>

        {/* OFF-SCREEN CONTAINER FOR RENDERING FOLDER-SPECIFIC COVER PAGES */}
        <div
          className="fixed pointer-events-none"
          style={{ left: '-9999px', top: '0px', width: '816px', zIndex: -1 }}
          aria-hidden="true"
        >
          {(['ORIGINAL', 'COPY_1', 'COPY_2'] as FolderCopyType[]).map((fCopy) => (
            <div key={`hidden-group-${fCopy}`}>
              {/* Table of Contents DOM element for this folder copy */}
              <div
                id={`preview-toc-${fCopy}`}
                style={{ width: '800px', minHeight: '1100px' }}
                className="bg-white text-black p-8 border-4 border-black font-sans flex flex-col justify-between"
              >
                <div>
                  {/* Company Header */}
                  <div className="text-center border-b-2 border-black pb-3 space-y-1">
                    <h1 className="text-2xl font-black uppercase tracking-wider text-black">
                      {tenant?.companyName || 'BIDDING ENTERPRISE CORPORATION'}
                    </h1>
                    <p className="text-xs text-slate-700 font-medium">
                      {tenant?.address || 'Metro Manila, Philippines'} • TIN: <span className="font-mono font-bold">{tenant?.tin || '000-000-000-000'}</span> • PhilGEPS: <span className="font-bold text-blue-950">{tenant?.philgepsPlatinumNo || 'PLAT-2026-ACTIVE'}</span>
                    </p>
                  </div>

                  {/* TOC Banner */}
                  <div className="my-4 space-y-2">
                    <div className="p-3 border-2 border-black bg-slate-900 text-white rounded-xl flex items-center justify-between gap-3 text-left">
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="text-base font-black uppercase tracking-wider text-amber-300">
                            TABLE OF CONTENTS & STATUTORY CHECKLIST
                          </h2>
                          <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[11px] font-mono font-black uppercase">
                            ★ {fCopy === 'ORIGINAL' ? 'ORIGINAL COPY' : fCopy === 'COPY_1' ? 'COPY 1 (DUPLICATE)' : 'COPY 2 (TRIPLICATE)'}
                          </span>
                        </div>
                        <p className="text-[10.5px] text-slate-300 font-medium">
                          {selectedEnvelope === 'ALL'
                            ? 'COMPLETE BID PACKAGE: ENVELOPE 1 (TECHNICAL) & ENVELOPE 2 (FINANCIAL)'
                            : selectedEnvelope === 'ENVELOPE_1'
                            ? 'ENVELOPE 1: ELIGIBILITY & TECHNICAL COMPONENT'
                            : 'ENVELOPE 2: FINANCIAL BID PROPOSAL'}
                        </p>
                      </div>
                      <div className="text-right text-[11px] font-mono text-slate-300">
                        <div><strong>PhilGEPS Ref:</strong> {projectRefNo}</div>
                        <div><strong className="text-emerald-400">ABC:</strong> {activeProject?.abc || '₱0.00'}</div>
                      </div>
                    </div>

                    {/* Table */}
                    <div className="border-2 border-black overflow-hidden rounded-xl">
                      <table className="w-full text-left text-xs border-collapse font-sans">
                        <thead>
                          <tr className="bg-black text-white font-mono font-bold text-[11px]">
                            <th className="p-2 border-r border-slate-700 w-16 text-center">Tab #</th>
                            <th className="p-2 border-r border-slate-700">Document Title / Statutory Specification</th>
                            <th className="p-2 border-r border-slate-700 w-28 text-center">Category</th>
                            <th className="p-2 border-r border-slate-700 w-28 text-center">Copy</th>
                            <th className="p-2 w-36 text-center">Page Range in Bundle</th>
                          </tr>
                        </thead>
                        <tbody>
                          {currentItems.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="p-6 text-center text-slate-400 italic">
                                (No documents attached)
                              </td>
                            </tr>
                          ) : (
                            currentItems.map((doc, idx) => {
                              const range = getDocumentPageRange(idx);
                              return (
                                <tr key={doc.id} className="border-t border-slate-300 text-[11px]">
                                  <td className="p-2 border-r border-slate-300 text-center font-mono font-bold bg-slate-100">
                                    TAB {idx + 1}
                                  </td>
                                  <td className="p-2 border-r border-slate-300 font-bold text-slate-950">
                                    {doc.documentName}
                                  </td>
                                  <td className="p-2 border-r border-slate-300 text-center font-mono text-[10px] text-slate-700 font-semibold">
                                    {doc.category}
                                  </td>
                                  <td className="p-2 border-r border-slate-300 text-center font-mono text-[10px] font-bold text-slate-950 bg-slate-50">
                                    {fCopy === 'ORIGINAL' ? 'ORIGINAL COPY' : fCopy === 'COPY_1' ? 'COPY 1' : 'COPY 2'}
                                  </td>
                                  <td className="p-2 text-center font-mono font-black text-slate-950 text-[10.5px] bg-amber-50/50">
                                    <span className="px-2 py-0.5 rounded border border-black/40 bg-white shadow-xs">
                                      {range.pageText}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="border-t-2 border-black pt-3 flex items-center justify-between text-xs mt-6">
                  <div className="space-y-0.5 text-left">
                    <p className="text-[10px] font-mono font-bold uppercase text-slate-600">
                      Table of Contents Certified Correct ({fCopy === 'ORIGINAL' ? 'ORIGINAL' : fCopy === 'COPY_1' ? 'COPY 1' : 'COPY 2'}) By:
                    </p>
                    <p className="text-sm font-black uppercase underline text-black tracking-wide">
                      {tenant?.authorizedSignatory?.name || 'AUTHORIZED MANAGING OFFICER'}
                    </p>
                    <p className="text-[11px] text-slate-700 font-medium">
                      {tenant?.authorizedSignatory?.title || 'President'}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                  </div>
                </div>
              </div>

              {currentItems.map((doc, idx) => {
                const codeOrId = ((doc.code || doc.id || '') as string).toUpperCase();
                const docNameLower = (doc.documentName || '').toLowerCase();
                const isFinancial = docNameLower.includes('bid form') ||
                  docNameLower.includes('price schedule') ||
                  docNameLower.includes('bill of quantities') ||
                  docNameLower.includes('boq') ||
                  docNameLower.includes('detailed estimate') ||
                  docNameLower.includes('form l') ||
                  docNameLower.includes('form (l)') ||
                  docNameLower.includes('summary of bid') ||
                  docNameLower.includes('summary bid') ||
                  docNameLower.includes('cash flow') ||
                  codeOrId.includes('FINANCIAL') || codeOrId.includes('FORM_L') || codeOrId.includes('BOQ') || codeOrId.includes('BID_FORM');

                const isTechnical = !isFinancial && (
                  docNameLower.includes('ongoing') || docNameLower.includes('slcc') || docNameLower.includes('single largest') ||
                  docNameLower.includes('section vi') || docNameLower.includes('schedule of req') ||
                  docNameLower.includes('section vii') || docNameLower.includes('technical spec') ||
                  docNameLower.includes('framework agreement') || docNameLower.includes('fal') ||
                  docNameLower.includes('org chart') || docNameLower.includes('organizational chart') ||
                  docNameLower.includes('key personnel') || docNameLower.includes('personnel') || docNameLower.includes('manpower') ||
                  docNameLower.includes('equipment') || docNameLower.includes('machinery') ||
                  docNameLower.includes('after-sale') || docNameLower.includes('aftersales') || docNameLower.includes('warranty') ||
                  docNameLower.includes('omnibus') || docNameLower.includes('oss') ||
                  docNameLower.includes('bid secur') || docNameLower.includes('bsd') ||
                  docNameLower.includes('nfcc') || docNameLower.includes('contracting capacity')
                );

                const isTechnicalOrFinancial = isFinancial || isTechnical;

                const linkedVaultDoc = !isTechnicalOrFinancial
                  ? (vaultDocs.find(v => {
                      if (v.id !== doc.vaultDocId) return false;
                      if (docNameLower.includes('philgeps')) {
                        const lCode = (v.documentCode || '').toUpperCase();
                        const lName = (v.documentName || '').toLowerCase();
                        if (lCode.includes('SF-INFR') || lCode.includes('CASH') || lName.includes('cash flow') || lName.includes('cashflow') || v.category === 'FINANCIAL') return false;
                      }
                      return true;
                    }) ||
                     vaultDocs.find(v => {
                       const vName = (v.documentName || '').toLowerCase();
                       const vCode = (v.documentCode || '').toUpperCase();
                       const dName = doc.documentName.toLowerCase();
                       if (dName.includes('philgeps')) {
                         if (vCode.includes('SF-INFR') || vCode.includes('CASH') || vName.includes('cash flow') || vName.includes('cashflow') || (v as any).category === 'FINANCIAL') return false;
                         return vCode === 'DOC-1' || vCode === 'PHILGEPS_PLATINUM' || (vName.includes('philgeps') && (vName.includes('platinum') || vName.includes('certificate') || vName.includes('registration')));
                       }
                       return vName === dName || (dName.length > 5 && vName.includes(dName));
                     }))
                  : undefined;

                const docCategory = isFinancial ? 'FINANCIAL' : isTechnical ? 'TECHNICAL' : (doc.category as any) || (linkedVaultDoc?.category as any) || 'LEGAL';

                return (
                  <div
                    key={`preview-cover-${fCopy}-${doc.id}`}
                    id={`preview-cover-${fCopy}-${doc.id}`}
                    style={{ width: '800px' }}
                  >
                    <DocumentCoverPage
                      item={{
                        id: doc.id,
                        tenantId: tenantId,
                        documentName: doc.documentName,
                        vaultDocumentName: linkedVaultDoc?.documentName,
                        attachedDocumentName: linkedVaultDoc?.fileName,
                        dtiSecType: (linkedVaultDoc as any)?.dtiSecType,
                        documentNumber: linkedVaultDoc?.documentNumber || doc.documentNumber || projectRefNo,
                        category: docCategory,
                        procurementApplicability: ['Infrastructure'],
                        legalBasisReference: 'RA 12009 NGPA / RA 9184 Standard',
                        versionNumber: linkedVaultDoc?.versionNumber || 1,
                        fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
                        fileSizeBytes: doc.fileSizeBytes || 1048576,
                        fileName: linkedVaultDoc?.fileName || `${doc.documentName.toLowerCase().replace(/[^a-z0-9]/g, '_')}.pdf`,
                        uploadedByName: tenant?.authorizedSignatory?.name || 'Authorized Managing Officer',
                        isOptional: false,
                        requiresIssueDate: !!linkedVaultDoc?.issuedDate,
                        requiresExpiryDate: !!linkedVaultDoc?.expiryDate,
                        issuedDate: linkedVaultDoc?.issuedDate,
                        expiryDate: linkedVaultDoc?.expiryDate,
                        status: 'ACTIVE',
                        projectTitle: activeProject?.title || projectTitle || 'Target Bidding Project',
                        philgepsRefNo: activeProject?.refNo || projectRefNo || 'PhilGEPS-2026-001',
                        procuringEntity: activeProject?.procuringEntity || procuringEntity || 'Department of Information & Communications Technology',
                        approvedBudget: activeProject?.abc || (activeProject as any)?.approvedBudget,
                        preBidConferenceDate: (activeProject as any)?.preBidConferenceDate || 'August 15, 2026 at 10:00 AM',
                        submissionDeadline: activeProject?.dateTimeSubmitted || (activeProject as any)?.submissionDeadline || 'August 30, 2026 at 02:00 PM',
                        previousVersions: []
                      }}
                      tenant={tenant}
                      folderCopy={fCopy}
                      envelopeName={inferEnvelope(doc) === 'ENVELOPE_1' ? 'ENVELOPE 1: TECHNICAL & ELIGIBILITY COMPONENT' : 'ENVELOPE 2: FINANCIAL BID PROPOSAL'}
                      incrementNumber={idx + 1}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>

      </div>

      {/* 🔒 OWNER / HIGHER MANAGER APPROVAL GATE MODAL */}
      <ApprovalGateModal
        isOpen={showApprovalGateModal}
        onClose={() => setShowApprovalGateModal(false)}
        docTitle="3-Copy Sealed Bidding Documents Package (ORIGINAL, COPY 1, COPY 2)"
        trackingOrRefNo={projectScopeKey}
        approvalRecord={approvalRecord}
        onSubmitForApproval={() => {
          handleSubmitForApproval();
          setShowApprovalGateModal(false);
        }}
        onApprove={(notes) => {
          handleApprovePackage(notes);
          setShowApprovalGateModal(false);
        }}
        onRevertToDraft={() => {
          handleRevertToDraft();
          setShowApprovalGateModal(false);
        }}
      />
    </div>
  );
};
export default MergedPackageViewerModal;
