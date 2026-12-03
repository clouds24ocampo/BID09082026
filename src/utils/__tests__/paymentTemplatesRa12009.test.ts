import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  applyBillingStatement, compareBsWithFrs, detailedEstimatesToRows, effectiveAmount, parseMoney, readDetailedEstimates, resolveContractAmount,
} from '../paymentAmounts';
import { emptyFrs } from '../paymentFormData';
import { buildActivities, computeCpm, IT_ACTIVITY_SEEDS, parsePredecessors } from '../pertCpm';
import { buildCurve, cumulative, latestSlippage, plannedFromActivities } from '../sCurve';
import { eupRowsAsEquipment, eupUtilizationText } from '../systemDocumentPdfGenerator';
import { PAYMENT_DOC_ROWS } from '../paymentDocsCatalog';

const store: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => { store[k] = v; },
  removeItem: (k: string) => { delete store[k]; },
};
beforeEach(() => Object.keys(store).forEach((k) => delete store[k]));

const T = 't1';
const REF = 'PH-2026-001';
const src = (rel: string) => readFileSync(resolve(__dirname, '../../components/vault/templates', rel), 'utf8');

describe('amount propagation (Bid Form / Form L / project record)', () => {
  it('uses the Detailed Estimates (Form L) total, centavo exact, with words', () => {
    store[`bidocs_detailed_estimates_${T}_${REF}`] = JSON.stringify({
      projectRefNo: REF,
      materials: [{ id: 'm1', itemNo: '1', description: 'Cement', unit: 'bag', quantity: 3, unitPrice: 0.1 }, { id: 'm2', itemNo: '2', description: 'Sand', unit: 'cu.m', quantity: 1, unitPrice: 1234567.2 }],
      labors: [{ id: 'l1', itemNo: '1', description: 'Mason', noOfWorkers: 2, unit: 'pax', noOfDays: 3, dailyPrice: 800.5 }],
    });
    const r = resolveContractAmount(T, REF, 999);
    // 3 x 0.10 + 1,234,567.20 + 2 x 3 x 800.50 = 1,239,370.50
    expect(r.amount).toBe(1239370.5);
    expect(r.source).toBe('detailed_estimates');
    expect(r.words).toMatch(/MILLION/);
    expect(r.words).toMatch(/50\/100/);
  });

  it('falls back to the saved Bid Form total, then the project record, then the ABC', () => {
    store[`bidocs_bidform_infra_${T}_${REF}`] = JSON.stringify({ totalBidAmountFigures: '2,500,000.75', totalBidAmountWords: 'TWO MILLION FIVE HUNDRED THOUSAND PESOS AND 75/100' });
    expect(resolveContractAmount(T, REF)).toMatchObject({ amount: 2500000.75, source: 'bid_form', words: 'TWO MILLION FIVE HUNDRED THOUSAND PESOS AND 75/100' });
    delete store[`bidocs_bidform_infra_${T}_${REF}`];
    store[`bidocs_opportunities_${T}`] = JSON.stringify([{ id: 'o1', philgepsRefNo: REF, title: 'X', contractAmount: 987654.32 }]);
    expect(resolveContractAmount(T, REF)).toMatchObject({ amount: 987654.32, source: 'project_record' });
    delete store[`bidocs_opportunities_${T}`];
    expect(resolveContractAmount(T, REF, 1000)).toMatchObject({ amount: 1000, source: 'abc' });
    expect(resolveContractAmount(T, REF).source).toBe('none');
  });

  it('a manual override is flagged and the original stays visible', () => {
    const resolved = resolveContractAmount(T, REF, 5000);
    const same = effectiveAmount(resolved, 5000);
    expect(same.overridden).toBe(false);
    const changed = effectiveAmount(resolved, 4999.99);
    expect(changed).toMatchObject({ overridden: true, amount: 4999.99, original: 5000 });
  });

  it('parseMoney never drifts', () => {
    expect(parseMoney('PHP 1,234,567.891')).toBe(1234567.89);
    expect(parseMoney('abc')).toBe(0);
  });
});

describe('LMEC rows from Detailed Estimates', () => {
  it('turns labor, materials, equipment and logistics lines into payment rows', () => {
    store[`bidocs_detailed_estimates_${T}_${REF}`] = JSON.stringify({
      materials: [{ id: 'm', itemNo: '1', description: 'Rebar', unit: 'kg', quantity: 100, unitPrice: 50 }],
      labors: [{ id: 'l', itemNo: '1', description: 'Carpenter', noOfWorkers: 2, unit: 'pax', noOfDays: 5, dailyPrice: 700 }],
      equipments: [{ id: 'e', itemNo: '1', description: 'Backhoe', unit: 'day', noOfDays: 3, dailyPrice: 9000 }],
      logistics: [{ id: 'g', itemNo: '1', description: 'Hauling', noOfVehicles: 1, unit: 'truck', noOfDays: 2, dailyRate: 4000 }],
      noEquipmentNeeded: false,
    });
    const rows = detailedEstimatesToRows(readDetailedEstimates(T, REF));
    const by = (c: string) => rows.filter((r) => r.category === c).reduce((a, r) => a + r.amount, 0);
    expect(by('Labor')).toBe(7000);
    expect(by('Materials')).toBe(5000);
    expect(by('Equipment')).toBe(27000 + 8000);
    expect(rows.find((r) => r.category === 'Labor')!.description).toContain('Carpenter');
  });
});

describe('FRS pulls from the Billing Statement', () => {
  it('copies price, net variation orders and current gross so nothing is retyped', () => {
    const rec = { ...emptyFrs(0), previousPayments: [{ id: 'p1', label: 'PP1', amount: 400000 }] };
    const next = applyBillingStatement(rec, { originalContractAmount: 1000000, approvedVariationOrders: 50000, grossAccomplishedThisPeriod: 650000 }, 1000000);
    expect(next.originalPrice).toBe(1000000);
    expect(next.variationOrders).toHaveLength(1);
    expect(next.variationOrders[0].amount).toBe(50000);
    expect(next.finalValueOfWork).toBe(1050000); // previous 400,000 + this billing 650,000
    const deductive = applyBillingStatement(rec, { approvedVariationOrders: -20000, grossAccomplishedThisPeriod: 1 }, 5);
    expect(deductive.deductiveOrders[0].amount).toBe(20000);
  });

  it('flags a deduction mismatch between the two forms', () => {
    const rec = applyBillingStatement(emptyFrs(1000000), { grossAccomplishedThisPeriod: 100000 }, 1000000);
    const cmp = compareBsWithFrs(rec, { grossAccomplishedThisPeriod: 100000, lessRetentionMoney: 1 });
    expect(cmp.find((c) => c.label === 'Retention')!.ok).toBe(false);
    expect(cmp.find((c) => c.label === 'Current gross billing')!.ok).toBe(true);
  });
});

describe('SOTE current status and header (source wording)', () => {
  const sote = src('sote.tsx');
  it('has the requested default status bullets and header fields', () => {
    [
      'All project works have been completed as per contract specifications',
      'Final inspection and acceptance conducted on ____',
      'Certificate of Completion issued',
      'All required documents submitted to the client',
      'Warranty period commenced on ____',
      'Final payment request pending approval',
    ].forEach((t) => expect(sote).toContain(t));
    ['Project Name:', 'PhilGEPS / mGEPS Ref. No.:', 'Procuring Entity:', 'Notice to Proceed Date:', 'Contract Date:', 'NTP Signed (Received) Date:', 'Contract Duration:', 'Location:', 'Contract Amount:']
      .forEach((l) => expect(sote).toContain(l));
  });
  it('leaves the slippage evaluation block as it was', () => {
    expect(sote).toContain('PROGRESS & SLIPPAGE EVALUATION:');
    expect(sote).toContain('const slippagePercent = actualAccomplishmentPercent - plannedAccomplishmentPercent;');
    expect(sote).toContain('(Ahead)');
    expect(sote).toContain('(Behind)');
  });
});

describe('IT / ICT variants', () => {
  it('PERT: the IT template covers procurement to turnover and has a real critical path', () => {
    const text = IT_ACTIVITY_SEEDS.map((s) => s.description).join(' ').toLowerCase();
    ['procurement', 'delivery', 'installation', 'configuration', 'testing', 'uat', 'training', 'turnover'].forEach((w) => expect(text).toContain(w));
    expect(IT_ACTIVITY_SEEDS.reduce((a, s) => a + s.weightPercent, 0)).toBe(100);
    const rows = buildActivities(IT_ACTIVITY_SEEDS, 'it');
    expect(Math.max(...rows.map((r) => r.earlyFinish))).toBe(83);
    const g = rows.find((r) => r.actCode === 'G')!; // training runs parallel to UAT
    expect(g.totalFloat).toBe(2);
    expect(g.isCritical).toBe(false);
    expect(rows.find((r) => r.actCode === 'F')!.isCritical).toBe(true);
  });

  it('CPM engine matches the construction sample (A->B->C... all critical)', () => {
    const acts = [
      { id: '1', actCode: 'A', predecessors: '-', durationDays: 14 },
      { id: '2', actCode: 'B', predecessors: 'A', durationDays: 7 },
      { id: '3', actCode: 'C', predecessors: 'A, B', durationDays: 5 },
    ];
    const r = computeCpm(acts);
    expect(r['3']).toMatchObject({ earlyStart: 22, earlyFinish: 26, totalFloat: 0, isCritical: true });
    expect(parsePredecessors('A; B / C')).toEqual(['A', 'B', 'C']);
  });

  it('MTS has the IT variant fields and keeps the construction table', () => {
    const mts = src('MTS.tsx');
    ['Functional test', 'Burn-in test', 'Network / connectivity test', 'Firmware check', 'Brand / model', 'Serial no.', 'Tester', 'EQUIPMENT / SYSTEM TEST REPORT (INFORMATION TECHNOLOGY)'].forEach((t) => expect(mts).toContain(t));
    expect(mts).toContain('QUALITY CONTROL & MATERIALS TESTING SUMMARY REPORT');
    expect(mts).toContain('Material Description & Source');
  });
});

describe('S-curve math', () => {
  it('spreads activity weights over their days and ends at 100%', () => {
    const planned = plannedFromActivities([{ earlyStart: 1, earlyFinish: 14, weightPercent: 50 }, { earlyStart: 15, earlyFinish: 28, weightPercent: 50 }], 4, 7);
    expect(planned).toEqual([25, 25, 25, 25]);
    // weights not summing to 100 are scaled
    const scaled = plannedFromActivities([{ earlyStart: 1, earlyFinish: 7, weightPercent: 5 }], 2, 7);
    expect(scaled.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 1);
  });

  it('cumulative, variance and latest slippage', () => {
    expect(cumulative([10, 20, null, 5])).toEqual([10, 30, null, 35]);
    const curve = buildCurve([
      { label: 'W1', planned: 20, actual: 15 },
      { label: 'W2', planned: 30, actual: 25 },
      { label: 'W3', planned: 50, actual: null },
    ]);
    expect(curve.map((c) => c.plannedCum)).toEqual([20, 50, 100]);
    expect(curve[1]).toMatchObject({ actualCum: 40, variance: -10 });
    expect(curve[2].actualCum).toBeNull();
    expect(latestSlippage(curve)).toEqual({ period: 'W2', slippage: -10 });
  });

  it('the checklist offers the S-curve template and still accepts an upload', () => {
    const row = PAYMENT_DOC_ROWS.find((r) => r.key === 'c_scurve')!;
    expect(row.source).toEqual({ kind: 'template', type: 'SCURVE' });
    expect(row.altUpload).toEqual({ category: 'FINAL_PAYMENT', slot: 's_curve' });
  });
});

describe('EUP and MPDS sign-offs; EUP typed inputs reach the merged package', () => {
  it('both sheets print Prepared by / Approved by and persist them', () => {
    for (const f of ['EUP.tsx', 'mpds.tsx']) {
      const s = src(f);
      expect(s, f).toContain('<SignoffBlock value={signoffs} />');
      expect(s, f).toContain('signoffs,');
    }
    const shell = src('paymentFormShell.tsx');
    ['Prepared by', 'Approved by', 'Position', 'Date'].forEach((t) => expect(shell).toContain(t));
  });

  it('regression: the monthly utilization typed in the EUP is carried into the printed rows', () => {
    const rows = [{ equipmentName: 'Backhoe', capacityModel: 'CAT 420', plateNumber: 'XYZ 123', condition: 'Good', ownership: 'OWNED', month1: 100, month2: 50, month3: 0, month4: 0, month5: 0, month6: 25 }];
    const out = eupRowsAsEquipment(rows);
    expect(out[0].description).toBe('Backhoe');
    expect(out[0].proofRef).toBe('Utilization M1-M6: 100% / 50% / 0% / 0% / 0% / 25%');
    expect(eupUtilizationText({ month1: 0 })).toBe('');
  });
});

describe('legal wording and citations', () => {
  it('the warranty form cites RA 12009 Sec. 90 / IRR Sec. 90.2, not only RA 9184 Sec. 62', () => {
    const ws = src('WS.tsx');
    expect(ws).toContain('RA 12009 Sec. 90');
    expect(ws).toContain('IRR Sec. 90.2');
    expect(ws).not.toContain('Warranty Security Details (Sec. 62 RA 9184)');
  });
  it('the ABP follows the as-built submission format (quantities, materials certification, approval)', () => {
    const abp = src('ABP.tsx');
    ['Original Contract', 'As-Staked', 'As-Built', 'MATERIALS TESTING CERTIFICATION', 'Approved by (authorized official of the Procuring Entity)'].forEach((t) => expect(abp).toContain(t));
  });
  it('no template invents a form or section number for the SWA', () => {
    expect(src('SWA.tsx')).not.toContain('SALINTUBIG');
  });
});
