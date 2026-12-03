/**
 * Pure POW / Quotation pricing math (no React, no DOM).
 *
 * Money rule: every line is rounded to centavos, half-up, at LINE level, and
 * totals are sums of already-rounded lines, so printed rows always add up.
 *
 * Direct cost D = MATERIALS ONLY (M) for every item row. Per-row labor and equipment are not inputs:
 * any laborCost / equipmentCost still stored on documents saved by older versions is IGNORED (treated
 * as 0) so no hidden amount can silently inflate a price. Optional sheet-level LABOR (utils/powLabor.ts)
 * is priced as one extra line through the same function (OCM, W.Tax, EW.Tax, RET, VAT, MCIT; no W.M,
 * warranty or delivery) and summed in through `labor` rows of summarizePricing.
 *
 * Row build-up (all percentages are of the row's direct cost D = M unless noted):
 *   OCM        = D x ocm%              (tiered by total direct cost, see OCM_TIERS)
 *   W.Tax      = D x wTax%             (5%)
 *   EW.Tax     = D x ewTax%            (1% Goods, 2% Infra)
 *   Retention  = D x ret%              (5%)
 *   W.M markup = M x markup%           (10%, "markup on materials")
 *   Warranty   = M x warranty%         (25%, "warranty equipment")
 *   Delivery   = D x delivery%         (6%, "shipping for equipment")
 *   Subtotal   = D + all of the above
 *   VAT        = Subtotal x 12%        (always on top of the subtotal)
 *   MCIT       = (Subtotal + VAT on top) x row MCIT%  (default 2%; global ON/OFF switch; OFF = 0)
 */

export type PowCategory = "GOODS" | "INFRA";

/** Half-up rounding to centavos that is immune to binary drift (1.005 -> 1.01). */
export function roundCentavos(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const abs = Math.abs(n);
  const cents = Math.round(Number((abs * 100).toPrecision(12)));
  const r = cents / 100;
  return n < 0 ? -r : r;
}

const r2 = roundCentavos;

// --- OCM tiers --------------------------------------------------------------

export interface OcmTier {
  /** Inclusive upper bound of the total direct cost (PHP). */
  upTo: number;
  rate: number;
  label: string;
}

export const OCM_TIERS: readonly OcmTier[] = [
  { upTo: 5_000_000, rate: 12, label: "up to ₱5M" },
  { upTo: 50_000_000, rate: 9, label: "above ₱5M up to ₱50M" },
  { upTo: 150_000_000, rate: 7, label: "above ₱50M up to ₱150M" },
  { upTo: Infinity, rate: 6, label: "above ₱150M" },
];

/** Tier for a total direct cost / ABC. Boundaries are inclusive on the lower tier (5,000,000 -> 12%). */
export function ocmTierFor(basis: number): OcmTier {
  const b = r2(Math.max(0, basis || 0));
  return OCM_TIERS.find((t) => b <= t.upTo) ?? OCM_TIERS[OCM_TIERS.length - 1];
}

export const ocmRateFor = (basis: number): number => ocmTierFor(basis).rate;

// --- Rate defaults -----------------------------------------------------------

export interface PowRateDefaults {
  wTaxRate: number;
  ewTaxRate: number;
  vatRate: number;
  retentionRate: number;
  markupRate: number;
  equipWarrantyRate: number;
  deliveryRate: number;
  mcitRate: number;
}

export function defaultRates(category: PowCategory): PowRateDefaults {
  return {
    wTaxRate: 5,
    ewTaxRate: category === "INFRA" ? 2 : 1,
    vatRate: 12,
    retentionRate: 5,
    markupRate: 10,
    equipWarrantyRate: 25,
    deliveryRate: 6,
    mcitRate: 2,
  };
}

/** Item-level rate fields as stored on a PowItem (all optional, old data stays valid). */
export interface RateFields {
  ocmRate?: number;
  /** Per-row MCIT %. Missing on old rows => the document's global MCIT rate. */
  mcitRate?: number;
  /** true = follow the OCM tier; undefined/false on saved data = keep the stored ocmRate. */
  ocmAuto?: boolean;
  taxRate?: number; // W.Tax
  profitRate?: number; // EW.Tax (legacy field name)
  vatRate?: number;
  retentionRate?: number;
  warrantyRate?: number; // W.M markup on materials (legacy field name)
  equipWarrantyRate?: number;
  deliveryRate?: number;
}

export interface ResolvedRates {
  ocmRate: number;
  ocmAuto: boolean;
  wTaxRate: number;
  ewTaxRate: number;
  vatRate: number;
  retentionRate: number;
  markupRate: number;
  equipWarrantyRate: number;
  deliveryRate: number;
  mcitRate: number;
}

const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;

export function resolveRates(
  item: RateFields,
  category: PowCategory,
  ocmTierRate: number,
  mcitFallback: number = 2,
): ResolvedRates {
  const d = defaultRates(category);
  const ocmAuto = item.ocmAuto === true;
  return {
    ocmAuto,
    ocmRate: ocmAuto ? ocmTierRate : num(item.ocmRate, ocmTierRate),
    wTaxRate: num(item.taxRate, d.wTaxRate),
    ewTaxRate: num(item.profitRate, d.ewTaxRate),
    vatRate: num(item.vatRate, d.vatRate),
    retentionRate: num(item.retentionRate, d.retentionRate),
    markupRate: num(item.warrantyRate, d.markupRate),
    equipWarrantyRate: num(item.equipWarrantyRate, d.equipWarrantyRate),
    deliveryRate: num(item.deliveryRate, d.deliveryRate),
    mcitRate: num(item.mcitRate, mcitFallback),
  };
}

/** Rate fields for a brand-new row / "apply auto rates" (everything automatic). */
export function autoRateFields(category: PowCategory): Required<RateFields> {
  const d = defaultRates(category);
  return {
    ocmRate: 0,
    ocmAuto: true,
    taxRate: d.wTaxRate,
    profitRate: d.ewTaxRate,
    vatRate: d.vatRate,
    retentionRate: d.retentionRate,
    warrantyRate: d.markupRate,
    equipWarrantyRate: d.equipWarrantyRate,
    deliveryRate: d.deliveryRate,
    mcitRate: d.mcitRate,
  };
}

/** Re-applies every automatic rate to all rows (user chose Goods/Infra, or pressed "Auto rates"). */
export function applyAutoRates<T extends RateFields>(items: T[], category: PowCategory): T[] {
  const auto = autoRateFields(category);
  return items.map((it) => ({ ...it, ...auto, ocmRate: it.ocmRate ?? 0 }));
}

/**
 * Saved data from before the pricing rework has no `ratesVersion`. Keep its totals close to what the
 * user saw: new columns default to 0 (not 25%/6%) and the old "5%" final-VAT default becomes 12%.
 */
export function migrateLegacyItems<T extends RateFields>(items: T[]): T[] {
  return items.map((it) => ({
    ...it,
    equipWarrantyRate: it.equipWarrantyRate ?? 0,
    deliveryRate: it.deliveryRate ?? 0,
    warrantyRate: it.warrantyRate ?? 0,
    retentionRate: it.retentionRate ?? 0,
    vatRate: it.vatRate === undefined || it.vatRate === 5 ? 12 : it.vatRate,
  }));
}

// --- Row pricing ---------------------------------------------------------------

/**
 * Lines the user may switch off per document ("remove taxes"). VAT is controlled by `vatable` and MCIT by `mcitOn`
 * (the existing switches); every other add-on is switched off through `excluded`.
 */
export type ExcludableLine = "ocm" | "wTax" | "ewTax" | "retention" | "markup" | "warranty" | "delivery";
export const EXCLUDABLE_LINES: readonly ExcludableLine[] = [
  "ocm",
  "wTax",
  "ewTax",
  "retention",
  "markup",
  "warranty",
  "delivery",
];

/** Keeps only known line keys (saved data may contain anything). */
export function normalizeExcluded(v: unknown): ExcludableLine[] {
  if (!Array.isArray(v)) return [];
  return EXCLUDABLE_LINES.filter((k) => v.includes(k));
}

export interface PricingOptions {
  /** false = Non-VAT tax regime (VAT line is 0). */
  vatable: boolean;
  /** Global MCIT switch: OFF => every row's MCIT is 0; ON => each row uses its own MCIT%. */
  mcitOn: boolean;
  /** Add-on lines switched off for this document: their rate is treated as 0 everywhere (rows, totals, print). */
  excluded?: readonly ExcludableLine[];
}

export interface PricingRowInput {
  materialCost: number;
  quantity: number;
  rates: ResolvedRates;
  /** Manual unit price override; total = unit x qty and the build-up is solved backwards. */
  customUnitCost?: number;
}

export interface PricingRowResult {
  directCost: number;
  ocmCost: number;
  wTaxCost: number;
  ewTaxCost: number;
  retentionCost: number;
  markupCost: number;
  equipWarrantyCost: number;
  deliveryCost: number;
  /** Total before VAT / MCIT. */
  subtotal: number;
  vatCost: number;
  mcitCost: number;
  /** Everything that sits on top of the direct cost (total - direct). */
  indirectCost: number;
  totalCost: number;
  unitCost: number;
}

const nn = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

const isOff = (opts: PricingOptions, k: ExcludableLine): boolean => !!opts.excluded?.includes(k);

function buildLines(M: number, rates: ResolvedRates, opts: PricingOptions) {
  const D = M;
  const pct = (k: ExcludableLine, base: number, rate: number) => (isOff(opts, k) ? 0 : r2((base * rate) / 100));
  const ocm = pct("ocm", D, rates.ocmRate);
  const wTax = pct("wTax", D, rates.wTaxRate);
  const ewTax = pct("ewTax", D, rates.ewTaxRate);
  const retention = pct("retention", D, rates.retentionRate);
  const markup = pct("markup", M, rates.markupRate);
  const equipWarranty = pct("warranty", M, rates.equipWarrantyRate);
  const delivery = pct("delivery", D, rates.deliveryRate);
  const subtotal = r2(D + ocm + wTax + ewTax + retention + markup + equipWarranty + delivery);
  const vatPct = rates.vatRate / 100;
  const vat = opts.vatable ? r2(subtotal * vatPct) : 0;
  const preMcit = r2(subtotal + vat);
  const mcit = opts.mcitOn ? r2((preMcit * rates.mcitRate) / 100) : 0;
  return { D, ocm, wTax, ewTax, retention, markup, equipWarranty, delivery, subtotal, vat, mcit, total: r2(preMcit + mcit) };
}

export function computeRowPricing(row: PricingRowInput, opts: PricingOptions): PricingRowResult {
  const M = r2(nn(row.materialCost));
  const qty = nn(row.quantity) || 1;
  const custom = nn(row.customUnitCost);

  let k = 1;
  let target = 0;
  if (custom > 0) {
    target = r2(custom * qty);
    const base = buildLines(M, row.rates, opts).total;
    k = base > 0 ? target / base : 1;
  }
  const s = buildLines(r2(M * k), row.rates, opts);

  let direct = s.D;
  let total = s.total;
  if (custom > 0) {
    // Solve direct cost backwards so lines + direct add up to the quoted total exactly.
    total = target;
    const others =
      s.ocm + s.wTax + s.ewTax + s.retention + s.markup + s.equipWarranty + s.delivery + s.vat + s.mcit;
    direct = r2(target - others);
  }

  return {
    directCost: direct,
    ocmCost: s.ocm,
    wTaxCost: s.wTax,
    ewTaxCost: s.ewTax,
    retentionCost: s.retention,
    markupCost: s.markup,
    equipWarrantyCost: s.equipWarranty,
    deliveryCost: s.delivery,
    subtotal: s.subtotal,
    vatCost: s.vat,
    mcitCost: s.mcit,
    indirectCost: r2(total - direct),
    totalCost: total,
    unitCost: r2(total / qty),
  };
}

// --- Totals / bottom summary -----------------------------------------------------

/** "9%" for one rate, "7%-12%" when rows differ. */
export function describeRates(values: number[]): string {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length === 0) return "0%";
  const fmt = (n: number) => `${+n.toFixed(2)}%`;
  const lo = Math.min(...v);
  const hi = Math.max(...v);
  return lo === hi ? fmt(lo) : `${fmt(lo)}–${fmt(hi)}`;
}

export interface SummaryLine {
  key: string;
  /** Label WITHOUT the percentage. */
  label: string;
  /** Percentage text, "" when the line has no rate. */
  pct: string;
  amount: number;
}

export interface PricingSummary {
  totalMaterial: number;
  /** Labor base amount (0 when no labor was added). */
  totalLabor: number;
  totalDirect: number;
  totalOcm: number;
  totalWTax: number;
  totalEwTax: number;
  totalVat: number;
  totalTaxes: number;
  totalRetention: number;
  totalMarkup: number;
  totalEquipWarranty: number;
  totalDelivery: number;
  totalMcit: number;
  grandTotal: number;
  /** The bottom-of-sheet block, in the order the estimator reads it. */
  lines: SummaryLine[];
}

export interface SummaryRowInput {
  /** Materials for an item row; the labor base amount for the labor line. */
  materialCost: number;
  /** Marks the optional sheet-level labor line (counted as Total Labor, not as materials). */
  labor?: { pctText: string };
  rates: ResolvedRates;
  result: PricingRowResult;
}

const sum = (xs: number[]): number => r2(xs.reduce((a, b) => a + b, 0));

/** Document-level discount, applied to the direct (material) cost BEFORE every tax / add-on line. */
export interface DiscountSpec {
  type: "percent" | "amount";
  value: number;
}

export const NO_DISCOUNT: DiscountSpec = { type: "percent", value: 0 };

export function normalizeDiscount(v: unknown): DiscountSpec {
  const o = (v && typeof v === "object" ? v : {}) as Partial<DiscountSpec>;
  const type = o.type === "amount" ? "amount" : "percent";
  const raw = typeof o.value === "number" && Number.isFinite(o.value) && o.value > 0 ? o.value : 0;
  return { type, value: type === "percent" ? Math.min(100, raw) : raw };
}

/** Total discount (centavo-exact pesos) for a base amount; never negative, never above the base. */
export function discountAmountFor(base: number, d?: DiscountSpec | null): number {
  const b = r2(Math.max(0, base || 0));
  if (!d || !(d.value > 0) || b <= 0) return 0;
  const raw = d.type === "percent" ? r2((b * Math.min(100, d.value)) / 100) : r2(d.value);
  return Math.min(b, raw);
}

/**
 * Spreads the document discount over the rows proportionally to their amount. Each share is rounded to centavos and
 * the rounding residue goes to the largest row, so the shares add up to the discount EXACTLY.
 * Rows flagged in `skip` (a manually typed unit price) take no part and keep their price.
 */
export function allocateDiscount(
  values: number[],
  d?: DiscountSpec | null,
  skip: boolean[] = [],
): { net: number[]; shares: number[]; discount: number } {
  const v = values.map((x) => r2(nn(x)));
  const base = v.map((x, i) => (skip[i] ? 0 : x));
  const total = sum(base);
  const discount = discountAmountFor(total, d);
  const shares = base.map(() => 0);
  if (discount > 0 && total > 0) {
    base.forEach((x, i) => {
      shares[i] = r2((discount * x) / total);
    });
    const residue = r2(discount - sum(shares));
    if (residue !== 0) {
      let big = 0;
      base.forEach((x, i) => {
        if (x > base[big]) big = i;
      });
      shares[big] = r2(shares[big] + residue);
    }
  }
  return { net: v.map((x, i) => r2(x - shares[i])), shares, discount: sum(shares) };
}

/** "10%" or "fixed amount": the text that follows "Less: Discount" on the sheet. */
export function discountLabel(d?: DiscountSpec | null): string {
  if (!d || !(d.value > 0)) return "";
  return d.type === "percent" ? `${+d.value.toFixed(2)}%` : "fixed amount";
}

export interface PricingDiscount {
  /** Materials before the discount. */
  gross: number;
  /** Discount actually taken off (positive). */
  amount: number;
  /** "10%" / "fixed amount". */
  label: string;
}

export function summarizePricing(
  rows: SummaryRowInput[],
  opts: PricingOptions,
  discount?: PricingDiscount,
): PricingSummary {
  const itemRows = rows.filter((r) => !r.labor);
  const laborRows = rows.filter((r) => r.labor);
  const totalMaterial = sum(itemRows.map((r) => nn(r.materialCost)));
  const totalLabor = sum(laborRows.map((r) => nn(r.materialCost)));
  const totalDirect = sum(rows.map((r) => r.result.directCost));
  const totalOcm = sum(rows.map((r) => r.result.ocmCost));
  const totalWTax = sum(rows.map((r) => r.result.wTaxCost));
  const totalEwTax = sum(rows.map((r) => r.result.ewTaxCost));
  const totalVat = sum(rows.map((r) => r.result.vatCost));
  const totalRetention = sum(rows.map((r) => r.result.retentionCost));
  const totalMarkup = sum(rows.map((r) => r.result.markupCost));
  const totalEquipWarranty = sum(rows.map((r) => r.result.equipWarrantyCost));
  const totalDelivery = sum(rows.map((r) => r.result.deliveryCost));
  const totalMcit = sum(rows.map((r) => r.result.mcitCost));
  const grandTotal = sum(rows.map((r) => r.result.totalCost));
  const totalTaxes = r2(totalWTax + totalEwTax + totalVat);

  // markup / warranty / delivery never apply to labor, so they describe item rows only
  const rate = (pick: (x: ResolvedRates) => number, itemsOnly = false) =>
    describeRates((itemsOnly ? itemRows : rows).map((r) => pick(r.rates)));
  const vatPct = opts.vatable ? rate((x) => x.vatRate) : "0%";
  const off = (k: ExcludableLine) => isOff(opts, k);
  const hasDiscount = !!discount && discount.amount > 0;
  const taxParts = [
    ...(off("wTax") ? [] : [`W.Tax ${rate((x) => x.wTaxRate)}`]),
    ...(off("ewTax") ? [] : [`EW.Tax ${rate((x) => x.ewTaxRate)}`]),
    `VAT ${vatPct}`,
  ];

  const lines: SummaryLine[] = [
    ...(hasDiscount
      ? [
          { key: "gross", label: "Gross Material Cost", pct: "", amount: discount!.gross },
          { key: "discount", label: "Less: Discount", pct: discount!.label, amount: -discount!.amount },
        ]
      : []),
    { key: "materials", label: hasDiscount ? "Net Material Based" : "Total Material Based", pct: "", amount: totalMaterial },
    ...(totalLabor > 0
      ? [{ key: "labor", label: "Total Labor", pct: laborRows[0].labor!.pctText, amount: totalLabor }]
      : []),
    ...(off("delivery")
      ? []
      : [
          {
            key: "delivery",
            label: "Total Shipping for Equipment (Delivery)",
            pct: rate((x) => x.deliveryRate, true),
            amount: totalDelivery,
          },
        ]),
    ...(off("wTax") && off("ewTax") && !opts.vatable
      ? []
      : [{ key: "taxes", label: "Total Taxes", pct: taxParts.join(" + "), amount: totalTaxes }]),
    ...(off("retention")
      ? []
      : [{ key: "retention", label: "Total Retention", pct: rate((x) => x.retentionRate), amount: totalRetention }]),
    ...(off("markup")
      ? []
      : [{ key: "markup", label: "Markup on Materials (W.M)", pct: rate((x) => x.markupRate, true), amount: totalMarkup }]),
    ...(off("ocm") ? [] : [{ key: "ocm", label: "Total OCM", pct: rate((x) => x.ocmRate), amount: totalOcm }]),
    ...(off("warranty")
      ? []
      : [
          {
            key: "warranty",
            label: "Total Warranty (Equipment)",
            pct: rate((x) => x.equipWarrantyRate, true),
            amount: totalEquipWarranty,
          },
        ]),
  ];
  if (opts.mcitOn) {
    lines.push({ key: "mcit", label: "MCIT (on final total)", pct: rate((x) => x.mcitRate), amount: totalMcit });
  }

  return {
    totalMaterial,
    totalLabor,
    totalDirect,
    totalOcm,
    totalWTax,
    totalEwTax,
    totalVat,
    totalTaxes,
    totalRetention,
    totalMarkup,
    totalEquipWarranty,
    totalDelivery,
    totalMcit,
    grandTotal,
    lines,
  };
}

/** "Total OCM (9%)" - label with its percentage as it must print. */
export function summaryLineText(line: SummaryLine): string {
  return line.pct ? `${line.label} (${line.pct})` : line.label;
}

// --- Account gating --------------------------------------------------------------

/** The approval row / AMO-President check is only meaningful once a second account exists. */
export function shouldShowApprovalWorkflow(userCount: number | undefined | null): boolean {
  return (userCount ?? 0) > 1;
}
