import type { DocumentVaultItem } from '../types';
import { isMajorEquipmentDoc } from './envelopeClassification';
import { savedTemplateHasContent } from './vaultDocMatch';
import {
  DocResolveContext,
  generateKeyPersonnelPdf,
  generateMajorEquipmentPdf,
  generateOrgChartPdf,
  templateScopeKeys
} from './systemDocumentPdfGenerator';

/**
 * Key Personnel, Major Equipment and Organizational Chart templates auto-save every edit to localStorage, while the
 * PDF kept by "Save & Complete" (and the copy cached by an earlier merge) is only a snapshot of one moment. When the
 * project has saved template data, the merged package is generated from that data so what was last entered is what
 * prints (resume / proof PDFs appended); a file the user explicitly attached or uploaded is never replaced.
 */
export type SavedTemplateKind = 'KEY_PERSONNEL' | 'MAJOR_EQUIPMENT' | 'ORGANIZATIONAL_CHART';

type DocLike = { id?: string; documentName?: string; code?: string; vaultDocId?: string; fileName?: string; fileDataUrl?: string };

export const savedTemplateKind = (doc: DocLike): SavedTemplateKind | null => {
  const id = `${doc.id || ''} ${doc.code || ''}`.toUpperCase();
  const name = (doc.documentName || '').toLowerCase();
  if (id.includes('ORGANIZATIONAL_CHART') || id.includes('ORG_CHART') || name.includes('org chart') || name.includes('organizational chart')) return 'ORGANIZATIONAL_CHART';
  if (id.includes('KEY_PERSONNEL') || id.includes('PERSONNEL') || name.includes('key personnel') || name.includes('manpower')) return 'KEY_PERSONNEL';
  if (isMajorEquipmentDoc(id, name)) return 'MAJOR_EQUIPMENT';
  return null;
};

/** The vault copy was produced by the template's own Save & Complete (not uploaded by the user). */
const isTemplateSnapshot = (v: DocumentVaultItem) =>
  (v.id || '').startsWith('doc-tech-') || /completed gppb statutory legal template/i.test(v.conditionalRuleNote || '');

const PREFIXES: Record<SavedTemplateKind, string[]> = {
  KEY_PERSONNEL: ['bidocs_key_personnel', 'bidocs_personnel'],
  MAJOR_EQUIPMENT: ['bidocs_equipment', 'bidocs_major_equipment'],
  ORGANIZATIONAL_CHART: ['bidocs_org_chart']
};

const readJson = (key: string): any => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
};

/** True when this project has real saved content for the template (Equipment also counts its EUP rows). */
export const hasSavedTemplateData = (kind: SavedTemplateKind, ctx: DocResolveContext): boolean => {
  const tenantId = ctx.tenant?.id || ctx.tenantId || 'default';
  for (const scope of templateScopeKeys(ctx, tenantId)) {
    for (const s of new Set([scope, scope.replace(/[^a-zA-Z0-9]/g, '_')])) {
      for (const p of PREFIXES[kind]) {
        if (savedTemplateHasContent(kind, readJson(`${p}_${tenantId}_${s}`))) return true;
      }
      if (kind === 'MAJOR_EQUIPMENT') {
        const eup = readJson(`bidocs_eup_${tenantId}_${s}`);
        if (Array.isArray(eup?.rows) && eup.rows.some((r: any) => r && (r.equipmentName || '').trim())) return true;
      }
    }
  }
  return false;
};

/** PDF generated from the project's saved template data, or null when the normal resolver should decide. */
export async function resolveSavedTemplatePdf(doc: DocLike, ctx: DocResolveContext): Promise<string | null> {
  const kind = savedTemplateKind(doc);
  if (!kind) return null;
  if (doc.fileDataUrl && doc.fileName) return null; // explicitly attached by the user
  const linked = doc.vaultDocId ? (ctx.vaultDocs || []).find((v) => v && v.id === doc.vaultDocId) : undefined;
  if (linked && !isTemplateSnapshot(linked)) return null; // an upload the user chose
  if (!hasSavedTemplateData(kind, ctx)) return null;
  try {
    return kind === 'KEY_PERSONNEL' ? await generateKeyPersonnelPdf(ctx)
      : kind === 'MAJOR_EQUIPMENT' ? await generateMajorEquipmentPdf(ctx)
      : await generateOrgChartPdf(ctx);
  } catch (_) {
    return null;
  }
}
