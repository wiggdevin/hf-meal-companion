import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { groupTotalsByDate } = await import("@/lib/server/export");
type TotalRow = Parameters<typeof groupTotalsByDate>[0][number];
const row = (local_date: string, nutrient_code: string, over: Partial<TotalRow> = {}): TotalRow =>
  ({ local_date, nutrient_code, amount: 10, items_with_value: 1, items_total: 1, coverage: 1, ...over });
describe("groupTotalsByDate", () => {
  const three = ["2026-09-01", "2026-09-02", "2026-09-03"].map((d) => row(d, "energy_kcal"));
  it("drops the last date past the cap, keeps all at/below it, and handles empty input", () => {
    const { byDate, itemsByDate } = groupTotalsByDate(three, 2);
    expect([[...byDate.keys()], itemsByDate.has("2026-09-03")]).toEqual([["2026-09-01", "2026-09-02"], false]);
    const want = ["2026-09-01", "2026-09-02", "2026-09-03"];
    expect([...groupTotalsByDate(three, 3).byDate.keys()].sort()).toEqual(want);
    expect([...groupTotalsByDate(three, 4).byDate.keys()].sort()).toEqual(want);
    const empty = groupTotalsByDate([], 40);
    expect([empty.byDate.size, empty.itemsByDate.size]).toEqual([0, 0]);
  });
  it("keeps null amounts null (F-060) and flags truncation even when dropping leaves one page (finding 85)", () => {
    const day = groupTotalsByDate([row("2026-09-01", "fiber_total", { amount: null, items_with_value: 0, coverage: 0 }),
      row("2026-09-01", "protein", { amount: "12.5" as unknown as number }),
      row("2026-09-01", "fat_total", { amount: 0 })], 3).byDate.get("2026-09-01");
    expect([day?.get("fiber_total")?.amount, day?.get("protein")?.amount, day?.get("fat_total")?.amount]).toEqual([null, 12.5, 0]);
    const rows = ["2026-09-01", "2026-09-02", "2026-09-03"].flatMap((d) => [row(d, "energy_kcal"), row(d, "protein")]);
    const res = groupTotalsByDate(rows, 4);
    expect([[...res.byDate.keys()], res.truncated, groupTotalsByDate(three.slice(0, 2), 2).truncated])
      .toEqual([["2026-09-01", "2026-09-02"], true, false]);
  });
});
