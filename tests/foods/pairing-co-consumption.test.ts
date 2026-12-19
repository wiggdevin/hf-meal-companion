import { describe, expect, it } from "vitest";
import type { CuratedPair } from "@/lib/foods/pairing/table";
import { coConsumption, coFeature } from "@/scripts/pairing/co-consumption";
import type { Occasion } from "@/scripts/pairing/occasions";

const pairs: CuratedPair[] = [
  { anchor: "poultry", side: "rice", template: "main", part: "starch", b: 1 },
  { anchor: "poultry", side: "banana", template: "main", part: "starch", b: 0.4 },
  { anchor: "poultry", side: "toast", template: "main", part: "starch", b: 0.1 },
];
const occasions = (n = 200): Occasion[] => Array.from({ length: n }, (_, i) => {
  const b = { respondent: i, release: 0, cluster: i % 8, stratum: (i % 8) >> 1, weight: 1 + (i % 3), template: "main" as const };
  return [{ ...b, foods: new Map([["chicken", 120], ...(Math.floor(i / 8) % 2 === 0 ? [["rice", 150] as const] : []), ["toast", 40]]) },
    { ...b, foods: new Map([["rice", 100], ["banana", 3]]) }];
}).flat();
const inp = (list: Occasion[]) => ({ occasions: list, clusters: 8, pairs,
  expand: (_r: number, c: string) => ({ shares: new Map([[c, 1]]) }),
  familyOf: new Map([["chicken", "poultry"]]), sideIsFat: new Map([["rice", false], ["banana", false], ["toast", false]]) });
describe("co-consumption", () => {
  it("computes weighted rates, drops small sides/exclusions, enforces n_eff >= 30, and maps lift", () => {
    const rows = coConsumption(inp(occasions())), rice = rows.find((r) => r.side === "rice")!;
    const ws = Array.from({ length: 200 }, (_, i) => 1 + (i % 3)), tot = ws.reduce((a, b) => a + b, 0);
    const wr = ws.filter((_, i) => Math.floor(i / 8) % 2 === 0).reduce((a, b) => a + b, 0);
    expect([rice.rate, rice.base_rate]).toEqual([expect.closeTo(wr / tot, 5), expect.closeTo((wr + tot) / (2 * tot), 5)]);
    expect(rice.n_eff).toBeGreaterThanOrEqual(30);
    for (const r of rows) expect(Object.keys(r).sort()).toEqual(["anchor", "base_rate", "n_eff", "rate", "side", "template"]);
    expect([rows.find((r) => r.side === "banana"), rows.find((r) => r.side === "toast"), coConsumption(inp(occasions(20)))])
      .toEqual([undefined, undefined, []]);
    expect([coFeature({ rate: 0.2, base_rate: 0.2 }), coFeature({ rate: 0, base_rate: 0.2 }), coFeature({ rate: 0.9, base_rate: 0.1 })])
      .toEqual([0.5, 0, expect.closeTo(0.9, 10)]);
  });
});
