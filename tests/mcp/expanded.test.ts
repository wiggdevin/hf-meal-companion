import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeFakeSupabase, type DbRow } from "../server/_helpers";
import { MCP_A as A, MCP_B as B, MCP_DATE as date, mcpTarget, mountMcpTools } from "./_helpers";

vi.mock("@/lib/server/eligible-foods", () => ({
  eligibleFoods: async (_db: unknown, owner: string) =>
    ({ eligibleRefIds: owner === A ? ["rice"] : [], excluded: [], rulesRevision: 7 }),
}));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: async (_db: unknown, owner: string, rows: object[]) =>
    rows.map((row) => ({ ...row, ruleMark: { verdict: "unknown", reason: owner } })),
}));

const [periodId, lineId, requestId] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];

function harness(userId = A) {
  const [calls, scoped, requests] = [[] as string[], [] as boolean[], new Set<string>()];
  const tables: Record<string, DbRow[]> = {
    user_settings: [{ time_zone: "UTC" }],
    daily_energy: [{ local_date: date, amount: 325, items_with_value: 2, items_total: 2 }],
    daily_totals: [{ local_date: date, nutrient_code: "protein", amount: 17, items_with_value: 1 },
      { local_date: date, nutrient_code: "energy_kcal", amount: 50, items_with_value: 1 }],
    water_log: [{ local_date: date, rev: 2, cups: 4 }],
    change_log: [], plan_days: [],
    log_entries: [{ local_date: date, id: "meal", slot: "meal-1", eaten_at: date, log_items: [] }],
    target_profiles: [mcpTarget(A, { id: "active", rev: 2, effective_from: date, input_weight_kg: 75,
      input_training_weekdays: [2], input_activity_level: "light", formula_name: "test" })],
    target_proposals: [{ id: "test", status: "pending" }, { id: "old", status: "approved" }],
    user_food_prefs: ["rice", "nuts"].map((name, i) => ({
      food_ref_id: name, status: i ? "avoid" : "eats", role: "carb",
      food_refs: { user_foods: { name, per_100g: { protein: 4 } } },
    })),
    shopping_periods: [{ id: periodId, title: "Own" }],
    shopping_lines: [{ id: lineId, period_id: periodId, rev: 1, name: "Rice", origin: "plan", checked: false }],
    shopping_purchase_windows: [{ id: "win", period_id: periodId, line_id: lineId }],
  };
  for (const rows of Object.values(tables)) for (const row of rows) row.user_id = A;

  const db = makeFakeSupabase(tables, {
    onQuery: (s) => {
      calls.push(s.table);
      if (s.op === "insert") {
        const items = (Array.isArray(s.payload) ? s.payload : [s.payload]) as DbRow[];
        scoped.push(items.every((r) => r.user_id === userId));
        const rows = items.map((r) => ({ ...r, id: crypto.randomUUID(), rev: 1 }));
        tables[s.table].push(...rows);
        return { data: s.mode === "many" ? rows : rows[0], error: null };
      }
      scoped.push(s.filters.some((f) => f.op === "eq" && f.col === "user_id" && f.val === userId));
      s.filters = s.filters.filter((f) => !f.col.includes("."));
      return undefined;
    },
    rpc: (name, body) => {
      calls.push(name);
      scoped.push(body.p_user_id === userId);
      if (name === "get_daily_energy") return { data: [{ amount: 325, items_with_value: 2, items_total: 2 }], error: null };
      if (name === "get_daily_totals") return { data: [
        { nutrient_code: "protein", amount: 17, items_with_value: 1 },
        { nutrient_code: "energy_kcal", amount: 50, items_with_value: 1 },
      ], error: null };
      if (name === "apply_sync_op") {
        const op = body.p_op as { op_id: string; entity: string; entity_id: string; base_rev: number; payload: { cups: number } };
        if (op.entity !== "water_log" || op.base_rev !== 2) return { data: null, error: { message: "bad op" } };
        if (requests.has(op.op_id)) return { data: { status: "duplicate" }, error: null };
        requests.add(op.op_id);
        tables.change_log.push({ user_id: body.p_user_id, op_id: op.op_id, entity: "water_log", entity_key: op.entity_id,
          current: { local_date: op.entity_id, cups: op.payload.cups, rev: 3 } });
        return { data: { status: "applied" }, error: null };
      }
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    },
  });
  const mcp = mountMcpTools(db, userId);
  return { calls, requests, tables, async call(name: string, args: DbRow = {}) {
    const out = await mcp.callJson(name, args);
    expect(scoped).not.toContain(false);
    return out.body;
  } };
}

beforeEach(() => { vi.stubEnv("RECIPE_PLANNING_USER_IDS", "*"); vi.setSystemTime(new Date(date)); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const check = { periodId, lineId, requestId, checked: true, expectedRevision: 1 };
const add = { periodId, requestId, name: "Beans" };
const shopping: [string, DbRow][] = [["list_shopping_lists", {}], ["get_shopping_list", { periodId }],
  ["add_shopping_item", add], ["set_shopping_checked", check]];

it("serves day reads, foods, water receipts, shopping retries, and owner isolation", async () => {
  const { call, requests, tables } = harness();
  expect(await call("get_today")).toMatchObject({ date, status: "ready", water: { cups: 4 },
    target: { revision: { revision: 2 } }, meals: [{ entry: { id: "meal" } }] });
  const prev = "2026-10-09";
  tables.water_log.push({ local_date: prev, rev: 1, cups: 2, user_id: A });
  tables.log_entries.push({ local_date: prev, id: "meal-prev", slot: "meal-1", eaten_at: prev, log_items: [], user_id: A });
  expect(await call("get_today", { date: prev })).toMatchObject({ date: prev, water: { cups: 2 },
    meals: [{ entry: { id: "meal-prev" } }] });
  expect(await call("get_target_history")).toMatchObject([{ revision: 2 }]);
  expect(await call("get_pending_proposals")).toMatchObject([{ status: "pending" }]);
  expect(await call("get_nutrition_totals", { from: date, to: date }))
    .toMatchObject([{ kcal: 325, protein: 17, carbs: null, fat: null }]);
  const month = await call("get_nutrition_totals", { from: "2026-01-01", to: "2026-01-31" });
  expect(month).toHaveLength(31);
  expect(month[30]).toMatchObject({ local_date: "2026-01-31", kcal: null, carbs: null });
  expect((await call("list_foods")).foods).toMatchObject([
    { name: "nuts", status: "avoid", eligible: false },
    { name: "rice", role: "carb", eligible: true, per100g: { protein: 4 } },
  ]);

  const water = { date, cups: 6, requestId };
  expect(await call("log_water", water)).toMatchObject({ status: "applied" });
  expect(await call("log_water", water)).toMatchObject({ status: "duplicate" });
  expect(await call("log_water", { ...water, cups: 9 })).toMatchObject({ error: "idempotency_conflict" });
  expect(requests.size).toBe(1);
  expect(requests.has(requestId)).toBe(false);

  expect((await call("list_shopping_lists")).periods[0].title).toBe("Own");
  expect(await call("get_shopping_list", { periodId })).toMatchObject({
    lines: [{ name: "Rice", ruleMark: { verdict: "unknown", reason: A } }], purchaseWindows: [{ lineId }],
  });
  const first = await call("add_shopping_item", add);
  expect(first.line).toMatchObject({ name: "Beans", origin: "manual", ruleMark: { reason: A } });
  expect(await call("add_shopping_item", add)).toEqual(first);
  expect(tables.shopping_lines).toHaveLength(2);
  expect(await call("add_shopping_item", { ...add, name: "other" })).toMatchObject({ error: "idempotency_conflict" });
  for (let i = 0; i < 2; i++) expect((await call("set_shopping_checked", check)).line)
    .toMatchObject({ revision: 2, checked: true });
  expect(await call("set_shopping_checked", { ...check, requestId: crypto.randomUUID() }))
    .toMatchObject({ error: "stale_revision" });

  const other = harness(B);
  expect((await other.call("list_foods")).foods).toEqual([]);
  expect(await other.call("get_target_history")).toEqual([]);
  expect(await other.call("get_pending_proposals")).toEqual([]);
  expect((await other.call("list_shopping_lists")).periods).toEqual([]);
  for (const [name, args] of shopping.slice(1)) expect(await other.call(name, args)).toMatchObject({ error: "not_found" });
  expect(other.tables.shopping_lines).toMatchObject([{ checked: false }]);
});

it.each(shopping)("checks recipe access before %s", async (name, args) => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", B);
  const { call, calls } = harness();
  expect(await call(name, args)).toMatchObject({ error: "shopping_unavailable" });
  expect(calls).toHaveLength(0);
});

it.each<[string, DbRow]>([
  ["get_today", { userId: B }], ["get_today", { date: "2026-02-29" }], ["get_target_history", { limit: 0 }],
  ["list_foods", { user_id: B }], ["get_pending_proposals", { status: "approved" }],
  ["log_water", { date, cups: -1, requestId }], ["get_nutrition_totals", { from: "2026-02-29", to: date }],
  ["get_nutrition_totals", { from: date, to: "2026-01-01" }],
  ["get_nutrition_totals", { from: "2026-01-01", to: "2026-02-01" }],
  ["list_shopping_lists", { userId: B }], ["get_shopping_list", { periodId: "bad" }],
  ["add_shopping_item", { ...add, name: " " }], ["set_shopping_checked", { ...check, checked: "yes" }],
  ["set_constraints", { baseRev: 0, userId: B }],
])("rejects bad input to %s before a database read", async (name, args) => {
  const { call, calls } = harness();
  expect(await call(name, args)).toHaveProperty("error");
  expect(calls).toHaveLength(0);
});
