import React, { useEffect, useRef, useState } from 'react';
import { COMPRESSION_EVENT, savedMessage, type CompressionEventDetail } from '../../utils/fileCompression';

/** Small non-blocking status: "Compressing..." while an upload is being shrunk, then "Saved 4.2 MB -> 1.1 MB (74% smaller)". */
export const UploadCompressionToast: React.FC = () => {
  const [busy, setBusy] = useState(0);
  const [label, setLabel] = useState('');
  const [done, setDone] = useState('');
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent<CompressionEventDetail>).detail;
      if (d.phase === 'start') {
        setBusy((n) => n + 1);
        setLabel('');
      } else if (d.phase === 'progress') {
        setLabel(d.label);
      } else {
        setBusy((n) => Math.max(0, n - 1));
        const msg = savedMessage(d.originalBytes, d.compressedBytes);
        if (msg) {
          setDone(`${d.name}: ${msg}`);
          clearTimeout(hide.current);
          hide.current = setTimeout(() => setDone(''), 7000);
        }
      }
    };
    window.addEventListener(COMPRESSION_EVENT, onEvent);
    return () => {
      window.removeEventListener(COMPRESSION_EVENT, onEvent);
      clearTimeout(hide.current);
    };
  }, []);

  const text = busy > 0 ? label || 'Compressing upload...' : done;
  if (!text) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="upload-compression-toast"
      className="fixed bottom-20 md:bottom-6 right-4 z-[60] max-w-sm rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-2.5 text-xs font-semibold text-slate-100 shadow-xl pointer-events-none"
    >
      {busy > 0 && <span className="inline-block w-2 h-2 mr-2 rounded-full bg-blue-400 animate-pulse" />}
      {text}
    </div>
  );
};
