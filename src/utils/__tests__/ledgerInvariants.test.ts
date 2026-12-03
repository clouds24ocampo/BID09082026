import { describe, it, expect } from 'vitest';
import {
  createEntry, updateEntry, voidEntry, restoreEntry, listEntries, listDamaged, validateEntry, newId, entryKey,
  type EntryInput, type IncomeEntry, type LedgerEntry,
} from '../ledgerStore';
import { lineTotal, sumCentavos, vatInside, vatOnTop } from '../ledgerMoney';
import { summarize } from '../ledgerSummary';

const mem: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => (k in mem ? mem[k] : null),
  setItem: (k: string, v: string) => { mem[k] = String(v); },
  removeItem: (k: string) => { delete mem[k]; },
  key: (i: number) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
  clear: () => { for (const k of Object.keys(mem)) delete mem[k]; },
};

/** Deterministic PRNG so a failure is reproducible. */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T = 'tenant-fuzz';
const actor = { id: 'u', name: 'Fuzz' };
const PROJECTS = ['p1', 'p2', 'p3'];
const FUNDS = ['LGU_GENERAL_FUND', 'LGU_20_DEV_FUND', 'LGU_SEF', 'PRIVATE_CLIENT', 'NATIONAL_AGENCY'] as const;
const day = (r: () => number) => `2026-${String(1 + Math.floor(r() * 10)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;

/** Independent oracle: totals computed straight from the stored entries with BigInt, no shared code with summarize(). */
function oracle(all: LedgerEntry[]) {
  let spent = 0n, received = 0n, vat = 0n, cleared = 0n, penalty = 0n, operational = 0n;
  const byProject: Record<string, bigint> = {};
  for (const e of all) {
    if (e.voided) continue;
    if (e.kind === 'EXPENSE') {
      spent += BigInt(e.amountCents);
      vat += BigInt(e.vatCents);
      if (e.category === 'PENALTY') penalty += BigInt(e.amountCents);
      if (e.projectId === 'GENERAL') operational += BigInt(e.amountCents);
      byProject[e.projectId] = (byProject[e.projectId] ?? 0n) - BigInt(e.amountCents);
    } else if (e.status !== 'BOUNCED') {
      received += BigInt(e.amountCents);
      if (e.status === 'CLEARED') cleared += BigInt(e.amountCents);
      byProject[e.projectId] = (byProject[e.projectId] ?? 0n) + BigInt(e.amountCents);
    }
  }
  return { spent, received, vat, cleared, penalty, operational, byProject };
}

describe('ledger invariants under random operations (no cent is ever lost or invented)', () => {
  for (const seed of Array.from({ length: 10 }, (_, i) => i + 1)) {
    it(`seed ${seed}: 400 random create / edit / void / restore steps`, () => {
      localStorage.clear();
      const r = rng(seed);
      let idn = 0;
      const rid = () => `id-${seed}-${++idn}`; // deterministic ids: a failing seed reproduces exactly
      const pick = <X,>(a: readonly X[]): X => a[Math.floor(r() * a.length)];
      let refused = 0;

      const snapshot = () => JSON.stringify(Object.keys(mem).sort().map((k) => [k, mem[k]]));

      const newIncome = (): EntryInput => {
        const status = pick(['RECEIVED', 'DEPOSITED', 'CLEARED', 'BOUNCED'] as const);
        const net = 100 + Math.floor(r() * 5_000_000);
        const withTax = r() < 0.4;
        const ded = withTax ? Math.floor(net * 0.05) : 0;
        return {
          id: rid(), kind: 'INCOME', projectId: pick(PROJECTS), date: day(r), payer: 'Payer', description: 'Billing', paymentMethod: 'CHEQUE',
          chequeNo: `C${Math.floor(r() * 1e6)}`, bankName: 'Bank', amountCents: net, deductions: withTax ? [{ id: rid(), label: '5% VAT', amountCents: ded }] : [],
          ...(withTax ? { grossCents: net + ded } : {}), status, fundSource: pick(FUNDS),
          ...(status === 'DEPOSITED' || status === 'CLEARED' ? { depositDate: day(r), depositAccount: 'Acct' } : {}), receipts: [],
        } as unknown as EntryInput;
      };

      const newExpense = (live: LedgerEntry[]): EntryInput => {
        const nLines = r() < 0.5 ? 0 : 1 + Math.floor(r() * 4);
        const lines = Array.from({ length: nLines }, (_, i) => {
          const qtyMilli = 1 + Math.floor(r() * 20_000);
          const unitCents = Math.floor(r() * 500_000);
          return { id: rid(), description: `Item ${i}`, qtyMilli, unitCents, totalCents: lineTotal(qtyMilli, unitCents)! };
        });
        const delivery = r() < 0.3 ? Math.floor(r() * 50_000) : 0;
        const discount = 0;
        const vatMode = r() < 0.5;
        let amount: number;
        let vat = 0;
        if (nLines) {
          const base = sumCentavos([...lines.map((l) => l.totalCents), delivery])!;
          if (r() < 0.5) vat = (vatMode ? vatInside(base) : vatOnTop(base))!;
          amount = vatMode ? base : base + vat;
        } else {
          amount = 100 + Math.floor(r() * 3_000_000);
          if (r() < 0.5) vat = vatInside(amount)!;
        }
        const cheques = live.filter((e): e is IncomeEntry => e.kind === 'INCOME' && !e.voided && e.status !== 'BOUNCED');
        const fundSource = pick(['COMPANY_CASH', 'COMPANY_BANK', 'OWNER_ADVANCE', 'LOAN', 'PROJECT_PROCEEDS'] as const);
        const link = fundSource === 'PROJECT_PROCEEDS' && cheques.length ? pick(cheques).id : undefined;
        return {
          id: rid(), kind: 'EXPENSE', projectId: r() < 0.25 ? 'GENERAL' : pick(PROJECTS), // 25% operational (no project) date: day(r), supplier: `Supplier ${Math.floor(r() * 6)}`, category: pick(CATS),
          description: 'Purchase', lines, deliveryCents: delivery, vatCents: vat, vatIncluded: nLines ? vatMode : true, discountCents: discount, amountCents: amount,
          paymentMethod: 'CASH', fundingSource: link || fundSource !== 'PROJECT_PROCEEDS' ? fundSource : 'COMPANY_CASH',
          fundingDetail: fundSource === 'COMPANY_BANK' || fundSource === 'OWNER_ADVANCE' || fundSource === 'LOAN' ? 'detail' : undefined,
          ...(link ? { fundedByIncomeId: link } : {}), receipts: [],
        } as unknown as EntryInput;
      };

      for (let step = 0; step < 400; step++) {
        const all = listEntries(T);
        const before = snapshot();
        const op = r();
        let res: { ok: boolean } | null = null;

        if (op < 0.30 || all.length < 4) res = createEntry(newIncome(), T, actor);
        else if (op < 0.60) res = createEntry(newExpense(all), T, actor);
        else if (op < 0.78) {
          const e = pick(all);
          const edited: any = { ...e, amountCents: e.amountCents };
          // only amount-neutral or income edits: expenses with items must keep their sum, so edit non-money fields
          if (e.kind === 'INCOME' && !e.deductions.length) edited.amountCents = Math.max(1, e.amountCents + Math.floor((r() - 0.5) * 100_000));
          else edited.notes = `note ${step}`;
          res = updateEntry(T, e.id, edited, actor, new Date(), e.revision);
        } else if (op < 0.92) {
          const e = pick(all);
          res = e.voided ? restoreEntry(T, e.id, actor) : voidEntry(T, e.id, `reason ${step}`, actor);
        } else {
          const e = pick(all);
          res = updateEntry(T, e.id, { ...(e as any), notes: 'stale' }, actor, new Date(), e.revision - 1); // stale revision must be refused
          expect(res.ok, 'stale edit accepted').toBe(false);
        }

        // a refused operation changes NOTHING
        if (!res!.ok) { refused++; expect(snapshot(), `refused op changed storage at step ${step}`).toBe(before); }

        // ---- invariants after every step
        const now = listEntries(T);
        expect(listDamaged(T)).toEqual([]);
        for (const e of now) expect(validateEntry(e).filter((p) => !p.includes('future')), `entry ${e.id} invalid after step ${step}`).toEqual([]);

        const s = summarize(now);
        const o = oracle(now);
        expect(BigInt(s.spentCents), `spent @${step}`).toBe(o.spent);
        expect(BigInt(s.incomeReceivedCents), `received @${step}`).toBe(o.received);
        expect(BigInt(s.incomeClearedCents), `cleared @${step}`).toBe(o.cleared);
        expect(BigInt(s.vat.totalCents), `vat @${step}`).toBe(o.vat);
        expect(BigInt(s.penalty.cents), `penalty @${step}`).toBe(o.penalty);
        expect(BigInt(s.operational.spentCents), `operational @${step}`).toBe(o.operational);
        expect(BigInt(s.netCents), `net @${step}`).toBe(o.received - o.spent);
        expect(BigInt(s.vat.netOfVatCents), `net of vat @${step}`).toBe(o.spent - o.vat);
        for (const p of s.byProject) expect(BigInt(p.netCents), `project ${p.projectId} @${step}`).toBe(o.byProject[p.projectId] ?? 0n);
        expect(s.fundingProblems, `funding problems @${step}`).toEqual([]);
        expect(s.reconciliation.ok, `reconciliation @${step}: ${JSON.stringify(s.reconciliation.checks.filter((c) => !c.ok))}`).toBe(true);
        // every cheque: amount - spent from it = remaining, never negative (store refuses lowering below usage)
        for (const c of s.chequeUse) expect(c.remainingCents, `cheque ${c.id} overspent @${step}`).toBeGreaterThanOrEqual(0);
      }

      expect(listEntries(T).length).toBeGreaterThan(40); // the run really exercised the store
      expect(refused).toBeGreaterThan(0); // and the guards really fired
    }, 60_000);
  }

  it('entries of another company never leak into totals', () => {
    localStorage.clear();
    createEntry({ id: newId(), kind: 'INCOME', projectId: 'p1', date: '2026-11-01', payer: 'A', description: 'x', paymentMethod: 'CASH', amountCents: 500, deductions: [], status: 'RECEIVED', fundSource: 'PRIVATE_CLIENT', receipts: [] } as any, 'tenant-a', actor);
    createEntry({ id: newId(), kind: 'INCOME', projectId: 'p1', date: '2026-11-01', payer: 'B', description: 'x', paymentMethod: 'CASH', amountCents: 900, deductions: [], status: 'RECEIVED', fundSource: 'PRIVATE_CLIENT', receipts: [] } as any, 'tenant-b', actor);
    expect(summarize(listEntries('tenant-a')).incomeReceivedCents).toBe(500);
    expect(summarize(listEntries('tenant-b')).incomeReceivedCents).toBe(900);
    expect(Object.keys(mem).filter((k) => k === entryKey('tenant-a', 'x')).length).toBe(0);
  });
});
