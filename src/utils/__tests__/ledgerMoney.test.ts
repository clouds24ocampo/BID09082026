import { describe, it, expect } from 'vitest';
import { parsePesos, formatPesos, centavosToInput, parseQty, qtyToInput, lineTotal, sumCentavos, ratioCents, vatOnTop, vatInside, formatMoneyString, formatMoneyOnBlur, computeGovernmentDeductions } from '../ledgerMoney';

describe('ledger money (integer centavos)', () => {
  it('parses exact peso text', () => {
    expect(parsePesos('1,234.56')).toBe(123456);
    expect(parsePesos('₱1234.5')).toBe(123450);
    expect(parsePesos('PHP 1 234')).toBe(123400);
    expect(parsePesos('0.01')).toBe(1);
    expect(parsePesos('0')).toBe(0);
    expect(parsePesos(19.99)).toBe(1999);
    expect(parsePesos(0.1 + 0.2)).toBe(30); // float noise rounds away; typed text is the normal input path
    expect(parsePesos(0.125)).toBeNull(); // a real third decimal is rejected
  });

  it('rejects anything that is not an exact non-negative amount with at most 2 decimals', () => {
    const bad: unknown[] = ['', ' ', 'abc', '10.999', '1e5', '-5', '12.3.4', '1,2,3x', '₱', '.5', '5.', null, undefined, NaN, -1, Infinity];
    for (const b of bad) expect(parsePesos(b as any), String(b)).toBeNull();
    expect(parsePesos('9'.repeat(16))).toBeNull(); // too many digits
  });

  it('formats with grouping, two decimals and sign', () => {
    expect(formatPesos(123456)).toBe('₱1,234.56');
    expect(formatPesos(5)).toBe('₱0.05');
    expect(formatPesos(100000000)).toBe('₱1,000,000.00');
    expect(formatPesos(-50)).toBe('-₱0.50');
    expect(formatPesos(123456, false)).toBe('1,234.56');
    expect(centavosToInput(123400)).toBe('1234.00');
  });

  it('round-trips every amount from 0 to 5000 centavos and large values', () => {
    for (let c = 0; c <= 5000; c++) expect(parsePesos(formatPesos(c))).toBe(c);
    for (const c of [99999999999, 123456789012, 1]) expect(parsePesos(formatPesos(c))).toBe(c);
  });

  it('quantities keep 3 decimals exactly', () => {
    expect(parseQty('2.5')).toBe(2500);
    expect(parseQty('0.001')).toBe(1);
    expect(parseQty('1,000')).toBe(1000000);
    expect(parseQty('0')).toBeNull();
    expect(parseQty('1.2345')).toBeNull();
    expect(parseQty('-1')).toBeNull();
    expect(qtyToInput(2500)).toBe('2.5');
    expect(qtyToInput(3000)).toBe('3');
  });

  it('line total is quantity x unit price rounded half-up once', () => {
    expect(lineTotal(1000, 12345)).toBe(12345); // 1 x 123.45
    expect(lineTotal(3000, 3333)).toBe(9999);
    expect(lineTotal(2500, 1999)).toBe(4998); // 2.5 x 19.99 = 49.975 -> 49.98 (half-up)
    expect(lineTotal(1, 999)).toBe(1); // 0.001 x 9.99 = 0.00999 -> 0.01
    expect(lineTotal(1, 400)).toBe(0); // 0.001 x 4.00 = 0.004 -> 0.00
    expect(lineTotal(1_000_000_000, 90_000_000_000_000)).toBeNull(); // would not fit safely
  });

  it('sums are exact where floating point is not', () => {
    expect(sumCentavos(Array(10).fill(10))).toBe(100);
    let float = 0;
    for (let i = 0; i < 1000; i++) float += 0.1;
    expect(float).not.toBe(100); // the bug this module exists to avoid
    expect(sumCentavos(Array(1000).fill(10))).toBe(10000);
    expect(sumCentavos([1.5 as any])).toBeNull();
  });

  it('VAT helpers are exact: 12% on top, and the 12/112 part inside a VAT-inclusive total', () => {
    expect(vatOnTop(1_000_000)).toBe(120_000); // ₱10,000.00 -> ₱1,200.00
    expect(vatInside(1_120_000)).toBe(120_000); // ₱11,200.00 includes ₱1,200.00
    expect(vatInside(500_000)).toBe(53_571); // ₱5,000.00 x 12/112 = 535.714... -> ₱535.71
    expect(vatOnTop(5)).toBe(1); // 0.6 centavo rounds half-up
    expect(vatOnTop(4)).toBe(0); // 0.48 centavo
    expect(ratioCents(1, 1, 2)).toBe(1); // exactly half rounds up
    expect(vatOnTop(-1)).toBeNull();
    // base + VAT on top equals the inclusive total whose inside-VAT is the same
    for (const base of [1, 99, 100, 12_345, 999_999, 1_000_001]) {
      const vat = vatOnTop(base)!;
      expect(Math.abs(vatInside(base + vat)! - vat)).toBeLessThanOrEqual(1);
    }
  });

  it('commas must be proper thousands separators; a typo is rejected, not silently re-valued', () => {
    expect(parsePesos('1,000')).toBe(100000);
    expect(parsePesos('1,234,567.89')).toBe(123456789);
    expect(parsePesos('1,23')).toBeNull(); // would have become ₱123.00
    expect(parsePesos('1,000,00')).toBeNull(); // would have become ₱100,000.00
    expect(parsePesos(',500')).toBeNull();
    expect(parseQty('1,000')).toBe(1000000);
    expect(parseQty('1,23')).toBeNull();
  });

  it('formats user input with commas automatically while typing and on blur', () => {
    // live typing comma formatting
    expect(formatMoneyString('527257')).toBe('527,257');
    expect(formatMoneyString('56491.82')).toBe('56,491.82');
    expect(formatMoneyString('1000000')).toBe('1,000,000');
    expect(formatMoneyString('527257.')).toBe('527,257.');
    expect(formatMoneyString('0.5')).toBe('0.5');
    expect(formatMoneyString('.5')).toBe('0.5');
    expect(formatMoneyString('')).toBe('');

    // on blur formatting
    expect(formatMoneyOnBlur('527257')).toBe('527,257.00');
    expect(formatMoneyOnBlur('527,257')).toBe('527,257.00');
    expect(formatMoneyOnBlur('56491.82')).toBe('56,491.82');
    expect(formatMoneyOnBlur('56,491.82')).toBe('56,491.82');
    expect(formatMoneyOnBlur('1000.5')).toBe('1,000.50');
    expect(formatMoneyOnBlur('0')).toBe('0.00');
    expect(formatMoneyOnBlur('')).toBe('');
  });

  it('computes Philippine government procurement tax deductions exactly matching user sample', () => {
    // User sample: Award contract = 1,099,000.00, Infrastructure
    // less vat = 981,250.00, vat = 117,750.00, 5% = 49,062.50, 2% = 19,625.00, cheque = 1,030,312.50
    const grossCents = 1_099_000_00; // 1,099,000.00 in centavos
    const res = computeGovernmentDeductions(grossCents, 'Infrastructure');

    expect(res.grossCents).toBe(109900000);
    expect(res.vatableBaseCents).toBe(98125000); // ₱981,250.00
    expect(res.vat12Cents).toBe(11775000);       // ₱117,750.00
    expect(res.vat5Cents).toBe(4906250);         // ₱49,062.50
    expect(res.ewtRatePct).toBe(2);
    expect(res.ewtCents).toBe(1962500);          // ₱19,625.00
    expect(res.retentionCents).toBe(0);
    expect(res.penaltyCents).toBe(0);
    expect(res.totalDeductionsCents).toBe(6868750); // ₱68,687.50
    expect(res.netChequeCents).toBe(103031250);     // ₱1,030,312.50

    // Goods procurement: 1% EWT
    const goodsRes = computeGovernmentDeductions(grossCents, 'Goods');
    expect(goodsRes.ewtRatePct).toBe(1);
    expect(goodsRes.ewtCents).toBe(981250); // ₱9,812.50

    // With 10% cash retention and 5 days delay penalty
    const withRetentionAndPenalty = computeGovernmentDeductions(grossCents, 'Infrastructure', {
      retentionPct: 10,
      delayDays: 5,
    });
    expect(withRetentionAndPenalty.retentionCents).toBe(10990000); // 10% of gross = ₱109,900.00
    expect(withRetentionAndPenalty.penaltyCents).toBe(549500);     // 5 × 0.1% = 0.5% of gross = ₱5,495.00
  });
});
