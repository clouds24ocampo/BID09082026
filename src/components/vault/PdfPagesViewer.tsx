import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, ZoomIn, ZoomOut, ChevronUp, ChevronDown, AlertTriangle } from 'lucide-react';
import { isSafeLocalFetchUrl } from '../../utils/safeUrl';

/**
 * In-app PDF viewer: renders the pages onto canvases with pdf.js (scroll, zoom, page count, download button).
 * Browser PDF frames (<object>/<iframe> with a data: or blob: URL) show a blank white page for large merged packages
 * and in several embedded contexts, so the package is drawn by the app itself. Pages render lazily (only the ones near
 * the viewport hold a canvas), which keeps a 100+ page package light. Nothing is downloaded until the button is clicked.
 */

export interface PdfPagesViewerProps {
  /** `data:application/pdf;base64,...`, a blob: URL or an http(s) URL. */
  source: string | null;
  fileName: string;
  /** Replaces the built-in download (e.g. to apply an approval gate). */
  onDownload?: () => void;
  className?: string;
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 250;

async function loadBytes(source: string): Promise<Uint8Array> {
  if (source.startsWith('data:')) {
    const b64 = (source.split(',')[1] || '').replace(/\s+/g, '');
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  if (!isSafeLocalFetchUrl(source)) {
    throw new Error('Blocked unsafe external PDF source');
  }
  const res = await fetch(source);
  return new Uint8Array(await res.arrayBuffer());
}

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<any> };

const PageCanvas: React.FC<{ pdf: PdfDoc; pageNumber: number; scale: number; baseSize: { w: number; h: number }; root: React.RefObject<HTMLDivElement | null>; onVisible: (n: number) => void }> = ({ pdf, pageNumber, scale, baseSize, root, onVisible }) => {
  const holder = useRef<HTMLDivElement | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = holder.current;
    if (!el || typeof IntersectionObserver === 'undefined') { setNear(true); return; }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        setNear(e.isIntersecting);
        if (e.isIntersecting && e.intersectionRatio > 0.25) onVisible(pageNumber);
      }
    }, { root: root.current, rootMargin: '900px 0px', threshold: [0, 0.25] });
    io.observe(el);
    return () => io.disconnect();
  }, [pageNumber, root, onVisible]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    if (!near) { cv.width = 0; cv.height = 0; return; }
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const vp = page.getViewport({ scale });
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const rv = page.getViewport({ scale: scale * dpr });
        cv.width = Math.floor(rv.width);
        cv.height = Math.floor(rv.height);
        setSize({ w: Math.floor(vp.width), h: Math.floor(vp.height) });
        const g = cv.getContext('2d');
        if (!g) return;
        task = page.render({ canvasContext: g, viewport: rv, canvas: cv });
        await task!.promise;
      } catch (_) { /* cancelled by a zoom change or unmount */ }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [near, pdf, pageNumber, scale]);

  const w = size?.w ?? Math.floor(baseSize.w * scale);
  const h = size?.h ?? Math.floor(baseSize.h * scale);
  return (
    <div ref={holder} data-page={pageNumber} className="relative bg-white shadow-lg shrink-0 mx-auto" style={{ width: w, height: h }}>
      <canvas ref={canvas} aria-label={`Page ${pageNumber}`} role="img" style={{ width: w, height: h, display: 'block' }} />
      <span className="absolute bottom-1 right-2 text-[10px] font-mono text-slate-400 select-none">{pageNumber}</span>
    </div>
  );
};

export const PdfPagesViewer: React.FC<PdfPagesViewerProps> = ({ source, fileName, onDownload, className = '' }) => {
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fitScale, setFitScale] = useState(1);
  const [baseSize, setBaseSize] = useState({ w: 612, h: 936 });
  const [current, setCurrent] = useState(1);
  const scroller = useRef<HTMLDivElement | null>(null);
  const bytesRef = useRef<Uint8Array | null>(null);

  useEffect(() => {
    let alive = true;
    let task: { destroy?: () => Promise<void> | void } | null = null;
    setPdf(null); setError(null); setCurrent(1); bytesRef.current = null;
    if (!source) return;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string;
        const bytes = await loadBytes(source);
        bytesRef.current = bytes;
        const loading = pdfjs.getDocument({ data: bytes.slice() });
        task = loading;
        const doc = (await loading.promise) as unknown as PdfDoc;
        const first = await doc.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        if (!alive) { void task?.destroy?.(); return; }
        setBaseSize({ w: vp.width, h: vp.height });
        setPdf(doc);
      } catch (e) {
        if (alive) setError('This PDF could not be displayed. Use Download to open it in your PDF app.');
      }
    })();
    return () => { alive = false; void task?.destroy?.(); };
  }, [source]);

  // fit-to-width scale follows the container width
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setFitScale(Math.max(0.3, Math.min(2.5, (el.clientWidth - 24) / baseSize.w)));
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [baseSize.w, pdf]);

  const scale = zoom === 'fit' ? fitScale : zoom / 100;
  const zoomPct = Math.round(scale * 100);
  const setZoomPct = (p: number) => setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p)));
  const onVisible = useCallback((n: number) => setCurrent(n), []);
  const goTo = (n: number) => {
    const total = pdf?.numPages || 1;
    const t = Math.max(1, Math.min(total, n));
    scroller.current?.querySelector(`[data-page="${t}"]`)?.scrollIntoView({ block: 'start' });
    setCurrent(t);
  };

  const download = () => {
    if (onDownload) { onDownload(); return; }
    if (!bytesRef.current) return;
    const buf = new ArrayBuffer(bytesRef.current.length);
    new Uint8Array(buf).set(bytesRef.current);
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pages = useMemo(() => Array.from({ length: pdf?.numPages || 0 }, (_, i) => i + 1), [pdf]);
  const btn = 'p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer transition';

  return (
    <div className={`flex flex-col min-h-0 w-full h-full bg-slate-900 ${className}`} data-testid="pdf-pages-viewer">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-800 bg-slate-900 text-xs">
        <div className="flex items-center gap-1.5">
          <button type="button" className={btn} onClick={() => goTo(current - 1)} disabled={!pdf || current <= 1} aria-label="Previous page" title="Previous page"><ChevronUp className="w-4 h-4" /></button>
          <button type="button" className={btn} onClick={() => goTo(current + 1)} disabled={!pdf || current >= (pdf?.numPages || 1)} aria-label="Next page" title="Next page"><ChevronDown className="w-4 h-4" /></button>
          <span className="font-mono text-slate-300 px-1" data-testid="pdf-page-indicator" aria-live="polite">{pdf ? `Page ${current} of ${pdf.numPages}` : 'Loading...'}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className={btn} onClick={() => setZoomPct(zoomPct - 25)} disabled={!pdf} aria-label="Zoom out" title="Zoom out"><ZoomOut className="w-4 h-4" /></button>
          <button type="button" className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 font-mono text-slate-200 cursor-pointer min-w-14" onClick={() => setZoom('fit')} aria-label="Fit to width" title="Fit to width">{zoomPct}%</button>
          <button type="button" className={btn} onClick={() => setZoomPct(zoomPct + 25)} disabled={!pdf} aria-label="Zoom in" title="Zoom in"><ZoomIn className="w-4 h-4" /></button>
          <button type="button" onClick={download} disabled={!pdf && !onDownload} className="ml-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 disabled:opacity-40 cursor-pointer transition" aria-label="Download PDF" title="Download PDF">
            <Download className="w-3.5 h-3.5" /><span>Download</span>
          </button>
        </div>
      </div>
      <div ref={scroller} className="flex-1 min-h-0 overflow-auto bg-slate-950 p-3 space-y-3" data-testid="pdf-scroller">
        {error ? (
          <div className="flex items-center gap-2 text-amber-300 text-xs p-6 justify-center text-center"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{error}</span></div>
        ) : !pdf ? (
          <div className="flex items-center gap-2 text-slate-400 text-xs p-10 justify-center"><Loader2 className="w-4 h-4 animate-spin" /><span>Loading PDF...</span></div>
        ) : (
          pages.map((n) => <PageCanvas key={n} pdf={pdf} pageNumber={n} scale={scale} baseSize={baseSize} root={scroller} onVisible={onVisible} />)
        )}
      </div>
    </div>
  );
};

export default PdfPagesViewer;
