import { describe, it, expect, beforeEach } from 'vitest';
import {
  loadSectionVi,
  loadDetailedEstimates,
  estimateTotals,
  estimateLumpSums,
  parseCents,
  lineCents,
} from '../projectFinancials';
import { getServicesCostAmount } from '../../components/vault/templates/SectionViScheduleOfRequirements';
import { paginateFlow, type FlowUnit } from '../flowPaginate';

const store: Record<string, string> = {};
beforeEach(() => {
  Object.keys(store).forEach((k) => delete store[k]);
  (globalThis as any).localStorage = {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => Object.keys(store).forEach((k) => delete store[k]),
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  };
});

const items = [
  { id: '1', description: 'Camera', quantity: '4 Units', unitAmount: 'PHP 2,500.00', total: 'PHP 10,000.00', delivered: '30 days' },
  // an item whose name contains "installation" must never be mistaken for the labor line
  { id: '2', description: 'Installation kit', quantity: '1 Lot', unitAmount: 'PHP 50,000.00', total: 'PHP 50,000.00', delivered: '30 days' },
];

describe('Section VI is the single source of labor (Form L "Section VI target")', () => {
  it('reads 560,000.00 exactly, whatever other projects or item names hold', () => {
    store['bidocs_sec_vi_t1_REF-1'] = JSON.stringify(items);
    store['bidocs_sec_vi_services_t1_REF-1'] = JSON.stringify({ description: 'Labor', percentage: 0, customAmount: '560,000.00', computedAmount: 560000, enabled: true });
    // another project's labor (50,000.00) is in storage too: it must never be picked up
    store['bidocs_sec_vi_services_t1_OTHER-9'] = JSON.stringify({ description: 'Labor', percentage: 0, customAmount: '50,000.00', computedAmount: 50000, enabled: true });
    const sv = loadSectionVi({ tenantId: 't1', refNo: 'REF-1' });
    expect(sv.laborOn).toBe(true);
    expect(sv.laborCents).toBe(56000000);
    expect(sv.materialsCents).toBe(6000000);
    expect(sv.grandCents).toBe(62000000);
    // identical to what the Section VI screen computes
    expect(getServicesCostAmount(items as any, 0, '560,000.00')).toBe(560000);
  });

  it('accepts "PHP 560,000.00" / a number typed value and finds the record under the opportunity id too', () => {
    store['bidocs_sec_vi_t1_opp-1'] = JSON.stringify(items);
    store['bidocs_sec_vi_services_t1_opp-1'] = JSON.stringify({ percentage: 0, customAmount: 'PHP 560,000.00', enabled: true });
    expect(loadSectionVi({ tenantId: 't1', refNo: 'REF-1', oppId: 'opp-1' }).laborCents).toBe(56000000);
  });

  it('percentage labor is the percentage of Section VI materials; labor off or no record is zero (never invented)', () => {
    store['bidocs_sec_vi_t1_REF-1'] = JSON.stringify(items);
    store['bidocs_sec_vi_services_t1_REF-1'] = JSON.stringify({ percentage: 35, customAmount: '', enabled: true });
    expect(loadSectionVi({ tenantId: 't1', refNo: 'REF-1' }).laborCents).toBe(2100000); // 35% of 60,000.00
    store['bidocs_sec_vi_services_t1_REF-1'] = JSON.stringify({ percentage: 0, customAmount: '', enabled: false, prevPercentage: 35 });
    expect(loadSectionVi({ tenantId: 't1', refNo: 'REF-1' }).laborCents).toBe(0);
    delete store['bidocs_sec_vi_services_t1_REF-1'];
    expect(loadSectionVi({ tenantId: 't1', refNo: 'REF-1' }).laborOn).toBe(false);
  });
});

describe('Detailed Estimates money is centavo exact', () => {
  it('parses and multiplies without float drift', () => {
    expect(parseCents('PHP 1,234.56')).toBe(123456);
    expect(lineCents(3, 0.1)).toBe(30);
    expect(lineCents(7, 19.99)).toBe(13993);
    const t = estimateTotals({
      materials: [{ id: 'm', itemNo: '1', description: 'x', unit: 'u', quantity: 3, unitPrice: 0.1 }],
      labors: [{ id: 'l', itemNo: '2', description: 'x', noOfWorkers: 3, unit: 'p', noOfDays: 2, dailyPrice: 850.55 }],
      logistics: [{ id: 'g', itemNo: '3', description: 'x', noOfVehicles: 1, unit: 'v', noOfDays: 3, dailyRate: 2500.1 }],
      equipments: [{ id: 'e', itemNo: '4', description: 'x', unit: 'u', noOfDays: 2, dailyPrice: 7000 }],
      others: [{ id: 'o', itemNo: '5', description: 'x', unit: 'lot', quantity: 1, unitPrice: 99.99 }],
      noEquipmentNeeded: false,
    });
    expect(t.materialsCents).toBe(30);
    expect(t.laborCents).toBe(510330);
    expect(t.logisticsCents).toBe(750030);
    expect(t.equipmentCents).toBe(1400000);
    expect(t.totalCents).toBe(30 + 510330 + 750030 + 1400000 + 9999);
    expect(estimateLumpSums(t).map((l) => l.type)).toEqual(['LABOR', 'LOGISTICS', 'EQUIPMENT', 'OTHER']);
  });

  it('loads the saved estimate of this project only, recomputing totals from its rows', () => {
    store['bidocs_detailed_estimates_t1_REF-1'] = JSON.stringify({
      projectRefNo: 'REF-1', totalEstimatedProjectCost: 1,
      materials: [{ id: 'm', itemNo: '1', description: 'x', unit: 'u', quantity: 2, unitPrice: 100.5 }],
      labors: [{ id: 'l', itemNo: '2', description: 'x', noOfWorkers: 1, unit: 'p', noOfDays: 1, dailyPrice: 560000 }],
    });
    store['bidocs_detailed_estimates_t1_REF-2'] = JSON.stringify({ projectRefNo: 'REF-2', totalEstimatedProjectCost: 999 });
    const est = loadDetailedEstimates({ tenantId: 't1', refNo: 'REF-1' });
    expect(est.total).toBe(560201);
    expect(loadDetailedEstimates({ tenantId: 't1', refNo: 'REF-3' }).found).toBe(false);
  });
});

describe('paginateFlow', () => {
  const rows = (n: number, h = 30): FlowUnit[] => Array.from({ length: n }, (_, index) => ({ kind: 'row', table: 't', index, h }));
  it('never exceeds the page, repeats the head, keeps total + signatory with the last rows', () => {
    const units: FlowUnit[] = [{ kind: 'head', table: 't', h: 40 }, ...rows(20), { kind: 'tail', table: 't', h: 30 }, { kind: 'block', id: 'sig', h: 100, keepWithPrev: true }];
    const pages = paginateFlow(units, { capacity: 300, gap: 10 });
    expect(pages.length).toBeGreaterThan(1);
    const tables = pages.flat().filter((p) => p.kind === 'table') as any[];
    expect(tables.reduce((s, p) => s + (p.to - p.from), 0)).toBe(20); // every row once
    tables.slice(1).forEach((p) => expect(p.continued).toBe(true));
    const last = pages[pages.length - 1];
    expect(last.some((p) => p.kind === 'block' && p.id === 'sig')).toBe(true);
    expect(last.some((p) => p.kind === 'table' && p.tail)).toBe(true); // signatory is with the final rows, not alone
  });
});
