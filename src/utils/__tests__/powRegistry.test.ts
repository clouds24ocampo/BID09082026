import { describe, it, expect } from 'vitest';
import { createBlankPow, deleteSavedPow, listSavedPows, listPowsForImport, findPowByTrackingId, type StorageLike } from '../powRegistry';

const mem = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return {
    data,
    get length() { return data.size; },
    key: (i) => Array.from(data.keys())[i] ?? null,
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
};

describe('powRegistry', () => {
  it('creates blank POWs that appear in the list, newest first, and can be deleted', () => {
    const s = mem();
    const a = createBlankPow('t1', new Date(2026, 0, 1, 10, 0, 0), s);
    const b = createBlankPow('t1', new Date(2026, 0, 1, 10, 0, 0), s); // same second => distinct scope
    expect(a.scope).not.toBe(b.scope);
    s.setItem('bidocs_pow_t2_other', JSON.stringify({ docMode: 'POW' }));
    s.setItem('bidocs_pow_t1_junk', 'not json');
    s.setItem('bidocs_pow_download_format', 'pdf');
    const list = listSavedPows('t1', s);
    expect(list).toHaveLength(2);
    expect(list[0].itemCount).toBe(0);
    deleteSavedPow('t1', a.scope, s);
    expect(listSavedPows('t1', s)).toHaveLength(1);
  });

  it('summarises saved documents', () => {
    const s = mem();
    s.setItem('bidocs_pow_t1_P1', JSON.stringify({
      docMode: 'QUOTATION', projectTitle: 'X', projectRefNo: 'P-1', selectedOppId: 'o1', savedAt: 5,
      items: [{ materialCost: 100 }, { materialCost: 50.5 }],
    }));
    expect(listSavedPows('t1', s)[0]).toMatchObject({ mode: 'QUOTATION', itemCount: 2, materialTotal: 150.5, linkedProject: true, title: 'X' });
  });

  it('imports POW deliverables by tracking ID with accurate item fields and total calculation', () => {
    const s = mem();
    s.setItem('bidocs_pow_t1_PROJ1', JSON.stringify({
      docMode: 'POW',
      trackingNumber: '2026-11-19-0134-ABCD',
      projectTitle: 'Multi-Purpose Facility Works',
      projectRefNo: 'PR-2026-888',
      deliveryPeriod: '60 Calendar Days',
      items: [
        { id: '1', description: 'Reinforced Steel Bars', quantity: 100, unit: 'Pcs', unitCost: 450, totalCost: 45000 },
        { id: '2', description: 'Portland Cement Bags', quantity: 50, unit: 'Bags', unitCost: 280, totalCost: 14000 },
      ],
      labor: { description: 'Structural Labor and Formworks', percentage: 35, customAmount: '' },
      savedAt: 100,
    }));

    const available = listPowsForImport('t1', s);
    expect(available).toHaveLength(1);
    expect(available[0].trackingNumber).toBe('2026-11-19-0134-ABCD');
    expect(available[0].items).toHaveLength(2);
    expect(available[0].items[0].description).toBe('Reinforced Steel Bars');
    expect(available[0].items[0].quantity).toBe('100 Pcs');
    expect(available[0].items[0].unitAmount).toBe('PHP 450.00');
    expect(available[0].items[0].total).toBe('PHP 45,000.00');
    expect(available[0].items[0].delivered).toBe('60 Calendar Days');
    expect(available[0].grandTotal).toBe(59000);

    const found = findPowByTrackingId('t1', '2026-11-19-0134-ABCD', s);
    expect(found).not.toBeNull();
    expect(found?.title).toBe('Multi-Purpose Facility Works');
    expect(found?.items).toHaveLength(2);

    // Also finds by partial tracking ID or ref
    const foundByRef = findPowByTrackingId('t1', 'PR-2026-888', s);
    expect(foundByRef?.trackingNumber).toBe('2026-11-19-0134-ABCD');
  });
});
