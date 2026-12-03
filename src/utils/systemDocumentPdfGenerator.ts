import { PDFDocument, rgb, StandardFonts, PDFPage, PDFFont } from 'pdf-lib';
import { Tenant, DocumentVaultItem } from '../types';
import { loadPdfData, loadVaultItems } from './vaultIndexedDB';
import { generateQrCodeDataUrl } from './qrCodeGenerator';
import { isFormLDetailedEstimates, isMajorEquipmentDoc, isFinancialEnvelopeDoc } from './envelopeClassification';
import { numberToWords } from './numberToWords';
import { specLines } from './cleanSpecText';
import { corporateSlotOfRequest, findVaultDocForSlot, isMayorsPermitRequest } from './vaultDocMatch';
import { createFillDoc, applyPageFill } from './pdfPageFill';
import { loadSectionVi, loadDetailedEstimates, estimateLumpSums, materialCents, laborCentsOf, logisticsCentsOf, equipmentCentsOf, otherCentsOf, peso, scheduleItemCents, formatPeso } from './projectFinancials';
import { getOpportunityProjects } from './opportunityProjects';
import { isSafeLocalFetchUrl } from './safeUrl';

// Standard Dimensions in Points (72 dpi)
// Landscape Legal: 13" x 8.5" = 936pt x 612pt
// Portrait Legal: 8.5" x 13" = 612pt x 936pt
const LEGAL_LANDSCAPE: [number, number] = [936, 612];
const LEGAL_PORTRAIT: [number, number] = [612, 936];

export const sanitizePdfText = (text: string | null | undefined): string => {
  if (!text) return '';
  return String(text)
    .replace(/₱/g, 'PHP ')
    .replace(/✔/g, '[COMPLIANT]')
    .replace(/•/g, '-')
    .replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/≈/g, '~').replace(/≠/g, '!=').replace(/→/g, '->')
    .replace(/[—–]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xB0\xB1\xB5\xD7\t\n\r]/g, ' ') // keep WinAnsi degree, plus-minus, micro, multiply
    .trim();
};


/** Same value as OWN_PAGE_NUMBERS_KEYWORD in pdfExportEngine (kept literal here to avoid an import cycle). */
const OWN_PAGE_NUMBERS_KEYWORD = 'bidocs-own-page-numbers';

/** Generated pages stop here when external PDFs were appended after them (those pages are never framed). */
const FRAME_LIMIT = new WeakMap<PDFDocument, number>();

/**
 * Thin outer page border like the standard printed forms. It sits 14pt from the left, right and top edges and ends on the
 * footer rule at 32pt, so it never touches generated content (36pt margin) and leaves the bottom 32pt free for the running
 * footer and for the stamp engine's page numbers (those sit 7-21pt from the bottom edge; see pdfStampBand / pdfFooterCollision tests).
 */
export const FRAME_INSET = { side: 14, top: 14, bottom: 32 };
const drawPageFrames = (pdfDoc: PDFDocument) => {
  const pages = pdfDoc.getPages();
  const limit = Math.min(pages.length, FRAME_LIMIT.get(pdfDoc) ?? pages.length);
  for (let i = 0; i < limit; i++) {
    const { width, height } = pages[i].getSize();
    pages[i].drawRectangle({
      x: FRAME_INSET.side, y: FRAME_INSET.bottom,
      width: width - 2 * FRAME_INSET.side, height: height - FRAME_INSET.top - FRAME_INSET.bottom,
      borderColor: rgb(0.32, 0.35, 0.4), borderWidth: 0.7,
    });
  }
};

export const exportPdfDocAsDataUri = async (pdfDoc: PDFDocument, opts: { frame?: boolean } = {}): Promise<string> => {
  applyPageFill(pdfDoc);
  if (opts.frame !== false) drawPageFrames(pdfDoc);
  try {
    return await pdfDoc.saveAsBase64({ dataUri: true });
  } catch (_) {
    const bytes = await pdfDoc.save();
    let binary = '';
    const len = bytes.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return `data:application/pdf;base64,${btoa(binary)}`;
  }
};


export interface DocResolveContext {
  tenant: Tenant | null;
  tenantId?: string;
  activeProject?: any;
  projectRefNo?: string;
  projectTitle?: string;
  procuringEntity?: string;
  vaultDocs?: DocumentVaultItem[];
  folderCopy?: string;
}

/**
 * Universal project-isolated data loader from localStorage:
 * Strictly checks candidate keys matching this specific project (refNo, oppId, title).
 * NEVER scans localStorage with wildcards and NEVER falls back to generic keys,
 * ensuring 100% strict multi-project isolation with zero cross-project data leakage.
 */
const getStoredData = <T>(prefixes: string[], tenantId: string, keys: (string | undefined | null)[], fallback: T): T => {
  const candidateKeys: string[] = [];
  keys.filter(Boolean).forEach(k => {
    if (k && k !== 'default') {
      candidateKeys.push(k);
      prefixes.forEach(p => {
        candidateKeys.push(`${p}_${tenantId}_${k}`);
        candidateKeys.push(`${p}_${k}`);
        const sanitized = k.replace(/[^a-zA-Z0-9]/g, '_');
        if (sanitized !== k) {
          candidateKeys.push(`${p}_${tenantId}_${sanitized}`);
          candidateKeys.push(`${p}_${sanitized}`);
        }
      });
    }
  });

  // For enterprise-wide pools (personnel, equipment, org_chart), fallback to tenant pool if no project-specific override exists
  const corporatePoolPrefixes = [
    'bidocs_key_personnel', 'bidocs_personnel',
    'bidocs_equipment', 'bidocs_major_equipment',
    'bidocs_org_chart'
  ];
  prefixes.forEach(p => {
    if (corporatePoolPrefixes.includes(p)) {
      candidateKeys.push(`${p}_${tenantId}`);
    }
  });

  for (const key of candidateKeys) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed !== null && parsed !== undefined) {
          if (Array.isArray(parsed) && parsed.length > 0) return parsed as T;
          if (typeof parsed === 'object' && Object.keys(parsed).length > 0) return parsed as T;
        }
      }
    } catch (_) {}
  }

  return fallback;
};

/**
 * Every id a template may have scoped this project's saved data under: the reference number, the project id, and the
 * id / reference of the matching Opportunity (the Key Personnel template scopes by opportunity id). Same project only.
 */
export const templateScopeKeys = (ctx: DocResolveContext, tenantId: string): string[] => {
  const ids: (string | undefined)[] = [ctx.projectRefNo, ctx.activeProject?.id, ctx.activeProject?.refNo];
  try {
    const ref = (ctx.projectRefNo || ctx.activeProject?.refNo || '').trim().toLowerCase();
    const id = ctx.activeProject?.id;
    if (ref || id) {
      for (const p of getOpportunityProjects(tenantId)) {
        if ((ref && (p.refNo || '').trim().toLowerCase() === ref) || (id && p.id === id)) ids.push(p.id, p.refNo);
      }
    }
  } catch (_) { /* opportunities unreadable: the ref and id above still apply */ }
  return Array.from(new Set(ids.filter((x): x is string => !!x && x !== 'default')));
};

const formatCurrency = (num: number | string): string => {
  const n = typeof num === 'string' ? parseFloat(num.replace(/[^0-9.]/g, '')) : num;
  if (isNaN(n) || n === 0) return 'PHP 0.00';
  return `PHP ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatNumber = (num: number | string): string => {
  const n = typeof num === 'string' ? parseFloat(num.replace(/[^0-9.]/g, '')) : num;
  if (isNaN(n)) return '0.00';
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

/**
 * Wraps text cleanly into multiple lines that fit within maxWidth
 */
const wrapText = (text: string, maxWidth: number, font: PDFFont, fontSize: number): string[] => {
  if (!text) return [];
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines: string[] = [];
  let currentLine = '';

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const testWidth = font.widthOfTextAtSize(testLine, fontSize);
    if (testWidth <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) lines.push(currentLine);
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let partialWord = '';
        for (const char of word) {
          if (font.widthOfTextAtSize(partialWord + char, fontSize) <= maxWidth) {
            partialWord += char;
          } else {
            lines.push(partialWord);
            partialWord = char;
          }
        }
        currentLine = partialWord;
      } else {
        currentLine = word;
      }
    }
  }
  if (currentLine) lines.push(currentLine);
  return lines;
}

export interface ProseBlock {
  text: string;
  bold?: boolean;
  /** Left indent in points. */
  indent?: number;
  /** Font size relative to the fitted body size. */
  scale?: number;
  align?: 'left' | 'center';
  /** Extra space after the block, in multiples of the font size. */
  gap?: number;
}

/**
 * Lays out legal prose with full word-wrapping (never truncated) at the largest font size
 * that fits `height`, so short forms use the whole page instead of a few tiny lines.
 */
const layoutProse = (
  fontReg: PDFFont,
  fontBold: PDFFont,
  blocks: ProseBlock[],
  box: { x: number; width: number; height: number; maxSize?: number; minSize?: number }
) => {
  const measure = (size: number) => {
    let h = 0;
    const laid = blocks.map((b) => {
      const sz = size * (b.scale ?? 1);
      const font = b.bold ? fontBold : fontReg;
      const lines = wrapText(sanitizePdfText(b.text), box.width - (b.indent ?? 0), font, sz);
      const lineH = sz * 1.5;
      h += lines.length * lineH + size * (b.gap ?? 0.8);
      return { b, sz, font, lines, lineH };
    });
    return { h, laid };
  };
  let size = box.maxSize ?? 12;
  const min = box.minSize ?? 7;
  let m = measure(size);
  while (m.h > box.height && size > min) { size -= 0.25; m = measure(size); }
  return {
    size,
    height: m.h,
    /** Draws the blocks downward from `top`; returns the y just below the last line. */
    draw: (page: PDFPage, top: number) => {
      let y = top;
      for (const { b, sz, font, lines, lineH } of m.laid) {
        for (const line of lines) {
          y -= lineH;
          const w = font.widthOfTextAtSize(line, sz);
          const x = b.align === 'center' ? box.x + (box.width - w) / 2 : box.x + (b.indent ?? 0);
          page.drawText(line, { x, y: y + lineH * 0.25, size: sz, font, color: rgb(0.1, 0.15, 0.22) });
        }
        y -= size * (b.gap ?? 0.8);
      }
      return y;
    },
  };
};

/** Company name in the footer bar, shrunk or cut so it never runs into the centred document title. */
const drawFooterCompany = (p: PDFPage, name: string, font: PDFFont, limitX: number) => {
  const maxW = limitX - 36 - 10;
  let size = 7.5;
  while (size > 6 && font.widthOfTextAtSize(name, size) > maxW) size -= 0.25;
  let t = name;
  while (t.length > 4 && font.widthOfTextAtSize(t, size) > maxW) t = t.slice(0, -2);
  p.drawText(t === name ? t : `${t.trimEnd()}...`, { x: 36, y: 22, size, font, color: rgb(0.1, 0.1, 0.1) });
};

/** Font size (down to `min`) at which `text` fits `maxW`; used for one-line cells so values are never cut off. */
const fitSize = (font: PDFFont, text: string, size: number, maxW: number, min = 5.2): number => {
  let sz = size;
  while (sz > min && font.widthOfTextAtSize(text, sz) > maxW) sz -= 0.2;
  return sz;
};

/** Description text for a table cell: pasted LaTeX/glued headings cleaned, one wrapped block per spec line. */
const wrapSpec = (text: unknown, width: number, font: PDFFont, size: number, fallback: string): string[] => {
  const specs = specLines(text || fallback);
  const lines = specs.length > 1 ? specs.map((l, k) => (k === 0 ? l : `- ${l}`)) : specs.length ? specs : [fallback];
  return lines.flatMap((l) => wrapText(sanitizePdfText(l), width, font, size));
};

/**
 * Government-form fill-in rows: numbered, ruled, empty rows from the last data row down to the
 * footer, so a short table still uses the whole page. Returns the y below the last row drawn.
 */
const drawBlankRows = (
  page: PDFPage,
  fontReg: PDFFont,
  opts: { startX: number; colWidths: number[]; fromY: number; startIndex: number; rowHeight?: number; bottom?: number }
): number => {
  const rowHeight = opts.rowHeight ?? 24;
  const bottom = opts.bottom ?? 122;
  const tableWidth = opts.colWidths.reduce((a, b) => a + b, 0);
  let y = opts.fromY;
  let n = opts.startIndex;
  while (y - rowHeight >= bottom) {
    page.drawRectangle({
      x: opts.startX,
      y: y - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: n % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    let x = opts.startX;
    opts.colWidths.forEach((w, i) => {
      if (i > 0) {
        page.drawLine({ start: { x, y: y - rowHeight }, end: { x, y }, thickness: 0.4, color: rgb(0.88, 0.9, 0.94) });
      }
      x += w;
    });
    const label = String(n + 1);
    const lw = fontReg.widthOfTextAtSize(label, 6.8);
    page.drawText(label, { x: opts.startX + (opts.colWidths[0] - lw) / 2, y: y - rowHeight / 2 - 2, size: 6.8, font: fontReg, color: rgb(0.6, 0.64, 0.7) });
    y -= rowHeight;
    n++;
  }
  return y;
};

/**
 * Marks the end of the content. The remaining vertical space is absorbed by
 * `applyPageFill` (pdfPageFill.ts), which stretches the body down to the footer.
 */
const fillUnusedLegalSpace = (
  page: PDFPage,
  fontBold: PDFFont,
  fontReg: PDFFont,
  fromY: number,
  isLandscape: boolean,
  startX: number = 36
) => {
  const pageWidth = isLandscape ? 936 : 612;
  const footerTop = isLandscape ? 104 : 108;
  const usableBottom = footerTop + 10;
  if (!Number.isFinite(fromY) || fromY <= usableBottom + 28) return;

  const width = pageWidth - startX * 2;
  const nfText = '*** NOTHING FOLLOWS ***';
  const nfSize = isLandscape ? 7 : 8;
  const nfW = fontBold.widthOfTextAtSize(nfText, nfSize);
  page.drawText(nfText, {
    x: startX + (width - nfW) / 2,
    y: fromY - 14,
    size: nfSize,
    font: fontBold,
    color: rgb(0.22, 0.27, 0.33)
  });
};

/**
 * Draws a clean official corporate header on a PDF Page
 */
const drawOfficialHeader = (
  page: PDFPage,
  fontBold: PDFFont,
  fontReg: PDFFont,
  tenant: Tenant | null,
  title: string,
  subtitle: string,
  projectRefNo?: string,
  projectTitle?: string,
  isLandscape: boolean = true,
  solicitationNo?: string
) => {
  const pageWidth = isLandscape ? 936 : 612;
  const companyName = (tenant?.companyName || 'BIDDING ENTERPRISE CORPORATION').toUpperCase();
  const address = tenant?.address || 'Metro Manila, Philippines';
  const tin = tenant?.tin ? `TIN: ${tenant.tin}` : '';
  const philgeps = tenant?.philgepsPlatinumNo ? `PhilGEPS / mGEPS: ${tenant.philgepsPlatinumNo}` : '';
  const metaLine = [address, tin, philgeps].filter(Boolean).join(' - ');

  // 1. Company Name
  const compWidth = fontBold.widthOfTextAtSize(companyName, 13);
  page.drawText(companyName, {
    x: (pageWidth - compWidth) / 2,
    y: isLandscape ? 580 : 904,
    size: 13,
    font: fontBold,
    color: rgb(0.05, 0.08, 0.15)
  });

  // 2. Company Address & Tax Info
  if (metaLine) {
    const metaWidth = fontReg.widthOfTextAtSize(metaLine, 8);
    page.drawText(metaLine, {
      x: (pageWidth - metaWidth) / 2,
      y: isLandscape ? 568 : 892,
      size: 8,
      font: fontReg,
      color: rgb(0.3, 0.35, 0.4)
    });
  }

  // Divider Line
  page.drawLine({
    start: { x: 36, y: isLandscape ? 560 : 884 },
    end: { x: pageWidth - 36, y: isLandscape ? 560 : 884 },
    thickness: 1.5,
    color: rgb(0.1, 0.15, 0.25)
  });

  // 3. Document Title Box
  const bannerY = isLandscape ? 528 : 852;
  page.drawRectangle({
    x: 36,
    y: bannerY,
    width: pageWidth - 72,
    height: 26,
    color: rgb(0.08, 0.12, 0.22)
  });

  page.drawText(title.toUpperCase(), {
    x: 46,
    y: bannerY + 8,
    size: 10,
    font: fontBold,
    color: rgb(0.95, 0.78, 0.25) // Amber gold
  });

  const projTag = `PhilGEPS / mGEPS: ${projectRefNo || 'N/A'}`;
  const projTagW = fontBold.widthOfTextAtSize(projTag, 8.5);
  page.drawText(projTag, {
    x: pageWidth - 46 - projTagW,
    y: bannerY + 8.5,
    size: 8.5,
    font: fontBold,
    color: rgb(1, 1, 1)
  });

  // 4. Subtitle / Project Name Line
  if (subtitle || projectTitle) {
    const sub = `Project: ${projectTitle || 'Infrastructure & Bidding Contract'} | ${subtitle || 'Statutory Compliance'}`;
    const solTxt = solicitationNo ? sanitizePdfText(`Solicitation No.: ${solicitationNo}`) : '';
    const solW = solTxt ? fontBold.widthOfTextAtSize(solTxt, 7.5) : 0;
    const maxSubW = pageWidth - 76 - (solW ? solW + 12 : 0);
    let cleanSub = sanitizePdfText(sub);
    if (!solW && cleanSub.length > 120) cleanSub = `${cleanSub.slice(0, 117)}...`;
    while (cleanSub.length > 8 && fontReg.widthOfTextAtSize(cleanSub, 7.5) > maxSubW) {
      cleanSub = `${cleanSub.slice(0, -4).trimEnd()}...`;
    }
    page.drawText(cleanSub, {
      x: 38,
      y: bannerY - 12,
      size: 7.5,
      font: fontReg,
      color: rgb(0.3, 0.35, 0.4)
    });
    if (solTxt) {
      page.drawText(solTxt, { x: pageWidth - 38 - solW, y: bannerY - 12, size: 7.5, font: fontBold, color: rgb(0.1, 0.15, 0.3) });
    }
  }
};

/** Solicitation number of the active project (undefined when none is known). */
const solicitationOf = (ctx: DocResolveContext): string | undefined => {
  const p = ctx.activeProject || {};
  return (p.solicitationNo || p.solicitationNumber || undefined) as string | undefined;
};

/**
 * Draws official Signatory Box and embedded QR code at the bottom of a PDF Page
 */
const drawOfficialFooter = async (
  pdfDoc: PDFDocument,
  page: PDFPage,
  fontBold: PDFFont,
  fontReg: PDFFont,
  tenant: Tenant | null,
  docName: string,
  projectRefNo?: string,
  projectTitle?: string,
  isLandscape: boolean = true,
  customY?: number,
  contentBottomY?: number
) => {
  if (typeof contentBottomY === 'number') {
    fillUnusedLegalSpace(page, fontBold, fontReg, contentBottomY, isLandscape);
  }
  const pageWidth = isLandscape ? 936 : 612;
  const footerY = customY ?? (isLandscape ? 36 : 40);
  const signatoryName = (tenant?.authorizedSignatory?.name || 'AUTHORIZED MANAGING OFFICER').toUpperCase();
  const signatoryTitle = tenant?.authorizedSignatory?.title || 'President / General Manager';

  // Divider Line above footer
  page.drawLine({
    start: { x: 36, y: footerY + 68 },
    end: { x: pageWidth - 36, y: footerY + 68 },
    thickness: 1,
    color: rgb(0.7, 0.75, 0.8)
  });

  // Signatory Certification block
  page.drawText('CERTIFIED CORRECT AND SUBMITTED BY:', {
    x: 38,
    y: footerY + 54,
    size: 7.5,
    font: fontBold,
    color: rgb(0.3, 0.35, 0.4)
  });

  page.drawText(signatoryName, {
    x: 38,
    y: footerY + 36,
    size: 10,
    font: fontBold,
    color: rgb(0.05, 0.08, 0.15)
  });

  // Underline signatory
  const sigWidth = fontBold.widthOfTextAtSize(signatoryName, 10);
  page.drawLine({
    start: { x: 38, y: footerY + 33 },
    end: { x: 38 + sigWidth, y: footerY + 33 },
    thickness: 1,
    color: rgb(0.05, 0.08, 0.15)
  });

  page.drawText(signatoryTitle, {
    x: 38,
    y: footerY + 20,
    size: 8,
    font: fontReg,
    color: rgb(0.35, 0.4, 0.45)
  });

  page.drawText(tenant?.companyName || 'Bidding Enterprise Corporation', {
    x: 38,
    y: footerY + 8,
    size: 7.5,
    font: fontReg,
    color: rgb(0.4, 0.45, 0.5)
  });

  // Generate & Embed Official Verification QR Code (Skipped for Financial Documents, Organizational Chart, Equipment, After-Sales & NFCC per user request)
  const dLower = docName.toLowerCase();
  const isFinancialDoc = dLower.includes('bid form') ||
    dLower.includes('bill of quantities') ||
    dLower.includes('boq') ||
    dLower.includes('detailed estimate') ||
    dLower.includes('form l') ||
    dLower.includes('price schedule') ||
    dLower.includes('summary of bid') ||
    dLower.includes('cash flow') ||
    dLower.includes('financial');

  if (
    !isFinancialDoc &&
    !dLower.includes('organizational chart') &&
    !dLower.includes('equipment') &&
    !dLower.includes('after-sales') &&
    !dLower.includes('warranty') &&
    !dLower.includes('nfcc') &&
    !dLower.includes('ongoing') &&
    !dLower.includes('slcc') &&
    !dLower.includes('single largest') &&
    !dLower.includes('key personnel') &&
    !dLower.includes('personnel') &&
    !dLower.includes('manpower') &&
    !dLower.includes('bio-data') &&
    !dLower.includes('biodata') &&
    !dLower.includes('curriculum vitae') &&
    !dLower.includes('resume')
  ) {
    try {
      const qrDataUrl = await generateQrCodeDataUrl({
        documentName: docName,
        documentNumber: projectRefNo || 'DOC-2026',
        projectName: projectTitle,
        companyName: tenant?.companyName,
        dateTimeSubmitted: 'August 30, 2026 at 02:00 PM'
      });

      if (qrDataUrl && qrDataUrl.startsWith('data:image/png;base64,')) {
        const qrBase64 = qrDataUrl.split(',')[1];
        const qrBytes = Uint8Array.from(atob(qrBase64), c => c.charCodeAt(0));
        const qrImage = await pdfDoc.embedPng(qrBytes);
        const qrSize = 55;
        page.drawImage(qrImage, {
          x: pageWidth - 36 - qrSize,
          y: footerY + 6,
          width: qrSize,
          height: qrSize
        });

        page.drawRectangle({
          x: pageWidth - 37 - qrSize,
          y: footerY + 5,
          width: qrSize + 2,
          height: qrSize + 2,
          borderColor: rgb(0.7, 0.75, 0.8),
          borderWidth: 0.8
        });
      }
    } catch (err) {
      console.warn('[PDFGen] Note generating footer QR code:', err);
    }
  }
};

/**
 * Appends external PDF streams to the main PDF document (e.g. attached supporting documents)
 */
const appendPdfStreams = async (mainDoc: PDFDocument, pdfSources: (string | undefined | null)[]) => {
  if (!FRAME_LIMIT.has(mainDoc)) FRAME_LIMIT.set(mainDoc, mainDoc.getPageCount());
  for (const src of pdfSources) {
    if (!src) continue;
    try {
      let arrayBuffer: ArrayBuffer;
      if (src.startsWith('data:')) {
        const base64Str = src.split(',')[1] || src;
        const binaryString = atob(base64Str);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        arrayBuffer = bytes.buffer;
      } else {
        if (!isSafeLocalFetchUrl(src)) {
          throw new Error('Blocked unsafe external PDF stream URL');
        }
        const res = await fetch(src);
        arrayBuffer = await res.arrayBuffer();
      }

      const externalPdf = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
      const copiedPages = await mainDoc.copyPages(externalPdf, externalPdf.getPageIndices());
      copiedPages.forEach(p => mainDoc.addPage(p));
    } catch (e) {
      console.warn('[PDFGen] Failed to append external PDF stream:', e);
    }
  }
};

/**
 * Section VI exactly as the Section VI screen holds it, for Section VI, Section VII and the Framework Agreement List:
 * the same items, quantities and amounts, plus the labor / services row when Section VI has it on. Those documents are
 * derived from it here, never copied and edited separately. Returns null when this project has no Section VI.
 */
const mirrorSectionVi = (ctx: DocResolveContext): any[] | null => {
  const sv = loadSectionVi({ tenantId: ctx.tenant?.id || 'default', refNo: ctx.projectRefNo, oppId: ctx.activeProject?.id });
  if (!sv.found || sv.items.length === 0) return null;
  const rows: any[] = sv.items.map((it) => ({ ...it, total: formatPeso(scheduleItemCents(it) / 100) }));
  if (sv.laborOn) {
    const amt = formatPeso(sv.laborCents / 100);
    rows.push({ id: 'labor', description: sv.laborDescription, quantity: '1 Lot', unitAmount: amt, total: amt, delivered: sv.items[0]?.delivered || '', isLabor: true });
  }
  return rows;
};

/** This project's saved Form L (Detailed Estimates), or null. Every financial PDF takes its numbers from it. */
const estimateOf = (ctx: DocResolveContext) => {
  const est = loadDetailedEstimates({ tenantId: ctx.tenant?.id || 'default', refNo: ctx.projectRefNo, oppId: ctx.activeProject?.id });
  return est.found && est.total > 0 ? est : null;
};

/**
 * ─── 1. ONGOING CONTRACTS GENERATOR ───
 */
export async function generateOngoingContractsPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let contracts: any[] = getStoredData(
    ['bidocs_ongoing'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  // Nothing saved: print a blank fill-in form. A sworn statement never gets invented contracts.
  const blankForm = !Array.isArray(contracts) || contracts.length === 0;
  if (blankForm) contracts = Array.from({ length: 4 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Statement of All Ongoing Government & Private Contracts',
    'Including Contracts Awarded But Not Yet Started',
    ctx.projectRefNo, ctx.projectTitle, true
  );

  const startX = 36;
  let currentY = 500;
  const tableWidth = 864;

  const cols = [
    { label: '#', width: 24, align: 'center' },
    { label: 'Name of Contract / Project Title', width: 180, align: 'left' },
    { label: 'Owner Name & Contact', width: 130, align: 'left' },
    { label: 'Nature of Work', width: 110, align: 'left' },
    { label: "Bidder's Role", width: 90, align: 'center' },
    { label: 'Total Value at Award', width: 85, align: 'right' },
    { label: 'Date Awarded', width: 65, align: 'center' },
    { label: 'Planned / Actual', width: 80, align: 'center' },
    { label: 'Value of Outstanding Works', width: 100, align: 'right' }
  ];

  const drawTableHeader = (p: PDFPage, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7.5);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7.5, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawTableHeader(page, currentY);
  currentY -= 20;

  let totalOutstanding = 0;
  for (let idx = 0; idx < contracts.length; idx++) {
    const row = contracts[idx];
    const awardNum = parseFloat(`${row.amountAward || '0'}`.replace(/[^0-9.]/g, '')) || 0;
    const compNum = parseFloat(`${row.amountCompletion || '0'}`.replace(/[^0-9.]/g, '')) || awardNum;
    const actualPct = Number(row.accomplishmentActual) || 0;
    const outstandingNum = compNum * (1 - actualPct / 100);
    totalOutstanding += outstandingNum;

    const projLines = wrapText(row.projectName || row.title || 'Ongoing Contract', 170, fontBold, 7);
    const ownerLines = wrapText(row.ownerName || row.clientName || 'Government / Client', 122, fontReg, 6.8);
    const natureLines = wrapText(row.natureOfWork || 'General Contractor', 102, fontReg, 6.8);
    const maxLines = Math.max(1, projLines.length, ownerLines.length, natureLines.length);
    const rowHeight = Math.max(22, maxLines * 10 + 6);

    // Auto-pagination if row exceeds bottom threshold
    if (currentY - rowHeight < 115 + (idx === contracts.length - 1 ? 74 : 0)) { // the last row also needs room for the closing block above the footer
      page = pdfDoc.addPage(LEGAL_LANDSCAPE);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Statement of All Ongoing Government & Private Contracts',
        'Including Contracts Awarded But Not Yet Started (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, true
      );
      currentY = 500;
      drawTableHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });

    if (row.blank) { currentY -= rowHeight; continue; }

    // Column 1: #
    const numStr = String(idx + 1);
    page.drawText(numStr, { x: startX + 12 - fontReg.widthOfTextAtSize(numStr, 7) / 2, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 2: Name of Contract / Project Title (multi-line)
    projLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 28, y: currentY - 12 - lIdx * 9.5, size: 7, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    });

    // Column 3: Owner Name (multi-line)
    ownerLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 208, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    // Column 4: Nature of Work (multi-line)
    natureLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 338, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    // Column 5: Bidder Role
    const roleStr = sanitizePdfText(row.bidderRole || 'Prime Contractor');
    const roleSize = fitSize(fontReg, roleStr, 7, 84);
    const roleW = fontReg.widthOfTextAtSize(roleStr, roleSize);
    page.drawText(roleStr, { x: startX + 444 + (90 - roleW) / 2, y: currentY - 14, size: roleSize, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 6: Award Amount
    const awStr = formatCurrency(awardNum);
    page.drawText(awStr, { x: startX + 534 + 85 - fontReg.widthOfTextAtSize(awStr, 7) - 4, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 7: Date Awarded
    page.drawText(row.dateAwarded || '', { x: startX + 619 + 6, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 8: Accomplishment
    const accStr = `${row.accomplishmentPlanned || 0}% / ${actualPct}%`;
    page.drawText(accStr, { x: startX + 684 + (80 - fontReg.widthOfTextAtSize(accStr, 7)) / 2, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 9: Outstanding
    const outStr = formatCurrency(outstandingNum);
    page.drawText(outStr, { x: startX + 764 + 100 - fontBold.widthOfTextAtSize(outStr, 7.5) - 4, y: currentY - 14, size: 7.5, font: fontBold, color: rgb(0.08, 0.25, 0.12) });

    currentY -= rowHeight;
  }

  // Official Nothing Follows marker for clean visual presentation
  if (contracts.length < 5 && !blankForm) {
    page.drawRectangle({
      x: startX,
      y: currentY - 18,
      width: tableWidth,
      height: 18,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const nfText = '— NOTHING FOLLOWS / END OF ONGOING CONTRACTS STATEMENT —';
    const nfW = fontReg.widthOfTextAtSize(nfText, 6.8);
    page.drawText(nfText, {
      x: startX + (tableWidth - nfW) / 2,
      y: currentY - 12,
      size: 6.8,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.62)
    });
    currentY -= 18;
  }

  // Total summary row
  page.drawRectangle({
    x: startX,
    y: currentY - 20,
    width: tableWidth,
    height: 20,
    color: rgb(0.9, 0.94, 0.98),
    borderColor: rgb(0.75, 0.82, 0.9),
    borderWidth: 1
  });

  page.drawText('TOTAL VALUE OF ALL OUTSTANDING / ONGOING CONTRACTS:', {
    x: startX + 10,
    y: currentY - 13,
    size: 8,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.22)
  });

  const totStr = blankForm ? '' : formatCurrency(totalOutstanding);
  const totW = fontBold.widthOfTextAtSize(totStr, 9);
  page.drawText(totStr, {
    x: startX + tableWidth - totW - 6,
    y: currentY - 13,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.15)
  });

  currentY -= 36;
  page.drawText('STATUTORY CERTIFICATION OF ACCURACY UNDER OATH:', {
    x: startX + 4,
    y: currentY,
    size: 7.5,
    font: fontBold,
    color: rgb(0.08, 0.15, 0.3)
  });
  page.drawText('I hereby certify that all the above statements concerning ongoing contracts awarded are authentic, correct, and compliant with RA 12009 / RA 9184 requirements.', {
    x: startX + 4,
    y: currentY - 12,
    size: 7,
    font: fontReg,
    color: rgb(0.25, 0.3, 0.38)
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Statement of Ongoing Contracts', ctx.projectRefNo, ctx.projectTitle, true
  );

  const rowPdfPromises = contracts.map(async (c: any) => {
    if (ctx.tenant?.id && c.id) {
      try {
        return await loadPdfData(`ongoing_row_pdf_${ctx.tenant.id}_${c.id}`);
      } catch (_) {}
    }
    return c.pdfFile?.fileDataUrl || null;
  });
  const rowPdfs = await Promise.all(rowPdfPromises);
  await appendPdfStreams(pdfDoc, rowPdfs);

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 2. SLCC STATEMENT GENERATOR ───
 */
export async function generateSlccStatementPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let contracts: any[] = getStoredData(
    ['bidocs_slcc'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  // Nothing saved: print a blank fill-in form. A sworn statement never gets an invented completed contract.
  const blankForm = !Array.isArray(contracts) || contracts.length === 0;
  if (blankForm) contracts = Array.from({ length: 3 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Statement of Single Largest Completed Contract (SLCC)',
    'Similar to the Contract to be Bid within the Prescribed Period',
    ctx.projectRefNo, ctx.projectTitle, true
  );

  const startX = 36;
  let currentY = 500;
  const tableWidth = 864;

  const cols = [
    { label: '#', width: 24, align: 'center' },
    { label: 'Name of Contract / Project Title', width: 190, align: 'left' },
    { label: 'Owner / Client & Contact', width: 140, align: 'left' },
    { label: 'Nature of Work & Similarity', width: 130, align: 'left' },
    { label: "Bidder's Role", width: 100, align: 'center' },
    { label: 'Amount at Award', width: 90, align: 'right' },
    { label: 'Amount at Completion', width: 95, align: 'right' },
    { label: 'Date Completed', width: 95, align: 'center' }
  ];

  const drawSlccHeader = (p: PDFPage, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7.5);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7.5, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawSlccHeader(page, currentY);
  currentY -= 20;

  for (let idx = 0; idx < contracts.length; idx++) {
    const row = contracts[idx];
    const projLines = wrapText(row.projectName || row.title || 'Completed SLCC Project', 180, fontBold, 7);
    const ownerLines = wrapText(row.ownerName || row.clientName || 'Client Agency', 130, fontReg, 6.8);
    const natureLines = wrapText(row.natureOfWork || 'Similar Technical Category', 122, fontReg, 6.8);
    const maxLines = Math.max(1, projLines.length, ownerLines.length, natureLines.length);
    const rowHeight = Math.max(24, maxLines * 10 + 6);

    if (currentY - rowHeight < 115 + (idx === contracts.length - 1 ? 56 : 0)) { // the last row also needs room for the closing block above the footer
      page = pdfDoc.addPage(LEGAL_LANDSCAPE);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Statement of Single Largest Completed Contract (SLCC)',
        'Similar to the Contract to be Bid (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, true
      );
      currentY = 500;
      drawSlccHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });

    if (row.blank) { currentY -= rowHeight; continue; }

    // Column 1: #
    const numStr = String(idx + 1);
    page.drawText(numStr, { x: startX + 12 - fontReg.widthOfTextAtSize(numStr, 7) / 2, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 2: Name of Contract (multi-line)
    projLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 28, y: currentY - 12 - lIdx * 9.5, size: 7, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    });

    // Column 3: Owner / Client (multi-line)
    ownerLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 218, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    // Column 4: Nature of Work (multi-line)
    natureLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 358, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    // Column 5: Bidder's Role
    const roleStr = sanitizePdfText(row.bidderRole || 'Sole Prime Contractor (100%)');
    const roleSize = fitSize(fontReg, roleStr, 7, 94);
    const roleW = fontReg.widthOfTextAtSize(roleStr, roleSize);
    page.drawText(roleStr, { x: startX + 488 + (100 - roleW) / 2, y: currentY - 14, size: roleSize, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 6: Amount at Award
    const awStr = formatCurrency(row.amountAward || '0');
    page.drawText(awStr, { x: startX + 588 + 90 - fontReg.widthOfTextAtSize(awStr, 7) - 4, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 7: Amount at Completion
    const compStr = formatCurrency(row.amountCompletion || row.amountAward || '0');
    page.drawText(compStr, { x: startX + 678 + 95 - fontBold.widthOfTextAtSize(compStr, 7) - 4, y: currentY - 14, size: 7, font: fontBold, color: rgb(0.08, 0.25, 0.12) });

    // Column 8: Date Completed
    const dateStr = row.dateCompletion || '';
    const dateW = fontReg.widthOfTextAtSize(dateStr, 7);
    page.drawText(dateStr, { x: startX + 773 + (95 - dateW) / 2, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    currentY -= rowHeight;
  }

  // End of list marker
  if (contracts.length < 3 && !blankForm) {
    page.drawRectangle({
      x: startX,
      y: currentY - 18,
      width: tableWidth,
      height: 18,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const nfText = '— NOTHING FOLLOWS / END OF SINGLE LARGEST COMPLETED CONTRACT STATEMENT —';
    const nfW = fontReg.widthOfTextAtSize(nfText, 6.8);
    page.drawText(nfText, {
      x: startX + (tableWidth - nfW) / 2,
      y: currentY - 12,
      size: 6.8,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.62)
    });
    currentY -= 18;
  }

  currentY -= 15;
  page.drawRectangle({
    x: startX,
    y: currentY - 38,
    width: tableWidth,
    height: 38,
    color: rgb(0.95, 0.97, 1),
    borderColor: rgb(0.7, 0.8, 0.95),
    borderWidth: 0.8
  });

  page.drawText('STATUTORY COMPLIANCE CERTIFICATION (RA 12009 / RA 9184):', {
    x: startX + 8,
    y: currentY - 12,
    size: 7.5,
    font: fontBold,
    color: rgb(0.1, 0.25, 0.6)
  });

  const certNotice1 = 'This single completed contract is similar to the contract to be bid, the value of which, adjusted to current prices using the PSA';
  const certNotice2 = 'consumer price indices, must be at least fifty percent (50%) of the ABC. Attached herewith are End-User Acceptance, Official Receipt(s) or Sales Invoice.';
  page.drawText(certNotice1, { x: startX + 8, y: currentY - 23, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.35) });
  page.drawText(certNotice2, { x: startX + 8, y: currentY - 33, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.35) });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Statement of SLCC', ctx.projectRefNo, ctx.projectTitle, true
  );

  const rowPdfPromises = contracts.map(async (c: any) => {
    if (ctx.tenant?.id && c.id) {
      try {
        return await loadPdfData(`slcc_row_pdf_${ctx.tenant.id}_${c.id}`);
      } catch (_) {}
    }
    return c.pdfFile?.fileDataUrl || null;
  });
  const rowPdfs = await Promise.all(rowPdfPromises);
  await appendPdfStreams(pdfDoc, rowPdfs);

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 3. SECTION VI: SCHEDULE OF REQUIREMENTS GENERATOR ───
 */
export async function generateSectionViRequirementsPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let items: any[] = mirrorSectionVi(ctx) ?? getStoredData(
    ['bidocs_sec_vi'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  const defaultDelivery = '30 Calendar Days upon receipt of NTP';
  // Nothing saved: print a blank fill-in form. Never invent items, quantities or prices in a bid document.
  const blankForm = !Array.isArray(items) || items.length === 0;
  if (blankForm) items = Array.from({ length: 12 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Section VI. Schedule of Requirements',
    'Delivery Schedule & Scope of Deliverables',
    ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
  );

  const startX = 36;
  let currentY = 820;
  const tableWidth = 540;

  const cols = [
    { label: 'Item #', width: 36, align: 'center' },
    { label: 'Description of Requirements', width: 220, align: 'left' },
    { label: 'Quantity', width: 55, align: 'center' },
    { label: 'Unit Cost', width: 75, align: 'right' },
    { label: 'Total Amount', width: 75, align: 'right' },
    { label: 'Delivery (Wks/Mos)', width: 79, align: 'center' }
  ];

  const drawSecViHeader = (p: PDFPage, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawSecViHeader(page, currentY);
  currentY -= 20;

  let grandTotal = 0;
  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const totNum = parseFloat(`${it.total || it.unitAmount || '0'}`.replace(/[^0-9.]/g, '')) || 0;
    grandTotal += totNum;

    const descLines = wrapSpec(it.description, 210, fontReg, 7, 'Requirement Item');
    const delLines = wrapText(sanitizePdfText(it.delivered || defaultDelivery), 73, fontReg, 6.5);
    const rowHeight = Math.max(22, Math.max(descLines.length, delLines.length) * 10 + 6);

    if (currentY - rowHeight < (idx === items.length - 1 ? 115 + 64 : 52)) { // the last row also needs room for the closing block above the footer
      page = pdfDoc.addPage(LEGAL_PORTRAIT);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Section VI. Schedule of Requirements',
        'Delivery Schedule & Scope of Deliverables (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
      );
      currentY = 820;
      drawSecViHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    if (it.blank) { currentY -= rowHeight; continue; }

    // Column 1: Item #
    const numStr = String(idx + 1);
    page.drawText(numStr, { x: startX + 18 - fontReg.widthOfTextAtSize(numStr, 7) / 2, y: currentY - 14, size: 7, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 2: Description (multi-line)
    descLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 42, y: currentY - 12 - lIdx * 9.5, size: 7, font: fontBold, color: rgb(0.1, 0.15, 0.25) });
    });

    // Column 3: Quantity
    const qtyStr = it.quantity || '1 Lot';
    page.drawText(qtyStr, { x: startX + 256 + (55 - fontReg.widthOfTextAtSize(qtyStr, 6.8)) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 4: Unit Cost
    const ucStr = formatNumber(it.unitAmount || totNum);
    page.drawText(ucStr, { x: startX + 311 + 75 - fontReg.widthOfTextAtSize(ucStr, 6.8) - 4, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 5: Total
    const totStrVal = formatNumber(totNum);
    page.drawText(totStrVal, { x: startX + 386 + 75 - fontBold.widthOfTextAtSize(totStrVal, 7) - 4, y: currentY - 14, size: 7, font: fontBold, color: rgb(0.08, 0.25, 0.12) });

    // Column 6: Delivered
    delLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 461 + (79 - fontReg.widthOfTextAtSize(l, 6.5)) / 2, y: currentY - 14 - lIdx * 9, size: 6.5, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    currentY -= rowHeight;
  }

  // End of items marker
  if (items.length < 5) {
    page.drawRectangle({
      x: startX,
      y: currentY - 18,
      width: tableWidth,
      height: 18,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const nfText = '— NOTHING FOLLOWS / END OF SCHEDULE OF REQUIREMENTS —';
    const nfW = fontReg.widthOfTextAtSize(nfText, 6.8);
    page.drawText(nfText, {
      x: startX + (tableWidth - nfW) / 2,
      y: currentY - 12,
      size: 6.8,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.62)
    });
    currentY -= 18;
  }

  // Grand Total Row
  page.drawRectangle({
    x: startX,
    y: currentY - 20,
    width: tableWidth,
    height: 20,
    color: rgb(0.92, 0.95, 0.99),
    borderColor: rgb(0.75, 0.82, 0.9),
    borderWidth: 1
  });

  page.drawText('GRAND TOTAL SCHEDULE OF REQUIREMENTS:', {
    x: startX + 8,
    y: currentY - 13,
    size: 7.5,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.22)
  });

  const totStr = blankForm ? '' : formatNumber(grandTotal);
  const totW = fontBold.widthOfTextAtSize(totStr, 8.5);
  page.drawText(totStr, {
    x: startX + tableWidth - totW - 6,
    y: currentY - 13,
    size: 8.5,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.15)
  });

  currentY -= 28;
  page.drawRectangle({
    x: startX,
    y: currentY - 34,
    width: tableWidth,
    height: 34,
    color: rgb(0.98, 0.98, 0.98),
    borderColor: rgb(0.7, 0.75, 0.8),
    borderWidth: 0.8
  });

  page.drawText('STATEMENT OF COMPLIANCE:', {
    x: startX + 8,
    y: currentY - 11,
    size: 7,
    font: fontBold,
    color: rgb(0.1, 0.15, 0.25)
  });

  page.drawText('I hereby certify to comply and deliver all the above requirements in accordance with the prescribed delivery schedule upon receipt of Notice to Proceed (NTP).', {
    x: startX + 8,
    y: currentY - 24,
    size: 6.5,
    font: fontReg,
    color: rgb(0.2, 0.25, 0.3)
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Section VI. Schedule of Requirements', ctx.projectRefNo, ctx.projectTitle, false
  );

  // Stamp official running footer across every page
  const totalDocPages = pdfDoc.getPageCount();
  const allDocPages = pdfDoc.getPages();
  const compNameStr = (ctx.tenant?.companyName || 'BIDDING ENTERPRISE').toUpperCase();
  const refStr = ctx.projectRefNo || 'REF: SEC-VI';
  allDocPages.forEach((p, pIndex) => {
    const { width: pW } = p.getSize();
    p.drawLine({
      start: { x: 36, y: 32 },
      end: { x: pW - 36, y: 32 },
      thickness: 1,
      color: rgb(0.2, 0.2, 0.2)
    });
    const centerTxt = `SECTION VI SCHEDULE OF REQUIREMENTS • ${refStr}`;
    const cW = fontReg.widthOfTextAtSize(centerTxt, 7);
    p.drawText(centerTxt, { x: (pW - cW) / 2, y: 22, size: 7, font: fontReg, color: rgb(0.3, 0.3, 0.3) });
    drawFooterCompany(p, compNameStr, fontBold, (pW - cW) / 2);
    const pageNumTxt = `PAGE ${pIndex + 1} OF ${totalDocPages}`;
    const pNW = fontBold.widthOfTextAtSize(pageNumTxt, 7.5);
    p.drawText(pageNumTxt, { x: pW - 36 - pNW, y: 22, size: 7.5, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  });

  pdfDoc.setKeywords([OWN_PAGE_NUMBERS_KEYWORD]);
  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 4. SECTION VII: TECHNICAL SPECIFICATIONS GENERATOR ───
 */
export async function generateTechnicalSpecificationsPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let specs: any[] = getStoredData(
    ['bidocs_tech_specs'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  // Items, quantities and the labor row come from Section VI; only the compliance / brand columns are Section VII's own.
  const mirrored = mirrorSectionVi(ctx);
  if (mirrored) {
    const own: any[] = Array.isArray(specs) ? specs : [];
    specs = mirrored.map((m: any, i: number) => {
      const o = own.find((e: any) => e && e.id !== undefined && e.id === m.id) || own[i] || {};
      return { itemNo: String(i + 1), specification: m.description, quantity: m.quantity, brandModel: m.isLabor ? '' : (o.brandModel || '') };
    });
  }
  // Nothing saved: print a blank fill-in form. Never invent items, quantities or prices in a bid document.
  const blankForm = !Array.isArray(specs) || specs.length === 0;
  if (blankForm) specs = Array.from({ length: 12 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Section VII. Technical Specifications',
    'Statement of Compliance Matrix',
    ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
  );

  const startX = 36;
  let currentY = 820;
  const tableWidth = 540;

  const cols = [
    { label: 'Item #', width: 40, align: 'center' },
    { label: 'Procuring Entity Technical Specification', width: 230, align: 'left' },
    { label: 'Qty', width: 45, align: 'center' },
    { label: 'Statement of Compliance', width: 95, align: 'center' },
    { label: 'Brand / Model / Reference', width: 130, align: 'left' }
  ];

  const drawTechHeader = (p: PDFPage, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawTechHeader(page, currentY);
  currentY -= 20;

  for (let idx = 0; idx < specs.length; idx++) {
    const it = specs[idx];
    const specBlock = wrapSpec(it.specification || it.statement, 220, fontReg, 6.8, 'Technical Specification Item');
    const brandLines = wrapText(it.brandModel || 'Complies with technical terms', 120, fontReg, 6.8);
    const maxLines = Math.max(1, specBlock.length, brandLines.length);
    const rowHeight = Math.max(24, maxLines * 10 + 6);

    if (currentY - rowHeight < (idx === specs.length - 1 ? 115 + 70 : 52)) { // the last row also needs room for the closing block above the footer
      page = pdfDoc.addPage(LEGAL_PORTRAIT);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Section VII. Technical Specifications',
        'Statement of Compliance Matrix (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
      );
      currentY = 820;
      drawTechHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    if (it.blank) { currentY -= rowHeight; continue; }

    // Column 1: Item #
    const itemNoStr = it.itemNo || `Item ${idx + 1}`;
    page.drawText(itemNoStr, { x: startX + 20 - fontReg.widthOfTextAtSize(itemNoStr, 6.8) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 2: Specification (multi-line)
    specBlock.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 46, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.25) });
    });

    // Column 3: Qty
    const qtyStr = it.quantity || '1 Lot';
    page.drawText(qtyStr, { x: startX + 270 + (45 - fontReg.widthOfTextAtSize(qtyStr, 6.8)) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 4: Compliance
    const compStr = 'COMPLIED (Comply)';
    page.drawText(compStr, { x: startX + 315 + (95 - fontBold.widthOfTextAtSize(compStr, 6.8)) / 2, y: currentY - 14, size: 6.8, font: fontBold, color: rgb(0.05, 0.45, 0.15) });

    // Column 5: Brand / Model / Reference (multi-line)
    brandLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 416, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
    });

    currentY -= rowHeight;
  }

  // End of items marker
  if (specs.length < 5) {
    page.drawRectangle({
      x: startX,
      y: currentY - 18,
      width: tableWidth,
      height: 18,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const nfText = '— NOTHING FOLLOWS / END OF TECHNICAL SPECIFICATIONS —';
    const nfW = fontReg.widthOfTextAtSize(nfText, 6.8);
    page.drawText(nfText, {
      x: startX + (tableWidth - nfW) / 2,
      y: currentY - 12,
      size: 6.8,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.62)
    });
    currentY -= 18;
  }

  currentY -= 20;
  page.drawRectangle({
    x: startX,
    y: currentY - 48,
    width: tableWidth,
    height: 48,
    color: rgb(0.95, 0.97, 1),
    borderColor: rgb(0.7, 0.8, 0.95),
    borderWidth: 0.8
  });

  page.drawText('STATEMENT OF COMPLIANCE UNDERTAKING (GPPB 2020 / NGPA 2026):', {
    x: startX + 8,
    y: currentY - 12,
    size: 7,
    font: fontBold,
    color: rgb(0.1, 0.25, 0.6)
  });

  const techNote1 = 'Bidders must state here either "Comply" or "Not Comply" against each of the individual parameters of each Specification stating the';
  const techNote2 = 'corresponding performance parameter of the equipment offered. All statements are backed by official datasheets and manufacturer literature.';
  page.drawText(techNote1, { x: startX + 8, y: currentY - 24, size: 6.2, font: fontReg, color: rgb(0.2, 0.25, 0.35) });
  page.drawText(techNote2, { x: startX + 8, y: currentY - 35, size: 6.2, font: fontReg, color: rgb(0.2, 0.25, 0.35) });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Section VII. Technical Specifications', ctx.projectRefNo, ctx.projectTitle, false
  );

  try {
    const brochureData = await loadPdfData(`tech_specs_brochure_${tenantId}_${scopeKey}`) ||
      await loadPdfData(`tech_specs_brochure_${tenantId}_${ctx.projectRefNo}`);
    const drawingData = await loadPdfData(`tech_specs_drawing_${tenantId}_${scopeKey}`) ||
      await loadPdfData(`tech_specs_drawing_${tenantId}_${ctx.projectRefNo}`);
    await appendPdfStreams(pdfDoc, [brochureData, drawingData]);
  } catch (_) {}

  // Stamp official running footer across every page
  const totalDocPages = pdfDoc.getPageCount();
  const allDocPages = pdfDoc.getPages();
  const compNameStr = (ctx.tenant?.companyName || 'BIDDING ENTERPRISE').toUpperCase();
  const refStr = ctx.projectRefNo || 'REF: SEC-VII';
  allDocPages.forEach((p, pIndex) => {
    const { width: pW } = p.getSize();
    p.drawLine({
      start: { x: 36, y: 32 },
      end: { x: pW - 36, y: 32 },
      thickness: 1,
      color: rgb(0.2, 0.2, 0.2)
    });
    const centerTxt = `SECTION VII TECHNICAL SPECIFICATIONS • ${refStr}`;
    const cW = fontReg.widthOfTextAtSize(centerTxt, 7);
    p.drawText(centerTxt, { x: (pW - cW) / 2, y: 22, size: 7, font: fontReg, color: rgb(0.3, 0.3, 0.3) });
    drawFooterCompany(p, compNameStr, fontBold, (pW - cW) / 2);
    const pageNumTxt = `PAGE ${pIndex + 1} OF ${totalDocPages}`;
    const pNW = fontBold.widthOfTextAtSize(pageNumTxt, 7.5);
    p.drawText(pageNumTxt, { x: pW - 36 - pNW, y: 22, size: 7.5, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  });

  pdfDoc.setKeywords([OWN_PAGE_NUMBERS_KEYWORD]);
  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 5. FRAMEWORK AGREEMENT LIST GENERATOR ───
 */
export async function generateFrameworkAgreementListPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let items: any[] = mirrorSectionVi(ctx) ?? getStoredData(
    ['bidocs_fal'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  // Nothing saved: print a blank fill-in form. Never invent items, quantities or prices in a bid document.
  const blankForm = !Array.isArray(items) || items.length === 0;
  if (blankForm) items = Array.from({ length: 10 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Framework Agreement List',
    'Framework Agreement Deliverables & Indicative Schedules',
    ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
  );

  const startX = 36;
  let currentY = 820;
  const tableWidth = 540;

  const cols = [
    { label: '#', width: 30, align: 'center' },
    { label: 'Item / Service Type', width: 220, align: 'left' },
    { label: 'Max Qty', width: 55, align: 'center' },
    { label: 'Max Unit Price', width: 80, align: 'right' },
    { label: 'Total Price', width: 80, align: 'right' },
    { label: 'Indicative Timeframe', width: 75, align: 'center' }
  ];

  const drawFalHeader = (p: PDFPage, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawFalHeader(page, currentY);
  currentY -= 20;

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx];
    const descLines = wrapSpec(it.description, 210, fontReg, 6.8, 'Framework Item');
    const delLines = wrapText(sanitizePdfText(it.delivered || '30 Days'), 69, fontReg, 6.8);
    const rowHeight = Math.max(24, Math.max(descLines.length, delLines.length) * 10 + 6);

    if (currentY - rowHeight < (idx === items.length - 1 ? 115 : 52)) {
      page = pdfDoc.addPage(LEGAL_PORTRAIT);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Framework Agreement List',
        'Framework Agreement Deliverables (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
      );
      currentY = 820;
      drawFalHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    if (it.blank) { currentY -= rowHeight; continue; }

    // Column 1: #
    const itemNum = String(idx + 1);
    page.drawText(itemNum, { x: startX + 15 - fontReg.widthOfTextAtSize(itemNum, 6.8) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.2, 0.25, 0.3) });

    // Column 2: Item / Service Type (multi-line)
    descLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 34, y: currentY - 12 - lIdx * 9.5, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.25) });
    });

    // Column 3: Max Qty
    const qtyStr = it.quantity || '1 Lot';
    page.drawText(qtyStr, { x: startX + 250 + (55 - fontReg.widthOfTextAtSize(qtyStr, 6.8)) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 4: Max Unit Price
    const unitStr = formatNumber(it.unitAmount || '0');
    page.drawText(unitStr, { x: startX + 305 + 80 - fontReg.widthOfTextAtSize(unitStr, 6.8) - 4, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 5: Total Price
    const totalStr = formatNumber(it.total || it.unitAmount || '0');
    page.drawText(totalStr, { x: startX + 385 + 80 - fontReg.widthOfTextAtSize(totalStr, 6.8) - 4, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });

    // Column 6: Indicative Timeframe
    delLines.forEach((l, lIdx) => {
      page.drawText(l, { x: startX + 465 + (75 - fontReg.widthOfTextAtSize(l, 6.8)) / 2, y: currentY - 14 - lIdx * 9, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
    });

    currentY -= rowHeight;
  }

  currentY = drawBlankRows(page, fontReg, { startX, colWidths: cols.map(c => c.width), fromY: currentY, startIndex: items.length });

  // End of items marker
  if (items.length < 10 && currentY - 24 >= 115) {
    page.drawRectangle({
      x: startX,
      y: currentY - 18,
      width: tableWidth,
      height: 18,
      color: rgb(0.98, 0.98, 0.99),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const nfText = '— NOTHING FOLLOWS / END OF FRAMEWORK AGREEMENT LIST —';
    const nfW = fontReg.widthOfTextAtSize(nfText, 6.8);
    page.drawText(nfText, {
      x: startX + (tableWidth - nfW) / 2,
      y: currentY - 12,
      size: 6.8,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.62)
    });
    currentY -= 18;
  }

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Framework Agreement List', ctx.projectRefNo, ctx.projectTitle, false
  );

  // Stamp official running footer across every page
  const totalDocPages = pdfDoc.getPageCount();
  const allDocPages = pdfDoc.getPages();
  const compNameStr = (ctx.tenant?.companyName || 'BIDDING ENTERPRISE').toUpperCase();
  const refStr = ctx.projectRefNo || 'REF: FAL';
  allDocPages.forEach((p, pIndex) => {
    const { width: pW } = p.getSize();
    p.drawLine({
      start: { x: 36, y: 32 },
      end: { x: pW - 36, y: 32 },
      thickness: 1,
      color: rgb(0.2, 0.2, 0.2)
    });
    const centerTxt = `FRAMEWORK AGREEMENT LIST • ${refStr}`;
    const cW = fontReg.widthOfTextAtSize(centerTxt, 7);
    p.drawText(centerTxt, { x: (pW - cW) / 2, y: 22, size: 7, font: fontReg, color: rgb(0.3, 0.3, 0.3) });
    drawFooterCompany(p, compNameStr, fontBold, (pW - cW) / 2);
    const pageNumTxt = `PAGE ${pIndex + 1} OF ${totalDocPages}`;
    const pNW = fontBold.widthOfTextAtSize(pageNumTxt, 7.5);
    p.drawText(pageNumTxt, { x: pW - 36 - pNW, y: 22, size: 7.5, font: fontBold, color: rgb(0.1, 0.1, 0.1) });
  });

  pdfDoc.setKeywords([OWN_PAGE_NUMBERS_KEYWORD]);
  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 6. NFCC COMPUTATION GENERATOR ───
 */
export async function generateNfccComputationPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  const nfccData: any = getStoredData(
    ['bidocs_nfcc'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    {}
  );

  const currentAssets = parseFloat(`${nfccData.currentAssets || '0'}`.replace(/[^0-9.]/g, '')) || 0;
  const currentLiabilities = parseFloat(`${nfccData.currentLiabilities || '0'}`.replace(/[^0-9.]/g, '')) || 0;
  const ongoingValue = parseFloat(`${nfccData.ongoingContractsValue || nfccData.totalOngoing || '0'}`.replace(/[^0-9.]/g, '')) || 0;

  const netWorkingCapital = currentAssets - currentLiabilities;
  const subtotalK15 = netWorkingCapital * 15;
  const nfccTotal = Math.max(0, subtotalK15 - ongoingValue);
  const abc = parseFloat(`${ctx.activeProject?.abc || '0'}`.replace(/[^0-9.]/g, '')) || 0;

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Net Financial Contracting Capacity (NFCC) Computation',
    'Formula: NFCC = [(Current Assets - Current Liabilities) * 15] - Ongoing Contracts',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  let currentY = 810;
  const boxWidth = 540;

  page.drawRectangle({
    x: startX,
    y: currentY - 260,
    width: boxWidth,
    height: 260,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.7, 0.75, 0.85),
    borderWidth: 1
  });

  const lines = [
    { label: 'A. Current Assets (from BIR-stamped Audited Financial Statements):', val: formatCurrency(currentAssets), bold: false },
    { label: 'B. Less: Current Liabilities (from BIR-stamped Audited Financial Statements):', val: `(${formatCurrency(currentLiabilities)})`, bold: false },
    { label: 'C. Net Working Capital (Difference of Current Assets & Liabilities):', val: formatCurrency(netWorkingCapital), bold: true },
    { label: 'D. Factor Constant (K = 15):', val: 'x 15', bold: false },
    { label: 'E. Total Factor Product [(Current Assets - Current Liabilities) x 15]:', val: formatCurrency(subtotalK15), bold: true },
    { label: 'F. Less: Total Value of All Ongoing & Awarded Contracts:', val: `(${formatCurrency(ongoingValue)})`, bold: false },
    { label: 'G. NET FINANCIAL CONTRACTING CAPACITY (NFCC TOTAL):', val: formatCurrency(nfccTotal), bold: true, highlight: true }
  ];

  let lY = currentY - 25;
  lines.forEach(line => {
    if (line.highlight) {
      page.drawRectangle({
        x: startX + 4,
        y: lY - 6,
        width: boxWidth - 8,
        height: 26,
        color: rgb(0.1, 0.15, 0.25)
      });
      page.drawText(line.label, { x: startX + 10, y: lY + 2, size: 8, font: fontBold, color: rgb(0.95, 0.8, 0.25) });
      const valW = fontBold.widthOfTextAtSize(line.val, 9.5);
      page.drawText(line.val, { x: startX + boxWidth - valW - 14, y: lY + 2, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });
    } else {
      page.drawText(line.label, { x: startX + 12, y: lY, size: 8, font: line.bold ? fontBold : fontReg, color: rgb(0.1, 0.15, 0.2) });
      const valW = fontBold.widthOfTextAtSize(line.val, 8.5);
      page.drawText(line.val, { x: startX + boxWidth - valW - 16, y: lY, size: 8.5, font: line.bold ? fontBold : fontReg, color: rgb(0.1, 0.15, 0.2) });
    }
    lY -= 32;
  });

  currentY -= 280;
  const isSufficient = abc > 0 && nfccTotal >= abc; // no figures entered never reads as compliant
  page.drawRectangle({
    x: startX,
    y: currentY - 45,
    width: boxWidth,
    height: 45,
    color: isSufficient ? rgb(0.92, 0.98, 0.94) : rgb(0.99, 0.95, 0.95),
    borderColor: isSufficient ? rgb(0.3, 0.7, 0.4) : rgb(0.8, 0.3, 0.3),
    borderWidth: 1
  });

  page.drawText(`Approved Budget for the Contract (ABC): ${formatCurrency(abc)}`, {
    x: startX + 10,
    y: currentY - 16,
    size: 8,
    font: fontBold,
    color: rgb(0.1, 0.15, 0.25)
  });

  const statusMsg = isSufficient
    ? `[COMPLIANT] COMPLIANT: The NFCC of ${formatCurrency(nfccTotal)} is AT LEAST EQUAL to the ABC (${formatCurrency(abc)}).`
    : `Note: The NFCC must be at least equal to the ABC.`;
  page.drawText(statusMsg, {
    x: startX + 10,
    y: currentY - 32,
    size: 7.5,
    font: fontBold,
    color: isSufficient ? rgb(0.1, 0.5, 0.2) : rgb(0.7, 0.2, 0.2)
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'NFCC Computation', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 7. FINANCIAL BID FORM GENERATOR (Goods / Infra / Consulting) ───
 */
export async function generateFinancialBidFormPdf(ctx: DocResolveContext, category: 'INFRA' | 'GOODS' | 'CONSULTING' = 'INFRA'): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';
  const prefix = category === 'INFRA' ? 'bidform_infra' : category === 'CONSULTING' ? 'bidform_consulting' : 'bidform_goods';

  const formData: any = getStoredData(
    [`bidocs_${prefix}`, 'bidocs_bidform'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    {}
  );

  // No saved bid amount: leave the price blank to fill in. Never print an invented bid price.
  // The total is the Detailed Estimates total (figures and words); a typed total counts only when explicitly overridden.
  const bidEst = estimateOf(ctx);
  const bidAmountFigures: string = bidEst && formData.totalOverride !== true ? formatPeso(bidEst.total) : (formData.totalBidAmountFigures || formData.totalBidAmount || '');
  const bidAmountValue = parseFloat(`${bidAmountFigures}`.replace(/[^0-9.]/g, '')) || 0;
  const bidAmountWords: string = bidAmountValue > 0 ? numberToWords(bidAmountValue) : '______________________________';

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    `Financial Bid Form (${category === 'INFRA' ? 'Infrastructure' : category === 'CONSULTING' ? 'Consulting Services' : 'Goods'})`,
    'Official Proposal Submitted to Bids and Awards Committee',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  let currentY = 820;
  const boxWidth = 540;

  // Wrapped prose at the largest size that fits (never clipped at the margin); the price box sits between the two parts.
  const topBlocks: ProseBlock[] = [
    { text: 'To: The Bids and Awards Committee (BAC)', bold: true, gap: 0.1 },
    { text: `${ctx.procuringEntity || 'Procuring Entity Authority'}`, gap: 1 },
    { text: `Project Identification No. / PhilGEPS / mGEPS Ref. No.: ${ctx.projectRefNo || '____________________'}`, bold: true, gap: 1 },
    { text: 'Having examined the Philippine Bidding Documents (PBDs) including the Supplemental / Bid Bulletins, the receipt of which is hereby duly acknowledged, we, the undersigned, declare that:', gap: 0.9 },
    { text: 'a. We have no reservation to the PBDs, including the Supplemental or Bid Bulletins, for the Procurement Project;', indent: 8 },
    { text: 'b. We offer to execute the Works / deliver the Goods / perform Services in conformity with the PBDs;', indent: 8 },
    { text: 'c. The total price of our Bid, excluding any discounts offered below is:', indent: 8 },
  ];
  const bottomBlocks: ProseBlock[] = [
    'd. Our Bid shall be valid for the period specified in the PBDs (120 calendar days from the date of the bid opening);',
    'e. If our Bid is accepted, we undertake to provide a performance security in the form, amounts, and within the times specified in the PBDs;',
    'f. We agree to abide by this Bid for the Bid Validity Period and it shall remain binding upon us and may be accepted at any time before expiration of that period;',
    'g. Until a formal Contract is prepared and executed, this Bid, together with your written acceptance thereof and your Notice of Award, shall be binding upon us.',
  ].map((text) => ({ text, indent: 8 }));
  const fitBox = { x: startX, width: boxWidth, maxSize: 10.5, minSize: 7 };
  const bodySize = Math.min(
    layoutProse(fontReg, fontBold, topBlocks, { ...fitBox, height: 330 }).size,
    layoutProse(fontReg, fontBold, bottomBlocks, { ...fitBox, height: 250 }).size
  );
  const sizedBox = { ...fitBox, maxSize: bodySize, height: 1000 };
  currentY = layoutProse(fontReg, fontBold, topBlocks, sizedBox).draw(page, currentY);

  currentY -= 6;
  page.drawRectangle({
    x: startX,
    y: currentY - 56,
    width: boxWidth,
    height: 56,
    color: rgb(0.08, 0.12, 0.22)
  });

  page.drawText('TOTAL BID PRICE PROPOSAL (IN WORDS & FIGURES):', {
    x: startX + 10,
    y: currentY - 15,
    size: 8,
    font: fontBold,
    color: rgb(0.95, 0.78, 0.25)
  });

  // The amount in words can be long: wrap it inside the box, shrinking only as far as needed
  const wordsText = sanitizePdfText(`Philippine Pesos: ${bidAmountWords.toUpperCase()}`);
  let wSize = 8.5;
  let wLines = wrapText(wordsText, boxWidth - 20, fontBold, wSize);
  while (wLines.length > 2 && wSize > 6.5) { wSize -= 0.5; wLines = wrapText(wordsText, boxWidth - 20, fontBold, wSize); }
  wLines.slice(0, 2).forEach((l, k) => {
    page.drawText(l, { x: startX + 10, y: currentY - 28 - k * 10, size: wSize, font: fontBold, color: rgb(1, 1, 1) });
  });

  page.drawText(bidAmountValue > 0 ? `(PHP ${formatNumber(bidAmountFigures)})` : '(PHP ____________________)', {
    x: startX + 10,
    y: currentY - 28 - Math.min(2, wLines.length) * 10 - 3,
    size: 10,
    font: fontBold,
    color: rgb(0.4, 0.9, 0.5)
  });

  currentY -= 56 + 12;
  layoutProse(fontReg, fontBold, bottomBlocks, sizedBox).draw(page, currentY);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Financial Bid Form', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 8. BILL OF QUANTITIES (BOQ) GENERATOR ───
 */
export async function generateBillOfQuantitiesPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  let boqRows: any[] = getStoredData(
    ['bidocs_boq'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  const boqEst = estimateOf(ctx);
  if (boqEst && boqEst.materials && boqEst.materials.length > 0) {
    // Same as the BOQ screen: Form L materials listed, labor / logistics / equipment / other as lump sums, so the BOQ total is the Form L total.
    boqRows = boqEst.materials.map((m: any, i: number) => ({ itemNo: m.itemNo || String(i + 1), description: m.description, unit: m.unit || 'Unit', qty: m.quantity || 1, unitPrice: m.unitPrice, amount: peso(materialCents(m)) }));
    let lsNo = boqRows.length + 1;
    estimateLumpSums(boqEst.totals).forEach((l) => boqRows.push({ itemNo: `LS-${lsNo++}`, description: l.label, unit: 'Lot', qty: 1, unitPrice: l.amount, amount: l.amount }));
  } else if (Array.isArray(boqRows) && boqRows.length > 0) {
    // The BOQ screen saves { quantity, unitPrice }; older data used { qty, amount }. Normalise so quantity is never lost.
    const n = (v: unknown) => parseFloat(`${v ?? ''}`.replace(/[^0-9.-]/g, '')) || 0;
    boqRows = boqRows.map((r: any) => {
      const qty = n(r.qty ?? r.quantity) || 1;
      const unitPrice = n(r.unitPrice ?? r.unitCost ?? r.unitAmount);
      return { ...r, qty, unitPrice, amount: unitPrice ? qty * unitPrice : n(r.amount) };
    });
    // Same lump-sum rows as the on-screen BOQ (Form L labor / logistics / equipment), so the total matches it.
    const est: any = getStoredData(['bidocs_detailed_estimates'], tenantId, [scopeKey, ctx.projectRefNo, ctx.activeProject?.id], null);
    let ls = boqRows.length + 1;
    const lump = (label: string, v: unknown) => {
      const amount = n(v);
      if (amount > 0) boqRows.push({ itemNo: `LS-${ls++}`, description: label, unit: 'Lot', qty: 1, unitPrice: amount, amount });
    };
    if (est && !Array.isArray(est)) {
      lump('DIRECT LABOR & TECHNICAL PERSONNEL SERVICES (Installation, Assembly, Testing & Commissioning from Form L Detailed Estimates)', est.totalLaborCost);
      lump('MOBILIZATION, HAULING & TRANSPORTATION LOGISTICS (Freight, Site Delivery & Handling from Form L Detailed Estimates)', est.totalLogisticsCost);
      lump('SPECIALIZED EQUIPMENT RENTAL & MACHINERY UTILIZATION (Tools, Lifting & Rigging Operations from Form L Detailed Estimates)', est.totalEquipmentCost);
    }
  }

  // Nothing saved: print a blank fill-in form. Never invent items or prices in a bid document.
  const blankForm = !Array.isArray(boqRows) || boqRows.length === 0;
  if (blankForm) boqRows = Array.from({ length: 16 }, () => ({ blank: true }));

  // Standard PH (DPWH / PBD) Bill of Quantities, Legal landscape: Item | Description | Unit | Qty | Unit Price | Amount.
  const startX = 36;
  const tableWidth = 864;
  const colW = [44, 470, 56, 56, 116, 122];
  const colX = colW.reduce<number[]>((acc, w, i) => { acc.push(i === 0 ? startX : acc[i - 1] + colW[i - 1]); return acc; }, []);
  const ink = rgb(0.12, 0.12, 0.14);
  const descSize = 7.2;
  const descLH = 8.8;
  const MAX_ROW_LINES = 34; // a single row is split into "(cont.)" rows beyond this so it never exceeds a page
  const companyName = (ctx.tenant?.companyName || '').toUpperCase();
  const projTitle = sanitizePdfText(ctx.projectTitle || ctx.activeProject?.title || '');
  const location = sanitizePdfText(ctx.procuringEntity || ctx.activeProject?.procuringEntity || '');
  const refNo = ctx.projectRefNo || 'N/A';

  // Header block (above the body zone) + repeated column header on every page
  const drawPageHeader = (p: PDFPage, continuation: boolean) => {
    const title = continuation ? 'BILL OF QUANTITIES (CONTINUATION)' : 'BILL OF QUANTITIES';
    const tw = fontBold.widthOfTextAtSize(title, 12);
    p.drawText(title, { x: (936 - tw) / 2, y: 588, size: 12, font: fontBold, color: ink });
    p.drawLine({ start: { x: (936 - tw) / 2, y: 585 }, end: { x: (936 + tw) / 2, y: 585 }, thickness: 0.8, color: ink });
    let nameLine = `Name: ${projTitle || '________________________________'}`;
    while (nameLine.length > 8 && fontBold.widthOfTextAtSize(nameLine, 8) > tableWidth * 0.68) nameLine = `${nameLine.slice(0, -4).trimEnd()}...`;
    p.drawText(nameLine, { x: startX, y: 571, size: 8, font: fontBold, color: ink });
    let locLine = location ? `Location: ${location}` : '';
    while (locLine.length > 12 && fontBold.widthOfTextAtSize(locLine, 8) > tableWidth * 0.3) locLine = `${locLine.slice(0, -4).trimEnd()}...`;
    if (locLine) p.drawText(locLine, { x: startX + tableWidth - fontBold.widthOfTextAtSize(locLine, 8), y: 571, size: 8, font: fontBold, color: ink });
    let bidder = `Name of Bidder: ${companyName}`;
    while (bidder.length > 8 && fontBold.widthOfTextAtSize(bidder, 8) > tableWidth * 0.68) bidder = `${bidder.slice(0, -4).trimEnd()}...`;
    p.drawText(bidder, { x: startX, y: 557, size: 8, font: fontBold, color: ink });
    const pid = `Project ID No. ${refNo}`;
    p.drawText(pid, { x: startX + tableWidth - fontBold.widthOfTextAtSize(pid, 8), y: 557, size: 8, font: fontBold, color: ink });

    // Column header: numbered row (1..6) + titled row
    const labels: string[][] = [['Item'], ['Description'], ['Unit'], ['Qty'], ['Unit Price', '(Pesos)'], ['Amount', '(Pesos)']];
    p.drawRectangle({ x: startX, y: 541, width: tableWidth, height: 12, color: rgb(0.93, 0.94, 0.95), borderColor: ink, borderWidth: 0.6 });
    p.drawRectangle({ x: startX, y: 513.5, width: tableWidth, height: 27.5, color: rgb(0.96, 0.97, 0.98), borderColor: ink, borderWidth: 0.8 });
    labels.forEach((lines, i) => {
      if (i > 0) p.drawLine({ start: { x: colX[i], y: 513.5 }, end: { x: colX[i], y: 553 }, thickness: 0.6, color: ink });
      const num = String(i + 1);
      p.drawText(num, { x: colX[i] + (colW[i] - fontReg.widthOfTextAtSize(num, 6.8)) / 2, y: 544, size: 6.8, font: fontReg, color: ink });
      lines.forEach((ln, li) => {
        const text = li === 0 ? ln.toUpperCase() : ln;
        const f = li === 0 ? fontBold : fontReg;
        const sz = li === 0 ? 7.2 : 6.4;
        const x = i === 1 ? colX[i] + 6 : colX[i] + (colW[i] - f.widthOfTextAtSize(text, sz)) / 2;
        p.drawText(text, { x, y: lines.length === 1 ? 524 : 529 - li * 8.5, size: sz, font: f, color: ink });
      });
    });
  };

  let page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  drawPageHeader(page, false);
  let currentY = 513.5;
  const bottomLimit = 118;
  const summaryRowH = 18;

  // Expand rows: wrapped description lines, split into "(cont.)" rows when too tall for one page
  interface BoqPrintRow { item: string; lines: string[]; unit: string; qty: string; unitPrice: string; amount: string; cont: boolean; lump: boolean }
  const printRows: BoqPrintRow[] = [];
  let materialsTotal = 0;
  let lumpTotal = 0;
  boqRows.forEach((row, idx) => {
    if (row.blank) {
      printRows.push({ item: '', lines: [''], unit: '', qty: '', unitPrice: '', amount: '', cont: false, lump: false });
      return;
    }
    const amt = parseFloat(`${row.amount || (Number(row.qty || 1) * Number(row.unitPrice || 0)) || 0}`.replace(/[^0-9.]/g, '')) || 0;
    const itemNo = String(row.itemNo || idx + 1);
    const lump = /^LS-/i.test(itemNo);
    if (lump) lumpTotal += amt; else materialsTotal += amt;
    const specs = specLines(row.description || 'Scope Item');
    const base = specs.length ? specs : ['Scope Item'];
    const lines = base.flatMap((l, i) => wrapText(sanitizePdfText(specs.length > 1 && i > 0 ? `- ${l}` : l), colW[1] - 12, fontReg, descSize));
    for (let s = 0, k = 0; s < lines.length || k === 0; s += MAX_ROW_LINES, k++) {
      printRows.push({
        item: k === 0 ? sanitizePdfText(itemNo) : `${sanitizePdfText(itemNo)} (cont.)`,
        lines: lines.slice(s, s + MAX_ROW_LINES),
        unit: k === 0 ? sanitizePdfText(row.unit || 'lot') : '-',
        qty: k === 0 ? sanitizePdfText(String(row.qty || 1)) : '-',
        unitPrice: k === 0 ? formatNumber(row.unitPrice || amt) : '-',
        amount: k === 0 ? formatNumber(amt) : '',
        cont: k > 0,
        lump
      });
    }
  });
  const grandTotal = materialsTotal + lumpTotal;
  const summaryRows: { label: string; value: string; strong?: boolean }[] = [];
  if (lumpTotal > 0) {
    summaryRows.push({ label: 'SUBTOTAL - DIRECT MATERIALS & SUPPLY:', value: formatCurrency(materialsTotal) });
    summaryRows.push({ label: 'LUMP SUM - LABOR, LOGISTICS & EQUIPMENT (FROM FORM L):', value: formatCurrency(lumpTotal) });
  }
  summaryRows.push({ label: 'TOTAL CALCULATED BID PRICE (DELIVERED FINAL DESTINATION):', value: blankForm ? '' : formatCurrency(grandTotal), strong: true });
  const wordsText = sanitizePdfText(`Amount in words: ${blankForm ? '____________________________________________' : numberToWords(grandTotal)}`);
  const wordsLines = wrapText(wordsText, tableWidth - 12, fontBold, 7.5);
  const closingH = summaryRows.length * summaryRowH + 8 + wordsLines.length * 10 + 6;

  const drawBoqRow = (r: BoqPrintRow, y: number, h: number, shade: boolean) => {
    page.drawRectangle({ x: startX, y: y - h, width: tableWidth, height: h, color: shade ? rgb(0.975, 0.98, 0.985) : rgb(1, 1, 1), borderColor: ink, borderWidth: 0.5 });
    colX.slice(1).forEach((x) => page.drawLine({ start: { x, y: y - h }, end: { x, y }, thickness: 0.5, color: ink }));
    const mid = y - h / 2 - 2.4;
    const f = r.lump ? fontBold : fontReg;
    const cx = (t: string, i: number, font: PDFFont, sz: number) => page.drawText(t, { x: colX[i] + (colW[i] - font.widthOfTextAtSize(t, sz)) / 2, y: mid, size: sz, font, color: ink });
    const rx = (t: string, i: number, font: PDFFont, sz: number) => page.drawText(t, { x: colX[i] + colW[i] - 6 - font.widthOfTextAtSize(t, sz), y: mid, size: sz, font, color: ink });
    cx(r.item, 0, fontBold, r.item.length > 9 ? 5.6 : 7);
    const top = y - 4.5 - descSize;
    r.lines.forEach((l, li) => {
      page.drawText(l, { x: colX[1] + 6, y: top - li * descLH + 2, size: descSize, font: r.lump || (li === 0 && r.lines.length > 1 && !r.cont) ? fontBold : f, color: ink });
    });
    cx(r.unit, 2, fontReg, 7);
    cx(r.qty, 3, fontReg, 7);
    rx(r.unitPrice, 4, fontReg, 7);
    if (r.amount) rx(r.amount, 5, fontBold, 7.2);
  };

  printRows.forEach((r, idx) => {
    const h = Math.max(20, r.lines.length * descLH + 9);
    const isLast = idx === printRows.length - 1;
    if (currentY - h < (isLast ? bottomLimit + closingH : 52)) {
      page = pdfDoc.addPage(LEGAL_LANDSCAPE);
      drawPageHeader(page, true);
      currentY = 513.5;
    }
    drawBoqRow(r, currentY, h, idx % 2 === 1);
    currentY -= h;
  });

  // Totals (final page only): subtotal / lump sum / grand total, amount in words
  summaryRows.forEach((s) => {
    page.drawRectangle({
      x: startX, y: currentY - summaryRowH, width: tableWidth, height: summaryRowH,
      color: s.strong ? rgb(0.99, 0.95, 0.8) : rgb(0.95, 0.96, 0.97), borderColor: ink, borderWidth: s.strong ? 0.9 : 0.5
    });
    page.drawLine({ start: { x: colX[5], y: currentY - summaryRowH }, end: { x: colX[5], y: currentY }, thickness: 0.5, color: ink });
    const lw = fontBold.widthOfTextAtSize(s.label, s.strong ? 7.8 : 7.2);
    page.drawText(s.label, { x: colX[5] - 8 - lw, y: currentY - summaryRowH / 2 - 2.6, size: s.strong ? 7.8 : 7.2, font: fontBold, color: ink });
    const vw = fontBold.widthOfTextAtSize(s.value, s.strong ? 8.4 : 7.6);
    page.drawText(s.value, { x: colX[5] + colW[5] - 6 - vw, y: currentY - summaryRowH / 2 - 2.8, size: s.strong ? 8.4 : 7.6, font: fontBold, color: ink });
    currentY -= summaryRowH;
  });
  currentY -= 8;
  wordsLines.forEach((l, i) => {
    page.drawText(l, { x: startX + 6, y: currentY - 8 - i * 10, size: 7.5, font: fontBold, color: ink });
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Bill of Quantities', ctx.projectRefNo, ctx.projectTitle, true
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 9. DETAILED ESTIMATES (FORM L) GENERATOR ───
 */
export async function generateDetailedEstimatesPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  const estData: any = getStoredData(
    ['bidocs_detailed_estimates', 'bidocs_estimates'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    {}
  );

  const calcMatFromList = Array.isArray(estData.materials) && estData.materials.length > 0
    ? estData.materials.reduce((sum: number, m: any) => sum + (Number(m.quantity) || 0) * (Number(m.unitPrice) || 0), 0)
    : undefined;
  const calcLabFromList = Array.isArray(estData.labors) && estData.labors.length > 0
    ? estData.labors.reduce((sum: number, l: any) => sum + (Number(l.noOfWorkers) || 0) * (Number(l.noOfDays) || 0) * (Number(l.dailyPrice) || 0), 0)
    : undefined;
  const calcEqFromList = Array.isArray(estData.equipments) && estData.equipments.length > 0
    ? estData.equipments.reduce((sum: number, e: any) => sum + (Number(e.noOfDays) || 0) * (Number(e.dailyPrice) || 0), 0)
    : 0;
  const calcLogFromList = Array.isArray(estData.logistics) && estData.logistics.length > 0
    ? estData.logistics.reduce((sum: number, lg: any) => sum + (Number(lg.noOfVehicles) || 0) * (Number(lg.noOfDays) || 0) * (Number(lg.dailyRate) || 0), 0)
    : 0;


  const calcEqAndLog = (Array.isArray(estData.equipments) && estData.equipments.length > 0) || (Array.isArray(estData.logistics) && estData.logistics.length > 0)
    ? calcEqFromList + calcLogFromList
    : undefined;

  const estSrc = estimateOf(ctx);
  const directMaterials = estSrc ? peso(estSrc.totals.materialsCents) : Number(estData.totalMaterialsCost ?? estData.totalMaterials ?? calcMatFromList ?? 0);
  const directLabor = estSrc ? peso(estSrc.totals.laborCents) : Number(estData.totalLaborCost ?? estData.totalLabor ?? calcLabFromList ?? 0);
  // The Form L screen saves logistics apart from equipment; the PDF line is "Equipment & Logistics", so add it back.
  const storedEquipment = estData.totalEquipmentCost ?? estData.totalEquipment;
  const directEquipment = estSrc ? peso(estSrc.totals.logisticsCents + estSrc.totals.equipmentCents + estSrc.totals.otherCents) : storedEquipment !== undefined
    ? Number(storedEquipment) + Number(estData.totalLogisticsCost || 0)
    : Number(calcEqAndLog ?? 0);
  const directCost = directLabor + directMaterials + directEquipment;

  // OCM, profit and VAT are printed only when the user saved them. They are never added at assumed percentages,
  // so the Form L total always equals the saved estimate (and the bid amount on the Financial Bid Form).
  const ocm = Number(estData.ocmAmount || 0);
  const profit = Number(estData.profitAmount || 0);
  const vat = Number(estData.vatAmount || 0);
  const grandTotal = directCost + ocm + profit + vat;

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    '(Form L) Detailed Estimates Breakdown',
    'Direct Material, Labor, Equipment, OCM, Profit & Taxes',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  let currentY = 810;
  const boxWidth = 540;

  page.drawRectangle({
    x: startX,
    y: currentY - 260,
    width: boxWidth,
    height: 260,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.7, 0.75, 0.85),
    borderWidth: 1
  });

  const costLines = [
    { label: '1. Direct Materials Cost (Civil, Hardware, Structural & Architectural):', val: formatCurrency(directMaterials), bold: false },
    { label: '2. Direct Labor Cost (Engineers, Foremen, Skilled & Unskilled Labor):', val: formatCurrency(directLabor), bold: false },
    { label: '3. Direct Equipment & Logistics Rental / Utilization Cost:', val: formatCurrency(directEquipment), bold: false },
    { label: 'A. TOTAL DIRECT COST (Materials + Labor + Equipment):', val: formatCurrency(directCost), bold: true },
    { label: 'B. Overhead, Contingencies & Miscellaneous (OCM):', val: formatCurrency(ocm), bold: false },
    { label: "C. Contractor's Profit (CP):", val: formatCurrency(profit), bold: false },
    { label: 'D. Value Added Tax (VAT / Government Statutory Taxes):', val: formatCurrency(vat), bold: false },
    { label: 'TOTAL ESTIMATED PROJECT BID PRICE (FORM L):', val: formatCurrency(grandTotal), bold: true, highlight: true }
  ];

  let cY = currentY - 22;
  costLines.forEach(line => {
    if (line.highlight) {
      page.drawRectangle({
        x: startX + 4,
        y: cY - 6,
        width: boxWidth - 8,
        height: 26,
        color: rgb(0.1, 0.15, 0.25)
      });
      page.drawText(line.label, { x: startX + 10, y: cY + 2, size: 8, font: fontBold, color: rgb(0.95, 0.8, 0.25) });
      const valW = fontBold.widthOfTextAtSize(line.val, 9.5);
      page.drawText(line.val, { x: startX + boxWidth - valW - 14, y: cY + 2, size: 9.5, font: fontBold, color: rgb(1, 1, 1) });
    } else {
      page.drawText(line.label, { x: startX + 12, y: cY, size: 7.8, font: line.bold ? fontBold : fontReg, color: rgb(0.1, 0.15, 0.2) });
      const valW = fontBold.widthOfTextAtSize(line.val, 8);
      page.drawText(line.val, { x: startX + boxWidth - valW - 16, y: cY, size: 8, font: line.bold ? fontBold : fontReg, color: rgb(0.1, 0.15, 0.2) });
    }
    cY -= 28;
  });

  // Amount in words and the itemized direct costs (labor by role / logistics / equipment / other), straight from the saved Form L rows.
  let dY = currentY - 260 - 18;
  if (grandTotal > 0) {
    wrapText(sanitizePdfText(`Amount in words: ${numberToWords(grandTotal)}`), boxWidth - 12, fontBold, 8.5).forEach((l, k) => {
      page.drawText(l, { x: startX + 6, y: dY - k * 11, size: 8.5, font: fontBold, color: rgb(0.08, 0.12, 0.22) });
      if (k === 0) dY -= 0;
    });
    dY -= 30;
  }
  if (estSrc) {
    const detail: { label: string; basis: string; cents: number }[] = [];
    (estSrc.labors || []).forEach((l: any) => detail.push({ label: `Labor: ${l.description || '-'}`, basis: `${l.noOfWorkers} x ${l.noOfDays} day(s) x ${formatNumber(l.dailyPrice)}`, cents: laborCentsOf(l) }));
    (estSrc.logistics || []).forEach((l: any) => detail.push({ label: `Logistics: ${l.description || '-'}`, basis: `${l.noOfVehicles} x ${l.noOfDays} day(s) x ${formatNumber(l.dailyRate)}`, cents: logisticsCentsOf(l) }));
    if (!estSrc.noEquipmentNeeded) (estSrc.equipments || []).forEach((e: any) => detail.push({ label: `Equipment: ${e.description || '-'}`, basis: `${e.noOfDays} day(s) x ${formatNumber(e.dailyPrice)}`, cents: equipmentCentsOf(e) }));
    (estSrc.others || []).forEach((o: any) => detail.push({ label: `Other: ${o.description || '-'}`, basis: `${o.quantity} x ${formatNumber(o.unitPrice)}`, cents: otherCentsOf(o) }));
    if (detail.length) {
      page.drawRectangle({ x: startX, y: dY - 16, width: boxWidth, height: 18, color: rgb(0.12, 0.16, 0.24) });
      page.drawText('ITEMIZED LABOR, LOGISTICS, EQUIPMENT & OTHER DIRECT COSTS', { x: startX + 8, y: dY - 10, size: 7.5, font: fontBold, color: rgb(1, 1, 1) });
      dY -= 18;
      for (const d of detail) {
        if (dY - 17 < 130) { page.drawText('... remaining lines: see the (L) Detailed Estimates Form', { x: startX + 8, y: dY - 10, size: 7, font: fontReg, color: rgb(0.3, 0.35, 0.4) }); break; }
        page.drawRectangle({ x: startX, y: dY - 17, width: boxWidth, height: 17, color: rgb(0.98, 0.99, 1), borderColor: rgb(0.8, 0.84, 0.9), borderWidth: 0.5 });
        const lab = wrapText(sanitizePdfText(d.label), 250, fontReg, 7.6)[0] || '';
        page.drawText(lab, { x: startX + 6, y: dY - 12, size: 7.6, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
        page.drawText(sanitizePdfText(d.basis), { x: startX + 270, y: dY - 12, size: 7.2, font: fontReg, color: rgb(0.35, 0.4, 0.45) });
        const v = formatNumber(peso(d.cents));
        page.drawText(v, { x: startX + boxWidth - 6 - fontBold.widthOfTextAtSize(v, 7.8), y: dY - 12, size: 7.8, font: fontBold, color: rgb(0.1, 0.15, 0.2) });
        dY -= 17;
      }
    }
  }

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Detailed Estimates Form L', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * Draws the saved Organizational Chart nodes ({id, name, position, prcLicense, contact, department, level 1-4, parentId})
 * as boxes row by row (a level wider than 8 boxes wraps to another row) with elbow connectors from each parent.
 */
function drawSavedOrgChart(page: PDFPage, nodes: any[], fontBold: PDFFont, fontReg: PDFFont) {
  const left = 36, width = 864, top = 506, bottom = 128, perRow = 8, gapX = 8;
  const levels = Array.from(new Set(nodes.map((n) => Math.min(4, Math.max(1, Number(n.level) || 1))))).sort((a, b) => a - b);
  const order = new Map<string, number>(nodes.map((n, i) => [String(n.id), i]));
  const rows: any[][] = [];
  const placed: Record<string, { x: number; y: number; w: number; h: number }> = {};
  levels.forEach((lv) => {
    const inLevel = nodes
      .filter((n) => Math.min(4, Math.max(1, Number(n.level) || 1)) === lv)
      .sort((a, b) => (order.get(String(a.parentId)) ?? -1) - (order.get(String(b.parentId)) ?? -1) || (order.get(String(a.id)) ?? 0) - (order.get(String(b.id)) ?? 0));
    for (let i = 0; i < inLevel.length; i += perRow) rows.push(inLevel.slice(i, i + perRow));
  });
  const gapY = rows.length > 4 ? 16 : 26;
  const boxH = Math.min(74, (top - bottom - (rows.length - 1) * gapY) / rows.length);
  rows.forEach((row, ri) => {
    const w = Math.min(200, (width - (row.length - 1) * gapX) / row.length);
    const x0 = left + (width - (row.length * w + (row.length - 1) * gapX)) / 2;
    const yTop = top - ri * (boxH + gapY);
    row.forEach((n, ci) => { placed[String(n.id)] = { x: x0 + ci * (w + gapX), y: yTop - boxH, w, h: boxH }; });
  });
  const ink = rgb(0.1, 0.15, 0.25);
  // connectors first so the boxes sit on top of them
  nodes.forEach((n) => {
    const c = placed[String(n.id)], p = n.parentId ? placed[String(n.parentId)] : undefined;
    if (!c || !p || p.y <= c.y) return;
    const px = p.x + p.w / 2, cx = c.x + c.w / 2, midY = c.y + c.h + gapY / 2;
    const seg = (x1: number, y1: number, x2: number, y2: number) => page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.9, color: rgb(0.4, 0.5, 0.65) });
    seg(px, p.y, px, midY); seg(px, midY, cx, midY); seg(cx, midY, cx, c.y + c.h);
  });
  nodes.forEach((n) => {
    const b = placed[String(n.id)];
    if (!b) return;
    const head = Number(n.level) === 1;
    page.drawRectangle({ x: b.x, y: b.y, width: b.w, height: b.h, color: head ? rgb(0.08, 0.12, 0.22) : rgb(0.96, 0.98, 1), borderColor: head ? rgb(0.95, 0.78, 0.25) : rgb(0.6, 0.7, 0.85), borderWidth: 1 });
    const parts: { t: string; f: PDFFont; k: number; c: ReturnType<typeof rgb> }[] = [
      { t: n.department || '', f: fontBold, k: 0.8, c: head ? rgb(0.95, 0.78, 0.25) : rgb(0.3, 0.4, 0.6) },
      { t: n.name || '', f: fontBold, k: 1.1, c: head ? rgb(1, 1, 1) : ink },
      { t: n.position || '', f: fontReg, k: 1, c: head ? rgb(0.9, 0.93, 1) : rgb(0.25, 0.3, 0.4) },
      { t: n.prcLicense || '', f: fontReg, k: 0.9, c: head ? rgb(0.9, 0.93, 1) : rgb(0.35, 0.4, 0.5) },
      { t: n.contact || '', f: fontReg, k: 0.9, c: head ? rgb(0.9, 0.93, 1) : rgb(0.35, 0.4, 0.5) }
    ].filter((p) => p.t);
    let size = 7;
    let lines: { s: string; f: PDFFont; sz: number; c: ReturnType<typeof rgb> }[] = [];
    for (;;) {
      lines = parts.flatMap((p) => wrapLines(p.t, b.w - 8, p.f, size * p.k).map((s) => ({ s, f: p.f, sz: size * p.k, c: p.c })));
      if (lines.reduce((h, l) => h + l.sz + 1.6, 0) <= b.h - 6 || size <= 3.8) break;
      size -= 0.2;
    }
    const total = lines.reduce((h, l) => h + l.sz + 1.6, 0);
    let y = b.y + b.h - (b.h - total) / 2;
    lines.forEach((l) => {
      y -= l.sz + 1.6;
      page.drawText(l.s, { x: b.x + (b.w - l.f.widthOfTextAtSize(l.s, l.sz)) / 2, y: y + 1.2, size: l.sz, font: l.f, color: l.c });
    });
  });
}

/**
 * ─── 10. ORGANIZATIONAL CHART GENERATOR ───
 */
export async function generateOrgChartPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Contractor\'s Organizational Chart for the Contract to be Bid',
    'Project Management, Engineering, Safety & Supervisory Hierarchy',
    ctx.projectRefNo, ctx.projectTitle, true
  );

  const tenantIdForChart = ctx.tenant?.id || 'default';
  const savedNodes = getStoredData<any[]>(['bidocs_org_chart'], tenantIdForChart, templateScopeKeys(ctx, tenantIdForChart), [])
    .filter((n) => n && (n.name || n.position));
  if (savedNodes.length > 0) {
    // What was entered in the Organizational Chart template, laid out by level (not the generic placeholder chart).
    drawSavedOrgChart(page, savedNodes, fontBold, fontReg);
    await drawOfficialFooter(pdfDoc, page, fontBold, fontReg, ctx.tenant, 'Organizational Chart', ctx.projectRefNo, ctx.projectTitle, true);
    return await exportPdfDocAsDataUri(pdfDoc);
  }

  const pageWidth = 936;
  const centerX = pageWidth / 2;

  const drawOrgBox = (title: string, name: string, x: number, y: number, w: number, h: number, isHead: boolean = false) => {
    page.drawRectangle({
      x: x - w / 2,
      y: y - h / 2,
      width: w,
      height: h,
      color: isHead ? rgb(0.08, 0.12, 0.22) : rgb(0.96, 0.98, 1),
      borderColor: isHead ? rgb(0.95, 0.78, 0.25) : rgb(0.6, 0.7, 0.85),
      borderWidth: 1
    });

    const titleW = fontBold.widthOfTextAtSize(title, 7.5);
    page.drawText(title, {
      x: x - titleW / 2,
      y: y + 4,
      size: 7.5,
      font: fontBold,
      color: isHead ? rgb(0.95, 0.78, 0.25) : rgb(0.1, 0.15, 0.25)
    });

    const nameW = fontReg.widthOfTextAtSize(name, 7);
    page.drawText(name, {
      x: x - nameW / 2,
      y: y - 9,
      size: 7,
      font: fontReg,
      color: isHead ? rgb(1, 1, 1) : rgb(0.25, 0.3, 0.4)
    });
  };

  const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
    page.drawLine({
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      thickness: 1,
      color: rgb(0.4, 0.5, 0.65)
    });
  };

  drawOrgBox('AUTHORIZED MANAGING OFFICER (AMO)', ctx.tenant?.authorizedSignatory?.name || 'Managing Director', centerX, 480, 220, 36, true);
  drawLine(centerX, 462, centerX, 430);

  drawOrgBox('PROJECT MANAGER', 'Engr. Assigned Project Lead (Civil/EE)', centerX, 410, 200, 36);
  drawLine(centerX, 392, centerX, 365);
  drawLine(centerX - 300, 365, centerX + 300, 365);

  const branches = [
    { title: 'PROJECT ENGINEER', name: 'Engr. Lead Civil / Systems Engineer', x: centerX - 300 },
    { title: 'MATERIALS ENGINEER', name: 'Accredited Materials QA/QC', x: centerX - 100 },
    { title: 'SAFETY & HEALTH OFFICER', name: 'Certified DOLE-BOSH Officer', x: centerX + 100 },
    { title: 'QUALITY CONTROL / FOREMAN', name: 'General Site Operations Lead', x: centerX + 300 }
  ];

  branches.forEach(b => {
    drawLine(b.x, 365, b.x, 335);
    drawOrgBox(b.title, b.name, b.x, 315, 175, 34);
    drawLine(b.x, 298, b.x, 270);
    drawOrgBox('SKILLED WORKFORCE / LOGISTICS', 'Field Technicians & Labor Team', b.x, 252, 175, 30);
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Organizational Chart', ctx.projectRefNo, ctx.projectTitle, true
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/** Shared helpers for the two matrix-style generators below. */
const DOC_INK = rgb(0.08, 0.1, 0.16);

/** Draws wrapped lines centred (or left aligned) inside a cell box whose top edge is `top` and height `h`. */
const drawCellLines = (
  page: PDFPage,
  lines: string[],
  box: { x: number; w: number; top: number; h: number },
  size: number,
  font: PDFFont,
  align: 'center' | 'left' = 'center',
  color = DOC_INK
) => {
  const lh = size + 1.8;
  lines.forEach((line, i) => {
    const bt = box.top - (box.h - lines.length * lh) / 2 - i * lh;
    const baseline = bt - lh / 2 - size * 0.33;
    const w = font.widthOfTextAtSize(line, size);
    const x = align === 'center' ? box.x + (box.w - w) / 2 : box.x + 3;
    page.drawText(line, { x, y: baseline, size, font, color });
  });
};

/** Wrap that keeps explicit line breaks. */
const wrapLines = (text: unknown, maxW: number, font: PDFFont, size: number): string[] =>
  String(text ?? '')
    .split(/\r?\n/)
    .flatMap((part) => wrapText(sanitizePdfText(part), maxW, font, size));

/** "Submission date & time" of the active project, formatted for the document header. */
const submissionOf = (ctx: DocResolveContext): string => {
  const p = ctx.activeProject || {};
  const raw = p.dateTimeSubmitted || p.submissionDeadlineDatetime || p.submissionDeadline || '';
  if (!raw) return '';
  const d = new Date(raw);
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(raw)) || isNaN(d.getTime())) return String(raw);
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
};

/**
 * ─── 11. KEY PERSONNEL MATRIX GENERATOR ───
 * Same format as the Key Personnel front end (KeyPersonnelModal): Legal landscape matrix with one COLUMN per
 * person and one ROW per attribute (Name, Address, Date of Birth, Citizenship, Civil Status, Years of
 * Experience, Education, Technical Seminars, PRC License No.), plus the authorized-official signature block.
 */
export interface KeyPersonnelPdfCol {
  position?: string;
  name?: string;
  address?: string;
  dob?: string;
  citizenship?: string;
  civilStatus?: string;
  yearsExperience?: string;
  education?: {
    elementarySchool?: string; elementaryYear?: string;
    highSchool?: string; highSchoolYear?: string;
    collegeSchool?: string; collegeYear?: string;
    postGradSchool?: string; postGradYear?: string;
    seminars?: string;
  };
  prcLicenseNo?: string;
  isSpecialColumn?: boolean;
  specialNote?: string;
  resumePdfId?: string;
}

const KP_COLS_PER_LEGACY_PAGE = 8;

/** Stored value -> one list of columns per sheet. Accepts the modal's pages ({id, cols}[]) and the older flat person list. */
export const toKeyPersonnelSheets = (stored: any): KeyPersonnelPdfCol[][] => {
  if (!Array.isArray(stored) || stored.length === 0) return [];
  if (stored.every((p) => p && Array.isArray(p.cols))) {
    return stored.map((p: any) => p.cols as KeyPersonnelPdfCol[]).filter((c: KeyPersonnelPdfCol[]) => c.length > 0);
  }
  const cols: KeyPersonnelPdfCol[] = stored.filter(Boolean).map((p: any) => ({
    position: p.position || '',
    name: p.name || p.personnelName || '',
    address: p.address || '',
    dob: p.dob || '',
    citizenship: p.citizenship || '',
    civilStatus: p.civilStatus || '',
    yearsExperience: p.yearsExperience ?? p.experience ?? '',
    education: p.education || {},
    prcLicenseNo: p.prcLicenseNo ?? p.prcNo ?? '',
    resumePdfId: p.resumePdfId || p.resumeId
  }));
  const sheets: KeyPersonnelPdfCol[][] = [];
  for (let i = 0; i < cols.length; i += KP_COLS_PER_LEGACY_PAGE) sheets.push(cols.slice(i, i + KP_COLS_PER_LEGACY_PAGE));
  return sheets;
};

export async function generateKeyPersonnelPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  const stored: any[] = getStoredData(
    ['bidocs_key_personnel', 'bidocs_personnel'],
    tenantId,
    [scopeKey, ...templateScopeKeys(ctx, tenantId)],
    []
  );
  let sheets = toKeyPersonnelSheets(stored);
  if (sheets.length === 0) {
    // Nothing saved yet: one sheet with the standard minimum positions, fields left blank for completion.
    sheets = [['Project Manager', 'Project Engineer', 'Materials Engineer', 'Safety & Health Officer'].map((position) => ({ position }))];
  }

  const rowDefs: { num: string; label: string[]; get: (c: KeyPersonnelPdfCol) => string; min: number; sub?: boolean; bold?: boolean; head?: boolean }[] = [
    { num: '1', label: ['Name:'], get: (c) => c.name || '', min: 20, bold: true },
    { num: '2', label: ['Address'], get: (c) => c.address || '', min: 18 },
    { num: '3', label: ['Date of Birth'], get: (c) => c.dob || '', min: 18 },
    { num: '4', label: ['Citizenship'], get: (c) => c.citizenship || '', min: 18 },
    { num: '5', label: ['Civil Status'], get: (c) => c.civilStatus || '', min: 18 },
    { num: '6', label: ['Years of', 'Experience'], get: (c) => c.yearsExperience || '', min: 20, bold: true },
    { num: '7', label: ['Education'], get: () => '', min: 16, bold: true, head: true },
    { num: '', label: ['Elementary', 'Name and location of School'], get: (c) => c.education?.elementarySchool || '', min: 26, sub: true },
    { num: '', label: ['Year graduated'], get: (c) => c.education?.elementaryYear || '', min: 16, sub: true },
    { num: '', label: ['High School', 'Name and location of School'], get: (c) => c.education?.highSchool || '', min: 26, sub: true },
    { num: '', label: ['Year graduated'], get: (c) => c.education?.highSchoolYear || '', min: 16, sub: true },
    { num: '', label: ['College', 'Name and location of School'], get: (c) => c.education?.collegeSchool || '', min: 26, sub: true },
    { num: '', label: ['Year graduated'], get: (c) => c.education?.collegeYear || '', min: 16, sub: true },
    { num: '', label: ['Post-Graduate', 'Name and location of School'], get: (c) => c.education?.postGradSchool || '', min: 26, sub: true },
    { num: '', label: ['Year graduated'], get: (c) => c.education?.postGradYear || '', min: 16, sub: true },
    { num: '', label: ['Technical Seminars', '( Use extra sheets, if necessary)'], get: (c) => c.education?.seminars || '', min: 26, sub: true },
    { num: '8', label: ['PRC LICENSE', 'No.'], get: (c) => c.prcLicenseNo || '', min: 20, bold: true }
  ];

  const startX = 36;
  const tableWidth = 864;
  const numW = 20;
  const labelW = 112;
  const tableTop = 514; // top of the body zone used by pdfPageFill (landscape)
  const bodyH = 398;
  const company = (ctx.tenant?.companyName || 'BIDDING ENTERPRISE CORPORATION').toUpperCase();
  const solNo = solicitationOf(ctx);

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const cols = sheets[sIdx];
    const page = pdfDoc.addPage(LEGAL_LANDSCAPE);
    const colW = (tableWidth - numW - labelW) / cols.length;

    // Header (above the table body zone)
    const cw = fontBold.widthOfTextAtSize(company, 11);
    page.drawText(company, { x: (936 - cw) / 2, y: 588, size: 11, font: fontBold, color: DOC_INK });
    const title = "MINIMUM REQUIRED APPLICANT FIRM'S KEY PERSONNEL PROPOSED TO BE ASSIGNED IN THE PROJECT";
    const tw = fontBold.widthOfTextAtSize(title, 9.5);
    page.drawText(title, { x: (936 - tw) / 2, y: 572, size: 9.5, font: fontBold, color: DOC_INK });
    let meta = `PhilGEPS / mGEPS Ref. No.: ${ctx.projectRefNo || 'N/A'}${solNo ? `   |   Solicitation No.: ${solNo}` : ''}${ctx.projectTitle ? `   |   Project: ${ctx.projectTitle}` : ''}`;
    meta = sanitizePdfText(meta);
    while (meta.length > 8 && fontReg.widthOfTextAtSize(meta, 7) > tableWidth) meta = `${meta.slice(0, -4).trimEnd()}...`;
    const mw = fontReg.widthOfTextAtSize(meta, 7);
    page.drawText(meta, { x: (936 - mw) / 2, y: 556, size: 7, font: fontReg, color: rgb(0.3, 0.35, 0.4) });
    page.drawLine({ start: { x: startX, y: 544 }, end: { x: startX + tableWidth, y: 544 }, thickness: 1.2, color: DOC_INK });

    // Fit: largest font size at which the whole matrix fits the body zone
    const plain = cols.filter((c) => !c.isSpecialColumn);
    let size = 7.5;
    let rowH: number[] = [];
    let posH = 30;
    let posLines: string[][] = [];
    for (;;) {
      posLines = cols.map((c) => (c.isSpecialColumn ? [] : wrapLines(c.position || '', colW - 6, fontBold, size)));
      posH = Math.max(30, Math.max(0, ...posLines.map((l) => l.length)) * (size + 1.8) + 8);
      rowH = rowDefs.map((r) => {
        const lines = Math.max(
          r.label.length,
          1,
          ...plain.map((c) => wrapLines(r.get(c), colW - 6, r.bold ? fontBold : fontReg, size).length)
        );
        return Math.max(r.min, lines * (size + 1.8) + 6);
      });
      const total = posH + rowH.reduce((a, b) => a + b, 0);
      if (total <= bodyH || size <= 5) break;
      size -= 0.25;
    }

    // Position row
    let y = tableTop;
    page.drawRectangle({ x: startX, y: y - posH, width: tableWidth, height: posH, color: rgb(1, 1, 1), borderColor: DOC_INK, borderWidth: 0.7 });
    cols.forEach((c, i) => {
      const x = startX + numW + labelW + i * colW;
      page.drawLine({ start: { x, y: y - posH }, end: { x, y }, thickness: 0.7, color: DOC_INK });
      if (!c.isSpecialColumn) drawCellLines(page, posLines[i], { x, w: colW, top: y, h: posH }, size, fontBold);
    });
    page.drawLine({ start: { x: startX + numW, y: y - posH }, end: { x: startX + numW, y }, thickness: 0.7, color: DOC_INK });
    page.drawLine({ start: { x: startX + numW + labelW, y: y - posH }, end: { x: startX + numW + labelW, y }, thickness: 0.7, color: DOC_INK });
    y -= posH;
    const rowsTop = y;

    // Attribute rows
    rowDefs.forEach((r, ri) => {
      const h = rowH[ri];
      page.drawRectangle({ x: startX, y: y - h, width: tableWidth, height: h, color: rgb(1, 1, 1), borderColor: DOC_INK, borderWidth: 0.6 });
      page.drawLine({ start: { x: startX + numW, y: y - h }, end: { x: startX + numW, y }, thickness: 0.6, color: DOC_INK });
      page.drawLine({ start: { x: startX + numW + labelW, y: y - h }, end: { x: startX + numW + labelW, y }, thickness: 0.6, color: DOC_INK });
      if (r.num) drawCellLines(page, [r.num], { x: startX, w: numW, top: y, h }, size, fontBold);
      const labelFont = r.sub ? fontReg : fontBold;
      const labelSize = r.sub && r.label.length === 1 ? size - 0.5 : size;
      drawCellLines(page, r.label, { x: startX + numW, w: labelW, top: y, h }, labelSize, labelFont, 'left');
      cols.forEach((c, i) => {
        const x = startX + numW + labelW + i * colW;
        if (i > 0) page.drawLine({ start: { x, y: y - h }, end: { x, y }, thickness: 0.6, color: DOC_INK });
        if (c.isSpecialColumn) return;
        drawCellLines(page, wrapLines(r.get(c), colW - 6, r.bold ? fontBold : fontReg, size), { x, w: colW, top: y, h }, size, r.bold ? fontBold : fontReg);
      });
      y -= h;
    });

    // Merged note column spanning every attribute row (as in the front end)
    cols.forEach((c, i) => {
      if (!c.isSpecialColumn) return;
      const x = startX + numW + labelW + i * colW;
      page.drawRectangle({ x, y, width: colW, height: rowsTop - y, color: rgb(1, 1, 1), borderColor: DOC_INK, borderWidth: 0.7 });
      drawCellLines(page, wrapLines(c.specialNote || '', colW - 8, fontBold, size), { x, w: colW, top: rowsTop, h: rowsTop - y }, size, fontBold);
    });

    // Footer: signature block + notes line (same as the front end)
    await drawOfficialFooter(pdfDoc, page, fontBold, fontReg, ctx.tenant, 'Key Personnel Matrix', ctx.projectRefNo, ctx.projectTitle, true);
    page.drawText('Notes: Minimum qualification requirement :', { x: 330, y: 84, size: 7.5, font: fontReg, color: rgb(0.2, 0.25, 0.3) });
  }

  const resumeIds = sheets.flat().map((c) => c.resumePdfId).filter(Boolean) as string[];
  const resumePdfs = await Promise.all(
    resumeIds.map(async (id) => {
      try {
        return await loadPdfData(id);
      } catch (_) {
        return null;
      }
    })
  );
  await appendPdfStreams(pdfDoc, resumePdfs);

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 12. CONTRACTOR'S LIST OF MAJOR EQUIPMENT GENERATOR ───
 * Standard PBD columns: Item No., Description / Equipment Name, Model / Type, Capacity / Size / Rated Power,
 * Plate No. / Serial No., Ownership, Location, Condition, Proof of Availability / Ownership.
 * Prints exactly the rows entered (no padding with blank numbered rows).
 */
export interface MajorEquipmentRow {
  description: string;
  model: string;
  capacity: string;
  serialNo: string;
  ownership: string;
  location: string;
  condition: string;
  proofRef: string;
  attachedPdfId?: string;
}

/** Stored equipment rows (component format or older generator format) -> printable rows. */
export const toMajorEquipmentRows = (raw: any[]): MajorEquipmentRow[] =>
  (Array.isArray(raw) ? raw : []).filter(Boolean).map((e: any) => ({
    description: e.description || e.equipmentName || '',
    model: e.model ?? e.modelCapacity ?? '',
    capacity: e.capacity ?? '',
    serialNo: e.serialNo || e.plateNo || '',
    ownership: e.status || e.ownership || '',
    location: e.location || '',
    condition: e.condition || '',
    proofRef: e.proofRef || '',
    attachedPdfId: e.attachedPdfId
  }));

/** "Utilization M1-M6: 100% / 50% / ..." from an EUP row, or '' when no month has a value. */
export const eupUtilizationText = (r: any): string => {
  const m = [1, 2, 3, 4, 5, 6].map((i) => Number(r?.[`month${i}`]) || 0);
  return m.some((v) => v > 0) ? `Utilization M1-M6: ${m.map((v) => `${v}%`).join(' / ')}` : '';
};

/** EUP rows ({equipmentName, capacityModel, plateNumber, condition, ownership, month1..6}) -> equipment-list rows. */
export const eupRowsAsEquipment = (rows: any[]): any[] =>
  (Array.isArray(rows) ? rows : []).filter((r) => r && (r.equipmentName || r.capacityModel || r.plateNumber)).map((r) => ({
    description: r.equipmentName || '',
    model: r.capacityModel || '',
    serialNo: r.plateNumber || '',
    status: r.ownership ? String(r.ownership).charAt(0).toUpperCase() + String(r.ownership).slice(1).toLowerCase() : '',
    condition: r.condition || '',
    // The monthly utilization typed in the EUP is part of the plan: carry it into the printed row.
    proofRef: eupUtilizationText(r)
  }));

export async function generateMajorEquipmentPdf(ctx: DocResolveContext): Promise<string> {
  // Plain document (no page-fill stretching): the list ends after the last entered row and the signatory block follows it directly.
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  const scopeKeys = [scopeKey, ...templateScopeKeys(ctx, tenantId)];
  let raw: any[] = (ctx as any).equipmentList || (ctx as any).equipment || getStoredData(
    ['bidocs_equipment', 'bidocs_major_equipment'],
    tenantId,
    scopeKeys,
    []
  );
  if (raw.length === 0) {
    // Nothing in the Major Equipment list: use the rows entered in the Equipment Utilization Plan (EUP) of this project.
    const eup: any = getStoredData(['bidocs_eup'], tenantId, scopeKeys, null);
    if (eup && Array.isArray(eup.rows)) raw = eupRowsAsEquipment(eup.rows);
  }
  const equipment = toMajorEquipmentRows(raw);

  let page = pdfDoc.addPage(LEGAL_PORTRAIT);
  const startX = 36;
  const tableWidth = 540;
  const cols = [
    { label: ['Item', 'No.'], width: 24, align: 'center' },
    { label: ['Description /', 'Equipment Name'], width: 100, align: 'left' },
    { label: ['Model /', 'Type'], width: 66, align: 'left' },
    { label: ['Capacity / Size /', 'Rated Power'], width: 62, align: 'left' },
    { label: ['Plate No. /', 'Serial No.'], width: 58, align: 'left' },
    { label: ['Ownership'], width: 46, align: 'center' },
    { label: ['Location'], width: 50, align: 'left' },
    { label: ['Condition'], width: 44, align: 'left' },
    { label: ['Proof of Availability', '/ Ownership'], width: 90, align: 'left' }
  ];
  const cellSize = 6.4;
  const lineH = 8;
  const hdrH = 26;

  const subtitle = sanitizePdfText(
    `Date & Time of Submission: ${submissionOf(ctx) || 'N/A'}`
  );
  const header = (p: typeof page, continuation: boolean) =>
    drawOfficialHeader(
      p, fontBold, fontReg, ctx.tenant,
      "Contractor's List of Major Equipment",
      continuation ? `${subtitle} (Continuation)` : subtitle,
      ctx.projectRefNo, ctx.projectTitle, false, solicitationOf(ctx)
    );

  const drawTableHeader = (p: typeof page, yPos: number) => {
    p.drawRectangle({ x: startX, y: yPos - hdrH, width: tableWidth, height: hdrH, color: rgb(0.12, 0.16, 0.24) });
    let curX = startX;
    cols.forEach((col) => {
      const box = { x: curX, w: col.width, top: yPos, h: hdrH };
      drawCellLines(p, col.label, box, 6.2, fontBold, col.align === 'left' ? 'left' : 'center', rgb(1, 1, 1));
      curX += col.width;
    });
  };

  header(page, false);
  let currentY = 820;
  drawTableHeader(page, currentY);
  currentY -= hdrH;

  equipment.forEach((eq, idx) => {
    const cells: string[][] = [
      [String(idx + 1)],
      wrapLines(eq.description, cols[1].width - 6, fontBold, cellSize),
      wrapLines(eq.model, cols[2].width - 6, fontReg, cellSize),
      wrapLines(eq.capacity, cols[3].width - 6, fontReg, cellSize),
      wrapLines(eq.serialNo, cols[4].width - 6, fontReg, cellSize),
      wrapLines(eq.ownership, cols[5].width - 4, fontReg, cellSize),
      wrapLines(eq.location, cols[6].width - 6, fontReg, cellSize),
      wrapLines(eq.condition, cols[7].width - 6, fontReg, cellSize),
      wrapLines(eq.proofRef, cols[8].width - 6, fontReg, cellSize)
    ];
    const rowHeight = Math.max(22, Math.max(...cells.map((c) => c.length)) * lineH + 8);

    if (currentY - rowHeight < 115 + (idx === equipment.length - 1 ? 130 : 0)) { // the last row also needs room for the closing line and signatory block
      page = pdfDoc.addPage(LEGAL_PORTRAIT);
      header(page, true);
      currentY = 820;
      drawTableHeader(page, currentY);
      currentY -= hdrH;
    }

    page.drawRectangle({
      x: startX, y: currentY - rowHeight, width: tableWidth, height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.7, 0.74, 0.8), borderWidth: 0.5
    });
    let rX = startX;
    cols.forEach((col, ci) => {
      if (ci > 0) page.drawLine({ start: { x: rX, y: currentY - rowHeight }, end: { x: rX, y: currentY }, thickness: 0.4, color: rgb(0.7, 0.74, 0.8) });
      drawCellLines(page, cells[ci], { x: rX, w: col.width, top: currentY, h: rowHeight }, cellSize, ci === 1 ? fontBold : fontReg, col.align === 'left' ? 'left' : 'center');
      rX += col.width;
    });
    currentY -= rowHeight;
  });

  // Nothing entered yet: print a blank fill-in form. Once rows exist, only those rows are printed (no padding rows).
  if (equipment.length === 0) {
    currentY = drawBlankRows(page, fontReg, { startX, colWidths: cols.map((c) => c.width), fromY: currentY, startIndex: 0 });
  }

  // Close the list right after the last entered row
  if (equipment.length > 0 && currentY - 22 >= 115) {
    page.drawRectangle({ x: startX, y: currentY - 16, width: tableWidth, height: 16, color: rgb(0.96, 0.97, 0.98), borderColor: rgb(0.85, 0.88, 0.92), borderWidth: 0.5 });
    const endStr = '*** NOTHING FOLLOWS ***';
    const endW = fontBold.widthOfTextAtSize(endStr, 6.5);
    page.drawText(endStr, { x: startX + (tableWidth - endW) / 2, y: currentY - 11, size: 6.5, font: fontBold, color: rgb(0.4, 0.45, 0.5) });
    currentY -= 22;
  }

  // Signatory block directly under the list (page bottom only for the blank fill-in form)
  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Major Equipment Matrix', ctx.projectRefNo, ctx.projectTitle, false,
    equipment.length > 0 ? Math.max(36, currentY - 90) : undefined
  );

  const proofPdfs = await Promise.all(
    equipment.map(async (eq) => {
      if (!eq.attachedPdfId) return null;
      try {
        const fromVault = await loadPdfData(eq.attachedPdfId);
        if (fromVault) return fromVault;
      } catch (_) {}
      try {
        return localStorage.getItem(eq.attachedPdfId);
      } catch (_) {
        return null;
      }
    })
  );
  await appendPdfStreams(pdfDoc, proofPdfs);

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 13. OMNIBUS SWORN STATEMENT GENERATOR ───
 */
export async function generateOmnibusSwornStatementPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const signatoryName = (ctx.tenant?.authorizedSignatory?.name || 'AUTHORIZED MANAGING OFFICER').toUpperCase();
  const companyName = ctx.tenant?.companyName || 'Bidding Enterprise Corporation';
  const companyAddress = ctx.tenant?.address || 'Metro Manila, Philippines';

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Omnibus Sworn Statement (Revised GPPB / NGPA 2026 Standard)',
    '10-Point Sworn Affidavit of Compliance & Undertaking',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  const currentY = 820;
  const dateStr = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  const prose = layoutProse(fontReg, fontBold, [
    { text: 'REPUBLIC OF THE PHILIPPINES )', bold: true, gap: 0.1 },
    { text: 'CITY/MUNICIPALITY OF MANILA ) S.S.', bold: true, gap: 1.2 },
    { text: 'AFFIDAVIT', bold: true, align: 'center', scale: 1.3, gap: 1.2 },
    { text: `I, ${signatoryName}, of legal age, Filipino, residing at ${companyAddress}, after having been duly sworn in accordance with law, do hereby depose and state that:`, gap: 0.9 },
    { text: `1. I am the duly authorized and designated representative of ${companyName} with office address at ${companyAddress};`, indent: 8 },
    { text: `2. I am granted full power and authority to do, execute and perform any and all acts necessary to participate, submit the bid, and to sign and execute the ensuing contract for ${ctx.projectTitle || 'the Project'} of ${ctx.procuringEntity || 'the Procuring Entity'};`, indent: 8 },
    { text: `3. ${companyName} is not "blacklisted" or barred from bidding by the GOP or any of its agencies, offices, or LGUs;`, indent: 8 },
    { text: `4. Each of the documents submitted in satisfaction of the bidding requirements is an authentic copy of the original, complete, and all statements and information provided therein are true and correct;`, indent: 8 },
    { text: `5. ${companyName} is authorizing the Head of the Procuring Entity or its duly authorized representative(s) to verify all the documents submitted;`, indent: 8 },
    { text: `6. None of the officers, directors, and controlling stockholders of ${companyName} is related to the Head of the Procuring Entity, members of the BAC, the TWG, or the BAC Secretariat by consanguinity or affinity up to the third civil degree;`, indent: 8 },
    { text: `7. ${companyName} complies with existing labor laws and standards;`, indent: 8 },
    { text: `8. ${companyName} is aware of and has undertaken the responsibilities as a Bidder in compliance with the Philippine Bidding Documents;`, indent: 8 },
    { text: `9. ${companyName} did not give or pay, directly or indirectly, any commission, amount, fee, or any form of consideration to any person or official;`, indent: 8 },
    { text: `10. In case advance payment was made or given, failure to perform or deliver any of the obligations and undertakings in the contract shall constitute sufficient grounds to constitute criminal liability for Swindling (Estafa).`, indent: 8, gap: 1.4 },
    { text: `IN WITNESS WHEREOF, I have hereunto set my hand this ${dateStr} at Manila, Philippines.` },
  ], { x: startX, width: 540, height: currentY - 130, maxSize: 11.5 });
  prose.draw(page, currentY + 4);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Omnibus Sworn Statement', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 14. BID SECURING DECLARATION GENERATOR ───
 */
export async function generateBidSecuringDeclarationPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Bid Securing Declaration Form (GPPB Resolution No. 16-2020)',
    'Statutory Bid Security Commitment Undertaking',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  const currentY = 820;

  const prose = layoutProse(fontReg, fontBold, [
    { text: 'REPUBLIC OF THE PHILIPPINES )', bold: true, gap: 0.1 },
    { text: 'CITY/MUNICIPALITY OF MANILA ) S.S.', bold: true, gap: 1.2 },
    { text: 'BID SECURING DECLARATION', bold: true, align: 'center', scale: 1.3, gap: 0.3 },
    { text: `Project Identification No. / PhilGEPS / mGEPS Ref: ${ctx.projectRefNo || '____________________'}`, bold: true, align: 'center', gap: 1.2 },
    { text: `To: ${ctx.procuringEntity || 'The Bids and Awards Committee'}`, bold: true, gap: 1 },
    { text: 'I/We, the undersigned, declare that:' },
    { text: '1. I/We understand that, according to your conditions, bids must be supported by a Bid Security, which may be in the form of a Bid Securing Declaration.', indent: 8 },
    { text: '2. I/We accept that: (a) I/we will be automatically disqualified from bidding for any procurement contract with any procuring entity for a period of two (2) years upon receipt of your Blacklisting Order; and, (b) I/we will pay the applicable fine provided under Section 6 of the Guidelines on the Use of Bid Securing Declaration, within fifteen (15) days from receipt of the written demand by the procuring entity for the commission of acts resulting to the enforcement of the bid securing declaration under Sections 23.1(b), 34.2, 40.1 and 69.1, except 69.1(f), of the IRR of RA No. 9184; without prejudice to other legal action the government may undertake.', indent: 8 },
    { text: '3. I/We understand that this Bid Securing Declaration shall cease to be valid on the following circumstances:', indent: 8, gap: 0.4 },
    { text: 'a. Upon expiration of the bid validity period, or any extension thereof pursuant to your request;', indent: 24, gap: 0.4 },
    { text: 'b. I am/we are declared ineligible or post-disqualified upon receipt of your notice to such effect, and (i) I/we failed to timely file a request for reconsideration or (ii) I/we filed a waiver to avail of said right; and', indent: 24, gap: 0.4 },
    { text: 'c. I am/we are declared the bidder with the Lowest Calculated Responsive Bid, and I/we have furnished the performance security and signed the Contract.', indent: 24 },
  ], { x: startX, width: 540, height: currentY - 130, maxSize: 11.5 });
  prose.draw(page, currentY + 4);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Bid Securing Declaration', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 15. AFTER-SALES SERVICE & WARRANTY UNDERTAKING ───
 */
export async function generateAfterSalesWarrantyPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'After-Sales Service & Warranty Certificate',
    'Comprehensive Service Level Agreement (SLA) & Warranty Undertaking',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  const currentY = 810;

  const prose = layoutProse(fontReg, fontBold, [
    { text: 'AFTER-SALES SERVICE & WARRANTY UNDERTAKING', bold: true, align: 'center', scale: 1.2, gap: 1.4 },
    { text: '1. Standard Warranty Coverage:', bold: true, gap: 0.15 },
    { text: 'Minimum 1-Year Comprehensive Warranty on all supplied hardware, equipment, parts, materials, and workmanship from the date of issuance of the Certificate of Final Acceptance.', indent: 10, gap: 1 },
    { text: '2. Response Time & SLA Guarantee:', bold: true, gap: 0.15 },
    { text: '24/7 Hotline & Helpdesk Support with a maximum response time of two (2) hours upon receipt of notice, and on-site technical resolution within twenty-four (24) to forty-eight (48) hours.', indent: 10, gap: 1 },
    { text: '3. Preventive Maintenance Program:', bold: true, gap: 0.15 },
    { text: 'Quarterly on-site preventive maintenance, diagnostic checks, firmware updates, hardware calibration, and operational health reporting during the entire warranty duration.', indent: 10, gap: 1 },
    { text: '4. Service Center Availability:', bold: true, gap: 0.15 },
    { text: 'Fully equipped and accredited local service centers located in Metro Manila and regional service hubs with certified technicians and ready inventory of replacement spare parts.', indent: 10 },
  ], { x: startX + 16, width: 508, height: currentY - 150, maxSize: 11.5 });
  page.drawRectangle({
    x: startX,
    y: currentY - prose.height - 30,
    width: 540,
    height: prose.height + 30,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.7, 0.75, 0.85),
    borderWidth: 1
  });
  prose.draw(page, currentY - 14);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'After-Sales Warranty', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 16. DETAILED PRICE SCHEDULE FOR GOODS GENERATOR ───
 */
export async function generatePriceSchedulePdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';

  const psEst = estimateOf(ctx);
  let items: any[] = psEst && psEst.materials && psEst.materials.length > 0 ? [
    ...psEst.materials.map((m: any) => ({ description: m.description, qty: m.quantity || 1, unitPrice: m.unitPrice, freight: 0, vat: 0, totalUnitPrice: m.unitPrice, totalAmount: peso(materialCents(m)) })),
    // labor / logistics / equipment / other as one consolidated lump-sum row, like the Price Schedule screen
    ...(() => { const lumps = estimateLumpSums(psEst.totals); const sum = lumps.reduce((t, l) => t + l.amount, 0); return sum > 0 ? [{ description: 'Direct Labor, Logistics, Hauling, Equipment & Other Direct Costs (Form L Detailed Estimates)', qty: 1, unitPrice: sum, freight: 0, vat: 0, totalUnitPrice: sum, totalAmount: sum }] : []; })(),
  ] : getStoredData(
    ['bidocs_pricesched', 'bidocs_priceschedule'],
    tenantId,
    [scopeKey, ctx.projectRefNo, ctx.activeProject?.id],
    []
  );

  // Nothing saved: print a blank fill-in form. Never invent items or prices in a bid document.
  const blankForm = !Array.isArray(items) || items.length === 0;
  if (blankForm) items = Array.from({ length: 12 }, () => ({ blank: true }));

  let page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  const startX = 36;
  const tableWidth = 864;

  const cols = [
    { label: '#', width: 25, align: 'center' },
    { label: 'Description', width: 220, align: 'left' },
    { label: 'Country of Origin', width: 110, align: 'center' },
    { label: 'Qty', width: 45, align: 'center' },
    { label: 'Unit Price EXW', width: 95, align: 'right' },
    { label: 'Freight & Logistics', width: 90, align: 'right' },
    { label: 'Sales & Other Taxes', width: 95, align: 'right' },
    { label: 'Total Unit Price', width: 90, align: 'right' },
    { label: 'Total Price Delivered', width: 94, align: 'right' }
  ];

  const drawTableHeader = (p: typeof page, yPos: number) => {
    p.drawRectangle({
      x: startX,
      y: yPos - 18,
      width: tableWidth,
      height: 22,
      color: rgb(0.12, 0.16, 0.24)
    });

    let curX = startX;
    cols.forEach(col => {
      const textW = fontBold.widthOfTextAtSize(col.label, 7);
      const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
      p.drawText(col.label, { x: xPos, y: yPos - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
      curX += col.width;
    });
  };

  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Detailed Price Schedule for Goods',
    'Itemized Pricing Matrix (Offered from within the Philippines / Abroad)',
    ctx.projectRefNo, ctx.projectTitle, true
  );

  let currentY = 500;
  drawTableHeader(page, currentY);
  currentY -= 20;

  let grandTotal = 0;
  items.forEach((it, idx) => {
    const tot = parseFloat(`${it.totalAmount || (Number(it.qty || 1) * Number(it.totalUnitPrice || it.unitPrice || 0)) || 0}`.replace(/[^0-9.]/g, '')) || 0;
    grandTotal += tot;

    const descLines = it.blank ? [''] : wrapSpec(it.description, 210, fontBold, 6.8, 'Goods Item');
    const lineCount = Math.max(descLines.length, 1);
    const rowHeight = Math.max(22, lineCount * 10 + 10);

    // Auto-paginate if row exceeds page boundary
    if (currentY - rowHeight < (idx === items.length - 1 ? 110 + 26 : 52)) { // the last row also needs room for the grand-total bar
      page = pdfDoc.addPage(LEGAL_LANDSCAPE);
      drawOfficialHeader(
        page, fontBold, fontReg, ctx.tenant,
        'Detailed Price Schedule for Goods',
        'Itemized Pricing Matrix (Continuation)',
        ctx.projectRefNo, ctx.projectTitle, true
      );
      currentY = 500;
      drawTableHeader(page, currentY);
      currentY -= 20;
    }

    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });

    let rX = startX;
    // Col 0: Index
    const idxStr = String(idx + 1);
    const idxW = fontReg.widthOfTextAtSize(idxStr, 6.8);
    page.drawText(idxStr, { x: rX + (cols[0].width - idxW) / 2, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
    rX += cols[0].width;

    // Col 1: Description (wrapped, bold)
    let dY = currentY - 13;
    descLines.forEach(line => {
      page.drawText(line, { x: rX + 4, y: dY, size: 6.8, font: fontBold, color: rgb(0.08, 0.12, 0.2) });
      dY -= 9.5;
    });
    rX += cols[1].width;

    // Numeric and text cols
    const restValues = it.blank
      ? cols.slice(2).map((c) => ({ val: '', align: 'center', width: c.width }))
      : [
          { val: it.origin || 'Philippines', align: 'center', width: cols[2].width },
          { val: String(it.qty || 1), align: 'center', width: cols[3].width },
          { val: formatNumber(it.unitPrice || 0), align: 'right', width: cols[4].width },
          { val: formatNumber(it.freight || 0), align: 'right', width: cols[5].width },
          { val: formatNumber(it.vat || 0), align: 'right', width: cols[6].width },
          { val: formatNumber(it.totalUnitPrice || tot), align: 'right', width: cols[7].width },
          { val: formatNumber(tot), align: 'right', width: cols[8].width }
        ];

    restValues.forEach(c => {
      const textW = fontReg.widthOfTextAtSize(c.val, 6.8);
      const xPos = c.align === 'center' ? rX + (c.width - textW) / 2 : rX + c.width - textW - 4;
      page.drawText(c.val, { x: xPos, y: currentY - 14, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
      rX += c.width;
    });

    currentY -= rowHeight;
  });

  // End of list divider if few items
  if (items.length < 6) {
    page.drawRectangle({
      x: startX,
      y: currentY - 16,
      width: tableWidth,
      height: 16,
      color: rgb(0.96, 0.97, 0.98),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });
    const endStr = '— NOTHING FOLLOWS / END OF PRICE SCHEDULE —';
    const endW = fontReg.widthOfTextAtSize(endStr, 6.5);
    page.drawText(endStr, {
      x: startX + (tableWidth - endW) / 2,
      y: currentY - 11,
      size: 6.5,
      font: fontReg,
      color: rgb(0.5, 0.55, 0.6)
    });
    currentY -= 22;
  }

  // Ensure enough room for grand total box
  if (currentY < 75) {
    page = pdfDoc.addPage(LEGAL_LANDSCAPE);
    drawOfficialHeader(
      page, fontBold, fontReg, ctx.tenant,
      'Detailed Price Schedule for Goods',
      'Grand Total Summary',
      ctx.projectRefNo, ctx.projectTitle, true
    );
    currentY = 500;
  }

  page.drawRectangle({
    x: startX,
    y: currentY - 20,
    width: tableWidth,
    height: 20,
    color: rgb(0.92, 0.95, 0.99),
    borderColor: rgb(0.75, 0.82, 0.9),
    borderWidth: 1
  });

  page.drawText('GRAND TOTAL PRICE SCHEDULE FOR GOODS:', {
    x: startX + 8,
    y: currentY - 13,
    size: 7.5,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.22)
  });

  const totStr = blankForm ? '' : formatCurrency(grandTotal);
  const totW = fontBold.widthOfTextAtSize(totStr, 8.5);
  page.drawText(totStr, {
    x: startX + tableWidth - totW - 6,
    y: currentY - 13,
    size: 8.5,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.15)
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Price Schedule for Goods', ctx.projectRefNo, ctx.projectTitle, true
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 17. SUMMARY OF BID PRICES (SF-INFR-43) GENERATOR ───
 */
export async function generateSummaryOfBidPricesPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Summary of Bid Prices (SF-INFR-43)',
    'Summary of Part Totals & Aggregate Bidding Amount',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  let currentY = 820;
  const tableWidth = 540;

  // No source data exists for this summary here: print a blank fill-in form. Never invent parts or amounts.
  // Parts come from this project's Form L (Detailed Estimates); with none saved this stays a blank fill-in form.
  const sbpEst = estimateOf(ctx);
  const boxW = () => tableWidth - 12;
  const parts = sbpEst
    ? [
        { part: 'Part A', description: 'Materials / Supply of Goods (Section VI items)', cents: sbpEst.totals.materialsCents },
        { part: 'Part B', description: 'Direct Labor, Installation & Technical Personnel', cents: sbpEst.totals.laborCents },
        { part: 'Part C', description: 'Logistics, Mobilization & Hauling', cents: sbpEst.totals.logisticsCents },
        { part: 'Part D', description: 'Equipment Rental & Machinery', cents: sbpEst.totals.equipmentCents },
        { part: 'Part E', description: 'Other Direct Costs', cents: sbpEst.totals.otherCents },
      ].filter((p) => p.cents > 0).map((p) => ({ part: p.part, description: p.description, amount: formatNumber(peso(p.cents)) }))
    : ['Part A', 'Part B', 'Part C', 'Part D', 'Part E', 'Part F'].map((part) => ({ part, description: '', amount: '' }));

  const cols = [
    { label: 'Part No.', width: 70, align: 'center' },
    { label: 'Description of Work Part / Package', width: 330, align: 'left' },
    { label: 'Total Amount (PHP)', width: 140, align: 'right' }
  ];

  page.drawRectangle({
    x: startX,
    y: currentY - 18,
    width: tableWidth,
    height: 22,
    color: rgb(0.12, 0.16, 0.24)
  });

  let curX = startX;
  cols.forEach(col => {
    const textW = fontBold.widthOfTextAtSize(col.label, 7);
    const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
    page.drawText(col.label, { x: xPos, y: currentY - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
    curX += col.width;
  });

  currentY -= 20;

  parts.forEach((p, idx) => {
    const rowHeight = 32;
    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });

    const values = [p.part, p.description, p.amount];
    let rX = startX;
    cols.forEach((col, cIdx) => {
      const val = values[cIdx];
      const textW = fontReg.widthOfTextAtSize(val, 9);
      const xPos = col.align === 'center' ? rX + (col.width - textW) / 2 : col.align === 'right' ? rX + col.width - textW - 4 : rX + 4;
      page.drawText(val, { x: xPos, y: currentY - 19, size: 9, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
      rX += col.width;
    });

    currentY -= rowHeight;
  });

  page.drawRectangle({
    x: startX,
    y: currentY - 22,
    width: tableWidth,
    height: 22,
    color: rgb(0.92, 0.95, 0.99),
    borderColor: rgb(0.75, 0.82, 0.9),
    borderWidth: 1
  });

  page.drawText('TOTAL SUMMARY OF ALL BID PRICES:', {
    x: startX + 8,
    y: currentY - 14,
    size: 8,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.22)
  });

  const totStr = sbpEst ? formatCurrency(sbpEst.total) : '';
  const totW = fontBold.widthOfTextAtSize(totStr, 9);
  page.drawText(totStr, {
    x: startX + tableWidth - totW - 6,
    y: currentY - 14,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.35, 0.15)
  });

  if (sbpEst) {
    currentY -= 22 + 14;
    wrapText(sanitizePdfText(`Amount in words: ${numberToWords(sbpEst.total)}`), boxW(), fontBold, 9).forEach((l, i) => {
      page.drawText(l, { x: startX + 6, y: currentY - i * 12, size: 9, font: fontBold, color: rgb(0.08, 0.12, 0.22) });
    });
  }

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Summary of Bid Prices SF-INFR-43', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 18. CASH FLOW BY QUARTER (SF-INFR-56) GENERATOR ───
 */
export async function generateCashFlowPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_LANDSCAPE);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Cash Flow by Quarter and Payment Schedule (SF-INFR-56)',
    'Quarterly Cash Flow Commitments and Cumulative Milestone Projections',
    ctx.projectRefNo, ctx.projectTitle, true
  );

  const startX = 36;
  let currentY = 500;
  const tableWidth = 864;

  // Figures come from the saved Cash Flow form only. Nothing saved: the amount cells stay blank. Never invent amounts.
  const tenantId = ctx.tenant?.id || 'default';
  const scopeKey = ctx.projectRefNo || ctx.activeProject?.id || 'default';
  const cf: any = getStoredData(['bidocs_cash_flow'], tenantId, [scopeKey, ctx.projectRefNo, ctx.activeProject?.id], {}) || {};
  const num = (v: unknown) => parseFloat(`${v ?? ''}`.replace(/[^0-9.]/g, '')) || 0;
  const periods = [
    ['Quarter 1 (Days 1 - 90)', 'Mobilization & Delivery of Core Components', cf.q1Accomplishment, cf.q1CashFlow],
    ['Quarter 2 (Days 91 - 180)', 'Installation & Integration', cf.q2Accomplishment, cf.q2CashFlow],
    ['Quarter 3 (Days 181 - 270)', 'Testing, Calibration & Verification', cf.q3Accomplishment, cf.q3CashFlow],
    ['Quarter 4 (Days 271 - 365)', 'Final Commissioning & Turn-Over', cf.q4Accomplishment, cf.q4CashFlow],
  ] as const;
  let cumulative = 0;
  const quarters = periods.map(([q, milestone, acc, flow]) => {
    const amount = num(flow);
    cumulative += amount;
    return {
      q, milestone,
      pct: num(acc) > 0 ? `${num(acc).toFixed(2)}%` : '',
      amount: amount > 0 ? formatCurrency(amount) : '',
      cumAmount: cumulative > 0 ? formatCurrency(cumulative) : '',
    };
  });

  const cols = [
    { label: 'Quarter / Period', width: 130, align: 'left' },
    { label: 'Milestone / Deliverables Accomplished', width: 334, align: 'left' },
    { label: '% Accomplishment', width: 100, align: 'center' },
    { label: 'Cash Flow Amount (PHP)', width: 150, align: 'right' },
    { label: 'Cumulative Cash Flow (PHP)', width: 150, align: 'right' }
  ];

  page.drawRectangle({
    x: startX,
    y: currentY - 18,
    width: tableWidth,
    height: 22,
    color: rgb(0.12, 0.16, 0.24)
  });

  let curX = startX;
  cols.forEach(col => {
    const textW = fontBold.widthOfTextAtSize(col.label, 7);
    const xPos = col.align === 'center' ? curX + (col.width - textW) / 2 : col.align === 'right' ? curX + col.width - textW - 4 : curX + 4;
    page.drawText(col.label, { x: xPos, y: currentY - 12, size: 7, font: fontBold, color: rgb(1, 1, 1) });
    curX += col.width;
  });

  currentY -= 20;

  quarters.forEach((q, idx) => {
    const rowHeight = 24;
    page.drawRectangle({
      x: startX,
      y: currentY - rowHeight,
      width: tableWidth,
      height: rowHeight,
      color: idx % 2 === 0 ? rgb(0.97, 0.98, 0.99) : rgb(1, 1, 1),
      borderColor: rgb(0.85, 0.88, 0.92),
      borderWidth: 0.5
    });

    const values = [q.q, q.milestone, q.pct, q.amount, q.cumAmount];
    let rX = startX;
    cols.forEach((col, cIdx) => {
      const val = values[cIdx];
      const textW = fontReg.widthOfTextAtSize(val, 6.8);
      const xPos = col.align === 'center' ? rX + (col.width - textW) / 2 : col.align === 'right' ? rX + col.width - textW - 4 : rX + 4;
      page.drawText(val, { x: xPos, y: currentY - 15, size: 6.8, font: fontReg, color: rgb(0.1, 0.15, 0.2) });
      rX += col.width;
    });

    currentY -= rowHeight;
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Cash Flow by Quarter SF-INFR-56', ctx.projectRefNo, ctx.projectTitle, true
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * Official government documents (certificates, permits, clearances, audited statements) can only be the real file.
 * When it is not in the vault, the package gets this clearly marked page instead of an invented certificate:
 * no made-up registration numbers, dates or "VALID" statuses are ever printed.
 */
async function generateMissingOfficialDocumentPdf(ctx: DocResolveContext, title: string, slot: string): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(page, fontBold, fontReg, ctx.tenant, title, 'Official document - not yet uploaded', ctx.projectRefNo, ctx.projectTitle, false);

  const x = 36;
  const w = 540;
  const top = 790;
  const bottom = 170;
  page.drawRectangle({ x, y: bottom, width: w, height: top - bottom, color: rgb(1, 0.98, 0.93), borderColor: rgb(0.8, 0.55, 0.1), borderWidth: 1.2 });
  const center = (t: string, y: number, size: number, f: PDFFont, c = rgb(0.25, 0.2, 0.1)) =>
    page.drawText(t, { x: x + (w - f.widthOfTextAtSize(t, size)) / 2, y, size, font: f, color: c });
  center('DOCUMENT NOT YET UPLOADED', top - 90, 20, fontBold, rgb(0.65, 0.3, 0.02));
  center(sanitizePdfText(title.toUpperCase()), top - 130, 11, fontBold);
  center(`Document Vault slot: ${slot}`, top - 156, 10, fontReg);
  const lines = [
    'This is an official government-issued document. The system does not',
    'generate or imitate it, so no certificate number, date or validity is shown.',
    '',
    `Upload the real, current copy to the Document Vault (${slot}) and merge again.`,
    'The uploaded file will then replace this page in the bid package.',
  ];
  lines.forEach((l, i) => center(l, top - 230 - i * 24, 10, fontReg));
  center('DO NOT SUBMIT THE BID PACKAGE WITH THIS PAGE', bottom + 60, 11, fontBold, rgb(0.65, 0.3, 0.02));

  await drawOfficialFooter(pdfDoc, page, fontBold, fontReg, ctx.tenant, sanitizePdfText(title), ctx.projectRefNo, ctx.projectTitle, false);
  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 19. CORPORATE LEGAL: PHILGEPS PLATINUM CERTIFICATE ───
 */
export async function generatePhilgepsCertificatePdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'PhilGEPS / mGEPS Platinum Certificate', 'DOC-1');
}

/**
 * ─── 20. CORPORATE LEGAL: SEC / DTI REGISTRATION ───
 */
export async function generateSecDtiRegistrationPdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'SEC / DTI Registration Certificate', 'DOC-2');
}

/**
 * ─── 21. CORPORATE LEGAL: MAYOR'S / BUSINESS PERMIT ───
 */
export async function generateMayorsPermitPdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, "Mayor's / Business Permit", 'DOC-3');
}

/**
 * ─── 22A. CORPORATE LEGAL: BIR CERTIFICATE OF REGISTRATION (BIR FORM 2303) ───
 */
export async function generateBirRegistrationPdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'BIR Certificate of Registration (Form 2303)', 'DOC-6');
}

/**
 * ─── 22. CORPORATE LEGAL: BIR TAX CLEARANCE ───
 */
export async function generateTaxClearancePdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'BIR Tax Clearance', 'DOC-7');
}

/**
 * ─── 23. CORPORATE LEGAL: AUDITED FINANCIAL STATEMENTS (AFS) ───
 */
export async function generateAuditedFinancialStatementsPdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'Audited Financial Statements (BIR stamped)', 'DOC-15');
}

/**
 * ─── 24. CORPORATE LEGAL: PCAB LICENSE ───
 */
export async function generatePcabLicensePdf(ctx: DocResolveContext): Promise<string> {
  return generateMissingOfficialDocumentPdf(ctx, 'PCAB License', 'DOC-8');
}

/**
 * ─── 25. CORPORATE LEGAL: SECRETARY'S CERTIFICATE / BOARD RESOLUTION ───
 */
export async function generateSecretaryCertificatePdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const signatoryName = (ctx.tenant?.authorizedSignatory?.name || 'AUTHORIZED MANAGING OFFICER').toUpperCase();
  const signatoryTitle = ctx.tenant?.authorizedSignatory?.title || 'President / General Manager';
  const companyName = ctx.tenant?.companyName || 'Bidding Enterprise Corporation';
  const companyAddress = ctx.tenant?.address || 'Metro Manila, Philippines';

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    "Secretary's Certificate & Board Resolution",
    'Corporate Board Authority Granting Power to Bid & Execute Contracts',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  const currentY = 810;

  const prose = layoutProse(fontReg, fontBold, [
    { text: "SECRETARY'S CERTIFICATE & SPECIAL POWER OF ATTORNEY", bold: true, align: 'center', scale: 1.2, gap: 1.4 },
    { text: `I, the undersigned Corporate Secretary of ${companyName}, a corporation duly organized and existing under Philippine laws with principal office at ${companyAddress}, do hereby certify that at a special meeting of the Board of Directors held at its principal office, the following resolution was approved:`, gap: 1.2 },
    { text: `"RESOLVED, as it is hereby resolved, that ${signatoryName}, in his/her capacity as ${signatoryTitle}, is hereby appointed as the AUTHORIZED MANAGING OFFICER (AMO) and Attorney-in-Fact of the Corporation, with full power and authority to submit bids, represent, negotiate, sign, and execute any and all documents, contracts, and agreements for ${ctx.projectTitle || 'the Project'} (PhilGEPS / mGEPS Ref: ${ctx.projectRefNo || 'N/A'})."`, indent: 12 },
  ], { x: startX + 16, width: 508, height: currentY - 150, maxSize: 11.5 });
  page.drawRectangle({
    x: startX,
    y: currentY - prose.height - 30,
    width: 540,
    height: prose.height + 30,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.7, 0.75, 0.85),
    borderWidth: 1
  });
  prose.draw(page, currentY - 14);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    "Secretary's Certificate", ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── 26. CORPORATE LEGAL: JOINT VENTURE AGREEMENT (JVA) ───
 */
export async function generateJointVentureAgreementPdf(ctx: DocResolveContext): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    'Joint Venture Agreement (JVA) Statement of Commitment',
    'Class B Legal Undertaking in accordance with RA 12009 / RA 9184 IRR',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  const currentY = 810;

  const prose = layoutProse(fontReg, fontBold, [
    { text: 'STATEMENT OF INTENT & JOINT VENTURE UNDERTAKING', bold: true, align: 'center', scale: 1.2, gap: 1.4 },
    { text: `KNOW ALL MEN BY THESE PRESENTS that ${ctx.tenant?.companyName || 'Bidding Enterprise Corporation'}, through its duly authorized representative, hereby covenants and undertakes that:`, gap: 1.2 },
    { text: '1. In the event the bidder enters into a Joint Venture with a qualified co-partner, a notarized Joint Venture Agreement (JVA) shall be executed and submitted in the event the bid is successful;', indent: 8 },
    { text: '2. Each partner shall be jointly and severally liable to the Procuring Entity for all obligations and liabilities arising out of the contract;', indent: 8 },
    { text: '3. The Lead Partner and Authorized Managing Officer shall possess full authority to conduct all business for and on behalf of the Joint Venture.', indent: 8 },
  ], { x: startX + 16, width: 508, height: currentY - 150, maxSize: 11.5 });
  page.drawRectangle({
    x: startX,
    y: currentY - prose.height - 30,
    width: 540,
    height: prose.height + 30,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.7, 0.75, 0.85),
    borderWidth: 1
  });
  prose.draw(page, currentY - 14);

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    'Joint Venture Agreement Undertaking', ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc);
}

/**
 * ─── MASTER RESOLVER FOR ANY BID PACKAGE DOCUMENT ───
 * Strictly resolves and generates:
 * 1. Corporate Legal Documents: PhilGEPS, SEC/DTI, Mayor's Permit, Tax Clearance, Audited FS, PCAB, Secretary Cert, JVA.
 * 2. System-Generated Technical/Statutory Documents: Ongoing Contracts, SLCC, Section VI, Section VII, FAL, Org Chart, Key Personnel, Major Equipment, After-Sales, OSS, BSD, NFCC.
 * 3. System-Generated Financial Documents: Financial Bid Form, BOQ, Form L (Detailed Estimates), Price Schedule, Summary of Bid Prices, Cash Flow.
 * 4. Custom Vault Documents: Linked user-uploaded files from Document Vault.
 */
/**
 * ─── 28. CUSTOM STATUTORY EXHIBIT DOCUMENT GENERATOR ───
 * Generates an official Philippine Government Procurement Exhibit Sheet
 * for custom-added documents when no uploaded external PDF is attached.
 */
export async function generateCustomExhibitPdf(
  doc: { id: string; documentName: string; category?: string; code?: string; documentNumber?: string },
  ctx: DocResolveContext
): Promise<string> {
  const pdfDoc = await createFillDoc();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page = pdfDoc.addPage(LEGAL_PORTRAIT);
  const titleText = (doc.documentName || 'Statutory Supporting Document').toUpperCase();

  drawOfficialHeader(
    page, fontBold, fontReg, ctx.tenant,
    titleText,
    'Official Bidding Exhibit & Statutory Supporting Compliance Attachment',
    ctx.projectRefNo, ctx.projectTitle, false
  );

  const startX = 36;
  let currentY = 820;
  const boxWidth = 540;

  // Outer metadata box
  page.drawRectangle({
    x: startX,
    y: currentY - 260,
    width: boxWidth,
    height: 260,
    color: rgb(0.98, 0.99, 1),
    borderColor: rgb(0.12, 0.2, 0.35),
    borderWidth: 1.5
  });

  // Top header banner
  page.drawRectangle({
    x: startX,
    y: currentY - 32,
    width: boxWidth,
    height: 32,
    color: rgb(0.08, 0.15, 0.3)
  });

  const bannerText = 'OFFICIAL STATUTORY BIDDING EXHIBIT / COMPLIANCE CERTIFICATION';
  const bannerW = fontBold.widthOfTextAtSize(bannerText, 9);
  page.drawText(bannerText, {
    x: startX + (boxWidth - bannerW) / 2,
    y: currentY - 20,
    size: 9,
    font: fontBold,
    color: rgb(1, 1, 1)
  });

  currentY -= 55;
  const metaRows = [
    ['Document Title:', sanitizePdfText(doc.documentName || 'Supporting Bidding Exhibit')],
    ['Document Reference / Tracking No.:', sanitizePdfText(doc.documentNumber || ctx.projectRefNo || 'DOC-EXHIBIT-2026')],
    ['Envelope Classification:', doc.category === 'FINANCIAL' ? 'Envelope 2 — Financial Bid Proposal Component' : 'Envelope 1 — Technical & Eligibility Component'],
    ['Procuring Entity:', sanitizePdfText(ctx.procuringEntity || 'Bids and Awards Committee')],
    ['Project Title / Contract:', sanitizePdfText(ctx.projectTitle || 'Target Procurement Project')],
    ['PhilGEPS / mGEPS Reference No.:', sanitizePdfText(ctx.projectRefNo || 'PhilGEPS-2026-001')],
    ['Legal Standard & Compliance Authority:', 'Republic Act No. 12009 (NGPA) / Republic Act No. 9184 and its 2016 Revised IRR']
  ];

  for (const [lbl, val] of metaRows) {
    page.drawText(lbl, {
      x: startX + 16,
      y: currentY,
      size: 8,
      font: fontBold,
      color: rgb(0.15, 0.22, 0.35)
    });
    page.drawText(val.slice(0, 65), {
      x: startX + 190,
      y: currentY,
      size: 8,
      font: fontReg,
      color: rgb(0.05, 0.08, 0.15)
    });
    currentY -= 28;
  }

  // Certification statement box
  currentY -= 20;
  page.drawRectangle({
    x: startX,
    y: currentY - 140,
    width: boxWidth,
    height: 140,
    color: rgb(0.99, 0.99, 0.99),
    borderColor: rgb(0.75, 0.8, 0.88),
    borderWidth: 1
  });

  page.drawText('STATEMENT OF AUTHENTICITY AND COMPLIANCE UNDER OATH', {
    x: startX + 16,
    y: currentY - 20,
    size: 8.5,
    font: fontBold,
    color: rgb(0.08, 0.15, 0.3)
  });

  const statementLines = [
    'The undersigned bidder hereby certifies and solemnly declares under oath that this document constitutes an',
    'authentic, genuine, and verified official submission for the aforementioned procurement project in full satisfaction of',
    'the technical, legal, and financial eligibility requirements mandated by Republic Act No. 12009 and Republic Act No. 9184.',
    '',
    'All statements, attachments, and declarations contained herein are true and correct, and any misrepresentation',
    'shall be ground for immediate disqualification and forfeiture of the bid security in accordance with the 2016 Revised IRR.'
  ];

  let stmtY = currentY - 38;
  for (const line of statementLines) {
    if (line) {
      page.drawText(line, {
        x: startX + 16,
        y: stmtY,
        size: 7.5,
        font: fontReg,
        color: rgb(0.2, 0.25, 0.35)
      });
    }
    stmtY -= 14;
  }

  // Official Signature Block
  const sigBoxY = 220;
  const signatoryName = ctx.tenant?.authorizedSignatory?.name || 'Authorized Managing Officer';
  const signatoryTitle = ctx.tenant?.authorizedSignatory?.title || (ctx.tenant?.authorizedSignatory as any)?.designation || 'President / Authorized Representative';
  const companyName = ctx.tenant?.companyName || 'BIDDING ENTERPRISE CORPORATION';

  page.drawText('Respectfully submitted by:', {
    x: startX + 280,
    y: sigBoxY,
    size: 8,
    font: fontReg,
    color: rgb(0.3, 0.35, 0.45)
  });

  page.drawLine({
    start: { x: startX + 280, y: sigBoxY - 45 },
    end: { x: startX + 520, y: sigBoxY - 45 },
    thickness: 1,
    color: rgb(0.2, 0.25, 0.35)
  });

  page.drawText(signatoryName.toUpperCase(), {
    x: startX + 280,
    y: sigBoxY - 58,
    size: 9,
    font: fontBold,
    color: rgb(0.05, 0.08, 0.15)
  });

  page.drawText(signatoryTitle, {
    x: startX + 280,
    y: sigBoxY - 70,
    size: 7.5,
    font: fontReg,
    color: rgb(0.25, 0.3, 0.4)
  });

  page.drawText(companyName, {
    x: startX + 280,
    y: sigBoxY - 82,
    size: 7.5,
    font: fontBold,
    color: rgb(0.1, 0.15, 0.3)
  });

  await drawOfficialFooter(
    pdfDoc, page, fontBold, fontReg, ctx.tenant,
    titleText, ctx.projectRefNo, ctx.projectTitle, false
  );

  return await exportPdfDocAsDataUri(pdfDoc, { frame: false });
}

/**
 * ─── UNIVERSAL DOCUMENT RESOLVER ───
 * Seamlessly resolves any document into a valid PDF Base64 Data URI.
 * Guaranteed resolution priority:
 * 1. Direct embedded fileDataUrl on doc
 * 2. Direct Vault ID or clean ID match in IndexedDB
 * 3. Search uploaded files & completed forms in Document Vault (IndexedDB)
 * 4. Check localStorage completed forms & template IndexedDB caches
 * 5. Official Statutory Document Generators (27 statutory types)
 * 6. Official Custom Exhibit Fallback Sheet (prevents any document being omitted)
 */
export async function resolveDocumentPdfAttachment(
  doc: { id: string; documentName: string; category?: string; code?: string; vaultDocId?: string; documentNumber?: string },
  ctx: DocResolveContext
): Promise<string | null> {
  const dName = (doc.documentName || '').toLowerCase().trim();
  const dCode = (doc.code || (doc as any).documentCode || '').toUpperCase().trim();
  const docIdUpper = (doc.id || '').toUpperCase();
  const cleanDocId = (doc.id || '').replace(/^pkg-c[12]-/, '');
  const tenantId = ctx.tenant?.id || ctx.tenantId || 'default';
  const currentRef = (ctx.projectRefNo || '').trim().toLowerCase();
  const currentRefDigits = currentRef.replace(/[^0-9]/g, '');

  // User Requirement: Bid Securing Declaration / Surety Bond and Omnibus Sworn Statement
  // must ONLY contain the official statutory cover page separator (0 attached pages)
  // so the user can physically attach the original notarized paper documents.
  const isBsdOrOss = docIdUpper.includes('BID_SECURING') || docIdUpper.includes('BSD') || dName.includes('bid secur') || dName.includes('surety bond') ||
                     docIdUpper.includes('OMNIBUS') || docIdUpper.includes('OSS') || dName.includes('omnibus') || dName.includes('oss');
  if (isBsdOrOss) {
    return null;
  }

  // Identify if this item is a project-specific technical or financial statutory document
  const isTechnicalOrFinancialDoc = 
    docIdUpper.includes('ONGOING') || dName.includes('ongoing') ||
    docIdUpper.includes('SLCC') || dName.includes('slcc') || dName.includes('single largest') ||
    (!dName.includes('section vii') && (docIdUpper.includes('SECTION_VI') || docIdUpper.includes('SEC_VI') || dName.includes('section vi') || dName.includes('schedule of req'))) ||
    docIdUpper.includes('SECTION_VII') || docIdUpper.includes('SEC_VII') || docIdUpper.includes('TECH_SPECS') || dName.includes('section vii') || dName.includes('technical spec') ||
    docIdUpper.includes('FRAMEWORK') || docIdUpper.includes('FAL') || dName.includes('framework agreement') || dName.includes('fal') ||
    docIdUpper.includes('ORGANIZATIONAL_CHART') || docIdUpper.includes('ORG_CHART') || dName.includes('org chart') || dName.includes('organizational chart') ||
    docIdUpper.includes('KEY_PERSONNEL') || docIdUpper.includes('PERSONNEL') || dName.includes('key personnel') || dName.includes('manpower') ||
    docIdUpper.includes('MAJOR_EQUIPMENT') || docIdUpper.includes('EQUIPMENT') || dName.includes('equipment') ||
    docIdUpper.includes('AFTERSALES') || docIdUpper.includes('WARRANTY') || dName.includes('after-sale') || dName.includes('aftersales') || dName.includes('warranty') ||
    docIdUpper.includes('NFCC') || dName.includes('nfcc') || dName.includes('contracting capacity') ||
    docIdUpper.includes('BID_FORM') || docIdUpper.includes('BIDFORM') || dName.includes('bid form') ||
    docIdUpper.includes('BILL_OF_QUANTITIES') || docIdUpper.includes('BOQ') || dName.includes('bill of quantities') || dName.includes('boq') ||
    docIdUpper.includes('DETAILED_ESTIMATES') || docIdUpper.includes('ESTIMATES') || docIdUpper.includes('FORM_L') || dName.includes('detailed estimate') || dName.includes('form l') ||
    docIdUpper.includes('PRICE_SCHEDULE') || docIdUpper.includes('PRICESCHED') || dName.includes('price schedule') ||
    docIdUpper.includes('SUMMARY_BID') || docIdUpper.includes('SUMMARY_BID_PRICE') || dName.includes('summary of bid') ||
    docIdUpper.includes('CASH_FLOW') || docIdUpper.includes('CASHFLOW') || dName.includes('cash flow');

  // Identify if this item is a corporate document (Class A / B)
  const isCorporateDoc = docIdUpper.includes('PHILGEPS') || dName.includes('philgeps') || dCode === 'DOC-1' ||
    dCode === 'PHILGEPS_PLATINUM' || ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(dCode);

  // ENVELOPE ISOLATION: a financial document (Form L, BOQ, price schedule...) must never bind to a technical vault
  // document (After-Sales, Equipment...) and vice versa, whatever stale link or name overlap says otherwise.
  const dIsFinancial = isFinancialEnvelopeDoc(`${docIdUpper} ${dCode}`, dName);
  const envelopeMismatch = (vCode: string, vName: string) =>
    isTechnicalOrFinancialDoc && isFinancialEnvelopeDoc(vCode.toUpperCase(), vName.toLowerCase()) !== dIsFinancial;

  // Helper to verify if a vault document belongs strictly to this active project
  const isVaultDocForThisProject = (v?: DocumentVaultItem | null): boolean => {
    if (!v) return false;
    const vRef = (v.philgepsRefNo || '').trim().toLowerCase();
    const vRefDigits = vRef.replace(/[^0-9]/g, '');
    const vProjId = v.projectId;
    const vTitle = (v.projectTitle || '').trim().toLowerCase();
    const curProjId = ctx.activeProject?.id;
    const curTitle = (ctx.projectTitle || ctx.activeProject?.title || '').trim().toLowerCase();

    if (currentRef && vRef && (vRef === currentRef || (currentRefDigits.length >= 6 && vRefDigits === currentRefDigits))) {
      return true;
    }
    if (curProjId && vProjId && curProjId === vProjId) {
      return true;
    }
    if (curTitle && vTitle && (curTitle === vTitle || (curTitle.length > 5 && (vTitle.includes(curTitle) || curTitle.includes(vTitle))))) {
      return true;
    }
    return false;
  };

  // 0. CORPORATE SLOT (DOC-1..DOC-15): always the file the user uploaded to THIS tenant's vault for that exact slot
  // (newest upload wins; Mayor's DOC-3 is never the Barangay DOC-4, AFS DOC-15 is never Business Plate DOC-5). A stored
  // vaultDocId or a cached/embedded fileDataUrl on the package item can point at an older upload or another slot.
  const corpSlot = (isMayorsPermitRequest(doc.documentName, dCode) || !isTechnicalOrFinancialDoc) ? corporateSlotOfRequest(doc.documentName, dCode) : undefined;
  if (corpSlot) {
    let pool: DocumentVaultItem[] = Array.isArray(ctx.vaultDocs) ? ctx.vaultDocs : [];
    if (!findVaultDocForSlot(pool, corpSlot, tenantId)) {
      try { pool = (await loadVaultItems(tenantId)) || []; } catch (_) { pool = []; }
    }
    const upload = findVaultDocForSlot(pool, corpSlot, tenantId);
    if (upload) {
      try {
        const data = await loadPdfData(upload.id);
        if (data) return data;
      } catch (_) {}
      if (upload.fileDataUrl) return upload.fileDataUrl;
    }
  }

  // 1. DIRECT EMBEDDED ATTACHMENT
  const directUrl = (doc as any).fileDataUrl || (doc as any).pdfDataUrl;
  if (typeof directUrl === 'string' && directUrl.trim().length > 0) {
    return directUrl;
  }

  // 2. DIRECT VAULT DOC ID MATCH (In memory or IndexedDB) - Guarded with STRICT PROJECT ISOLATION
  if (doc.vaultDocId) {
    let isValidVaultLink = true;
    const linked = Array.isArray(ctx.vaultDocs) ? ctx.vaultDocs.find(v => v && v.id === doc.vaultDocId) : null;
    const vCode = (linked?.documentCode || '').toUpperCase();
    const vName = (linked?.documentName || '').toLowerCase();

    if (isTechnicalOrFinancialDoc) {
      if (['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode)) {
        isValidVaultLink = false;
      } else if (linked && !isVaultDocForThisProject(linked)) {
        // STRICT PROJECT ISOLATION: Never bind a technical or financial document from another project
        isValidVaultLink = false;
      } else if (linked && envelopeMismatch(vCode, vName)) {
        isValidVaultLink = false;
      }
    } else if (isCorporateDoc) {
      // Corporate document (e.g. PhilGEPS) must NEVER be linked to a Cash Flow or financial/technical proposal
      const isMismatchFinancial = vCode.includes('SF-INFR') || vCode.includes('CASH') || vCode.includes('BOQ') ||
        vCode.includes('ESTIMATE') || vCode.includes('PRICE') || vName.includes('cash flow') ||
        vName.includes('cashflow') || vName.includes('boq') || vName.includes('estimate') ||
        vName.includes('price schedule') || linked?.category === 'FINANCIAL';
      if (isMismatchFinancial) {
        isValidVaultLink = false;
      }
    }

    if (isValidVaultLink) {
      if (Array.isArray(ctx.vaultDocs)) {
        if (linked?.fileDataUrl) return linked.fileDataUrl;
      }
      try {
        const data = await loadPdfData(doc.vaultDocId);
        if (data) return data;
      } catch (_) {}
    }
  }

  // 3. DIRECT CLEAN ID MATCH IN INDEXEDDB (Guarded against financial cross-link for corporate docs, strictly isolated for technical/financial docs)
  if (cleanDocId && cleanDocId !== doc.vaultDocId) {
    let isCleanIdValid = true;
    if (isCorporateDoc && (cleanDocId.includes('cash') || cleanDocId.includes('financial') || cleanDocId.includes('estimate') || cleanDocId.includes('boq'))) {
      isCleanIdValid = false;
    }
    // Technical or Financial proposals must NEVER bind to un-scoped global ID keys
    if (isTechnicalOrFinancialDoc) {
      isCleanIdValid = false;
    }
    if (isCleanIdValid) {
      if (Array.isArray(ctx.vaultDocs)) {
        const linked = ctx.vaultDocs.find(v => v && (v.id === cleanDocId || v.id === doc.id));
        if (linked?.fileDataUrl) return linked.fileDataUrl;
      }
      try {
        const data = await loadPdfData(cleanDocId) || await loadPdfData(doc.id);
        if (data) return data;
      } catch (_) {}
    }
  }

  // 4. ENSURE COMPREHENSIVE VAULT ITEMS POOL (Memory + IndexedDB)
  // TENANT ISOLATION: only this company's uploads are ever candidates (never another tenant's vault).
  const ofThisTenant = (v: DocumentVaultItem) => !v?.tenantId || v.tenantId === tenantId;
  let allVaultDocs: DocumentVaultItem[] = Array.isArray(ctx.vaultDocs) ? ctx.vaultDocs.filter(ofThisTenant) : [];
  if (allVaultDocs.length === 0) {
    try {
      const fromDb = await loadVaultItems(tenantId);
      if (Array.isArray(fromDb) && fromDb.length > 0) allVaultDocs = fromDb.filter(ofThisTenant);
    } catch (_) {}
  }

  // 5. UNIVERSAL SEARCH FOR MATCHING UPLOADED OR COMPLETED VAULT DOCUMENTS
  const findMatchingVaultDoc = (): DocumentVaultItem | undefined => {
    if (allVaultDocs.length === 0) return undefined;

    // A. Direct vaultDocId (Guarded against corporate & financial cross-matching and cross-project leakage)
    if (doc.vaultDocId) {
      const found = allVaultDocs.find(v => v && v.id === doc.vaultDocId);
      if (found) {
        const vCode = (found.documentCode || '').toUpperCase();
        const vName = (found.documentName || '').toLowerCase();
        const isCorporateVaultDoc = ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode);
        const isFinancialVaultDoc = vCode.includes('SF-INFR') || vCode.includes('CASH') || vCode.includes('BOQ') ||
          vCode.includes('ESTIMATE') || vCode.includes('PRICE') || vName.includes('cash flow') ||
          vName.includes('cashflow') || found.category === 'FINANCIAL';

        if (isTechnicalOrFinancialDoc && isCorporateVaultDoc) {
          // reject
        } else if (isCorporateDoc && isFinancialVaultDoc) {
          // reject
        } else if (isTechnicalOrFinancialDoc && !isVaultDocForThisProject(found)) {
          // reject: technical or financial document from another project must never be bound
        } else if (envelopeMismatch(vCode, vName)) {
          // reject: financial <-> technical cross-binding
        } else {
          return found;
        }
      }
    }

    // B. Project-Tagged Completed Form in Vault (Strictly for Technical & Financial docs, NOT corporate credentials)
    if (currentRef && !isCorporateDoc) {
      const projMatch = allVaultDocs.find(v => {
        if (!v) return false;
        if (!isVaultDocForThisProject(v)) return false;
        const vName = (v.documentName || '').toLowerCase();
        const vCode = (v.documentCode || '').toUpperCase();
        const isCorp = ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode);
        if (isCorp && isTechnicalOrFinancialDoc) return false;
        if (envelopeMismatch(vCode, vName)) return false;
        return (dCode && vCode && vCode.includes(dCode)) || vName === dName || vName.includes(dName) || dName.includes(vName);
      });
      if (projMatch) return projMatch;
    }

    // C. Exact Document Code Match (Excluding corporate cross-matches and strictly scoped by project)
    if (dCode) {
      const codeMatch = allVaultDocs.find(v => {
        if (!v || !v.documentCode) return false;
        const vCode = v.documentCode.toUpperCase();
        const isCorp = ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode);
        if (isCorp && isTechnicalOrFinancialDoc) return false;
        if (isTechnicalOrFinancialDoc && !isVaultDocForThisProject(v)) return false;
        if (envelopeMismatch(vCode, v.documentName || '')) return false;
        return vCode === dCode;
      });
      if (codeMatch) return codeMatch;
    }

    // D. Specialized Keyword and Subtype Matching (Strict separation between Corporate and Technical/Financial, strictly project-scoped)
    return allVaultDocs.find(v => {
      if (!v) return false;
      const vName = (v.documentName || '').toLowerCase();
      const vCode = (v.documentCode || '').toUpperCase();
      const isCorporateVaultDoc = ['DOC-1', 'DOC-2', 'DOC-3', 'DOC-4', 'DOC-5', 'DOC-6', 'DOC-7', 'DOC-8', 'DOC-9', 'DOC-10', 'DOC-11', 'DOC-12', 'DOC-13', 'DOC-14', 'DOC-15'].includes(vCode);

      // Corporate Class A & B Eligibility Documents: PhilGEPS Platinum Certificate (DOC-1)
      if (dName.includes('philgeps') || dCode.includes('PHILGEPS')) {
        const isFinancialOrTech = vCode.includes('SF-INFR') || vCode.includes('CASH') || vCode.includes('BOQ') ||
          vCode.includes('ESTIMATE') || vCode.includes('PRICE') || vName.includes('cash flow') ||
          vName.includes('cashflow') || vName.includes('boq') || vName.includes('bill of quantities') ||
          vName.includes('estimate') || vName.includes('form l') || vName.includes('price schedule') ||
          (v as any).category === 'FINANCIAL';
        if (isFinancialOrTech) return false;
        if (vCode === 'DOC-1' || vCode === 'PHILGEPS_PLATINUM' || vCode === 'PHILGEPS_CERTIFICATE') return true;
        return (vName.includes('philgeps') && (vName.includes('platinum') || vName.includes('certificate') || vName.includes('registration') || vName.includes('annex a') || vName.includes('membership')));
      }
      if ((dCode === 'SEC_DTI_REG' || dCode === 'DOC-2' || dName.includes('sec ') || dName.includes('securities') || dName.includes('dti') || dName.includes('sec registration')) && !dName.includes('section') && !dName.includes('secretary')) {
        return (vCode === 'DOC-2' || (vCode.includes('SEC') && !vCode.includes('SEC_CERT')) || vCode.includes('DTI') || (vName.includes('sec') && !vName.includes('secretary')) || vName.includes('dti') || vName.includes('incorporation') || (vName.includes('business registration') && !vName.includes('permit') && !vName.includes('mayor'))) && !vName.includes('section') && !vName.includes('secretary') && !vName.includes('philgeps') && !vName.includes('bir') && vCode !== 'DOC-13';
      }
      if ((dCode === 'MAYORS_PERMIT' || dCode === 'DOC-3' || dName.includes('mayor') || (dName.includes('business permit') && !dName.includes('barangay'))) && !dName.includes('ongoing') && !dName.includes('slcc') && !dName.includes('section')) {
        return vCode === 'DOC-3' || (vCode !== 'DOC-4' && !vName.includes('barangay') && (vCode.includes('MAYOR') || vName.includes('mayor') || vName.includes('business permit')));
      }
      if (dCode === 'DOC-4' || (dName.includes('barangay') && dName.includes('permit'))) {
        return vCode === 'DOC-4' || vName.includes('barangay');
      }
      if (dCode === 'DOC-5' || dName.includes('business plate')) {
        return vCode === 'DOC-5' || vName.includes('business plate');
      }
      if (dCode === 'DOC-6' || dCode === 'BIR_REGISTRATION' || ((dName.includes('bir') || dName.includes('2303')) && (dName.includes('registration') || dName.includes('certificate') || dName.includes('cor') || dName.includes('2303')) && !dName.includes('clearance'))) {
        return vCode === 'DOC-6' || vName.includes('2303') || (vName.includes('bir') && (vName.includes('registration') || vName.includes('cor') || vName.includes('certificate of registration')));
      }
      if (dCode === 'TAX_CLEARANCE' || dCode === 'DOC-7' || (dName.includes('tax') && (dName.includes('clearance') || dName.includes('tax clearance')))) {
        return (vCode === 'DOC-7' || vCode.includes('TAX') || (vName.includes('tax') && vName.includes('clearance'))) && vCode !== 'DOC-6' && !vName.includes('2303');
      }
      if (dCode === 'AUDITED_FS' || dCode === 'DOC-15' || dName.includes('audited') || dName.includes('afs') || (dName.includes('financial statement') && !dName.includes('bid form'))) {
        return vCode === 'DOC-15' || vCode.includes('AFS') || vCode.includes('AUDITED') || vName.includes('audited') || vName.includes('financial statement') || vName.includes('afs');
      }
      if (dCode === 'PCAB_LICENSE' || dCode === 'DOC-8' || dName.includes('pcab')) {
        return (vCode === 'DOC-8' || vCode.includes('PCAB') || vName.includes('pcab')) && !vName.includes('bir') && !vName.includes('2303') && vCode !== 'DOC-6';
      }
      if ((dCode === 'SECRETARY_CERTIFICATE' || dCode === 'DOC-13' || dName.includes('secretary') || dName.includes('board res') || dName.includes('spa')) && !dName.includes('section')) {
        return vCode === 'DOC-13' || vCode.includes('SEC_CERT') || vCode.includes('BOARD_RES') || vCode.includes('SPA') || vName.includes('secretary') || vName.includes('board') || vName.includes('attorney') || vName.includes('spa');
      }
      if (dCode === 'JOINT_VENTURE_AGREEMENT' || dCode === 'DOC-14' || dName.includes('joint venture') || dName.includes('jva')) {
        return vCode === 'DOC-14' || vCode.includes('JVA') || vCode.includes('JOINT') || vName.includes('joint venture') || vName.includes('jva');
      }

      // Technical & Financial Proposals (NEVER match corporate vault docs DOC-1..DOC-15, and MUST belong to THIS project)
      if (isCorporateVaultDoc && isTechnicalOrFinancialDoc) return false;
      if (isTechnicalOrFinancialDoc && !isVaultDocForThisProject(v)) return false;
      if (envelopeMismatch(vCode, vName)) return false;

      // Form L is matched before the generic keyword branches: its title mentions "Equipment".
      if (isFormLDetailedEstimates(`${docIdUpper} ${dCode}`, dName)) return isFormLDetailedEstimates(vCode, vName);

      if (dName.includes('ongoing') || dCode.includes('ONGOING')) {
        return vCode.includes('ONGOING') || vName.includes('ongoing contracts') || (vName.includes('ongoing') && !vName.includes('sec'));
      }
      if (dName.includes('slcc') || dName.includes('single largest') || dCode.includes('SLCC')) {
        return vCode.includes('SLCC') || vName.includes('slcc') || vName.includes('single largest');
      }
      if ((!dName.includes('section vii') && !dName.includes('sec_vii')) && (dName.includes('section vi') || dName.includes('schedule of req') || dCode.includes('SECTION_VI') || dCode.includes('SEC_VI'))) {
        return (vCode === 'SEC-VI' || vCode.includes('SEC-VI') || (vName.includes('section vi') && !vName.includes('section vii')) || vName.includes('schedule of req')) && !vName.includes('section vii');
      }
      if (dName.includes('technical spec') || dName.includes('section vii') || dCode.includes('TECH_SPECS') || dCode.includes('SEC_VII')) {
        return vCode === 'SEC-VII' || vCode.includes('TECH_SPECS') || vCode.includes('SEC-VII') || vName.includes('section vii') || vName.includes('technical spec');
      }
      if (dName.includes('framework agreement') || dName.includes('fal') || dCode.includes('FRAMEWORK') || dCode.includes('FAL')) {
        return vCode === 'FAL' || vCode.includes('FAL') || vName.includes('framework agreement') || vName.includes('fal');
      }
      if (dName.includes('organizational chart') || dName.includes('org chart') || dCode.includes('ORG_CHART')) {
        return (vCode.includes('ORG_CHART') || (vCode.includes('FC-2024') && !vCode.includes('2025')) || (vName.includes('organizational chart') || vName.includes('org chart'))) && !vName.includes('key personnel') && !vName.includes('manpower');
      }
      if (dName.includes('key personnel') || dName.includes('manpower') || dCode.includes('KEY_PERSONNEL')) {
        return vCode.includes('KEY_PERSONNEL') || vCode.includes('FC-2025') || vName.includes('key personnel') || vName.includes('manpower');
      }
      if (dName.includes('equipment') || dCode.includes('EQUIPMENT')) {
        return vCode.includes('EQUIPMENT') || vCode.includes('FC-2026') || vName.includes('equipment') || vName.includes('machinery');
      }
      if (dName.includes('after-sale') || dName.includes('aftersales') || dName.includes('warranty') || dCode.includes('AFTERSALES') || dCode.includes('WARRANTY')) {
        return vCode.includes('AFTER') || vCode.includes('WARRANTY') || vName.includes('after-sale') || vName.includes('aftersales') || vName.includes('warranty');
      }
      if (dName.includes('omnibus') || dName.includes('oss') || dCode.includes('OMNIBUS') || dCode.includes('OSS')) {
        return vCode.includes('OSS') || vCode.includes('OMNIBUS') || vName.includes('omnibus') || vName.includes('oss');
      }
      if (dName.includes('bid secur') || dName.includes('bsd') || dCode.includes('BID_SECURING') || dCode.includes('BSD')) {
        return vCode.includes('BSD') || vCode.includes('BID_SECURING') || vName.includes('bid secur') || vName.includes('bsd');
      }
      if (dName.includes('nfcc') || dName.includes('contracting capacity') || dCode.includes('NFCC')) {
        return vCode.includes('NFCC') || vName.includes('nfcc') || vName.includes('contracting capacity');
      }
      if (dName.includes('bid form') || dCode.includes('BID_FORM') || dCode.includes('BIDFORM')) {
        return vCode.includes('BIDFORM') || vCode.includes('BID_FORM') || vName.includes('bid form');
      }
      if (dName.includes('bill of quantities') || dName.includes('boq') || dCode.includes('BOQ')) {
        return vCode.includes('BOQ') || vName.includes('bill of quantities') || vName.includes('boq');
      }
      if (dName.includes('detailed estimate') || dName.includes('form l') || dCode.includes('DETAILED_ESTIMATES') || dCode.includes('FORM_L')) {
        return vCode.includes('ESTIMATES') || vCode.includes('FORM_L') || vName.includes('detailed estimate') || vName.includes('form l');
      }
      if (dName.includes('price schedule') || dCode.includes('PRICE_SCHEDULE') || dCode.includes('PRICESCHED')) {
        return vCode.includes('PRICESCHED') || vName.includes('price schedule');
      }
      if (dName.includes('summary of bid') || dName.includes('summary bid') || dCode.includes('SUMMARY_BID')) {
        return vCode.includes('SUMMARY') || vName.includes('summary of bid') || vName.includes('summary bid');
      }
      if (dName.includes('cash flow') || dCode.includes('CASH_FLOW') || dCode.includes('CASHFLOW')) {
        return vCode.includes('CASHFLOW') || vCode.includes('SF-INFR-56') || vName.includes('cash flow');
      }

      if (isCorporateVaultDoc) return false;

      // Exact or substring match for custom items
      return vName && (vName === dName || vName.includes(dName) || dName.includes(vName));
    });
  };

  const matchedVaultDoc = findMatchingVaultDoc();
  if (matchedVaultDoc) {
    if (matchedVaultDoc.fileDataUrl) return matchedVaultDoc.fileDataUrl;
    try {
      const data = await loadPdfData(matchedVaultDoc.id);
      if (data) return data;
    } catch (_) {}
  }

  // 6. CHECK TEMPLATE-SPECIFIC CACHED PDFS IN INDEXEDDB (STRICTLY SCOPED TO THIS SPECIFIC PROJECT)
  const candidateKeys: string[] = [];
  const rawProjRef = (ctx.projectRefNo || '').trim();
  const projId = ctx.activeProject?.id || '';

  const isTechSpecs = docIdUpper.includes('SECTION_VII') || docIdUpper.includes('SEC_VII') || docIdUpper.includes('TECH_SPECS') || dName.includes('section vii') || dName.includes('technical spec');
  const isSectionVi = !dName.includes('section vii') && !dName.includes('sec_vii') && (docIdUpper.includes('SECTION_VI') || docIdUpper.includes('SEC_VI') || dName.includes('section vi') || dName.includes('schedule of req'));
  const isEquipment = isMajorEquipmentDoc(`${docIdUpper} ${dCode}`, dName);
  const isKeyPersonnel = docIdUpper.includes('KEY_PERSONNEL') || docIdUpper.includes('PERSONNEL') || dName.includes('key personnel') || dName.includes('manpower');
  const isOrgChart = docIdUpper.includes('ORGANIZATIONAL_CHART') || docIdUpper.includes('ORG_CHART') || dName.includes('org chart') || dName.includes('organizational chart');
  const isOngoing = docIdUpper.includes('ONGOING') || dName.includes('ongoing');
  const isSlcc = docIdUpper.includes('SLCC') || dName.includes('slcc') || dName.includes('single largest');
  const isBoq = docIdUpper.includes('BILL_OF_QUANTITIES') || docIdUpper.includes('BOQ') || dName.includes('bill of quantities') || dName.includes('boq');
  const isBidForm = docIdUpper.includes('BID_FORM') || docIdUpper.includes('BIDFORM') || dName.includes('bid form');
  const isDetailedEstimates = isFormLDetailedEstimates(`${docIdUpper} ${dCode}`, dName);
  const isPriceSched = docIdUpper.includes('PRICE_SCHEDULE') || docIdUpper.includes('PRICESCHED') || dName.includes('price schedule');
  const isFal = docIdUpper.includes('FRAMEWORK') || docIdUpper.includes('FAL') || dName.includes('framework agreement') || dName.includes('fal');
  const isWarranty = docIdUpper.includes('AFTERSALES') || docIdUpper.includes('WARRANTY') || dName.includes('after-sale') || dName.includes('aftersales') || dName.includes('warranty');
  const isNfcc = docIdUpper.includes('NFCC') || dName.includes('nfcc') || dName.includes('contracting capacity');
  const isSummaryBid = docIdUpper.includes('SUMMARY_BID') || docIdUpper.includes('SUMMARY_BID_PRICE') || dName.includes('summary of bid');
  const isCashFlow = docIdUpper.includes('CASH_FLOW') || docIdUpper.includes('CASHFLOW') || dName.includes('cash flow');

  const addKeys = (prefix: string) => {
    if (rawProjRef) candidateKeys.push(`${prefix}_${tenantId}_${rawProjRef}`);
    if (currentRef && currentRef !== rawProjRef) candidateKeys.push(`${prefix}_${tenantId}_${currentRef}`);
    if (projId) candidateKeys.push(`${prefix}_${tenantId}_${projId}`);
  };

  if (rawProjRef || projId) {
    if (isTechSpecs) {
      addKeys('tech_specs');
      addKeys('tech_specs_pdf');
      addKeys('tech_specs_brochure');
      addKeys('tech_specs_drawing');
      addKeys('bidocs_tech_specs_pdf');
    } else if (isSectionVi) {
      addKeys('sec_vi');
      addKeys('section_vi');
      addKeys('sec_vi_pdf');
      addKeys('section_vi_pdf');
      addKeys('bidocs_sec_vi_pdf');
    } else if (isDetailedEstimates) {
      addKeys('detailed_estimates_pdf');
      addKeys('bidocs_detailed_estimates_pdf');
      addKeys('estimates_pdf');
      addKeys('form_l_pdf');
    } else if (isEquipment) {
      addKeys('equipment_pdf');
      addKeys('major_equipment_pdf');
      addKeys('bidocs_equipment_pdf');
    } else if (isKeyPersonnel) {
      addKeys('key_personnel_pdf');
      addKeys('personnel_pdf');
      addKeys('bidocs_key_personnel_pdf');
    } else if (isOrgChart) {
      addKeys('org_chart_pdf');
      addKeys('bidocs_org_chart_pdf');
    } else if (isOngoing) {
      addKeys('ongoing_pdf');
      addKeys('ongoing_contracts_pdf');
      addKeys('bidocs_ongoing_pdf');
    } else if (isSlcc) {
      addKeys('slcc_pdf');
      addKeys('slcc_statement_pdf');
      addKeys('bidocs_slcc_pdf');
    } else if (isBoq) {
      addKeys('boq');
      addKeys('boq_pdf');
      addKeys('bill_of_quantities_pdf');
      addKeys('bidocs_boq_pdf');
    } else if (isBidForm) {
      addKeys('bidform');
      addKeys('bidform_infra');
      addKeys('bidform_pdf');
      addKeys('bidocs_bidform_pdf');
    } else if (isPriceSched) {
      addKeys('priceschedule');
      addKeys('pricesched');
      addKeys('priceschedule4goods_pdf');
      addKeys('bidocs_priceschedule_pdf');
    } else if (isFal) {
      addKeys('fal');
      addKeys('fal_pdf');
      addKeys('framework_agreement_pdf');
      addKeys('bidocs_fal_pdf');
    } else if (isWarranty) {
      addKeys('warranty_pdf');
      addKeys('aftersales_pdf');
      addKeys('bidocs_warranty_pdf');
    } else if (isNfcc) {
      addKeys('nfcc_pdf');
      addKeys('bidocs_nfcc_pdf');
    } else if (isSummaryBid) {
      addKeys('summary_bid_pdf');
      addKeys('summary_bid_price_pdf');
      addKeys('bidocs_summary_bid_pdf');
    } else if (isCashFlow) {
      addKeys('cash_flow_pdf');
      addKeys('cashflow_pdf');
      addKeys('bidocs_cash_flow_pdf');
    }
  }

  for (const k of candidateKeys) {
    try {
      const data = await loadPdfData(k);
      if (data) return data;
    } catch (_) {}
  }

  // 7. CHECK LOCALSTORAGE COMPLETED NOTARIZED FORMS (STRICTLY SCOPED TO THIS PROJECT)
  try {
    const rawCompleted = localStorage.getItem(`bidocs_completed_notarized_${tenantId}`);
    if (rawCompleted) {
      const parsedCompleted = JSON.parse(rawCompleted);
      if (Array.isArray(parsedCompleted)) {
        const matchingForm = parsedCompleted.find((f: any) => {
          const fRef = (f.philgepsRefNo || f.projectRefNo || '').trim().toLowerCase();
          const fRefDigits = fRef.replace(/[^0-9]/g, '');
          const isSameProj = (currentRef && fRef && (fRef === currentRef || (currentRefDigits.length >= 6 && fRefDigits === currentRefDigits))) ||
            (ctx.activeProject?.id && f.projectId && ctx.activeProject.id === f.projectId);
          if (isTechnicalOrFinancialDoc && !isSameProj) return false;

          const fTitle = (f.title || f.documentName || '').toLowerCase().trim();
          const fCode = (f.formCode || f.documentCode || '').toUpperCase().trim();
          if (dCode && fCode && fCode === dCode) return true;
          if (fTitle && dName && (fTitle === dName || (dName.length > 5 && fTitle.includes(dName)) || (fTitle.length > 5 && dName.includes(fTitle)))) {
            // Guard against cross-contamination
            if (dName.includes('section') && !fTitle.includes('section')) return false;
            if (fTitle.includes('section') && !dName.includes('section')) return false;
            if (dName.includes('personnel') && !fTitle.includes('personnel')) return false;
            if (dName.includes('estimate') && !fTitle.includes('estimate')) return false;
            return true;
          }
          return false;
        });
        if (matchingForm) {
          if (matchingForm.fileDataUrl) return matchingForm.fileDataUrl;
          if (matchingForm.id) {
            const data = await loadPdfData(matchingForm.id);
            if (data) return data;
          }
        }
      }
    }
  } catch (_) {}

  // 8. OFFICIAL STATUTORY DOCUMENT GENERATORS
  // Technical & Statutory Proposals
  if (docIdUpper.includes('ONGOING') || dName.includes('ongoing')) {
    return await generateOngoingContractsPdf(ctx);
  }
  if (docIdUpper.includes('SLCC') || dName.includes('slcc') || dName.includes('single largest')) {
    return await generateSlccStatementPdf(ctx);
  }
  if ((!dName.includes('section vii') && !dName.includes('sec_vii')) && (docIdUpper.includes('SECTION_VI') || docIdUpper.includes('SEC_VI') || dName.includes('section vi') || dName.includes('schedule of req'))) {
    return await generateSectionViRequirementsPdf(ctx);
  }
  if (docIdUpper.includes('SECTION_VII') || docIdUpper.includes('SEC_VII') || docIdUpper.includes('TECH_SPECS') || dName.includes('section vii') || dName.includes('technical spec')) {
    return await generateTechnicalSpecificationsPdf(ctx);
  }
  if (docIdUpper.includes('FRAMEWORK') || docIdUpper.includes('FAL') || dName.includes('framework agreement') || dName.includes('fal')) {
    return await generateFrameworkAgreementListPdf(ctx);
  }
  if (docIdUpper.includes('ORGANIZATIONAL_CHART') || docIdUpper.includes('ORG_CHART') || dName.includes('org chart') || dName.includes('organizational chart')) {
    return await generateOrgChartPdf(ctx);
  }
  if (docIdUpper.includes('KEY_PERSONNEL') || docIdUpper.includes('PERSONNEL') || dName.includes('key personnel') || dName.includes('manpower')) {
    return await generateKeyPersonnelPdf(ctx);
  }
  if (isFormLDetailedEstimates(`${docIdUpper} ${dCode}`, dName)) {
    return await generateDetailedEstimatesPdf(ctx);
  }
  if (isMajorEquipmentDoc(`${docIdUpper} ${dCode}`, dName)) {
    return await generateMajorEquipmentPdf(ctx);
  }
  if (docIdUpper.includes('AFTERSALES') || docIdUpper.includes('WARRANTY') || dName.includes('after-sale') || dName.includes('aftersales') || dName.includes('warranty')) {
    return await generateAfterSalesWarrantyPdf(ctx);
  }
  if (docIdUpper.includes('OMNIBUS') || docIdUpper.includes('OSS') || dName.includes('omnibus') || dName.includes('oss')) {
    return await generateOmnibusSwornStatementPdf(ctx);
  }
  if (docIdUpper.includes('BID_SECURING') || docIdUpper.includes('BSD') || dName.includes('bid secur') || dName.includes('bsd')) {
    return await generateBidSecuringDeclarationPdf(ctx);
  }
  if (docIdUpper.includes('NFCC') || dName.includes('nfcc') || dName.includes('contracting capacity')) {
    return await generateNfccComputationPdf(ctx);
  }

  // Financial Proposals
  if (docIdUpper.includes('BID_FORM') || docIdUpper.includes('BIDFORM') || dName.includes('bid form')) {
    const isInfra = ctx.activeProject?.category?.toUpperCase().includes('INFRA') || dName.includes('infra');
    const isConsulting = ctx.activeProject?.category?.toUpperCase().includes('CONSULT') || dName.includes('consult');
    if (isInfra) return await generateFinancialBidFormPdf(ctx, 'INFRA');
    if (isConsulting) return await generateFinancialBidFormPdf(ctx, 'CONSULTING');
    return await generateFinancialBidFormPdf(ctx, 'GOODS');
  }
  if (docIdUpper.includes('BILL_OF_QUANTITIES') || docIdUpper.includes('BOQ') || dName.includes('bill of quantities') || dName.includes('boq')) {
    return await generateBillOfQuantitiesPdf(ctx);
  }
  if (docIdUpper.includes('DETAILED_ESTIMATES') || docIdUpper.includes('ESTIMATES') || docIdUpper.includes('FORM_L') || dName.includes('detailed estimate') || dName.includes('form l') || dName.includes('form (l)')) {
    return await generateDetailedEstimatesPdf(ctx);
  }
  if (docIdUpper.includes('PRICE_SCHEDULE') || docIdUpper.includes('PRICESCHED') || dName.includes('price schedule')) {
    return await generatePriceSchedulePdf(ctx);
  }
  if (docIdUpper.includes('SUMMARY_BID') || docIdUpper.includes('SUMMARY_BID_PRICE') || dName.includes('summary of bid') || dName.includes('summary bid')) {
    return await generateSummaryOfBidPricesPdf(ctx);
  }
  if (docIdUpper.includes('CASH_FLOW') || docIdUpper.includes('CASHFLOW') || dName.includes('cash flow') || dName.includes('sf-infr-56')) {
    return await generateCashFlowPdf(ctx);
  }

  // Corporate Legal Eligibility Documents
  if (docIdUpper.includes('PHILGEPS') || dName.includes('philgeps')) {
    return await generatePhilgepsCertificatePdf(ctx);
  }
  if ((docIdUpper.includes('SEC_DTI') || docIdUpper === 'SEC' || docIdUpper.includes('DTI') || dName.includes('securities and exchange') || dName.includes('sec registration') || dName.includes('dti certificate') || dName.includes('certificate of incorporation') || dName.includes('business registration')) && !dName.includes('section') && !dName.includes('secretary')) {
    return await generateSecDtiRegistrationPdf(ctx);
  }
  if (docIdUpper.includes('MAYOR') || dName.includes('mayor') || dName.includes('business permit')) {
    return await generateMayorsPermitPdf(ctx);
  }
  if (docIdUpper.includes('BIR_REG') || docIdUpper.includes('2303') || docIdUpper === 'DOC-6' || (dName.includes('bir') && (dName.includes('registration') || dName.includes('cor') || dName.includes('2303')))) {
    return await generateBirRegistrationPdf(ctx);
  }
  if (docIdUpper.includes('TAX') || dName.includes('tax clearance')) {
    return await generateTaxClearancePdf(ctx);
  }
  if (docIdUpper.includes('AUDITED') || docIdUpper.includes('AFS') || dName.includes('audited') || dName.includes('afs') || dName.includes('financial statement')) {
    return await generateAuditedFinancialStatementsPdf(ctx);
  }
  if (docIdUpper.includes('PCAB') || dName.includes('pcab')) {
    return await generatePcabLicensePdf(ctx);
  }
  if (docIdUpper.includes('SECRETARY') || docIdUpper.includes('BOARD_RES') || docIdUpper.includes('SPA') || dName.includes('secretary') || dName.includes('board resolution') || dName.includes('power of attorney')) {
    return await generateSecretaryCertificatePdf(ctx);
  }
  if (docIdUpper.includes('JVA') || docIdUpper.includes('JOINT_VENTURE') || dName.includes('joint venture') || dName.includes('jva')) {
    return await generateJointVentureAgreementPdf(ctx);
  }

  // 9. OFFICIAL CUSTOM EXHIBIT FALLBACK
  // Guarantees that any custom document added by the user produces an official compliance exhibit
  // and is never omitted or skipped from the compiled merged package!
  return await generateCustomExhibitPdf(doc, ctx);
}
