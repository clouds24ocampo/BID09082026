import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  WATERMARK_POSITIONS, buildWatermarkLines, computePlacement, normalizeWatermark, pdfSafeText,
  stampWatermarkOnPdf, wordWatermarkHtml,
} from '../powWatermark';

describe('powWatermark', () => {
  it('builds entity / project / ref lines and skips blanks', () => {
    expect(buildWatermarkLines('DPWH', 'Road ₱ Works', 'P-1')).toEqual(['DPWH', 'Road PHP Works', 'Ref / ID: P-1']);
    expect(buildWatermarkLines('', 'T', '')).toEqual(['T']);
    expect(pdfSafeText('a\u4e2db')).toBe('ab');
  });

  it('places the block in all nine spots without leaving the page', () => {
    const W = 600, H = 800, bw = 100, bh = 30;
    for (const { value } of WATERMARK_POSITIONS) {
      const { x, yTop } = computePlacement(value, W, H, bw, bh);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + bw).toBeLessThanOrEqual(W);
      expect(yTop).toBeGreaterThanOrEqual(0);
      expect(yTop + bh).toBeLessThanOrEqual(H);
    }
    expect(computePlacement('top-left', W, H, bw, bh).x).toBeLessThan(computePlacement('top-right', W, H, bw, bh).x);
    expect(computePlacement('top-center', W, H, bw, bh).yTop).toBeLessThan(computePlacement('bottom-center', W, H, bw, bh).yTop);
    expect(computePlacement('center', W, H, bw, bh)).toEqual({ x: 250, yTop: 385 });
  });

  it('normalizes bad settings to the default', () => {
    expect(normalizeWatermark(null)).toEqual({ enabled: true, position: 'bottom-center' });
    expect(normalizeWatermark({ enabled: false, position: 'nope' })).toEqual({ enabled: false, position: 'bottom-center' });
    expect(normalizeWatermark({ position: 'center' }).position).toBe('center');
  });

  it('stamps every page of a PDF', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([612, 936]); doc.addPage([612, 936]);
    const before = await doc.save();
    const after = await stampWatermarkOnPdf(before, { lines: ['DPWH', 'Project X', 'Ref / ID: 1'], position: 'center' });
    expect(after.length).toBeGreaterThan(before.length);
    expect((await PDFDocument.load(after)).getPageCount()).toBe(2);
  });

  it('uses a header for upper and a footer for lower positions in Word', () => {
    expect(wordWatermarkHtml({ lines: ['A & B'], position: 'top-right' }).blocks).toContain('mso-element:header');
    expect(wordWatermarkHtml({ lines: ['A'], position: 'bottom-left' }).css).toBe('mso-footer:wm1;');
    expect(wordWatermarkHtml({ lines: ['A & B'], position: 'top-right' }).blocks).toContain('A &amp; B');
    expect(wordWatermarkHtml({ lines: [], position: 'center' })).toEqual({ css: '', blocks: '' });
  });
});
