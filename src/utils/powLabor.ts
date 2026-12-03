/**
 * Optional sheet-level LABOR line for the POW / Quotation (opt-in via the "Add Labor" toolbar button).
 *
 * Design: item rows stay materials-only. Labor is one extra line of the sheet:
 *   base   = pct% of total materials, or a fixed amount (user's choice)
 *   priced = same build-up as a row, with direct cost = base, but WITHOUT W.M mark up, warranty or
 *            delivery (those are for the materials/equipment): OCM (tier), W.Tax, EW.Tax, RET, VAT, MCIT.
 * No labor => nothing about labor exists in totals, print or Section VI.
 */
import {
  computeRowPricing,
  resolveRates,
  roundCentavos,
  type PowCategory,
  type PricingOptions,
  type PricingRowResult,
  type ResolvedRates,
} from "./powPricing";
import {
  buildServicesRecord,
  type ScheduleItem,
} from "../components/vault/templates/SectionViScheduleOfRequirements";

export interface PowLabor {
  description: string;
  /** "pct" = pct% of total materials, "amount" = fixed peso amount. */
  mode: "pct" | "amount";
  pct: number;
  amount: number;
  /** Optional hand-typed "amount in words" (empty = generated automatically). */
  wordsOverride?: string;
}

export const DEFAULT_LABOR_DESCRIPTION =
  "Logistic, Delivery, Labor, Installation, Cable Pulling, Rough-ins, Cloud Service, Mobile Configuration and User Restriction, Commissioning (35% of Materials Cost) - All kinds of taxes included";

export const LABOR_PCT_PRESETS = [10, 15, 20, 25, 30, 35, 40] as const;

export const PRESET_LABOR_DESCRIPTIONS = [
  { label: "Full Logistics, Labor & Commissioning (35%)", pct: 35, text: DEFAULT_LABOR_DESCRIPTION },
  {
    label: "Technical Labor & Cable Pulling (30%)",
    pct: 30,
    text: "Technical Labor, Cable Pulling, Termination, Rough-ins, Testing and Commissioning Services (30% of Materials Cost) - All statutory taxes included",
  },
  {
    label: "Civil Works Skilled & Technical Labor (25%)",
    pct: 25,
    text: "Skilled & Semi-Skilled Construction Labor, Equipment Handling, Field Operations and Safety Supervision (25% of Materials Cost)",
  },
  {
    label: "Engineering Supervision & Testing (15%)",
    pct: 15,
    text: "Professional Engineering Services, Technical Supervision, QA/QC Inspection, and Statutory Commissioning (15% of Materials Cost)",
  },
] as const;

/** Validates stored data (old docs have none -> null). */
export function normalizeLabor(raw: unknown): PowLabor | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
  const labor: PowLabor = {
    description: typeof r.description === "string" ? r.description : "",
    mode: r.mode === "amount" ? "amount" : "pct",
    pct: n(r.pct),
    amount: n(r.amount),
    ...(typeof r.wordsOverride === "string" && r.wordsOverride.trim() ? { wordsOverride: r.wordsOverride } : {}),
  };
  return labor;
}

/** Labor before taxes. */
export function laborBaseAmount(labor: PowLabor | null | undefined, totalMaterial: number): number {
  if (!labor) return 0;
  return labor.mode === "amount"
    ? roundCentavos(labor.amount)
    : roundCentavos((Math.max(0, totalMaterial) * labor.pct) / 100);
}

/** Percent text shown next to "Total Labor". */
export function laborPctText(labor: PowLabor): string {
  return labor.mode === "pct" ? `${+labor.pct.toFixed(2)}% of materials` : "fixed amount";
}

export interface LaborLine {
  base: number;
  rates: ResolvedRates;
  result: PricingRowResult;
  pctText: string;
}

/** Labor priced as one line, or null when there is no labor (or it is zero). */
export function computeLaborLine(
  labor: PowLabor | null | undefined,
  totalMaterial: number,
  category: PowCategory,
  ocmTierRate: number,
  mcitFallback: number,
  opts: PricingOptions,
): LaborLine | null {
  const base = laborBaseAmount(labor, totalMaterial);
  if (!labor || !(base > 0)) return null;
  const rates = resolveRates(
    { ocmAuto: true, warrantyRate: 0, equipWarrantyRate: 0, deliveryRate: 0 },
    category,
    ocmTierRate,
    mcitFallback,
  );
  const result = computeRowPricing({ materialCost: base, quantity: 1, rates }, opts);
  return { base, rates, result, pctText: laborPctText(labor) };
}

/**
 * Section VI "labor / services" record (bidocs_sec_vi_services_*). With labor: enabled, amount = the
 * priced labor total. Without labor: disabled and zero, so no phantom labor row. Shape comes from the
 * Section VI module's own buildServicesRecord.
 */
export function laborServiceRecord(labor: PowLabor | null | undefined, laborTotal: number) {
  const on = !!labor && laborTotal > 0;
  const amountText = on
    ? laborTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "";
  return buildServicesRecord(
    [] as ScheduleItem[],
    labor?.description || "",
    on && labor!.mode === "pct" ? labor!.pct : 0,
    amountText,
  );
}
