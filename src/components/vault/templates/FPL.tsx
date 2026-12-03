import React, { useState, useEffect } from 'react';
import { Tenant } from '../../../types';
import { PDFDocument } from 'pdf-lib';
import html2canvas from 'html2canvas';
import { getOpportunityProjects, OpportunityProjectOption } from '../../../utils/opportunityProjects';
import VaultErrorBoundary from '../../common/VaultErrorBoundary';
import { frsResult, readFormState, readFrs, swaTotals } from '../../../utils/paymentFormData';
import { ContractAmountField, OverrideNote, useContractAmount } from './paymentFormShell';
import { numberToWords } from '../../../utils/numberToWords';
import {
  X,
  Download,
  CheckCircle2,
  FileCheck2,
  Briefcase,
  DollarSign
} from 'lucide-react';

export interface FplModalProps {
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
  onSaveAndComplete?: (fileDataUrl?: string, customName?: string, projectRefNo?: string, projectTitle?: string) => void;
  onClose?: () => void;
}

export const FplModalContent: React.FC<FplModalProps> = ({
  tenant,
  activeProjectRefNo = '',
  activeProjectTitle = '',
  activeProcuringEntity = '',
  procuringEntityAddress = '',
  procuringEntityContactPerson = '',
  headOfProcuringEntity: propHeadOfProcuringEntity = '',
  headOfProcuringEntityPosition: propHeadOfProcuringEntityPosition = '',
  contractAmount: propContractAmount = 0,
  onSaveAndComplete,
  onClose
}) => {
  const todayStr = new Date().toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });

  const [, setOppProjects] = useState<OpportunityProjectOption[]>([]);
  const [selectedOppId, setSelectedOppId] = useState<string>('');

  const [companyName, setCompanyName] = useState<string>(tenant?.companyName || '');
  const [companyAddress, setCompanyAddress] = useState<string>(tenant?.address || '');
  const [projectTitle, setProjectTitle] = useState<string>(activeProjectTitle || '');
  const [projectRefNo, setProjectRefNo] = useState<string>(activeProjectRefNo || '');
  const [procuringEntity, setProcuringEntity] = useState<string>(activeProcuringEntity || '');
  const [headOfEntity, setHeadOfEntity] = useState<string>(
    propHeadOfProcuringEntity
      ? (propHeadOfProcuringEntityPosition ? `${propHeadOfProcuringEntity} (${propHeadOfProcuringEntityPosition})` : propHeadOfProcuringEntity)
      : (procuringEntityContactPerson || 'The Head of Procuring Entity / BAC Chairperson')
  );
  const [entityAddress, setEntityAddress] = useState<string>(procuringEntityAddress || 'Government Agency Office Address, Philippines');
  const [letterDate, setLetterDate] = useState<string>(todayStr);

  // Financial Summary
  // Contract amount: Financial Bid Form total (centavo-exact), with a flagged manual override.
  const savedFpl = React.useMemo(() => readFormState<any>('fpl', tenant?.id || 'default', activeProjectRefNo), []); // eslint-disable-line react-hooks/exhaustive-deps
  const amt = useContractAmount(tenant?.id || 'default', activeProjectRefNo, propContractAmount, { override: savedFpl?.amountOverride, legacy: savedFpl?.contractAmount });
  const contractAmount = amt.amount;
  const [finalContractPrice, setFinalContractPrice] = useState<number>(0); // with approved variation orders (FRS)
  const [finalBillingAmount, setFinalBillingAmount] = useState<number>(0);
  const [retentionAmount, setRetentionAmount] = useState<number>(0);
  const [completionDate, setCompletionDate] = useState<string>(todayStr);
  const [grossFinalBilling, setGrossFinalBilling] = useState<number>(0);
  const [physicalPercent, setPhysicalPercent] = useState<number>(100);
  const [contractNtpDate, setContractNtpDate] = useState<string>('');
  const [originalDurationText, setOriginalDurationText] = useState<string>('');
  const [revisedCompletionDate, setRevisedCompletionDate] = useState<string>('');
  const [finalAcceptanceIssued, setFinalAcceptanceIssued] = useState<boolean>(false);
  const [framework, setFramework] = useState<'RA_9184' | 'RA_12009_NGPA'>('RA_12009_NGPA');
  const [punchlistClearedDate, setPunchlistClearedDate] = useState<string>(todayStr);

  // Signatory
  const [signatoryName, setSignatoryName] = useState<string>(tenant?.authorizedSignatory?.name || '');
  const [signatoryTitle, setSignatoryTitle] = useState<string>(tenant?.authorizedSignatory?.title || 'Authorized Managing Officer / President');

  const [isSaving, setIsSaving] = useState<boolean>(false);
  const projectScopeKey = (projectRefNo || selectedOppId || activeProjectRefNo || 'default').replace(/[^a-zA-Z0-9]/g, '_');

  // Pull the letter's figures and dates from the saved SWA, SOTE and Final Payment Reconciliation Sheet.
  const fillFromChain = (ref: string): boolean => {
    const tid = tenant?.id || 'default';
    const rec = readFrs(tid, ref);
    const sote = readFormState<any>('sote', tid, ref);
    const swa = readFormState<any>('swa', tid, ref);
    let found = false;
    if (rec && rec.finalValueOfWork > 0) {
      const out = frsResult(rec);
      setFinalContractPrice(out.finalContractPrice);
      setGrossFinalBilling(out.currentGross);
      setFinalBillingAmount(out.netPayment);
      setFinalAcceptanceIssued(rec.finalAcceptanceIssued);
      setFramework(rec.framework);
      found = true;
    }
    if (swa) {
      const pct = swaTotals(swa).physicalPercent;
      if (pct > 0) { setPhysicalPercent(pct); found = true; }
    }
    if (sote) {
      if (sote.ntpDate) setContractNtpDate(sote.ntpDate);
      if (sote.originalDurationDays) setOriginalDurationText(`${sote.originalDurationDays} Calendar Days`);
      if (sote.revisedExpiryDate) setRevisedCompletionDate(sote.revisedExpiryDate);
      if (sote.actualCompletionDate) setCompletionDate(sote.actualCompletionDate);
      found = true;
    }
    return found;
  };

  useEffect(() => {
    const tenantId = tenant?.id || 'default';
    const list = getOpportunityProjects(tenantId);
    setOppProjects(list);

    if (tenant?.companyName) setCompanyName(tenant.companyName);
    if (tenant?.address) setCompanyAddress(tenant.address);
    if (tenant?.authorizedSignatory?.name) setSignatoryName(tenant.authorizedSignatory.name);
    if (tenant?.authorizedSignatory?.title) setSignatoryTitle(tenant.authorizedSignatory.title);

    const storageKey = `bidocs_fpl_${tenantId}_${projectScopeKey}`;
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.companyName) setCompanyName(parsed.companyName);
        if (parsed.projectTitle) setProjectTitle(parsed.projectTitle);
        if (parsed.projectRefNo) setProjectRefNo(parsed.projectRefNo);
        if (parsed.procuringEntity) setProcuringEntity(parsed.procuringEntity);
        if (parsed.headOfEntity) setHeadOfEntity(parsed.headOfEntity);
        if (parsed.entityAddress) setEntityAddress(parsed.entityAddress);
        if (parsed.letterDate) setLetterDate(parsed.letterDate);
        if (parsed.finalBillingAmount) setFinalBillingAmount(parsed.finalBillingAmount);
        if (parsed.retentionAmount) setRetentionAmount(parsed.retentionAmount);
        if (parsed.completionDate) setCompletionDate(parsed.completionDate);
        if (parsed.punchlistClearedDate) setPunchlistClearedDate(parsed.punchlistClearedDate);
        if (parsed.grossFinalBilling) setGrossFinalBilling(parsed.grossFinalBilling);
        if (parsed.physicalPercent !== undefined) setPhysicalPercent(parsed.physicalPercent);
        if (parsed.contractNtpDate) setContractNtpDate(parsed.contractNtpDate);
        if (parsed.originalDurationText) setOriginalDurationText(parsed.originalDurationText);
        if (parsed.revisedCompletionDate) setRevisedCompletionDate(parsed.revisedCompletionDate);
        if (parsed.finalAcceptanceIssued !== undefined) setFinalAcceptanceIssued(parsed.finalAcceptanceIssued);
        if (parsed.framework) setFramework(parsed.framework);
        if (parsed.signatoryName) setSignatoryName(parsed.signatoryName);
        if (parsed.signatoryTitle) setSignatoryTitle(parsed.signatoryTitle);
        return;
      }
    } catch (e) {
      console.error('[FPL] Storage load error:', e);
    }

    if (list.length > 0 && !selectedOppId) {
      const match = activeProjectRefNo ? list.find(p => p.refNo === activeProjectRefNo) : null;
      const target = match || list[0];
      if (target) {
        setSelectedOppId(target.id);
        setProjectTitle(target.title);
        setProjectRefNo(target.refNo);
        setProcuringEntity(target.procuringEntity);
        if (target.headOfProcuringEntity) {
          setHeadOfEntity(target.headOfProcuringEntityPosition ? `${target.headOfProcuringEntity} (${target.headOfProcuringEntityPosition})` : target.headOfProcuringEntity);
        } else if (target.procuringEntityContactPerson) {
          setHeadOfEntity(target.procuringEntityContactPerson);
        }
        if (target.procuringEntityAddress) setEntityAddress(target.procuringEntityAddress);
        fillFromChain(activeProjectRefNo || target.refNo);
      }
    }
  }, [tenant, activeProjectRefNo, projectScopeKey]);

  const handleSaveState = () => {
    const tenantId = tenant?.id || 'default';
    const storageKey = `bidocs_fpl_${tenantId}_${projectScopeKey}`;
    const payload = {
      companyName,
      companyAddress,
      projectTitle,
      projectRefNo,
      procuringEntity,
      headOfEntity,
      entityAddress,
      letterDate,
      contractAmount,
      contractAmountSource: amt.resolved.source,
      amountOverride: amt.override,
      finalBillingAmount,
      retentionAmount,
      completionDate,
      punchlistClearedDate,
      grossFinalBilling,
      physicalPercent,
      contractNtpDate,
      originalDurationText,
      revisedCompletionDate,
      finalAcceptanceIssued,
      framework,
      signatoryName,
      signatoryTitle
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch (e) {
      console.error('[FPL] Save state error:', e);
    }
  };

  const generatePdf = async (): Promise<string | null> => {
    const printArea = document.getElementById('fpl-print-sheet');
    if (!printArea) return null;
    try {
      setIsSaving(true);
      handleSaveState();

      const canvas = await html2canvas(printArea, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff'
      });

      const imgData = canvas.toDataURL('image/png');
      const pdfDoc = await PDFDocument.create();
      // Philippine Legal: 8.5" x 13" -> 612 x 936 pt
      const page = pdfDoc.addPage([612, 936]);
      const img = await pdfDoc.embedPng(imgData);

      const margin = 24;
      const printableWidth = 612 - margin * 2;
      const printableHeight = 936 - margin * 2;
      const imgAspect = canvas.width / canvas.height;

      let drawWidth = printableWidth;
      let drawHeight = printableWidth / imgAspect;

      if (drawHeight > printableHeight) {
        drawHeight = printableHeight;
        drawWidth = printableHeight * imgAspect;
      }

      const x = margin + (printableWidth - drawWidth) / 2;
      const y = 936 - margin - drawHeight;

      page.drawImage(img, { x, y, width: drawWidth, height: drawHeight });

      const pdfBytes = await pdfDoc.save();
      const blob = new Blob([pdfBytes as any], { type: 'application/pdf' });
      return await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.readAsDataURL(blob);
      });
    } catch (err) {
      console.error('[FPL] Generate PDF error:', err);
      return null;
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportPdf = async () => {
    const dataUrl = await generatePdf();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `Final_Payment_Letter_${projectRefNo || 'Project'}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleSaveAndComplete = async () => {
    const dataUrl = await generatePdf();
    if (dataUrl && onSaveAndComplete) {
      onSaveAndComplete(
        dataUrl,
        'Final Payment Letter (FPL)',
        projectRefNo,
        projectTitle
      );
    }
    if (onClose) onClose();
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 font-sans">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-3.5 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="p-2 bg-blue-600/20 text-blue-400 rounded-lg border border-blue-500/30 shrink-0">
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white tracking-wide">
              Final Payment Letter (FPL)
            </h2>
            <p className="text-[11px] text-slate-400 font-mono">
              Formal Request for Final Billing & Release of Retention Money • Philippine Legal (8.5" x 13")
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={handleExportPdf}
            disabled={isSaving}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition border border-slate-700 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5 text-blue-400" />
            <span>Download PDF</span>
          </button>
          <button
            onClick={handleSaveAndComplete}
            disabled={isSaving}
            className="px-4 py-1.5 bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition shadow-lg shadow-blue-600/30 border border-blue-400/40 cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Save & Attach to Vault</span>
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Grid */}
      <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12 gap-0">
        {/* Left Form (5 cols) */}
        <div className="lg:col-span-5 p-5 overflow-y-auto border-r border-slate-800 space-y-4 bg-slate-900/40">
          <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl space-y-3">
            <h3 className="text-xs font-bold text-blue-400 uppercase tracking-wider flex items-center gap-1.5">
              <Briefcase className="w-3.5 h-3.5" /> Project & Addressee
            </h3>

            <div>
              <label className="text-[10px] font-semibold text-slate-400 uppercase">Project Title</label>
              <input
                type="text"
                value={projectTitle}
                onChange={(e) => setProjectTitle(e.target.value)}
                className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Contract / Ref No.</label>
                <input
                  type="text"
                  value={projectRefNo}
                  onChange={(e) => setProjectRefNo(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Letter Date</label>
                <input
                  type="text"
                  value={letterDate}
                  onChange={(e) => setLetterDate(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="text-[10px] font-semibold text-slate-400 uppercase">Head of Procuring Entity</label>
              <input
                type="text"
                value={headOfEntity}
                onChange={(e) => setHeadOfEntity(e.target.value)}
                className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>

            <div>
              <label className="text-[10px] font-semibold text-slate-400 uppercase">Procuring Entity Agency</label>
              <input
                type="text"
                value={procuringEntity}
                onChange={(e) => setProcuringEntity(e.target.value)}
                className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          {/* Financials & Dates */}
          <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl space-y-3">
            <h3 className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
              <DollarSign className="w-3.5 h-3.5" /> Final Billing & Completion Milestones
            </h3>

            <div className="grid grid-cols-2 gap-2">
              <ContractAmountField amt={amt} label="Contract Amount (₱)" />
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Net Amount Due (₱)</label>
                <input
                  type="number"
                  value={finalBillingAmount || ''}
                  onChange={(e) => setFinalBillingAmount(Number(e.target.value))}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Gross Final Billing (₱)</label>
                <input
                  type="number"
                  value={grossFinalBilling || ''}
                  onChange={(e) => setGrossFinalBilling(Number(e.target.value))}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Physical Accomplishment (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={physicalPercent}
                  onChange={(e) => setPhysicalPercent(Number(e.target.value))}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-[11px] text-slate-300">
                <input type="checkbox" checked={finalAcceptanceIssued} onChange={(e) => setFinalAcceptanceIssued(e.target.checked)} />
                Certificate of Final Acceptance already issued
              </label>
              <button
                type="button"
                onClick={() => { if (!fillFromChain(projectRefNo)) alert('No saved SWA, SOTE or Final Payment Reconciliation Sheet (FRS) found for this project yet.'); }}
                className="px-2 py-1 text-[10px] font-bold bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-blue-300 cursor-pointer whitespace-nowrap"
              >
                Fill from SWA / SOTE / FRS
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Completion Date</label>
                <input
                  type="text"
                  value={completionDate}
                  onChange={(e) => setCompletionDate(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold text-slate-400 uppercase">Punchlist Rectified Date</label>
                <input
                  type="text"
                  value={punchlistClearedDate}
                  onChange={(e) => setPunchlistClearedDate(e.target.value)}
                  className="w-full mt-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Preview Sheet (7 cols) */}
        <div className="lg:col-span-7 p-6 overflow-y-auto bg-slate-950 flex justify-center items-start">
          <div
            id="fpl-print-sheet"
            className="w-[816px] min-h-[1248px] bg-white text-slate-900 p-12 shadow-2xl rounded-sm flex flex-col justify-between text-[13px] leading-relaxed"
            style={{ boxSizing: 'border-box' }}
          >
            <div>
              {/* Letterhead */}
              <div className="text-center border-b-2 border-slate-900 pb-4 mb-6">
                <h1 className="text-lg font-black tracking-wide uppercase text-slate-900">{companyName || 'CONTRACTOR / FIRM NAME'}</h1>
                <p className="text-[11px] text-slate-600 uppercase tracking-wider">{companyAddress || 'Main Business Office Address, Philippines'}</p>
                <p className="text-[11px] text-slate-500 font-mono">TIN: {tenant?.tin || 'N/A'} • PhilGEPS / mGEPS: {tenant?.philgepsPlatinumNo || 'N/A'}</p>
              </div>

              {/* Date & Addressee */}
              <div className="space-y-4 mb-6">
                <div className="text-right font-medium text-slate-700">
                  <span>Date: <strong>{letterDate}</strong></span>
                </div>

                <div className="space-y-1">
                  <p className="font-bold text-slate-900">{headOfEntity || 'THE HEAD OF PROCURING ENTITY'}</p>
                  <p className="font-semibold text-slate-800">{procuringEntity || 'Procuring Entity Name'}</p>
                  <p className="text-slate-600 text-xs">{entityAddress || 'Government Agency Office Address, Philippines'}</p>
                </div>

                <div className="pt-2">
                  <p className="font-bold text-slate-900">
                    SUBJECT: <span className="underline uppercase">REQUEST FOR FINAL PAYMENT{finalAcceptanceIssued ? ' AND RELEASE OF RETENTION' : ' AND FINAL INSPECTION'} – {projectTitle || '[Project Name]'}</span>
                  </p>
                  <p className="text-xs text-slate-700 mt-1">
                    <strong>Project:</strong> {projectTitle || '[Project Name]'} <br />
                    <strong>Contract / Ref No.:</strong> <span className="font-mono">{projectRefNo || 'N/A'}</span> <br />
                    <strong>Contractor:</strong> {companyName || 'N/A'} <br />
                    <strong>Notice to Proceed:</strong> {contractNtpDate || '—'} • <strong>Original Duration:</strong> {originalDurationText || '—'} <br />
                    <strong>Revised Completion Date:</strong> {revisedCompletionDate || '—'} • <strong>Actual Completion:</strong> {completionDate}
                  </p>
                </div>
              </div>

              {/* Body */}
              <div className="space-y-4 text-justify text-slate-800 leading-normal">
                <p>
                  Dear Sir / Madam:
                </p>

                <p>
                  We have the honor to formally notify your good office that the contract works for the above-referenced project have attained <strong>{physicalPercent.toFixed(2)}% physical accomplishment</strong> as of <strong>{completionDate}</strong>, in accordance with the approved plans, specifications, Bill of Quantities, contract documents and approved variation orders.
                </p>

                <p>
                  Defects noted during inspection were corrected as of <strong>{punchlistClearedDate}</strong>; the supporting documentation is enclosed.
                </p>

                <div className="my-3 p-4 bg-slate-50 border border-slate-300 rounded text-xs space-y-1.5">
                  <div className="flex justify-between border-b border-slate-200 pb-1">
                    <span className="font-semibold text-slate-700">Contract Total Amount:</span>
                    <span className="font-bold font-mono text-slate-900">₱ {contractAmount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}</span>
                  </div>
                  <p className="text-[10px] text-slate-600 uppercase">{amt.words || numberToWords(contractAmount)}</p>
                  {finalContractPrice > 0 && Math.abs(finalContractPrice - contractAmount) >= 0.005 && (
                    <div className="flex justify-between border-b border-slate-200 pb-1">
                      <span className="font-semibold text-slate-700">Final Contract Price (with approved variation orders):</span>
                      <span className="font-bold font-mono text-slate-900">₱ {finalContractPrice.toLocaleString('en-PH', { minimumFractionDigits: 2 })}</span>
                    </div>
                  )}
                  <OverrideNote amt={amt} />
                  <div className="flex justify-between border-b border-slate-200 pb-1">
                    <span className="font-semibold text-slate-700">Total Work Accomplished:</span>
                    <span className="font-bold font-mono text-blue-900">{physicalPercent.toFixed(2)}% Completed</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-200 pb-1">
                    <span className="font-semibold text-slate-700">Gross Final Billing:</span>
                    <span className="font-bold font-mono text-slate-900">₱ {grossFinalBilling.toLocaleString('en-PH', { minimumFractionDigits: 2 })}</span>
                  </div>
                  <div className="flex justify-between border-b border-slate-200 pb-1">
                    <span className="font-bold text-slate-900">NET AMOUNT DUE (after previous payments, recoupment, retention, taxes and other authorized deductions):</span>
                    <span className="font-black font-mono text-blue-900 text-sm">₱ {finalBillingAmount.toLocaleString('en-PH', { minimumFractionDigits: 2 })}</span>
                  </div>
                </div>

                <p>
                  In connection herewith, we are enclosing all statutory close-out requirements:
                </p>

                <ul className="list-disc pl-6 text-xs space-y-1">
                  <li>Complete As-Built Plans (Architectural, Structural, MEPFS) signed and sealed</li>
                  <li>Final Statement of Work Accomplished (SWA) and Billing Statement</li>
                  <li>Contractor's Sworn Affidavit of Full Payment of Labor, Materials, and Taxes</li>
                  <li>Comprehensive Materials Testing Reports & Quality Certifications</li>
                  <li>Warranty security and performance security documents, as applicable</li>
                  <li>Turnover and Acceptance Agreement</li>
                </ul>

                <p>
                  In view of the foregoing, we respectfully request that the final billing be evaluated, certified, processed and paid in accordance with the Contract, {framework === 'RA_12009_NGPA' ? 'Republic Act No. 12009 (NGPA) and its Implementing Rules and Regulations' : 'Republic Act No. 9184 and its Implementing Rules and Regulations'}, and applicable accounting and auditing rules{finalAcceptanceIssued ? ', together with the release of retention now due upon final acceptance' : ', and that the final inspection be scheduled and the Certificate of Completion and Acceptance be issued by the Procuring Entity'}.
                </p>

                <p>
                  We certify that the documents submitted in support of this claim are true, correct and complete to the best of our knowledge, and that all works included in this final billing have actually been performed and are supported by the applicable measurements, records, inspection results and contract documents.
                </p>
              </div>
            </div>

            {/* Bottom Signatures & QR */}
            <div className="pt-8 border-t border-slate-200">
              <div className="flex justify-between items-end">
                <div className="space-y-1">
                  <p className="text-xs text-slate-500">Very truly yours,</p>
                  <p className="text-sm font-bold uppercase text-slate-900 pt-6">{companyName || 'CONTRACTOR NAME'}</p>
                  <div className="pt-4">
                    <p className="font-bold text-slate-900 underline uppercase">{signatoryName || 'AUTHORIZED SIGNATORY'}</p>
                    <p className="text-xs text-slate-600">{signatoryTitle || 'Authorized Managing Officer'}</p>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-2 border-t border-slate-100 flex justify-end items-center text-[10px] text-slate-400 font-mono">
                <span>Page 1 of 1</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default function FplModal(props: FplModalProps) {
  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto font-sans">
      <div className="bg-slate-950 border border-slate-800 rounded-2xl w-full max-w-7xl overflow-hidden shadow-2xl animate-scaleIn my-auto max-h-[96vh] h-[94vh] flex flex-col">
        <VaultErrorBoundary>
          <FplModalContent {...props} />
        </VaultErrorBoundary>
      </div>
    </div>
  );
}
