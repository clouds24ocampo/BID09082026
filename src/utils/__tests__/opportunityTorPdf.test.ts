import { describe, it, expect } from 'vitest';
import { validateOpportunityPdf, MAX_OPPORTUNITY_PDF_BYTES } from '../opportunityProjects';
import { isProjectScopedKey } from '../vaultIndexedDB';

describe('Terms of Reference PDF on an opportunity', () => {
  it('accepts PDFs and rejects wrong type, empty and oversize files', () => {
    expect(validateOpportunityPdf({ name: 'TOR.PDF', type: '', size: 1024 })).toBeNull();
    expect(validateOpportunityPdf({ name: 'tor', type: 'application/pdf', size: 1024 })).toBeNull();
    expect(validateOpportunityPdf({ name: 'tor.docx', type: 'application/msword', size: 1024 })).toMatch(/Only PDF/);
    expect(validateOpportunityPdf({ name: 'tor.pdf', type: 'application/pdf', size: 0 })).toMatch(/empty/);
    expect(validateOpportunityPdf({ name: 'tor.pdf', type: 'application/pdf', size: MAX_OPPORTUNITY_PDF_BYTES + 1 })).toMatch(/100 MB/);
  });

  it('TOR blob key is purged with its project and not with other projects', () => {
    const p = { id: 'opp-1', refs: ['PH-1'] };
    expect(isProjectScopedKey('op_att_opp-1_termsOfReference', 'ten-1', p)).toBe(true);
    expect(isProjectScopedKey('op_att_opp-10_termsOfReference', 'ten-1', p)).toBe(false);
    expect(isProjectScopedKey('op_att_opp-2_termsOfReference', 'ten-1', p)).toBe(false);
  });
});
