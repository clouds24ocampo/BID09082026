import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Monitor, Moon, Smartphone, Sun, XCircle } from 'lucide-react';
import type { Issue, Rendered } from '../../utils/crmEmail';
import { btnCls } from './crmUi';

/** The pre-send checklist: errors block sending, warnings are advice. */
export const Checklist: React.FC<{ issues: Issue[] }> = ({ issues }) => {
  const errors = issues.filter((i) => i.level === 'error');
  const warns = issues.filter((i) => i.level === 'warn');
  if (!issues.length) return <p className="flex items-center gap-2 text-xs text-emerald-300"><CheckCircle2 className="w-4 h-4" /> All checks passed.</p>;
  return (
    <ul className="space-y-1.5" aria-label="Pre-send checklist">
      {[...errors, ...warns].map((i, k) => (
        <li key={k} className={`flex gap-2 text-xs rounded-lg border p-2 ${i.level === 'error' ? 'border-red-500/40 bg-red-500/10 text-red-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-100'}`}>
          {i.level === 'error' ? <XCircle className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span><b>{i.level === 'error' ? 'Fix before sending: ' : 'Advice: '}</b>{i.message}</span>
        </li>
      ))}
    </ul>
  );
};

/**
 * Live preview of a designed email. The HTML is shown in an iframe with `sandbox=""` (no scripts, no same-origin, no
 * forms, no popups) so nothing in the email, and nothing a contact's data could carry, can run or reach the app.
 * `build` produces the message for the chosen look (dark / unresolved fields highlighted).
 */
export const EmailPreview: React.FC<{
  build: (o: { dark: boolean; highlight: boolean }) => Rendered;
  senderName: string;
  /** Shown above the preview, e.g. the "preview as" selector. */
  header?: React.ReactNode;
}> = ({ build, senderName, header }) => {
  const [view, setView] = useState<'email' | 'text' | 'checks'>('email');
  const [mobile, setMobile] = useState(false);
  const [dark, setDark] = useState(false);
  const shown = useMemo(() => build({ dark, highlight: true }), [build, dark]);
  const checks = useMemo(() => build({ dark: false, highlight: false }), [build]);
  const errs = checks.issues.filter((i) => i.level === 'error').length;
  const warns = checks.issues.length - errs;
  const tab = (id: typeof view, label: string, badge?: React.ReactNode) => (
    <button type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={`${btnCls.ghost} ${view === id ? '!bg-cyan-600/30 !border-cyan-500' : ''}`}>{label}{badge}</button>
  );

  return (
    <div className="space-y-2 min-w-0" aria-label="Email preview">
      {header}
      <div className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs min-w-0" aria-label="Inbox row">
        <p className="text-[10px] uppercase tracking-wider font-bold text-slate-500 mb-1">How it looks in an inbox</p>
        <p className="font-bold text-white truncate">{senderName || 'Sender'}</p>
        <p className="font-semibold text-slate-100 truncate">{shown.subject || '(no subject)'}</p>
        <p className="text-slate-400 truncate">{shown.preheader || 'No preview text: the inbox will show the first words of the email.'}</p>
      </div>
      <div className="flex flex-wrap gap-1.5 items-center" role="tablist" aria-label="Preview views">
        {tab('email', 'Email')}
        {tab('text', 'Plain text')}
        {tab('checks', 'Checklist', <span className={`ml-1 px-1.5 rounded-full text-[10px] ${errs ? 'bg-red-600' : warns ? 'bg-amber-600' : 'bg-emerald-600'} text-white`}>{errs || warns || 'OK'}</span>)}
        {view === 'email' && (
          <span className="ml-auto flex gap-1.5">
            <button type="button" aria-pressed={!mobile} aria-label="Desktop width" className={`${btnCls.icon} ${!mobile ? '!border-cyan-500' : ''}`} onClick={() => setMobile(false)}><Monitor className="w-4 h-4" /></button>
            <button type="button" aria-pressed={mobile} aria-label="Mobile width" className={`${btnCls.icon} ${mobile ? '!border-cyan-500' : ''}`} onClick={() => setMobile(true)}><Smartphone className="w-4 h-4" /></button>
            <button type="button" aria-pressed={!dark} aria-label="Light preview" className={`${btnCls.icon} ${!dark ? '!border-cyan-500' : ''}`} onClick={() => setDark(false)}><Sun className="w-4 h-4" /></button>
            <button type="button" aria-pressed={dark} aria-label="Dark preview" className={`${btnCls.icon} ${dark ? '!border-cyan-500' : ''}`} onClick={() => setDark(true)}><Moon className="w-4 h-4" /></button>
          </span>
        )}
      </div>
      {view === 'email' && (
        <div className="rounded-xl border border-slate-700 bg-slate-900 p-2 flex justify-center overflow-hidden">
          <iframe
            title="Email preview"
            sandbox=""
            referrerPolicy="no-referrer"
            srcDoc={shown.html}
            style={{ width: mobile ? 'min(375px, 100%)' : '100%', height: 640, border: 0, background: '#fff', borderRadius: 6 }}
          />
        </div>
      )}
      {view === 'text' && <pre className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200 whitespace-pre-wrap break-words max-h-[640px] overflow-y-auto font-mono">{shown.text}</pre>}
      {view === 'checks' && <Checklist issues={checks.issues} />}
      <p className="text-[11px] text-slate-500">{checks.stats.images} image(s), about {Math.round(checks.stats.htmlBytes / 1024)} KB of HTML. Yellow marks are fields that have no value yet.</p>
    </div>
  );
};
