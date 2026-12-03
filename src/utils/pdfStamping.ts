import {
  PDFDocument, PDFFont, PDFPage, StandardFonts, degrees, rgb,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix, type PDFArray,
} from 'pdf-lib';
import { type Occupancy, findSpot, reserve } from './pdfFreeSpace';

/**
 * Stamps, watermark and page numbers for merged bid packages.
 *
 * Everything is drawn in VISIBLE page space (rotation and crop box already handled), at one fixed physical size
 * on every page, so a stamp looks identical on a Legal form, an A4 scan or a rotated upload.
 * Position comes from free-space analysis: elements go where there is no ink; the page numbers keep to the
 * bottom margin, the stamp takes the nearest clear area (bottom first, then anywhere, top included).
 */

export type StampColor = 'blue' | 'red' | 'purple' | 'black' | 'green';
export type FolderCopy = 'ORIGINAL' | 'COPY_1' | 'COPY_2';

export const getStampColorRgb = (color?: StampColor) => {
  switch (color) {
    case 'red': return rgb(0.82, 0.12, 0.12);
    case 'purple': return rgb(0.48, 0.12, 0.65);
    case 'black': return rgb(0.12, 0.12, 0.14);
    case 'green': return rgb(0.06, 0.48, 0.16);
    case 'blue':
    default: return rgb(0.08, 0.22, 0.55);
  }
};

/** Fixed physical sizes (points) shared by every page. */
export const STAMP_W = 210;
export const STAMP_H = 56;
const EDGE = 12;
/** Stamp sizes tried in order when the page has little free space. */
const STAMP_SCALES = [1, 0.82, 0.68];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const clock = (d: Date) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
const dayOf = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

/**
 * "November 11, 2026, 10:42 AM". Uses the date and time given for the submission when there is one;
 * a date without a time gets the time the package is generated, so a time is always shown.
 */
export function formatSubmissionDateTime(raw?: string | null, now: Date = new Date()): string {
  const text = (raw || '').trim();
  if (!text) return `${dayOf(now)}, ${clock(now)}`;

  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), iso[4] ? Number(iso[4]) : now.getHours(), iso[5] ? Number(iso[5]) : now.getMinutes());
    return `${dayOf(d)}, ${clock(d)}`;
  }
  const at = /^(.*?)\s+at\s+(\d{1,2}:\d{2}\s*(?:AM|PM)?)/i.exec(text);
  if (at) return `${at[1].trim()}, ${at[2].toUpperCase().replace(/\s+/g, ' ')}`;
  const timed = /^(.*?[0-9]{4}),?\s+(\d{1,2}:\d{2}\s*(?:AM|PM)?)$/i.exec(text);
  if (timed) return `${timed[1].trim()}, ${timed[2].toUpperCase().replace(/\s+/g, ' ')}`;
  return `${text}, ${clock(now)}`;
}

interface Geometry {
  /** Visible width/height in points. */
  vw: number;
  vh: number;
  /** visible (y up) -> raw page space */
  matrix: [number, number, number, number, number, number];
}

function geometryOf(page: PDFPage): Geometry {
  const box = page.getCropBox();
  const W = box.width;
  const H = box.height;
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  let m: Geometry['matrix'];
  let vw = W;
  let vh = H;
  switch (rot) {
    case 90: m = [0, 1, -1, 0, W, 0]; vw = H; vh = W; break;
    case 180: m = [-1, 0, 0, -1, W, H]; break;
    case 270: m = [0, -1, 1, 0, 0, H]; vw = H; vh = W; break;
    default: m = [1, 0, 0, 1, 0, 0];
  }
  m[4] += box.x;
  m[5] += box.y;
  return { vw, vh, matrix: m };
}

function inVisibleSpace(page: PDFPage, g: Geometry, draw: () => void) {
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...g.matrix));
  draw();
  page.pushOperators(popGraphicsState());
}

export interface OverlayOptions {
  folderCopy?: FolderCopy;
  stampColor?: StampColor;
  companyName?: string;
  signatoryName?: string;
  projectRefNo?: string;
  /** Raw submission date/time text; formatted by formatSubmissionDateTime. */
  submissionDate?: string;
  /** Injectable clock (tests). */
  now?: Date;
}

export interface PageOverlayInfo {
  /** Official PhilGEPS certificates: no watermark (keeps its verification QR clean); stamp and numbers still go in clear space. */
  philgeps: boolean;
  /** 1-based page inside its own document, and that document's page count. */
  docPage: number;
  docPages: number;
  /** The page already prints its own "PAGE n OF m" (generated forms): the per-document number is not added a second time. */
  ownDocNumber?: boolean;
}

/** Content scale used to free a clean band at the bottom of a page that is packed edge to edge. */
const BAND_SCALE = 0.9;

/**
 * Shrinks everything already on the page (anchored at the top, centred) so the bottom ~9% is empty. Only for pages with no
 * rotation and no crop offset (every page the merge engine builds). Wraps the existing content streams in q ... Q.
 */
function shrinkContentForBand(pdfDoc: PDFDocument, page: PDFPage, g: Geometry, k: number): boolean {
  if (g.matrix.some((v, i) => v !== [1, 0, 0, 1, 0, 0][i])) return false;
  try {
    const ctx = pdfDoc.context;
    page.node.normalize();
    const contents = page.node.Contents() as PDFArray | undefined;
    if (!contents || typeof (contents as PDFArray).insert !== 'function') return false;
    const tx = (g.vw - g.vw * k) / 2;
    const ty = g.vh * (1 - k);
    contents.insert(0, ctx.register(ctx.stream(`q ${k} 0 0 ${k} ${tx.toFixed(3)} ${ty.toFixed(3)} cm\n`)));
    contents.push(ctx.register(ctx.stream('\nQ\n')));
    return true;
  } catch {
    return false;
  }
}

const bodyFit = (font: PDFFont, text: string, size: number, maxW: number) => {
  let s = size;
  while (s > 4 && font.widthOfTextAtSize(text, s) > maxW) s -= 0.2;
  return s;
};

/** Draw watermark, page numbers and stamp on every page. `occupancy` (same page order) enables empty-space placement. */
export async function applyOverlays(
  pdfDoc: PDFDocument,
  infos: PageOverlayInfo[],
  occupancy: (Occupancy | null)[] | null,
  options: OverlayOptions,
  yieldToMain: () => Promise<void> = async () => undefined,
): Promise<void> {
  const pages = pdfDoc.getPages();
  const total = pages.length;
  if (total === 0) return;

  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const copy = options.folderCopy;
  const color = getStampColorRgb(options.stampColor);
  const when = formatSubmissionDateTime(options.submissionDate, options.now);
  const signatory = (options.signatoryName || 'Authorized Managing Officer').slice(0, 36);
  const ref = options.projectRefNo || 'PhilGEPS-2026';
  const company = (options.companyName || 'AUTHORIZED BIDDER').toUpperCase().slice(0, 42);

  for (let i = 0; i < total; i++) {
    if (i > 0 && i % 8 === 0) await yieldToMain();
    const page = pages[i];
    try {
    const info = infos[i] ?? { philgeps: false, docPage: i + 1, docPages: total };
    const g = geometryOf(page);
    const occ = occupancy?.[i] ?? null;

    // ---- 1. Page numbers: centre = whole package, lower right = this document ----
    const centerText = `Page ${i + 1} of ${total}`;
    const hasDocNo = info.docPages > 0 && !info.ownDocNumber; // covers belong to no document; generated forms already print their own
    const docText = `PAGE ${info.docPage} OF ${info.docPages}`;
    const cSize = 7.5;
    const dSize = 7;
    const cW = Math.round(bold.widthOfTextAtSize(centerText, cSize) + 18);
    const dW = Math.round(bold.widthOfTextAtSize(docText, dSize) + 10);
    const cH = 14;
    const dH = 12;
    const band = { y0: g.vh - 64, y1: g.vh - 3 }; // bottom margin, top-left origin

    const centerIdeal = { x: (g.vw - cW) / 2, y: g.vh - 7 - cH };
    const docIdeal = { x: g.vw - EDGE - 12 - dW, y: g.vh - 8 - dH };
    let cPos = centerIdeal;
    let dPos = docIdeal;
    let cClear = true;
    let dClear = true;
    if (occ) {
      const c = findSpot(occ, cW, cH, {
        region: { x0: Math.max(EDGE, centerIdeal.x - 70), x1: Math.min(g.vw - EDGE, centerIdeal.x + cW + 70), y0: band.y0, y1: band.y1 },
        prefer: centerIdeal, pad: 2, step: 2,
      });
      cPos = c;
      cClear = c.ink === 0;
      reserve(occ, c.x - 3, c.y - 3, cW + 6, cH + 6);
      const d = !hasDocNo ? { ...docIdeal, ink: 0 } : findSpot(occ, dW, dH, {
        region: { x0: Math.max(EDGE, docIdeal.x - 120), x1: g.vw - EDGE, y0: band.y0, y1: band.y1 },
        prefer: docIdeal, pad: 2, step: 2,
      });
      dPos = d;
      dClear = d.ink === 0;
      if (hasDocNo) reserve(occ, d.x - 3, d.y - 3, dW + 6, dH + 6);
    }

    // ---- 2. Stamp (all three copy types) ----
    // Try full size, then smaller; the first clear area wins. On a page packed edge to edge the smallest size goes
    // where it covers least, on an opaque white backing, so it never prints on top of text as an unreadable smear.
    let stampPos: { x: number; y: number } | null = null;
    let stampScale = 1;
    let stampClear = true;
    if (copy) {
      stampPos = { x: (g.vw - STAMP_W) / 2, y: g.vh - 24 - STAMP_H };
      if (occ) {
        let best: { x: number; y: number; ink: number; s: number } | null = null;
        for (const s of STAMP_SCALES) {
          const w = STAMP_W * s;
          const h = STAMP_H * s;
          const spot = findSpot(occ, w, h, {
            region: { x0: EDGE, x1: g.vw - EDGE, y0: EDGE, y1: g.vh - EDGE },
            prefer: { x: (g.vw - w) / 2, y: g.vh - 24 - h }, pad: 4, step: 4,
            forbid: [{ x: cPos.x, y: cPos.y, w: cW, h: cH }, ...(hasDocNo ? [{ x: dPos.x, y: dPos.y, w: dW, h: dH }] : [])],
          });
          if (!best || spot.ink < best.ink) best = { ...spot, s };
          if (spot.ink === 0) break;
        }
        stampPos = best!;
        stampScale = best!.s;
        stampClear = best!.ink === 0;
        reserve(occ, best!.x - 2, best!.y - 2, STAMP_W * stampScale + 4, STAMP_H * stampScale + 4);
      }
    }

    // A page with no clear space for the stamp (a scan or form printed to the edges): shrink its content a little and put the
    // stamp and both numbers in the clean band that opens at the bottom, so nothing is ever printed over the content.
    // Official PhilGEPS certificates are never scaled; they keep the smallest-stamp-on-white fallback.
    if (copy && occ && !stampClear && !info.philgeps && info.docPages > 0 && shrinkContentForBand(pdfDoc, page, g, BAND_SCALE)) {
      const bandTop = g.vh * (1 - BAND_SCALE);
      cPos = { x: (g.vw - cW) / 2, y: g.vh - 7 - cH };
      dPos = { x: g.vw - EDGE - 12 - dW, y: g.vh - 8 - dH };
      cClear = true;
      dClear = true;
      stampScale = Math.min(1, (bandTop - 7 - cH - 10) / STAMP_H);
      stampPos = { x: (g.vw - STAMP_W * stampScale) / 2, y: g.vh - 7 - cH - 6 - STAMP_H * stampScale };
      stampClear = true;
    }

    inVisibleSpace(page, g, () => {
      const pdfY = (top: number, h: number) => g.vh - top - h;

      // Watermark: diagonal, readable but behind-the-scenes (not on official PhilGEPS certificates).
      if (copy && !info.philgeps) {
        const status = copy === 'ORIGINAL' ? 'ORIGINAL BID DOCUMENT' : copy === 'COPY_1' ? 'CERTIFIED TRUE COPY 1' : 'CERTIFIED TRUE COPY 2';
        const lines = [
          { text: status, font: bold, size: g.vw > 700 ? 26 : 22, offset: 18 },
          { text: company, font: bold, size: g.vw > 700 ? 13 : 11, offset: -2 },
          { text: `REF: ${ref}  |  ${when}`, font: regular, size: g.vw > 700 ? 10.5 : 9, offset: -19 },
        ];
        const theta = (30 * Math.PI) / 180;
        const cos = Math.cos(theta);
        const sin = Math.sin(theta);
        const cx = g.vw / 2;
        const cy = g.vh / 2;
        for (const l of lines) {
          const size = bodyFit(l.font, l.text, l.size, g.vw * 0.8);
          const w = l.font.widthOfTextAtSize(l.text, size);
          page.drawText(l.text, {
            x: cx - (w / 2) * cos - l.offset * sin,
            y: cy - (w / 2) * sin + l.offset * cos,
            size, font: l.font, color: rgb(0.36, 0.42, 0.64), opacity: 0.3, rotate: degrees(30),
          });
        }
      }

      // Page numbers (a white backing is used only if the margin is completely full of content).
      const backing = (x: number, y: number, w: number, h: number) =>
        page.drawRectangle({ x, y: pdfY(y, h), width: w, height: h, color: rgb(1, 1, 1) });
      if (!cClear) backing(cPos.x, cPos.y, cW, cH);
      page.drawRectangle({ x: cPos.x, y: pdfY(cPos.y, cH), width: cW, height: cH, borderColor: rgb(0.8, 0.82, 0.88), borderWidth: 0.6 });
      page.drawText(centerText, {
        x: cPos.x + (cW - bold.widthOfTextAtSize(centerText, cSize)) / 2, y: pdfY(cPos.y, cH) + 3.5,
        size: cSize, font: bold, color: rgb(0.12, 0.16, 0.25),
      });
      if (hasDocNo) {
        if (!dClear) backing(dPos.x, dPos.y, dW, dH);
        page.drawText(docText, {
          x: dPos.x + 5, y: pdfY(dPos.y, dH) + 3, size: dSize, font: bold, color: rgb(0.3, 0.34, 0.44),
        });
      }

      // Stamp (drawn in its own coordinate system so one scale factor resizes everything)
      if (copy && stampPos) {
        const isOrig = copy === 'ORIGINAL';
        const header = isOrig ? '* OFFICIAL ORIGINAL BID DOCUMENT *' : '* CERTIFIED TRUE COPY *';
        const sub = isOrig ? 'OFFICIAL SUBMISSION COPY' : copy === 'COPY_1' ? 'COPY 1 (FIRST CERTIFIED TRUE COPY)' : 'COPY 2 (SECOND CERTIFIED TRUE COPY)';
        const padX = 8;
        const inner = STAMP_W - 2 * padX;
        const x = 0;
        const y = 0;

        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(stampScale, 0, 0, stampScale, stampPos.x, pdfY(stampPos.y, STAMP_H * stampScale)));
        // Opaque backing: always under the stamp, so nothing printed beneath can show through and overlap it.
        page.drawRectangle({ x, y, width: STAMP_W, height: STAMP_H, color: rgb(1, 1, 1), opacity: stampClear ? 0.9 : 1 });
        page.drawRectangle({ x, y, width: STAMP_W, height: STAMP_H, borderColor: color, borderWidth: 1.4 });
        page.drawRectangle({ x: x + 2.5, y: y + 2.5, width: STAMP_W - 5, height: STAMP_H - 5, borderColor: color, borderWidth: 0.6 });

        const hSize = bodyFit(bold, header, 7.8, inner);
        page.drawText(header, { x: x + (STAMP_W - bold.widthOfTextAtSize(header, hSize)) / 2, y: y + STAMP_H - 13, size: hSize, font: bold, color });
        const sSize = bodyFit(bold, sub, 6.4, inner);
        page.drawText(sub, { x: x + (STAMP_W - bold.widthOfTextAtSize(sub, sSize)) / 2, y: y + STAMP_H - 22, size: sSize, font: bold, color });

        const meta = [
          { text: `Date & Time of Submission: ${when}`, font: regular, size: 5.8, dy: 32 },
          { text: `Signed by: ${signatory}`, font: regular, size: 5.8, dy: 40.5 },
          { text: `Ref: ${ref}`, font: bold, size: 5.5, dy: 49 },
        ];
        for (const m of meta) {
          page.drawText(m.text, { x: x + padX, y: y + STAMP_H - m.dy, size: bodyFit(m.font, m.text, m.size, inner), font: m.font, color });
        }
        page.pushOperators(popGraphicsState());
      }
    });
    } catch (err) {
      // One unreadable page must not cancel the stamps and numbers on every other page.
      console.warn(`[PDF] Could not stamp page ${i + 1}:`, err);
    }
  }
}
