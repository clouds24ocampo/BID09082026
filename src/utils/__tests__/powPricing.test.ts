import { describe, it, expect } from "vitest";
import {
  roundCentavos,
  ocmTierFor,
  ocmRateFor,
  defaultRates,
  resolveRates,
  applyAutoRates,
  migrateLegacyItems,
  computeRowPricing,
  summarizePricing,
  describeRates,
  summaryLineText,
  shouldShowApprovalWorkflow,
  type PricingOptions,
  type RateFields,
} from "../powPricing";
import { computePageSlices } from "../powExport";

const opts: PricingOptions = { vatable: true, mcitOn: false };

describe("roundCentavos (half-up, drift-free)", () => {
  it("rounds half up despite binary drift", () => {
    expect(roundCentavos(1.005)).toBe(1.01);
    expect(roundCentavos(2.675)).toBe(2.68);
    expect(roundCentavos(0.1 + 0.2)).toBe(0.3);
    expect(roundCentavos(NaN)).toBe(0);
  });
});

describe("OCM tiers (boundaries)", () => {
  it("<= 5,000,000 -> 12%", () => {
    expect(ocmRateFor(0)).toBe(12);
    expect(ocmRateFor(4_999_999.99)).toBe(12);
    expect(ocmRateFor(5_000_000)).toBe(12);
  });
  it("> 5M to 50M -> 9%", () => {
    expect(ocmRateFor(5_000_000.01)).toBe(9);
    expect(ocmRateFor(50_000_000)).toBe(9);
  });
  it("> 50M to 150M -> 7%", () => {
    expect(ocmRateFor(50_000_000.01)).toBe(7);
    expect(ocmRateFor(150_000_000)).toBe(7);
  });
  it("> 150M -> 6%", () => {
    expect(ocmRateFor(150_000_000.01)).toBe(6);
    expect(ocmRateFor(900_000_000)).toBe(6);
    expect(ocmTierFor(1e9).label).toContain("150M");
  });
});

describe("rate defaults follow Goods / Infra", () => {
  it("EW tax 1% goods, 2% infra; others fixed", () => {
    expect(defaultRates("GOODS")).toMatchObject({ wTaxRate: 5, ewTaxRate: 1, vatRate: 12, retentionRate: 5, markupRate: 10, equipWarrantyRate: 25, deliveryRate: 6, mcitRate: 2 });
    expect(defaultRates("INFRA").ewTaxRate).toBe(2);
  });
  it("resolveRates fills missing fields and honours manual OCM", () => {
    const auto = resolveRates({ ocmAuto: true, ocmRate: 3 }, "INFRA", 9);
    expect(auto.ocmRate).toBe(9);
    expect(auto.ewTaxRate).toBe(2);
    const manual = resolveRates({ ocmRate: 8 }, "GOODS", 9);
    expect(manual.ocmRate).toBe(8);
    expect(manual.ocmAuto).toBe(false);
  });
  it("applyAutoRates switches every row to auto rates for the chosen category", () => {
    const out = applyAutoRates<RateFields>([{ ocmRate: 8, profitRate: 1 }, {}], "INFRA");
    expect(out.every((r) => r.ocmAuto && r.profitRate === 2 && r.deliveryRate === 6 && r.equipWarrantyRate === 25)).toBe(true);
  });
  it("migrateLegacyItems keeps old totals close: new columns 0, old 5% VAT becomes 12%", () => {
    const [m] = migrateLegacyItems([{ vatRate: 5, ocmRate: 8 }]);
    expect(m).toMatchObject({ equipWarrantyRate: 0, deliveryRate: 0, warrantyRate: 0, retentionRate: 0, vatRate: 12, ocmRate: 8 });
  });
});

describe("row pricing", () => {
  const rates = resolveRates({ ocmAuto: true }, "GOODS", 12);
  const row = { materialCost: 100000, quantity: 2, rates };

  it("builds every line from direct cost (VAT on top)", () => {
    const r = computeRowPricing(row, opts);
    expect(r.directCost).toBe(100000);
    expect(r.ocmCost).toBe(12000);
    expect(r.wTaxCost).toBe(5000);
    expect(r.ewTaxCost).toBe(1000);
    expect(r.retentionCost).toBe(5000);
    expect(r.markupCost).toBe(10000);
    expect(r.equipWarrantyCost).toBe(25000);
    expect(r.deliveryCost).toBe(6000);
    expect(r.subtotal).toBe(164000);
    expect(r.vatCost).toBe(19680);
    expect(r.totalCost).toBe(183680);
    expect(r.unitCost).toBe(91840);
  });

  it("VAT is always 12% on top of the subtotal (no VAT-included mode)", () => {
    const r = computeRowPricing(row, opts);
    expect(r.vatCost).toBe(19680);
    expect(r.totalCost).toBe(r.subtotal + r.vatCost);
  });

  it("Non-VAT regime has no VAT", () => {
    const r = computeRowPricing(row, { ...opts, vatable: false });
    expect(r.vatCost).toBe(0);
    expect(r.totalCost).toBe(164000);
  });

  it("MCIT 2% is added on the final total when ON, nothing when OFF", () => {
    const on = computeRowPricing(row, { ...opts, mcitOn: true });
    expect(on.mcitCost).toBe(3673.6);
    expect(on.totalCost).toBe(187353.6);
    expect(computeRowPricing(row, opts).mcitCost).toBe(0);
  });

  it("custom unit cost: total = unit x qty and lines + direct add up exactly", () => {
    const r = computeRowPricing({ ...row, customUnitCost: 100000 }, { ...opts, mcitOn: true });
    expect(r.totalCost).toBe(200000);
    const vatAdds = r.vatCost;
    const parts =
      r.directCost + r.ocmCost + r.wTaxCost + r.ewTaxCost + r.retentionCost + r.markupCost + r.equipWarrantyCost + r.deliveryCost + vatAdds + r.mcitCost;
    expect(Math.round(parts * 100)).toBe(20000000);
    expect(r.unitCost).toBe(100000);
  });

  it("is exact at centavo level (no float drift in totals)", () => {
    const rows = Array.from({ length: 10 }, () =>
      computeRowPricing({ materialCost: 33.33, quantity: 3, rates }, opts),
    );
    const s = summarizePricing(
      rows.map((result) => ({ materialCost: 33.33, rates, result })),
      opts,
    );
    expect(Math.round(s.grandTotal * 100)).toBe(rows.reduce((a, r) => a + Math.round(r.totalCost * 100), 0));
  });
});

describe("bottom summary block", () => {
  const rates = resolveRates({ ocmAuto: true }, "INFRA", 9);
  const mk = (m: number) => {
    const r = { materialCost: m, quantity: 1, rates };
    return { ...r, result: computeRowPricing(r, { ...opts, mcitOn: true }) };
  };
  const s = summarizePricing([mk(1500), mk(2300)], { ...opts, mcitOn: true });

  it("has the requested lines with percentages, MCIT only when on", () => {
    const keys = s.lines.map((l) => l.key);
    expect(keys.slice(0, 6)).toEqual(["materials", "delivery", "taxes", "retention", "markup", "ocm"]);
    expect(keys).not.toContain("labor");
    expect(keys).toContain("mcit");
    expect(summaryLineText(s.lines.find((l) => l.key === "ocm")!)).toBe("Total OCM (9%)");
    expect(summaryLineText(s.lines.find((l) => l.key === "delivery")!)).toContain("(6%)");
    expect(summaryLineText(s.lines.find((l) => l.key === "taxes")!)).toContain("EW.Tax 2%");
    const off = summarizePricing([mk(1000)], opts);
    expect(off.lines.some((l) => l.key === "mcit")).toBe(false);
  });

  it("totals reconcile to the grand total", () => {
    const recon = s.totalDirect + s.totalOcm + s.totalTaxes + s.totalRetention + s.totalMarkup + s.totalEquipWarranty + s.totalDelivery + s.totalMcit;
    expect(Math.abs(recon - s.grandTotal)).toBeLessThan(0.05);
    expect(s.totalMaterial).toBe(3800);
  });

  it("describeRates shows a range for mixed rows", () => {
    expect(describeRates([9, 9])).toBe("9%");
    expect(describeRates([7, 12])).toBe("7%–12%");
    expect(describeRates([])).toBe("0%");
  });
});

describe("approval workflow gating", () => {
  it("only with more than one account", () => {
    expect(shouldShowApprovalWorkflow(0)).toBe(false);
    expect(shouldShowApprovalWorkflow(1)).toBe(false);
    expect(shouldShowApprovalWorkflow(2)).toBe(true);
    expect(shouldShowApprovalWorkflow(undefined)).toBe(false);
  });
});

describe("computePageSlices", () => {
  it("one slice when content fits", () => {
    expect(computePageSlices(500, 1000, [])).toEqual([{ start: 0, end: 500 }]);
  });
  it("cuts at the last row boundary that keeps the page over half full", () => {
    const s = computePageSlices(2500, 1000, [300, 900, 980, 1500, 1990]);
    expect(s[0]).toEqual({ start: 0, end: 980 });
    expect(s[1].start).toBe(980);
    expect(s[s.length - 1].end).toBe(2500);
  });
  it("hard cut when no usable break; slices are contiguous", () => {
    const s = computePageSlices(2500, 1000, []);
    expect(s).toEqual([
      { start: 0, end: 1000 },
      { start: 1000, end: 2000 },
      { start: 2000, end: 2500 },
    ]);
  });
});

describe("materials-only direct cost / per-row MCIT", () => {
  const base = { materialCost: 100000, quantity: 1 };
  const rates = resolveRates({ ocmAuto: true }, "GOODS", 12, 2);

  it("ignores legacy labor / equipment values stored on old rows", () => {
    const withLegacy = { ...base, laborCost: 999999, equipmentCost: 888888, rates } as unknown as Parameters<typeof computeRowPricing>[0];
    const clean = computeRowPricing({ ...base, rates }, opts);
    const legacy = computeRowPricing(withLegacy, opts);
    expect(legacy).toEqual(clean);
    expect(legacy.directCost).toBe(100000);
  });

  it("global MCIT OFF zeroes every row; ON uses each row's own %", () => {
    const r2pct = resolveRates({ ocmAuto: true, mcitRate: 4 }, "GOODS", 12, 2);
    const off = computeRowPricing({ ...base, rates: r2pct }, { ...opts, mcitOn: false });
    expect(off.mcitCost).toBe(0);
    const on2 = computeRowPricing({ ...base, rates }, { ...opts, mcitOn: true });
    const on4 = computeRowPricing({ ...base, rates: r2pct }, { ...opts, mcitOn: true });
    expect(on2.mcitCost).toBe(3673.6);
    expect(on4.mcitCost).toBe(7347.2);
  });

  it("rows without their own MCIT% fall back to the document's global rate (old docs)", () => {
    expect(resolveRates({}, "GOODS", 12, 3).mcitRate).toBe(3);
    expect(resolveRates({ mcitRate: 1 }, "GOODS", 12, 3).mcitRate).toBe(1);
    expect(resolveRates({}, "GOODS", 12).mcitRate).toBe(2);
  });

  it("summary MCIT line shows the per-row percentage", () => {
    const res = computeRowPricing({ ...base, rates }, { ...opts, mcitOn: true });
    const s = summarizePricing([{ materialCost: 100000, rates, result: res }], { ...opts, mcitOn: true });
    const line = s.lines.find((l) => l.key === "mcit")!;
    expect(summaryLineText(line)).toBe("MCIT (on final total) (2%)");
    expect(line.amount).toBe(3673.6);
  });
});
