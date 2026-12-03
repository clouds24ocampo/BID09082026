/**
 * Single source of truth for a project's money, shared by Section VI / VII / Framework Agreement List,
 * Detailed Estimates (Form L), Bill of Quantities, Summary of Bid Prices, Price Schedule and the Bid Forms,
 * on screen and in every generated PDF.
 *
 *   Section VI (items + labor/services record)  ->  Section VII, Framework Agreement List, "Section VI target" in Form L
 *   Detailed Estimates (rows)                   ->  BOQ, Summary of Bid Prices, Price Schedule, Bid Form total
 *
 * Money is handled in whole centavos so sums never drift (0.1 + 0.2 style errors), and only the project's OWN
 * storage keys are read: no wildcard scans, so another project's labor can never leak in.
 * Storage keys and saved-data shapes are unchanged; new fields are optional.
 */

export const peso = (cents: number): number => cents / 100;

/** First number in a value such as "PHP 560,000.00", "560000", 560000 or "4 Units", in centavos. 0 when none. */
export const parseCents = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100 + Math.sign(value) * 1e-7) : 0;
  const m = /-?\d[\d,]*(?:\.\d+)?|-?\.\d+/.exec(String(value ?? ''));
  if (!m) return 0;
  const n = parseFloat(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100 + Math.sign(n) * 1e-7) : 0;
};

/** Money text to pesos, centavo exact. */
export const parseMoney = (value: unknown): number => peso(parseCents(value));

/** Leading quantity of "4 Units" / "1,000 pcs" (a later number, as in "10 pcs (2 sets)", is ignored). */
export const parseQty = (value: unknown): number => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const m = /^\s*(\d[\d,]*(?:\.\d+)?|\.\d+)/.exec(String(value ?? ''));
  return m ? parseFloat(m[1].replace(/,/g, '')) || 0 : 0;
};

/** quantity x unit price, rounded to the centavo. */
export const lineCents = (qty: unknown, unitPrice: unknown): number =>
  Math.round((Number(qty) || 0) * (typeof unitPrice === 'number' ? unitPrice : parseMoney(unitPrice)) * 100 + 1e-7);

export const formatPeso = (pesos: number): string =>
  pesos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------------------------------------------------------------------------------------------------------------
// Section VI
// ---------------------------------------------------------------------------------------------------------------

export interface ScheduleItemLike {
  id?: string;
  description?: string;
  quantity?: string;
  unitAmount?: string;
  total?: string;
  delivered?: string;
}

/** Amount of one Section VI row in centavos: quantity x unit amount when both are known, else the typed total. */
export const scheduleItemCents = (it: ScheduleItemLike): number => {
  const q = parseQty(it.quantity);
  const u = parseCents(it.unitAmount);
  if (q > 0 && u > 0) return Math.round(q * u);
  return Math.max(0, parseCents(it.total));
};

export const materialsCentsOf = (items: ScheduleItemLike[]): number =>
  (items || []).reduce((s, it) => s + scheduleItemCents(it), 0);

/** Labor/services line is ON when it has a percentage or a custom amount (OFF = removed from table and PDF). */
export const isLaborOn = (percentage: number, customAmount?: string): boolean =>
  (percentage || 0) > 0 || !!(customAmount && customAmount.trim());

/** Labor/services amount in centavos: a typed amount wins, else the percentage of the materials. */
export const servicesCents = (items: ScheduleItemLike[], percentage = 35, customAmount?: string): number => {
  if (customAmount && customAmount.trim()) {
    const c = parseCents(customAmount);
    if (c >= 0 && /\d/.test(customAmount)) return c;
  }
  return Math.round((materialsCentsOf(items) * (percentage || 0)) / 100);
};

export interface ServicesRecord {
  description?: string;
  percentage?: number;
  customAmount?: string;
  computedAmount?: number;
  enabled?: boolean;
}

export interface ProjectIds {
  tenantId?: string;
  refNo?: string;
  oppId?: string;
  /** More ids that may hold this project's data (project id, scope key). */
  extra?: (string | undefined | null)[];
}

const ls = (): Storage | null => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};

const readJson = (key: string): any => {
  try {
    const raw = ls()?.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
};

const idsOf = (p: ProjectIds, order: 'opp-first' | 'ref-first' = 'ref-first'): string[] => {
  const raw = order === 'opp-first' ? [p.oppId, p.refNo, ...(p.extra || [])] : [p.refNo, p.oppId, ...(p.extra || [])];
  return [...new Set(raw.filter((v): v is string => !!v && v !== 'default'))];
};

export interface SectionViSource {
  /** false when this project has no saved Section VI at all. */
  found: boolean;
  items: ScheduleItemLike[];
  services: ServicesRecord | null;
  laborOn: boolean;
  laborDescription: string;
  materialsCents: number;
  laborCents: number;
  grandCents: number;
}

/** Section VI exactly as the Section VI screen shows it, read from this project's own keys only. */
export function loadSectionVi(p: ProjectIds): SectionViSource {
  const tenant = p.tenantId || 'default';
  const ids = idsOf(p);
  let items: ScheduleItemLike[] | null = null;
  for (const id of ids) {
    const v = readJson(`bidocs_sec_vi_${tenant}_${id}`);
    if (Array.isArray(v)) { items = v; break; }
  }
  let services: ServicesRecord | null = null;
  for (const id of ids) {
    const v = readJson(`bidocs_sec_vi_services_${tenant}_${id}`);
    if (v && typeof v === 'object') { services = v; break; }
  }
  const list = items || [];
  const pct = services ? (typeof services.percentage === 'number' ? services.percentage : parseFloat(String(services.percentage ?? '')) || 0) : 0;
  const custom = services?.customAmount ? String(services.customAmount) : '';
  // No saved services record = no labor line: a labor amount is never invented.
  const laborOn = !!services && services.enabled !== false && isLaborOn(pct, custom);
  const laborCents = laborOn ? servicesCents(list, pct, custom) : 0;
  const materialsCents = materialsCentsOf(list);
  return {
    found: items !== null,
    items: list,
    services,
    laborOn: laborOn && laborCents > 0,
    laborDescription: (services?.description || '').trim(),
    materialsCents,
    laborCents: laborOn ? laborCents : 0,
    grandCents: materialsCents + (laborOn ? laborCents : 0),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Detailed Estimates (Form L)
// ---------------------------------------------------------------------------------------------------------------

export interface MaterialEstimateRow {
  id: string;
  itemNo: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
}

export interface LaborEstimateRow {
  id: string;
  itemNo: string;
  description: string;
  noOfWorkers: number;
  unit: string;
  noOfDays: number;
  dailyPrice: number;
}

export interface LogisticsEstimateRow {
  id: string;
  itemNo: string;
  description: string;
  noOfVehicles: number;
  unit: string;
  noOfDays: number;
  dailyRate: number;
}

export interface EquipmentEstimateRow {
  id: string;
  itemNo: string;
  description: string;
  unit: string;
  noOfDays: number;
  dailyPrice: number;
}

/** Any other direct cost (permits, insurance, tools, accommodation ...): quantity x unit cost. */
export interface OtherEstimateRow {
  id: string;
  itemNo: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
}

export interface EstimateRows {
  materials?: MaterialEstimateRow[];
  labors?: LaborEstimateRow[];
  logistics?: LogisticsEstimateRow[];
  equipments?: EquipmentEstimateRow[];
  others?: OtherEstimateRow[];
  noEquipmentNeeded?: boolean;
}

export const materialCents = (m: Pick<MaterialEstimateRow, 'quantity' | 'unitPrice'>): number => lineCents(m.quantity, m.unitPrice);
export const laborCentsOf = (l: LaborEstimateRow): number =>
  Math.round((Number(l.noOfWorkers) || 0) * (Number(l.noOfDays) || 0) * (Number(l.dailyPrice) || 0) * 100 + 1e-7);
export const logisticsCentsOf = (l: LogisticsEstimateRow): number =>
  Math.round((Number(l.noOfVehicles) || 0) * (Number(l.noOfDays) || 0) * (Number(l.dailyRate) || 0) * 100 + 1e-7);
export const equipmentCentsOf = (e: EquipmentEstimateRow): number =>
  Math.round((Number(e.noOfDays) || 0) * (Number(e.dailyPrice) || 0) * 100 + 1e-7);
export const otherCentsOf = (o: OtherEstimateRow): number => lineCents(o.quantity, o.unitPrice);

const sum = <T,>(rows: T[] | undefined, f: (r: T) => number) => (rows || []).reduce((s, r) => s + f(r), 0);

export interface EstimateTotals {
  materialsCents: number;
  laborCents: number;
  logisticsCents: number;
  equipmentCents: number;
  otherCents: number;
  totalCents: number;
}

/** Totals of the Detailed Estimates rows, in centavos. The grand total is exactly the sum of the part totals. */
export function estimateTotals(r: EstimateRows): EstimateTotals {
  const materialsCents = sum(r.materials, materialCents);
  const laborCents = sum(r.labors, laborCentsOf);
  const logisticsCents = sum(r.logistics, logisticsCentsOf);
  const equipmentCents = r.noEquipmentNeeded ? 0 : sum(r.equipments, equipmentCentsOf);
  const otherCents = sum(r.others, otherCentsOf);
  return { materialsCents, laborCents, logisticsCents, equipmentCents, otherCents, totalCents: materialsCents + laborCents + logisticsCents + equipmentCents + otherCents };
}

export interface DetailedEstimatesSource extends EstimateRows {
  found: boolean;
  /** Raw saved payload (header fields, bid security ...). */
  raw: any;
  totals: EstimateTotals;
  /** Total in pesos, exactly the Form L "Total Estimated Project Cost". */
  total: number;
}

const toNum = (v: unknown) => (typeof v === 'number' ? v : parseMoney(v));

/**
 * Detailed Estimates saved for THIS project. Totals are recomputed from the saved rows; payloads that carry only
 * totals (older saves) fall back to those totals.
 */
export function loadDetailedEstimates(p: ProjectIds): DetailedEstimatesSource {
  const tenant = p.tenantId || 'default';
  const ids = idsOf(p);
  const keys = [...ids.map((id) => `bidocs_detailed_estimates_${tenant}_${id}`), ...ids.map((id) => `bidocs_detailed_estimates_${id}`)];
  for (const key of keys) {
    const raw = readJson(key);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    // a payload that names another project is not this project's
    if (p.refNo && raw.projectRefNo && raw.projectRefNo !== p.refNo && raw.projectRefNo !== p.oppId) continue;
    const arr = <T,>(v: unknown): T[] | undefined => (Array.isArray(v) ? (v as T[]) : undefined);
    const rows: EstimateRows = {
      materials: arr<MaterialEstimateRow>(raw.materials),
      labors: arr<LaborEstimateRow>(raw.labors),
      logistics: arr<LogisticsEstimateRow>(raw.logistics),
      equipments: arr<EquipmentEstimateRow>(raw.equipments),
      others: arr<OtherEstimateRow>(raw.others),
      noEquipmentNeeded: typeof raw.noEquipmentNeeded === 'boolean' ? raw.noEquipmentNeeded : (arr(raw.equipments) || []).length === 0,
    };
    const t = estimateTotals(rows);
    const hasRows = !!(rows.materials?.length || rows.labors?.length || rows.logistics?.length || rows.equipments?.length || rows.others?.length);
    const totals: EstimateTotals = hasRows
      ? t
      : (() => {
          const m = parseCents(raw.totalMaterialsCost ?? raw.totalMaterials);
          const l = parseCents(raw.totalLaborCost ?? raw.totalLabor);
          const lg = parseCents(raw.totalLogisticsCost);
          const e = parseCents(raw.totalEquipmentCost ?? raw.totalEquipment);
          const o = parseCents(raw.totalOtherCost);
          const stored = parseCents(raw.totalEstimatedProjectCost ?? raw.totalBidAmountFigures);
          const parts = m + l + lg + e + o;
          return { materialsCents: m, laborCents: l, logisticsCents: lg, equipmentCents: e, otherCents: o, totalCents: parts > 0 ? parts : stored };
        })();
    return { found: true, raw, ...rows, totals, total: peso(totals.totalCents) };
  }
  const empty = estimateTotals({});
  return { found: false, raw: null, totals: empty, total: 0 };
}

export interface LumpSum {
  type: 'LABOR' | 'LOGISTICS' | 'EQUIPMENT' | 'OTHER';
  label: string;
  /** Pesos, centavo exact. */
  amount: number;
}

/**
 * Labor, logistics, equipment and other direct costs as lump-sum lines (what BOQ / Summary of Bid Prices /
 * Price Schedule list instead of the Form L detail). Zero amounts are left out.
 */
export function estimateLumpSums(t: EstimateTotals): LumpSum[] {
  const out: LumpSum[] = [
    { type: 'LABOR', label: 'DIRECT LABOR & TECHNICAL PERSONNEL SERVICES (Installation, Assembly, Testing & Commissioning from Form L Detailed Estimates)', amount: peso(t.laborCents) },
    { type: 'LOGISTICS', label: 'MOBILIZATION, HAULING & TRANSPORTATION LOGISTICS (Freight, Site Delivery & Handling from Form L Detailed Estimates)', amount: peso(t.logisticsCents) },
    { type: 'EQUIPMENT', label: 'SPECIALIZED EQUIPMENT RENTAL & MACHINERY UTILIZATION (Tools, Lifting & Rigging Operations from Form L Detailed Estimates)', amount: peso(t.equipmentCents) },
    { type: 'OTHER', label: 'OTHER DIRECT COSTS (Permits, Insurance, Tools & Miscellaneous Items from Form L Detailed Estimates)', amount: peso(t.otherCents) },
  ];
  return out.filter((l) => l.amount > 0);
}
