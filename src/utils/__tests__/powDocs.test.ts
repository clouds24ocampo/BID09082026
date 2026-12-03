import { describe, it, expect } from 'vitest';
import {
  allocateDiscount,
  computeRowPricing,
  discountAmountFor,
  normalizeDiscount,
  normalizeExcluded,
  resolveRates,
  roundCentavos,
  summarizePricing,
  type PricingOptions,
} from '../powPricing';
import {
  computePowRecordTotals,
  computeSimpleTotals,
  createBlankSimpleDoc,
  lineAmount,
  normalizeSimpleDoc,
  powFileName,
  resolveAbc,
  simpleDocFromPowRecord,
  simpleDocFromSimple,
  type SimpleDocData,
} from '../powDocs';
import {
  createBlankPow,
  createSimpleDocFromSource,
  deleteSavedPow,
  duplicateSavedPow,
  findPowByTrackingNumber,
  generateAutoRefNo,
  linkPowToProject,
  listPowsLinkedToProject,
  listSavedPows,
  listUnlinkedPows,
  manilaStamp,
  readSavedPow,
  softDeleteSavedPow,
  unlinkPowFromProject,
  type StorageLike,
} from '../powRegistry';

const mem = (): StorageLike => {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key: (i) => Array.from(data.keys())[i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
};

const sampleRecord = (over: Record<string, unknown> = {}) => ({
  docMode: 'POW',
  ratesVersion: 2,
  projectTitle: 'Road Works',
  projectRefNo: 'DPW-20261120-0900',
  procuringEntity: 'DPWH',
  projectLocation: 'Quezon City',
  trackingNumber: '2026-11-20-0900-AB12',
  taxType: 'VATABLE',
  projectTaxCategory: 'INFRA',
  mcitOn: false,
  items: [
    { id: 'a', itemNo: '1', description: 'Gravel', quantity: 10, unit: 'cu.m.', materialCost: 100000, ocmAuto: true },
    { id: 'b', itemNo: '2', description: 'Cement', quantity: 5, unit: 'bags', materialCost: 50000, ocmAuto: true },
  ],
  ...over,
});

describe('reference no. (item 12)', () => {
  const d = new Date('2026-11-20T06:32:00Z'); // 14:32 in Manila
  it('uses the first 3 (or 6) letters of the procuring entity + Manila date and time', () => {
    expect(generateAutoRefNo('ABC Corporation', d, 'POW')).toBe('ABC-20261120-1432');
    expect(generateAutoRefNo('Department of Public Works', d, 'POW', 6)).toBe('DEPART-20261120-1432');
    expect(generateAutoRefNo('Dept. of Works', d, 'QUOTATION', 3)).toBe('DEP-20261120-1432');
  });
  it('ignores spaces and symbols; falls back to a type prefix while the name is empty', () => {
    expect(generateAutoRefNo('  (x) y-z 9', d, 'POW')).toBe('XYZ-20261120-1432');
    expect(generateAutoRefNo('', d, 'POW')).toBe('POW-20261120-1432');
    expect(generateAutoRefNo('', d, 'QUOTATION')).toBe('QUOT-20261120-1432');
    expect(generateAutoRefNo('', d, 'INVOICE')).toBe('INV-20261120-1432');
    expect(generateAutoRefNo('', d, 'DELIVERY_RECEIPT')).toBe('DR-20261120-1432');
  });
  it('uses Asia/Manila even when UTC is still the previous day', () => {
    const late = new Date('2026-11-19T17:05:00Z'); // 01:05 on the 20th in Manila
    expect(manilaStamp(late)).toMatchObject({ date: '20261120', time: '0105', isoDate: '2026-11-20' });
  });
});

describe('file names (item 13)', () => {
  it('<ref>_Program_of_Work.pdf and friends, safe characters only', () => {
    expect(powFileName('ABC-20261120-1432', 'POW', 'pdf')).toBe('ABC-20261120-1432_Program_of_Work.pdf');
    expect(powFileName('ABC-20261120-1432', 'QUOTATION', 'pdf')).toBe('ABC-20261120-1432_Project_Quotation.pdf');
    expect(powFileName('ABC-20261120-1432', 'INVOICE', 'pdf')).toBe('ABC-20261120-1432_Sales_Invoice.pdf');
    expect(powFileName('ABC-20261120-1432', 'DELIVERY_RECEIPT', 'doc')).toBe('ABC-20261120-1432_Delivery_Receipt.doc');
    expect(powFileName('A/B: "C" <1>', 'POW', 'doc')).toBe('A_B_C_1_Program_of_Work.doc');
    expect(powFileName('', 'POW', 'pdf', '2026-11-20-1432-X')).toBe('2026-11-20-1432-X_Program_of_Work.pdf');
  });
});

describe('ABC toggle (item 11)', () => {
  it('"Use POW total" follows the total; "Manual" keeps the typed amount; both centavo-exact', () => {
    expect(resolveAbc('pow', 5_000_000, 1234567.895)).toBe(1234567.9);
    expect(resolveAbc('manual', 5_000_000.005, 1234567.89)).toBe(5000000.01);
    expect(resolveAbc('manual', -5, 100)).toBe(0);
    expect(resolveAbc('pow', 0, NaN)).toBe(0);
  });
});

describe('discount + tax exclusion on a POW (item 7)', () => {
  const opts: PricingOptions = { vatable: true, mcitOn: false };
  const rates = resolveRates({ ocmAuto: true }, 'GOODS', 12);

  it('percent / amount discount is exact and capped', () => {
    expect(discountAmountFor(1000, { type: 'percent', value: 10 })).toBe(100);
    expect(discountAmountFor(1000, { type: 'amount', value: 2500 })).toBe(1000);
    expect(discountAmountFor(0.01, { type: 'percent', value: 50 })).toBe(0.01); // 0.005 half-up
    expect(discountAmountFor(1000, { type: 'percent', value: 150 })).toBe(1000);
    expect(normalizeDiscount({ type: 'x', value: -5 })).toEqual({ type: 'percent', value: 0 });
  });

  it('shares add up to the discount to the centavo, whatever the split', () => {
    const vals = [333.33, 333.33, 333.34, 0.01, 12345.67];
    const a = allocateDiscount(vals, { type: 'amount', value: 1000.01 });
    expect(roundCentavos(a.shares.reduce((x, y) => x + y, 0))).toBe(1000.01);
    expect(a.discount).toBe(1000.01);
    a.net.forEach((n) => expect(n).toBeGreaterThanOrEqual(0));
    expect(roundCentavos(a.net.reduce((x, y) => x + y, 0))).toBe(roundCentavos(vals.reduce((x, y) => x + y, 0) - 1000.01));
  });

  it('rows with a manual unit price take no share of the discount', () => {
    const a = allocateDiscount([100, 100], { type: 'percent', value: 10 }, [false, true]);
    expect(a.net).toEqual([90, 100]);
    expect(a.discount).toBe(10);
  });

  it('discount reduces the direct cost BEFORE taxes (taxes are recomputed on the net)', () => {
    const gross = computeRowPricing({ materialCost: 100000, quantity: 1, rates }, opts);
    const net = computeRowPricing({ materialCost: 90000, quantity: 1, rates }, opts);
    expect(net.totalCost).toBeLessThan(gross.totalCost);
    // linear model: 10% off the base takes ~10% off the total (rounding only)
    expect(Math.abs(net.totalCost - gross.totalCost * 0.9)).toBeLessThan(0.1);
  });

  it('excluded lines are really removed from the row, the summary and the grand total', () => {
    const full = computeRowPricing({ materialCost: 100000, quantity: 1, rates }, opts);
    const noOcm = computeRowPricing({ materialCost: 100000, quantity: 1, rates }, { ...opts, excluded: ['ocm', 'retention'] });
    expect(noOcm.ocmCost).toBe(0);
    expect(noOcm.retentionCost).toBe(0);
    expect(noOcm.wTaxCost).toBe(full.wTaxCost);
    expect(noOcm.totalCost).toBeLessThan(full.totalCost);

    const o2: PricingOptions = { ...opts, excluded: ['ocm', 'wTax', 'ewTax'] };
    const res = computeRowPricing({ materialCost: 100000, quantity: 2, rates }, o2);
    const s = summarizePricing([{ materialCost: 100000, rates, result: res }], o2);
    expect(s.lines.map((l) => l.key)).not.toContain('ocm');
    expect(s.lines.find((l) => l.key === 'taxes')!.pct).toBe('VAT 12%');
    expect(s.grandTotal).toBe(res.totalCost);
  });

  it('custom unit price still solves backwards with exclusions', () => {
    const o2: PricingOptions = { ...opts, excluded: ['ocm'] };
    const r = computeRowPricing({ materialCost: 1000, quantity: 4, rates, customUnitCost: 500 }, o2);
    expect(r.totalCost).toBe(2000);
    expect(r.unitCost).toBe(500);
  });

  it('summary shows gross, the discount and the net material when a discount exists', () => {
    const res = computeRowPricing({ materialCost: 90000, quantity: 1, rates }, opts);
    const s = summarizePricing(
      [{ materialCost: 90000, rates, result: res }],
      opts,
      { gross: 100000, amount: 10000, label: '10%' },
    );
    const keys = s.lines.map((l) => l.key);
    expect(keys.slice(0, 3)).toEqual(['gross', 'discount', 'materials']);
    expect(s.lines[1].amount).toBe(-10000);
    expect(s.lines[2].label).toBe('Net Material Based');
  });

  it('normalizeExcluded keeps only known keys', () => {
    expect(normalizeExcluded(['ocm', 'bogus', 'delivery'])).toEqual(['ocm', 'delivery']);
    expect(normalizeExcluded('x')).toEqual([]);
  });
});

describe('POW record totals (same math the editor uses)', () => {
  it('matches a hand-built computation, with discount and exclusions applied before tax', () => {
    const rec = sampleRecord({ discount: { type: 'percent', value: 10 }, excludedTaxes: ['retention'] });
    const t = computePowRecordTotals(rec);
    const alloc = allocateDiscount([100000, 50000], { type: 'percent', value: 10 });
    expect(alloc.net).toEqual([90000, 45000]);
    const opts: PricingOptions = { vatable: true, mcitOn: false, excluded: ['retention'] };
    const rates = resolveRates({ ocmAuto: true }, 'INFRA', 12, 2);
    const hand = alloc.net.map((m, i) => computeRowPricing({ materialCost: m, quantity: i === 0 ? 10 : 5, rates }, opts).totalCost);
    expect(t.rows.map((r) => r.totalCost)).toEqual(hand);
    expect(t.grandTotal).toBe(roundCentavos(hand[0] + hand[1]));
    expect(t.discount).toBe(15000);
  });
  it('adds the labor line', () => {
    const t = computePowRecordTotals(sampleRecord({ labor: { description: 'Install', mode: 'pct', pct: 10, amount: 0 } }));
    expect(t.labor?.description).toBe('Install');
    expect(t.grandTotal).toBeGreaterThan(t.rows.reduce((a, r) => a + r.totalCost, 0));
  });
});

describe('Invoice / DR totals (item 2 + 3 + 7)', () => {
  const doc = (over: Partial<SimpleDocData> = {}): SimpleDocData => ({
    ...createBlankSimpleDoc('INVOICE', { refNo: 'R', docNo: 'D', trackingNumber: 'T', now: 1, date: '2026-11-20' }),
    lines: [
      { id: '1', itemNo: '1', description: 'A', unit: 'pc', quantity: 3, unitPrice: 100.1 },
      { id: '2', itemNo: '2', description: 'B', unit: 'pc', quantity: 1, unitPrice: 50 },
    ],
    ...over,
  });

  it('VAT-exclusive: VATable sales + 12% VAT = total', () => {
    const t = computeSimpleTotals(doc());
    expect(t.gross).toBe(350.3);
    expect(t.vatableSales).toBe(350.3);
    expect(t.vat).toBe(42.04); // 42.036 -> half-up
    expect(t.total).toBe(392.34);
  });
  it('VAT-inclusive prices: VAT is carved out of the total', () => {
    const t = computeSimpleTotals(doc({ vatInclusive: true }));
    expect(t.total).toBe(350.3);
    expect(t.vatableSales).toBe(312.77);
    expect(t.vat).toBe(37.53);
    expect(roundCentavos(t.vatableSales + t.vat)).toBe(t.total);
  });
  it('the customer asks for a discount before delivery: discount first, then VAT', () => {
    const t = computeSimpleTotals(doc({ discount: { type: 'percent', value: 10 } }));
    expect(t.discount).toBe(35.03);
    expect(t.afterDiscount).toBe(315.27);
    expect(t.vat).toBe(37.83);
    expect(t.total).toBe(353.1);
  });
  it('VAT can be removed; withholding tax is optional', () => {
    const t = computeSimpleTotals(doc({ vatOn: false, ewtOn: true, ewtRate: 2 }));
    expect(t.vat).toBe(0);
    expect(t.total).toBe(350.3);
    expect(t.ewt).toBe(7.01);
    expect(t.netReceivable).toBe(343.29);
  });
  it('an edited amount wins over qty x price; editing qty / price (clearing the override) goes back to qty x price', () => {
    expect(lineAmount({ quantity: 3, unitPrice: 100, amountOverride: 250 })).toBe(250);
    expect(lineAmount({ quantity: 3, unitPrice: 100 })).toBe(300);
  });
});

describe('conversions (item 2 + 3)', () => {
  const base = () => createBlankSimpleDoc('INVOICE', { refNo: 'INV-1', docNo: 'INV-1', trackingNumber: 'T', now: 1, date: '2026-11-20', seller: { sellerName: 'My Co' } });

  it('invoice from a POW copies items at their totals; invoice total equals the POW total; nothing else leaks', () => {
    const rec = sampleRecord({
      approvalStatus: 'APPROVED',
      preparedByName: 'Somebody',
      signatures: { preparedBy: 'data:image/png;base64,AAA' },
      linkedProjectRef: 'PRJ-1',
    });
    const t = computePowRecordTotals(rec);
    const inv = simpleDocFromPowRecord(rec, 'INVOICE', base());
    expect(inv.docMode).toBe('INVOICE');
    expect(inv.lines).toHaveLength(2);
    expect(inv.lines.map((l) => l.description)).toEqual(['Gravel', 'Cement']);
    expect(inv.lines.map((l) => l.quantity)).toEqual([10, 5]);
    expect(computeSimpleTotals(inv).total).toBe(t.grandTotal);
    expect(inv.customerName).toBe('DPWH');
    expect(inv.sellerName).toBe('My Co');
    expect(inv.source).toMatchObject({ type: 'POW', ref: 'DPW-20261120-0900' });
    expect(inv.signatory.signature).toBeUndefined();
    expect(inv.status).toBe('DRAFT');
    expect(inv.vatOn).toBe(true);
    expect(inv.vatInclusive).toBe(true);
    // VAT is stated inside the total, not added again
    const tt = computeSimpleTotals(inv);
    expect(tt.total).toBe(tt.afterDiscount);
  });

  it('quotation items carry the brand / model and the labor line', () => {
    const rec = sampleRecord({
      docMode: 'QUOTATION',
      items: [{ id: 'a', description: 'Laptop', brandModel: 'Dell 5540', quantity: 2, unit: 'units', materialCost: 100000, ocmAuto: true }],
      labor: { description: 'Install', mode: 'amount', pct: 0, amount: 5000 },
    });
    const inv = simpleDocFromPowRecord(rec, 'INVOICE', base());
    expect(inv.lines[0].description).toBe('Laptop (Brand/Model: Dell 5540)');
    expect(inv.lines).toHaveLength(2);
    expect(inv.lines[1].description).toBe('Install');
    expect(inv.source?.type).toBe('QUOTATION');
  });

  it('DR from a POW shows plain amounts (no VAT added on top)', () => {
    const dr = simpleDocFromPowRecord(sampleRecord(), 'DELIVERY_RECEIPT', createBlankSimpleDoc('DELIVERY_RECEIPT', { refNo: 'DR-1', docNo: 'DR-1', trackingNumber: 'T', now: 1, date: '2026-11-20' }));
    expect(dr.docMode).toBe('DELIVERY_RECEIPT');
    expect(dr.vatOn).toBe(false);
    expect(computeSimpleTotals(dr).total).toBe(computePowRecordTotals(sampleRecord()).grandTotal);
  });

  it('DR from an invoice keeps lines + discount (editable), drops payment terms, gets new ids', () => {
    const inv: SimpleDocData = {
      ...base(),
      customerName: 'Juan Dela Cruz',
      terms: 'Net 30',
      lines: [{ id: 'x', itemNo: '1', description: 'Pipe', unit: 'pc', quantity: 4, unitPrice: 25 }],
      discount: { type: 'amount', value: 10 },
      vatOn: true,
    };
    const dr = simpleDocFromSimple(inv, 'DELIVERY_RECEIPT', createBlankSimpleDoc('DELIVERY_RECEIPT', { refNo: 'DR-1', docNo: 'DR-1', trackingNumber: 'T2', now: 2, date: '2026-11-20' }));
    expect(dr.customerName).toBe('Juan Dela Cruz');
    expect(dr.terms).toBe('');
    expect(dr.discount).toEqual({ type: 'amount', value: 10 });
    expect(dr.lines[0].id).not.toBe('x');
    expect(dr.lines[0].quantity).toBe(4);
    expect(dr.trackingNumber).toBe('T2');
    dr.lines[0].quantity = 3; // editing the copy never touches the source
    expect(inv.lines[0].quantity).toBe(4);
    expect(computeSimpleTotals({ ...dr, vatOn: false }).total).toBe(65); // 75 - 10
  });

  it('normalizeSimpleDoc survives junk', () => {
    const b = base();
    expect(normalizeSimpleDoc(null, b)).toBe(b);
    const d = normalizeSimpleDoc({ lines: [{ description: 'x', quantity: -3, unitPrice: 'a' }], status: 'weird', logo: 'javascript:1' }, b);
    expect(d.lines[0].quantity).toBe(0);
    expect(d.status).toBe('DRAFT');
    expect(d.logo).toBe('');
  });
});

describe('registry: blank documents, linking by tracking number, soft delete, duplicates (items 1, 9, 10)', () => {
  const now = new Date('2026-11-20T06:32:00Z');

  it('every type starts blank with a fresh tracking id and an auto ref', () => {
    const s = mem();
    const refs = (['POW', 'QUOTATION', 'INVOICE', 'DELIVERY_RECEIPT'] as const).map((m) => {
      const { scope } = createBlankPow('t', now, s, m);
      const rec = readSavedPow('t', scope, s)!;
      expect(rec.docMode).toBe(m);
      expect(String(rec.trackingNumber)).toMatch(/^2026-11-20-1432-[A-Z0-9]{4}$/);
      expect(JSON.stringify(rec)).not.toMatch(/DPWH|PRJ-2026|Metro Manila|GAA/i);
      if (m === 'INVOICE' || m === 'DELIVERY_RECEIPT') expect(rec.lines).toEqual([]);
      else expect(rec.items).toEqual([]);
      return rec.projectRefNo || rec.refNo;
    });
    expect(refs).toEqual(['POW-20261120-1432', 'QUOT-20261120-1432', 'INV-20261120-1432', 'DR-20261120-1432']);
    expect(listSavedPows('t', s)).toHaveLength(4);
  });

  it('lists unlinked docs, finds one by tracking number and marks it linked to a project ref', () => {
    const s = mem();
    s.setItem('bidocs_pow_t_A', JSON.stringify(sampleRecord({ savedAt: 5 })));
    s.setItem('bidocs_pow_t_B', JSON.stringify(sampleRecord({ trackingNumber: '2026-11-20-1000-ZZZZ', docMode: 'QUOTATION', savedAt: 6 })));
    s.setItem('bidocs_pow_t_C', JSON.stringify({ docMode: 'INVOICE', lines: [], savedAt: 7 }));
    expect(listUnlinkedPows('t', s).map((p) => p.scope).sort()).toEqual(['A', 'B']); // invoices are not linkable
    expect(findPowByTrackingNumber('t', 'pow-2026-11-20-0900-ab12', s)?.scope).toBe('A');
    expect(findPowByTrackingNumber('t', '2026-11-20-0900', s)).toBeNull(); // exact match only
    expect(linkPowToProject('t', 'A', 'PH-12345', now, s)).toBe(true);
    expect(listUnlinkedPows('t', s).map((p) => p.scope)).toEqual(['B']);
    expect(listPowsLinkedToProject('t', 'ph-12345', s).map((p) => p.scope)).toEqual(['A']);
    expect(readSavedPow('t', 'A', s)!.linkedProjectRef).toBe('PH-12345');
    expect(unlinkPowFromProject('t', 'A', s)).toBe(true);
    expect(listUnlinkedPows('t', s)).toHaveLength(2);
    expect(linkPowToProject('t', 'nope', 'X', now, s)).toBe(false);
  });

  it('soft delete hides the document from lists but keeps the record', () => {
    const s = mem();
    const { scope } = createBlankPow('t', now, s, 'POW');
    expect(softDeleteSavedPow('t', scope, now, s)).toBe(true);
    expect(listSavedPows('t', s)).toHaveLength(0);
    expect(listSavedPows('t', s, { includeDeleted: true })).toHaveLength(1);
    expect(readSavedPow('t', scope, s)!.deletedAt).toBeGreaterThan(0);
    expect(findPowByTrackingNumber('t', String(readSavedPow('t', scope, s)!.trackingNumber), s)).toBeNull();
    deleteSavedPow('t', scope, s);
    expect(listSavedPows('t', s, { includeDeleted: true })).toHaveLength(0);
  });

  it('duplicate gets a new tracking id and ref; approvals, link and attachments do not leak', () => {
    const s = mem();
    s.setItem('bidocs_pow_t_A', JSON.stringify(sampleRecord({
      approvalStatus: 'APPROVED', approvedByUserName: 'Boss', linkedProjectRef: 'PRJ-1',
      attachments: [{ id: 'x', name: 'f.pdf', size: 1, uploadedAt: '' }],
    })));
    const dup = duplicateSavedPow('t', 'A', now, s)!;
    const copy = readSavedPow('t', dup.scope, s)!;
    expect(copy.trackingNumber).not.toBe('2026-11-20-0900-AB12');
    expect(copy.projectRefNo).toBe('DPW-20261120-1432');
    expect(copy).toMatchObject({ approvalStatus: 'DRAFT', approvedByUserName: '', linkedProjectRef: '', attachments: [] });
    expect(copy.items).toHaveLength(2);
    expect(readSavedPow('t', 'A', s)!.approvalStatus).toBe('APPROVED');
  });

  it('createSimpleDocFromSource: invoice from POW / from quotation, DR from invoice', () => {
    const s = mem();
    s.setItem('bidocs_pow_t_A', JSON.stringify(sampleRecord()));
    s.setItem('bidocs_pow_t_Q', JSON.stringify(sampleRecord({ docMode: 'QUOTATION', items: [{ id: 'q', description: 'Chair', quantity: 4, unit: 'pcs', materialCost: 2000 }] })));
    const inv = createSimpleDocFromSource('t', 'A', 'INVOICE', now, s, { name: 'My Co', tin: '123' })!;
    const rec = readSavedPow('t', inv.scope, s)!;
    expect(rec.docMode).toBe('INVOICE');
    expect(rec.lines).toHaveLength(2);
    expect(rec.sellerName).toBe('My Co');
    expect(rec.refNo).toBe('INV-20261120-1432');
    expect(rec.source.type).toBe('POW');

    const inv2 = createSimpleDocFromSource('t', 'Q', 'INVOICE', now, s)!;
    expect(readSavedPow('t', inv2.scope, s)!.lines[0].description).toBe('Chair');

    const dr = createSimpleDocFromSource('t', inv.scope, 'DELIVERY_RECEIPT', now, s)!;
    const drRec = readSavedPow('t', dr.scope, s)!;
    expect(drRec.docMode).toBe('DELIVERY_RECEIPT');
    expect(drRec.lines).toHaveLength(2);
    expect(drRec.source.type).toBe('INVOICE');
    expect(createSimpleDocFromSource('t', 'missing', 'INVOICE', now, s)).toBeNull();
  });
});
