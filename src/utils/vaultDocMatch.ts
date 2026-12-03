import type { DocumentVaultItem } from '../types';

/** True when a statutory package item is the Mayor's / Business Permit (not the Barangay permit). */
export const isMayorsPermitRequest = (name?: string, code?: string): boolean => {
  const n = (name || '').toLowerCase();
  const c = (code || '').toUpperCase();
  if (n.includes('ongoing') || n.includes('slcc') || n.includes('section')) return false;
  return c === 'MAYORS_PERMIT' || c === 'DOC-3' || n.includes('mayor') || (n.includes('business permit') && !n.includes('barangay'));
};

const isMayorsPermitVaultDoc = (v: DocumentVaultItem): boolean => {
  const code = (v.documentCode || '').toUpperCase();
  const name = (v.documentName || '').toLowerCase();
  if (code === 'DOC-4' || name.includes('barangay')) return false; // Barangay Business Permit is a different document
  return code === 'DOC-3' || code.includes('MAYOR') || name.includes('mayor') || name.includes('business permit');
};

const uploadStamp = (v: DocumentVaultItem) => Number((v.id || '').match(/(\d{10,})$/)?.[1] ?? 0);

const SLOT_BY_CODE: Record<string, string> = {
  PHILGEPS_PLATINUM: 'DOC-1', PHILGEPS_CERTIFICATE: 'DOC-1', SEC_DTI_REG: 'DOC-2', MAYORS_PERMIT: 'DOC-3',
  BIR_REGISTRATION: 'DOC-6', TAX_CLEARANCE: 'DOC-7', PCAB_LICENSE: 'DOC-8', SECRETARY_CERTIFICATE: 'DOC-13',
  JOINT_VENTURE_AGREEMENT: 'DOC-14', AUDITED_FS: 'DOC-15',
};

/** Vault slot (DOC-1..DOC-15) a corporate package item stands for, or undefined for project documents. Code first, then name. */
export function corporateSlotOfRequest(name?: string, code?: string): string | undefined {
  const c = (code || '').toUpperCase().trim();
  if (/^DOC-([1-9]|1[0-5])$/.test(c)) return c;
  if (SLOT_BY_CODE[c]) return SLOT_BY_CODE[c];
  const n = (name || '').toLowerCase();
  if (n.includes('barangay') && n.includes('permit')) return 'DOC-4';
  if (n.includes('business plate')) return 'DOC-5';
  if (isMayorsPermitRequest(name, code)) return 'DOC-3';
  if (n.includes('philgeps')) return 'DOC-1';
  if (n.includes('pcab')) return 'DOC-8';
  if (n.includes('tax clearance')) return 'DOC-7';
  if (n.includes('audited financial') || n.includes('annual financial statement') || n.includes('(afs)')) return 'DOC-15';
  if (n.includes('form 2303') || n.includes('bir certificate of registration')) return 'DOC-6';
  if (n.includes('secretary') || n.includes('board resolution') || n.includes('power of attorney')) return 'DOC-13';
  if (n.includes('joint venture')) return 'DOC-14';
  if (!n.includes('section') && (n.includes('dti') || n.includes('securities and exchange') || n.startsWith('sec ') || n.startsWith('sec/'))) return 'DOC-2';
  return undefined;
}

/**
 * The vault upload that fills one corporate slot: exact documentCode match only (so Business Plate DOC-5 is never the
 * AFS and Barangay DOC-4 is never the Mayor's permit), this tenant only, newest upload wins.
 */
export function findVaultDocForSlot(docs: (DocumentVaultItem | null | undefined)[], slot: string, tenantId?: string): DocumentVaultItem | undefined {
  if (slot === 'DOC-3') return findMayorsPermitVaultDoc(docs, tenantId);
  return docs
    .filter((v): v is DocumentVaultItem => !!v && (v.documentCode || '').toUpperCase() === slot && (!tenantId || !v.tenantId || v.tenantId === tenantId))
    .sort((a, b) => uploadStamp(b) - uploadStamp(a) || (b.versionNumber || 0) - (a.versionNumber || 0))[0];
}

/** Vault upload for a package item that is a corporate document; undefined when the item is a project document. */
export function findCorporateVaultDoc(docs: (DocumentVaultItem | null | undefined)[], name?: string, code?: string, tenantId?: string): DocumentVaultItem | undefined {
  const slot = corporateSlotOfRequest(name, code);
  return slot ? findVaultDocForSlot(docs, slot, tenantId) : undefined;
}

/**
 * The Mayor's Permit the user actually uploaded: DOC-3 wins over name guesses, then the newest upload (vault ids end
 * in Date.now()), then the highest version. Each upload gets a new vault id, so first-match `find` returned an
 * older or unrelated file (e.g. the Barangay Business Permit, whose name also contains "business permit").
 */
export function findMayorsPermitVaultDoc(docs: (DocumentVaultItem | null | undefined)[], tenantId?: string): DocumentVaultItem | undefined {
  const rank = (v: DocumentVaultItem) => ((v.documentCode || '').toUpperCase() === 'DOC-3' ? 1 : 0);
  return docs
    .filter((v): v is DocumentVaultItem => !!v && isMayorsPermitVaultDoc(v) && (!tenantId || !v.tenantId || v.tenantId === tenantId))
    .sort((a, b) => rank(b) - rank(a) || uploadStamp(b) - uploadStamp(a) || (b.versionNumber || 0) - (a.versionNumber || 0))[0];
}

/** True when a vault document is tagged to this project (same reference number, project id or title). */
export function isVaultDocOfProject(v: DocumentVaultItem, p: { id?: string; title?: string; ref?: string }): boolean {
  const digits = (s: string) => s.replace(/[^0-9]/g, '');
  const ref = (p.ref || '').trim().toLowerCase();
  const vRef = (v.philgepsRefNo || '').trim().toLowerCase();
  if (ref && vRef && (vRef === ref || (digits(ref).length >= 6 && digits(vRef) === digits(ref)))) return true;
  if (p.id && v.projectId && v.projectId === p.id) return true;
  return !!(p.title && v.projectTitle && (v.projectTitle === p.title || (p.title.length > 5 && v.projectTitle.includes(p.title))));
}

const sanitizeScope = (s: string) => s.replace(/[^a-zA-Z0-9]/g, '_');

/**
 * Every localStorage key a template may have saved a project's data under. Templates scope their key with the raw
 * reference, the opportunity id, or either of them with non-alphanumerics replaced by "_" (Org Chart / Equipment /
 * After-Sales do the latter), so the Add-documents readiness check must try all of them.
 */
export function scopedKeyVariants(key: string, ref: string, ...otherIds: (string | undefined)[]): string[] {
  if (!ref || !key.endsWith(`_${ref}`)) return [key];
  const base = key.slice(0, -ref.length);
  const ids = [ref, ...otherIds].filter((x): x is string => !!x);
  return Array.from(new Set(ids.flatMap(id => [base + id, base + sanitizeScope(id)])));
}

const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0;

/**
 * True when what the Org Chart / Key Personnel / Major Equipment template saved has real content. The templates save
 * a bare array (org nodes, personnel pages of `cols`, equipment rows), not an object, so the old object-field
 * checks never matched and these three always showed as "not ready".
 */
export function savedTemplateHasContent(docId: string, parsed: any): boolean {
  if (!parsed) return false;
  const arr: any[] = Array.isArray(parsed) ? parsed : [];
  if (docId === 'ORGANIZATIONAL_CHART') {
    return arr.some(n => n && (filled(n.name) || filled(n.position))) || !!(parsed.chartData || parsed.fileDataUrl || parsed.uploaded || (Array.isArray(parsed.nodes) && parsed.nodes.length));
  }
  if (docId === 'KEY_PERSONNEL') {
    const cols = arr.flatMap(p => (p && Array.isArray(p.cols) ? p.cols : [p]));
    const list = cols.length ? cols : [...(parsed.labors || []), ...(parsed.personnel || []), ...(parsed.keyPersonnel || [])];
    return list.some((c: any) => c && (filled(c.name) || filled(c.personnelName) || filled(c.prcLicenseNo)));
  }
  if (docId === 'MAJOR_EQUIPMENT') {
    const list = arr.length ? arr : (parsed.equipments || parsed.items || parsed.equipmentList || []);
    return Array.isArray(list) && list.some((e: any) => e && (filled(e.description) || filled(e.equipmentName) || filled(e.model) || filled(e.modelCapacity)));
  }
  return false;
}
