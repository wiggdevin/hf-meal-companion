import { describe, expect, it, vi } from "vitest";
import { WEIGHT_TREND_SERIES_DAYS } from "@/lib/api-types";
import { weightTrendSeries } from "@/lib/server/expenditure";
import { fakeTable, type QueryState, type Row, type TableOpts } from "./_harness";

const row = (local_date: string, weight_trend_kg: number | null) => ({ local_date, weight_trend_kg });
const clientWith = (rows: Row[], opts: TableOpts = {}) => {
  const state: QueryState = { table: "", eq: [], ascending: true, limit: 0 };
  const from = vi.fn((table: string) => { state.table = table; return fakeTable(rows, opts, state); });
  return { client: { from } as never, state, from };
};
describe("weightTrendSeries", () => {
  it("scopes query, orders newest-first capped at window, and raises errors", async () => {
    const columns: string[] = [];
    const { client, state, from } = clientWith([row("2026-09-12", 57.6)], { onSelect: (c) => columns.push(c) });
    await weightTrendSeries(client, "user-a");
    expect([from.mock.calls[0][0], columns[0].includes("weight_trend_kg"), state.eq, state.ascending, state.limit])
      .toEqual(["expenditure_estimates", true, [["user_id", "user-a"]], false, WEIGHT_TREND_SERIES_DAYS]);
    await expect(weightTrendSeries(clientWith([], { error: { message: "read failed" } }).client, "user-a"))
      .rejects.toMatchObject({ message: "read failed" });
  });
  it.each([
    ["oldest-first", [row("2026-09-10", 58.1), row("2026-09-12", 57.6), row("2026-09-11", 57.9)], "user-a", [58.1, 57.9, 57.6]],
    ["null gaps preserved", [row("2026-09-10", null), row("2026-09-11", 57.9), row("2026-09-12", null)], "user-a", [null, 57.9, null]],
    ["a night without an estimate as a gap", [row("2026-09-08", 58.3), row("2026-09-12", 57.6), row("2026-09-11", 57.9)], "user-a", [58.3, null, null, 57.9, 57.6]],
    ["no more than the window", [row("2026-06-01", 60), row("2026-09-12", 57.6)], "user-a", [...Array.from({ length: WEIGHT_TREND_SERIES_DAYS - 1 }, () => null), 57.6]],
    ["empty account", [], "new-user", []],
  ])("returns %s", async (_n, rows, userId, expected) => {
    await expect(weightTrendSeries(clientWith(rows).client, userId)).resolves.toEqual(expected);
  });
});
