import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export const inputCls =
  'w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 disabled:opacity-60';
export const cardCls = 'rounded-2xl border border-slate-800 bg-slate-900/70 backdrop-blur';
const BTN = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed min-h-9';
export const btnCls = {
  primary: `${BTN} bg-cyan-600 hover:bg-cyan-500 text-white`,
  ghost: `${BTN} bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200`,
  danger: `${BTN} bg-red-600/20 hover:bg-red-600/40 border border-red-500/40 text-red-200`,
  icon: 'inline-flex items-center justify-center w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer transition disabled:opacity-40',
};

/** A label that wraps its control (so the control is named for screen readers without ids). */
export const Field: React.FC<{ label: string; hint?: string; className?: string; children: React.ReactNode }> = ({ label, hint, className = '', children }) => (
  <label className={`block text-xs ${className}`}>
    <span className="block font-semibold text-slate-300 mb-1">{label}</span>
    {children}
    {hint && <span className="block text-[11px] text-slate-500 mt-1">{hint}</span>}
  </label>
);

export const Badge: React.FC<{ tone?: 'slate' | 'green' | 'amber' | 'red' | 'cyan' | 'violet'; children: React.ReactNode }> = ({ tone = 'slate', children }) => {
  const t = {
    slate: 'bg-slate-800 text-slate-300 border-slate-700', green: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    amber: 'bg-amber-500/15 text-amber-300 border-amber-500/30', red: 'bg-red-500/15 text-red-300 border-red-500/30',
    cyan: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30', violet: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  }[tone];
  return <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${t}`}>{children}</span>;
};

export const Empty: React.FC<{ icon: React.ReactNode; title: string; hint: string; children?: React.ReactNode }> = ({ icon, title, hint, children }) => (
  <div className="text-center py-12 px-4 border border-dashed border-slate-700 rounded-2xl bg-slate-900/40">
    <div className="mx-auto w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center text-cyan-400 mb-3">{icon}</div>
    <p className="text-sm font-bold text-white">{title}</p>
    <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">{hint}</p>
    {children && <div className="mt-4 flex justify-center gap-2 flex-wrap">{children}</div>}
  </div>
);

export const Errors: React.FC<{ errors: string[] }> = ({ errors }) =>
  errors.length ? (
    <ul role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 text-red-200 text-xs p-3 space-y-1 list-disc list-inside">
      {errors.map((e, i) => <li key={i}>{e}</li>)}
    </ul>
  ) : null;

export const Notice: React.FC<{ tone?: 'info' | 'warn'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div role="note" className={`rounded-lg border text-xs p-3 ${tone === 'warn' ? 'border-amber-500/40 bg-amber-500/10 text-amber-200' : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-100'}`}>{children}</div>
);

export const Modal: React.FC<{ title: string; onClose: () => void; wide?: boolean; xl?: boolean; children: React.ReactNode }> = ({ title, onClose, wide, xl, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start sm:items-center justify-center p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className={`w-full ${xl ? 'max-w-6xl' : wide ? 'max-w-4xl' : 'max-w-2xl'} max-h-[92vh] overflow-y-auto overflow-x-hidden rounded-2xl border border-slate-700 bg-[#0b1020] shadow-2xl focus:outline-none`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-[#0b1020]">
          <h2 className="text-sm font-black text-white truncate">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className={btnCls.icon}><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 space-y-4">{children}</div>
      </div>
    </div>
  );
};

/** Asks for a short typed reason / confirmation before a state-changing action. */
export const PromptModal: React.FC<{
  title: string; label: string; message?: string; minLength?: number; confirmText?: string; danger?: boolean; exact?: string;
  onSubmit: (value: string) => string[] | null; onClose: () => void;
}> = ({ title, label, message, minLength = 3, confirmText = 'Confirm', danger, exact, onSubmit, onClose }) => {
  const [v, setV] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const ok = exact ? v.trim() === exact : v.trim().length >= minLength;
  return (
    <Modal title={title} onClose={onClose}>
      {message && <p className="text-xs text-slate-300">{message}</p>}
      <form onSubmit={(e) => { e.preventDefault(); const r = onSubmit(v.trim()); if (r && r.length) setErrors(r); else onClose(); }} className="space-y-3">
        <Field label={label}><input autoFocus className={inputCls} value={v} onChange={(e) => setV(e.target.value)} /></Field>
        <Errors errors={errors} />
        <div className="flex justify-end gap-2">
          <button type="button" className={btnCls.ghost} onClick={onClose}>Cancel</button>
          <button type="submit" disabled={!ok} className={danger ? btnCls.danger : btnCls.primary}>{confirmText}</button>
        </div>
      </form>
    </Modal>
  );
};

export function downloadText(filename: string, content: string, mime = 'text/csv;charset=utf-8'): void {
  // a leading BOM makes Excel read UTF-8 (₱, accents) correctly
  const blob = new Blob([mime.startsWith('text/csv') ? '﻿' : '', content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export const fmtWhen = (iso: string | undefined): string => (iso ? iso.replace('T', ' ').slice(0, 16) : '');

/** Puts rich HTML (and its plain-text twin) on the clipboard so it pastes as a formatted email into Gmail or Outlook. */
export async function copyRichHtml(html: string, text: string): Promise<boolean> {
  try {
    const Item = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
    if (!Item || !navigator.clipboard?.write) return false;
    await navigator.clipboard.write([new Item({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    return false;
  }
}
