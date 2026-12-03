import { describe, it, expect } from "vitest";
import {
  computeLaborLine,
  laborBaseAmount,
  laborServiceRecord,
  normalizeLabor,
  PRESET_LABOR_DESCRIPTIONS,
  DEFAULT_LABOR_DESCRIPTION,
  type PowLabor,
} from "../powLabor";
import {
  computeRowPricing,
  resolveRates,
  summarizePricing,
  summaryLineText,
  type PricingOptions,
} from "../powPricing";
import { isLaborOn } from "../../components/vault/templates/SectionViScheduleOfRequirements";

const opts: PricingOptions = { vatable: true, mcitOn: false };
const rates = resolveRates({ ocmAuto: true }, "GOODS", 12, 2);
const item = { materialCost: 100000, quantity: 1, rates };
const labor35: PowLabor = { description: DEFAULT_LABOR_DESCRIPTION, mode: "pct", pct: 35, amount: 0 };

describe("labor amount", () => {
  it("pct of total materials, or a fixed amount, rounded to centavos", () => {
    expect(laborBaseAmount(labor35, 100000)).toBe(35000);
    expect(laborBaseAmount({ ...labor35, pct: 12.345 }, 1000)).toBe(123.45);
    expect(laborBaseAmount({ ...labor35, mode: "amount", amount: 2500.555 }, 999999)).toBe(2500.56);
    expect(laborBaseAmount(null, 100000)).toBe(0);
  });

  it("old documents have no labor", () => {
    expect(normalizeLabor(undefined)).toBeNull();
    expect(normalizeLabor(null)).toBeNull();
    expect(normalizeLabor("junk")).toBeNull();
    expect(normalizeLabor({ description: "x", mode: "amount", amount: 10 })).toMatchObject({ mode: "amount", amount: 10 });
  });

  it("keeps the preset descriptions", () => {
    expect(PRESET_LABOR_DESCRIPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(PRESET_LABOR_DESCRIPTIONS.find((p) => p.pct === 35)?.text).toContain("35% of Materials Cost");
  });
});

describe("labor priced as its own line", () => {
  it("gets OCM, W.Tax, EW.Tax, RET and VAT, but no W.M / warranty / delivery", () => {
    const l = computeLaborLine(labor35, 100000, "GOODS", 12, 2, opts)!;
    expect(l.base).toBe(35000);
    expect(l.result.ocmCost).toBe(4200);
    expect(l.result.wTaxCost).toBe(1750);
    expect(l.result.ewTaxCost).toBe(350);
    expect(l.result.retentionCost).toBe(1750);
    expect(l.result.markupCost).toBe(0);
    expect(l.result.equipWarrantyCost).toBe(0);
    expect(l.result.deliveryCost).toBe(0);
    expect(l.result.subtotal).toBe(43050);
    expect(l.result.vatCost).toBe(5166);
    expect(l.result.totalCost).toBe(48216);
  });

  it("MCIT follows the global switch", () => {
    const on = computeLaborLine(labor35, 100000, "GOODS", 12, 2, { ...opts, mcitOn: true })!;
    expect(on.result.mcitCost).toBe(964.32);
    expect(on.result.totalCost).toBe(49180.32);
  });

  it("no labor => no line", () => {
    expect(computeLaborLine(null, 100000, "GOODS", 12, 2, opts)).toBeNull();
    expect(computeLaborLine(labor35, 0, "GOODS", 12, 2, opts)).toBeNull();
  });
});

describe("labor in the totals / bottom summary", () => {
  const rowRes = computeRowPricing(item, opts);
  const rowIn = { materialCost: 100000, rates, result: rowRes };

  it("without labor nothing about labor appears", () => {
    const s = summarizePricing([rowIn], opts);
    expect(s.totalLabor).toBe(0);
    expect(s.lines.some((l) => l.key === "labor")).toBe(false);
    expect(s.grandTotal).toBe(183680);
  });

  it("with labor: Total Labor line, labor flows into the grand total and shared lines", () => {
    const l = computeLaborLine(labor35, 100000, "GOODS", 12, 2, opts)!;
    const s = summarizePricing(
      [rowIn, { materialCost: l.base, labor: { pctText: l.pctText }, rates: l.rates, result: l.result }],
      opts,
    );
    expect(s.totalMaterial).toBe(100000);
    expect(s.totalLabor).toBe(35000);
    expect(s.totalDirect).toBe(135000);
    expect(s.grandTotal).toBe(231896);
    const labor = s.lines.find((x) => x.key === "labor")!;
    expect(summaryLineText(labor)).toBe("Total Labor (35% of materials)");
    expect(labor.amount).toBe(35000);
    // markup / warranty / delivery describe items only (labor does not carry them)
    expect(s.lines.find((x) => x.key === "markup")!.pct).toBe("10%");
    expect(s.lines.find((x) => x.key === "delivery")!.pct).toBe("6%");
    expect(s.lines.find((x) => x.key === "delivery")!.amount).toBe(6000);
    // everything still reconciles to the grand total
    const recon = s.totalDirect + s.totalOcm + s.totalTaxes + s.totalRetention + s.totalMarkup + s.totalEquipWarranty + s.totalDelivery + s.totalMcit;
    expect(Math.abs(recon - s.grandTotal)).toBeLessThan(0.05);
    expect(s.lines.map((x) => x.key).slice(0, 3)).toEqual(["materials", "labor", "delivery"]);
  });
});

describe("Section VI labor/services record", () => {
  it("labor present => enabled with the priced amount", () => {
    const r = laborServiceRecord(labor35, 48216);
    expect(r.enabled).toBe(true);
    expect(r.computedAmount).toBe(48216);
    expect(r.customAmount).toBe("48,216.00");
    expect(r.percentage).toBe(35);
    expect(r.description).toBe(DEFAULT_LABOR_DESCRIPTION);
    expect(isLaborOn(r.percentage, r.customAmount)).toBe(true);
  });

  it("fixed-amount labor => enabled via the custom amount", () => {
    const r = laborServiceRecord({ description: "Installers", mode: "amount", pct: 0, amount: 5000 }, 6000);
    expect(r.enabled).toBe(true);
    expect(r.percentage).toBe(0);
    expect(r.computedAmount).toBe(6000);
  });

  it("no labor (or removed) => disabled and zero, no phantom row", () => {
    for (const r of [laborServiceRecord(null, 0), laborServiceRecord(labor35, 0)]) {
      expect(r.enabled).toBe(false);
      expect(r.computedAmount).toBe(0);
      expect(r.customAmount).toBe("");
      expect(r.percentage).toBe(0);
      expect(isLaborOn(r.percentage, r.customAmount)).toBe(false);
    }
  });
});

describe("POW.tsx wiring", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const src = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../../components/vault/templates/POW.tsx"),
    "utf8",
  ) as string;

  it("the Add Labor button exists once, immediately before the Add POW Item button", () => {
    const opens = src.split("onClick={openLaborModal}").length - 1;
    expect(opens).toBe(1);
    const labor = src.indexOf("onClick={openLaborModal}");
    const addItem = src.indexOf("onClick={handleAddItem}");
    expect(labor).toBeGreaterThan(0);
    expect(addItem).toBeGreaterThan(labor);
    expect(addItem - labor).toBeLessThan(1200);
  });

  it("VAT-included toggle is gone", () => {
    expect(src).not.toContain("VAT included");
    expect(src).not.toContain("vatIncluded");
  });
});
