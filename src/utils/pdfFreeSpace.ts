/**
 * Finds empty space on rendered PDF pages so stamps and page numbers never sit on top of text.
 *
 * Pages are rasterised at low resolution (browser: pdf.js; tests inject their own rasteriser), turned into an
 * ink grid, and queried through an integral image so any rectangle can be checked in O(1).
 * All coordinates here are VISIBLE page points with the origin at the TOP-LEFT (raster orientation).
 */

export interface RasterPage {
  /** Visible page size in points (rotation already applied). */
  widthPt: number;
  heightPt: number;
  /** Bitmap size and RGBA pixels (row-major, top-left origin). */
  px: number;
  py: number;
  rgba: Uint8ClampedArray | Uint8Array;
}

/** Renders every page of a PDF at `scale` pixels per point. */
export type Rasterizer = (bytes: Uint8Array, scale: number) => Promise<RasterPage[]>;

/** Grid resolution in points. 4pt keeps a 12pt line of text from slipping between cells. */
export const CELL_PT = 4;
export const RASTER_SCALE = 0.5;

export interface Occupancy {
  widthPt: number;
  heightPt: number;
  cols: number;
  rows: number;
  /** (cols+1) x (rows+1) prefix sums of ink cells. */
  sums: Int32Array;
}

const luminance = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

/** Turn a rendered page into an occupancy map. Background is auto-detected so tinted scans still have free space. */
export function toOccupancy(page: RasterPage): Occupancy {
  const { px, py, rgba } = page;
  const hist = new Uint32Array(256);
  const stride = Math.max(1, Math.floor((px * py) / 40000));
  for (let i = 0; i < px * py; i += stride) {
    const o = i * 4;
    if (rgba[o + 3] > 8) hist[Math.min(255, Math.round(luminance(rgba[o], rgba[o + 1], rgba[o + 2])))]++;
  }
  let bg = 255;
  let best = -1;
  for (let v = 255; v >= 0; v--) {
    if (hist[v] > best) {
      best = hist[v];
      bg = v;
    }
  }
  const threshold = bg - 38;

  const cellPx = Math.max(1, Math.round(CELL_PT * (px / page.widthPt)));
  const cols = Math.ceil(px / cellPx);
  const rows = Math.ceil(py / cellPx);
  const cells = new Uint8Array(cols * rows);
  for (let y = 0; y < py; y++) {
    const rowBase = Math.floor(y / cellPx) * cols;
    for (let x = 0; x < px; x++) {
      const cell = rowBase + Math.floor(x / cellPx);
      if (cells[cell]) continue;
      const o = (y * px + x) * 4;
      if (rgba[o + 3] > 8 && luminance(rgba[o], rgba[o + 1], rgba[o + 2]) < threshold) cells[cell] = 1;
    }
  }

  const sums = new Int32Array((cols + 1) * (rows + 1));
  for (let r = 0; r < rows; r++) {
    let run = 0;
    for (let c = 0; c < cols; c++) {
      run += cells[r * cols + c];
      sums[(r + 1) * (cols + 1) + (c + 1)] = sums[r * (cols + 1) + (c + 1)] + run;
    }
  }
  return { widthPt: page.widthPt, heightPt: page.heightPt, cols, rows, sums };
}

/** Number of ink cells inside a rectangle given in points (top-left origin). */
export function inkInRect(o: Occupancy, x: number, y: number, w: number, h: number): number {
  const c0 = Math.max(0, Math.floor(x / CELL_PT));
  const r0 = Math.max(0, Math.floor(y / CELL_PT));
  const c1 = Math.min(o.cols, Math.ceil((x + w) / CELL_PT));
  const r1 = Math.min(o.rows, Math.ceil((y + h) / CELL_PT));
  if (c1 <= c0 || r1 <= r0) return 0;
  const W = o.cols + 1;
  return o.sums[r1 * W + c1] - o.sums[r0 * W + c1] - o.sums[r1 * W + c0] + o.sums[r0 * W + c0];
}

/** Mark a rectangle as occupied so later elements avoid it (adds a solid block to the grid). */
export function reserve(o: Occupancy, x: number, y: number, w: number, h: number): void {
  const c0 = Math.max(0, Math.floor(x / CELL_PT));
  const r0 = Math.max(0, Math.floor(y / CELL_PT));
  const c1 = Math.min(o.cols, Math.ceil((x + w) / CELL_PT));
  const r1 = Math.min(o.rows, Math.ceil((y + h) / CELL_PT));
  if (c1 <= c0 || r1 <= r0) return;
  // Rebuild prefix sums with the extra block (pages are small, so a rebuild is cheap).
  const W = o.cols + 1;
  const cells = new Uint8Array(o.cols * o.rows);
  for (let r = 0; r < o.rows; r++) {
    for (let c = 0; c < o.cols; c++) {
      cells[r * o.cols + c] = o.sums[(r + 1) * W + c + 1] - o.sums[r * W + c + 1] - o.sums[(r + 1) * W + c] + o.sums[r * W + c];
    }
  }
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) cells[r * o.cols + c] = 1;
  for (let r = 0; r < o.rows; r++) {
    let run = 0;
    for (let c = 0; c < o.cols; c++) {
      run += cells[r * o.cols + c];
      o.sums[(r + 1) * W + c + 1] = o.sums[r * W + c + 1] + run;
    }
  }
}

export interface Spot {
  x: number;
  y: number;
  /** Ink cells overlapped (0 = fully clear). */
  ink: number;
}

export interface FindOptions {
  /** Search area in points (top-left origin). */
  region: { x0: number; y0: number; x1: number; y1: number };
  /** Preferred top-left corner of the box; ties and near-ties go to the closest clear spot. */
  prefer: { x: number; y: number };
  /** Clear border required around the box. */
  pad?: number;
  step?: number;
  /** Rectangles (points, top-left origin) the box must never overlap, whatever the ink says. */
  forbid?: { x: number; y: number; w: number; h: number }[];
}

/** Best position for a w x h box: clear of ink if possible, closest to `prefer`, else least ink. */
export function findSpot(o: Occupancy, w: number, h: number, opts: FindOptions): Spot {
  const pad = opts.pad ?? 4;
  const step = opts.step ?? CELL_PT;
  const { x0, y0, x1, y1 } = opts.region;
  let best: Spot | null = null;
  let bestScore = Infinity;
  for (let y = y0; y + h <= y1 + 0.001; y += step) {
    for (let x = x0; x + w <= x1 + 0.001; x += step) {
      if (opts.forbid?.some((f) => x - pad < f.x + f.w && x + w + pad > f.x && y - pad < f.y + f.h && y + h + pad > f.y)) continue;
      const ink = inkInRect(o, x - pad, y - pad, w + 2 * pad, h + 2 * pad);
      const dx = x - opts.prefer.x;
      const dy = y - opts.prefer.y;
      const score = ink * 1e6 + Math.hypot(dx, dy);
      if (score < bestScore) {
        bestScore = score;
        best = { x, y, ink };
        if (ink === 0 && dx === 0 && dy === 0) return best;
      }
    }
  }
  return best ?? { x: opts.prefer.x, y: opts.prefer.y, ink: 1 };
}

// ---------------------------------------------------------------------------------------------------------------
// Browser rasteriser (pdf.js). Loaded lazily so the ~400 kB library is only fetched when a package is merged.
// ---------------------------------------------------------------------------------------------------------------

export const browserRasterizer: Rasterizer = async (bytes, scale) => {
  const pdfjs = await import('pdfjs-dist');
  const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;

  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const pages: RasterPage[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    pages.push({ widthPt: base.width, heightPt: base.height, px: canvas.width, py: canvas.height, rgba: img.data });
    canvas.width = 1; // release the bitmap
    canvas.height = 1;
    page.cleanup();
    if (n % 6 === 0) await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
  await task.destroy();
  return pages;
};

/** Occupancy maps for every page, or null when analysis is unavailable (callers then use fixed positions). */
export async function analyzePages(bytes: Uint8Array, rasterize: Rasterizer = browserRasterizer): Promise<Occupancy[] | null> {
  try {
    const pages = await rasterize(bytes, RASTER_SCALE);
    return pages.map(toOccupancy);
  } catch (err) {
    console.warn('[PDF] Free-space analysis unavailable, using fixed stamp positions:', err);
    return null;
  }
}
