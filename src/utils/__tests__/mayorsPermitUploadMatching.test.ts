import { describe, it, expect } from 'vitest';
import { resolveDocumentPdfAttachment } from '../systemDocumentPdfGenerator';
import { findMayorsPermitVaultDoc } from '../vaultDocMatch';
import type { DocumentVaultItem } from '../../types';

const vault = (id: string, code: string, name: string, data: string): DocumentVaultItem => ({
  id, tenantId: 't1', documentCode: code, documentName: name, category: 'ELIGIBILITY_CLASS_A',
  procurementApplicability: [], legalBasisReference: '', versionNumber: 1, fileHash: '', fileSizeBytes: 1,
  status: 'ACTIVE', uploadedByName: 'x', isOptional: false, requiresIssueDate: false, requiresExpiryDate: false,
  fileDataUrl: data,
});

describe("Mayor's permit resolves to the file the user uploaded", () => {
  const oldPermit = vault('doc-doc-3-1700000000000', 'DOC-3', 'Business Permit', 'data:application/pdf;base64,OLD');
  const newPermit = vault('doc-doc-3-1700000999999', 'DOC-3', 'Business Permit', 'data:application/pdf;base64,NEW');
  // newest upload of ANOTHER doc whose name also contains "business permit"; sits first in the array
  const barangay = vault('doc-doc-4-1700001999999', 'DOC-4', 'Barangay Business Permit', 'data:application/pdf;base64,BRGY');
  const vaultDocs = [barangay, oldPermit, newPermit];

  it('picks newest DOC-3, never the Barangay permit or an older upload', () => {
    expect(findMayorsPermitVaultDoc(vaultDocs, 't1')?.id).toBe(newPermit.id);
  });

  it('overrides a stale vaultDocId / cached fileDataUrl on the package item', async () => {
    const out = await resolveDocumentPdfAttachment(
      { id: 'pkg-c1-MAYORS_PERMIT', code: 'MAYORS_PERMIT', documentName: "Mayor's / Business Permit (Current Year)", vaultDocId: oldPermit.id, fileDataUrl: 'data:application/pdf;base64,STALE' } as any,
      { tenantId: 't1', vaultDocs, projectRefNo: 'X-1' } as any,
    );
    expect(out).toBe(newPermit.fileDataUrl);
  });
});
