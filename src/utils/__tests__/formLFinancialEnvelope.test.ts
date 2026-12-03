import { describe, it, expect, beforeEach } from 'vitest';
import { resolveDocumentPdfAttachment } from '../systemDocumentPdfGenerator';
import { resolveBidEnvelope } from '../envelopeClassification';

const store: Record<string, string> = {};
const vault = (id: string, code: string, name: string, data: string, category = 'FINANCIAL') => ({
  id, tenantId: 't1', documentCode: code, documentName: name, category, fileDataUrl: data,
  philgepsRefNo: 'REF-123456', projectTitle: 'Proj X', status: 'ACTIVE', versionNumber: 1,
}) as any;

const formL = {
  id: 'DETAILED_ESTIMATES_FORM_L', code: 'DETAILED_ESTIMATES_FORM_L',
  documentName: '(Form L) Detailed Estimates (Direct Labor, Logistics & Equipment)', category: 'FINANCIAL',
};
const ctx = (vaultDocs: any[]) => ({
  tenant: { id: 't1', companyName: 'Q' } as any, tenantId: 't1', projectRefNo: 'REF-123456', projectTitle: 'Proj X',
  activeProject: { id: 'p1', title: 'Proj X', refNo: 'REF-123456' } as any, vaultDocs, folderCopy: 'ORIGINAL',
}) as any;

describe('Form L in the financial envelope', () => {
  beforeEach(() => {
    (globalThis as any).localStorage = {
      getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; }, clear: () => {},
    };
  });

  it('classifies Form L as financial and After-Sales / Equipment as technical', () => {
    expect(resolveBidEnvelope(formL.code, formL.documentName)).toBe('ENVELOPE_2');
    expect(resolveBidEnvelope('AFTERSALES_WARRANTY', 'After-Sales Services & Warranty Undertaking')).toBe('ENVELOPE_1');
  });

  it('resolves Form L to the saved Form L vault PDF, not Equipment / After-Sales', async () => {
    const docs = [
      vault('v-eq', 'FC-2026-EQUIPMENT', "Contractor's Major Equipment Utilization Matrix", 'data:EQUIPMENT', 'TECHNICAL'),
      vault('v-as', 'AFTER-SALES', 'After-Sales Services & Warranty Undertaking', 'data:AFTERSALES', 'TECHNICAL'),
      vault('v-fl', 'PBD-DETAILED-ESTIMATES', '(L) Detailed Estimates Form - [REF-123456]', 'data:FORML'),
    ];
    expect(await resolveDocumentPdfAttachment(formL, ctx(docs))).toBe('data:FORML');
  });

  it('never binds Form L to an After-Sales vault doc, even through a stale vaultDocId link', async () => {
    const docs = [vault('v-as', 'AFTER-SALES', 'After-Sales Services & Warranty Undertaking', 'data:AFTERSALES', 'TECHNICAL')];
    const out = await resolveDocumentPdfAttachment({ ...formL, vaultDocId: 'v-as' }, ctx(docs));
    expect(out).not.toBe('data:AFTERSALES');
    expect(out).toMatch(/^data:application\/pdf/); // falls through to the generated Form L PDF
  });
});
