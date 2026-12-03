import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { buildMergedThreeLayerPdfBytes, OWN_PAGE_NUMBERS_KEYWORD } from '../pdfExportEngine';
import type { RasterPage, Rasterizer } from '../pdfFreeSpace';

const require_ = createRequire(import.meta.url);

async function render(bytes: Uint8Array, scale: number) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = require_('@napi-rs/canvas');
  const doc = await pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true }).promise;
  const pages: (RasterPage & { text: string[] })[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g as any, viewport: vp, canvas: canvas as any }).promise;
    const img = g.getImageData(0, 0, canvas.width, canvas.height);
    const text = (await page.getTextContent()).items.map((i: any) => i.str as string);
    pages.push({ widthPt: base.width, heightPt: base.height, px: canvas.width, py: canvas.height, rgba: img.data, text });
  }
  return pages;
}

const nodeRasterizer: Rasterizer = async (bytes, scale) => (await render(bytes, scale)).map(({ text: _t, ...p }) => p);

/** Lowest row (in points from the top) that has ink inside the x-range [x0, x1] points. */
function lowestInk(p: RasterPage, x0: number, x1: number): number {
  const k = p.px / p.widthPt;
  for (let y = p.py - 1; y >= 0; y--) {
    for (let x = Math.floor(x0 * k); x < Math.min(p.px, Math.ceil(x1 * k)); x++) {
      const o = (y * p.px + x) * 4;
      if (p.rgba[o] < 200 || p.rgba[o + 1] < 200 || p.rgba[o + 2] < 200) return y / k;
    }
  }
  return -1;
}

/** A page whose text runs margin to margin and top to bottom: there is no clear place for a stamp. */
async function packedPage(w = 612, h = 936) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([w, h]);
  for (let y = h - 14; y > 6; y -= 9) p.drawText('PACKED SCAN TEXT RUNS FROM EDGE TO EDGE xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', { x: 4, y, size: 8, font: f });
  return d.save();
}

const opts = { folderCopy: 'ORIGINAL' as const, companyName: 'ACME', signatoryName: 'JANE DOE', projectRefNo: 'PH-1', submissionDate: '2026-11-11', rasterizer: nodeRasterizer };

describe('stamp and page numbers on packed pages', () => {
  it('a page with no clear space is shrunk so the stamp and numbers sit in a clean band, not on the content', async () => {
    const out = await buildMergedThreeLayerPdfBytes([{ title: 'Dense scan', fileSource: await packedPage() }], 'X_ORIGINAL.pdf', undefined, opts);
    const [page] = await render(out, 1);
    expect([page.widthPt, page.heightPt]).toEqual([612, 936]);
    // left strip (x 4..120): only original content can be there. It must end above the band, not run to the bottom edge.
    expect(lowestInk(page, 4, 120)).toBeLessThan(936 - 80);
    // the stamp is really present, in the band
    expect(page.text.join(' ')).toContain('OFFICIAL ORIGINAL BID DOCUMENT');
    expect(page.text.join(' ')).toContain('Page 1 of 1');
  });

  it('a page that already has free space is NOT shrunk', async () => {
    const d = await PDFDocument.create();
    const f = await d.embedFont(StandardFonts.Helvetica);
    d.addPage([612, 936]).drawText('Short page', { x: 60, y: 880, size: 20, font: f });
    const out = await buildMergedThreeLayerPdfBytes([{ title: 'Short', fileSource: await d.save() }], 'X_ORIGINAL.pdf', undefined, opts);
    const [page] = await render(out, 1);
    // content stays at its original place: the title is still at the very top
    expect(lowestInk(page, 4, 120)).toBeGreaterThanOrEqual(0);
    expect(page.text.join(' ')).toContain('Short page');
  });

  it('official PhilGEPS pages are never scaled', async () => {
    const out = await buildMergedThreeLayerPdfBytes([{ title: 'PhilGEPS Platinum Certificate', fileSource: await packedPage(612, 792) }], 'X_ORIGINAL.pdf', undefined, opts);
    const [page] = await render(out, 1);
    expect([page.widthPt, page.heightPt]).toEqual([612, 792]); // kept as uploaded
    expect(lowestInk(page, 4, 60)).toBeGreaterThan(792 - 20); // content still runs to the bottom edge
  });

  it('generated forms that print their own "PAGE n OF m" do not get a second per-document number', async () => {
    const make = async (own: boolean) => {
      const d = await PDFDocument.create();
      const f = await d.embedFont(StandardFonts.Helvetica);
      d.addPage([612, 936]).drawText('Section VI', { x: 60, y: 880, size: 20, font: f });
      if (own) d.setKeywords([OWN_PAGE_NUMBERS_KEYWORD]);
      return d.save();
    };
    const plain = await buildMergedThreeLayerPdfBytes([{ title: 'Upload A', fileSource: await make(false) }], 'X_ORIGINAL.pdf', undefined, opts);
    const own = await buildMergedThreeLayerPdfBytes([{ title: 'Generated B', fileSource: await make(true) }], 'X_ORIGINAL.pdf', undefined, opts);
    expect((await render(plain, 1))[0].text.join(' ')).toContain('PAGE 1 OF 1');
    expect((await render(own, 1))[0].text.join(' ')).not.toContain('PAGE 1 OF 1');
    expect((await render(own, 1))[0].text.join(' ')).toContain('Page 1 of 1'); // the package number is always there
  });
});
