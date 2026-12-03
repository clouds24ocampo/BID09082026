import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveDocumentPdfAttachment, DocResolveContext } from '../systemDocumentPdfGenerator';
import { savePdfData, deletePdfData } from '../vaultIndexedDB';
import { resolveBidEnvelope } from '../envelopeClassification';
import { getChecklistRank } from '../statutoryOrder';
import { corporateSlotOfRequest, findVaultDocForSlot } from '../vaultDocMatch';
import type { DocumentVaultItem, Tenant } from '../../types';

// Every package item comes straight from the real checklist definitions in bidpackage.tsx (drift guard).
interface Def { id: string; name: string; category: string; envelope: 'ENVELOPE_1' | 'ENVELOPE_2'; code: string }
const src = readFileSync(resolve(__dirname, '../../components/bids/bidpackage.tsx'), 'utf8');
const DEFS: Def[] = [...src.matchAll(/\{ id: '([^']+)', name: (?:'([^']*)'|"([^"]*)"), category: '(\w+)', envelope: '(ENVELOPE_\d)', code: '([^']+)'/g)]
  .map((m) => ({ id: m[1], name: m[2] ?? m[3], category: m[4], envelope: m[5] as Def['envelope'], code: m[6] }));
const ENV1 = DEFS.filter((d) => d.envelope === 'ENVELOPE_1');
const ENV2 = DEFS.filter((d) => d.envelope === 'ENVELOPE_2' && d.id !== 'FINANCIAL_BID_FORM_INFRA' && d.id !== 'FINANCIAL_BID_FORM_CONSULTING');

const store: Record<string, string> = {};
beforeEach(() => {
  (globalThis as any).localStorage = {
    getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; }, clear: () => Object.keys(store).forEach((k) => delete store[k]),
  };
  Object.keys(store).forEach((k) => delete store[k]);
});

const mark = (label: string) => `data:application/pdf;base64,${btoa(label)}`;
const tenant = (id: string): Tenant => ({
  id, companyName: id, brandCode: 'X', brandColor: '#000', tin: '1', secDtiRegNo: '1', philgepsPlatinumNo: '1', address: 'x',
  preferredRegime: 'RA_12009_NGPA', primaryProcurementType: 'GOODS', createdAt: '2026-01-01',
  authorizedSignatory: { name: 'J', title: 'T', tin: '1' },
} as Tenant);

// Vault slot names exactly as DocumentVaultView stores them.
const SLOT_NAMES: Record<number, string> = {
  1: 'PhilGEPS Certificate', 2: 'DTI Certificate', 3: 'Business Permit', 4: 'Barangay Business Permit', 5: 'Business Plate',
  6: 'BIR Certificate of Registration', 7: 'BIR Tax Clearance for Bidding', 8: 'PCAB License', 9: 'DOLE COSH or BOSH',
  10: 'Occupancy Permit', 11: 'Sanitary Permit', 12: 'Fire Permit', 13: 'Secretary Certificate — Authority Signatory',
  14: 'Joint Venture Agreement (JVA)', 15: 'Annual Financial Statement (AFS)',
};
const vaultDoc = (tenantId: string, n: number, stamp: number, label: string, extra: Partial<DocumentVaultItem> = {}): DocumentVaultItem => ({
  id: `doc-doc-${n}-${stamp}`, tenantId, documentCode: `DOC-${n}`, documentName: SLOT_NAMES[n], category: 'ELIGIBILITY_CLASS_A',
  procurementApplicability: [], legalBasisReference: '', versionNumber: 1, fileHash: '', fileSizeBytes: 1, status: 'ACTIVE',
  uploadedByName: 'x', isOptional: false, requiresIssueDate: false, requiresExpiryDate: false, fileDataUrl: mark(label), ...extra,
});
const fullVault = (tenantId: string, tag: string, stamp = 1700000000000) =>
  Array.from({ length: 15 }, (_, i) => vaultDoc(tenantId, i + 1, stamp, `${tag}-DOC-${i + 1}`));

const ctxFor = (tenantId: string, ref: string, projId: string, vaultDocs: DocumentVaultItem[]): DocResolveContext => ({
  tenant: tenant(tenantId), tenantId, activeProject: { id: projId, title: `Project ${ref} Supply of Equipment`, category: 'GOODS' },
  projectRefNo: ref, projectTitle: `Project ${ref} Supply of Equipment`, procuringEntity: 'Entity', vaultDocs, folderCopy: 'ORIGINAL',
});
const asItem = (d: Def, prefix = '') => ({ id: `${prefix}${d.id}`, code: d.code, documentName: d.name, category: d.category });

// Corporate package items -> the vault slot that must supply the file.
const CORPORATE: Record<string, number> = {
  PHILGEPS_PLATINUM: 1, SEC_DTI_REG: 2, MAYORS_PERMIT: 3, BIR_REGISTRATION: 6, TAX_CLEARANCE: 7, PCAB_LICENSE: 8,
  AUDITED_FS: 15, SECRETARY_CERTIFICATE: 13, JOINT_VENTURE_AGREEMENT: 14,
};
// Project package items -> cached project PDF key prefix (key = `${prefix}_${tenantId}_${projectRef}`).
const PROJECT_KEY: Record<string, string> = {
  ONGOING_CONTRACTS: 'ongoing_pdf', SLCC_STATEMENT: 'slcc_pdf', SECTION_VI_REQUIREMENTS: 'sec_vi', TECH_SPECS_SECTION_VII: 'tech_specs',
  FRAMEWORK_AGREEMENT_LIST: 'fal', ORGANIZATIONAL_CHART: 'org_chart_pdf', KEY_PERSONNEL: 'key_personnel_pdf', MAJOR_EQUIPMENT: 'equipment_pdf',
  AFTERSALES_WARRANTY: 'warranty_pdf', NFCC_COMPUTATION: 'nfcc_pdf', FINANCIAL_BID_FORM_GOODS: 'bidform', BILL_OF_QUANTITIES: 'boq',
  DETAILED_ESTIMATES_FORM_L: 'detailed_estimates_pdf', PRICE_SCHEDULE_GOODS: 'priceschedule', SUMMARY_BID_PRICES: 'summary_bid_pdf',
  CASH_FLOW_BY_QUARTER: 'cash_flow_pdf',
};
const NO_ATTACHMENT = ['BID_SECURING_DECLARATION', 'OMNIBUS_SWORN_STATEMENT'];

describe('Package checklist: envelope, statutory order, no duplicates', () => {
  it('parsed the real checklist (21 envelope-1 docs, 6 envelope-2 docs)', () => {
    expect(ENV1.length).toBe(21);
    expect(ENV2.map((d) => d.id)).toEqual(['FINANCIAL_BID_FORM_GOODS', 'BILL_OF_QUANTITIES', 'DETAILED_ESTIMATES_FORM_L', 'PRICE_SCHEDULE_GOODS', 'SUMMARY_BID_PRICES', 'CASH_FLOW_BY_QUARTER']);
  });

  it('every document sits in the envelope its definition declares', () => {
    for (const d of DEFS) expect(resolveBidEnvelope(d.code, d.name), d.id).toBe(d.envelope);
    for (const d of DEFS) expect(resolveBidEnvelope(d.id, d.name), d.id).toBe(d.envelope);
  });

  it('envelope 1 follows the statutory order and a shuffled list sorts back into it', () => {
    const expected = ['PHILGEPS_PLATINUM', 'ONGOING_CONTRACTS', 'SLCC_STATEMENT', 'BID_SECURING_DECLARATION', 'SECTION_VI_REQUIREMENTS', 'TECH_SPECS_SECTION_VII',
      'FRAMEWORK_AGREEMENT_LIST', 'ORGANIZATIONAL_CHART', 'KEY_PERSONNEL', 'MAJOR_EQUIPMENT', 'AFTERSALES_WARRANTY', 'OMNIBUS_SWORN_STATEMENT', 'NFCC_COMPUTATION',
      'AUDITED_FS', 'MAYORS_PERMIT', 'PCAB_LICENSE', 'SEC_DTI_REG', 'BIR_REGISTRATION', 'TAX_CLEARANCE', 'SECRETARY_CERTIFICATE', 'JOINT_VENTURE_AGREEMENT'];
    expect(ENV1.map((d) => d.id)).toEqual(expected);
    // package items are saved with generated ids (pkg-<ts>-x) so ranking must work from code and from name alone
    const asPkg = (d: Def, i: number, withCode: boolean) => ({ id: `pkg-${i}-zz`, documentName: d.name, category: d.category, ...(withCode ? { code: d.code } : {}) });
    for (const withCode of [true, false]) {
      const shuffled = ENV1.map((d, i) => asPkg(d, i, withCode)).reverse();
      const sorted = shuffled.sort((a, b) => getChecklistRank(a) - getChecklistRank(b)).map((x) => ENV1[Number(x.id.split('-')[1])].id);
      expect(sorted, withCode ? 'by code' : 'by name only').toEqual(expected);
    }
  });

  it('Section VII never ties with Section VI and ranks after it', () => {
    const s6 = ENV1.find((d) => d.id === 'SECTION_VI_REQUIREMENTS')!;
    const s7 = ENV1.find((d) => d.id === 'TECH_SPECS_SECTION_VII')!;
    expect(getChecklistRank({ documentName: s7.name })).toBeGreaterThan(getChecklistRank({ documentName: s6.name }));
  });

  it('envelope 2 follows bid form, BOQ, Form L, price schedule, summary, cash flow', () => {
    const sorted = ENV2.map((d, i) => ({ ...d, i })).reverse().sort((a, b) => getChecklistRank(a) - getChecklistRank(b));
    expect(sorted.map((d) => d.id)).toEqual(ENV2.map((d) => d.id));
    const byName = ENV2.map((d) => ({ documentName: d.name })).reverse().sort((a, b) => getChecklistRank(a) - getChecklistRank(b)).map((x) => x.documentName);
    expect(byName).toEqual(ENV2.map((d) => d.name));
  });

  it('no id, code or name appears twice; nothing from the statutory list is missing from a rank', () => {
    for (const key of ['id', 'code', 'name'] as const) expect(new Set(ENV1.concat(ENV2).map((d) => d[key])).size).toBe(ENV1.length + ENV2.length);
    for (const d of ENV1.concat(ENV2)) expect(getChecklistRank(d)).toBeLessThan(50);
  });

  it('corporate slot detection maps each item to exactly one vault slot', () => {
    for (const d of ENV1.concat(ENV2)) {
      const slot = corporateSlotOfRequest(d.name, d.code);
      expect(slot ? Number(slot.slice(4)) : undefined, d.id).toBe(CORPORATE[d.id]);
      expect(corporateSlotOfRequest(d.name, undefined), `${d.id} by name`).toBe(CORPORATE[d.id] ? `DOC-${CORPORATE[d.id]}` : undefined);
    }
  });
});

describe('Corporate documents resolve to their own vault slot', () => {
  const T = 'ten-A';
  const corp = ENV1.filter((d) => CORPORATE[d.id]);

  it('each corporate item resolves to exactly its own marker, never another slot', async () => {
    const vault = fullVault(T, 'A');
    for (const d of corp) {
      const out = await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', vault));
      expect(out, d.id).toBe(mark(`A-DOC-${CORPORATE[d.id]}`));
    }
  });

  it('ignores a stale vaultDocId / embedded fileDataUrl / pkg-c1 prefix pointing at another slot', async () => {
    const vault = fullVault(T, 'A');
    const wrong = vault.find((v) => v.documentCode === 'DOC-5')!; // Business Plate: the classic wrong pick (AFS) and neighbour of DOC-4
    for (const d of corp) {
      for (const prefix of ['', 'pkg-c1-', 'pkg-c2-']) {
        const out = await resolveDocumentPdfAttachment(
          { ...asItem(d, prefix), vaultDocId: wrong.id, fileDataUrl: wrong.fileDataUrl } as any,
          ctxFor(T, 'PH-1001', 'proj-A', vault),
        );
        expect(out, `${prefix}${d.id}`).toBe(mark(`A-DOC-${CORPORATE[d.id]}`));
      }
    }
  });

  it("Barangay permit (DOC-4) is never the Mayor's permit and Business Plate (DOC-5) is never the AFS", async () => {
    const onlyWrong = [vaultDoc(T, 4, 1700000000500, 'A-BARANGAY'), vaultDoc(T, 5, 1700000000600, 'A-PLATE')];
    for (const id of ['MAYORS_PERMIT', 'AUDITED_FS']) {
      const d = ENV1.find((x) => x.id === id)!;
      const out = await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', onlyWrong));
      expect(out, id).not.toBe(mark('A-BARANGAY'));
      expect(out, id).not.toBe(mark('A-PLATE'));
      expect(out!.startsWith('data:application/pdf;base64,')).toBe(true); // system-generated fallback instead
    }
  });

  it('re-uploading a slot replaces the old file: newest upload wins in any array position', async () => {
    for (const newestFirst of [true, false]) {
      const older = fullVault(T, 'OLD', 1700000000000);
      const newer = fullVault(T, 'NEW', 1700000999999);
      const vault = newestFirst ? [...newer, ...older] : [...older, ...newer];
      for (const d of corp) {
        const out = await resolveDocumentPdfAttachment({ ...asItem(d), vaultDocId: older.find((v) => v.documentCode === `DOC-${CORPORATE[d.id]}`)!.id } as any, ctxFor(T, 'PH-1001', 'proj-A', vault));
        expect(out, `${d.id} newestFirst=${newestFirst}`).toBe(mark(`NEW-DOC-${CORPORATE[d.id]}`));
      }
    }
  });

  it('replace-in-place (same vault id, new blob, higher version) serves the new file', async () => {
    const v1 = fullVault(T, 'V1');
    const item = v1.find((v) => v.documentCode === 'DOC-8')!;
    await savePdfData(item.id, mark('V2-PCAB-BLOB'));
    const replaced = v1.map((v) => (v.id === item.id ? { ...v, versionNumber: 2, fileDataUrl: mark('V2-PCAB-BLOB') } : v));
    const d = ENV1.find((x) => x.id === 'PCAB_LICENSE')!;
    expect(await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', replaced))).toBe(mark('V2-PCAB-BLOB'));
    await deletePdfData(item.id);
  });

  it('serves the blob stored under the vault id when the in-memory item has no fileDataUrl', async () => {
    const vault = fullVault(T, 'META').map((v) => ({ ...v, fileDataUrl: undefined }));
    const doc2 = vault.find((v) => v.documentCode === 'DOC-2')!;
    await savePdfData(doc2.id, mark('BLOB-DOC-2'));
    const d = ENV1.find((x) => x.id === 'SEC_DTI_REG')!;
    expect(await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', vault))).toBe(mark('BLOB-DOC-2'));
    await deletePdfData(doc2.id);
  });

  it("never serves another tenant's vault file", async () => {
    const bMarks = new Set(fullVault('ten-B', 'B').map((v) => v.fileDataUrl));
    const mixed = [...fullVault('ten-B', 'B'), ...fullVault(T, 'A').filter((v) => v.documentCode !== 'DOC-8')];
    for (const d of corp) {
      const out = await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', mixed));
      expect(bMarks.has(out!), d.id).toBe(false);
    }
    expect(findVaultDocForSlot(mixed, 'DOC-8', T)).toBeUndefined();
    const pcab = ENV1.find((x) => x.id === 'PCAB_LICENSE')!;
    const out = await resolveDocumentPdfAttachment(asItem(pcab), ctxFor(T, 'PH-1001', 'proj-A', mixed));
    expect(out).not.toBe(mark('B-DOC-8'));
  });

  it('upload slots that are not in the checklist (DOC-4, 5, 9-12) are never attached to a checklist item', async () => {
    const vault = fullVault(T, 'A');
    const used = new Set<string>();
    for (const d of ENV1.concat(ENV2)) {
      const out = await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', vault));
      if (out) used.add(out);
    }
    for (const n of [4, 5, 9, 10, 11, 12]) expect(used.has(mark(`A-DOC-${n}`)), `DOC-${n}`).toBe(false);
  });
});

describe('Project documents resolve to this project only', () => {
  const T = 'ten-A';
  const project = ENV1.concat(ENV2).filter((d) => PROJECT_KEY[d.id]);

  it('every project item resolves its own saved PDF for project A and project B, never the vault or the other project', async () => {
    const vault = fullVault(T, 'A');
    for (const d of project) {
      const kA = `${PROJECT_KEY[d.id]}_${T}_PH-1001`;
      const kB = `${PROJECT_KEY[d.id]}_${T}_PH-2002`;
      await savePdfData(kA, mark(`PROJ-A-${d.id}`));
      await savePdfData(kB, mark(`PROJ-B-${d.id}`));
      expect(await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-1001', 'proj-A', vault)), `${d.id} A`).toBe(mark(`PROJ-A-${d.id}`));
      expect(await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-2002', 'proj-B', vault)), `${d.id} B`).toBe(mark(`PROJ-B-${d.id}`));
      // another tenant on the same project reference must not see tenant A's saved file
      const other = await resolveDocumentPdfAttachment(asItem(d), ctxFor('ten-B', 'PH-1001', 'proj-A', []));
      expect(other, `${d.id} other tenant`).not.toBe(mark(`PROJ-A-${d.id}`));
      await deletePdfData(kA);
      await deletePdfData(kB);
    }
  });

  it('with nothing saved, a project item is generated for the project (never a corporate vault file)', async () => {
    const vault = fullVault(T, 'A');
    const vaultMarks = new Set(vault.map((v) => v.fileDataUrl));
    for (const d of project) {
      const out = await resolveDocumentPdfAttachment(asItem(d), ctxFor(T, 'PH-3003', 'proj-C', vault));
      expect(out, d.id).toBeTruthy();
      expect(out!.startsWith('data:application/pdf;base64,JVBERi'), d.id).toBe(true);
      expect(vaultMarks.has(out!), d.id).toBe(false);
    }
  });

  it("another project's vault-tagged form (same code) is never bound; this project's own is", async () => {
    const mk = (id: string, ref: string, projectId: string, label: string): DocumentVaultItem => ({
      ...vaultDoc(T, 1, 1, label), id, documentCode: 'SEC-VI', documentName: 'Section VI: Schedule of Requirements', category: 'TECHNICAL',
      philgepsRefNo: ref, projectId, fileDataUrl: mark(label),
    });
    const s6 = ENV1.find((d) => d.id === 'SECTION_VI_REQUIREMENTS')!;
    const onlyB = [mk('form-b-1', 'PH-2002', 'proj-B', 'SEC6-B')];
    expect(await resolveDocumentPdfAttachment(asItem(s6), ctxFor(T, 'PH-1001', 'proj-A', onlyB))).not.toBe(mark('SEC6-B'));
    const both = [mk('form-b-1', 'PH-2002', 'proj-B', 'SEC6-B'), mk('form-a-1', 'PH-1001', 'proj-A', 'SEC6-A')];
    expect(await resolveDocumentPdfAttachment(asItem(s6), ctxFor(T, 'PH-1001', 'proj-A', both))).toBe(mark('SEC6-A'));
    expect(await resolveDocumentPdfAttachment(asItem(s6), ctxFor(T, 'PH-2002', 'proj-B', both))).toBe(mark('SEC6-B'));
  });

  it('Bid Securing Declaration and Omnibus Sworn Statement attach nothing (cover page only)', async () => {
    const vault = fullVault(T, 'A');
    for (const id of NO_ATTACHMENT) {
      const d = ENV1.find((x) => x.id === id)!;
      expect(await resolveDocumentPdfAttachment({ ...asItem(d), fileDataUrl: mark('STALE'), vaultDocId: vault[0].id } as any, ctxFor(T, 'PH-1001', 'proj-A', vault))).toBeNull();
    }
  });

  it('Form L stays a financial (envelope 2) document and never binds to the technical Equipment matrix cache', async () => {
    const formL = ENV2.find((d) => d.id === 'DETAILED_ESTIMATES_FORM_L')!;
    await savePdfData(`equipment_pdf_${T}_PH-1001`, mark('EQUIPMENT-MATRIX'));
    const out = await resolveDocumentPdfAttachment(asItem(formL), ctxFor(T, 'PH-1001', 'proj-A', []));
    expect(out).not.toBe(mark('EQUIPMENT-MATRIX'));
    await deletePdfData(`equipment_pdf_${T}_PH-1001`);
  });
});
