import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ALLERGEN_KEYS } from "@/lib/foods/universe/derive";
import { REPORT_PATH, renderUniverseReport, withReport } from "@/scripts/universe-report";

describe("the universe report", () => {
  it("lists every allergen with its clear share and matches docs/catalog/universe.md", () => {
    const block = renderUniverseReport(), doc = readFileSync(REPORT_PATH, "utf8");
    for (const key of ALLERGEN_KEYS) expect(block).toMatch(new RegExp(`\\(\`${key}\`\\) \\| \\d+ \\| \\d+ \\| \\d+ \\| \\d+\\.\\d %`));
    expect(withReport(doc, block)).toBe(doc);
  });
});
