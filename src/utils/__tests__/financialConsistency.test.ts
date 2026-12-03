import { describe, it, expect, beforeEach } from 'vitest';
import * as gen from '../systemDocumentPdfGenerator';
import { numberToWords } from '../numberToWords';

async function textOf(uri: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0)), useSystemFonts: true }).promise;
  let out = '';
  for (let n = 1; n <= doc.numPages; n++) out += (await (await doc.getPage(n)).getTextContent()).items.map((i: any) => i.str).join(' ') + ' ';
  return out;
}

const store: Record<string, string> = {};
const ctx = {
  vaultDocs: [], projectTitle: 'P', projectRefNo: 'REF-1', procuringEntity: 'E',
  activeProject: { id: 'opp-1', title: 'P', refNo: 'REF-1' },
  tenant: { id: 't1', companyName: 'Co', address: 'A', authorizedSignatory: { name: 'S', title: 'T' } },
} as any;

// materials 3 x 1,000.10 = 3,000.30 ; labor 2 x 5 x 1,234.57 = 12,345.70 ; logistics 3 x 2,500.10 = 7,500.30 ;
// equipment 2 x 7,000 = 14,000.00 ; other 99.99  -> 36,946.29
const TOTAL = 36946.29;
const FIG = '36,946.29';

beforeEach(() => {
  Object.keys(store).forEach((k) => delete store[k]);
  (globalThis as any).localStorage = {
    getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; }, clear: () => {}, key: () => null, length: 0,
  };
  store['bidocs_detailed_estimates_t1_REF-1'] = JSON.stringify({
    projectRefNo: 'REF-1',
    totalEstimatedProjectCost: 1, // a stale stored total must never win over the rows
    materials: [{ id: 'm1', itemNo: '1', description: 'Core switch', unit: 'Units', quantity: 3, unitPrice: 1000.1 }],
    labors: [{ id: 'l1', itemNo: '2', description: 'Installer', noOfWorkers: 2, unit: 'person', noOfDays: 5, dailyPrice: 1234.57 }],
    logistics: [{ id: 'g1', itemNo: '3', description: 'Van', noOfVehicles: 1, unit: 'Vehicle', noOfDays: 3, dailyRate: 2500.1 }],
    equipments: [{ id: 'e1', itemNo: '4', description: 'Lift', unit: 'Unit', noOfDays: 2, dailyPrice: 7000 }],
    others: [{ id: 'o1', itemNo: '5', description: 'Permit', unit: 'Lot', quantity: 1, unitPrice: 99.99 }],
    noEquipmentNeeded: false,
  });
  // a typed bid amount that conflicts with Form L
  store['bidocs_bidform_goods_t1_REF-1'] = JSON.stringify({ totalBidAmountFigures: '1,250,000.00', totalBidAmountWords: 'WRONG' });
});

describe('financial documents all carry the Form L total', () => {
  it('Bid Form (goods and infra): figures and words equal the Detailed Estimates total', async () => {
    for (const cat of ['GOODS', 'INFRA'] as const) {
      store['bidocs_bidform_infra_t1_REF-1'] = store['bidocs_bidform_goods_t1_REF-1'];
      const t = await textOf(await gen.generateFinancialBidFormPdf(ctx, cat));
      expect(t, cat).toContain(FIG);
      expect(t, cat).toContain(numberToWords(TOTAL));
      expect(t, cat).not.toContain('1,250,000.00');
    }
  });

  it('BOQ lists the materials and summarizes labor / logistics / equipment / other; its total is the Form L total', async () => {
    const t = await textOf(await gen.generateBillOfQuantitiesPdf(ctx));
    expect(t).toContain('Core switch');
    expect(t).toContain('DIRECT LABOR');
    expect(t).toContain('MOBILIZATION');
    expect(t).toContain('SPECIALIZED EQUIPMENT');
    expect(t).toContain('OTHER DIRECT COSTS');
    expect(t).not.toContain('Installer'); // the labor detail stays in Form L
    expect(t).toContain(FIG);
    expect(t).toContain(numberToWords(TOTAL));
  });

  it('Summary of Bid Prices and Price Schedule end at the same total', async () => {
    expect(await textOf(await gen.generateSummaryOfBidPricesPdf(ctx))).toContain(FIG);
    expect(await textOf(await gen.generatePriceSchedulePdf(ctx))).toContain(FIG);
  });

  it('Form L itself prints the same total', async () => {
    expect(await textOf(await gen.generateDetailedEstimatesPdf(ctx))).toContain(FIG);
  });
});
