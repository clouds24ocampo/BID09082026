/**
 * Money for the income & expense ledger.
 *
 * Every amount is an integer number of CENTAVOS (₱1.00 = 100). No floating point ever touches a peso value:
 * text is parsed digit by digit, sums are integer sums, and a line total (quantity × unit price) is computed with
 * BigInt and rounded half-up once. A value that cannot be represented exactly is rejected, never rounded silently.
 */

export type Centavos = number;

/** ₱90,000,000,000,000.00 — far above any real project, far below Number.MAX_SAFE_INTEGER centavos. */
export const MAX_CENTAVOS = 9_000_000_000_000_000;
/** Quantities carry up to 3 decimals, stored as thousandths. */
export const MAX_QTY_MILLI = 1_000_000_000_000;

const isSafe = (n: number) => Number.isSafeInteger(n) && Math.abs(n) <= MAX_CENTAVOS;

/**
 * "1,234.56", "₱1234.5", "PHP 1 234" -> 123456 / 123450 / 123400. Returns null for anything that is not an exact
 * non-negative peso amount with at most 2 decimals (so "10.999", "1e5", "-5", "12.3.4", "" are all rejected).
 */
export function parsePesos(input: string | number | null | undefined): Centavos | null {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return null;
    const rounded = Math.round(input * 100);
    // a number with more than 2 decimals cannot be a peso amount
    return Math.abs(input * 100 - rounded) > 1e-6 || !isSafe(rounded) ? null : rounded;
  }
  const raw = input.replace(/php|₱|\s/gi, '');
  if (raw.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return null; // "1,23" is a typo, not ₱123
  const text = raw.replace(/,/g, '');
  const m = /^(\d{1,15})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  return isSafe(cents) ? cents : null;
}

/** 123456 -> "₱1,234.56"; negatives keep the sign in front: -50 -> "-₱0.50". */
export function formatPesos(cents: Centavos, withSymbol = true): string {
  if (!Number.isSafeInteger(cents)) return withSymbol ? '₱0.00' : '0.00';
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const text = `${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${frac}`;
  return `${neg ? '-' : ''}${withSymbol ? '₱' : ''}${text}`;
}

/** 123456 -> "1234.56" (what an <input> shows when editing). */
export function centavosToInput(cents: Centavos): string {
  if (!Number.isSafeInteger(cents) || cents < 0) return '';
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** "2.5" -> 2500 (thousandths). Positive, at most 3 decimals, otherwise null. */
export function parseQty(input: string | number | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (raw.includes(',') && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return null;
  const text = raw.replace(/,/g, '');
  const m = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(text);
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0') || '0');
  return milli > 0 && milli <= MAX_QTY_MILLI ? milli : null;
}

export const qtyToInput = (milli: number): string => {
  const whole = Math.floor(milli / 1000);
  const frac = String(milli % 1000).padStart(3, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
};

/** Quantity × unit price in centavos, rounded half-up exactly once. Null when it would not fit. */
export function lineTotal(qtyMilli: number, unitCents: Centavos): Centavos | null {
  if (!Number.isSafeInteger(qtyMilli) || !Number.isSafeInteger(unitCents) || qtyMilli < 0 || unitCents < 0) return null;
  const total = Number((BigInt(qtyMilli) * BigInt(unitCents) + 500n) / 1000n);
  return isSafe(total) ? total : null;
}

/** Exact integer sum; null if any term is not a safe integer or the sum would overflow. */
export function sumCentavos(values: Centavos[]): Centavos | null {
  let total = 0n;
  for (const v of values) {
    if (!Number.isSafeInteger(v)) return null;
    total += BigInt(v);
  }
  const n = Number(total);
  return Number.isSafeInteger(n) && Math.abs(n) <= MAX_CENTAVOS ? n : null;
}

/** cents × num / den, rounded half-up, exact (BigInt). Null when it would not fit. */
export function ratioCents(cents: Centavos, num: number, den: number): Centavos | null {
  if (!Number.isSafeInteger(cents) || cents < 0 || !Number.isSafeInteger(num) || !Number.isSafeInteger(den) || den <= 0) return null;
  const d = BigInt(den);
  const out = Number((BigInt(cents) * BigInt(num) + d / 2n) / d);
  return isSafe(out) ? out : null;
}

/** Philippine VAT rate, in percent. */
export const VAT_RATE_PERCENT = 12;
/** VAT added on top of a VAT-exclusive base: base × 12%. */
export const vatOnTop = (baseCents: Centavos): Centavos | null => ratioCents(baseCents, VAT_RATE_PERCENT, 100);
/** VAT already inside a VAT-inclusive total: total × 12 / 112. */
export const vatInside = (totalCents: Centavos): Centavos | null => ratioCents(totalCents, VAT_RATE_PERCENT, 100 + VAT_RATE_PERCENT);

/**
 * Computes government billing tax deductions for Philippine government procurement (COA/BIR):
 * 1. Gross billed / Awarded contract price (G)
 * 2. Less 12% VAT: Vatable base = G / 1.12
 * 3. 12% VAT component = G - Vatable base
 * 4. 5% Final Withholding VAT = Vatable base × 5%
 * 5. EWT (Expanded Withholding Tax): 2% for Infrastructure (Civil Works), 1% for Goods & Consulting
 * 6. Retention: 10% cash retention (or 0 if covered by retention bond)
 * 7. Delay Penalty / Liquidated Damages: 1/10 of 1% (0.001) per day of delay pursuant to RA 9184 / RA 12009
 * 8. Net Cheque Amount = Gross - (5% VAT + EWT + Retention + Penalty)
 */
export interface GovernmentDeductionResult {
  grossCents: Centavos;
  vatableBaseCents: Centavos;
  vat12Cents: Centavos;
  vat5Cents: Centavos;
  ewtRatePct: number;
  ewtCents: Centavos;
  retentionCents: Centavos;
  penaltyCents: Centavos;
  totalDeductionsCents: Centavos;
  netChequeCents: Centavos;
}

export function computeGovernmentDeductions(
  grossCents: Centavos,
  category: 'Infrastructure' | 'Goods' | 'Consulting' | string = 'Infrastructure',
  options: {
    retentionPct?: number;
    retentionBond?: boolean;
    delayDays?: number;
    delayPenaltyCents?: Centavos;
  } = {}
): GovernmentDeductionResult {
  if (!Number.isSafeInteger(grossCents) || grossCents <= 0) {
    return {
      grossCents: 0,
      vatableBaseCents: 0,
      vat12Cents: 0,
      vat5Cents: 0,
      ewtRatePct: 2,
      ewtCents: 0,
      retentionCents: 0,
      penaltyCents: 0,
      totalDeductionsCents: 0,
      netChequeCents: 0,
    };
  }

  // 12% VAT inside gross: gross × 12 / 112
  const vat12 = vatInside(grossCents) ?? 0;
  // Vatable Base (Net of VAT) = gross - 12% VAT
  const vatableBase = grossCents - vat12;

  // 5% Final Withholding VAT = vatableBase × 5%
  const vat5 = ratioCents(vatableBase, 5, 100) ?? 0;

  // EWT: 2% for Infrastructure (Civil Works), 1% for Goods & Consulting
  const isInfra = category.toLowerCase().includes('infra') || category.toLowerCase().includes('civil');
  const ewtRate = isInfra ? 2 : 1;
  const ewt = ratioCents(vatableBase, ewtRate, 100) ?? 0;

  // Retention: 10% (or custom) of gross, unless covered by retention bond
  let retention = 0;
  if (!options.retentionBond && options.retentionPct && options.retentionPct > 0) {
    retention = ratioCents(grossCents, options.retentionPct, 100) ?? 0;
  }

  // Delay penalty: user specified cents, or calculated from delayDays (1/10 of 1% = 0.001 per day of gross)
  let penalty = 0;
  if (options.delayPenaltyCents && options.delayPenaltyCents > 0) {
    penalty = options.delayPenaltyCents;
  } else if (options.delayDays && options.delayDays > 0) {
    penalty = ratioCents(grossCents, options.delayDays, 1000) ?? 0;
  }

  const totalDeductions = vat5 + ewt + retention + penalty;
  const netCheque = Math.max(0, grossCents - totalDeductions);

  return {
    grossCents,
    vatableBaseCents: vatableBase,
    vat12Cents: vat12,
    vat5Cents: vat5,
    ewtRatePct: ewtRate,
    ewtCents: ewt,
    retentionCents: retention,
    penaltyCents: penalty,
    totalDeductionsCents: totalDeductions,
    netChequeCents: netCheque,
  };
}

/**
 * Automatically formats money input string with comma thousands separators while preserving the decimal point and typed numbers.
 * e.g. "527257" -> "527,257"
 * "56491.82" -> "56,491.82"
 * "1234." -> "1,234."
 * "0.5" -> "0.5"
 */
export function formatMoneyString(raw: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  
  // Keep only digits and decimal dot
  const clean = trimmed.replace(/[^\d.]/g, '');
  if (!clean) return '';
  
  const dotIndex = clean.indexOf('.');
  const hasDot = dotIndex !== -1;
  let intPart = hasDot ? clean.slice(0, dotIndex) : clean;
  // If user typed second dot or extra decimals, keep at most 2 decimal digits
  const decPart = hasDot ? clean.slice(dotIndex + 1).replace(/\./g, '').slice(0, 2) : '';

  // Strip leading zeros unless it's just '0'
  intPart = intPart.replace(/^0+(?=\d)/, '');
  if (intPart === '') intPart = hasDot ? '0' : '';

  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  
  if (hasDot) {
    return `${formattedInt}.${decPart}`;
  }
  return formattedInt;
}

/**
 * On blur, formats as standard peso display with 2 decimal places (e.g. "527,257" -> "527,257.00").
 */
export function formatMoneyOnBlur(raw: string): string {
  if (!raw || !raw.trim()) return '';
  const cents = parsePesos(raw);
  if (cents === null) return raw;
  return formatPesos(cents, false);
}
