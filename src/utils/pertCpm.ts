// Critical Path Method over PERT activity rows (shared by the construction and IT/ICT variants of the PERT/CPM form).
// Day numbering follows the form: the first day is day 1, so ES = 1 and EF = ES + duration - 1.

export interface CpmInput { id: string; actCode: string; predecessors: string; durationDays: number }
export interface CpmResult {
  earlyStart: number; earlyFinish: number; lateStart: number; lateFinish: number; totalFloat: number; isCritical: boolean;
}

/** "A, B" | "A/B" | "A;B" | "-" -> ["A","B"] | []. */
export const parsePredecessors = (s: string): string[] =>
  (s || '').split(/[,;/\s]+/).map((x) => x.trim()).filter((x) => x && x !== '-' && x !== '–');

/** Forward/backward pass. Unknown predecessor codes are ignored; a cycle leaves the cyclic rows at their start day. */
export const computeCpm = (acts: CpmInput[]): Record<string, CpmResult> => {
  const byCode = new Map(acts.map((a) => [a.actCode.trim().toUpperCase(), a]));
  const preds = (a: CpmInput) => parsePredecessors(a.predecessors).map((c) => byCode.get(c.toUpperCase())).filter((p): p is CpmInput => !!p && p !== a);
  const dur = (a: CpmInput) => Math.max(0, Math.round(Number(a.durationDays) || 0));

  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  const visiting = new Set<string>();
  const forward = (a: CpmInput): number => {
    if (ef.has(a.id)) return ef.get(a.id)!;
    if (visiting.has(a.id)) return 0; // cycle guard
    visiting.add(a.id);
    const start = Math.max(1, ...preds(a).map((p) => forward(p) + 1));
    visiting.delete(a.id);
    es.set(a.id, start);
    const finish = start + Math.max(dur(a), 1) - 1;
    ef.set(a.id, finish);
    return finish;
  };
  acts.forEach(forward);
  const projectEnd = Math.max(0, ...acts.map((a) => ef.get(a.id) || 0));

  const succ = new Map<string, CpmInput[]>();
  acts.forEach((a) => preds(a).forEach((p) => succ.set(p.id, [...(succ.get(p.id) || []), a])));
  const lf = new Map<string, number>();
  const backward = (a: CpmInput, depth = 0): number => {
    if (lf.has(a.id)) return lf.get(a.id)!;
    if (depth > acts.length) return projectEnd;
    const next = succ.get(a.id) || [];
    const v = next.length === 0 ? projectEnd : Math.min(...next.map((n) => backward(n, depth + 1) - Math.max(dur(n), 1)));
    lf.set(a.id, v);
    return v;
  };
  acts.forEach((a) => backward(a));

  const out: Record<string, CpmResult> = {};
  acts.forEach((a) => {
    const d = Math.max(dur(a), 1);
    const lfin = lf.get(a.id) ?? projectEnd;
    const lstart = lfin - d + 1;
    const float = lstart - (es.get(a.id) || 1);
    out[a.id] = { earlyStart: es.get(a.id) || 1, earlyFinish: ef.get(a.id) || d, lateStart: lstart, lateFinish: lfin, totalFloat: float, isCritical: float === 0 };
  });
  return out;
};

export type ProjectKind = 'CONSTRUCTION' | 'IT';

interface Seed { actCode: string; description: string; predecessors: string; durationDays: number; weightPercent: number }

/** IT / ICT deployment activities: procurement, delivery, installation, configuration, testing, UAT, training, turnover. */
export const IT_ACTIVITY_SEEDS: Seed[] = [
  { actCode: 'A', description: 'Procurement of equipment / licenses & supplier purchase orders', predecessors: '-', durationDays: 14, weightPercent: 10 },
  { actCode: 'B', description: 'Delivery to site & receiving inspection', predecessors: 'A', durationDays: 21, weightPercent: 15 },
  { actCode: 'C', description: 'Installation (racking, cabling, mounting, power)', predecessors: 'B', durationDays: 14, weightPercent: 15 },
  { actCode: 'D', description: 'System configuration, integration & data migration', predecessors: 'C', durationDays: 14, weightPercent: 20 },
  { actCode: 'E', description: 'Testing (functional, burn-in, network / connectivity)', predecessors: 'D', durationDays: 10, weightPercent: 15 },
  { actCode: 'F', description: 'User acceptance testing (UAT)', predecessors: 'E', durationDays: 7, weightPercent: 10 },
  { actCode: 'G', description: 'End-user & administrator training', predecessors: 'E', durationDays: 5, weightPercent: 5 },
  { actCode: 'H', description: 'Turnover, documentation & acceptance', predecessors: 'F, G', durationDays: 3, weightPercent: 10 },
];

export const buildActivities = (seeds: Seed[], idPrefix: string): (Seed & CpmResult & { id: string })[] => {
  const rows = seeds.map((s, i) => ({ ...s, id: `${idPrefix}-${i + 1}` }));
  const cpm = computeCpm(rows);
  return rows.map((r) => ({ ...r, ...cpm[r.id] }));
};

export const IT_DEFAULT_DURATION_DAYS = 90;
