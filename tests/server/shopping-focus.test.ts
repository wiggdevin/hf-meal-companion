import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type DbRow, type QueryState, makeQueryBuilder } from "./_helpers";
const rpc = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc: rpc.fn }) }));
const { focusRankingFor, readShoppingFocusState, resolveFocusEnd, setShoppingFocus, undoShoppingFocus }
  = await import("@/lib/server/shopping-focus");
const { maxFocusEnd } = await import("@/lib/shopping/focus");
const [USER_ID, END, AT] = ["00000000-0000-4000-8000-000000000001", "2026-10-12T06:59:59.999Z", "2026-10-03T03:00:00.000Z"];
const [DAY, NOW] = [{ date: "2026-10-05", zone: "America/Los_Angeles" }, new Date("2026-10-05T18:00:00.000Z")];
function fake(rows: Record<string, DbRow[] | DbRow | null>) {
  const queries: QueryState[] = [];
  const from = (table: string) => makeQueryBuilder((s) => {
    queries.push(s);
    const data = rows[s.table] ?? null;
    if (s.mode === "maybeSingle") return { data: Array.isArray(data) ? data[0] ?? null : data, error: null };
    return { data: s.range && !Array.isArray(data) ? [] : data, error: null };
  }, table);
  return { client: { from } as unknown as SupabaseClient, queries };
}
const has = (q: QueryState | undefined, op: string, col: string, val: unknown) =>
  q?.filters.some((f) => f.op === op && f.col === col && f.val === val) ?? false;
beforeEach(() => rpc.fn.mockReset());
afterEach(() => vi.unstubAllEnvs());
describe("shopping-focus server reads and writes", () => {
  it("resolveFocusEnd checks live period on account's day, falls back to 7d, caps at 31d", async () => {
    const { client, queries } = fake({ shopping_periods: [
      { start_date: "2026-10-01", end_date: "2026-10-20", updated_at: "2026-10-01T00:00:00Z" },
      { start_date: "2026-10-03", end_date: "2026-10-09", updated_at: "2026-10-02T00:00:00Z" }] });
    expect(await resolveFocusEnd(client, USER_ID, NOW, DAY)).toBe("2026-10-10T06:59:59.999Z");
    const q = queries.find((e) => e.table === "shopping_periods");
    for (const [op, col, val] of [["is", "deleted_at", null], ["eq", "user_id", USER_ID],
      ["lte", "start_date", "2026-10-05"], ["gte", "end_date", "2026-10-05"]] as const) expect(has(q, op, col, val)).toBe(true);
    const empty = fake({ shopping_periods: null }).client;
    expect([await resolveFocusEnd(empty, USER_ID, NOW, DAY), await resolveFocusEnd(empty, USER_ID, NOW, DAY, 31)])
      .toEqual([new Date(NOW.getTime() + 7 * 86_400_000).toISOString(), maxFocusEnd(NOW)]);
  });
  it("readShoppingFocusState stops when off, filters deleted/past rows, and drops 0 g pantry rows (W024)", async () => {
    const off = fake({ user_settings: { shopping_focus_until: null } });
    expect(await readShoppingFocusState(off.client, USER_ID, DAY, NOW)).toEqual({ until: null, keys: [] });
    expect(off.queries.map((q) => q.table)).toEqual(["user_settings"]);
    const live = fake({ user_settings: { shopping_focus_until: END },
      shopping_periods: [{ id: "p1", start_date: "2026-10-01", end_date: "2026-10-04" },
        { id: "p0", start_date: "2026-09-20", end_date: "2026-09-28" }],
      shopping_lines: [{ id: "l1", period_id: "p1", name: "Rice", checked: true, origin: "plan" },
        { id: "l2", period_id: "p1", name: "Chicken breast", checked: false, origin: "plan" },
        { id: "l3", period_id: "p1", name: "Tofu", checked: false, origin: "plan" },
        { id: "l4", period_id: "p0", name: "Old beans", checked: true, origin: "manual" }],
      shopping_purchase_windows: [{ line_id: "l2" }], shopping_pantry: [{ name: "Oats", confirmed_at: AT }] });
    expect((await readShoppingFocusState(live.client, USER_ID, DAY, NOW)).keys).toEqual([
      { key: "chicken breast", from: "2026-10-01", to: "2026-10-07" },
      { key: "oats", from: "2026-10-02", to: "2026-10-16" }, { key: "rice", from: "2026-10-01", to: "2026-10-07" }]);
    for (const table of ["shopping_periods", "shopping_lines", "shopping_purchase_windows", "shopping_pantry"]) {
      const q = live.queries.find((e) => e.table === table);
      expect([has(q, "is", "deleted_at", null), has(q, "eq", "user_id", USER_ID)], table).toEqual([true, true]);
    }
    expect(has(live.queries.find((e) => e.table === "shopping_purchase_windows"), "eq", "checked", true)).toBe(true);
    const row = (name: string, confirmed_grams: number | string | null) => ({ name, confirmed_at: AT, confirmed_grams });
    const w024 = fake({ user_settings: { shopping_focus_until: END }, shopping_periods: [],
      shopping_pantry: [row("Rice", 0), row("Pasta", "0"), row("Oats", null), row("Beans", "250.5")] });
    expect([(await readShoppingFocusState(w024.client, USER_ID, DAY, NOW)).keys,
      w024.queries.find((e) => e.table === "shopping_pantry")?.selectCols])
      .toEqual([[{ key: "beans", from: "2026-10-02", to: "2026-10-16" }, { key: "oats", from: "2026-10-02", to: "2026-10-16" }],
        "name,confirmed_at,confirmed_grams"]);
  });
  it("focusRankingFor gates access and set/undo RPCs enforce compare-and-set contract", async () => {
    vi.stubEnv("RECIPE_PLANNING_USER_IDS", "someone-else");
    const denied = fake({ user_settings: { shopping_focus_until: END } });
    expect([await focusRankingFor(denied.client, USER_ID, "2026-10-05", NOW), denied.queries]).toEqual([undefined, []]);
    vi.stubEnv("RECIPE_PLANNING_USER_IDS", USER_ID);
    const allowed = fake({ user_settings: { shopping_focus_until: END, time_zone: "America/Los_Angeles" },
      shopping_periods: [], shopping_pantry: [{ name: "Oats", confirmed_at: AT }] });
    expect((await focusRankingFor(allowed.client, USER_ID, "2026-10-05", NOW))?.coverageOf([{ key: "oats", kcal: 100 }])).toBe(1);
    const mock = (data: unknown) => rpc.fn.mockResolvedValueOnce({ data, error: null });
    mock({ status: "applied", actionId: "a1", until: "x", previous: null });
    expect(await setShoppingFocus(USER_ID, END)).toEqual({ actionId: "a1", until: "x", previous: null });
    expect(rpc.fn).toHaveBeenCalledWith("shopping_focus_set", { p_user_id: USER_ID, p_until: END });
    mock({ status: "no_settings" });
    await expect(setShoppingFocus(USER_ID, null)).rejects.toMatchObject({ status: 409 });
    for (const r of [{ status: "superseded", until: "later" }, { status: "undone", until: null }]) {
      mock(r);
      expect(await undoShoppingFocus(USER_ID, "a1")).toEqual(r);
    }
    expect(rpc.fn).toHaveBeenLastCalledWith("shopping_focus_undo", { p_user_id: USER_ID, p_action_id: "a1" });
  });
});
