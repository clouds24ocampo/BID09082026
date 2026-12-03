import { describe, it, expect, beforeEach } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import * as gen from '../systemDocumentPdfGenerator';
import { resolveSavedTemplatePdf, savedTemplateKind } from '../savedTemplateAttachment';
import { savePdfData } from '../vaultIndexedDB';

/** What the merged package shows for Key Personnel / Equipment / Org Chart must be what the user entered. */

const store: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in store ? store[k] : null),
  setItem: (k: string, v: string) => { store[k] = v; },
  removeItem: (k: string) => { delete store[k]; },
  clear: () => Object.keys(store).forEach((k) => delete store[k]),
};

async function readPdf(dataUri: string) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const tc = await (await doc.getPage(n)).getTextContent();
    pages.push(tc.items.map((i: any) => String(i.str).trim()).filter(Boolean).join(' '));
  }
  return pages;
}

const REF = 'PH-2026/001';
const OPP_ID = 'opp-1777000000';
const tenant = {
  id: 't1', companyName: 'Test Co Corporation', brandCode: 'TC', brandColor: '#0f3580', tin: '000', secDtiRegNo: 'SEC',
  philgepsPlatinumNo: 'P', address: 'Addr', preferredRegime: 'RA_9184', primaryProcurementType: 'GOODS', createdAt: '2026-01-01',
  authorizedSignatory: { name: 'Signer Name', title: 'President', tin: '1' },
} as any;
// The bid package passes the project without its opportunity id in some paths: only the reference number is known.
const ctx = { tenant, projectRefNo: REF, projectTitle: 'Road Widening', vaultDocs: [] } as any;

const col = (id: string, name: string, extra: any = {}) => ({
  id, position: 'PROJECT\nMANAGER', name, address: 'Pasay City', dob: '02/24/87', citizenship: 'Filipino', civilStatus: 'Single',
  yearsExperience: '10',
  education: { elementarySchool: 'Juan Sumulong ES', elementaryYear: '1999', highSchool: 'Arellano HS', highSchoolYear: '2004', collegeSchool: 'Mapua Manila', collegeYear: '2008', postGradSchool: '', postGradYear: '', seminars: 'OSH 40hrs' },
  prcLicenseNo: 'PRC-77123', ...extra,
});

const resumePdf = async (pages: number) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([612, 936]).drawText(`RESUME PAGE ${i + 1}`, { x: 50, y: 800, size: 20 });
  return `data:application/pdf;base64,${await d.saveAsBase64()}`;
};

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  store['bidocs_opportunities_t1'] = JSON.stringify([{ id: OPP_ID, philgepsRefNo: REF, title: 'Road Widening', procuringEntity: 'DPWH' }]);
});

describe('Key Personnel in the merged package', () => {
  it('prints the saved pages of columns (any column count) saved under the opportunity id, plus the resume PDFs after the sheet', async () => {
    await savePdfData('resume_c1_1', await resumePdf(2));
    const cols = Array.from({ length: 11 }, (_, i) => col(`c${i}`, `Person Number ${i + 1}`, i === 0 ? { resumePdfId: 'resume_c1_1', resumeFileName: 'resume.pdf' } : {}));
    store[`bidocs_key_personnel_t1_${OPP_ID}`] = JSON.stringify([{ id: 'page-1', cols }, { id: 'page-2', cols: [col('d1', 'Second Page Tech')] }]);

    const pages = await readPdf(await gen.generateKeyPersonnelPdf(ctx));
    const text = pages.join(' ');
    expect(text).toContain('Person Number 1');
    expect(text).toContain('Person Number 11');
    expect(text).toContain('Second Page Tech');
    expect(text).toContain('Mapua Manila');
    expect(text).toContain('PRC-77123');
    expect(pages).toHaveLength(2 + 2);
    expect(pages[2]).toContain('RESUME PAGE 1');
    expect(pages[3]).toContain('RESUME PAGE 2');
  });

  it('also finds data saved under the sanitized reference number', async () => {
    store['bidocs_key_personnel_t1_PH_2026_001'] = JSON.stringify([{ id: 'page-1', cols: [col('c1', 'Sanitized Key Person')] }]);
    expect((await readPdf(await gen.generateKeyPersonnelPdf(ctx))).join(' ')).toContain('Sanitized Key Person');
  });

  it('still reads the older flat person list', async () => {
    store[`bidocs_key_personnel_t1_${REF}`] = JSON.stringify([{ name: 'Flat Person', position: 'Engineer', prcNo: 'FLAT-1', experience: '4' }]);
    const text = (await readPdf(await gen.generateKeyPersonnelPdf(ctx))).join(' ');
    expect(text).toContain('Flat Person');
    expect(text).toContain('FLAT-1');
  });

  it('does not leak another project or tenant', async () => {
    store['bidocs_key_personnel_t1_OTHER-REF'] = JSON.stringify([{ id: 'page-1', cols: [col('c1', 'Other Project Person')] }]);
    store[`bidocs_key_personnel_t2_${OPP_ID}`] = JSON.stringify([{ id: 'page-1', cols: [col('c1', 'Other Tenant Person')] }]);
    const text = (await readPdf(await gen.generateKeyPersonnelPdf(ctx))).join(' ');
    expect(text).not.toContain('Other Project Person');
    expect(text).not.toContain('Other Tenant Person');
  });
});

describe('Major Equipment and Equipment Utilization Plan in the merged package', () => {
  it('prints the saved equipment rows (scoped by the sanitized reference)', async () => {
    store['bidocs_equipment_t1_PH_2026_001'] = JSON.stringify([
      { id: 'e1', description: 'Backhoe Loader', modelCapacity: '', model: 'CAT 420F', capacity: '1.0 cu.m', serialNo: 'ABC-123', status: 'Owned', location: 'Quezon', condition: 'Good', proofRef: 'OR 7788' },
    ]);
    const text = (await readPdf(await gen.generateMajorEquipmentPdf(ctx))).join(' ');
    expect(text).toContain('Backhoe Loader');
    expect(text).toContain('CAT 420F');
    expect(text).toContain('ABC-123');
  });

  it('falls back to the rows entered in the Equipment Utilization Plan when the list is empty', async () => {
    store['bidocs_eup_t1_PH_2026_001'] = JSON.stringify({
      projectRefNo: REF,
      rows: [{ id: 'q1', equipmentName: 'Dump Truck 10W', capacityModel: 'Isuzu 15 cu.m', plateNumber: 'NBC 1234', condition: 'Good Condition', ownership: 'OWNED', month1: 100, month2: 50, month3: 0, month4: 0, month5: 0, month6: 0 }],
    });
    const text = (await readPdf(await gen.generateMajorEquipmentPdf(ctx))).join(' ');
    expect(text).toContain('Dump Truck 10W');
    expect(text).toContain('NBC 1234');
  });
});

describe('Organizational Chart in the merged package', () => {
  it('draws the saved nodes, not the generic placeholder chart', async () => {
    store['bidocs_org_chart_t1_PH_2026_001'] = JSON.stringify([
      { id: 'n1', name: 'JUAN DELA CRUZ', position: 'President and AMO', level: 1 },
      { id: 'n2', name: 'MARIA SANTOS', position: 'Project Manager', level: 2, parentId: 'n1', prcLicense: 'PRC 55', contact: '0917' },
      { id: 'n3', name: 'PEDRO REYES', position: 'Safety Officer', level: 3, parentId: 'n2' },
    ]);
    const text = (await readPdf(await gen.generateOrgChartPdf(ctx))).join(' ');
    expect(text).toContain('JUAN DELA CRUZ');
    expect(text).toContain('MARIA SANTOS');
    expect(text).toContain('PEDRO REYES');
    expect(text).not.toContain('Engr. Assigned Project Lead');
  });
});

describe('resolveSavedTemplatePdf: saved data beats a stale snapshot, never an upload', () => {
  const kp = { id: 'KEY_PERSONNEL', code: 'KEY_PERSONNEL', documentName: 'Key Personnel Matrix, Bio-Data & PRC Certifications (Manpower Requirements)' };
  beforeEach(() => {
    store[`bidocs_key_personnel_t1_${OPP_ID}`] = JSON.stringify([{ id: 'page-1', cols: [col('c1', 'Fresh Saved Person')] }]);
  });

  it('recognises the three templates', () => {
    expect(savedTemplateKind(kp)).toBe('KEY_PERSONNEL');
    expect(savedTemplateKind({ id: 'MAJOR_EQUIPMENT', documentName: "Contractor's Major Equipment Utilization Matrix" })).toBe('MAJOR_EQUIPMENT');
    expect(savedTemplateKind({ id: 'ORGANIZATIONAL_CHART', documentName: 'Organizational Chart for the Contract to be Bid' })).toBe('ORGANIZATIONAL_CHART');
    expect(savedTemplateKind({ id: 'SLCC_STATEMENT', documentName: 'SLCC' })).toBeNull();
  });

  it('generates from the saved matrix even when a stale blank snapshot is linked', async () => {
    const snapshot = { id: 'doc-tech-kp-1', tenantId: 't1', documentName: 'Item (f.b)', conditionalRuleNote: 'Completed GPPB Statutory Legal Template', fileDataUrl: 'data:application/pdf;base64,AAAA' } as any;
    const out = await resolveSavedTemplatePdf({ ...kp, vaultDocId: snapshot.id }, { ...ctx, vaultDocs: [snapshot] });
    expect(out).toBeTruthy();
    expect((await readPdf(out!)).join(' ')).toContain('Fresh Saved Person');
  });

  it('leaves an uploaded vault file or an explicitly attached PDF alone', async () => {
    const uploaded = { id: 'doc-171', tenantId: 't1', documentName: 'Key Personnel scan', fileDataUrl: 'data:application/pdf;base64,AAAA' } as any;
    expect(await resolveSavedTemplatePdf({ ...kp, vaultDocId: uploaded.id }, { ...ctx, vaultDocs: [uploaded] })).toBeNull();
    expect(await resolveSavedTemplatePdf({ ...kp, fileName: 'mine.pdf', fileDataUrl: 'data:application/pdf;base64,AAAA' }, ctx)).toBeNull();
  });

  it('returns null when nothing is saved for the project', async () => {
    delete store[`bidocs_key_personnel_t1_${OPP_ID}`];
    expect(await resolveSavedTemplatePdf(kp, ctx)).toBeNull();
  });
});
