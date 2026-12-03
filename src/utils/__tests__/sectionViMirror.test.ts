import { describe, it, expect, beforeEach } from 'vitest';
import * as gen from '../systemDocumentPdfGenerator';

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

beforeEach(() => {
  Object.keys(store).forEach((k) => delete store[k]);
  (globalThis as any).localStorage = {
    getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; }, clear: () => {}, key: () => null, length: 0,
  };
  store['bidocs_sec_vi_t1_REF-1'] = JSON.stringify([
    { id: '1', description: 'Core switch 48-port', quantity: '2 Units', unitAmount: 'PHP 10,000.00', total: '', delivered: '30 days' },
  ]);
  store['bidocs_sec_vi_services_t1_REF-1'] = JSON.stringify({ description: 'Labor and installation services', percentage: 0, customAmount: '560,000.00', enabled: true });
  // stale, separately edited copies must never win over Section VI
  store['bidocs_fal_t1_REF-1'] = JSON.stringify([{ id: 'x', description: 'STALE FAL ITEM', quantity: '9 Units', unitAmount: '1.00', total: '9.00' }]);
  store['bidocs_tech_specs_t1_REF-1'] = JSON.stringify([{ id: '1', specification: 'STALE SPEC', quantity: '9 Units', compliance: 'Comply', brandModel: 'Cisco' }]);
});

describe('Section VII and the Framework Agreement List mirror Section VI (generated PDFs)', () => {
  it('Section VI, FAL and VII print the same items, quantity and the same labor row', async () => {
    const six = await textOf(await gen.generateSectionViRequirementsPdf(ctx));
    const fal = await textOf(await gen.generateFrameworkAgreementListPdf(ctx));
    const seven = await textOf(await gen.generateTechnicalSpecificationsPdf(ctx));
    for (const [name, t] of [['VI', six], ['FAL', fal], ['VII', seven]] as const) {
      expect(t, name).toContain('Core switch 48-port');
      expect(t, name).toContain('Labor and installation services');
      expect(t, name).not.toContain('STALE');
    }
    for (const t of [six, fal]) {
      expect(t).toContain('20,000.00'); // 2 x 10,000.00
      expect(t).toContain('560,000.00'); // labor, identical in both
    }
    expect(six).toContain('580,000.00'); // materials + labor
    expect(seven).toContain('Cisco'); // Section VII's own column is kept
  });

  it('no labor row when Section VI has labor off', async () => {
    store['bidocs_sec_vi_services_t1_REF-1'] = JSON.stringify({ percentage: 0, customAmount: '', enabled: false });
    for (const fn of [gen.generateSectionViRequirementsPdf, gen.generateFrameworkAgreementListPdf, gen.generateTechnicalSpecificationsPdf]) {
      expect(await textOf(await fn(ctx))).not.toContain('Labor and installation');
    }
  });
});
