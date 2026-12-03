/**
 * fileCompression.ts - shrink user uploads (images and PDFs) before they are stored.
 *
 * Rules (never lose or corrupt an upload - every failure returns the original file untouched):
 *  - Images: downscale to a max long edge, re-encode as JPEG (PNG when it has transparency).
 *    GIF/SVG and small files are left alone. Result is used only if >= 10% smaller.
 *  - PDFs: lossless rewrite (object streams) when that saves >= 3%. Scanned (image-only, no text) PDFs
 *    are also re-rendered at 150 DPI as JPEG pages with the ORIGINAL page size; used only if >= 15% smaller
 *    and the page count is identical. PDFs with text, encryption or digital signatures are never rasterised
 *    (signed ones are not rewritten at all).
 *  - Generated/merged outputs must NOT go through here; only call it from user-upload handlers.
 *
 * The decision logic is pure and the browser APIs (canvas, pdf.js) are injected, so tests run in node.
 */
import { PDFDocument } from 'pdf-lib';
import { formatBytes, yieldToMain } from './storageScalability';

// ───────────────────────────── settings (per company) ─────────────────────────────

export type CompressionLevel = 'off' | 'standard' | 'maximum';
export const COMPRESSION_LEVELS: CompressionLevel[] = ['maximum', 'standard', 'off'];

/** localStorage key; starts with bidocs_ and contains the tenant id, so the sync engine carries it across devices. */
export const compressionKey = (tenantId: string) => `bidocs_upload_compression_${tenantId}`;

let activeTenantId = '';
/** AppShell sets this so upload handlers do not need to pass the company around. */
export const setCompressionTenant = (tenantId?: string) => {
  activeTenantId = tenantId || '';
};

export function getCompressionLevel(tenantId: string = activeTenantId): CompressionLevel {
  try {
    const v = tenantId ? localStorage.getItem(compressionKey(tenantId)) : null;
    return v === 'off' || v === 'standard' ? v : 'maximum';
  } catch {
    return 'maximum';
  }
}

export function setCompressionLevel(tenantId: string, level: CompressionLevel): void {
  try {
    localStorage.setItem(compressionKey(tenantId), level);
  } catch {
    /* storage blocked: the default (maximum) applies */
  }
}

// ───────────────────────────── tuning ─────────────────────────────

const PROFILES: Record<Exclude<CompressionLevel, 'off'>, { maxEdge: number; jpegQ: number; pdfQ: number }> = {
  standard: { maxEdge: 2000, jpegQ: 0.82, pdfQ: 0.7 },
  // Maximum lowers JPEG quality and image size. The PDF raster resolution stays at 150 DPI so official certificates stay readable.
  maximum: { maxEdge: 1600, jpegQ: 0.72, pdfQ: 0.60 },
};
export const PDF_RASTER_DPI = 150;
export const MIN_IMAGE_GAIN = 0.1;
export const MIN_PDF_GAIN = 0.15;
export const MIN_LOSSLESS_GAIN = 0.03;
const MIN_IMAGE_BYTES = 100 * 1024;
const LOSSY_MIN_BYTES = 300 * 1024;
const LOSSY_MAX_PAGES = 150;
const MAX_PDF_BYTES = 60 * 1024 * 1024;
const SCAN_MAX_PATH_OPS = 30;
const MAX_RASTER_EDGE_PX = 6000;

// ───────────────────────────── pure decisions ─────────────────────────────

/** Largest size that keeps the aspect ratio with the long edge <= maxEdge. Never upscales. */
export function fitWithin(width: number, height: number, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scaled: scale < 1 };
}

/** True when `candidate` is at least `minGain` (fraction) smaller than `original`. */
export const isWorthKeeping = (original: number, candidate: number, minGain: number) =>
  candidate > 0 && candidate <= original * (1 - minGain);

export interface PdfPageProbe {
  hasText: boolean;
  imageOps: number;
  pathOps: number;
}
/** A page is "scanned" when it has no text and is made of pictures, not vector drawing. */
export const isScannedPage = (p: PdfPageProbe) => !p.hasText && p.imageOps > 0 && p.pathOps <= SCAN_MAX_PATH_OPS;

export function nameForMime(name: string, mime: string): string {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : '';
  if (!ext || !name) return name;
  const base = name.replace(/\.[^./\\]+$/, '');
  const cur = (name.match(/\.([^./\\]+)$/)?.[1] || '').toLowerCase();
  return cur === ext || (ext === 'jpg' && cur === 'jpeg') ? name : `${base}.${ext}`;
}

// ───────────────────────────── images ─────────────────────────────

export interface RenderedImage {
  hasAlpha: boolean;
  encode(mime: 'image/jpeg' | 'image/png', quality: number): Promise<Blob>;
}
export interface DecodedImage {
  width: number;
  height: number;
  render(width: number, height: number): Promise<RenderedImage>;
  close(): void;
}
export interface ImageCodec {
  decode(blob: Blob): Promise<DecodedImage>;
}

export interface Outcome {
  blob: Blob;
  method: CompressResult['method'];
  skippedReason?: string;
}

const COMPRESSIBLE_IMAGE = /^image\/(jpeg|jpg|png|webp|bmp|x-ms-bmp)$/;

export async function compressImageBlob(
  codec: ImageCodec,
  blob: Blob,
  level: Exclude<CompressionLevel, 'off'>,
  maxEdgeOverride?: number,
): Promise<Outcome> {
  const keep = (skippedReason: string): Outcome => ({ blob, method: 'none', skippedReason });
  if (!COMPRESSIBLE_IMAGE.test(blob.type)) return keep('not-a-compressible-image'); // gif (maybe animated), svg, heic ...
  if (blob.size < MIN_IMAGE_BYTES) return keep('already-small');
  const profile = PROFILES[level];
  const img = await codec.decode(blob);
  try {
    const { width, height } = fitWithin(img.width, img.height, maxEdgeOverride ?? profile.maxEdge);
    const rendered = await img.render(width, height);
    const mime = rendered.hasAlpha ? 'image/png' : 'image/jpeg';
    const out = await rendered.encode(mime, profile.jpegQ);
    return isWorthKeeping(blob.size, out.size, MIN_IMAGE_GAIN) ? { blob: out, method: 'image' } : keep('not-smaller');
  } finally {
    img.close();
  }
}

export const browserImageCodec: ImageCodec = {
  async decode(blob) {
    // createImageBitmap applies the EXIF orientation by default, so phone photos stay upright.
    const bmp = await createImageBitmap(blob);
    return {
      width: bmp.width,
      height: bmp.height,
      close: () => bmp.close(),
      async render(width, height) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no 2d canvas');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bmp, 0, 0, width, height);
        let hasAlpha = false;
        if (blob.type !== 'image/jpeg') {
          const px = ctx.getImageData(0, 0, width, height).data;
          for (let i = 3; i < px.length; i += 4) {
            if (px[i] < 255) {
              hasAlpha = true;
              break;
            }
          }
        }
        return {
          hasAlpha,
          encode: (mime, quality) =>
            new Promise<Blob>((resolve, reject) =>
              canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), mime, quality),
            ),
        };
      },
    };
  },
};

// ───────────────────────────── PDFs ─────────────────────────────

export interface PdfRenderer {
  numPages: number;
  probe(pageNo: number): Promise<PdfPageProbe>;
  /** Renders the page at `dpi` as a JPEG. widthPt/heightPt = the visible page size in points. */
  render(pageNo: number, dpi: number, quality: number): Promise<{ jpeg: Uint8Array; widthPt: number; heightPt: number }>;
  destroy(): Promise<void>;
}
export type PdfRendererFactory = (bytes: Uint8Array) => Promise<PdfRenderer>;

export interface CanvasLike {
  ctx: any;
  toJpeg(quality: number): Promise<Uint8Array>;
  release(): void;
}

/** pdf.js based renderer. `canvasFactory` differs between the browser and the node tests. */
export async function createPdfjsRenderer(
  pdfjs: any,
  data: Uint8Array,
  canvasFactory: (w: number, h: number) => CanvasLike & { canvas: unknown },
): Promise<PdfRenderer> {
  const task = pdfjs.getDocument({ data: data.slice(), useSystemFonts: true });
  const doc = await task.promise;
  const OPS = pdfjs.OPS || {};
  const imageOpCodes = new Set(
    ['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintImageXObjectRepeat', 'paintJpegXObject']
      .map((k) => OPS[k])
      .filter((v) => typeof v === 'number'),
  );
  return {
    numPages: doc.numPages,
    async probe(n) {
      const page = await doc.getPage(n);
      try {
        const tc = await page.getTextContent();
        if (tc.items.some((i: any) => typeof i.str === 'string' && i.str.trim())) return { hasText: true, imageOps: 0, pathOps: 0 };
        const list = await page.getOperatorList();
        let imageOps = 0;
        let pathOps = 0;
        for (const fn of list.fnArray as number[]) {
          if (imageOpCodes.has(fn)) imageOps++;
          else if (fn === OPS.constructPath) pathOps++;
        }
        return { hasText: false, imageOps, pathOps };
      } finally {
        page.cleanup();
      }
    },
    async render(n, dpi, quality) {
      const page = await doc.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(dpi / 72, MAX_RASTER_EDGE_PX / Math.max(base.width, base.height));
        const vp = page.getViewport({ scale });
        const c = canvasFactory(Math.ceil(vp.width), Math.ceil(vp.height));
        try {
          c.ctx.fillStyle = '#fff';
          c.ctx.fillRect(0, 0, Math.ceil(vp.width), Math.ceil(vp.height));
          await page.render({ canvasContext: c.ctx, viewport: vp, canvas: c.canvas }).promise;
          return { jpeg: await c.toJpeg(quality), widthPt: base.width, heightPt: base.height };
        } finally {
          c.release();
        }
      } finally {
        page.cleanup();
      }
    },
    destroy: () => task.destroy(),
  };
}

export const browserPdfRenderer: PdfRendererFactory = async (bytes) => {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string;
  return createPdfjsRenderer(pdfjs, bytes, (w, h) => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    return {
      canvas,
      ctx,
      toJpeg: (q) =>
        new Promise<Uint8Array>((resolve, reject) =>
          canvas.toBlob(
            (b) => (b ? b.arrayBuffer().then((ab) => resolve(new Uint8Array(ab)), reject) : reject(new Error('encode failed'))),
            'image/jpeg',
            q,
          ),
        ),
      release: () => {
        canvas.width = 1; // free the bitmap
        canvas.height = 1;
      },
    };
  });
};

const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function hasBytes(hay: Uint8Array, needle: string): boolean {
  const n = ascii(needle);
  const first = n[0];
  outer: for (let i = 0; i <= hay.length - n.length; i++) {
    if (hay[i] !== first) continue;
    for (let j = 1; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
}

export interface PdfOptions {
  level: Exclude<CompressionLevel, 'off'>;
  renderer?: PdfRendererFactory;
  onProgress?: (fraction: number, label: string) => void;
}
export interface PdfOutcome {
  bytes: Uint8Array;
  method: CompressResult['method'];
  skippedReason?: string;
}

/** Lossless rewrite with object streams. Returns null when it did not help or anything looks off. */
async function losslessPass(bytes: Uint8Array): Promise<Uint8Array | null> {
  const src = await PDFDocument.load(bytes, { updateMetadata: false }); // encrypted files throw here
  const out = await src.save({ useObjectStreams: true });
  if (!isWorthKeeping(bytes.length, out.length, MIN_LOSSLESS_GAIN)) return null;
  if (out.length <= 20 * 1024 * 1024) {
    const check = await PDFDocument.load(out, { updateMetadata: false });
    if (check.getPageCount() !== src.getPageCount()) return null;
  }
  return out;
}

/** Re-render an all-scanned PDF. Returns null when not applicable or not worth it. */
async function scanPass(bytes: Uint8Array, opts: PdfOptions): Promise<Uint8Array | null> {
  if (bytes.length < LOSSY_MIN_BYTES) return null;
  const factory = opts.renderer ?? browserPdfRenderer;
  const r = await factory(bytes);
  try {
    if (r.numPages < 1 || r.numPages > LOSSY_MAX_PAGES) return null;
    for (let n = 1; n <= r.numPages; n++) {
      if (!isScannedPage(await r.probe(n))) return null; // any text/vector page: leave the file alone
      if (n % 4 === 0) await yieldToMain();
    }
    const src = await PDFDocument.load(bytes, { updateMetadata: false });
    if (src.getPageCount() !== r.numPages) return null;
    const out = await PDFDocument.create({ updateMetadata: false });
    const title = src.getTitle();
    if (title) out.setTitle(title);
    const keywords = src.getKeywords();
    if (keywords) out.setKeywords(keywords.split(/\s+/).filter(Boolean));
    for (let n = 1; n <= r.numPages; n++) {
      opts.onProgress?.((n - 1) / r.numPages, `Compressing scan: page ${n} of ${r.numPages}`);
      const { jpeg, widthPt, heightPt } = await r.render(n, PDF_RASTER_DPI, PROFILES[opts.level].pdfQ);
      const img = await out.embedJpg(jpeg);
      out.addPage([widthPt, heightPt]).drawImage(img, { x: 0, y: 0, width: widthPt, height: heightPt });
      await yieldToMain();
    }
    const saved = await out.save({ useObjectStreams: true });
    return out.getPageCount() === src.getPageCount() && isWorthKeeping(bytes.length, saved.length, MIN_PDF_GAIN) ? saved : null;
  } finally {
    await r.destroy().catch(() => undefined);
  }
}

export async function compressPdfBytes(bytes: Uint8Array, opts: PdfOptions): Promise<PdfOutcome> {
  const keep = (skippedReason: string): PdfOutcome => ({ bytes, method: 'none', skippedReason });
  if (bytes.length > MAX_PDF_BYTES) return keep('too-large');
  if (!hasBytes(bytes.subarray(0, 1024), '%PDF-')) return keep('not-a-pdf');
  if (hasBytes(bytes, '/Encrypt')) return keep('encrypted');
  if (hasBytes(bytes, '/ByteRange')) return keep('signed'); // rewriting would break the signature
  try {
    const scan = await scanPass(bytes, opts);
    if (scan) return { bytes: scan, method: 'pdf-scan' };
  } catch {
    /* fall through to the lossless pass */
  }
  try {
    const lossless = await losslessPass(bytes);
    if (lossless) return { bytes: lossless, method: 'pdf-lossless' };
  } catch {
    return keep('unreadable');
  }
  return keep('not-smaller');
}

// ───────────────────────────── public API ─────────────────────────────

export interface CompressResult {
  blob: Blob;
  dataUrl: string;
  mime: string;
  originalBytes: number;
  compressedBytes: number;
  method: 'none' | 'image' | 'pdf-lossless' | 'pdf-scan';
  skippedReason?: string;
}

export interface CompressOptions {
  tenantId?: string;
  level?: CompressionLevel;
  /** Smaller long edge for logos/signatures stored inside settings. */
  maxEdge?: number;
  onProgress?: (fraction: number, label: string) => void;
  /** Test hooks. */
  imageCodec?: ImageCodec;
  pdfRenderer?: PdfRendererFactory;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader === 'undefined') {
    return blob.arrayBuffer().then((ab) => `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(ab).toString('base64')}`);
  }
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const looksLikePdf = (blob: Blob, name: string) => blob.type === 'application/pdf' || /\.pdf$/i.test(name);

/** Compress a File/Blob/data URL. Never throws: on any problem the original comes back unchanged. */
export async function compressUpload(input: File | Blob | string, opts: CompressOptions = {}): Promise<CompressResult> {
  let original: Blob | undefined;
  let originalUrl: string | undefined;
  const unchanged = async (skippedReason: string): Promise<CompressResult> => {
    const blob = original as Blob;
    return {
      blob,
      dataUrl: originalUrl ?? (await blobToDataUrl(blob)),
      mime: blob.type,
      originalBytes: blob.size,
      compressedBytes: blob.size,
      method: 'none',
      skippedReason,
    };
  };
  try {
    if (typeof input === 'string') {
      originalUrl = input;
      original = await (await fetch(input)).blob();
    } else {
      original = input;
    }
    const level = opts.level ?? getCompressionLevel(opts.tenantId);
    if (level === 'off') return await unchanged('disabled');
    const name = (input as File).name || '';

    let outcome: Outcome;
    if (looksLikePdf(original, name)) {
      const bytes = new Uint8Array(await original.arrayBuffer());
      const r = await compressPdfBytes(bytes, { level, renderer: opts.pdfRenderer, onProgress: opts.onProgress });
      outcome = { blob: r.method === 'none' ? original : new Blob([r.bytes as BlobPart], { type: 'application/pdf' }), method: r.method, skippedReason: r.skippedReason };
    } else {
      const codec = opts.imageCodec ?? (typeof createImageBitmap === 'function' && typeof document !== 'undefined' ? browserImageCodec : undefined);
      if (!codec) return await unchanged('no-image-support');
      outcome = await compressImageBlob(codec, original, level, opts.maxEdge);
    }
    if (outcome.method === 'none') return await unchanged(outcome.skippedReason || 'not-smaller');
    return {
      blob: outcome.blob,
      dataUrl: await blobToDataUrl(outcome.blob),
      mime: outcome.blob.type,
      originalBytes: original.size,
      compressedBytes: outcome.blob.size,
      method: outcome.method,
    };
  } catch {
    if (!original) throw new Error('The file could not be read.'); // nothing to fall back to
    return unchanged('error');
  }
}

// ───────────────────────────── upload-handler helper + UI events ─────────────────────────────

export const COMPRESSION_EVENT = 'bidocs:upload-compression';
export type CompressionEventDetail =
  | { phase: 'start'; name: string }
  | { phase: 'progress'; label: string; fraction: number }
  | { phase: 'done'; name: string; originalBytes: number; compressedBytes: number };

const emit = (detail: CompressionEventDetail) => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(COMPRESSION_EVENT, { detail }));
};

/** "Saved 4.2 MB -> 1.1 MB (74% smaller)" or null when nothing was saved. */
export function savedMessage(originalBytes: number, compressedBytes: number): string | null {
  if (!(compressedBytes < originalBytes)) return null;
  const pct = Math.round((1 - compressedBytes / originalBytes) * 100);
  return `Saved ${formatBytes(originalBytes)} -> ${formatBytes(compressedBytes)} (${pct}% smaller)`;
}

export interface PreparedUpload {
  dataUrl: string;
  /** Size of what will be stored (compressed when it was). */
  sizeBytes: number;
  mime: string;
  /** Original name, with the extension corrected when an image was converted (png -> jpg). */
  fileName: string;
  result: CompressResult;
}

/**
 * Drop-in replacement for "FileReader.readAsDataURL(file)" in upload handlers.
 * Shows the Compressing.../Saved message (UploadCompressionToast) and always resolves with something storable.
 */
// One upload at a time: ten phone photos decoded together would exhaust memory.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T,>(job: () => Promise<T>): Promise<T> => {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
};

export async function prepareUpload(file: File, opts: CompressOptions = {}): Promise<PreparedUpload> {
  const level = opts.level ?? getCompressionLevel(opts.tenantId);
  if (level !== 'off') emit({ phase: 'start', name: file.name });
  let result: CompressResult;
  try {
    result = await serial(() => compressUpload(file, {
      ...opts,
      level,
      onProgress: (fraction, label) => {
        opts.onProgress?.(fraction, label);
        emit({ phase: 'progress', fraction, label });
      },
    }));
  } catch (e) {
    emit({ phase: 'done', name: file.name, originalBytes: file.size, compressedBytes: file.size }); // clear the busy state
    throw e;
  }
  emit({ phase: 'done', name: file.name, originalBytes: result.originalBytes, compressedBytes: result.compressedBytes });
  return {
    dataUrl: result.dataUrl,
    sizeBytes: result.compressedBytes,
    mime: result.mime || file.type,
    fileName: nameForMime(file.name, result.mime),
    result,
  };
}
