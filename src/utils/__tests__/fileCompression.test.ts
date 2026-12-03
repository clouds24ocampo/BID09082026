import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { buildMergedThreeLayerPdfBytes } from '../pdfExportEngine';
import { nodeRasterizer } from './helpers/nodeRasterizer';
import {
  compressImageBlob, compressPdfBytes, compressUpload, createPdfjsRenderer, fitWithin, isScannedPage, isWorthKeeping, nameForMime,
  savedMessage, compressionKey, type ImageCodec, type PdfRendererFactory,
} from '../fileCompression';

const require_ = createRequire(import.meta.url);

/** Real pdf.js renderer (legacy build + @napi-rs/canvas) - same production code as the browser one, node canvas. */
const nodeRenderer: PdfRendererFactory = async (bytes) => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = require_('@napi-rs/canvas');
  return createPdfjsRenderer(pdfjs, bytes, (w, h) => {
    const canvas = createCanvas(w, h);
    return {
      canvas,
      ctx: canvas.getContext('2d'),
      toJpeg: async (q: number) => new Uint8Array(await canvas.encode('jpeg', Math.round(q * 100))),
      release: () => undefined,
    };
  });
};

async function noiseJpeg(w: number, h: number): Promise<Uint8Array> {
  const { createCanvas } = require_('@napi-rs/canvas');
  const canvas = createCanvas(w, h);
  const g = canvas.getContext('2d');
  g.fillStyle = '#f2f2f2';
  g.fillRect(0, 0, w, h);
  const img = g.getImageData(0, 0, w, h);
  let seed = 12345;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const v = 230 + ((seed >>> 24) % 24);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return new Uint8Array(await canvas.encode('jpeg', 95));
}

/** A scanner-like PDF: every page is one big picture, no text. */
async function scannedPdf(pages: number, size: [number, number] = [612, 936], textPage = -1) {
  const doc = await PDFDocument.create();
  doc.setKeywords(['bidocs-own-page-numbers']);
  const jpg = await doc.embedJpg(await noiseJpeg(1700, 2600));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage(size);
    p.drawImage(jpg, { x: 0, y: 0, width: size[0], height: size[1] });
    if (i === textPage) p.drawText('Real selectable text', { x: 50, y: 50, size: 14, font });
  }
  return new Uint8Array(await doc.save());
}

const pageSizes = async (bytes: Uint8Array) => {
  const d = await PDFDocument.load(bytes);
  return d.getPages().map((p) => [p.getWidth(), p.getHeight()]);
};

describe('pure decisions', () => {
  it('fitWithin never upscales and keeps the aspect ratio', () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500, scaled: true });
    expect(fitWithin(1200, 800, 2000)).toEqual({ width: 1200, height: 800, scaled: false });
  });
  it('isWorthKeeping applies the ratio threshold', () => {
    expect(isWorthKeeping(1000, 850, 0.15)).toBe(true);
    expect(isWorthKeeping(1000, 860, 0.15)).toBe(false);
    expect(isWorthKeeping(1000, 0, 0.15)).toBe(false);
  });
  it('isScannedPage: pictures only, no text, little vector art', () => {
    expect(isScannedPage({ hasText: false, imageOps: 1, pathOps: 2 })).toBe(true);
    expect(isScannedPage({ hasText: true, imageOps: 1, pathOps: 0 })).toBe(false);
    expect(isScannedPage({ hasText: false, imageOps: 0, pathOps: 500 })).toBe(false); // blank / vector drawing
    expect(isScannedPage({ hasText: false, imageOps: 1, pathOps: 900 })).toBe(false); // vector drawing with a logo
  });
  it('nameForMime fixes the extension only when the type changed', () => {
    expect(nameForMime('scan.png', 'image/jpeg')).toBe('scan.jpg');
    expect(nameForMime('photo.jpeg', 'image/jpeg')).toBe('photo.jpeg');
    expect(nameForMime('a.pdf', 'application/pdf')).toBe('a.pdf');
  });
  it('savedMessage and the per-company key', () => {
    expect(savedMessage(4_400_000, 1_100_000)).toBe('Saved 4.2 MB -> 1 MB (75% smaller)');
    expect(savedMessage(1000, 1000)).toBeNull();
    expect(compressionKey('t1')).toBe('bidocs_upload_compression_t1');
  });
});

describe('images (injected codec)', () => {
  const big = (type: string, size = 5_000_000) => new Blob([new Uint8Array(size)], { type });
  const codec = (opts: { w: number; h: number; alpha?: boolean; outBytes: number; log?: any[] }): ImageCodec => ({
    decode: async () => ({
      width: opts.w,
      height: opts.h,
      close: () => undefined,
      render: async (w, h) => {
        opts.log?.push({ w, h });
        return { hasAlpha: !!opts.alpha, encode: async (mime) => { opts.log?.push({ mime }); return new Blob([new Uint8Array(opts.outBytes)], { type: mime }); } };
      },
    }),
  });

  it('downscales to 2000 px and re-encodes as JPEG', async () => {
    const log: any[] = [];
    const r = await compressImageBlob(codec({ w: 4000, h: 3000, outBytes: 400_000, log }), big('image/png'), 'standard');
    expect(r.method).toBe('image');
    expect(r.blob.type).toBe('image/jpeg');
    expect(log).toEqual([{ w: 2000, h: 1500 }, { mime: 'image/jpeg' }]);
  });
  it('keeps PNG when the picture has transparency (logos, signatures)', async () => {
    const r = await compressImageBlob(codec({ w: 3000, h: 1000, alpha: true, outBytes: 300_000 }), big('image/png'), 'standard');
    expect(r.blob.type).toBe('image/png');
  });
  it('keeps the original when the result is not at least 10% smaller', async () => {
    const orig = big('image/jpeg', 1_000_000);
    const r = await compressImageBlob(codec({ w: 1000, h: 1000, outBytes: 950_000 }), orig, 'standard');
    expect(r.method).toBe('none');
    expect(r.blob).toBe(orig);
  });
  it('leaves gif, svg and tiny files alone', async () => {
    const c = codec({ w: 10, h: 10, outBytes: 1 });
    expect((await compressImageBlob(c, big('image/gif'), 'standard')).method).toBe('none');
    expect((await compressImageBlob(c, big('image/svg+xml'), 'standard')).method).toBe('none');
    expect((await compressImageBlob(c, big('image/png', 50_000), 'standard')).skippedReason).toBe('already-small');
  });
  it('maximum uses a smaller long edge', async () => {
    const log: any[] = [];
    await compressImageBlob(codec({ w: 4000, h: 3000, outBytes: 100_000, log }), big('image/jpeg'), 'maximum');
    expect(log[0]).toEqual({ w: 1600, h: 1200 });
  });
});

describe('PDFs', () => {
  it('rebuilds a scanned PDF: smaller, same page count, same page size (Legal stays Legal), keyword kept', async () => {
    const src = await scannedPdf(2);
    expect(src.length).toBeGreaterThan(1024 * 1024);
    const r = await compressPdfBytes(src, { level: 'standard', renderer: nodeRenderer });
    expect(r.method).toBe('pdf-scan');
    expect(r.bytes.length).toBeLessThan(src.length * 0.85);
    expect(await pageSizes(r.bytes)).toEqual([[612, 936], [612, 936]]);
    const out = await PDFDocument.load(r.bytes);
    expect(out.getKeywords()).toContain('bidocs-own-page-numbers');
  }, 60_000);

  it('a compressed scan still goes through the existing merge + stamp flow (Legal, same page count)', async () => {
    const r = await compressPdfBytes(await scannedPdf(2), { level: 'standard', renderer: nodeRenderer });
    expect(r.method).toBe('pdf-scan');
    const merged = await buildMergedThreeLayerPdfBytes([{ title: 'Scanned certificate', fileSource: r.bytes }], 'X_ORIGINAL.pdf', undefined, {
      folderCopy: 'ORIGINAL' as const, companyName: 'ACME', signatoryName: 'JANE DOE', projectRefNo: 'PH-1', submissionDate: '2026-11-11', rasterizer: nodeRasterizer,
    });
    const sizes = await pageSizes(merged);
    expect(sizes.length).toBeGreaterThanOrEqual(2);
    expect(sizes.every(([w, h]) => w === 612 && h === 936)).toBe(true);
  }, 90_000);

  it('keeps A4 and Letter scans at their own size too', async () => {
    const r = await compressPdfBytes(await scannedPdf(1, [595.28, 841.89]), { level: 'standard', renderer: nodeRenderer });
    expect(r.method).toBe('pdf-scan');
    const [[w, h]] = await pageSizes(r.bytes);
    expect(w).toBeCloseTo(595.28, 1);
    expect(h).toBeCloseTo(841.89, 1);
  }, 60_000);

  it('never rasterises a PDF that has real text on any page', async () => {
    const src = await scannedPdf(2, [612, 936], 1);
    const r = await compressPdfBytes(src, { level: 'standard', renderer: nodeRenderer });
    expect(r.method).not.toBe('pdf-scan');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: r.bytes.slice() }).promise;
    const text = (await (await doc.getPage(2)).getTextContent()).items.map((i: any) => i.str).join(' ');
    expect(text).toContain('Real selectable text');
  }, 60_000);

  it('never rasterises vector drawings (no text, but not a scan)', async () => {
    const doc = await PDFDocument.create();
    const jpg = await doc.embedJpg(await noiseJpeg(1700, 2600));
    const p = doc.addPage([612, 936]);
    p.drawImage(jpg, { x: 0, y: 0, width: 100, height: 100 });
    for (let i = 0; i < 80; i++) p.drawRectangle({ x: 10 + i * 5, y: 200, width: 3, height: 300, color: rgb(0, 0, 0) });
    const r = await compressPdfBytes(new Uint8Array(await doc.save()), { level: 'standard', renderer: nodeRenderer });
    expect(r.method).not.toBe('pdf-scan');
  }, 60_000);

  it('lossless pass shrinks a bloated file and keeps pages, keywords and text', async () => {
    const doc = await PDFDocument.create();
    doc.setKeywords(['bidocs-own-page-numbers']);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 0; i < 40; i++) doc.addPage([612, 936]).drawText(`Page ${i + 1}`, { x: 50, y: 800, size: 20, font });
    const plain = new Uint8Array(await doc.save({ useObjectStreams: false }));
    const r = await compressPdfBytes(plain, { level: 'standard', renderer: nodeRenderer });
    expect(r.method).toBe('pdf-lossless');
    expect(r.bytes.length).toBeLessThan(plain.length);
    const out = await PDFDocument.load(r.bytes);
    expect(out.getPageCount()).toBe(40);
    expect(out.getKeywords()).toContain('bidocs-own-page-numbers');
    expect(await pageSizes(r.bytes)).toEqual(Array(40).fill([612, 936]));
  });

  it('corrupt, encrypted and signed input comes back untouched', async () => {
    const junk = new TextEncoder().encode('%PDF-1.7 this is not really a pdf');
    expect((await compressPdfBytes(junk, { level: 'standard', renderer: nodeRenderer })).bytes).toBe(junk);
    const enc = new TextEncoder().encode('%PDF-1.7\ntrailer << /Encrypt 5 0 R >>');
    expect((await compressPdfBytes(enc, { level: 'standard' })).skippedReason).toBe('encrypted');
    const sig = new TextEncoder().encode('%PDF-1.7\n<< /Type /Sig /ByteRange [0 1 2 3] >>');
    expect((await compressPdfBytes(sig, { level: 'standard' })).skippedReason).toBe('signed');
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect((await compressPdfBytes(png, { level: 'standard' })).skippedReason).toBe('not-a-pdf');
  });

  it('a renderer that fails mid-way falls back without throwing', async () => {
    const boom: PdfRendererFactory = async () => { throw new Error('no canvas'); };
    const src = await scannedPdf(1);
    const r = await compressPdfBytes(src, { level: 'standard', renderer: boom });
    expect(r.method === 'none' || r.method === 'pdf-lossless').toBe(true);
    expect((await PDFDocument.load(r.bytes)).getPageCount()).toBe(1);
  }, 60_000);
});

describe('compressUpload (public API)', () => {
  it('level off returns the original', async () => {
    const f = new File([new Uint8Array(5000)], 'a.png', { type: 'image/png' });
    const r = await compressUpload(f, { level: 'off' });
    expect(r.method).toBe('none');
    expect(r.skippedReason).toBe('disabled');
    expect(r.compressedBytes).toBe(5000);
    expect(r.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
  });
  it('compresses a scanned PDF File into a PDF data URL and reports sizes', async () => {
    const src = await scannedPdf(1);
    const progress: number[] = [];
    const r = await compressUpload(new File([src as BlobPart], 'scan.pdf', { type: 'application/pdf' }), { level: 'standard', pdfRenderer: nodeRenderer, onProgress: (f) => progress.push(f) });
    expect(r.method).toBe('pdf-scan');
    expect(r.originalBytes).toBe(src.length);
    expect(r.compressedBytes).toBeLessThan(src.length * 0.85);
    expect(r.dataUrl.startsWith('data:application/pdf;base64,')).toBe(true);
    expect(progress.length).toBeGreaterThan(0);
  }, 60_000);
  it('accepts a data URL string and never throws on garbage', async () => {
    const r = await compressUpload('data:application/pdf;base64,AAAA', { level: 'standard' });
    expect(r.method).toBe('none');
    expect(r.dataUrl).toBe('data:application/pdf;base64,AAAA');
  });
  it('no browser image support (node) keeps the original', async () => {
    const f = new File([new Uint8Array(300_000)], 'p.jpg', { type: 'image/jpeg' });
    const r = await compressUpload(f, { level: 'standard' });
    expect(r.method).toBe('none');
    expect(r.blob).toBe(f);
  });
});
