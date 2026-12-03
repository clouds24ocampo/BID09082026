import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import {
  generateSectionViVectorPdf,
  generateFrameworkAgreementListVectorPdf,
  generateSectionViiVectorPdf,
  SectionViVectorData,
} from '../vectorPdfGenerator';
import {
  isLaborOn,
  buildServicesRecord,
  getServicesCostAmount,
} from '../../components/vault/templates/SectionViScheduleOfRequirements';
import * as gen from '../systemDocumentPdfGenerator';

const require_ = createRequire(import.meta.url);

/** Text of every page, plus its size, read back with pdfjs (what a viewer would show). */
async function readPdf(dataUri: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const pages: { text: string; items: string[]; w: number; h: number }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const tc = await page.getTextContent();
    const items = tc.items.map((i: any) => String(i.str).trim()).filter(Boolean);
    const vp = page.getViewport({ scale: 1 });
    pages.push({ text: items.join(' '), items, w: Math.round(vp.width), h: Math.round(vp.height) });
  }
  return pages;
}

const store: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => { store[k] = v; },
  removeItem: (k: string) => { delete store[k]; },
  clear: () => Object.keys(store).forEach((k) => delete store[k]),
};

const ctx = {
  vaultDocs: [],
  projectTitle: 'Supply and Installation of CCTV',
  projectRefNo: 'PHILGEPS-777',
  procuringEntity: 'DICT Regional Office',
  activeProject: { id: 'p1', title: 'Supply and Installation of CCTV', refNo: 'PHILGEPS-777', procuringEntity: 'DICT', solicitationNo: 'SOL-2026-009', dateTimeSubmitted: '2026-09-08T14:00' },
  tenant: {
    id: 't1', companyName: 'Test Co Corporation', brandCode: 'TC', brandColor: '#0f3580', tin: '000', secDtiRegNo: 'SEC',
    philgepsPlatinumNo: 'P', address: 'Addr', preferredRegime: 'RA_9184', primaryProcurementType: 'GOODS',
    createdAt: '2026-01-01', authorizedSignatory: { name: 'Signer Name', title: 'President', tin: '1' },
  },
} as any;

const LABOR = 'Logistic, Delivery, Labor, Installation (35% of Materials Cost)';
const base: SectionViVectorData = {
  companyName: 'QUANTUM CLOUD CORPORATION',
  projectTitle: 'CCTV',
  projectRefNo: 'PHILGEPS-777',
  solicitationNo: 'SOL-2026-009',
  procuringEntity: 'DICT',
  dateTimeSubmitted: '2026-09-30T09:00',
  items: [
    { id: '1', description: 'Camera', quantity: '2 pcs', unitAmount: '1000.00', total: '2000.00', delivered: '30 days' },
  ],
  totalQuantity: '2 pcs',
  totalMaterials: 2000,
};

describe('Section VI labor toggle', () => {
  const items = base.items;

  it('labor is ON for legacy records (percentage or custom amount) and OFF at 0 / empty', () => {
    expect(isLaborOn(35)).toBe(true);
    expect(isLaborOn(0, 'PHP 5,000.00')).toBe(true);
    expect(isLaborOn(0, '')).toBe(false);
    expect(isLaborOn(0, '   ')).toBe(false);
  });

  it('unchecking Labor stores a zero-cost record that keeps the old values for re-checking', () => {
    const on = buildServicesRecord(items, LABOR, 35, '');
    expect(on.enabled).toBe(true);
    expect(on.computedAmount).toBeCloseTo(700);
    const off = buildServicesRecord(items, LABOR, 0, '', { percentage: 35, customAmount: '' });
    expect(off.enabled).toBe(false);
    expect(off.computedAmount).toBe(0);
    expect(getServicesCostAmount(items, off.percentage, off.customAmount)).toBe(0);
    expect((off as any).prevPercentage).toBe(35);
  });

  it('Section VI PDF prints the labor line only when it is on', async () => {
    const withLabor = await readPdf(await generateSectionViVectorPdf({ ...base, servicesDescription: LABOR, servicesCost: 700, grandTotal: 2700 }));
    const text = withLabor.map((p) => p.text).join(' ');
    expect(text).toContain('Labor, Installation');
    expect(text).toContain('MATERIALS + SERVICES');

    const noLabor = await readPdf(await generateSectionViVectorPdf({ ...base, servicesDescription: undefined, servicesCost: 0, grandTotal: 2000 }));
    const t2 = noLabor.map((p) => p.text).join(' ');
    expect(t2).not.toContain('Labor');
    expect(t2).not.toContain('SERVICES');
    expect(t2).toContain('GRAND TOTAL REQUIREMENTS');
  });

  it('Section VI/FAL never invent a labor row from a leftover description with a 0 amount', async () => {
    for (const fn of [generateSectionViVectorPdf, generateFrameworkAgreementListVectorPdf]) {
      const t = (await readPdf(await fn({ ...base, servicesDescription: LABOR, servicesCost: 0, grandTotal: 2000 }))).map((p) => p.text).join(' ');
      expect(t).not.toContain('Labor');
    }
  });

  it('Section VI, Section VII and the Framework Agreement List all print the solicitation number in the header', async () => {
    const six = await readPdf(await generateSectionViVectorPdf(base));
    const fal = await readPdf(await generateFrameworkAgreementListVectorPdf(base));
    const seven = await readPdf(await generateSectionViiVectorPdf({
      ...base,
      items: [{ id: '1', itemNo: '1', quantity: '2 pcs', specification: 'Camera 4MP', compliance: 'Comply', brandModel: '' }],
    }));
    for (const [name, pdf] of [['VI', six], ['FAL', fal], ['VII', seven]] as const) {
      const text = pdf[0].text;
      expect(text, name).toContain('Solicitation No.:');
      expect(text, name).toContain('SOL-2026-009');
    }
    // Section VII has no labor line at all
    expect(seven.map((p) => p.text).join(' ')).not.toContain('Labor');
  });

  it('system-generated Section VI / VII / FAL headers carry the solicitation number and no labor row', async () => {
    store['bidocs_sec_vi_t1_PHILGEPS-777'] = JSON.stringify(items);
    for (const fn of [gen.generateSectionViRequirementsPdf, gen.generateTechnicalSpecificationsPdf, gen.generateFrameworkAgreementListPdf]) {
      const pages = await readPdf(await fn(ctx));
      expect(pages[0].text).toContain('SOL-2026-009');
      expect(pages.map((p) => p.text).join(' ')).not.toContain('Labor');
    }
  });
});

describe('Contractor\'s List of Major Equipment', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `e${i}`, description: `Equipment ${i + 1}`, modelCapacity: `Model ${i + 1}`, serialNo: `SN-${i + 1}`, status: 'Owned', proofRef: 'OR/CR',
  }));
  const numberCells = (pages: { items: string[] }[]) => pages.flatMap((p) => p.items).filter((s) => /^\d{1,2}$/.test(s));

  it('3 entered rows print exactly 3 numbered rows (no padding to 28)', async () => {
    store['bidocs_equipment_t1_PHILGEPS-777'] = JSON.stringify(rows(3));
    const pages = await readPdf(await gen.generateMajorEquipmentPdf(ctx));
    expect(pages).toHaveLength(1);
    expect(numberCells(pages)).toEqual(['1', '2', '3']);
    expect(pages[0].text).toContain('NOTHING FOLLOWS');
  });

  it('prints the PhilGEPS Ref. No., Solicitation No. and Date & Time of Submission, with the standard columns', async () => {
    store['bidocs_equipment_t1_PHILGEPS-777'] = JSON.stringify(rows(3));
    const text = (await readPdf(await gen.generateMajorEquipmentPdf(ctx)))[0].text;
    expect(text).toContain('PHILGEPS-777');
    expect(text).toContain('SOL-2026-009');
    expect(text).toContain('Date & Time of Submission');
    expect(text).not.toMatch(/PROJECT REF/i);
    for (const col of ['Equipment Name', 'Model /', 'Rated Power', 'Serial No.', 'Ownership', 'Location', 'Condition', 'Proof of Availability']) {
      expect(text).toContain(col);
    }
  });

  it('prints exactly N rows for other counts and paginates long lists with a repeated header', async () => {
    for (const n of [1, 7]) {
      store['bidocs_equipment_t1_PHILGEPS-777'] = JSON.stringify(rows(n));
      const pages = await readPdf(await gen.generateMajorEquipmentPdf(ctx));
      expect(numberCells(pages)).toEqual(Array.from({ length: n }, (_, i) => String(i + 1)));
    }
    store['bidocs_equipment_t1_PHILGEPS-777'] = JSON.stringify(rows(60));
    const many = await readPdf(await gen.generateMajorEquipmentPdf(ctx));
    expect(many.length).toBeGreaterThan(1);
    expect(numberCells(many)).toHaveLength(60);
    many.forEach((p) => expect(p.text).toContain('Equipment Name'));
  });

  it('ends after the last row: signatory block follows the list instead of sitting at the page bottom', async () => {
    store['bidocs_equipment_t1_PHILGEPS-777'] = JSON.stringify(rows(3));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const uri = await gen.generateMajorEquipmentPdf(ctx);
    const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0)), useSystemFonts: true }).promise;
    const tc = await (await doc.getPage(1)).getTextContent();
    const y = (s: string) => (tc.items as any[]).find((i) => String(i.str).includes(s)).transform[5];
    // gap between the "NOTHING FOLLOWS" line and the signatory block is small (< 120pt)
    expect(y('NOTHING FOLLOWS') - y('CERTIFIED CORRECT')).toBeLessThan(120);
  });
});

describe('Key Personnel PDF matches the front-end matrix', () => {
  const col = (id: string, position: string, name: string) => ({
    id, position, name, address: 'Pasay City', dob: '02/24/87', citizenship: 'Filipino', civilStatus: 'Single', yearsExperience: '10',
    education: { elementarySchool: 'Juan Sumulong ES', elementaryYear: '1999', highSchool: 'PNHS', highSchoolYear: '2003', collegeSchool: 'UP Diliman', collegeYear: '2008', postGradSchool: '', postGradYear: '', seminars: 'PMP' },
    prcLicenseNo: '0012345',
  });

  it('prints one landscape sheet per page with the front-end rows, labels and personnel columns', async () => {
    store['bidocs_key_personnel_t1_PHILGEPS-777'] = JSON.stringify([
      { id: 'page-1', cols: [col('c1', 'PROJECT\nMANAGER 1', 'Vin Ocampo'), col('c2', 'PROJECT ENGINEER', 'Ana Cruz')] },
      { id: 'page-2', cols: [col('c3', 'NETWORK TECHNICIAN', 'Ben Reyes')] },
    ]);
    const pages = await readPdf(await gen.generateKeyPersonnelPdf(ctx));
    expect(pages).toHaveLength(2);
    pages.forEach((p) => { expect(p.w).toBe(936); expect(p.h).toBe(612); });
    const t = pages[0].text;
    expect(t).toContain("MINIMUM REQUIRED APPLICANT FIRM'S KEY PERSONNEL PROPOSED TO BE ASSIGNED IN THE PROJECT");
    for (const label of ['Name:', 'Address', 'Date of Birth', 'Citizenship', 'Civil Status', 'Years of', 'Experience', 'Education', 'Elementary', 'Year graduated', 'High School', 'College', 'Post-Graduate', 'Technical Seminars', 'PRC LICENSE', 'Notes: Minimum qualification requirement']) {
      expect(t, label).toContain(label);
    }
    expect(t).toContain('Vin Ocampo');
    expect(t).toContain('Ana Cruz');
    expect(t).toContain('0012345');
    expect(pages[1].text).toContain('Ben Reyes');
  });

  it('still prints older flat person lists (position / name / prcNo / experience) in the same matrix format', async () => {
    store['bidocs_key_personnel_t1_PHILGEPS-777'] = JSON.stringify([
      { position: 'Project Manager', name: 'Engr. Juan', prcNo: 'PRC-1', experience: '12 Years' },
    ]);
    const t = (await readPdf(await gen.generateKeyPersonnelPdf(ctx)))[0].text;
    expect(t).toContain('Engr. Juan');
    expect(t).toContain('PRC-1');
    expect(t).toContain('PRC LICENSE');
  });
});

describe('Bill of Quantities PDF follows the standard PH (DPWH) layout', () => {
  const boq = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `b${i}`, itemNo: String(i + 1), description: `Supply of item ${i + 1}`, unit: 'pcs', quantity: 2, unitPrice: 1000,
  }));

  it('Legal landscape, numbered columns, total, amount in words and a signatory block', async () => {
    store['bidocs_boq_t1_PHILGEPS-777'] = JSON.stringify(boq(4));
    const pages = await readPdf(await gen.generateBillOfQuantitiesPdf(ctx));
    expect(pages).toHaveLength(1);
    expect(pages[0].w).toBe(936);
    expect(pages[0].h).toBe(612);
    const t = pages[0].text;
    for (const s of ['BILL OF QUANTITIES', 'Name of Bidder: TEST CO CORPORATION', 'Project ID No. PHILGEPS-777', 'ITEM', 'DESCRIPTION', 'UNIT', 'QTY', 'UNIT PRICE', 'AMOUNT', '8,000.00', 'Amount in words: EIGHT THOUSAND PESOS ONLY', 'CERTIFIED CORRECT AND SUBMITTED BY']) {
      expect(t, s).toContain(s);
    }
  });

  it('repeats the column header on continuation pages and keeps every row', async () => {
    store['bidocs_boq_t1_PHILGEPS-777'] = JSON.stringify(boq(60));
    const pages = await readPdf(await gen.generateBillOfQuantitiesPdf(ctx));
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((p) => { expect(p.text).toContain('DESCRIPTION'); expect(p.w).toBe(936); });
    const all = pages.map((p) => p.text).join(' ');
    for (const i of [1, 30, 60]) expect(all).toContain(`Supply of item ${i}`);
    expect(pages[pages.length - 1].text).toContain('Amount in words');
    expect(pages[0].text).not.toContain('Amount in words');
  });
});

describe('Financial Bid Form renders cleanly (both categories)', () => {
  it('has ink, Legal portrait and no large blank band', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { createCanvas } = require_('@napi-rs/canvas');
    for (const category of ['GOODS', 'INFRA'] as const) {
      const uri = await gen.generateFinancialBidFormPdf(ctx, category);
      const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(uri.split(',')[1]), (c) => c.charCodeAt(0)), useSystemFonts: true }).promise;
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const vp = page.getViewport({ scale: 0.5 });
        const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
        const g = canvas.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: g as any, viewport: vp, canvas: canvas as any }).promise;
        const { data: px, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
        let run = 0; let maxRun = 0; let ink = 0;
        for (let y = 0; y < height; y++) {
          let rowInk = 0;
          for (let x = Math.floor(width * 0.1); x < Math.floor(width * 0.9); x++) {
            const i = (y * width + x) * 4;
            if (px[i] < 245 || px[i + 1] < 245 || px[i + 2] < 245) rowInk++;
          }
          ink += rowInk;
          if (rowInk === 0) { run++; maxRun = Math.max(maxRun, run); } else run = 0;
        }
        expect(ink, `${category} p${n} blank`).toBeGreaterThan(0);
        expect(maxRun / height, `${category} p${n} blank band`).toBeLessThanOrEqual(0.25);
      }
    }
  });
});
