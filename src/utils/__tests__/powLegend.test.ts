import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { POW_LEGEND, POW_MATRIX_COLUMN_KEYS, legendExample } from "../powLegend";

const powSource = readFileSync(
  join(__dirname, "../../components/vault/templates/POW.tsx"),
  "utf8",
);

describe("POW legend (How to read this sheet)", () => {
  it("lists every matrix column", () => {
    const keys = POW_LEGEND.map((e) => e.key);
    for (const col of POW_MATRIX_COLUMN_KEYS) expect(keys).toContain(col);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every legend column is a real header in the matrix, and every % header is explained", () => {
    // Header text in the screen matrix (th cells) and the printed sheet
    const head = powSource.slice(
      powSource.indexOf("<thead>", powSource.indexOf("Matrix Table")),
      powSource.indexOf("</thead>", powSource.indexOf("Matrix Table")),
    );
    const shown = (label: string) => head.includes(label.replace("Direct Cost", "Direct Cost"));
    for (const col of ["OCM%", "W.Tax%", "EW.TAX%", "VAT%", "RET%", "W.M%", "Warr.%", "Deliv.%", "MCIT%", "Total Cost", "Unit Cost", "% Wt"]) {
      expect(shown(col), `${col} missing in matrix header`).toBe(true);
    }
    const legendKeys = POW_LEGEND.map((e) => e.key as string);
    const headerPcts = head.match(/>\s*([A-Za-z.]+%)\s*</g) ?? [];
    for (const h of headerPcts) {
      const label = h.replace(/[><\s]/g, "");
      expect(legendKeys, `${label} not explained`).toContain(label);
    }
  });

  it("mentions the real tiers and rates", () => {
    const text = POW_LEGEND.map((e) => `${e.meaning} ${e.how}`).join(" ");
    expect(text).toContain("12% up to");
    expect(text).toContain("9% above");
    expect(text).toContain("7% above");
    expect(text).toContain("6% above");
    expect(text).toContain("1% for Goods");
    expect(text).toContain("2% for Infrastructure");
    expect(text).toContain("always added on top");
    expect(text).not.toContain("1.12");
  });

  it("worked example is computed by the real pricing code", () => {
    const ex = legendExample();
    expect(ex).toContain("₱164,000.00");
    expect(ex).toContain("₱183,680.00");
    expect(ex).toContain("₱187,353.60");
  });
});
