import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pageRangeFor, countPdfPages } from '../packagePageRanges';
import { buildMergedThreeLayerPdfBytes, ExportDocumentUnit } from '../pdfExportEngine';

const pdfUrl = async (pages: number, landscape = false) => {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage(landscape ? [936, 612] : [612, 936]);
  return `data:application/pdf;base64,${Buffer.from(await d.save()).toString('base64')}`;
};

describe('merged package TOC page ranges', () => {
  it('page 1 is the TOC; each document is one cover page plus its real attached pages; BSD/OSS (0 attached) take a single page', () => {
    // PhilGEPS 3 pages, Ongoing 2, SLCC 1, BSD 0, Section VI 4, OSS 0, NFCC 1
    const attached = [3, 2, 1, 0, 4, 0, 1];
    const texts = attached.map((_, i) => pageRangeFor(attached, i).text);
    expect(texts).toEqual(['Page 2 to 5', 'Page 6 to 8', 'Page 9 to 10', 'Page 11', 'Page 12 to 16', 'Page 17', 'Page 18 to 19']);
    // ranges tile the package with no gap and no overlap
    for (let i = 1; i < attached.length; i++) expect(pageRangeFor(attached, i).start).toBe(pageRangeFor(attached, i - 1).end + 1);
    // total = TOC + covers + attached
    expect(pageRangeFor(attached, attached.length - 1).end).toBe(1 + attached.length + attached.reduce((a, b) => a + b, 0));
  });

  it('counts the real pages of an attachment and 0 for none / unreadable', async () => {
    expect(await countPdfPages(await pdfUrl(5))).toBe(5);
    expect(await countPdfPages(null)).toBe(0);
    expect(await countPdfPages('data:application/pdf;base64,AAAA')).toBe(0);
  });

  it('matches the real merge engine page by page (attached pages are neither dropped nor duplicated)', async () => {
    const pages = [3, 2, 1, 4, 1];
    const units: ExportDocumentUnit[] = [];
    for (let i = 0; i < pages.length; i++) units.push({ title: `Doc ${i + 1}`, documentName: `Doc ${i + 1}`, fileDataUrl: await pdfUrl(pages[i], i === 3) });
    for (let k = 1; k <= units.length; k++) {
      const bytes = await buildMergedThreeLayerPdfBytes(units.slice(0, k), 'toc.pdf', undefined, { folderCopy: 'ORIGINAL' });
      // no cover and no TOC element in node: the package holds exactly the attached pages
      expect((await PDFDocument.load(bytes)).getPageCount(), `first ${k} docs`).toBe(pageRangeFor(pages, k - 1, 0, 0).end);
    }
  });

  it('a document with no attachment still occupies one page (cover or compliance sheet), never zero', async () => {
    const bytes = await buildMergedThreeLayerPdfBytes(
      [{ title: 'Bid Securing Declaration', documentName: 'Bid Securing Declaration', fileDataUrl: null }],
      'bsd.pdf', undefined, { folderCopy: 'ORIGINAL' },
    );
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(pageRangeFor([0], 0).text).toBe('Page 2');
  });
});
