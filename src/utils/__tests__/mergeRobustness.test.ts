import { describe, it, expect } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { buildMergedThreeLayerPdfBytes } from '../pdfExportEngine';

const textPdf = async (w: number, h: number, pages = 1) => {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([w, h]).drawText('content', { x: 40, y: h - 60, size: 12, font: f });
  return d.save();
};
const blankPdf = async (w: number, h: number) => { const d = await PDFDocument.create(); d.addPage([w, h]); return d.save(); };
const opts = { folderCopy: 'ORIGINAL' as const, rasterizer: async () => { throw new Error('no raster in node'); } };

describe('merge robustness', () => {
  it('a page without a content stream does not break the merge', async () => {
    const bytes = await buildMergedThreeLayerPdfBytes(
      [{ title: 'Blank scan', fileSource: await blankPdf(612, 936) }, { title: 'Text', fileSource: await textPdf(612, 936) }],
      'x_ORIGINAL.pdf', undefined, opts);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  it('oversized official PhilGEPS/legal scan is fitted onto Legal so all pages match', async () => {
    const bytes = await buildMergedThreeLayerPdfBytes(
      [{ title: 'PhilGEPS Platinum Certificate', fileSource: await textPdf(2480, 3508) }, { title: 'Other', fileSource: await textPdf(612, 936) }],
      'x_ORIGINAL.pdf', undefined, opts);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPages().map((p) => [p.getWidth(), p.getHeight()])).toEqual([[612, 936], [612, 936]]);
  });

  it('standard-size PhilGEPS certificate is kept as uploaded (Letter)', async () => {
    const bytes = await buildMergedThreeLayerPdfBytes(
      [{ title: 'PhilGEPS Platinum Certificate', fileSource: await textPdf(612, 792) }], 'x_ORIGINAL.pdf', undefined, opts);
    const p = (await PDFDocument.load(bytes)).getPage(0);
    expect([p.getWidth(), p.getHeight()]).toEqual([612, 792]);
  });

  it('single standalone form is not stamped; copy packages are', async () => {
    const src = await textPdf(612, 936);
    const plain = await buildMergedThreeLayerPdfBytes([{ title: 'BOQ', fileSource: src }], 'boq.pdf');
    const stamped = await buildMergedThreeLayerPdfBytes([{ title: 'BOQ', fileSource: src }], 'boq_ORIGINAL.pdf', undefined, opts);
    const page = async (b: Uint8Array) => (await PDFDocument.load(b)).getPage(0).node.normalizedEntries().Contents;
    const len = async (b: Uint8Array) => { const d = await PDFDocument.load(b); return d.getPage(0).node.Contents() ? b.length : 0; };
    expect(await page(plain)).toBeDefined();
    expect(await len(stamped)).toBeGreaterThan(await len(plain));
  });
});
