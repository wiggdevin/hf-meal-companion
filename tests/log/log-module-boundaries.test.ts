/** T9 §2 AC2: pins module boundaries of the split lib/server/log.ts without needing a branch DB. */
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

it("exports each split concern from its own module and wires callers around log.ts", async () => {
  const log = await import("@/lib/server/log") as Record<string, unknown>;
  const label = await import("@/lib/server/log-label-food");
  const totals = await import("@/lib/server/day-totals");
  const dup = await import("@/lib/server/log-duplicates");
  expect([typeof log.applyLogEntry, label.LABEL_FOOD_PLACEHOLDER_REF, typeof label.labelFoodSchema.safeParse,
    typeof totals.dayTotals, typeof totals.dayTotalsPrivileged, typeof dup.recordFingerprint])
    .toEqual(["function", "00000000-0000-4000-8000-000000000000", "function", "function", "function", "function"]);
  for (const name of ["dayTotals", "dayTotalsPrivileged", "labelFoodSchema", "LABEL_FOOD_PLACEHOLDER_REF", "recordFingerprint"]) {
    expect(log[name]).toBeUndefined();
  }
  expect(readFileSync("lib/server/log.ts", "utf8").split("\n").length).toBeLessThanOrEqual(380);
  expect(readFileSync("app/api/log/commit/route.ts", "utf8")).toContain('from "@/lib/server/log"');
  const mcp = readFileSync("app/api/mcp/route.ts", "utf8");
  expect(mcp).not.toContain('from "@/lib/server/log"');
  expect(mcp).not.toContain('dayTotalsPrivileged } from "@/lib/server/log"');
  for (const file of ["lib/server/coach-ports.ts", "lib/coach/weekly-review.ts"]) {
    const src = readFileSync(file, "utf8");
    expect(src).toContain('"@/lib/server/day-totals"');
    expect(src).not.toContain('from "@/lib/server/log"');
    expect(src).not.toContain('import("@/lib/server/log")');
  }
});
