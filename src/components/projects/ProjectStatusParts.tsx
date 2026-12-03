import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  createDirectProject, updateDirectProject, type DirectProject, type DirectStatus,
} from '../../utils/opportunityProjects';
import {
  STAGE_LABEL, nextStages, saveProjectDates, timeProgress, transitionProjectStage,
  type ProjectMoney, type ProjectStage, type UnifiedProject,
} from '../../utils/projectStatus';
import { formatPesos } from '../../utils/ledgerMoney';

const tone: Record<ProjectStage, string> = {
  BIDDING: 'bg-blue-950 text-blue-300 border-blue-700/60',
  NEGOTIATING: 'bg-violet-950 text-violet-300 border-violet-700/60',
  AWARDED: 'bg-amber-950 text-amber-300 border-amber-700/60',
  ONGOING: 'bg-cyan-950 text-cyan-300 border-cyan-700/60',
  COMPLETED: 'bg-emerald-950 text-emerald-300 border-emerald-700/60',
  CLOSED: 'bg-slate-800 text-slate-300 border-slate-600/60',
  LOST: 'bg-slate-900 text-slate-400 border-slate-700/60',
  CANCELLED: 'bg-rose-950 text-rose-300 border-rose-700/60',
};

export const StageBadge: React.FC<{ stage: ProjectStage }> = ({ stage }) => (
  <span data-testid="stage-badge" className={`px-2 py-0.5 text-[10px] font-bold font-mono uppercase rounded border ${tone[stage]}`}>{STAGE_LABEL[stage]}</span>
);

export const SourceBadge: React.FC<{ source: 'BID' | 'DIRECT' }> = ({ source }) => (
  <span data-testid="source-badge" className={`px-2 py-0.5 text-[10px] font-bold font-mono uppercase rounded border ${source === 'DIRECT' ? 'bg-fuchsia-950 text-fuchsia-300 border-fuchsia-700/60' : 'bg-sky-950 text-sky-300 border-sky-700/60'}`}>
    {source === 'DIRECT' ? 'Direct' : 'Bid'}
  </span>
);

const input = 'w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500';
const lbl = 'block text-xs font-semibold text-slate-300 mb-1';

const parseAmount = (s: string): number => {
  const n = parseFloat(s.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export const FUND_SOURCES = ['Private client funds', 'Owner / company funds', 'Bank loan', 'LGU fund', 'National agency (GAA)', 'Grant / ODA'];

/** Add or edit a project the company did not bid for. */
export const DirectProjectModal: React.FC<{
  tenantId: string;
  actor: { id?: string; name: string };
  existing?: DirectProject;
  onClose(): void;
  onSaved(p: DirectProject): void;
}> = ({ tenantId, actor, existing, onClose, onSaved }) => {
  const [title, setTitle] = useState(existing?.title ?? '');
  const [client, setClient] = useState(existing?.client ?? '');
  const [location, setLocation] = useState(existing?.location ?? '');
  const [amount, setAmount] = useState(existing ? String(existing.contractAmount || '') : '');
  const [awardDate, setAwardDate] = useState(existing?.awardDate ?? '');
  const [ntpDate, setNtpDate] = useState(existing?.ntpDate ?? '');
  const [duration, setDuration] = useState(existing?.durationDays ? String(existing.durationDays) : '');
  const [fundSource, setFundSource] = useState(existing?.fundSource ?? '');
  const [refNo, setRefNo] = useState(existing?.refNo ?? '');
  const [category, setCategory] = useState<DirectProject['category']>(existing?.category ?? 'Infrastructure');
  const [status, setStatus] = useState<DirectStatus>(existing?.status ?? 'NEGOTIATING');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [errors, setErrors] = useState<string[]>([]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const dur = duration.trim() === '' ? 0 : Number(duration);
    const data = {
      title, client, location, contractAmount: parseAmount(amount), awardDate, ntpDate,
      durationDays: dur, fundSource, category, notes, refNo,
    };
    const res = existing
      ? updateDirectProject(tenantId, existing.id, { ...data, refNo: refNo.trim() || existing.refNo }, actor)
      : createDirectProject(tenantId, { ...data, status: awardDate && status === 'NEGOTIATING' ? 'AWARDED' : status }, actor);
    if (!res.ok) { setErrors(res.errors); return; }
    onSaved(res.value);
  };

  return (
    <div className="fixed inset-0 z-100 bg-black/80 flex items-center justify-center p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={existing ? 'Edit direct project' : 'New direct project'}>
      <form onSubmit={submit} className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto shadow-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-white">{existing ? 'Edit direct project' : 'New direct / negotiated project'}</h3>
            <p className="text-xs text-slate-400">A project you did not bid for: you talked with the client and they awarded it to you directly.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        {errors.length > 0 && (
          <ul role="alert" className="text-xs text-rose-300 bg-rose-950/50 border border-rose-800/60 rounded-lg px-3 py-2 list-disc pl-5">
            {errors.map((er) => <li key={er}>{er}</li>)}
          </ul>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="sm:col-span-2"><span className={lbl}>Project title *</span>
            <input autoFocus className={input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Warehouse renovation for ABC Corp" /></label>
          <label><span className={lbl}>Client / owner *</span>
            <input className={input} value={client} onChange={(e) => setClient(e.target.value)} /></label>
          <label><span className={lbl}>Location</span>
            <input className={input} value={location} onChange={(e) => setLocation(e.target.value)} /></label>
          <label><span className={lbl}>Contract amount (₱)</span>
            <input inputMode="decimal" className={`${input} font-mono`} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></label>
          <label><span className={lbl}>Type of work</span>
            <select className={input} value={category} onChange={(e) => setCategory(e.target.value as DirectProject['category'])}>
              <option>Infrastructure</option><option>Goods</option><option>Consulting</option><option>Services</option>
            </select></label>
          <label><span className={lbl}>Contract / award date</span>
            <input type="date" className={input} value={awardDate} onChange={(e) => setAwardDate(e.target.value)} /></label>
          <label><span className={lbl}>Notice to proceed (NTP) date</span>
            <input type="date" className={input} value={ntpDate} onChange={(e) => setNtpDate(e.target.value)} /></label>
          <label><span className={lbl}>Duration (calendar days)</span>
            <input inputMode="numeric" className={`${input} font-mono`} value={duration} onChange={(e) => setDuration(e.target.value.replace(/[^0-9]/g, ''))} /></label>
          <label><span className={lbl}>Source of funds</span>
            <input list="direct-fund-sources" className={input} value={fundSource} onChange={(e) => setFundSource(e.target.value)} />
            <datalist id="direct-fund-sources">{FUND_SOURCES.map((f) => <option key={f} value={f} />)}</datalist></label>
          <label><span className={lbl}>Reference no. (optional)</span>
            <input className={`${input} font-mono`} value={refNo} onChange={(e) => setRefNo(e.target.value)} placeholder="Auto: DIR-2026-001" /></label>
          {!existing && (
            <label><span className={lbl}>Starting status</span>
              <select className={input} value={status} onChange={(e) => setStatus(e.target.value as DirectStatus)}>
                <option value="NEGOTIATING">Negotiating</option><option value="AWARDED">Awarded</option><option value="ONGOING">Ongoing</option>
              </select></label>
          )}
          <label className="sm:col-span-2"><span className={lbl}>Notes</span>
            <textarea rows={2} className={input} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        </div>
        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button type="button" onClick={onClose} className="px-4 py-2 text-xs text-slate-300 bg-slate-800 border border-slate-700 rounded-xl cursor-pointer">Cancel</button>
          <button type="submit" className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl cursor-pointer">{existing ? 'Save changes' : 'Add project'}</button>
        </div>
      </form>
    </div>
  );
};

const FLOW: Record<'BID' | 'DIRECT', ProjectStage[]> = {
  BID: ['BIDDING', 'AWARDED', 'ONGOING', 'COMPLETED', 'CLOSED'],
  DIRECT: ['NEGOTIATING', 'AWARDED', 'ONGOING', 'COMPLETED', 'CLOSED'],
};

/** Status stepper, confirmed status changes (audited), contract dates, time and collection progress. */
export const StatusPanel: React.FC<{
  tenantId: string;
  project: UnifiedProject;
  money: ProjectMoney;
  actor: { id?: string; name: string };
  onChanged(): void;
}> = ({ tenantId, project, money, actor, onChanged }) => {
  const [pending, setPending] = useState<ProjectStage | null>(null);
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<string[]>([]);
  const [award, setAward] = useState(project.awardDate);
  const [ntp, setNtp] = useState(project.ntpDate);
  const [dur, setDur] = useState(project.durationDays ? String(project.durationDays) : '');

  useEffect(() => {
    setPending(null); setReason(''); setMsg([]);
    setAward(project.awardDate); setNtp(project.ntpDate); setDur(project.durationDays ? String(project.durationDays) : '');
  }, [project.id, project.awardDate, project.ntpDate, project.durationDays, project.stage]);

  const flow = FLOW[project.source];
  const idx = flow.indexOf(project.stage);
  const next = nextStages(project);
  const time = timeProgress(project);
  const contractCents = Math.round(project.contractAmount * 100);
  const collectedPct = contractCents > 0 ? Math.min(100, Math.round((money.incomeCents / contractCents) * 100)) : 0;
  const executing = project.stage === 'AWARDED' || project.stage === 'ONGOING' || project.stage === 'COMPLETED' || project.stage === 'CLOSED';

  const confirm = () => {
    if (!pending) return;
    const r = transitionProjectStage(tenantId, project, pending, actor, reason.trim() || undefined);
    if (!r.ok) { setMsg(r.errors); return; }
    setPending(null); setReason(''); setMsg([]); onChanged();
  };
  const saveDates = () => {
    const d = dur.trim() === '' ? 0 : Number(dur);
    const r = saveProjectDates(tenantId, project, { awardDate: award, ntpDate: ntp, durationDays: d }, actor);
    if (!r.ok) { setMsg(r.errors); return; }
    setMsg([]); onChanged();
  };

  return (
    <section aria-label="Project status" className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 space-y-3" data-testid="status-panel">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-300">Project status</h3>
        <StageBadge stage={project.stage} />
      </div>
      <ol className="flex flex-wrap items-center gap-1 text-[11px] font-semibold">
        {flow.map((st, i) => (
          <li key={st} className={`px-2.5 py-1 rounded-lg border ${st === project.stage ? tone[st] : idx >= 0 && i < idx ? 'bg-slate-900 text-emerald-400 border-slate-700' : 'bg-slate-950 text-slate-500 border-slate-800'}`}>
            {idx >= 0 && i < idx ? '✓ ' : ''}{STAGE_LABEL[st]}
          </li>
        ))}
        {(project.stage === 'LOST' || project.stage === 'CANCELLED') && <li className={`px-2.5 py-1 rounded-lg border ${tone[project.stage]}`}>{STAGE_LABEL[project.stage]}</li>}
      </ol>

      {next.length > 0 && !pending && (
        <div className="flex flex-wrap gap-2">
          {next.map((st) => (
            <button key={st} type="button" onClick={() => { setPending(st); setMsg([]); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${st === 'CANCELLED' ? 'bg-rose-950/40 text-rose-300 border-rose-800/60 hover:bg-rose-900/50' : 'bg-blue-600 text-white border-blue-500 hover:bg-blue-500'}`}>
              {st === 'CANCELLED' ? 'Cancel project' : `Move to ${STAGE_LABEL[st]}`}
            </button>
          ))}
        </div>
      )}
      {project.source === 'BID' && (project.stage === 'BIDDING' || project.stage === 'LOST') && (
        <p className="text-[11px] text-slate-500">The bid result (win / lose / disqualified) is confirmed in the Win DOCs tab. After a win, the project moves on from here.</p>
      )}
      {pending && (
        <div role="alertdialog" aria-label="Confirm status change" className="rounded-lg border border-amber-700/60 bg-amber-950/30 p-3 space-y-2">
          <p className="text-xs text-amber-100">Change status of <strong>{project.refNo}</strong> from <strong>{STAGE_LABEL[project.stage]}</strong> to <strong>{STAGE_LABEL[pending]}</strong>? This is recorded in the audit trail.</p>
          <input className={input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason / note (optional)" aria-label="Reason" />
          <div className="flex gap-2">
            <button type="button" onClick={confirm} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-600 text-slate-950 hover:bg-amber-500 cursor-pointer">Confirm</button>
            <button type="button" onClick={() => setPending(null)} className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 border border-slate-700 cursor-pointer">Keep {STAGE_LABEL[project.stage]}</button>
          </div>
        </div>
      )}
      {msg.length > 0 && <p role="alert" className="text-xs text-rose-300">{msg.join(' ')}</p>}

      {(executing || project.source === 'DIRECT') && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
          <label className="text-[10px] font-mono uppercase text-slate-400">Award date
            <input type="date" className={`${input} mt-1 normal-case`} value={award} onChange={(e) => setAward(e.target.value)} /></label>
          <label className="text-[10px] font-mono uppercase text-slate-400">NTP date
            <input type="date" className={`${input} mt-1 normal-case`} value={ntp} onChange={(e) => setNtp(e.target.value)} /></label>
          <label className="text-[10px] font-mono uppercase text-slate-400">Duration (days)
            <input inputMode="numeric" className={`${input} mt-1 font-mono`} value={dur} onChange={(e) => setDur(e.target.value.replace(/[^0-9]/g, ''))} /></label>
          <button type="button" onClick={saveDates} className="px-3 py-2 rounded-lg text-xs font-bold bg-slate-800 text-slate-200 border border-slate-700 hover:bg-slate-700 cursor-pointer">Save dates</button>
        </div>
      )}

      {executing && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] font-mono text-slate-400">
          <div>
            <div className="flex justify-between mb-1"><span>Contract time</span><span className="text-slate-200">{time ? `${time.pct}% · ends ${time.endDate} · ${time.daysLeft >= 0 ? `${time.daysLeft} days left` : `${-time.daysLeft} days over`}` : 'set NTP date + duration'}</span></div>
            <div className="h-1.5 rounded-full bg-slate-900 border border-slate-800 overflow-hidden"><div className={`h-full ${time && time.daysLeft < 0 && project.stage === 'ONGOING' ? 'bg-rose-500' : 'bg-cyan-500'}`} style={{ width: `${time?.pct ?? 0}%` }} /></div>
          </div>
          <div>
            <div className="flex justify-between mb-1"><span>Collected (from Income &amp; Expenses)</span><span className="text-slate-200">{formatPesos(money.incomeCents)} · {collectedPct}%</span></div>
            <div className="h-1.5 rounded-full bg-slate-900 border border-slate-800 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${collectedPct}%` }} /></div>
          </div>
        </div>
      )}
    </section>
  );
};
