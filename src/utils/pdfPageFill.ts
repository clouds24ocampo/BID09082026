import { PDFDocument, PDFPage } from 'pdf-lib';

/**
 * Page-fill layout pass for the hand-positioned pdf-lib generators.
 *
 * Generators draw with absolute coordinates, so short documents end up with a large blank band
 * between the content and the signatory footer. `createFillDoc` records every draw call per page;
 * `applyPageFill` then redistributes the spare vertical space so the content runs down to the footer.
 *
 * The space is NOT applied as a uniform zoom (that made header bands, rows and text lines balloon).
 * Instead the page body is cut into segments and only some of them may grow:
 *   - rigid: dark bands (table headers, total bars), text blocks (lines keep their natural pitch), images;
 *   - rows:  light table rows / cards. They grow in height and their text stays vertically centred;
 *   - gaps:  the white space between rigid blocks and rows. It grows by a bounded amount.
 * Header and footer zones, font sizes and x-positions are never touched, so nothing can overlap horizontally.
 */

type DrawMethod = 'drawText' | 'drawLine' | 'drawRectangle' | 'drawImage';
const DRAW_METHODS: ReadonlySet<string> = new Set<DrawMethod>(['drawText', 'drawLine', 'drawRectangle', 'drawImage']);

interface Op { method: DrawMethod; args: any[] }
interface Recorder { page: PDFPage; ops: Op[] }

const RECORDERS = new WeakMap<PDFDocument, Recorder[]>();

/** Body zone (points) between the header block and the footer divider, per orientation. */
const bodyZone = (width: number, height: number) =>
  width > height ? { top: 514, bottom: 112 } : { top: 838, bottom: 116 };

/** Base for the hardest stage: a table row may reach (MAX_FILL_STRETCH + 0.5)x its height on a very sparse page. pdfWhitespace.test.ts needs this to keep every blank band under 25%. */
export const MAX_FILL_STRETCH = 3;
/**
 * Growth limits tried in order, [row growth as a fraction of its height, extra points per gap]: the gentlest set that
 * leaves the page reasonably full wins, so only very sparse pages are stretched hard.
 */
const GROWTH_STAGES: [number, number][] = [[0.6, 30], [1.1, 60], [1.7, 100], [MAX_FILL_STRETCH - 0.5, 160]];
/** Space left unused between content and footer is acceptable up to this fraction of the page height. */
const ACCEPT_LEFTOVER = 0.08;
/** Content separated from the main block by more than this is treated as detached (left in place). */
const CLUSTER_GAP = 70;
/** Text lines closer than this belong to one paragraph and keep their natural pitch. */
const TIGHT_GAP = 9;
const BOTTOM_PAD = 6;

/** Vertical extent [bottom, top] of a recorded draw call. */
const extent = (op: Op): [number, number] => {
  const o = op.args[0] ?? {};
  switch (op.method) {
    case 'drawText': {
      const size = op.args[1]?.size ?? 12;
      const y = op.args[1]?.y ?? 0;
      return [y - size * 0.22, y + size * 0.78];
    }
    case 'drawLine': {
      const { start, end } = o;
      return [Math.min(start.y, end.y), Math.max(start.y, end.y)];
    }
    case 'drawRectangle':
      return [o.y ?? 0, (o.y ?? 0) + (o.height ?? 0)];
    default: // drawImage: (image, opts)
      return [op.args[1]?.y ?? 0, (op.args[1]?.y ?? 0) + (op.args[1]?.height ?? 0)];
  }
};

/** Wrap addPage so every page is recorded; drawing is deferred until applyPageFill. */
export const createFillDoc = async (): Promise<PDFDocument> => {
  const doc = await PDFDocument.create();
  const recorders: Recorder[] = [];
  RECORDERS.set(doc, recorders);
  const addPage = doc.addPage.bind(doc);
  doc.addPage = ((...a: any[]) => {
    const page: PDFPage = (addPage as any)(...a);
    const rec: Recorder = { page, ops: [] };
    recorders.push(rec);
    return new Proxy(page, {
      get(target, prop) {
        if (typeof prop === 'string' && DRAW_METHODS.has(prop)) {
          return (...args: any[]) => { rec.ops.push({ method: prop as DrawMethod, args }); };
        }
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  }) as typeof doc.addPage;
  return doc;
};

/** True for a dark fill (table header bands, total bars): these keep their natural height. */
const isDarkFill = (c: any): boolean => {
  if (!c || typeof c !== 'object') return false;
  if ('red' in c) return 0.299 * c.red + 0.587 * c.green + 0.114 * c.blue < 0.4;
  if ('gray' in c) return c.gray < 0.4;
  return false;
};

/** A light table row or card: it may grow, and the text inside it stays centred. */
const isRow = (op: Op): boolean => {
  if (op.method !== 'drawRectangle') return false;
  const r = op.args[0] ?? {};
  return !isDarkFill(r.color) && r.height >= 14 && r.height <= 140 && r.width >= 40;
};

interface Seg { a: number; b: number; kind: 'rigid' | 'row' | 'gap'; add: number; nb: number; na: number }

/** Index of the smallest row rectangle that contains the text's baseline and x, or -1. */
const rowOf = (ops: Op[], ext: [number, number][], rows: number[], op: Op): number => {
  const x = op.args[1]?.x ?? 0;
  const y = op.args[1]?.y ?? 0;
  let best = -1;
  for (const i of rows) {
    const r = ops[i].args[0];
    if (y < ext[i][0] || y > ext[i][1] || x < r.x - 0.5 || x > r.x + r.width + 0.5) continue;
    if (best < 0 || ext[i][1] - ext[i][0] < ext[best][1] - ext[best][0]) best = i;
  }
  return best;
};

/**
 * Cuts the cluster into segments (top to bottom) and decides how much each may grow so the cluster gains `extra`
 * points. Returns the segments; their `add` sums to less than `extra` when everything is already at its limit.
 */
const planGrowth = (ops: Op[], ext: [number, number][], cluster: Set<number>, rows: number[], extra: number, pageHeight: number): Seg[] => {
  const rigid: [number, number][] = [];
  for (const i of cluster) {
    const op = ops[i];
    if (op.method === 'drawText') {
      if (rowOf(ops, ext, rows, op) < 0) rigid.push([...ext[i]]);
    } else if (op.method === 'drawImage') {
      rigid.push([...ext[i]]);
    } else if (op.method === 'drawRectangle' && !rows.includes(i)) {
      if (isDarkFill(op.args[0]?.color) || (op.args[0]?.height ?? 0) < 14) rigid.push([...ext[i]]);
    }
  }
  // intervals closer than TIGHT_GAP merge: a paragraph keeps its line pitch
  rigid.sort((p, q) => q[1] - p[1]);
  const merged: [number, number][] = [];
  for (const iv of rigid) {
    const last = merged[merged.length - 1];
    if (last && iv[1] >= last[0] - TIGHT_GAP) last[0] = Math.min(last[0], iv[0]);
    else merged.push(iv);
  }

  const ys = [...new Set([...cluster].flatMap((i) => ext[i]))].sort((p, q) => q - p);
  const segs: Seg[] = [];
  for (let k = 0; k + 1 < ys.length; k++) {
    const b = ys[k];
    const a = ys[k + 1];
    if (b - a < 0.01) continue;
    const mid = (a + b) / 2;
    let kind: Seg['kind'] = 'gap';
    if (merged.some(([lo, hi]) => mid >= lo && mid <= hi)) kind = 'rigid';
    else if (rows.some((i) => mid >= ext[i][0] && mid <= ext[i][1])) kind = 'row';
    segs.push({ a, b, kind, add: 0, nb: 0, na: 0 });
  }

  const weight = (s: Seg) => (s.kind === 'row' ? s.b - s.a : s.b - s.a + 8);
  const spread = (rowGrow: number, gapAdd: number) => {
    const cap = (s: Seg) => (s.kind === 'rigid' ? 0 : s.kind === 'row' ? (s.b - s.a) * rowGrow : s.b - s.a < 5 ? 0 : gapAdd);
    const want = Math.min(extra, segs.reduce((t, s) => t + cap(s), 0));
    // water-filling: every growable segment gets lambda * weight, bounded by its cap
    let lo = 0;
    let hi = 1e4;
    for (let n = 0; n < 60; n++) {
      const mid = (lo + hi) / 2;
      if (segs.reduce((t, s) => t + Math.min(cap(s), mid * weight(s)), 0) < want) lo = mid; else hi = mid;
    }
    for (const s of segs) s.add = Math.min(cap(s), hi * weight(s));
    return segs.reduce((t, s) => t + s.add, 0);
  };
  for (const [rowGrow, gapAdd] of GROWTH_STAGES) {
    if (extra - spread(rowGrow, gapAdd) <= pageHeight * ACCEPT_LEFTOVER) break;
  }
  let above = 0;
  for (const s of segs) {
    s.nb = s.b - above;
    above += s.add;
    s.na = s.a - above;
  }
  return segs;
};

/** Replay recorded draw calls onto the real pages, redistributing spare space between content and footer. */
export const applyPageFill = (doc: PDFDocument): void => {
  const recorders = RECORDERS.get(doc);
  if (!recorders) return;
  RECORDERS.delete(doc);

  for (const { page, ops } of recorders) {
    const { width, height } = page.getSize();
    const zone = bodyZone(width, height);
    const ext = ops.map(extent);

    // Body ops sit fully inside the zone; header ops sit above it, footer ops below it.
    const bodyIdx = ops.map((_, i) => i).filter((i) => ext[i][1] <= zone.top && ext[i][0] >= zone.bottom);
    const byTop = [...bodyIdx].sort((a, b) => ext[b][1] - ext[a][1]);

    let contentTop = -Infinity;
    let contentBottom = Infinity;
    const cluster = new Set<number>();
    for (const i of byTop) {
      if (cluster.size && ext[i][1] < contentBottom - CLUSTER_GAP) break;
      cluster.add(i);
      contentTop = Math.max(contentTop, ext[i][1]);
      contentBottom = Math.min(contentBottom, ext[i][0]);
    }

    let segs: Seg[] = [];
    let rows: number[] = [];
    if (cluster.size && contentTop > contentBottom) {
      const detachedTop = Math.max(zone.bottom, ...bodyIdx.filter((i) => !cluster.has(i)).map((i) => ext[i][1]));
      const target = detachedTop > zone.bottom ? detachedTop + 12 : zone.bottom + BOTTOM_PAD;
      const extra = target < contentBottom ? contentBottom - target : 0;
      if (extra > 0.5) {
        rows = [...cluster].filter((i) => isRow(ops[i]));
        segs = planGrowth(ops, ext, cluster, rows, extra, height);
      }
    }
    const used = segs.reduce((t, s) => t + s.add, 0);

    // Piecewise-linear map old y -> new y: top anchored, everything below the last segment shifts by `used`.
    const grown = used > 0.01;
    const mapY = (y: number): number => {
      if (!grown || y >= contentTop) return y;
      for (const s of segs) {
        if (y <= s.b && y >= s.a) return s.b === s.a ? s.nb : s.nb - ((s.b - y) / (s.b - s.a)) * (s.nb - s.na);
      }
      return y - used;
    };

    ops.forEach((op, i) => {
      if (!grown || !cluster.has(i)) { (page as any)[op.method](...op.args); return; }
      const [a0, a1] = op.args;
      switch (op.method) {
        case 'drawText': {
          const r = rowOf(ops, ext, rows, op);
          if (r >= 0) {
            // text inside a growing row keeps its line pitch and its place relative to the row centre
            const centre = (mapY(ext[r][0]) + mapY(ext[r][1])) / 2;
            page.drawText(a0, { ...a1, y: centre + (a1.y - (ext[r][0] + ext[r][1]) / 2) });
          } else {
            page.drawText(a0, { ...a1, y: mapY(a1.y) });
          }
          break;
        }
        case 'drawLine':
          page.drawLine({ ...a0, start: { ...a0.start, y: mapY(a0.start.y) }, end: { ...a0.end, y: mapY(a0.end.y) } });
          break;
        case 'drawRectangle': {
          const top = mapY(a0.y + a0.height);
          const bottom = mapY(a0.y);
          page.drawRectangle({ ...a0, y: bottom, height: top - bottom });
          break;
        }
        default: // drawImage keeps its size; anchor its top edge
          page.drawImage(a0, { ...a1, y: mapY(a1.y + a1.height) - a1.height });
      }
    });
  }
};
