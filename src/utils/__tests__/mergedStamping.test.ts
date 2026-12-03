import { describe, it, expect, beforeAll } from 'vitest';
import { PDFDocument, rgb, degrees } from 'pdf-lib';
import { buildMergedThreeLayerPdfBytes, type ExportDocumentUnit } from '../pdfExportEngine';
import { STAMP_W, STAMP_H, formatSubmissionDateTime } from '../pdfStamping';
import { nodeRasterizer, pageTexts } from './helpers/nodeRasterizer';

/** Source page with solid "content" blocks at known places (source points, top-left origin). */
async function sourcePdf(opts: { w: number; h: number; blocks: [number, number, number, number][]; rotate?: 90 | 180 | 270 }) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([opts.w, opts.h]);
  for (const [x, y, w, h] of opts.blocks) {
    page.drawRectangle({ x, y: opts.h - y - h, width: w, height: h, color: rgb(0.1, 0.1, 0.1) });
  }
  if (opts.rotate) page.setRotation(degrees(opts.rotate));
  return doc.save();
}

const NOW = new Date(2026, 10, 11, 10, 42);
const OPTS = {
  submissionDate: 'November 11, 2026',
  companyName: 'Quantum Cloud Corporation',
  signatoryName: 'Jamaica Azutea',
  projectRefNo: 'PhilGEPS-13207699',
  now: NOW,
  rasterizer: nodeRasterizer,
};

/** Bounding box (points, top-left origin) of pixels matching `test`, from a 1px-per-point render. */
async function colorBox(bytes: Uint8Array, pageIndex: number, test: (r: number, g: number, b: number) => boolean) {
  const [page] = (await nodeRasterizer(bytes, 1)).slice(pageIndex, pageIndex + 1);
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let y = 0; y < page.py; y++) {
    for (let x = 0; x < page.px; x++) {
      const o = (y * page.px + x) * 4;
      if (test(page.rgba[o], page.rgba[o + 1], page.rgba[o + 2])) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const isStampBlue = (r: number, g: number, b: number) => r < 50 && g < 80 && b > 110 && b - r > 70;
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe('merged package stamping', () => {
  let units: ExportDocumentUnit[];
  let bytes: Record<string, Uint8Array>;
  // Where the dark content blocks land on the merged Legal pages: [pageIndex, x, y, w, h] in points.
  let content: [number, number, number, number, number][];

  beforeAll(async () => {
    // 0: huge scan (2x Legal) with content over most of the page, free space bottom-right
    const huge = await sourcePdf({ w: 1224, h: 1872, blocks: [[100, 100, 1000, 1200]] });
    // 1: Letter, content top 60%
    const letter = await sourcePdf({ w: 612, h: 792, blocks: [[50, 50, 512, 450]] });
    // 2: landscape A4
    const a4 = await sourcePdf({ w: 842, h: 595, blocks: [[40, 40, 700, 300]] });
    // 3: rotated Letter page
    const rotated = await sourcePdf({ w: 612, h: 792, blocks: [[50, 50, 300, 500]], rotate: 90 });
    // 4: official PhilGEPS certificate (A4 portrait), kept as-is
    const philgeps = await sourcePdf({ w: 595, h: 842, blocks: [[60, 60, 475, 500], [440, 640, 100, 100]] });

    units = [
      { title: 'Uploaded Huge Scan', fileSource: huge },
      { title: 'Uploaded Letter', fileSource: letter },
      { title: 'Uploaded A4 Landscape', fileSource: a4 },
      { title: 'Uploaded Rotated', fileSource: rotated },
      { title: 'PhilGEPS Platinum Certificate', fileSource: philgeps, isPristineAttachment: true },
    ];
    // expected content boxes on merged pages (same fit-and-centre rule as the engine)
    const fit = (srcW: number, srcH: number, vw: number, vh: number) => {
      const [tw, th] = vw >= vh ? [936, 612] : [612, 936];
      const k = Math.min(tw / vw, th / vh);
      return { k, bx: (tw - vw * k) / 2, by: (th - vh * k) / 2, tw, th, srcW, srcH };
    };
    const h = fit(1224, 1872, 1224, 1872);
    const l = fit(612, 792, 612, 792);
    const a = fit(842, 595, 842, 595);
    content = [
      [0, h.bx + 100 * h.k, h.by + 100 * h.k, 1000 * h.k, 1200 * h.k],
      [1, l.bx + 50 * l.k, l.by + 50 * l.k, 512 * l.k, 450 * l.k],
      [2, a.bx + 40 * a.k, a.by + 40 * a.k, 700 * a.k, 300 * a.k],
      [4, 60, 60, 475, 500],
      [4, 440, 640, 100, 100],
    ];

    bytes = {};
    for (const copy of ['ORIGINAL', 'COPY_1', 'COPY_2'] as const) {
      bytes[copy] = await buildMergedThreeLayerPdfBytes(units, `x_${copy}.pdf`, undefined, { ...OPTS, folderCopy: copy });
    }
  }, 120_000);

  it('keeps every uploaded page at Legal size and leaves the PhilGEPS page exactly as uploaded', async () => {
    const doc = await PDFDocument.load(bytes.ORIGINAL);
    const sizes = doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
    expect(sizes.slice(0, 4)).toEqual([[612, 936], [612, 936], [936, 612], [936, 612]]);
    expect(sizes[4]).toEqual([595, 842]);
  });

  it.each(['ORIGINAL', 'COPY_1', 'COPY_2'])('%s: the stamp has the same physical size on every page (never shrinks)', async (copy) => {
    for (let i = 0; i < 5; i++) {
      const box = await colorBox(bytes[copy], i, isStampBlue);
      expect(box, `page ${i + 1} has a stamp`).not.toBeNull();
      expect(Math.abs(box!.w - STAMP_W)).toBeLessThanOrEqual(3);
      expect(Math.abs(box!.h - STAMP_H)).toBeLessThanOrEqual(3);
    }
  });

  it('never places the stamp over page content, including on the PhilGEPS page and its QR area', async () => {
    for (let i = 0; i < 5; i++) {
      const stamp = (await colorBox(bytes.COPY_1, i, isStampBlue))!;
      for (const [pg, x, y, w, h] of content) {
        if (pg !== i) continue;
        expect(overlaps(stamp, { x, y, w, h }), `stamp on page ${i + 1} overlaps content`).toBe(false);
      }
    }
  });

  it('numbers every page: package number in the middle, document number at the lower right, no overlap with content', async () => {
    const pages = await pageTexts(bytes.ORIGINAL);
    expect(pages).toHaveLength(5);
    pages.forEach((p, i) => {
      const pkg = p.items.find((t) => t.str === `Page ${i + 1} of 5`);
      const doc = p.items.find((t) => /^PAGE \d+ OF \d+$/.test(t.str));
      expect(pkg, `package number on page ${i + 1}`).toBeTruthy();
      expect(doc, `document number on page ${i + 1}`).toBeTruthy();
      expect(p.items.filter((t) => /^Page \d+ of \d+$/.test(t.str))).toHaveLength(1); // no duplicate, no garbling
      expect(pkg!.x).toBeLessThan(p.width / 2 + 40); // starts left of / near the middle
      expect(doc!.x).toBeGreaterThan(p.width / 2); // right half
      for (const [pg, x, y, w, h] of content) {
        if (pg !== i) continue;
        const inside = (t: { x: number; y: number }) => t.x > x && t.x < x + w && t.y > y && t.y < y + h;
        expect(inside(pkg!)).toBe(false);
        expect(inside(doc!)).toBe(false);
      }
    });
    // Each document restarts its own count
    expect(pages.map((p) => p.items.find((t) => /^PAGE \d+ OF \d+$/.test(t.str))!.str)).toEqual(Array(5).fill('PAGE 1 OF 1'));
  });

  it('stamp and watermark wording: date and time of submission, no "BAC COMPLIANT", copy number in the watermark', async () => {
    const when = formatSubmissionDateTime('November 11, 2026', NOW);
    expect(when).toBe('November 11, 2026, 10:42 AM');
    for (const [copy, mark] of [['ORIGINAL', 'ORIGINAL BID DOCUMENT'], ['COPY_1', 'CERTIFIED TRUE COPY 1'], ['COPY_2', 'CERTIFIED TRUE COPY 2']] as const) {
      const text = (await pageTexts(bytes[copy])).flatMap((p) => p.items.map((i) => i.str)).join('\n');
      expect(text).not.toMatch(/BAC COMPLIANT/i);
      expect(text).toContain(`Date & Time of Submission: ${when}`);
      expect(text).toContain(mark);
      expect(text).toContain('Signed by: Jamaica Azutea');
    }
    const first = (await pageTexts(bytes.COPY_2))[0].items.map((i) => i.str).join('\n');
    expect(first).toContain('COPY 2 (SECOND CERTIFIED TRUE COPY)');
  });

  it('PhilGEPS pages get a stamp and numbers but no watermark', async () => {
    const pages = await pageTexts(bytes.COPY_1);
    const philgeps = pages[4].items.map((i) => i.str).join('\n');
    expect(philgeps).toContain('* CERTIFIED TRUE COPY *');
    expect(philgeps).not.toContain('CERTIFIED TRUE COPY 1');
  });

  it('formats submission times from the common input shapes', () => {
    expect(formatSubmissionDateTime('2026-08-30T14:05', NOW)).toBe('August 30, 2026, 2:05 PM');
    expect(formatSubmissionDateTime('August 30, 2026 at 02:00 PM', NOW)).toBe('August 30, 2026, 02:00 PM');
    expect(formatSubmissionDateTime('2026-08-30', NOW)).toBe('August 30, 2026, 10:42 AM');
    expect(formatSubmissionDateTime(undefined, NOW)).toBe('November 11, 2026, 10:42 AM');
  });
});
