import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBlankPowState, isPowDocEmpty } from '../powBlankState';
import { createBlankPow, listSavedPows, type StorageLike } from '../powRegistry';

const src = readFileSync(join(__dirname, '../../components/vault/templates/POW.tsx'), 'utf8');

describe('createBlankPowState (a new POW / Quotation is 100% blank)', () => {
  for (const mode of ['POW', 'QUOTATION'] as const) {
    it(`${mode}: zero items, no labor, empty strings, default rates`, () => {
      const b = createBlankPowState(mode);
      expect(b.docMode).toBe(mode);
      expect(b.items).toHaveLength(0);
      expect(b.labor).toBeNull();
      expect(b.scopeChosen).toBe(false); // Goods / Infra card is shown again
      for (const k of [
        'procuringEntity', 'implementingOffice', 'projectTitle', 'projectRefNo', 'projectLocation', 'sourceOfFunds',
        'projectDurationDays', 'targetStartDate', 'targetCompletionDate', 'rfqNumber', 'priceValidity', 'deliveryPeriod',
        'paymentTerms', 'warrantyTerms', 'canvasserName', 'canvasserTitle', 'canvasserOffice', 'preparedByName',
        'preparedByTitle', 'preparedByPrc', 'checkedByName', 'checkedByTitle', 'checkedByOffice',
        'recommendingApprovalName', 'recommendingApprovalTitle', 'recommendingApprovalOffice', 'approvedByName',
        'approvedByTitle', 'approvedByOffice', 'drReceivedByName', 'drInspectedByName', 'oppPhilgepsRefNo', 'oppTitle',
        'oppProcuringEntity', 'oppLocation', 'submittedByUserName', 'approvedByUserName', 'approvalNotes',
      ] as const) {
        expect(b[k], k).toBe('');
      }
      expect(b.appropriationAmount).toBe(0);
      expect(b.approvalStatus).toBe('DRAFT');
      expect(b.taxType).toBe('VATABLE');
      expect(b.retentionRate).toBe(5);
      expect(b.mcitOn).toBe(true);
      expect(b.mcitRate).toBe(2);
      expect(b.projectTaxCategory).toBe(mode === 'POW' ? 'INFRA' : 'GOODS');
    });
  }

  it('only real data is pre-filled: company identity, current user as Prepared by, a linked project', () => {
    const b = createBlankPowState('POW', {
      company: { name: 'ACME Builders', tin: '123' },
      preparedBy: 'Jane Cruz',
      project: { refNo: 'PRJ-9', title: 'Road', contractAmount: 1000 },
    });
    expect(b.contractorName).toBe('ACME Builders');
    expect(b.preparedByName).toBe('Jane Cruz');
    expect(b.projectRefNo).toBe('PRJ-9');
    expect(b.appropriationAmount).toBe(1050);
    expect(b.items).toHaveLength(0);
    expect(b.checkedByName).toBe('');
    // an explicit New passes no project => the project data is not pre-filled either
    expect(createBlankPowState('POW', { preparedBy: 'Jane Cruz' }).projectRefNo).toBe('');
  });

  it('returns a fresh object each call (no shared mutable state between documents)', () => {
    const a = createBlankPowState('POW');
    (a.items as unknown[]).push({});
    expect(createBlankPowState('POW').items).toHaveLength(0);
  });

  it('isPowDocEmpty: asks for confirmation only when something was entered', () => {
    expect(isPowDocEmpty({ items: [], labor: null, texts: ['', '  ', undefined] })).toBe(true);
    expect(isPowDocEmpty({ items: [{}], labor: null, texts: [] })).toBe(false);
    expect(isPowDocEmpty({ items: [], labor: { x: 1 }, texts: [] })).toBe(false);
    expect(isPowDocEmpty({ items: [], labor: null, texts: ['Road'] })).toBe(false);
  });
});

describe('POW.tsx initial state has no invented data (regression)', () => {
  it('items start empty; presets only run from the Quick Preset buttons', () => {
    expect(src).toContain('useState<PowItem[]>(blank.items as PowItem[])');
    expect(src).not.toMatch(/useState<PowItem\[\]>\(\s*(startBlank \? \[\] : )?PRESET_/);
    expect(src).toContain('applyAutoRates(PRESET_ROAD_DRAINAGE');
  });

  it('no sample header / signatory text is used as a useState default', () => {
    const initializers = src.match(/useState<[^>]*>\(\s*["'`][^"'`]{3,}/g) ?? [];
    const demo = /DEPARTMENT OF PUBLIC|PRJ-2026|Metro Manila|GAA FY|150 Calendar|Engr\.|Hon\.|Juanito|Net 30|90 Calendar|PRC Reg|11823901|Planning & Design|Bids and Awards/i;
    expect(initializers.filter((i) => demo.test(i))).toEqual([]);
  });

  it('mode tabs no longer relabel a document; New POW / New Quotation start a separate blank one', () => {
    expect(src).not.toContain('handleModeSwitch');
    expect(src).toContain('handleNewDocument(m)');
    expect(src).toContain('newModes = ["POW", "QUOTATION"]');
    expect(src).toContain('Start a new blank');
  });

  it('"Total Material Cost" subtotal row sits right before the Labor row on screen and both printouts, only with labor', () => {
    // the Cost Analysis tab has "1. Total Material Cost (Base):" (not followed by a newline); 3 subtotal rows remain
    const rows = [...src.matchAll(/Total Material Cost\r?\n/g)].map((m) => m.index!);
    expect(rows.length).toBe(3);
    for (const at of rows) {
      expect(src.slice(Math.max(0, at - 900), at)).toContain('labor && totals.laborLine');
      const after = src.slice(at, at + 3000);
      const valueAt = after.indexOf('totals.totalMaterial');
      const laborRowAt = after.indexOf('labor && totals.laborLine');
      expect(valueAt).toBeGreaterThan(-1);
      expect(laborRowAt).toBeGreaterThan(valueAt);
    }
  });
});

describe('createBlankPow registry record is blank', () => {
  it('stores no title / ref / items so the editor opens empty', () => {
    const data = new Map<string, string>();
    const store: StorageLike = {
      get length() { return data.size; },
      key: (i) => Array.from(data.keys())[i] ?? null,
      getItem: (k) => (data.has(k) ? data.get(k)! : null),
      setItem: (k, v) => { data.set(k, v); },
      removeItem: (k) => { data.delete(k); },
    };
    const { scope, refNo } = createBlankPow('t', new Date(2026, 0, 1), store, 'QUOTATION');
    const rec = JSON.parse(store.getItem('bidocs_pow_t_' + scope)!);
    expect(rec).toMatchObject({ docMode: 'QUOTATION', projectTitle: '', projectRefNo: refNo, items: [], scopeChosen: false }); // the reference no. is auto-generated, everything else is empty
    expect(listSavedPows('t', store)[0].title).toBe('Untitled Quotation');
  });
});
