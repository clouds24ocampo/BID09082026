/**
 * POW / Quotation / DR output helpers: full-width multi-page PDF slicing and an HTML-based
 * Word (.doc) export. No heavy dependencies (pdf-lib is already in the app; Word opens HTML .doc).
 */
import { PDFDocument, StandardFonts } from "pdf-lib";
import { drawWatermark, wordWatermarkHtml, type WatermarkSpec } from "./powWatermark";

/** Small page margin (pt): 0.2in - the sheet is scaled to fill the page width, not centered as a small block. */
export const PDF_PAGE_MARGIN_PT = 14;

export interface PageSlice {
  start: number;
  end: number;
}

/**
 * Splits a tall sheet (pixels) into page-height slices. A slice ends at the last natural break
 * (bottom edge of a table row / line) that still leaves the page at least half full, so rows are
 * not cut through the middle; with no usable break it falls back to a hard cut at the page edge.
 */
export function computePageSlices(totalHeight: number, pageHeight: number, breaks: number[]): PageSlice[] {
  if (!(totalHeight > 0) || !(pageHeight > 0)) return [];
  const sorted = [...breaks].filter((b) => b > 0 && b < totalHeight).sort((a, b) => a - b);
  const slices: PageSlice[] = [];
  let start = 0;
  while (start < totalHeight - 0.5) {
    const ideal = start + pageHeight;
    if (ideal >= totalHeight) {
      slices.push({ start, end: totalHeight });
      break;
    }
    let end = ideal;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const b = sorted[i];
      if (b <= ideal && b > start + pageHeight / 2) {
        end = b;
        break;
      }
    }
    slices.push({ start, end });
    start = end;
  }
  return slices;
}

/** Bottom edges (canvas px) of rows / lines inside the sheet, used as safe page-break candidates. */
export function collectBreakYs(sheet: HTMLElement, canvasScale: number): number[] {
  const top = sheet.getBoundingClientRect().top;
  const ys: number[] = [];
  // Only whole table rows and top-level blocks: never the middle of a row (a paragraph inside a cell is not a break).
  sheet.querySelectorAll("tr, p, h1, h2, h3, img, .flex, .grid, [data-pdf-break]").forEach((el) => {
    // inside a table cell or inside a flex / grid row: stays together with that row / block
    if (el.tagName !== "TR" && (el.closest("td, th") || el.parentElement?.closest(".flex, .grid"))) return;
    const r = el.getBoundingClientRect();
    if (r.height > 0) ys.push(Math.round((r.bottom - top) * canvasScale));
  });
  return ys;
}

/**
 * Renders a canvas of the whole sheet into a PDF that uses the page: width fills the page minus a
 * small margin, content flows top-down over as many pages as needed.
 */
export async function canvasToFullPagePdf(
  canvas: HTMLCanvasElement,
  opts: { pageWidth: number; pageHeight: number; margin?: number; breakYs?: number[]; watermark?: WatermarkSpec },
): Promise<Uint8Array> {
  const margin = opts.margin ?? PDF_PAGE_MARGIN_PT;
  const drawWidth = opts.pageWidth - margin * 2;
  const ptPerPx = drawWidth / canvas.width;
  const pagePxHeight = (opts.pageHeight - margin * 2) / ptPerPx;
  const slices = computePageSlices(canvas.height, pagePxHeight, opts.breakYs ?? []);

  const pdf = await PDFDocument.create();
  const wmFont = opts.watermark?.lines.length ? await pdf.embedFont(StandardFonts.Helvetica) : null;
  for (const s of slices) {
    const h = Math.max(1, Math.round(s.end - s.start));
    const part = document.createElement("canvas");
    part.width = canvas.width;
    part.height = h;
    const ctx = part.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, part.width, part.height);
    ctx.drawImage(canvas, 0, Math.round(s.start), canvas.width, h, 0, 0, canvas.width, h);
    const img = await pdf.embedPng(part.toDataURL("image/png"));
    const page = pdf.addPage([opts.pageWidth, opts.pageHeight]);
    const drawHeight = h * ptPerPx;
    page.drawImage(img, { x: margin, y: opts.pageHeight - margin - drawHeight, width: drawWidth, height: drawHeight });
    if (wmFont && opts.watermark) drawWatermark(page, wmFont, opts.watermark.lines, opts.watermark.position);
  }
  return pdf.save();
}

export function bytesToDataUrl(bytes: Uint8Array, mime = "application/pdf"): Promise<string> {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function triggerDownload(href: string, filename: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/** Safe file stem: letters, digits, dash, underscore. */
export function safeFileStem(s: string, fallback = "DOCUMENT"): string {
  const t = (s || "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return t || fallback;
}

// --- Word (.doc) -----------------------------------------------------------------

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "SVG", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "CANVAS", "IFRAME"]);

function pxToPt(v: string, scale: number): string {
  const n = parseFloat(v);
  return Number.isFinite(n) ? `${+(n * 0.75 * scale).toFixed(2)}pt` : "0pt";
}

function edge(cs: CSSStyleDeclaration, side: "Top" | "Right" | "Bottom" | "Left"): string {
  const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
  const w = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
  if (!style || style === "none" || !(w > 0)) return "";
  return `border-${side.toLowerCase()}:${Math.max(0.5, +(w * 0.75).toFixed(2))}pt ${style} ${cs.getPropertyValue(
    `border-${side.toLowerCase()}-color`,
  )};`;
}

function styleFor(el: Element, scale: number, sheetWidth: number, extra = ""): string {
  const cs = getComputedStyle(el);
  const tag = el.tagName;
  const parts: string[] = [
    `font-family:${cs.fontFamily.replace(/"/g, "'")}`,
    `font-size:${pxToPt(cs.fontSize, scale)}`,
    `font-weight:${cs.fontWeight}`,
    `font-style:${cs.fontStyle}`,
    `color:${cs.color}`,
    `text-align:${cs.textAlign === "start" ? "left" : cs.textAlign === "end" ? "right" : cs.textAlign}`,
  ];
  if (cs.textDecorationLine && cs.textDecorationLine !== "none") parts.push(`text-decoration:${cs.textDecorationLine}`);
  if (cs.textTransform && cs.textTransform !== "none") parts.push(`text-transform:${cs.textTransform}`);
  const bg = cs.backgroundColor;
  if (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") parts.push(`background-color:${bg}`);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh)) parts.push(`line-height:${pxToPt(cs.lineHeight, scale)}`);
  if (tag === "TD" || tag === "TH") {
    const w = (el as HTMLElement).getBoundingClientRect().width;
    if (w > 0 && sheetWidth > 0) parts.push(`width:${((w / sheetWidth) * 100).toFixed(1)}%`);
    parts.push(
      `padding:${pxToPt(cs.paddingTop, scale)} ${pxToPt(cs.paddingRight, scale)} ${pxToPt(cs.paddingBottom, scale)} ${pxToPt(cs.paddingLeft, scale)}`,
    );
    parts.push(`vertical-align:${cs.verticalAlign === "baseline" ? "top" : cs.verticalAlign}`);
  } else if (tag !== "TABLE" && tag !== "TR" && tag !== "THEAD" && tag !== "TBODY" && tag !== "TFOOT") {
    parts.push(`margin:${pxToPt(cs.marginTop, scale)} 0 ${pxToPt(cs.marginBottom, scale)} 0`);
    const pad = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((p) => pxToPt(p, scale));
    if (pad.some((p) => p !== "0pt")) parts.push(`padding:${pad.join(" ")}`);
  }
  for (const side of ["Top", "Right", "Bottom", "Left"] as const) {
    const e = edge(cs, side);
    if (e) parts.push(e.replace(/;$/, ""));
  }
  if (tag === "TABLE") parts.push("border-collapse:collapse", "width:100%");
  return parts.join(";") + ";" + extra;
}

function convertNode(node: Node, scale: number, sheetWidth: number): string {
  if (node.nodeType === Node.TEXT_NODE) return esc(node.textContent || "");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  if (SKIP_TAGS.has(el.tagName.toUpperCase())) return "";
  const cs = getComputedStyle(el);
  if (cs.display === "none") return "";
  const tag = el.tagName.toLowerCase();
  const kids = Array.from(el.childNodes);

  // Word ignores flex/grid: turn them into one-row / n-column tables so lines stay side by side.
  const isRowFlex = cs.display.includes("flex") && !cs.flexDirection.startsWith("column");
  const isGrid = cs.display.includes("grid");
  if ((isRowFlex || isGrid) && kids.some((k) => k.nodeType === Node.ELEMENT_NODE)) {
    const cells = kids.filter((k) => k.nodeType === Node.ELEMENT_NODE || (k.textContent || "").trim() !== "");
    const cols = isGrid
      ? Math.max(1, cs.gridTemplateColumns.split(/\s+/).filter((c) => /\d/.test(c)).length)
      : Math.max(1, cells.length);
    const between = cs.justifyContent.includes("space-between");
    const rows: Node[][] = [];
    for (let i = 0; i < cells.length; i += cols) rows.push(cells.slice(i, i + cols));
    const wrapStyle = styleFor(el, scale, sheetWidth).replace(/width:[^;]+;/, "");
    const body = rows
      .map((row) => {
        const tds = row
          .map((c, i) => {
            const align = between && cols > 1 && i === row.length - 1 ? "right" : "left";
            const w = (100 / cols).toFixed(1);
            const pad = isGrid ? `padding:0 ${pxToPt(cs.columnGap || "0", scale)} ${pxToPt(cs.rowGap || "0", scale)} 0;` : "padding:0;";
            const inner = convertNode(c, scale, sheetWidth);
            return `<td style="width:${between && cols === 2 ? "auto" : w + "%"};vertical-align:top;text-align:${align};${pad}">${inner}</td>`;
          })
          .join("");
        return `<tr>${tds}</tr>`;
      })
      .join("");
    return `<table style="width:100%;border-collapse:collapse;${wrapStyle}"><tbody>${body}</tbody></table>`;
  }

  const inner = kids.map((k) => convertNode(k, scale, sheetWidth)).join("");
  if (tag === "br") return "<br/>";
  if (tag === "img") {
    const im = el as HTMLImageElement;
    const src = im.getAttribute("src") || "";
    if (!src.startsWith("data:image/")) return "";
    const rect = im.getBoundingClientRect();
    return `<img src="${src}" width="${Math.max(1, Math.round(rect.width * 0.75 * scale))}" height="${Math.max(1, Math.round(rect.height * 0.75 * scale))}" alt=""/>`;
  }
  const outTag = tag === "span" || tag === "strong" || tag === "em" || tag === "b" || tag === "i" || tag === "u" ? tag : tag;
  return `<${outTag} style="${styleFor(el, scale, sheetWidth)}">${inner}</${outTag}>`;
}

export interface WordExportOptions {
  title: string;
  /** Page size in points (the app's "Legal": 936 x 612 landscape / 612 x 936 portrait). */
  pageWidth: number;
  pageHeight: number;
  watermark?: WatermarkSpec;
}

/** Builds a Word-openable HTML document from a rendered sheet element (inline styles, tables for flex/grid). */
export function buildWordDocHtml(sheet: HTMLElement, opts: WordExportOptions): string {
  const marginPt = 28;
  const sheetRect = sheet.getBoundingClientRect();
  const sc = getComputedStyle(sheet);
  const contentPx = sheetRect.width - parseFloat(sc.paddingLeft) - parseFloat(sc.paddingRight);
  const usablePt = opts.pageWidth - marginPt * 2;
  const scale = contentPx > 0 ? usablePt / (contentPx * 0.75) : 1;

  const body = Array.from(sheet.childNodes)
    .map((n) => convertNode(n, scale, contentPx))
    .join("");
  const landscape = opts.pageWidth > opts.pageHeight;
  const wm = opts.watermark ? wordWatermarkHtml(opts.watermark) : { css: "", blocks: "" };
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head><meta charset="utf-8"><title>${esc(opts.title)}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/></w:WordDocument></xml><![endif]-->
<style>
@page Section1 { size:${opts.pageWidth}pt ${opts.pageHeight}pt; ${landscape ? "mso-page-orientation:landscape;" : ""} margin:${marginPt}pt ${marginPt}pt ${marginPt}pt ${marginPt}pt; ${wm.css} }
div.Section1 { page:Section1; }
body { font-family:'Times New Roman',Times,serif; color:#0f172a; }
table { border-collapse:collapse; }
tr { page-break-inside:avoid; }
</style></head>
<body><div class="Section1">${body}</div>${wm.blocks}</body></html>`;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const wrap76 = (b64: string): string => (b64.match(/.{1,76}/g) || []).join("\r\n");

/**
 * Word does not show data: images inside a plain HTML .doc, so documents with a logo / signature are saved as MHTML
 * (the same format Word writes for "Web page, single file"): the HTML plus each image as its own MIME part.
 */
export function wordHtmlToMhtml(html: string): string {
  const parts: { loc: string; mime: string; b64: string }[] = [];
  const out = html.replace(/src="data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=]+)"/g, (_m, mime: string, b64: string) => {
    const ext = mime.endsWith("png") ? "png" : "jpg";
    const loc = `image${String(parts.length + 1).padStart(3, "0")}.${ext}`;
    parts.push({ loc, mime: mime === "image/jpg" ? "image/jpeg" : mime, b64 });
    return `src="${loc}"`;
  });
  const B = "----=_NextPart_BiDOCS_POW";
  const NL = "\r\n";
  let m = `MIME-Version: 1.0${NL}Content-Type: multipart/related; boundary="${B}"; type="text/html"${NL}${NL}`;
  m += `--${B}${NL}Content-Location: file:///C:/powdoc/document.htm${NL}Content-Transfer-Encoding: base64${NL}Content-Type: text/html; charset="utf-8"${NL}${NL}${wrap76(utf8ToBase64(out))}${NL}`;
  for (const p of parts) {
    m += `--${B}${NL}Content-Location: file:///C:/powdoc/${p.loc}${NL}Content-Transfer-Encoding: base64${NL}Content-Type: ${p.mime}${NL}${NL}${wrap76(p.b64)}${NL}`;
  }
  return m + `--${B}--${NL}`;
}

export function wordHtmlToBlob(html: string): Blob {
  if (/src="data:image\//.test(html)) return new Blob([wordHtmlToMhtml(html)], { type: "application/msword" });
  return new Blob(["\uFEFF", html], { type: "application/msword;charset=utf-8" });
}

export function downloadWordDoc(sheet: HTMLElement, filename: string, opts: WordExportOptions): void {
  const url = URL.createObjectURL(wordHtmlToBlob(buildWordDocHtml(sheet, opts)));
  triggerDownload(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Renders a printed sheet to a multi-page PDF (data URL) that fills the page; rows are never cut through. */
export async function sheetToPdfDataUrl(
  sheet: HTMLElement,
  opts: { pageWidth: number; pageHeight: number; watermark?: WatermarkSpec },
): Promise<string> {
  const { default: html2canvas } = await import("html2canvas");
  const canvas = await html2canvas(sheet, { scale: 2, useCORS: true, allowTaint: true, backgroundColor: "#ffffff" });
  const bytes = await canvasToFullPagePdf(canvas, { ...opts, breakYs: collectBreakYs(sheet, 2) });
  return bytesToDataUrl(bytes);
}
