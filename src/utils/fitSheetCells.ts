/**
 * Makes the text in a printed sheet's cells always readable:
 *  - a textarea grows to show all of its lines (never clipped, never scrolling inside the cell);
 *  - words are never broken in the middle: when a word is wider than its cell the font shrinks until it fits;
 *  - a cell marked data-fit-box (a merged cell with a fixed size) shrinks its text until all of it fits inside the box.
 * The font never goes below MIN_PX so the print stays legible. Works on live textareas/inputs and on the plain
 * elements the PDF export swaps them for (the export clone calls this too, so the PDF matches the screen).
 */
export const FIT_MIN_PX = 6.5;
const STEP = 0.25;

type Fitted = HTMLElement & { dataset: DOMStringMap };

const isField = (el: Element): el is HTMLTextAreaElement | HTMLInputElement =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;

function baseSize(el: Fitted): number {
  if (!el.dataset.fitBase) {
    el.dataset.fitBase = String(parseFloat(getComputedStyle(el).fontSize) || 9);
  }
  return parseFloat(el.dataset.fitBase);
}

function setSize(el: HTMLElement, px: number) {
  el.style.fontSize = `${px}px`;
}

function tooWide(el: HTMLElement): boolean {
  return el.scrollWidth > el.clientWidth + 1;
}

/** Fit one element (textarea, input or plain div) to its cell. */
function fitOne(el: HTMLElement) {
  const e = el as Fitted;
  const base = baseSize(e);
  const boxMode = el.hasAttribute('data-fit-box');
  const isTextarea = el instanceof HTMLTextAreaElement;
  const isInput = el instanceof HTMLInputElement;

  // Words stay whole: a too-long word overflows sideways (detected below) instead of being cut in the middle.
  el.style.overflowWrap = 'normal';
  el.style.wordBreak = 'normal';
  if (isTextarea || !isInput) el.style.whiteSpace = el.style.whiteSpace || 'pre-wrap';

  let size = base;
  setSize(el, size);
  if (isTextarea && !boxMode) el.style.height = 'auto';

  const fits = () => {
    if (isInput) return !tooWide(el);
    if (boxMode) return !tooWide(el) && el.scrollHeight <= el.clientHeight + 1;
    return !tooWide(el);
  };
  while (!fits() && size > FIT_MIN_PX) {
    size = Math.max(FIT_MIN_PX, size - STEP);
    setSize(el, size);
  }
  if (isTextarea && !boxMode) {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }
}

/** Fit every text field inside the given sheet(s). */
export function fitSheetCells(root: ParentNode): void {
  const nodes = root.querySelectorAll<HTMLElement>(
    '.key-personnel-sheet textarea, .key-personnel-sheet input[type="text"], .key-personnel-sheet [data-fit]',
  );
  nodes.forEach((n) => {
    if (isField(n) || n.hasAttribute('data-fit')) fitOne(n);
  });
}
