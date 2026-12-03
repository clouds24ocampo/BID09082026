import { describe, it, expect } from 'vitest';
import * as gen from '../systemDocumentPdfGenerator';

/**
 * With nothing saved, generators must print blank fill-in forms (or a "not uploaded" page for official certificates).
 * They must never invent contracts, prices, certificate numbers or validity statements in a bid document.
 */
const ctx = {
  vaultDocs: [],
  projectTitle: 'Test Project',
  projectRefNo: 'REF-1',
  procuringEntity: 'Test Entity',
  activeProject: { id: 'p1', title: 'Test Project', refNo: 'REF-1', procuringEntity: 'Test Entity' },
  tenant: {
    id: 't-empty', companyName: 'Test Co', brandCode: 'TC', brandColor: '#0f3580', tin: '000', secDtiRegNo: '', philgepsPlatinumNo: '',
    address: 'Addr', preferredRegime: 'RA_9184', primaryProcurementType: 'GOODS', createdAt: '2026-01-01',
    authorizedSignatory: { name: 'Signer', title: 'President', tin: '1' },
  },
} as any;

async function textOf(dataUri: string): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = Uint8Array.from(atob(dataUri.split(',')[1]), (c) => c.charCodeAt(0));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;
  let out = '';
  for (let n = 1; n <= doc.numPages; n++) {
    out += (await (await doc.getPage(n)).getTextContent()).items.map((i: any) => i.str).join(' ') + ' ';
  }
  return out;
}

/** A peso amount above zero, e.g. "1,500,000.00" or "PHP 5,000.00". */
const NON_ZERO_AMOUNT = /\b[1-9]\d{0,2}(,\d{3})+(\.\d{2})?\b|\b[1-9]\d{3,}\.\d{2}\b/;

describe('generators never invent data when nothing is saved', () => {
  const forms: [string, (c: any) => Promise<string>][] = [
    ['Bill of Quantities', gen.generateBillOfQuantitiesPdf],
    ['Price Schedule', gen.generatePriceSchedulePdf],
    ['Summary of Bid Prices', gen.generateSummaryOfBidPricesPdf],
    ['Cash Flow', gen.generateCashFlowPdf],
    ['Ongoing Contracts', gen.generateOngoingContractsPdf],
    ['SLCC', gen.generateSlccStatementPdf],
    ['Section VI', gen.generateSectionViRequirementsPdf],
    ['Section VII', gen.generateTechnicalSpecificationsPdf],
    ['Framework Agreement List', gen.generateFrameworkAgreementListPdf],
    ['Financial Bid Form (Goods)', (c) => gen.generateFinancialBidFormPdf(c, 'GOODS')],
    ['Financial Bid Form (Infra)', (c) => gen.generateFinancialBidFormPdf(c, 'INFRA')],
    ['NFCC', gen.generateNfccComputationPdf],
    ['Detailed Estimates', gen.generateDetailedEstimatesPdf],
  ];
  for (const [name, fn] of forms) {
    it(`${name}: no invented amounts`, async () => {
      const text = await textOf(await fn(ctx));
      expect(text, `${name} printed an amount`).not.toMatch(NON_ZERO_AMOUNT);
    }, 60_000);
  }

  const official: [string, (c: any) => Promise<string>, string][] = [
    ['PhilGEPS certificate', gen.generatePhilgepsCertificatePdf, 'DOC-1'],
    ['SEC / DTI certificate', gen.generateSecDtiRegistrationPdf, 'DOC-2'],
    ["Mayor's permit", gen.generateMayorsPermitPdf, 'DOC-3'],
    ['BIR registration', gen.generateBirRegistrationPdf, 'DOC-6'],
    ['Tax clearance', gen.generateTaxClearancePdf, 'DOC-7'],
    ['PCAB license', gen.generatePcabLicensePdf, 'DOC-8'],
    ['Audited financial statements', gen.generateAuditedFinancialStatementsPdf, 'DOC-15'],
  ];
  for (const [name, fn, slot] of official) {
    it(`${name}: a "not uploaded" page, never an invented certificate`, async () => {
      const text = await textOf(await fn(ctx));
      expect(text).toContain('DOCUMENT NOT YET UPLOADED');
      expect(text).toContain(slot);
      expect(text).not.toMatch(/VALID|TC-2026|CS2020|PLAT-2026|BP-2026|PCAB-\d/);
    }, 60_000);
  }
});
