/**
 * "How to read this sheet" legend for the POW / Quotation matrix.
 * Every explanation mirrors utils/powPricing.ts (what each % is applied to). The worked example is
 * computed by the real pricing function, so the legend can never drift from the math.
 */
import { computeRowPricing, defaultRates, ocmRateFor, resolveRates, OCM_TIERS } from "./powPricing";

/** Column headers of the POW matrix (screen and print), in display order. */
export const POW_MATRIX_COLUMN_KEYS = [
  "Direct Cost",
  "OCM%",
  "W.Tax%",
  "EW.TAX%",
  "VAT%",
  "RET%",
  "W.M%",
  "Warr.%",
  "Deliv.%",
  "Total Cost",
  "MCIT%",
  "Unit Cost",
  "% Wt",
] as const;

export interface LegendEntry {
  /** Same text as the matrix column header. */
  key: (typeof POW_MATRIX_COLUMN_KEYS)[number];
  /** Full name. */
  name: string;
  /** Plain-English meaning in the bidding context. */
  meaning: string;
  /** Exactly how this sheet computes it. */
  how: string;
}

const peso = (n: number): string =>
  "₱" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const tiers = OCM_TIERS.map((t) => `${t.rate}% ${t.label}`).join("; ");

export const POW_LEGEND: readonly LegendEntry[] = [
  {
    key: "Direct Cost",
    name: "Direct Cost (EDC)",
    meaning: "The actual cost of the materials or goods for the line item, before any add-ons.",
    how: "Equals the Materials amount you enter. Every % below is applied to it.",
  },
  {
    key: "OCM%",
    name: "Overhead, Contingencies & Miscellaneous",
    meaning: "Indirect costs of running the job (office, risks, small unexpected items) added on top of the direct cost.",
    how: `Direct Cost × OCM%. Set automatically from the total direct cost of the whole sheet: ${tiers}. You may type another % on a row (A restores the automatic tier).`,
  },
  {
    key: "W.Tax%",
    name: "Withholding Tax",
    meaning: "Tax the government withholds from the payment to the supplier or contractor.",
    how: "Direct Cost × 5%, built into the price as its own line.",
  },
  {
    key: "EW.TAX%",
    name: "Expanded Withholding Tax",
    meaning: "A second withholding tax whose rate depends on the kind of project.",
    how: "Direct Cost × 1% for Goods & Services, or × 2% for Infrastructure (follows your Goods / Infra choice).",
  },
  {
    key: "VAT%",
    name: "Value Added Tax",
    meaning: "12% VAT charged on the price.",
    how: "12% of the subtotal (Direct Cost plus every line before VAT), always added on top of the price. Non-VAT regime: 0%.",
  },
  {
    key: "RET%",
    name: "Retention Money",
    meaning: "A part of the contract price the procuring entity keeps as a guarantee (warranty) until the work or delivery is accepted and the money is released.",
    how: "Direct Cost × 5%, included in the price as its own line.",
  },
  {
    key: "W.M%",
    name: "Mark Up (W.M)",
    meaning: "The supplier's profit margin on the materials.",
    how: "Materials × 10% by default; raise or lower it per row.",
  },
  {
    key: "Warr.%",
    name: "Warranty (Equipment)",
    meaning: "Cost of the supplier's warranty on the equipment or goods delivered.",
    how: "Materials × 25% by default.",
  },
  {
    key: "Deliv.%",
    name: "Delivery / Shipping",
    meaning: "Cost of bringing the items to the delivery site.",
    how: "Direct Cost × 6% by default.",
  },
  {
    key: "Total Cost",
    name: "Total Cost",
    meaning: "The full price of the line item.",
    how: "Direct Cost + OCM + W.Tax + EW.Tax + RET + W.M + Warr. + Deliv. + VAT (unless included) + MCIT (if ON). Every line is rounded to centavos.",
  },
  {
    key: "MCIT%",
    name: "Minimum Corporate Income Tax",
    meaning: "A 2% tax on a company's gross income that applies even when it has no profit.",
    how: "Row Total (after VAT) × MCIT%, default 2%. Only when the MCIT switch is ON; OFF means 0 on every row. It is added to the final total.",
  },
  {
    key: "Unit Cost",
    name: "Unit Cost",
    meaning: "The price of one unit (piece, lot, meter, etc.).",
    how: "Total Cost ÷ Qty. If you type your own unit cost, Total = Unit Cost × Qty and the lines are worked backwards from it.",
  },
  {
    key: "% Wt",
    name: "Percent Weight",
    meaning: "How big this line is compared with the whole sheet.",
    how: "Row Total Cost ÷ Grand Total × 100.",
  },
];

/** One worked example (Goods defaults, ₱100,000 materials, MCIT ON), computed by the real pricing code. */
export function legendExample(): string {
  const d = defaultRates("GOODS");
  const rates = resolveRates({ ocmAuto: true }, "GOODS", ocmRateFor(100_000), d.mcitRate);
  const r = computeRowPricing(
    { materialCost: 100_000, quantity: 1, rates },
    { vatable: true, mcitOn: true },
  );
  return (
    `Example (Goods): Materials ${peso(100_000)} → OCM ${rates.ocmRate}% ${peso(r.ocmCost)} + W.Tax ${rates.wTaxRate}% ${peso(r.wTaxCost)} ` +
    `+ EW.Tax ${rates.ewTaxRate}% ${peso(r.ewTaxCost)} + RET ${rates.retentionRate}% ${peso(r.retentionCost)} + W.M ${rates.markupRate}% ${peso(r.markupCost)} ` +
    `+ Warr. ${rates.equipWarrantyRate}% ${peso(r.equipWarrantyCost)} + Deliv. ${rates.deliveryRate}% ${peso(r.deliveryCost)} ` +
    `= ${peso(r.subtotal)}; VAT 12% ${peso(r.vatCost)} → ${peso(r.subtotal + r.vatCost)}; MCIT ${rates.mcitRate}% ${peso(r.mcitCost)} → Total Cost ${peso(r.totalCost)}.`
  );
}
