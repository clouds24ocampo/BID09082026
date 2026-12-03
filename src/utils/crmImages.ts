/**
 * Uploaded email images. Stored in IndexedDB through the app's blob helpers under
 * `crm_img_<tenantId>_<templateId>_<n>`: the tenant id is in the key, so the sync engine treats them as that company's files
 * and "Delete company" (purgeTenantData) removes them. Every upload goes through prepareUpload (compression).
 */
import { prepareUpload } from './fileCompression';
import { deletePdfData, loadPdfData, savePdfData } from './vaultIndexedDB';
import type { ImageRef } from './crmEmail';

export const MAX_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_STORED_BYTES = 1_500_000;
const ALLOWED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

export const imageKeyPrefix = (tenantId: string, ownerId: string) => `crm_img_${tenantId}_${ownerId}_`;

export function validateImageFile(file: { name: string; type: string; size: number }): string | null {
  if (!ALLOWED.includes(file.type)) return 'Use a PNG, JPEG, GIF or WebP image (SVG is not supported by most mail apps).';
  if (file.size <= 0) return 'The image file is empty.';
  if (file.size > MAX_SOURCE_BYTES) return 'The image is larger than 8 MB. Choose a smaller one.';
  return null;
}

/** Compresses (long edge 1200 px, plenty for a 600 px email at 2x), stores, and returns the reference. */
export async function saveEmailImage(tenantId: string, ownerId: string, file: File): Promise<{ ok: true; ref: ImageRef & { kind: 'upload' }; bytes: number } | { ok: false; error: string }> {
  const bad = validateImageFile(file);
  if (bad) return { ok: false, error: bad };
  try {
    const up = await prepareUpload(file, { tenantId, maxEdge: 1200 });
    if (!ALLOWED.includes(up.mime)) return { ok: false, error: 'That image could not be read as a PNG, JPEG, GIF or WebP.' };
    if (up.sizeBytes > MAX_STORED_BYTES) return { ok: false, error: `The image is still ${(up.sizeBytes / 1024 / 1024).toFixed(1)} MB after compression. Large images make emails slow and get cut off; choose a smaller one.` };
    const key = `${imageKeyPrefix(tenantId, ownerId)}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    await savePdfData(key, up.dataUrl);
    return { ok: true, ref: { kind: 'upload', key, mime: up.mime, name: up.fileName }, bytes: up.sizeBytes };
  } catch {
    return { ok: false, error: 'The image could not be read or stored. Try another file.' };
  }
}

export async function loadEmailImages(keys: string[]): Promise<Record<string, { dataUrl: string; mime: string }>> {
  const out: Record<string, { dataUrl: string; mime: string }> = {};
  for (const k of keys) {
    try {
      const d = await loadPdfData(k);
      const m = d ? /^data:(image\/[a-z]+);base64,/.exec(d) : null;
      if (d && m) out[k] = { dataUrl: d, mime: m[1] };
    } catch { /* missing image is reported by the renderer */ }
  }
  return out;
}

export async function deleteEmailImages(keys: string[]): Promise<void> {
  for (const k of keys) { try { await deletePdfData(k); } catch { /* ignore */ } }
}
