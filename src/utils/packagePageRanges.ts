import { PDFDocument } from 'pdf-lib';

/**
 * Page range of one document inside a merged bid package: page 1 is the Table of Contents, then every document is
 * one cover/separator page followed by its attached PDF pages (Bid Securing Declaration and OSS attach 0 pages).
 * `attachedPages[i]` is the real page count of document i's attachment.
 */
export function pageRangeFor(attachedPages: number[], index: number, tocPages = 1, coverPages = 1): { start: number; end: number; text: string } {
  let start = tocPages + 1;
  for (let i = 0; i < index; i++) start += coverPages + Math.max(0, attachedPages[i] || 0);
  const end = start + coverPages + Math.max(0, attachedPages[index] || 0) - 1;
  return { start, end, text: start === end ? `Page ${start}` : `Page ${start} to ${end}` };
}

/** Real page count of a PDF data URL / base64 string; 0 when there is no attachment or it cannot be read. */
export async function countPdfPages(source?: string | null): Promise<number> {
  if (!source) return 0;
  try {
    const b64 = (source.includes(',') ? source.split(',')[1] : source).replace(/\s+/g, '');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount();
  } catch {
    return 0;
  }
}
