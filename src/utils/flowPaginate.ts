/**
 * Splits a document made of tables and blocks into fixed-height pages, from MEASURED heights.
 *
 * Why: the PDF engine renders every paper element at a fixed size and clips whatever is taller, so a page that
 * holds even a few pixels too much loses its last rows, and a page that is packed from an estimate leaves big gaps.
 * Callers measure each row / block in the real DOM and hand the heights here.
 *
 * Rules
 *  - a table row is never split; a table that continues on the next page gets its title + column header again;
 *  - a table's column header always comes with at least its first row;
 *  - a table's total row never sits alone: it moves to the next page together with the last data row;
 *  - a block flagged `keepWithPrev` (summary, signatory) never sits alone either: it takes the unit before it along.
 */

export type FlowUnit =
  | { kind: 'block'; id: string; h: number; keepWithPrev?: boolean }
  | { kind: 'head'; table: string; h: number; /** height of the repeated head on continuation pages, when it differs */ contH?: number }
  | { kind: 'row'; table: string; index: number; h: number }
  | { kind: 'tail'; table: string; h: number };

export type FlowPiece =
  | { kind: 'block'; id: string }
  | { kind: 'table'; table: string; from: number; to: number; continued: boolean; tail: boolean };

interface Placed {
  unit: FlowUnit;
  /** an injected repeat of a table's head on a continuation page */
  cont?: boolean;
}

const startsPiece = (u: FlowUnit) => u.kind === 'block' || u.kind === 'head';

export function paginateFlow(units: FlowUnit[], opts: { capacity: number; gap: number }): FlowPiece[][] {
  const { capacity, gap } = opts;
  const heads = new Map<string, FlowUnit>();
  units.forEach((u) => { if (u.kind === 'head') heads.set(u.table, u); });

  const pages: Placed[][] = [];
  let page: Placed[] = [];
  let used = 0;
  const cost = (u: FlowUnit) => u.h + (startsPiece(u) ? gap : 0);
  const startNew = () => {
    if (page.length) pages.push(page);
    page = [];
    used = 0;
  };
  const place = (p: Placed) => {
    page.push(p);
    used += cost(p.unit);
  };
  const placeContHead = (table: string) => {
    const h = heads.get(table);
    if (h) place({ unit: h.kind === 'head' && h.contH ? { ...h, h: h.contH } : h, cont: true });
  };

  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    const next = units[i + 1];

    if (u.kind === 'head') {
      const need = cost(u) + (next && next.kind !== 'head' && next.kind !== 'block' ? next.h : 0);
      if (page.length && used + need > capacity) startNew();
      place({ unit: u });
      continue;
    }

    if (u.kind === 'row') {
      if (page.length && used + u.h > capacity) {
        startNew();
        placeContHead(u.table);
      }
      place({ unit: u });
      continue;
    }

    const keeps = u.kind === 'tail' || (u.kind === 'block' && u.keepWithPrev);
    if (keeps) {
      if (page.length && used + cost(u) > capacity) {
        // take the unit before along, so this one is never alone
        const prev = page.pop()!;
        used -= cost(prev.unit);
        let lead: Placed | undefined;
        if ((prev.unit.kind === 'row' || prev.unit.kind === 'tail') && page.length && page[page.length - 1].unit.kind === 'head') {
          lead = page.pop()!; // a head left without rows goes along too
          used -= cost(lead.unit);
        }
        startNew();
        if (lead) place(lead);
        else if (prev.unit.kind === 'row' || prev.unit.kind === 'tail') placeContHead(prev.unit.table);
        place(prev);
        place({ unit: u });
      } else {
        place({ unit: u });
      }
      continue;
    }

    // plain block
    if (page.length && used + cost(u) > capacity) startNew();
    place({ unit: u });
  }
  startNew();

  return pages.map((pg) => {
    const pieces: FlowPiece[] = [];
    for (const { unit, cont } of pg) {
      if (unit.kind === 'block') {
        pieces.push({ kind: 'block', id: unit.id });
      } else if (unit.kind === 'head') {
        pieces.push({ kind: 'table', table: unit.table, from: -1, to: -1, continued: !!cont, tail: false });
      } else {
        const last = pieces[pieces.length - 1];
        if (!last || last.kind !== 'table' || last.table !== unit.table) continue;
        if (unit.kind === 'row') {
          if (last.from < 0) last.from = unit.index;
          last.to = unit.index + 1;
        } else {
          last.tail = true;
        }
      }
    }
    // a piece whose head was original but whose rows were moved out entirely cannot occur; normalise empty ranges
    return pieces.map((p) => (p.kind === 'table' && p.from < 0 ? { ...p, from: 0, to: 0 } : p));
  });
}
