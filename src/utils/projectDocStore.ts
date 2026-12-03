// Project-scoped document slots (win docs, final-payment docs, statutory forms).
// Same localStorage keys and IndexedDB blob keys the Project Status view already uses,
// so both views read and write the same data.
import { savePdfData, loadPdfData, deletePdfData } from './vaultIndexedDB';
import { prepareUpload } from './fileCompression';
import { recordAuditLog } from './auditStore';
import type { ProjectDocAttachment } from '../components/projects/ProjectProfileView';

export type ProjectDocCategory = 'WIN_DOCS' | 'FINAL_PAYMENT' | 'STATUTORY';
export type ProjectDocMeta = Record<string, ProjectDocAttachment>;

const META_PREFIX: Record<ProjectDocCategory, string> = {
  WIN_DOCS: 'bidocs_win_docs',
  FINAL_PAYMENT: 'bidocs_final_payment_docs',
  STATUTORY: 'bidocs_statutory_docs',
};

/** Fired after any slot is saved or removed, so every open view (Project Status, Payment Documents) refreshes. */
export const PROJECT_DOCS_EVENT = 'bidocs:project-docs-updated';
const announce = (cat: ProjectDocCategory, tenantId: string, scope: string) => {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(PROJECT_DOCS_EVENT, { detail: { cat, tenantId, scope } }));
  } catch { /* no DOM */ }
};

/**
 * The scope every document slot of a project is stored under. Project Status and Payment Documents must both call this,
 * so one project is one set of slots. (Not sanitised on purpose: existing saved files are keyed by the raw reference.
 * New direct projects get a sanitised reference at creation, see sanitizeProjectRef.)
 */
export const projectDocScope = (p: { projectReferenceNumber?: string; philgepsRefNo?: string; refNo?: string } | null | undefined): string =>
  p ? p.projectReferenceNumber || p.philgepsRefNo || p.refNo || '' : '';

export const loadAllProjectDocMetas = (tenantId: string, scope: string): Record<ProjectDocCategory, ProjectDocMeta> => ({
  WIN_DOCS: loadProjectDocMeta('WIN_DOCS', tenantId, scope),
  FINAL_PAYMENT: loadProjectDocMeta('FINAL_PAYMENT', tenantId, scope),
  STATUTORY: loadProjectDocMeta('STATUTORY', tenantId, scope),
});

export const projectDocMetaKey = (cat: ProjectDocCategory, tenantId: string, scope: string) =>
  `${META_PREFIX[cat]}_${tenantId}_${scope}`;

export const projectDocBlobKey = (cat: ProjectDocCategory, tenantId: string, scope: string, slot: string) =>
  `proj_${cat.toLowerCase()}_${tenantId}_${scope}_${slot}`;

export const loadProjectDocMeta = (cat: ProjectDocCategory, tenantId: string, scope: string): ProjectDocMeta => {
  if (!tenantId || !scope) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(projectDocMetaKey(cat, tenantId, scope)) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const writeMeta = (cat: ProjectDocCategory, tenantId: string, scope: string, meta: ProjectDocMeta) => {
  const clean: ProjectDocMeta = {};
  Object.keys(meta).forEach((k) => (clean[k] = { ...meta[k], fileDataUrl: undefined }));
  localStorage.setItem(projectDocMetaKey(cat, tenantId, scope), JSON.stringify(clean));
};

export const saveProjectDoc = async (
  cat: ProjectDocCategory,
  tenantId: string,
  scope: string,
  slotKey: string,
  slotTitle: string,
  file: { dataUrl: string; fileName: string; sizeBytes: number },
): Promise<ProjectDocMeta> => {
  await savePdfData(projectDocBlobKey(cat, tenantId, scope, slotKey), file.dataUrl);
  const meta = loadProjectDocMeta(cat, tenantId, scope);
  meta[slotKey] = {
    slotKey,
    slotTitle,
    category: cat,
    fileName: file.fileName,
    fileSizeBytes: file.sizeBytes,
    uploadedAt: new Date().toISOString(),
  };
  writeMeta(cat, tenantId, scope, meta);
  announce(cat, tenantId, scope);

  try {
    recordAuditLog({
      tenantId,
      actor: { name: 'Authorized User' },
      action: 'DOCUMENT_UPLOAD',
      entityType: 'DOCUMENT',
      entityId: `${scope}_${slotKey}`,
      entityName: `${slotTitle} (${cat})`,
      summary: `Project document uploaded: ${slotTitle} (${file.fileName}) for project ${scope}`,
      details: {
        category: cat,
        scope,
        slotKey,
        fileName: file.fileName,
        sizeBytes: file.sizeBytes,
      },
    });
  } catch (_) {}

  return meta;
};

export const deleteProjectDoc = async (
  cat: ProjectDocCategory,
  tenantId: string,
  scope: string,
  slotKey: string,
): Promise<ProjectDocMeta> => {
  try {
    await deletePdfData(projectDocBlobKey(cat, tenantId, scope, slotKey));
  } catch {}
  const meta = loadProjectDocMeta(cat, tenantId, scope);
  delete meta[slotKey];
  writeMeta(cat, tenantId, scope, meta);
  announce(cat, tenantId, scope);

  try {
    recordAuditLog({
      tenantId,
      actor: { name: 'Authorized User' },
      action: 'DOCUMENT_DELETE',
      entityType: 'DOCUMENT',
      entityId: `${scope}_${slotKey}`,
      entityName: `${slotKey} (${cat})`,
      summary: `Project document deleted: slot ${slotKey} (${cat}) from project ${scope}`,
      details: { category: cat, scope, slotKey },
    });
  } catch (_) {}

  return meta;
};

export const loadProjectDocBlob = async (
  cat: ProjectDocCategory,
  tenantId: string,
  scope: string,
  slotKey: string,
): Promise<string | undefined> => {
  try {
    return await loadPdfData(projectDocBlobKey(cat, tenantId, scope, slotKey));
  } catch {
    return undefined;
  }
};

export const readFileAsDataUrl = async (file: File): Promise<string> => {
  try {
    const prepared = await prepareUpload(file);
    return prepared.dataUrl;
  } catch {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(file);
    });
  }
};
