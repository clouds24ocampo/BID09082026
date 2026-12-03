// S-curve math: cumulative planned vs actual percent accomplishment by period.
// Planned comes from the PERT/CPM schedule (each activity's weight spread evenly over its early-start..early-finish days)
// or is typed in; actual is typed in per period (or taken from the SWA). No React, no storage.

export interface ScheduleActivity { earlyStart: number; earlyFinish: number; weightPercent: number }

const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Planned % accomplished within each period (not cumulative). Weights are scaled so the plan always ends at 100%. */
export const plannedFromActivities = (acts: ScheduleActivity[], periods: number, periodDays: number): number[] => {
  const out = new Array(Math.max(0, periods)).fill(0);
  const total = acts.reduce((a, x) => a + Math.max(0, num(x.weightPercent)), 0);
  if (!periods || periodDays <= 0 || total <= 0) return out;
  for (const a of acts) {
    const w = (Math.max(0, num(a.weightPercent)) / total) * 100;
    const s = Math.max(1, Math.round(num(a.earlyStart)));
    const f = Math.max(s, Math.round(num(a.earlyFinish)));
    const perDay = w / (f - s + 1);
    for (let d = s; d <= f; d++) {
      const p = Math.min(periods - 1, Math.floor((d - 1) / periodDays));
      out[p] += perDay; // days past the last period fall into it, so the plan still reaches 100%
    }
  }
  // Round the running total, not each period, so the plan ends at exactly 100.00.
  let prev = 0;
  let run = 0;
  return out.map((v) => {
    run += v;
    const c = r2(run);
    const d = r2(c - prev);
    prev = c;
    return d;
  });
};

/** Running total; a period with no value (not reported) stays null instead of repeating the last total. */
export const cumulative = (xs: (number | null | undefined)[]): (number | null)[] => {
  let run = 0;
  return xs.map((x) => {
    if (x === null || x === undefined || Number.isNaN(x)) return null;
    run += num(x);
    return r2(run);
  });
};

export interface CurveRow { label: string; planned: number; actual: number | null }

export interface CurveOut {
  label: string; planned: number; plannedCum: number; actual: number | null; actualCum: number | null; variance: number | null;
}

/** Cumulative planned and actual with variance (actual - planned, in percentage points; negative = behind). */
export const buildCurve = (rows: CurveRow[]): CurveOut[] => {
  const pc = cumulative(rows.map((r) => r.planned)) as number[];
  const ac = cumulative(rows.map((r) => r.actual));
  return rows.map((r, i) => ({
    label: r.label, planned: r.planned, plannedCum: pc[i] ?? 0, actual: r.actual, actualCum: ac[i],
    variance: ac[i] === null ? null : r2((ac[i] as number) - (pc[i] ?? 0)),
  }));
};

/** SVG polyline points for a series of cumulative values on a w x h plot (0..100% on y, index on x). */
export const polyline = (vals: (number | null)[], w: number, h: number): string =>
  vals
    .map((v, i) => (v === null ? null : `${vals.length <= 1 ? 0 : r2((i / (vals.length - 1)) * w)},${r2(h - (Math.min(100, Math.max(0, v)) / 100) * h)}`))
    .filter((p): p is string => p !== null)
    .join(' ');

/** Latest reported slippage (actual cumulative - planned cumulative) or null when nothing is reported. */
export const latestSlippage = (curve: CurveOut[]): { period: string; slippage: number } | null => {
  for (let i = curve.length - 1; i >= 0; i--) if (curve[i].variance !== null) return { period: curve[i].label, slippage: curve[i].variance as number };
  return null;
};
