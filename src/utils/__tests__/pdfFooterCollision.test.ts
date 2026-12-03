import { describe, it, expect, beforeAll } from 'vitest';
import * as gen from '../systemDocumentPdfGenerator';

/**
 * Paginated tables must leave room for their closing block (totals / certification) above the signatory footer:
 * on a page whose last row ends near the bottom, no two text runs may overlap.
 */
const store: Record<string, string> = {};
const ctx = {
  vaultDocs: [], projectTitle: 'Test Project', projectRefNo: 'REF-1', procuringEntity: 'Test Entity',
  activeProject: { id: 'p1', title: 'Test Project', refNo: 'REF-1' },
  tenant: {
    id: 't1', companyName: 'Test Co', brandCode: 'TC', brandColor: '#0f3580', tin: '000', secDtiRegNo: 'SEC',
    philgepsPlatinumNo: 'P', address: 'Addr', preferredRegime: 'RA_9184', primaryProcurementType: 'GOODS', createdAt: '2026-01-01',
    authorizedSignatory: { name: 'Signer', title: 'President', tin: '1' },
  },
} as any;

const rows = (n: number, f: (i: number) => object) => JSON.stringify(Array.from({ length: n }, (_, i) => f(i)));

async function overlaps(uri: string): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const out: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    const it = (tc.items as any[]).filter((t) => t.str.trim()).map((t) => ({ s: t.str, x0: t.transform[4], x1: t.transform[4] + t.width, y0: t.transform[5], y1: t.transform[5] + Math.abs(t.transform[3]) }));
    for (let a = 0; a < it.length; a++) for (let b = a + 1; b < it.length; b++) {
      const ox = Math.min(it[a].x1, it[b].x1) - Math.max(it[a].x0, it[b].x0);
      const oy = Math.min(it[a].y1, it[b].y1) - Math.max(it[a].y0, it[b].y0);
      if (ox > 2 && oy > 0.35 * Math.min(it[a].y1 - it[a].y0, it[b].y1 - it[b].y0)) out.push(`p${n}: "${it[a].s.slice(0, 30)}" x "${it[b].s.slice(0, 30)}"`);
    }
  }
  return out;
}

describe('closing block never collides with the footer', () => {
  beforeAll(() => {
    (globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: () => undefined, removeItem: () => undefined };
  });

  const cases: [string, string, (i: number) => object, (c: any) => Promise<string>][] = [
    ['bidocs_ongoing', 'ongoing', (i) => ({ projectName: `Project ${i + 1}`, ownerName: 'Owner', natureOfWork: 'Work', amountAward: '1000000', accomplishmentActual: 10 }), gen.generateOngoingContractsPdf],
    ['bidocs_slcc', 'slcc', (i) => ({ projectName: `Project ${i + 1}`, ownerName: 'Owner', natureOfWork: 'Work' }), gen.generateSlccStatementPdf],
    ['bidocs_sec_vi', 'secvi', (i) => ({ description: `Item ${i + 1} supply and delivery with accessories and testing`, quantity: '2 Pcs', unitAmount: '15,000.00', delivered: '30 Calendar Days upon receipt of NTP' }), gen.generateSectionViRequirementsPdf],
    ['bidocs_tech_specs', 'tech', (i) => ({ itemNo: `Item ${i + 1}`, specification: 'Rack server with redundant power and 5-year warranty', quantity: '2', brandModel: 'Any equivalent' }), gen.generateTechnicalSpecificationsPdf],
    ['bidocs_boq', 'boq', (i) => ({ itemNo: `${i + 1}`, description: `Supply and install item ${i + 1}`, unit: 'Set', quantity: 2, unitPrice: 1000 }), gen.generateBillOfQuantitiesPdf],
  ];

  for (const [prefix, label, make, run] of cases) {
    it(`${label}: no overlapping text for any row count around a page boundary`, async () => {
      const bad: string[] = [];
      for (const n of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22]) {
        store[`${prefix}_t1_REF-1`] = rows(n, make);
        for (const o of await overlaps(await run(ctx))) bad.push(`n=${n} ${o}`);
      }
      expect(bad).toEqual([]);
    }, 120_000);
  }
});
