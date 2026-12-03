import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Tenant } from '../../../types';
import { generateAndDownloadThreeLayerPdf, generateThreeLayerPdfDataUrl } from '../../../utils/pdfExportEngine';
import { savePdfData } from '../../../utils/vaultIndexedDB';
import { calculateRowHeight } from '../../../utils/autoFitEngine';
import { paginateFlow, type FlowUnit, type FlowPiece } from '../../../utils/flowPaginate';
import { estimateTotals, loadSectionVi, peso, parseCents, parseQty, formatPeso } from '../../../utils/projectFinancials';
import { getOpportunityProjects, OpportunityProjectOption } from '../../../utils/opportunityProjects';
import VaultErrorBoundary from '../../common/VaultErrorBoundary';
import { numberToWords } from '../../../utils/numberToWords';
import {
  X,
  Printer,
  Download,
  Plus,
  Trash2,
  Calculator,
  CheckCircle2,
  FolderKanban,
  FileSignature
} from 'lucide-react';

import type {
  MaterialEstimateRow,
  LaborEstimateRow,
  LogisticsEstimateRow,
  EquipmentEstimateRow,
  OtherEstimateRow,
} from '../../../utils/projectFinancials';

export type { MaterialEstimateRow, LaborEstimateRow, LogisticsEstimateRow, EquipmentEstimateRow, OtherEstimateRow };

export interface DetailedEstimatesModalProps {
  tenant?: Tenant | null;
  activeProjectRefNo?: string;
  activeProjectTitle?: string;
  activeProcuringEntity?: string;
  onSaveAndComplete?: (fileDataUrl?: string, customName?: string, projectRefNo?: string, projectTitle?: string) => void;
  onClose: () => void;
}

const fmtPeso = (val: number): string => {
  if (val === 0 || isNaN(val)) return '0.00';
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const EditableCurrencyCell: React.FC<{
  value: number | string | undefined;
  onChange: (val: number) => void;
  className?: string;
  placeholder?: string;
  title?: string;
  pesoColor?: string;
}> = ({ value, onChange, className = '', placeholder = '0.00', title = 'Click to edit rate', pesoColor = 'text-slate-400' }) => {
  const [isFocused, setIsFocused] = useState(false);
  const [tempVal, setTempVal] = useState<string>('');

  const numVal = typeof value === 'number'
    ? (isNaN(value) ? 0 : value)
    : value
      ? parseFloat(`${value}`.replace(/,/g, '')) || 0
      : 0;

  const displayVal = isFocused
    ? tempVal
    : (numVal > 0)
      ? numVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : (numVal === 0 ? '0.00' : '');

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    setTempVal(numVal > 0 ? `${numVal}` : '');
    e.target.select();
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setTempVal(raw);
    const clean = parseFloat(raw.replace(/,/g, ''));
    onChange(isNaN(clean) ? 0 : Math.round(clean * 100) / 100);
  };

  const handleBlur = () => {
    setIsFocused(false);
  };

  return (
    <div className="flex items-center justify-end px-1 gap-0.5">
      <span className={`text-[6.5pt] font-sans ${pesoColor}`}>₱</span>
      <input
        type="text"
        inputMode="decimal"
        value={displayVal}
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        placeholder={placeholder}
        className={className}
        title={title}
      />
    </div>
  );
};

export const DetailedEstimatesModalContent: React.FC<DetailedEstimatesModalProps> = ({
  tenant,
  activeProjectRefNo,
  activeProjectTitle,
  activeProcuringEntity,
  onSaveAndComplete,
  onClose
}) => {
  const todayStr = new Date().toISOString().split('T')[0];

  // Opportunity Projects Auto-Fill Integration
  const [oppProjects, setOppProjects] = useState<OpportunityProjectOption[]>([]);
  const [selectedOppId, setSelectedOppId] = useState<string>('');


  // Fixed Read-Only Statutory Header Metadata (Derived from Official Project Creation)
  const [projectName, setProjectName] = useState(activeProjectTitle || '');
  const [projectLocation, setProjectLocation] = useState(activeProcuringEntity || '');
  const [ownerName, setOwnerName] = useState(activeProcuringEntity || '');
  const [contractorName, setContractorName] = useState(tenant?.companyName || '');
  const [companyAddress, setCompanyAddress] = useState(tenant?.address || '');
  const [projectRefNo, setProjectRefNo] = useState(activeProjectRefNo || '');
  const [solicitationNumber, setSolicitationNumber] = useState('');
  const [estimateDate, setEstimateDate] = useState(todayStr);

  // Signatory & Conforme Parameters (100% Automated from Tenant Company Profile & Section VI/VII)
  const [signatoryName, setSignatoryName] = useState(tenant?.authorizedSignatory?.name || '');
  const [signatoryTitle, setSignatoryTitle] = useState(tenant?.authorizedSignatory?.title || 'AUTHORIZED SIGNATORY');
  const [bidSecurityType, setBidSecurityType] = useState('BID SECURING DECLARATION');
  const [bidSecurityAmount, setBidSecurityAmount] = useState<number>(0);
  const [deliverySchedule, setDeliverySchedule] = useState('30 Calendar Days upon receipt of NTP');
  const [businessRegType, setBusinessRegType] = useState<'SEC' | 'DTI' | 'CDA' | 'SEC_DTI'>('SEC');


  // Auto-detect SEC vs DTI vs CDA 100% from company profile (secDtiRegNo / companyName)
  useEffect(() => {
    if (tenant) {
      const reg = (tenant.secDtiRegNo || '').toUpperCase();
      const comp = (tenant.companyName || '').toUpperCase();

      if (reg.includes('DTI') || reg.includes('BN-') || comp.includes('ENTERPRISE') || comp.includes('TRADING')) {
        setBusinessRegType('DTI');
      } else if (reg.includes('CDA') || comp.includes('COOPERATIVE') || comp.includes('COOP')) {
        setBusinessRegType('CDA');
      } else if (reg.includes('SEC') || reg.startsWith('CS') || reg.startsWith('PG') || comp.includes('INC') || comp.includes('CORP') || comp.includes('CORPORATION')) {
        setBusinessRegType('SEC');
      } else if (reg.length > 0) {
        setBusinessRegType('SEC');
      }
    }
  }, [tenant]);

  // SECTION I: MATERIALS ESTIMATE ROWS (Auto-Synced 100% Identically from Section VII / VI)
  const [materials, setMaterials] = useState<MaterialEstimateRow[]>([]);

  // SECTION II: LABOR COST ROWS
  const [labors, setLabors] = useState<LaborEstimateRow[]>([]);

  // SECTION III: LOGISTICS & MOBILIZATION ROWS
  const [logistics, setLogistics] = useState<LogisticsEstimateRow[]>([]);

  // SECTION IV: EQUIPMENT RENTAL ESTIMATES ROWS
  const [equipments, setEquipments] = useState<EquipmentEstimateRow[]>([]);
  const [noEquipmentNeeded, setNoEquipmentNeeded] = useState(true);

  // SECTION V: OTHER DIRECT COSTS (permits, insurance, tools, accommodation ...)
  const [others, setOthers] = useState<OtherEstimateRow[]>([]);
  const [exporting, setExporting] = useState(false);

  const projectScopeKey = selectedOppId || projectRefNo || activeProjectRefNo;

  // Auto-populate FIXED project header info from official project creation metadata
  const applyFixedProjectHeader = (proj: {
    refNo?: string;
    solicitationNo?: string;
    title?: string;
    procuringEntity?: string;
    location?: string;
    deliveryArea?: string;
    areaOfDelivery?: string;
    dateTimeSubmitted?: string;
  }) => {
    if (proj.title) setProjectName(proj.title);
    if (proj.procuringEntity) setOwnerName(proj.procuringEntity);
    if (proj.refNo) setProjectRefNo(proj.refNo);
    if (proj.solicitationNo) setSolicitationNumber(proj.solicitationNo);

    // Location / Area of Delivery
    const loc = proj.location || proj.deliveryArea || proj.areaOfDelivery || proj.procuringEntity || projectLocation;
    setProjectLocation(loc);

    // Date / Submission Date
    if (proj.dateTimeSubmitted) {
      const dateOnly = proj.dateTimeSubmitted.split('T')[0];
      setEstimateDate(dateOnly);
    }
  };

  // Load Opportunity Projects and lock header parameters
  useEffect(() => {
    const list = getOpportunityProjects(tenant?.id);
    setOppProjects(list);

    if (activeProjectRefNo) {
      const match = list.find(p => p.refNo === activeProjectRefNo);
      if (match) {
        setSelectedOppId(match.id);
        applyFixedProjectHeader(match);
      } else {
        setProjectRefNo(activeProjectRefNo);
        if (activeProjectTitle) setProjectName(activeProjectTitle);
        if (activeProcuringEntity) setOwnerName(activeProcuringEntity);
      }
    } else if (list.length > 0) {
      const first = list[0];
      setSelectedOppId(first.id);
      applyFixedProjectHeader(first);
    }
  }, [tenant?.id, activeProjectRefNo, activeProjectTitle, activeProcuringEntity]);

  // 100% Automated Signatory from Registered Tenant Profile
  useEffect(() => {
    if (tenant) {
      if (tenant.companyName) setContractorName(tenant.companyName);
      if (tenant.address) setCompanyAddress(tenant.address);
      if (tenant.authorizedSignatory?.name) setSignatoryName(tenant.authorizedSignatory.name);
      if (tenant.authorizedSignatory?.title) setSignatoryTitle(tenant.authorizedSignatory.title);
    }
  }, [tenant]);

  // Auto-sync items, quantities, delivery schedule AND unit prices 100% identically from SECTION VI (Schedule of Requirements)
  const syncFromSectionVIAndVII = (forceRefreshPrices: boolean = false, targetScopeKey?: string, targetOppId?: string) => {
    const scopeKey = targetScopeKey || projectRefNo || activeProjectRefNo;
    const oppKey = targetOppId || selectedOppId;
    if (!scopeKey && !oppKey) {
      setMaterials([]);
      return false;
    }
    const tenantKey = tenant?.id || 'default';
    
    // Check ONLY the specific project keys for Section VI for this project
    const secViKeys = [
      scopeKey ? `bidocs_sec_vi_${tenantKey}_${scopeKey}` : '',
      oppKey ? `bidocs_sec_vi_${tenantKey}_${oppKey}` : ''
    ].filter(Boolean);

    const techSpecsKeys = [
      scopeKey ? `bidocs_tech_specs_${tenantKey}_${scopeKey}` : '',
      oppKey ? `bidocs_tech_specs_${tenantKey}_${oppKey}` : ''
    ].filter(Boolean);

    // Load existing saved unit prices to preserve bidder inputs unless force refresh
    const detailedKey = `bidocs_detailed_estimates_${tenantKey}_${scopeKey || oppKey}`;
    let existingPricesMap = new Map<string, number>();
    if (!forceRefreshPrices) {
      const savedDet = localStorage.getItem(detailedKey);
      if (savedDet) {
        try {
          const parsed = JSON.parse(savedDet);
          if (parsed.materials && Array.isArray(parsed.materials)) {
            parsed.materials.forEach((m: any) => {
              if (m.itemNo) existingPricesMap.set(`${m.itemNo}`, m.unitPrice || 0);
              if (m.description) existingPricesMap.set(m.description.trim(), m.unitPrice || 0);
            });
          }
        } catch (e) {}
      }
    }

    // FIRST PRIORITY: Load 100% identical items directly from SECTION VI (Schedule of Requirements)
    for (const key of secViKeys) {
      const savedSecVi = localStorage.getItem(key);
      if (savedSecVi) {
        try {
          const parsed = JSON.parse(savedSecVi);
          if (Array.isArray(parsed)) {
            const mappedMaterials: MaterialEstimateRow[] = parsed.map((item: any, idx: number) => {
              const qtyStr = item.quantity || '1';
              const qtyMatch = qtyStr.match(/([\d,.]+)\s*(.*)/);
              const quantity = qtyMatch ? parseFloat(qtyMatch[1].replace(/,/g, '')) || 1 : 1;
              const unit = qtyMatch && qtyMatch[2] ? qtyMatch[2].trim() : (item.unit || 'Pcs');

              const itemNoStr = `${idx + 1}`;
              const itemDesc = (item.description || item.specification || '').trim();

              const secPriceNum = item.unitAmount
                ? parseFloat(`${item.unitAmount}`.replace(/[^0-9.]/g, '')) || 0
                : item.unitPrice
                  ? (typeof item.unitPrice === 'number' ? item.unitPrice : parseFloat(`${item.unitPrice}`.replace(/[^0-9.]/g, '')) || 0)
                  : item.unitCost
                    ? parseFloat(`${item.unitCost}`.replace(/[^0-9.]/g, '')) || 0
                    : 0;

              const savedPrice = existingPricesMap.get(itemNoStr) ?? existingPricesMap.get(itemDesc);
              const unitPriceToUse = (!forceRefreshPrices && savedPrice !== undefined && savedPrice > 0) ? savedPrice : secPriceNum;

              if (item.delivered && typeof item.delivered === 'string' && item.delivered.trim()) {
                setDeliverySchedule(item.delivered.trim());
              }

              return {
                id: `m-sec6-${idx + 1}`,
                itemNo: itemNoStr,
                description: itemDesc,
                unit: unit || 'Pcs',
                quantity: quantity,
                unitPrice: unitPriceToUse
              };
            });

            setMaterials(mappedMaterials);
            saveToLocalStorage(mappedMaterials);
            return true;
          }
        } catch (e) {
          console.error("Error loading Section VI Schedule of Requirements:", e);
        }
      }
    }

    // SECOND PRIORITY / FALLBACK: Load items from SECTION VII (Technical Specifications)
    for (const key of techSpecsKeys) {
      const savedTechSpecs = localStorage.getItem(key);
      if (savedTechSpecs) {
        try {
          const parsedTech = JSON.parse(savedTechSpecs);
          if (Array.isArray(parsedTech)) {
            const mappedTech: MaterialEstimateRow[] = parsedTech.map((item: any, idx: number) => {
              const qtyStr = item.quantity || '1';
              const qtyMatch = qtyStr.match(/([\d,.]+)\s*(.*)/);
              const quantity = qtyMatch ? parseFloat(qtyMatch[1].replace(/,/g, '')) || 1 : 1;
              const unit = qtyMatch && qtyMatch[2] ? qtyMatch[2].trim() : (item.unit || 'Pcs');

              const itemNoStr = item.itemNo || `${idx + 1}`;
              const itemDesc = (item.specification || item.description || '').trim();

              const secPriceNum = item.unitAmount
                ? parseFloat(`${item.unitAmount}`.replace(/[^0-9.]/g, '')) || 0
                : item.unitPrice
                  ? (typeof item.unitPrice === 'number' ? item.unitPrice : parseFloat(`${item.unitPrice}`.replace(/[^0-9.]/g, '')) || 0)
                  : item.unitCost
                    ? parseFloat(`${item.unitCost}`.replace(/[^0-9.]/g, '')) || 0
                    : 0;

              const savedPrice = existingPricesMap.get(itemNoStr) ?? existingPricesMap.get(itemDesc);
              const unitPriceToUse = (!forceRefreshPrices && savedPrice !== undefined && savedPrice > 0) ? savedPrice : secPriceNum;

              return {
                id: `m-tech-${idx + 1}`,
                itemNo: itemNoStr,
                description: itemDesc,
                unit: unit || 'Pcs',
                quantity: quantity,
                unitPrice: unitPriceToUse
              };
            });

            setMaterials(mappedTech);
            saveToLocalStorage(mappedTech);
            return true;
          }
        } catch (e) {
          console.error("Error loading Section VII Technical Specs:", e);
        }
      }
    }

    // If no Section VI / VII data exists and no saved detailed estimates exist:
    // START 100% EMPTY FOR THIS PROJECT
    setMaterials([]);
    return false;
  };

  // Load saved detailed estimates data or Section VII/VI data on project switch
  useEffect(() => {
    if (!projectScopeKey) {
      setMaterials([]);
      setLabors([]);
      setLogistics([]);
      setEquipments([]);
      setNoEquipmentNeeded(true);
      return;
    }

    const tenantKey = tenant?.id || 'default';
    const candidateDetKeys = [
      `bidocs_detailed_estimates_${tenantKey}_${projectScopeKey}`,
      projectRefNo ? `bidocs_detailed_estimates_${tenantKey}_${projectRefNo}` : '',
      selectedOppId ? `bidocs_detailed_estimates_${tenantKey}_${selectedOppId}` : ''
    ].filter(Boolean);

    let savedDet: string | null = null;
    for (const key of candidateDetKeys) {
      const val = localStorage.getItem(key);
      if (val) {
        savedDet = val;
        break;
      }
    }

    if (savedDet) {
      try {
        const parsed = JSON.parse(savedDet);
        if (parsed.materials && Array.isArray(parsed.materials)) {
          setMaterials(parsed.materials);
        } else {
          setMaterials([]);
        }
        if (parsed.labors && Array.isArray(parsed.labors)) setLabors(parsed.labors);
        else setLabors([]);
        if (parsed.logistics && Array.isArray(parsed.logistics)) setLogistics(parsed.logistics);
        else setLogistics([]);
        if (parsed.equipments && Array.isArray(parsed.equipments)) {
          setEquipments(parsed.equipments);
          setNoEquipmentNeeded(typeof parsed.noEquipmentNeeded === 'boolean' ? parsed.noEquipmentNeeded : parsed.equipments.length === 0);
        } else {
          setEquipments([]);
          setNoEquipmentNeeded(true);
        }
        setOthers(Array.isArray(parsed.others) ? parsed.others : []);
        if (parsed.bidSecurityType) setBidSecurityType(parsed.bidSecurityType);
        if (parsed.bidSecurityAmount) setBidSecurityAmount(parsed.bidSecurityAmount);
        if (parsed.deliverySchedule) setDeliverySchedule(parsed.deliverySchedule);
        if (parsed.businessRegType) setBusinessRegType(parsed.businessRegType);
        return;
      } catch (e) {}
    }

    // Reset labors, logistics, equipments for unconfigured projects
    setLabors([]);
    setLogistics([]);
    setEquipments([]);
    setOthers([]);
    setNoEquipmentNeeded(true);

    // Fallback: sync from Section VII / VI if no detailed estimate saved yet
    syncFromSectionVIAndVII(false);
  }, [projectScopeKey, projectRefNo, selectedOppId, tenant?.id]);

  // Save current Detailed Estimates state to localStorage so Financial Bid Form can sync
  const saveToLocalStorage = (
    currentMaterials = materials,
    currentLabors = labors,
    currentLogistics = logistics,
    currentEquipments = equipments,
    currentOthers = others,
    noEquip = noEquipmentNeeded
  ) => {
    const scopeKey = projectRefNo || activeProjectRefNo || 'default';
    const storageKey = `bidocs_detailed_estimates_${tenant?.id || 'default'}_${scopeKey}`;

    const t = estimateTotals({ materials: currentMaterials, labors: currentLabors, logistics: currentLogistics, equipments: currentEquipments, others: currentOthers, noEquipmentNeeded: noEquip });
    const totalEst = peso(t.totalCents);

    const payload = {
      projectRefNo,
      solicitationNumber,
      projectName,
      projectLocation,
      ownerName,
      contractorName,
      estimateDate,
      totalMaterialsCost: peso(t.materialsCents),
      totalLaborCost: peso(t.laborCents),
      totalLogisticsCost: peso(t.logisticsCents),
      totalEquipmentCost: peso(t.equipmentCents),
      totalOtherCost: peso(t.otherCents),
      totalEstimatedProjectCost: totalEst,
      totalBidAmountFigures: formatPeso(totalEst),
      totalBidAmountWords: numberToWords(totalEst),
      materials: currentMaterials,
      labors: currentLabors,
      logistics: currentLogistics,
      equipments: currentEquipments,
      others: currentOthers,
      noEquipmentNeeded: noEquip,
      bidSecurityType,
      bidSecurityAmount,
      deliverySchedule,
      businessRegType,
      updatedAt: new Date().toISOString()
    };

    const keysToSave = new Set([
      storageKey,
      projectRefNo ? `bidocs_detailed_estimates_${tenant?.id || 'default'}_${projectRefNo}` : '',
      selectedOppId ? `bidocs_detailed_estimates_${tenant?.id || 'default'}_${selectedOppId}` : ''
    ]);

    try {
      const jsonStr = JSON.stringify(payload);
      keysToSave.forEach(k => {
        if (k) localStorage.setItem(k, jsonStr);
      });
    } catch (e) {
      console.error("Error saving detailed estimates payload:", e);
    }
  };

  const handleSelectOpportunity = (oppId: string) => {
    setSelectedOppId(oppId);
    const found = oppProjects.find(p => p.id === oppId || p.refNo === oppId);
    if (found) {
      applyFixedProjectHeader(found);
      const targetScopeKey = found.refNo;
      const targetOppId = found.id;
      const tenantKey = tenant?.id || 'default';
      const candidateDetKeys = [
        targetScopeKey ? `bidocs_detailed_estimates_${tenantKey}_${targetScopeKey}` : '',
        targetOppId ? `bidocs_detailed_estimates_${tenantKey}_${targetOppId}` : ''
      ].filter(Boolean);
      
      let savedDet: string | null = null;
      for (const k of candidateDetKeys) {
        const val = localStorage.getItem(k);
        if (val) {
          savedDet = val;
          break;
        }
      }

      if (savedDet) {
        try {
          const parsed = JSON.parse(savedDet);
          if (parsed.materials && Array.isArray(parsed.materials) && parsed.materials.length > 0) {
            setMaterials(parsed.materials);
            if (parsed.labors && Array.isArray(parsed.labors)) setLabors(parsed.labors);
            else setLabors([]);
            if (parsed.logistics && Array.isArray(parsed.logistics)) setLogistics(parsed.logistics);
            else setLogistics([]);
            if (parsed.equipments && Array.isArray(parsed.equipments)) {
              setEquipments(parsed.equipments);
              setNoEquipmentNeeded(typeof parsed.noEquipmentNeeded === 'boolean' ? parsed.noEquipmentNeeded : parsed.equipments.length === 0);
            } else {
              setEquipments([]);
              setNoEquipmentNeeded(true);
            }
            setOthers(Array.isArray(parsed.others) ? parsed.others : []);
            return;
          }
        } catch (e) {}
      }

      // If no saved detailed estimate with materials exists for this specific project:
      setLabors([]);
      setLogistics([]);
      setEquipments([]);
      setOthers([]);
      setNoEquipmentNeeded(true);

      const synced = syncFromSectionVIAndVII(false, targetScopeKey, targetOppId);
      if (!synced) {
        setMaterials([]);
      }
    }
  };

  // Section VI Target Amount: Strictly derived from Section VI Service / Installation / Workmanship / Maintenance / Warranty amount
  const getSectionViTargetAmount = (): number => {
    // The SAME Section VI record the Section VI screen, Section VII and the Framework Agreement List use:
    // this project's own keys only, a typed amount wins, else the percentage of Section VI materials.
    const sv = loadSectionVi({
      tenantId: tenant?.id || 'default',
      refNo: projectRefNo || activeProjectRefNo,
      oppId: selectedOppId,
    });
    return peso(sv.laborCents);
  };

  // Materials Unit Price Update ONLY (Quantity, Description, Unit are 100% fixed to Section VI / VII)
  const handleUpdateMaterialUnitPrice = (id: string, newUnitPrice: number) => {
    const updated = materials.map(m => m.id === id ? { ...m, unitPrice: newUnitPrice } : m);
    setMaterials(updated);
    saveToLocalStorage(updated);
  };

  // Labor Row Manipulations
  const handleAddLabor = () => {
    const nextNo = labors.length + 1;
    const updated = [
      ...labors,
      { id: `l-${Date.now()}`, itemNo: `${nextNo}`, description: '', noOfWorkers: 1, unit: 'person', noOfDays: 1, dailyPrice: 0 }
    ];
    setLabors(updated);
    saveToLocalStorage(materials, updated);
  };
  const handleRemoveLabor = (id: string) => {
    const updated = labors.filter(l => l.id !== id);
    setLabors(updated);
    saveToLocalStorage(materials, updated);
  };
  const handleUpdateLabor = (id: string, field: keyof LaborEstimateRow, val: any) => {
    const updated = labors.map(l => l.id === id ? { ...l, [field]: val } : l);
    setLabors(updated);
    saveToLocalStorage(materials, updated);
  };

  // Logistics & Mobilization Row Manipulations
  const handleAddLogistics = () => {
    const nextNo = logistics.length + 1;
    const updated = [
      ...logistics,
      { id: `log-${Date.now()}`, itemNo: `${nextNo}`, description: 'Service Vehicles (Light Truck / Utility)', noOfVehicles: 1, unit: 'Vehicle', noOfDays: 1, dailyRate: 0 }
    ];
    setLogistics(updated);
    saveToLocalStorage(materials, labors, updated);
  };
  const handleRemoveLogistics = (id: string) => {
    const updated = logistics.filter(lg => lg.id !== id);
    setLogistics(updated);
    saveToLocalStorage(materials, labors, updated);
  };
  const handleUpdateLogistics = (id: string, field: keyof LogisticsEstimateRow, val: any) => {
    const updated = logistics.map(lg => lg.id === id ? { ...lg, [field]: val } : lg);
    setLogistics(updated);
    saveToLocalStorage(materials, labors, updated);
  };

  // Equipment Row Manipulations
  const handleAddEquipment = () => {
    setNoEquipmentNeeded(false);
    const nextNo = equipments.length + 1;
    const updated = [
      ...equipments,
      { id: `e-${Date.now()}`, itemNo: `${nextNo}`, description: '', unit: 'Unit', noOfDays: 1, dailyPrice: 0 }
    ];
    setEquipments(updated);
    saveToLocalStorage(materials, labors, logistics, updated);
  };
  const handleRemoveEquipment = (id: string) => {
    const updated = equipments.filter(e => e.id !== id);
    setEquipments(updated);
    saveToLocalStorage(materials, labors, logistics, updated);
  };
  const handleUpdateEquipment = (id: string, field: keyof EquipmentEstimateRow, val: any) => {
    const updated = equipments.map(e => e.id === id ? { ...e, [field]: val } : e);
    setEquipments(updated);
    saveToLocalStorage(materials, labors, logistics, updated);
  };


  // Other direct cost rows
  const handleAddOther = () => {
    const updated = [...others, { id: `o-${Date.now()}`, itemNo: `${others.length + 1}`, description: '', unit: 'Lot', quantity: 1, unitPrice: 0 }];
    setOthers(updated);
    saveToLocalStorage(materials, labors, logistics, equipments, updated);
  };
  const handleRemoveOther = (id: string) => {
    const updated = others.filter(o => o.id !== id);
    setOthers(updated);
    saveToLocalStorage(materials, labors, logistics, equipments, updated);
  };
  const handleUpdateOther = (id: string, field: keyof OtherEstimateRow, val: any) => {
    const updated = others.map(o => o.id === id ? { ...o, [field]: val } : o);
    setOthers(updated);
    saveToLocalStorage(materials, labors, logistics, equipments, updated);
  };
  const handleToggleNoEquipment = () => {
    const next = !noEquipmentNeeded;
    setNoEquipmentNeeded(next);
    saveToLocalStorage(materials, labors, logistics, equipments, others, next);
  };
  /** One labor line carrying exactly the Section VI labor amount (the user can itemize it afterwards). */
  const handleApplySectionViLabor = () => {
    const target = getSectionViTargetAmount();
    if (!(target > 0)) return;
    const updated = [...labors, { id: `l-sec6-${Date.now()}`, itemNo: `${labors.length + 1}`, description: 'Labor, Installation & Services (as per Section VI)', noOfWorkers: 1, unit: 'lot', noOfDays: 1, dailyPrice: target }];
    setLabors(updated);
    saveToLocalStorage(materials, updated);
  };
  /** Reset every unit price to the Section VI unit amount. */
  const handleResetPricesToSectionVi = () => {
    syncFromSectionVIAndVII(true);
  };

  // Calculation Formula Mechanics
  const computeMaterialTotal = (m: MaterialEstimateRow) => peso(Math.round((m.quantity || 0) * (m.unitPrice || 0) * 100 + 1e-7));
  const computeLaborTotal = (l: LaborEstimateRow) => peso(Math.round((l.noOfWorkers || 0) * (l.noOfDays || 0) * (l.dailyPrice || 0) * 100 + 1e-7));
  const computeLogisticsTotal = (lg: LogisticsEstimateRow) => peso(Math.round((lg.noOfVehicles || 0) * (lg.noOfDays || 0) * (lg.dailyRate || 0) * 100 + 1e-7));
  const computeEquipmentTotal = (e: EquipmentEstimateRow) => peso(Math.round((e.noOfDays || 0) * (e.dailyPrice || 0) * 100 + 1e-7));
  const computeOtherTotal = (o: OtherEstimateRow) => peso(Math.round((o.quantity || 0) * (o.unitPrice || 0) * 100 + 1e-7));
  const totals = estimateTotals({ materials, labors, logistics, equipments, others, noEquipmentNeeded });
  const totalMaterialsCost = peso(totals.materialsCents);
  const totalLaborCost = peso(totals.laborCents);
  const totalLogisticsCost = peso(totals.logisticsCents);
  const totalEquipmentCost = peso(totals.equipmentCents);
  const totalOtherCost = peso(totals.otherCents);
  const totalEstimatedProjectCost = peso(totals.totalCents);
  const totalBidAmountWords = numberToWords(totalEstimatedProjectCost);

  // Auto-default Bid Security Amount when switching to Surety Bond or Cash
  const handleBidSecurityTypeChange = (newType: string) => {
    setBidSecurityType(newType);
    if (newType.includes('SURETY BOND')) {
      if (bidSecurityAmount === 0 && totalEstimatedProjectCost > 0) {
        setBidSecurityAmount(totalEstimatedProjectCost * 0.05); // Default 5% for Surety Bond
      }
    } else if (newType.includes('CASH') || newType.includes('BANK')) {
      if (bidSecurityAmount === 0 && totalEstimatedProjectCost > 0) {
        setBidSecurityAmount(totalEstimatedProjectCost * 0.02); // Default 2% for Cash / Bank Guarantee
      }
    } else {
      setBidSecurityAmount(0); // Bid Securing Declaration has no amount
    }
    saveToLocalStorage();
  };

  // Merchant Business Registration Wording Helper
  const getRegistrationText = () => {
    switch (businessRegType) {
      case 'SEC': return 'S.E.C. Registration';
      case 'DTI': return 'DTI Business Name Registration';
      case 'CDA': return 'CDA Registration Certificate';
      case 'SEC_DTI': default: return 'S.E.C. Registration / DTI License';
    }
  };

  // Page breaks come from MEASURED heights of every block (rendered off-screen in the same width), so a page never
  // holds more than fits (nothing is cut) and is filled before the next one starts (no big gaps).
  interface FlowMetrics { header: number; footer: number; matHead: number; matRows: number[]; matTail: number; labor: number; logistics: number; equipment: number; others: number; summary: number; closing: number }
  const [metrics, setMetrics] = useState<FlowMetrics | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const measure = () => {
    const root = measureRef.current;
    if (!root) return;
    const hh = (sel: string) => {
      const el = root.querySelector(sel) as HTMLElement | null;
      return el ? Math.ceil(el.getBoundingClientRect().height) : 0;
    };
    const footer = hh('[data-m="footer"]');
    if (!footer) return; // not laid out (no browser): the estimates below are used
    const mat = root.querySelector('[data-m="mat"]') as HTMLElement | null;
    let matHead = 0, matTail = 0;
    const matRows: number[] = [];
    if (mat) {
      const top = mat.getBoundingClientRect().top;
      const bottom = top + mat.getBoundingClientRect().height;
      const trs = Array.from(mat.querySelectorAll('tr[data-row],tr[data-tail]')) as HTMLElement[];
      const tops = trs.map((t) => t.getBoundingClientRect().top);
      const tailIdx = trs.findIndex((t) => t.hasAttribute('data-tail'));
      if (trs.length) matHead = Math.ceil(tops[0] - top);
      const dataEnd = tailIdx < 0 ? trs.length : tailIdx;
      for (let i = 0; i < dataEnd; i++) {
        const next = i + 1 < trs.length ? tops[i + 1] : bottom;
        matRows.push(Math.ceil(next - tops[i]));
      }
      if (tailIdx >= 0) matTail = Math.ceil(bottom - tops[tailIdx]);
    }
    const m: FlowMetrics = { header: hh('[data-m="header"]'), footer, matHead, matRows, matTail, labor: hh('[data-m="labor"]'), logistics: hh('[data-m="logistics"]'), equipment: hh('[data-m="equipment"]'), others: hh('[data-m="others"]'), summary: hh('[data-m="summary"]'), closing: hh('[data-m="closing"]') };
    setMetrics((prev) => (prev && JSON.stringify(prev) === JSON.stringify(m) ? prev : m));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const f = (document as any).fonts;
    if (f?.ready) f.ready.then(() => measure()).catch(() => undefined);
  }, []);

  const PAGE_INNER_PX = 1171; // 13in less 2 x 0.4in padding
  const pages: FlowPiece[][] = useMemo(() => {
    const est = (n: number, row = 22) => 44 + row * (n + 1);
    const m: FlowMetrics = metrics ?? {
      header: 175,
      footer: 34,
      matHead: 52,
      matRows: (materials.length ? materials : [{ description: '' } as MaterialEstimateRow]).map((r) => calculateRowHeight(r.description || '', 62, 13.5, 9, 24)),
      matTail: 26,
      labor: est(Math.max(1, labors.length)),
      logistics: est(Math.max(1, logistics.length)),
      equipment: est(noEquipmentNeeded ? 1 : Math.max(1, equipments.length)),
      others: others.length ? est(others.length) : 0,
      summary: 150,
      closing: 330,
    };
    const capacity = PAGE_INNER_PX - m.footer - 22;
    const units: FlowUnit[] = [{ kind: 'block', id: 'header', h: m.header }, { kind: 'head', table: 'mat', h: m.matHead }];
    m.matRows.forEach((h, index) => units.push({ kind: 'row', table: 'mat', index, h }));
    units.push({ kind: 'tail', table: 'mat', h: m.matTail });
    units.push({ kind: 'block', id: 'labor', h: m.labor }, { kind: 'block', id: 'logistics', h: m.logistics }, { kind: 'block', id: 'equipment', h: m.equipment });
    if (others.length && m.others) units.push({ kind: 'block', id: 'others', h: m.others });
    units.push({ kind: 'block', id: 'summary', h: m.summary, keepWithPrev: true }, { kind: 'block', id: 'closing', h: m.closing, keepWithPrev: true });
    return paginateFlow(units, { capacity, gap: 12 });
  }, [metrics, materials, labors.length, logistics.length, equipments.length, others.length, noEquipmentNeeded]);
  const totalPages = pages.length;

  const [isSaving, setIsSaving] = useState(false);

  /**
   * Persists the generated Detailed Estimates PDF binary into IndexedDB under every key the
   * merged-package resolver looks up, so the (Form L) attachment is never missing from the
   * compiled FINANCIAL envelope.
   */
  const persistDetailedEstimatesPdf = async (dataUrl?: string) => {
    if (!dataUrl) return;
    const tenantKey = tenant?.id || 'default';
    const keys = new Set<string>();
    if (projectRefNo) keys.add(`detailed_estimates_pdf_${tenantKey}_${projectRefNo}`);
    if (projectScopeKey) keys.add(`detailed_estimates_pdf_${tenantKey}_${projectScopeKey}`);
    if (selectedOppId) keys.add(`detailed_estimates_pdf_${tenantKey}_${selectedOppId}`);
    if (projectRefNo) keys.add(`estimates_pdf_${tenantKey}_${projectRefNo}`);
    if (projectRefNo) keys.add(`bidocs_detailed_estimates_pdf_${tenantKey}_${projectRefNo}`);
    for (const k of keys) {
      try {
        await savePdfData(k, dataUrl);
      } catch (e) {
        console.warn(`[DetailedEstimates] Could not persist PDF under key ${k}:`, e);
      }
    }
  };

  const withExportLayout = async <T,>(job: () => Promise<T>): Promise<T> => {
    setExporting(true);
    await new Promise((r) => setTimeout(r, 250)); // let the pages re-measure without the on-screen-only controls
    try { return await job(); } finally { setExporting(false); }
  };

  const handleSaveToVault = async () => {
    setIsSaving(true);
    saveToLocalStorage();
    const fileName = `${projectRefNo || 'PROJECT'}_Financial_Envelope_Detailed_Estimates.pdf`;
    const papers = Array.from(document.querySelectorAll('.detailed-estimates-paper')) as HTMLElement[];
    if (papers.length) {
      try {
        const dataUrl = await withExportLayout(() => generateThreeLayerPdfDataUrl(null, Array.from(document.querySelectorAll('.detailed-estimates-paper')) as HTMLElement[], undefined, fileName));
        await persistDetailedEstimatesPdf(dataUrl);
        if (onSaveAndComplete) {
          onSaveAndComplete(dataUrl, `(L) Detailed Estimates - [${projectRefNo}]`, projectRefNo, projectName);
        }
        if (onClose) onClose();
      } catch (e) {
        console.error("Failed to generate Detailed Estimates PDF:", e);
        if (onSaveAndComplete) {
          onSaveAndComplete(undefined, fileName, projectRefNo, projectName);
        }
        if (onClose) onClose();
      }
    }
    setIsSaving(false);
  };

  const handleExportPdf = async () => {
    saveToLocalStorage();
    const fileName = `${projectRefNo || 'PROJECT'}_Financial_Envelope_Detailed_Estimates.pdf`;
    const paperElems = document.querySelectorAll('.detailed-estimates-paper');
    const elemArray = paperElems.length > 0
      ? (Array.from(paperElems) as HTMLElement[])
      : ((document.getElementById('detailed-estimates-pages-container') || document.querySelector('.detailed-estimates-paper')) as HTMLElement);

    if (elemArray) {
      try {
        const dataUrl = await withExportLayout(async () => {
          const els = Array.from(document.querySelectorAll('.detailed-estimates-paper')) as HTMLElement[];
          const url = await generateThreeLayerPdfDataUrl(null, els, undefined, fileName);
          await generateAndDownloadThreeLayerPdf(null, els, undefined, fileName);
          return url;
        });
        await persistDetailedEstimatesPdf(dataUrl);
        if (onSaveAndComplete) {
          onSaveAndComplete(dataUrl, `(L) Detailed Estimates - [${projectRefNo}]`, projectRefNo, projectName);
        }
      } catch (e) {
        console.error("Failed to export Detailed Estimates PDF:", e);
      }
    }
  };

  const handlePrint = () => {
    saveToLocalStorage();
    window.print();
  };


  // ---- page building blocks (rendered once for measuring and once per page) ----
  const renderHeaderBlock = () => {
    const isFirstPage = true;
    return (<>
                    
                    {/* Header: Statutory Header Box on Page 1 ONLY */}
                    {isFirstPage && (
                      <div className="border-2 border-slate-950">
                        <div className="bg-slate-100 p-1.5 text-center font-extrabold text-[8.5pt] border-b-2 border-slate-950">
                          (L) Duly accomplished Detailed Estimates Form, including a summary sheet releasing the unit prices of materials, labor rates, and equipment rentals used in coming up with the bid
                        </div>
                        
                        <div className="grid grid-cols-12 text-[8pt] font-sans">
                          <div className="col-span-8 border-r-2 border-slate-950 p-1.5 space-y-0.5">
                            <p><strong>Project Name:</strong> <span className="uppercase font-bold">{projectName}</span></p>
                            <p><strong>Location (Area of Delivery):</strong> <span className="uppercase">{projectLocation}</span></p>
                            <p><strong>Owner (Procuring Entity):</strong> <span className="uppercase">{ownerName}</span></p>
                            <p><strong>Contractor's Name (Company):</strong> <span className="font-bold uppercase">{contractorName}</span></p>
                            <p><strong>Date (Submission Date):</strong> <span className="font-mono">{estimateDate ? new Date(estimateDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''}</span></p>
                          </div>
                          <div className="col-span-4 p-1.5 flex flex-col items-center justify-center bg-slate-50 font-mono text-[7.5pt] text-slate-700 space-y-1">
                            <p className="font-bold">PHILGEPS REF NO: {projectRefNo || 'N/A'}</p>
                            {solicitationNumber && solicitationNumber !== 'N/A' && (
                              <p className="font-bold text-[7pt] text-slate-600">SOLICITATION NO: {solicitationNumber}</p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Sub Title */}
                    {isFirstPage && (
                      <div className="text-center font-extrabold text-[9pt] uppercase py-0.5 bg-slate-100 border-x-2 border-b-2 border-slate-950">
                        DETAILED ESTIMATES FORM
                      </div>
                    )}
    </>);
  };

  const renderMaterialsPiece = (from: number, to: number, continued: boolean, tail: boolean, pageNumber: number) => {
    const isFirstPage = !continued;
    const isLastMaterialPage = tail;
    const pageChunk = materials.slice(from, to);
    return (
                    <div className="space-y-1">
                      <div className="font-bold text-[8.5pt] uppercase">
                        {isFirstPage ? 'I. MATERIALS ESTIMATES' : `I. MATERIALS ESTIMATES (CONTINUATION - PAGE ${pageNumber})`}
                      </div>
                      <table className="w-full border-collapse border-2 border-slate-950 text-[7.5pt] font-sans">
                        <thead>
                          <tr className="bg-slate-100 border-b-2 border-slate-950 text-center font-bold">
                            <th className="border border-slate-950 p-1 w-10">ITEM NO.</th>
                            <th className="border border-slate-950 p-1 text-left">MATERIALS ESTIMATES / DESCRIPTION</th>
                            <th className="border border-slate-950 p-1 w-14">Unit</th>
                            <th className="border border-slate-950 p-1 w-12">QTY</th>
                            <th className="border border-slate-950 p-1 w-20">Unit Price</th>
                            <th className="border border-slate-950 p-1 w-24">Total Price</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pageChunk.length === 0 ? (
                            <tr data-row="empty">
                              <td colSpan={6} className="border border-slate-950 p-2 text-center font-mono text-slate-500">
                                (No material items listed)
                              </td>
                            </tr>
                          ) : (
                            pageChunk.map((m) => {
                              const rowTotal = computeMaterialTotal(m);
                              return (
                                <tr key={m.id} data-row={m.id} className="border-b border-slate-950 hover:bg-blue-50/20 transition">
                                  <td className="border border-slate-950 p-1 text-center font-bold font-mono align-middle">{m.itemNo}</td>
                                  <td className="border border-slate-950 p-1 font-normal text-[7.5pt] leading-tight align-middle">{m.description || '-'}</td>
                                  <td className="border border-slate-950 p-1 text-center align-middle font-mono">{m.unit}</td>
                                  <td className="border border-slate-950 p-1 text-center font-mono font-bold align-middle">{m.quantity}</td>
                                  <td className="border border-slate-950 p-0.5 text-right font-mono align-middle bg-emerald-50/20">
                                    <EditableCurrencyCell
                                      value={m.unitPrice}
                                      onChange={(newPrice) => handleUpdateMaterialUnitPrice(m.id, newPrice)}
                                      className="w-20 text-right font-mono font-semibold bg-transparent border-b border-dashed border-emerald-400 hover:border-emerald-600 focus:border-emerald-600 focus:bg-white focus:outline-none p-0 text-[7.5pt] text-slate-900 print:border-none cursor-text"
                                      title="Click to edit unit price"
                                      pesoColor="text-slate-400"
                                    />
                                  </td>
                                  <td className="border border-slate-950 p-1 text-right font-mono font-bold align-middle text-slate-950">
                                    ₱{fmtPeso(rowTotal)}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                          

                          {isLastMaterialPage && (
                            <tr data-tail="1" className="bg-slate-100 font-bold border-t-2 border-slate-950">
                              <td colSpan={5} className="border border-slate-950 p-1 text-right font-extrabold uppercase">
                                Total Materials Cost:
                              </td>
                              <td className="border border-slate-950 p-1 text-right font-mono font-extrabold text-[8.5pt] text-slate-950">
                                ₱{fmtPeso(totalMaterialsCost)}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
    );
  };

  const renderLabor = () => (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[8pt] uppercase">II. LABOR RATE</span>
                                <button
                                  type="button"
                                  onClick={handleAddLabor}
                                  className="px-1.5 py-0.2 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 text-[6pt] font-bold border border-blue-200 transition flex items-center gap-0.5 cursor-pointer print:hidden no-export"
                                >
                                  <Plus className="w-2 h-2" /> Add Labor Line
                                </button>
                              </div>
                              <span className="text-[6.5pt] font-mono text-slate-500 print:hidden no-export">Directly edit roles, workers, days, and daily rates below</span>
                            </div>
                            <table className="w-full border-collapse border-2 border-slate-950 text-[7pt] font-sans">
                              <thead>
                                <tr className="bg-slate-100 border-b-2 border-slate-950 text-center font-bold">
                                  <th className="border border-slate-950 p-0.5 w-8">ITEM</th>
                                  <th className="border border-slate-950 p-0.5 text-left">DESIGNATED TITLE</th>
                                  <th className="border border-slate-950 p-0.5 w-14">Workers</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Unit</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Days</th>
                                  <th className="border border-slate-950 p-0.5 w-20">Daily Rate</th>
                                  <th className="border border-slate-950 p-0.5 w-24">Total Labor Cost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {labors.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="border border-slate-950 p-1 text-center font-mono text-slate-500">
                                      (No labor items listed) &mdash;{' '}
                                      <button
                                        type="button"
                                        onClick={handleAddLabor}
                                        className="text-blue-700 font-bold underline cursor-pointer print:hidden no-export"
                                      >
                                        + Add Labor Line
                                      </button>
                                    </td>
                                  </tr>
                                ) : (
                                  labors.map((l, index) => {
                                    const itemNum = materials.length + index + 1;
                                    const rowTotal = computeLaborTotal(l);
                                    return (
                                      <tr key={l.id} className="border-b border-slate-950 hover:bg-blue-50/20 transition group">
                                        <td className="border border-slate-950 p-0.5 text-center font-bold font-mono align-middle relative">
                                          {itemNum}
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveLabor(l.id)}
                                            title="Delete row"
                                            className="absolute left-0.5 top-1/2 -translate-y-1/2 text-red-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition print:hidden no-export cursor-pointer"
                                          >
                                            <Trash2 className="w-2.5 h-2.5" />
                                          </button>
                                        </td>
                                        <td className="border border-slate-950 p-0.5 font-medium align-middle">
                                          <input
                                            type="text"
                                            value={l.description || ''}
                                            onChange={(e) => handleUpdateLabor(l.id, 'description', e.target.value)}
                                            placeholder="Role / Title"
                                            className="w-full font-sans bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text font-medium"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                                          <input
                                            type="number"
                                            value={l.noOfWorkers || ''}
                                            onChange={(e) => handleUpdateLabor(l.id, 'noOfWorkers', parseFloat(e.target.value) || 0)}
                                            className="w-10 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-center align-middle">{l.unit}</td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                                          <input
                                            type="number"
                                            value={l.noOfDays || ''}
                                            onChange={(e) => handleUpdateLabor(l.id, 'noOfDays', parseFloat(e.target.value) || 0)}
                                            className="w-10 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono align-middle bg-blue-50/20">
                                          <EditableCurrencyCell
                                            value={l.dailyPrice}
                                            onChange={(newRate) => handleUpdateLabor(l.id, 'dailyPrice', newRate)}
                                            className="w-16 text-right font-mono font-semibold bg-transparent border-b border-dashed border-blue-400 hover:border-blue-600 focus:border-blue-600 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                            title="Click to edit daily rate"
                                            pesoColor="text-slate-400"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono font-bold align-middle text-slate-950">
                                          ₱{fmtPeso(rowTotal)}
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                                <tr className="bg-slate-100 font-bold border-t-2 border-slate-950">
                                  <td colSpan={6} className="border border-slate-950 p-0.5 text-right font-extrabold uppercase">
                                    Total Labor Cost:
                                  </td>
                                  <td className="border border-slate-950 p-0.5 text-right font-mono font-extrabold text-[7.5pt]">
                                    ₱{fmtPeso(totalLaborCost)}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
  );
  const renderLogistics = () => (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[8pt] uppercase">III. LOGISTICS / MOBILIZATION</span>
                                <button
                                  type="button"
                                  onClick={handleAddLogistics}
                                  className="px-1.5 py-0.2 rounded bg-amber-50 hover:bg-amber-100 text-amber-700 text-[6pt] font-bold border border-amber-200 transition flex items-center gap-0.5 cursor-pointer print:hidden no-export"
                                >
                                  <Plus className="w-2 h-2" /> Add Logistics Line
                                </button>
                              </div>
                              <span className="text-[6.5pt] font-mono text-slate-500 print:hidden no-export">Directly edit equipment, days, and daily rates</span>
                            </div>
                            <table className="w-full border-collapse border-2 border-slate-950 text-[7pt] font-sans">
                              <thead>
                                <tr className="bg-slate-100 border-b-2 border-slate-950 text-center font-bold">
                                  <th className="border border-slate-950 p-0.5 w-8">ITEM</th>
                                  <th className="border border-slate-950 p-0.5 text-left">DESIGNATED TITLE</th>
                                  <th className="border border-slate-950 p-0.5 w-18">No. of Units</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Unit</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Days</th>
                                  <th className="border border-slate-950 p-0.5 w-20">Daily Rate</th>
                                  <th className="border border-slate-950 p-0.5 w-24">Total Logistics Cost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {logistics.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="border border-slate-950 p-1 text-center font-mono text-slate-500">
                                      (No logistics or mobilization items listed) &mdash;{' '}
                                      <button
                                        type="button"
                                        onClick={handleAddLogistics}
                                        className="text-amber-700 font-bold underline cursor-pointer print:hidden no-export"
                                      >
                                        + Add Logistics Line
                                      </button>
                                    </td>
                                  </tr>
                                ) : (
                                  logistics.map((lg, index) => {
                                    const itemNum = materials.length + labors.length + index + 1;
                                    const rowTotal = computeLogisticsTotal(lg);
                                    return (
                                      <tr key={lg.id} className="border-b border-slate-950 hover:bg-amber-50/20 transition group">
                                        <td className="border border-slate-950 p-0.5 text-center font-bold font-mono align-middle relative">
                                          {itemNum}
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveLogistics(lg.id)}
                                            title="Delete row"
                                            className="absolute left-0.5 top-1/2 -translate-y-1/2 text-red-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition print:hidden no-export cursor-pointer"
                                          >
                                            <Trash2 className="w-2.5 h-2.5" />
                                          </button>
                                        </td>
                                        <td className="border border-slate-950 p-0.5 font-medium align-middle">
                                          <input
                                            type="text"
                                            value={lg.description || ''}
                                            onChange={(e) => handleUpdateLogistics(lg.id, 'description', e.target.value)}
                                            placeholder="Logistics description"
                                            className="w-full font-sans bg-transparent border-b border-dashed border-slate-300 focus:border-amber-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text font-medium"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                                          <input
                                            type="number"
                                            value={lg.noOfVehicles || ''}
                                            onChange={(e) => handleUpdateLogistics(lg.id, 'noOfVehicles', parseFloat(e.target.value) || 0)}
                                            className="w-10 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-amber-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-center align-middle">{lg.unit}</td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                                          <input
                                            type="number"
                                            value={lg.noOfDays || ''}
                                            onChange={(e) => handleUpdateLogistics(lg.id, 'noOfDays', parseFloat(e.target.value) || 0)}
                                            className="w-10 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-amber-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono align-middle bg-amber-50/20">
                                          <EditableCurrencyCell
                                            value={lg.dailyRate}
                                            onChange={(newRate) => handleUpdateLogistics(lg.id, 'dailyRate', newRate)}
                                            className="w-16 text-right font-mono font-semibold bg-transparent border-b border-dashed border-amber-400 hover:border-amber-600 focus:border-amber-600 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                            title="Click to edit daily rate"
                                            pesoColor="text-slate-400"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono font-bold align-middle text-slate-950">
                                          ₱{fmtPeso(rowTotal)}
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                                <tr className="bg-slate-100 font-bold border-t-2 border-slate-950">
                                  <td colSpan={6} className="border border-slate-950 p-0.5 text-right font-extrabold uppercase">
                                    Total Logistics / Mobilization:
                                  </td>
                                  <td className="border border-slate-950 p-0.5 text-right font-mono font-extrabold text-[7.5pt]">
                                    ₱{fmtPeso(totalLogisticsCost)}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
  );
  const renderEquipment = () => (
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-[8pt] uppercase">IV. EQUIPMENT RENTAL ESTIMATES</span>
                                <button
                                  type="button"
                                  onClick={handleAddEquipment}
                                  className="px-1.5 py-0.2 rounded bg-purple-50 hover:bg-purple-100 text-purple-700 text-[6pt] font-bold border border-purple-200 transition flex items-center gap-0.5 cursor-pointer print:hidden no-export"
                                >
                                  <Plus className="w-2 h-2" /> Add Equipment Line
                                </button>
                                <button
                                  type="button"
                                  onClick={handleAddOther}
                                  className="px-1.5 py-0.2 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[6pt] font-bold border border-emerald-200 transition flex items-center gap-0.5 cursor-pointer print:hidden no-export"
                                >
                                  <Plus className="w-2 h-2" /> Add Other Cost Line
                                </button>
                              </div>
                              <div className="flex items-center gap-2 print:hidden no-export">
                                <button
                                  type="button"
                                  onClick={handleToggleNoEquipment}
                                  className="text-[6.5pt] font-mono text-purple-700 hover:underline cursor-pointer"
                                >
                                  {noEquipmentNeeded ? 'Switch to: Use Rental Equipment' : 'Switch to: No Equipment Needed'}
                                </button>
                              </div>
                            </div>
                            <table className="w-full border-collapse border-2 border-slate-950 text-[7pt] font-sans">
                              <thead>
                                <tr className="bg-slate-100 border-b-2 border-slate-950 text-center font-bold">
                                  <th className="border border-slate-950 p-0.5 w-8">ITEM</th>
                                  <th className="border border-slate-950 p-0.5 text-left">DESCRIPTION / CAPACITIES</th>
                                  <th className="border border-slate-950 p-0.5 w-18">No. of Units</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Unit</th>
                                  <th className="border border-slate-950 p-0.5 w-12">Days</th>
                                  <th className="border border-slate-950 p-0.5 w-20">Daily Rate</th>
                                  <th className="border border-slate-950 p-0.5 w-24">Total Rental Cost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {noEquipmentNeeded ? (
                                  <tr>
                                    <td colSpan={7} className="border border-slate-950 p-1 text-center font-bold text-slate-700 uppercase">
                                      NO EQUIPMENT NEEDED NO HEAVY EQUIPMENT RENTALS
                                    </td>
                                  </tr>
                                ) : equipments.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="border border-slate-950 p-1 text-center font-mono text-slate-500">
                                      (No rental equipment listed) &mdash;{' '}
                                      <button
                                        type="button"
                                        onClick={handleAddEquipment}
                                        className="text-purple-700 font-bold underline cursor-pointer print:hidden no-export"
                                      >
                                        + Add Equipment Line
                                      </button>
                                    </td>
                                  </tr>
                                ) : (
                                  equipments.map((e, index) => {
                                    const itemNum = materials.length + labors.length + logistics.length + index + 1;
                                    const rowTotal = computeEquipmentTotal(e);
                                    return (
                                      <tr key={e.id} className="border-b border-slate-950 hover:bg-purple-50/20 transition group">
                                        <td className="border border-slate-950 p-0.5 text-center font-bold font-mono align-middle relative">
                                          {itemNum}
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveEquipment(e.id)}
                                            title="Delete row"
                                            className="absolute left-0.5 top-1/2 -translate-y-1/2 text-red-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition print:hidden no-export cursor-pointer"
                                          >
                                            <Trash2 className="w-2.5 h-2.5" />
                                          </button>
                                        </td>
                                        <td className="border border-slate-950 p-0.5 font-medium align-middle">
                                          <input
                                            type="text"
                                            value={e.description || ''}
                                            onChange={(ev) => handleUpdateEquipment(e.id, 'description', ev.target.value)}
                                            placeholder="Equipment description"
                                            className="w-full font-sans bg-transparent border-b border-dashed border-slate-300 focus:border-purple-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text font-medium"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">1</td>
                                        <td className="border border-slate-950 p-0.5 text-center align-middle">{e.unit}</td>
                                        <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                                          <input
                                            type="number"
                                            value={e.noOfDays || ''}
                                            onChange={(ev) => handleUpdateEquipment(e.id, 'noOfDays', parseFloat(ev.target.value) || 0)}
                                            className="w-10 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-purple-500 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono align-middle bg-purple-50/20">
                                          <EditableCurrencyCell
                                            value={e.dailyPrice}
                                            onChange={(newRate) => handleUpdateEquipment(e.id, 'dailyPrice', newRate)}
                                            className="w-16 text-right font-mono font-semibold bg-transparent border-b border-dashed border-purple-400 hover:border-purple-600 focus:border-purple-600 focus:bg-white focus:outline-none p-0 text-[7pt] text-slate-900 print:border-none cursor-text"
                                            title="Click to edit daily rate"
                                            pesoColor="text-slate-400"
                                          />
                                        </td>
                                        <td className="border border-slate-950 p-0.5 text-right font-mono font-bold align-middle text-slate-950">
                                          ₱{fmtPeso(rowTotal)}
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                                <tr className="bg-slate-100 font-bold border-t-2 border-slate-950">
                                  <td colSpan={6} className="border border-slate-950 p-0.5 text-right font-extrabold uppercase">
                                    Total Equipment Rental Estimates:
                                  </td>
                                  <td className="border border-slate-950 p-0.5 text-right font-mono font-extrabold text-[7.5pt]">
                                    ₱{fmtPeso(totalEquipmentCost)}
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
  );
  const renderOthers = () => (
    <div className="space-y-0.5">
      <div className="font-bold text-[8pt] uppercase">V. OTHER DIRECT COSTS</div>
      <table className="w-full border-collapse border-2 border-slate-950 text-[7.5pt] font-sans">
        <thead>
          <tr className="bg-slate-100 border-b-2 border-slate-950 text-center font-bold">
            <th className="border border-slate-950 p-0.5 w-8">ITEM</th>
            <th className="border border-slate-950 p-0.5 text-left">DESCRIPTION</th>
            <th className="border border-slate-950 p-0.5 w-14">Qty</th>
            <th className="border border-slate-950 p-0.5 w-14">Unit</th>
            <th className="border border-slate-950 p-0.5 w-24">Unit Cost</th>
            <th className="border border-slate-950 p-0.5 w-28">Total Cost</th>
          </tr>
        </thead>
        <tbody>
          {others.map((o, index) => (
            <tr key={o.id} className="border-b border-slate-950 group">
              <td className="border border-slate-950 p-0.5 text-center font-bold font-mono align-middle relative">
                {materials.length + labors.length + logistics.length + equipments.length + index + 1}
                <button type="button" onClick={() => handleRemoveOther(o.id)} title="Delete row" className="absolute left-0.5 top-1/2 -translate-y-1/2 text-red-400 hover:text-red-600 opacity-0 group-hover:opacity-100 transition print:hidden no-export cursor-pointer">
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </td>
              <td className="border border-slate-950 p-0.5 align-middle">
                <input type="text" value={o.description || ''} onChange={(e) => handleUpdateOther(o.id, 'description', e.target.value)} placeholder="Permit, insurance, tools ..." className="w-full font-sans bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:outline-none p-0 text-[7.5pt] text-slate-900 cursor-text font-medium" />
              </td>
              <td className="border border-slate-950 p-0.5 text-center font-mono align-middle">
                <input type="number" value={o.quantity || ''} onChange={(e) => handleUpdateOther(o.id, 'quantity', parseFloat(e.target.value) || 0)} className="w-12 text-center font-mono bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:outline-none p-0 text-[7.5pt] text-slate-900 cursor-text" />
              </td>
              <td className="border border-slate-950 p-0.5 text-center align-middle">{o.unit}</td>
              <td className="border border-slate-950 p-0.5 text-right font-mono align-middle">
                <EditableCurrencyCell value={o.unitPrice} onChange={(v) => handleUpdateOther(o.id, 'unitPrice', v)} className="w-20 text-right font-mono font-semibold bg-transparent border-b border-dashed border-emerald-400 focus:outline-none p-0 text-[7.5pt] text-slate-900 cursor-text" title="Click to edit unit cost" pesoColor="text-slate-400" />
              </td>
              <td className="border border-slate-950 p-0.5 text-right font-mono font-bold align-middle">₱{fmtPeso(computeOtherTotal(o))}</td>
            </tr>
          ))}
          <tr className="bg-slate-100 font-bold border-t-2 border-slate-950">
            <td colSpan={5} className="border border-slate-950 p-0.5 text-right font-extrabold uppercase">Total Other Direct Costs:</td>
            <td className="border border-slate-950 p-0.5 text-right font-mono font-extrabold">₱{fmtPeso(totalOtherCost)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
  const renderSummary = () => (
                          <div>
                            <div className="border-2 border-slate-950">
                              <div className="bg-slate-100 p-0.5 font-extrabold text-[8pt] uppercase text-center border-b-2 border-slate-950">
                                A. SUMMARY SHEET
                              </div>
                              <table className="w-full border-collapse text-[7.5pt] font-sans">
                                <tbody>
                                  <tr className="border-b border-slate-950">
                                    <td className="p-1 font-bold">Total Materials Cost</td>
                                    <td className="p-1 text-right font-mono font-bold w-44">₱{fmtPeso(totalMaterialsCost)}</td>
                                  </tr>
                                  <tr className="border-b border-slate-950">
                                    <td className="p-1 font-bold">Total Labor Cost</td>
                                    <td className="p-1 text-right font-mono font-bold">₱{fmtPeso(totalLaborCost)}</td>
                                  </tr>
                                  <tr className="border-b border-slate-950">
                                    <td className="p-1 font-bold">Total Logistics and Mobilization</td>
                                    <td className="p-1 text-right font-mono font-bold">₱{fmtPeso(totalLogisticsCost)}</td>
                                  </tr>
                                  <tr className="border-b-2 border-slate-950">
                                    <td className="p-1 font-bold">Total Equipment Rental Cost</td>
                                    <td className="p-1 text-right font-mono font-bold">₱{fmtPeso(totalEquipmentCost)}</td>
                                  </tr>
                                  {others.length > 0 && (
                                    <tr className="border-b border-slate-950">
                                      <td className="p-1 font-bold">Total Other Direct Costs</td>
                                      <td className="p-1 text-right font-mono font-bold">₱{fmtPeso(totalOtherCost)}</td>
                                    </tr>
                                  )}
                                  <tr className="bg-slate-100 font-extrabold text-[8.5pt]">
                                    <td className="p-1.5 uppercase font-black">Total Estimated Project Cost:</td>
                                    <td className="p-1.5 text-right font-mono font-black text-slate-950 text-[9pt]">₱{fmtPeso(totalEstimatedProjectCost)}</td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                          </div>
  );
  const renderClosing = () => (
    <div className="space-y-2">
                          <div className="border-2 border-slate-950 p-2 space-y-1 font-mono text-[7.5pt]">
                            <p>
                              <strong>AMOUNT IN WORDS:</strong>{' '}
                              <span className="font-bold border-b border-slate-950 pb-0.5 uppercase text-[8pt]">
                                {totalBidAmountWords || 'ZERO PESOS ONLY'}
                              </span>
                            </p>
                            <p>
                              <strong>TOTAL BID SECURITY:</strong>{' '}
                              <span className="font-bold uppercase">
                                {bidSecurityType.includes('SECURED') || bidSecurityType.includes('DECLARATION')
                                  ? 'BID SECURING DECLARATION'
                                  : bidSecurityAmount > 0
                                    ? `₱${fmtPeso(bidSecurityAmount)} (${numberToWords(bidSecurityAmount)})`
                                    : '₱0.00'}
                              </span>
                              {(!bidSecurityType.includes('SECURED') && !bidSecurityType.includes('DECLARATION')) && (
                                <span className="print:hidden no-export ml-2 inline-flex items-center gap-1 font-normal text-[6.5pt] text-purple-700 bg-purple-50 px-1 py-0.5 rounded border border-purple-200">
                                  <span>Exact (₱):</span>
                                  <input
                                    type="number"
                                    value={bidSecurityAmount || ''}
                                    onChange={(e) => {
                                      setBidSecurityAmount(parseFloat(e.target.value) || 0);
                                      saveToLocalStorage();
                                    }}
                                    placeholder="0.00"
                                    className="w-24 text-right font-mono font-bold bg-white border border-purple-300 rounded px-1 text-slate-900 text-[7pt] focus:border-purple-600 focus:outline-none"
                                  />
                                </span>
                              )}
                            </p>
                            <p>
                              <strong>FORM OF BID SECURITY:</strong> <span className="font-bold uppercase">{bidSecurityType}</span>
                            </p>
                            <p className="flex items-center gap-1">
                              <strong>SCHEDULE OF COMPLETE DELIVERY:</strong>{' '}
                              <input
                                type="text"
                                value={deliverySchedule || ''}
                                onChange={(e) => {
                                  setDeliverySchedule(e.target.value);
                                  saveToLocalStorage();
                                }}
                                placeholder="e.g. 30 Calendar Days upon receipt of NTP"
                                className="font-mono font-bold uppercase bg-transparent border-b border-dashed border-slate-300 focus:border-blue-500 focus:outline-none text-[7.5pt] w-72 text-slate-900 print:border-none p-0 cursor-text"
                              />
                            </p>

                            {/* Bid Security Selection Buttons (Screen Only - Excluded on Paper/Print) */}
                            <div className={`${exporting ? 'hidden' : 'flex'} flex-wrap items-center gap-1 pt-1.5 border-t border-dashed border-slate-300 print:hidden no-export text-[6.5pt]`}>
                              <span className="text-slate-500 font-bold uppercase">Security Type:</span>
                              <button
                                type="button"
                                onClick={() => handleBidSecurityTypeChange('BID SECURING DECLARATION')}
                                className={`px-2 py-0.5 rounded transition cursor-pointer font-bold ${
                                  bidSecurityType === 'BID SECURING DECLARATION'
                                    ? 'bg-emerald-700 text-white shadow'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                              >
                                Bid Securing Declaration (BSD)
                              </button>
                              <button
                                type="button"
                                onClick={() => handleBidSecurityTypeChange('SURETY BOND')}
                                className={`px-2 py-0.5 rounded transition cursor-pointer font-bold ${
                                  bidSecurityType === 'SURETY BOND'
                                    ? 'bg-purple-700 text-white shadow'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                              >
                                Surety Bond / Insurance (5%)
                              </button>
                              <button
                                type="button"
                                onClick={() => handleBidSecurityTypeChange('CASH OR CASHIER\'S/MANAGER\'S CHECK')}
                                className={`px-2 py-0.5 rounded transition cursor-pointer font-bold ${
                                  bidSecurityType === 'CASH OR CASHIER\'S/MANAGER\'S CHECK'
                                    ? 'bg-blue-700 text-white shadow'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                              >
                                Cash / Manager's Check (2%)
                              </button>
                              <button
                                type="button"
                                onClick={() => handleBidSecurityTypeChange('BANK DRAFT/GUARANTEE OR IRREVOCABLE LETTER OF CREDIT')}
                                className={`px-2 py-0.5 rounded transition cursor-pointer font-bold ${
                                  bidSecurityType === 'BANK DRAFT/GUARANTEE OR IRREVOCABLE LETTER OF CREDIT'
                                    ? 'bg-indigo-700 text-white shadow'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300'
                                }`}
                              >
                                Bank Guarantee (2%)
                              </button>
                            </div>
                          </div>
                          <div className="space-y-1.5 text-[7.5pt] leading-snug">
                            <div className="space-y-0.5 font-bold uppercase text-[7.5pt]">
                              <p>TO THE B.A.C. Chairman/Chairwoman and B.A.C. Members</p>
                              <p>BIDS AND AWARDS COMMITTEE OF {ownerName} — {projectLocation}</p>
                            </div>

                            <p className="text-justify text-[7.5pt]">
                              I offer the aforesaid, hereby certifying under honor that I am a citizen that I, representing <strong className="uppercase">{contractorName}</strong>, that at least 60% of my capital owned by Filipino citizens; that I am engaged in the business of selling the aforesaid materials with a store/warehouse at <strong className="uppercase">{companyAddress}</strong>; that I am an authorized distributor/merchant with <strong>{getRegistrationText()}</strong>.
                            </p>

                            <p className="text-justify text-[7.5pt]">
                              I further certify that the materials, which I offer in this bid, is ready in my supplier's warehouse and ready for delivery within the time required by the government without extension of time to be wasted.
                            </p>
                          </div>
                          <div className="pt-2 flex items-end justify-between text-[7.5pt]">
                            <div className="space-y-0.5">
                              <p className="font-bold">VERY TRULY YOURS,</p>
                              <p className="font-black text-[8.5pt] uppercase text-slate-950 inline-block pb-0.5 mt-2">
                                {signatoryName || ''}
                              </p>
                              <p className="font-bold uppercase text-[7pt]">{signatoryTitle || 'AUTHORIZED REPRESENTATIVE'}</p>
                              <p className="font-extrabold uppercase text-[7.5pt]">{contractorName || ''}</p>
                            </div>
                            <div className="text-right font-mono text-[7pt] text-slate-700">
                              <p>Submission Date:</p>
                              <p className="font-bold text-slate-950">{estimateDate ? new Date(estimateDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : ''} at 11:00 AM</p>
                            </div>
                          </div>
    </div>
  );
  const renderPageFooter = (pageNumber: number, total: number) => (
    <div data-m="footer" className="pt-2 border-t border-slate-300 flex items-center justify-end text-[7.5pt] font-mono text-slate-700">
      <div className="text-right">
        <span className="font-bold font-mono">Page {pageNumber} of {total}</span>
        <p className="text-[7pt] text-slate-500">Statutory Form (L) Detailed Estimates</p>
      </div>
    </div>
  );
  const renderPiece = (piece: FlowPiece, pageNumber: number) => {
    if (piece.kind === 'table') return <React.Fragment key={`t-${piece.from}-${pageNumber}`}>{renderMaterialsPiece(piece.from, piece.to, piece.continued, piece.tail, pageNumber)}</React.Fragment>;
    switch (piece.id) {
      case 'header': return <React.Fragment key="header">{renderHeaderBlock()}</React.Fragment>;
      case 'labor': return <React.Fragment key="labor">{renderLabor()}</React.Fragment>;
      case 'logistics': return <React.Fragment key="logistics">{renderLogistics()}</React.Fragment>;
      case 'equipment': return <React.Fragment key="equipment">{renderEquipment()}</React.Fragment>;
      case 'others': return <React.Fragment key="others">{renderOthers()}</React.Fragment>;
      case 'summary': return <React.Fragment key="summary">{renderSummary()}</React.Fragment>;
      default: return <React.Fragment key="closing">{renderClosing()}</React.Fragment>;
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
      
      {/* LEGAL PORTRAIT 8.5" x 13" PRINT STYLESHEET */}
      <style>{`
        .de-exporting input { border-color: transparent !important; }
        @media print {
          @page {
            size: 8.5in 13in portrait;
            margin: 0mm;
          }
          body {
            background-color: #ffffff !important;
            color: #000000 !important;
          }
          .no-print {
            display: none !important;
          }
          .detailed-estimates-paper {
            box-shadow: none !important;
            border: none !important;
            margin: 0 !important;
            padding: 0.4in !important;
            width: 8.5in !important;
            min-height: 13in !important;
            page-break-after: always !important;
          }
          .detailed-estimates-paper:last-child {
            page-break-after: avoid !important;
          }
        }
      `}</style>

      <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-7xl overflow-hidden shadow-2xl animate-scaleIn my-auto max-h-[96vh] flex flex-col">
        
        {/* Top Header Bar with Prominent Project Selector */}
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-900/95 sticky top-0 z-20 shrink-0 no-print">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
              <Calculator className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white leading-tight flex items-center gap-2">
                <span>(L) Detailed Estimates Form</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-800 font-bold">
                  Statutory Form (L)
                </span>
              </h3>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                Section VI Items Synced 100% Identically. Click any price cell on the page to edit directly.
              </p>
            </div>
          </div>

          {/* PROMINENT PROJECT SELECTOR DROPDOWN */}
          <div className="flex items-center gap-2 bg-slate-950 border border-purple-500/50 rounded-xl px-3 py-1.5 shadow-inner">
            <FolderKanban className="w-4 h-4 text-purple-400 shrink-0" />
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[11px] font-mono font-bold text-slate-300 uppercase">Bidding Project:</span>
            </div>
            <select
              value={selectedOppId}
              onChange={(e) => handleSelectOpportunity(e.target.value)}
              className="bg-transparent text-white font-mono text-xs font-bold focus:outline-none cursor-pointer border-none max-w-xs sm:max-w-md truncate"
            >
              {oppProjects.length === 0 ? (
                <option value="">[{projectRefNo}] {projectName}</option>
              ) : (
                oppProjects.map(p => (
                  <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                    [{p.refNo}] {p.title} ({p.procuringEntity})
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleSaveToVault}
              disabled={isSaving}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 transition shadow-md flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              <span>{isSaving ? 'Saving...' : 'Save & Attach to Vault'}</span>
            </button>

            <button
              onClick={handleExportPdf}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 transition border border-slate-700 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export PDF</span>
            </button>

            <button
              onClick={handlePrint}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 transition border border-slate-700 flex items-center gap-1.5"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Legal</span>
            </button>

            <button onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body & Paper Preview */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 bg-slate-950 space-y-6">

          {/* DYNAMIC LEGAL PORTRAIT (8.5" x 13") MULTI-PAGE PAPER LAYOUT PREVIEW */}
          {(() => {
            const secViTarget = getSectionViTargetAmount();
            const currentTotal = totalLaborCost + totalLogisticsCost + totalEquipmentCost + totalOtherCost;
            const diff = Math.round((secViTarget - currentTotal) * 100) / 100;
            return (
              <div className="no-print bg-amber-50 border border-amber-300 rounded-lg p-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-amber-950 max-w-[8.5in] mx-auto">
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-amber-200 font-extrabold text-[10px] uppercase border border-amber-300">Section VI Target</span>
                  <strong className="text-sm">PHP {fmtPeso(secViTarget)}</strong>
                  <span className="text-slate-600">(labor / services in Section VI)</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="font-bold uppercase text-[10px]">Difference:</span>
                  <strong className={diff < 0 ? 'text-rose-600' : diff === 0 ? 'text-emerald-700' : 'text-blue-700'}>PHP {fmtPeso(diff)}</strong>
                  <span className="font-bold">Current (II-V):</span>
                  <strong>PHP {fmtPeso(currentTotal)}</strong>
                </div>
                <div className="flex items-center gap-1.5">
                  {secViTarget > 0 && (
                    <button type="button" onClick={handleApplySectionViLabor} className="px-2 py-0.5 rounded bg-amber-600 text-white font-bold hover:bg-amber-500 cursor-pointer">Add Section VI labor line</button>
                  )}
                  <button type="button" onClick={handleResetPricesToSectionVi} className="px-2 py-0.5 rounded bg-white border border-amber-400 font-bold hover:bg-amber-100 cursor-pointer">Reset prices to Section VI</button>
                </div>
              </div>
            );
          })()}
          <div id="detailed-estimates-pages-container" className={`space-y-8 flex flex-col items-center ${exporting ? 'de-exporting' : ''}`}>

            {pages.map((pieces, pageIdx) => (
              <div
                key={`de-page-${pageIdx}`}
                className="detailed-estimates-paper single-page-paper portrait w-[8.5in] h-[13in] overflow-hidden bg-white text-slate-950 p-[0.4in] shadow-2xl font-sans text-[8pt] leading-tight flex flex-col justify-between mx-auto border border-slate-300"
                style={{ boxSizing: 'border-box' }}
              >
                <div className="space-y-3">{pieces.map((pc) => renderPiece(pc, pageIdx + 1))}</div>
                {renderPageFooter(pageIdx + 1, pages.length)}
              </div>
            ))}
          </div>
          {/* Off-screen copy of every block: its measured heights drive the page breaks */}
          <div ref={measureRef} aria-hidden="true" className="font-sans text-[8pt] leading-tight text-slate-950 space-y-3" style={{ position: 'absolute', left: '-9999px', top: '0px', width: '739.2px', zIndex: -1, pointerEvents: 'none' }}>
            <div data-m="header">{renderHeaderBlock()}</div>
            <div data-m="mat">{renderMaterialsPiece(0, Math.max(materials.length, 1), false, true, 1)}</div>
            <div data-m="labor">{renderLabor()}</div>
            <div data-m="logistics">{renderLogistics()}</div>
            <div data-m="equipment">{renderEquipment()}</div>
            {others.length > 0 && <div data-m="others">{renderOthers()}</div>}
            <div data-m="summary">{renderSummary()}</div>
            <div data-m="closing">{renderClosing()}</div>
            {renderPageFooter(1, 1)}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-800 flex items-center justify-between bg-slate-900/95 sticky bottom-0 z-10 shrink-0 no-print">
          <div className="text-xs font-mono text-slate-400">
            Total Estimated Project Cost: <span className="text-purple-400 font-bold font-mono text-sm">₱ {fmtPeso(totalEstimatedProjectCost)}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white bg-slate-800 hover:bg-slate-700 transition"
            >
              Cancel
            </button>
            <button
              onClick={handleExportPdf}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 transition border border-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export Legal PDF</span>
            </button>
            <button
              onClick={handleSaveToVault}
              disabled={isSaving}
              className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 shadow-lg transition flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <FileSignature className="w-4 h-4 text-emerald-300" />
              <span>{isSaving ? 'Saving...' : 'Save & Complete Detailed Estimates Form'}</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};

export const DetailedEstimatesModal: React.FC<DetailedEstimatesModalProps> = (props) => (
  <VaultErrorBoundary fallbackTitle="Detailed Estimates Form">
    <DetailedEstimatesModalContent {...props} />
  </VaultErrorBoundary>
);

export default DetailedEstimatesModal;
