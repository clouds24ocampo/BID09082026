import React, { useEffect, useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import { autoFitPageChunks, calculateRowHeight } from '../../../utils/autoFitEngine';
import { legalPagesToPdfDataUrl } from '../../../utils/legalPagesPdf';
import { readFormState, scopeSlug, swaTotals } from '../../../utils/paymentFormData';
import { buildCurve, latestSlippage, plannedFromActivities, polyline, r2, ScheduleActivity } from '../../../utils/sCurve';
import { ContractAmountField, Field, FormModalFrame, FormShell, INPUT_CLS, LegalPage, OverrideNote, Panel, PaymentFormProps, peso, useContractAmount, useLegalPdfActions } from './paymentFormShell';

const ROOT_ID = 'scurve-print-root';

interface SCurveState {
  mode: 'pert' | 'manual';
  periodKind: 'week' | 'month';
  periods: number;
  manualPlanned: (number | null)[];
  actual: (number | null)[];
  preparedBy: string; preparedPos: string; preparedDate: string;
  approvedBy: string; approvedPos: string; approvedDate: string;
  amountOverride?: number | null;
}

interface PertSaved { activities?: (ScheduleActivity & { actCode?: string; description?: string; durationDays?: number })[]; contractDuration?: number; projectKind?: string }

const storageKey = (tenantId: string, ref: string) => `bidocs_scurve_${tenantId || 'default'}_${scopeSlug(ref)}`;
const readPert = (tenantId: string, ref: string): PertSaved | null => {
  try {
    const raw = localStorage.getItem(`bidocs_pert_${tenantId || 'default'}_${scopeSlug(ref)}`);
    const p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : null;
  } catch { return null; }
};
const readSaved = (tenantId: string, ref: string): Partial<SCurveState> | null => {
  try {
    const raw = localStorage.getItem(storageKey(tenantId, ref));
    const p = raw ? JSON.parse(raw) : null;
    return p && typeof p === 'object' ? p : null;
  } catch { return null; }
};

const W = 640;
const H = 190;

/** The S-curve chart as inline SVG (grid, planned line, actual line, legend). */
export const SCurveChart: React.FC<{ planned: (number | null)[]; actual: (number | null)[]; labels: string[] }> = ({ planned, actual, labels }) => {
  const step = Math.max(1, Math.ceil(labels.length / 13));
  return (
    <svg viewBox={`0 0 ${W + 70} ${H + 62}`} width="100%" role="img" aria-label="S-curve: cumulative planned versus actual accomplishment" data-testid="scurve-chart">
      <g transform="translate(48,12)">
        {[0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((p) => (
          <g key={p}>
            <line x1={0} x2={W} y1={H - (p / 100) * H} y2={H - (p / 100) * H} stroke="#cbd5e1" strokeWidth={p % 50 === 0 ? 0.8 : 0.4} />
            <text x={-6} y={H - (p / 100) * H + 3} fontSize={9} textAnchor="end" fill="#475569">{p}%</text>
          </g>
        ))}
        <rect x={0} y={0} width={W} height={H} fill="none" stroke="#0f172a" strokeWidth={1} />
        {labels.map((l, i) => (i % step === 0 || i === labels.length - 1) && (
          <text key={i} x={labels.length <= 1 ? 0 : (i / (labels.length - 1)) * W} y={H + 13} fontSize={8} textAnchor="middle" fill="#475569">{l}</text>
        ))}
        <polyline fill="none" stroke="#1d4ed8" strokeWidth={2} points={polyline(planned, W, H)} />
        <polyline fill="none" stroke="#dc2626" strokeWidth={2} strokeDasharray="5 3" points={polyline(actual, W, H)} />
        {actual.map((v, i) => v === null ? null : (
          <circle key={i} cx={actual.length <= 1 ? 0 : (i / (actual.length - 1)) * W} cy={H - (Math.min(100, Math.max(0, v)) / 100) * H} r={2.4} fill="#dc2626" />
        ))}
        <g transform={`translate(8,${H + 30})`} fontSize={9} fill="#0f172a">
          <line x1={0} x2={22} y1={-3} y2={-3} stroke="#1d4ed8" strokeWidth={2} /><text x={27} y={0}>Planned (cumulative %)</text>
          <line x1={170} x2={192} y1={-3} y2={-3} stroke="#dc2626" strokeWidth={2} strokeDasharray="5 3" /><text x={197} y={0}>Actual (cumulative %)</text>
        </g>
      </g>
    </svg>
  );
};

export const SCurveModalContent: React.FC<PaymentFormProps> = ({
  tenant, activeProjectRefNo = '', activeProjectTitle = '', activeProcuringEntity = '', contractAmount = 0, onSaveAndComplete, onClose,
}) => {
  const tenantId = tenant?.id || 'default';
  const pert = useMemo(() => readPert(tenantId, activeProjectRefNo), [tenantId, activeProjectRefNo]);
  const sote = useMemo(() => readFormState<any>('sote', tenantId, activeProjectRefNo), [tenantId, activeProjectRefNo]);
  const acts = (pert?.activities || []).filter((a) => a && typeof a === 'object');
  const days = Number(pert?.contractDuration) || Number(sote?.originalDurationDays) || 180;

  const [state, setState] = useState<SCurveState>(() => {
    const s = readSaved(tenantId, activeProjectRefNo);
    const periodKind = s?.periodKind || 'week';
    return {
      mode: s?.mode || (acts.length > 0 ? 'pert' : 'manual'),
      periodKind,
      periods: s?.periods || Math.max(1, Math.ceil(days / (periodKind === 'week' ? 7 : 30))),
      manualPlanned: Array.isArray(s?.manualPlanned) ? s!.manualPlanned! : [],
      actual: Array.isArray(s?.actual) ? s!.actual! : [],
      preparedBy: s?.preparedBy ?? tenant?.authorizedSignatory?.name ?? '',
      preparedPos: s?.preparedPos ?? tenant?.authorizedSignatory?.title ?? 'Project Engineer / Planning Engineer',
      preparedDate: s?.preparedDate ?? '',
      approvedBy: s?.approvedBy ?? '',
      approvedPos: s?.approvedPos ?? 'Head of Procuring Entity / Authorized Representative',
      approvedDate: s?.approvedDate ?? '',
      amountOverride: s?.amountOverride ?? null,
    };
  });
  const savedRaw = useMemo(() => readSaved(tenantId, activeProjectRefNo), []); // eslint-disable-line react-hooks/exhaustive-deps
  const amt = useContractAmount(tenantId, activeProjectRefNo, contractAmount, { override: savedRaw?.amountOverride });
  const set = <K extends keyof SCurveState>(k: K, v: SCurveState[K]) => setState((s) => ({ ...s, [k]: v }));

  const periodDays = state.periodKind === 'week' ? 7 : 30;
  const unit = state.periodKind === 'week' ? 'Week' : 'Month';
  const usePert = state.mode === 'pert' && acts.length > 0;
  const plannedPer = useMemo(
    () => (usePert ? plannedFromActivities(acts as ScheduleActivity[], state.periods, periodDays) : Array.from({ length: state.periods }, (_, i) => Number(state.manualPlanned[i]) || 0)),
    [usePert, acts, state.periods, periodDays, state.manualPlanned],
  );
  const curve = useMemo(
    () => buildCurve(plannedPer.map((p, i) => ({ label: `${unit.slice(0, 1)}${i + 1}`, planned: p, actual: state.actual[i] === undefined ? null : state.actual[i] }))),
    [plannedPer, state.actual, unit],
  );
  const slip = latestSlippage(curve);
  const plannedEnd = curve.length ? curve[curve.length - 1].plannedCum : 0;

  const persist = () => {
    try { localStorage.setItem(storageKey(tenantId, activeProjectRefNo), JSON.stringify({ ...state, amountOverride: amt.override, contractAmount: amt.amount })); } catch (e) { console.error('[SCURVE] Save state error:', e); }
  };
  useEffect(persist, [state, amt.override, amt.amount]); // eslint-disable-line react-hooks/exhaustive-deps

  const chunks = autoFitPageChunks(curve, (r) => calculateRowHeight(r.label, 20, 14, 8, 22), {
    orientation: 'portrait', headerHeightPx: 545, footerHeightPx: 200 + Math.min(acts.length, 12) * 18, continuationTheadHeightPx: 30, runningFooterPx: 30, strategy: 'greedy',
  });
  const totalPages = chunks.length;

  const gen = useLegalPdfActions(
    ROOT_ID, `S_Curve_${activeProjectRefNo || 'Project'}`, legalPagesToPdfDataUrl, persist,
    (dataUrl) => onSaveAndComplete?.(dataUrl, 'S-Curve (Planned vs Actual)', activeProjectRefNo, activeProjectTitle), onClose,
  );

  const fillLastFromSwa = () => {
    const pct = swaTotals(readFormState('swa', tenantId, activeProjectRefNo)).physicalPercent;
    if (!(pct > 0)) return;
    // Put the SWA to-date accomplishment on the first period that has no actual yet, as that period's increment.
    setState((s) => {
      const actual = [...s.actual];
      while (actual.length < s.periods) actual.push(null);
      const idx = actual.findIndex((v) => v === null);
      const at = idx === -1 ? s.periods - 1 : idx;
      const before = actual.slice(0, at).reduce<number>((a, v) => a + (Number(v) || 0), 0);
      actual[at] = r2(Math.max(0, pct - before));
      return { ...s, actual };
    });
  };

  const controls = (
    <>
      <Panel title="Contract">
        <ContractAmountField amt={amt} />
      </Panel>
      <Panel title="Planned curve">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Source of the plan">
            <select className={INPUT_CLS} value={state.mode} onChange={(e) => set('mode', e.target.value as SCurveState['mode'])}>
              <option value="pert" disabled={acts.length === 0}>PERT/CPM schedule{acts.length === 0 ? ' (none saved)' : ''}</option>
              <option value="manual">Typed in</option>
            </select>
          </Field>
          <Field label="Period">
            <select className={INPUT_CLS} value={state.periodKind} onChange={(e) => { const k = e.target.value as SCurveState['periodKind']; setState((s) => ({ ...s, periodKind: k, periods: Math.max(1, Math.ceil(days / (k === 'week' ? 7 : 30))) })); }}>
              <option value="week">Weekly</option><option value="month">Monthly</option>
            </select>
          </Field>
        </div>
        <Field label={`Number of periods (contract time ${days} calendar days)`}>
          <input className={INPUT_CLS} type="number" min={1} max={120} value={state.periods} onChange={(e) => set('periods', Math.min(120, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
        </Field>
        {state.mode === 'pert' && acts.length === 0 && <p className="text-[10px] text-amber-300">Save the PERT/CPM form first, or switch to typed-in planned values.</p>}
        {usePert && <p className="text-[10px] text-emerald-300" data-testid="scurve-pert-badge">Planned values come from the saved PERT/CPM schedule ({acts.length} activities, weights scaled to 100%).</p>}
      </Panel>
      <Panel title={`Per-${unit.toLowerCase()} accomplishment (%)`}>
        <div className="grid grid-cols-[60px_1fr_1fr] gap-1.5 text-[10px] text-slate-400 uppercase"><span>{unit}</span><span>Planned</span><span>Actual</span></div>
        <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
          {curve.map((r, i) => (
            <div key={i} className="grid grid-cols-[60px_1fr_1fr] gap-1.5 items-center">
              <span className="text-xs font-mono text-slate-300">{r.label}</span>
              <input className={INPUT_CLS + ' mt-0 font-mono'} type="number" min={0} step="0.01" aria-label={`Planned ${r.label}`} disabled={usePert}
                value={usePert ? r.planned : state.manualPlanned[i] ?? ''}
                onChange={(e) => setState((s) => { const m = [...s.manualPlanned]; while (m.length < s.periods) m.push(null); m[i] = e.target.value === '' ? null : Number(e.target.value); return { ...s, manualPlanned: m }; })} />
              <input className={INPUT_CLS + ' mt-0 font-mono'} type="number" min={0} step="0.01" aria-label={`Actual ${r.label}`}
                value={state.actual[i] ?? ''}
                onChange={(e) => setState((s) => { const a = [...s.actual]; while (a.length < s.periods) a.push(null); a[i] = e.target.value === '' ? null : Number(e.target.value); return { ...s, actual: a }; })} />
            </div>
          ))}
        </div>
        <button type="button" onClick={fillLastFromSwa} className="text-[11px] text-blue-400 hover:text-blue-300 cursor-pointer text-left">Use the Statement of Work Accomplished (to-date %) for the next unreported period</button>
        {Math.abs(plannedEnd - 100) > 0.05 && <p className="text-[10px] text-amber-300">The planned curve ends at {plannedEnd.toFixed(2)}%; it should reach 100%.</p>}
      </Panel>
      <Panel title="Signatories">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Prepared by"><input className={INPUT_CLS} value={state.preparedBy} onChange={(e) => set('preparedBy', e.target.value)} /></Field>
          <Field label="Position"><input className={INPUT_CLS} value={state.preparedPos} onChange={(e) => set('preparedPos', e.target.value)} /></Field>
          <Field label="Approved by"><input className={INPUT_CLS} value={state.approvedBy} onChange={(e) => set('approvedBy', e.target.value)} /></Field>
          <Field label="Position"><input className={INPUT_CLS} value={state.approvedPos} onChange={(e) => set('approvedPos', e.target.value)} /></Field>
        </div>
      </Panel>
    </>
  );

  return (
    <FormShell
      title="S-Curve (Planned vs Actual)"
      subtitle="Cumulative accomplishment by period, from the PERT/CPM schedule or typed in • Philippine Legal (8.5&quot; x 13&quot;)"
      icon={<TrendingUp className="w-5 h-5" />}
      isSaving={gen.isSaving} onDownload={gen.download} onSave={gen.save} onClose={onClose} controls={controls}
    >
      <div id={ROOT_ID}>
        {chunks.map((rows, idx) => {
          const first = idx === 0;
          const last = idx === chunks.length - 1;
          return (
            <LegalPage key={idx} page={idx + 1} pages={totalPages}>
              {first && (
                <div className="mb-3">
                  <div className="text-center">
                    <p className="text-[11px] tracking-wide">REPUBLIC OF THE PHILIPPINES</p>
                    <p className="font-bold uppercase">{activeProcuringEntity || 'Procuring Entity'}</p>
                    <h1 className="text-base font-black tracking-wider uppercase mt-2 border-b-2 border-slate-900 pb-2">S-Curve: Cumulative Planned vs Actual Accomplishment</h1>
                  </div>
                  <table className="w-full text-[11px] mt-2">
                    <tbody>
                      <tr><td className="py-0.5 w-32 text-slate-500">Project</td><td className="font-semibold">{activeProjectTitle}</td></tr>
                      <tr><td className="py-0.5 text-slate-500">Contract / Ref No.</td><td className="font-mono">{activeProjectRefNo}</td></tr>
                      <tr><td className="py-0.5 text-slate-500">Contractor</td><td>{tenant?.companyName}</td></tr>
                      <tr><td className="py-0.5 text-slate-500">Contract amount</td><td className="font-mono">{amt.amount ? peso(amt.amount) : '—'}{amt.overridden ? '*' : ''}</td></tr>
                      <tr><td className="py-0.5 text-slate-500">Contract time</td><td>{days} calendar days, reported {state.periodKind === 'week' ? 'weekly' : 'monthly'}</td></tr>
                      <tr><td className="py-0.5 text-slate-500">Status</td><td>{slip ? `${slip.slippage >= 0 ? '+' : ''}${slip.slippage.toFixed(2)}% ${slip.slippage >= 0 ? '(ahead of plan)' : '(behind plan)'} as of ${slip.period}` : 'No actual accomplishment reported yet'}</td></tr>
                    </tbody>
                  </table>
                  <OverrideNote amt={amt} />
                  <div className="mt-2 border border-slate-300 p-1">
                    <SCurveChart planned={curve.map((r) => r.plannedCum)} actual={curve.map((r) => r.actualCum)} labels={curve.map((r) => r.label)} />
                  </div>
                </div>
              )}
              <table className="w-full text-[10.5px] border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-right">
                    <th className="p-1 border border-slate-300 text-left w-16">{unit}</th>
                    <th className="p-1 border border-slate-300">Planned %</th>
                    <th className="p-1 border border-slate-300">Cum. planned %</th>
                    <th className="p-1 border border-slate-300">Actual %</th>
                    <th className="p-1 border border-slate-300">Cum. actual %</th>
                    <th className="p-1 border border-slate-300">Variance</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.label} className="text-right font-mono">
                      <td className="p-1 border border-slate-300 text-left font-sans">{r.label}</td>
                      <td className="p-1 border border-slate-300">{r.planned.toFixed(2)}</td>
                      <td className="p-1 border border-slate-300">{r.plannedCum.toFixed(2)}</td>
                      <td className="p-1 border border-slate-300">{r.actual === null ? '' : r.actual.toFixed(2)}</td>
                      <td className="p-1 border border-slate-300">{r.actualCum === null ? '' : r.actualCum.toFixed(2)}</td>
                      <td className={`p-1 border border-slate-300 ${r.variance !== null && r.variance < 0 ? 'text-red-700' : ''}`}>{r.variance === null ? '' : `${r.variance > 0 ? '+' : ''}${r.variance.toFixed(2)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {last && (
                <div className="mt-4">
                  {usePert && (
                    <table className="w-full text-[10px] border border-slate-300" data-testid="scurve-weights">
                      <thead><tr className="bg-slate-100 text-left"><th className="p-1 border border-slate-300 w-10">Code</th><th className="p-1 border border-slate-300">Activity</th><th className="p-1 border border-slate-300 w-24 text-right">Days (ES-EF)</th><th className="p-1 border border-slate-300 w-16 text-right">Weight %</th></tr></thead>
                      <tbody>
                        {acts.slice(0, 12).map((a, i) => (
                          <tr key={i}><td className="p-1 border border-slate-300">{a.actCode}</td><td className="p-1 border border-slate-300">{a.description}</td><td className="p-1 border border-slate-300 text-right font-mono">{a.earlyStart}-{a.earlyFinish}</td><td className="p-1 border border-slate-300 text-right font-mono">{Number(a.weightPercent || 0).toFixed(2)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  <div className="grid grid-cols-2 gap-10 mt-4 text-center text-[11px]">
                    {[['Prepared by', state.preparedBy, state.preparedPos, state.preparedDate], ['Approved by', state.approvedBy, state.approvedPos, state.approvedDate]].map(([role, name, pos, date]) => (
                      <div key={role}>
                        <p className="text-slate-500 mb-6 text-left">{role}:</p>
                        <p className="border-t border-slate-900 pt-1 font-bold uppercase">{name || ' '}</p>
                        <p className="text-slate-600">{pos}</p>
                        <p className="text-slate-500 text-left mt-1">Date: {date || '____________'}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </LegalPage>
          );
        })}
      </div>
    </FormShell>
  );
};

export default function SCurveModal(props: PaymentFormProps) {
  return (
    <FormModalFrame>
      <SCurveModalContent {...props} />
    </FormModalFrame>
  );
}
