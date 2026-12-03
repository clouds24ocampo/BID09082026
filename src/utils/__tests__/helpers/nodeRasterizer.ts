import { createRequire } from 'module';
import type { Rasterizer, RasterPage } from '../../pdfFreeSpace';

/** Node page rasteriser for tests (pdf.js legacy build + @napi-rs/canvas), same contract as the browser one. */
const require_ = createRequire(import.meta.url);

export const nodeRasterizer: Rasterizer = async (bytes, scale) => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = require_('@napi-rs/canvas');
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true });
  const doc = await task.promise;
  const out: RasterPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g as never, viewport: vp, canvas: canvas as never }).promise;
    const img = g.getImageData(0, 0, canvas.width, canvas.height);
    out.push({ widthPt: base.width, heightPt: base.height, px: canvas.width, py: canvas.height, rgba: img.data });
  }
  await task.destroy();
  return out;
};

/** Text items of every page with their position (points, top-left origin, visible orientation). */
export async function pageTexts(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: bytes.slice(), useSystemFonts: true });
  const doc = await task.promise;
  const pages: { width: number; height: number; items: { str: string; x: number; y: number }[] }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    pages.push({
      width: vp.width,
      height: vp.height,
      items: (content.items as { str: string; transform: number[] }[])
        .filter((i) => i.str.trim())
        .map((i) => ({ str: i.str, x: i.transform[4], y: vp.height - i.transform[5] })),
    });
  }
  await task.destroy();
  return pages;
}
