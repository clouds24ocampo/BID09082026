import React, { useState } from 'react';
import { Bot, CalendarPlus, Plus, Trash2, Upload } from 'lucide-react';
import { LANGUAGE_LABEL, jamaiOnline, type AiConfig, type Playbook, type ReplyLanguage } from '../../utils/crmAi';
import { parseIcsBusy, toManilaIso, parseIso, type BusyItem } from '../../utils/crmMeet';
import { getDevice, getPlaybook, saveDevice, savePlaybook } from '../../utils/crmMailStore';
import type { CrmCtx } from './crmData';
import { Errors, Field, Notice, btnCls, cardCls, inputCls } from './crmUi';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const minutes = (s: string) => { const [h, m] = s.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
/** datetime-local value (Manila wall clock) <-> ISO with +08:00 */
const fromLocalInput = (v: string) => (v ? `${v}:00+08:00` : '');

export const PlaybookPanel: React.FC<{ ctx: CrmCtx }> = ({ ctx }) => {
  const { tenantId, actor } = ctx;
  const [p, setP] = useState<Playbook>(() => getPlaybook(tenantId));
  const [ai, setAi] = useState<AiConfig>(() => getDevice(tenantId).ai);
  const [msg, setMsg] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState({ start: '', end: '', label: '' });
  const set = <K extends keyof Playbook>(k: K, v: Playbook[K]) => { setP({ ...p, [k]: v }); setMsg(''); };

  const save = () => {
    const e1 = savePlaybook(tenantId, p, actor);
    const dev = getDevice(tenantId);
    const e2 = saveDevice(tenantId, { ...dev, ai });
    setErrors([e1, e2].filter((x): x is string => !!x));
    setMsg(e1 || e2 ? '' : 'Saved.');
  };
  const addBusy = () => {
    const s = fromLocalInput(busy.start);
    const e = fromLocalInput(busy.end);
    if (!s || !e || parseIso(e) <= parseIso(s)) { setErrors(['Enter a start and a later end time for the busy period.']); return; }
    setErrors([]);
    set('busy', [...p.busy, { start: s, end: e, label: busy.label.trim() || 'Busy' }]);
    setBusy({ start: '', end: '', label: '' });
  };
  const importIcs = async (f: File | undefined) => {
    if (!f) return;
    const items: BusyItem[] = parseIcsBusy(await f.text());
    const now = Date.now();
    const fresh = items.filter((i) => parseIso(i.end) > now).slice(0, 300);
    set('busy', [...p.busy, ...fresh]);
    setMsg(`Imported ${fresh.length} upcoming busy periods from the calendar file (${items.length - fresh.length} past ones skipped). Press Save.`);
  };
  const testAi = async () => {
    setMsg('Checking J.A.M.A.I...');
    setMsg((await jamaiOnline()) ? 'J.A.M.A.I (local) is running.' : 'J.A.M.A.I did not answer at http://127.0.0.1:8000. Start it, or turn on the Ollama fallback below.');
  };

  return (
    <div className="space-y-4">
      <Notice>The AI only writes <b>drafts</b>. Every email waits in "Needs approval" until you read it and press Send. The AI cannot send, delete or change anything, and it treats incoming email as untrusted text.</Notice>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="What the AI should say">
        <h3 className="text-sm font-black text-white flex items-center gap-2"><Bot className="w-4 h-4 text-cyan-400" /> Reply playbook</h3>
        <Field label="Company introduction" hint="Two or three sentences about who you are."><textarea rows={3} className={inputCls} value={p.companyIntro} onChange={(e) => set('companyIntro', e.target.value)} /></Field>
        <Field label="Services and what you supply"><textarea rows={3} className={inputCls} value={p.services} onChange={(e) => set('services', e.target.value)} /></Field>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Tone"><input className={inputCls} value={p.tone} onChange={(e) => set('tone', e.target.value)} /></Field>
          <Field label="Language"><select className={inputCls} value={p.language} onChange={(e) => set('language', e.target.value as ReplyLanguage)}>{(Object.keys(LANGUAGE_LABEL) as ReplyLanguage[]).map((l) => <option key={l} value={l}>{LANGUAGE_LABEL[l]}</option>)}</select></Field>
        </div>
        <Field label="Email signature" hint="Added to the bottom of new drafts."><textarea rows={3} className={inputCls} value={p.signature} onChange={(e) => set('signature', e.target.value)} /></Field>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-300">Approved answers (FAQs). The AI may use only these facts.</legend>
          {p.faqs.map((f, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
              <Field label={`Question ${i + 1}`}><input className={inputCls} value={f.q} onChange={(e) => set('faqs', p.faqs.map((x, k) => (k === i ? { ...x, q: e.target.value } : x)))} /></Field>
              <Field label="Answer"><input className={inputCls} value={f.a} onChange={(e) => set('faqs', p.faqs.map((x, k) => (k === i ? { ...x, a: e.target.value } : x)))} /></Field>
              <button className={btnCls.icon} aria-label={`Remove question ${i + 1}`} onClick={() => set('faqs', p.faqs.filter((_, k) => k !== i))}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <button className={btnCls.ghost} onClick={() => set('faqs', [...p.faqs, { q: '', a: '' }])}><Plus className="w-4 h-4" /> Add a question</button>
        </fieldset>
        <Field label="Never do (extra rules)" hint="Always built in: never promise prices, discounts, delivery dates or legal terms, never invent facts; pricing, contracts and complaints are handed to you.">
          <textarea rows={2} className={inputCls} value={p.never} onChange={(e) => set('never', e.target.value)} placeholder="e.g. Never mention competitors." />
        </Field>
      </section>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="Meeting rules">
        <h3 className="text-sm font-black text-white flex items-center gap-2"><CalendarPlus className="w-4 h-4 text-cyan-400" /> Meeting rules (Asia/Manila time)</h3>
        <div className="flex flex-wrap gap-3" role="group" aria-label="Meeting days">
          {DAYS.map((d, i) => (
            <label key={d} className="flex items-center gap-1.5 text-xs text-slate-200"><input type="checkbox" checked={p.meeting.days.includes(i + 1)} onChange={(e) => set('meeting', { ...p.meeting, days: e.target.checked ? [...p.meeting.days, i + 1].sort() : p.meeting.days.filter((x) => x !== i + 1) })} />{d}</label>
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="From"><input type="time" className={inputCls} value={hhmm(p.meeting.startMin)} onChange={(e) => set('meeting', { ...p.meeting, startMin: minutes(e.target.value) })} /></Field>
          <Field label="Until"><input type="time" className={inputCls} value={hhmm(p.meeting.endMin)} onChange={(e) => set('meeting', { ...p.meeting, endMin: minutes(e.target.value) })} /></Field>
          <Field label="Length (minutes)"><input inputMode="numeric" className={inputCls} value={p.meeting.durationMin} onChange={(e) => set('meeting', { ...p.meeting, durationMin: Math.max(10, Number(e.target.value) || 30) })} /></Field>
          <Field label="Gap between meetings (min)"><input inputMode="numeric" className={inputCls} value={p.meeting.bufferMin} onChange={(e) => set('meeting', { ...p.meeting, bufferMin: Math.max(0, Number(e.target.value) || 0) })} /></Field>
        </div>
        <Field label="Meeting link (Zoom, Google Meet, Teams ...)"><input className={inputCls} value={p.meeting.link} onChange={(e) => set('meeting', { ...p.meeting, link: e.target.value })} placeholder="https://..." /></Field>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-300">Busy periods ({p.busy.length}). Suggested times avoid these.</legend>
          <div className="grid sm:grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
            <Field label="Busy from"><input type="datetime-local" className={inputCls} value={busy.start} onChange={(e) => setBusy({ ...busy, start: e.target.value })} /></Field>
            <Field label="Busy until"><input type="datetime-local" className={inputCls} value={busy.end} onChange={(e) => setBusy({ ...busy, end: e.target.value })} /></Field>
            <Field label="Label"><input className={inputCls} value={busy.label} onChange={(e) => setBusy({ ...busy, label: e.target.value })} /></Field>
            <button className={btnCls.ghost} onClick={addBusy}><Plus className="w-4 h-4" /> Add</button>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300"><Upload className="w-4 h-4" /> Import an .ics calendar file
            <input type="file" accept=".ics,text/calendar" aria-label="Calendar file" className="text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-2 file:text-xs file:font-bold file:text-slate-200" onChange={(e) => importIcs(e.target.files?.[0])} />
          </label>
          <ul className="space-y-1 max-h-40 overflow-y-auto">
            {p.busy.map((b, i) => (
              <li key={i} className="flex items-center gap-2 text-[11px] text-slate-300"><span className="flex-1 min-w-0 break-words">{b.label}: {toManilaIso(parseIso(b.start)).replace('T', ' ').slice(0, 16)} to {toManilaIso(parseIso(b.end)).replace('T', ' ').slice(0, 16)}</span>
                <button className={btnCls.icon} aria-label={`Remove busy period ${i + 1}`} onClick={() => set('busy', p.busy.filter((_, k) => k !== i))}><Trash2 className="w-4 h-4" /></button></li>
            ))}
          </ul>
        </fieldset>
      </section>

      <section className={`${cardCls} p-3 space-y-3`} aria-label="AI settings">
        <h3 className="text-sm font-black text-white">AI: J.A.M.A.I (local)</h3>
        <p className="text-xs text-slate-400">Drafts are written by J.A.M.A.I running on this computer (http://127.0.0.1:8000). Nothing is sent to the internet. A big model on a CPU can take a few minutes for one draft.</p>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Model name"><input className={inputCls} value={ai.model} onChange={(e) => setAi({ ...ai, model: e.target.value })} /></Field>
          <Field label="Access token (only if J.A.M.A.I asks for one)"><input type="password" autoComplete="off" className={inputCls} value={ai.token} onChange={(e) => setAi({ ...ai, token: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-200"><input type="checkbox" checked={ai.fallbackToOllama} onChange={(e) => setAi({ ...ai, fallbackToOllama: e.target.checked })} /> If J.A.M.A.I is not running, try Ollama instead</label>
        {ai.fallbackToOllama && <Field label="Ollama address"><input className={inputCls} value={ai.ollamaUrl} onChange={(e) => setAi({ ...ai, ollamaUrl: e.target.value })} /></Field>}
        <button className={btnCls.ghost} onClick={testAi}>Test J.A.M.A.I</button>
      </section>

      <Errors errors={errors} />
      <div className="flex items-center gap-3"><button className={btnCls.primary} onClick={save}>Save playbook and AI settings</button>{msg && <span role="status" className="text-xs text-emerald-300">{msg}</span>}</div>
    </div>
  );
};
