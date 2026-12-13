import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { registerTools } from "@/lib/mcp/registry";

vi.mock("@/lib/server/eligible-foods", () => ({
  eligibleFoods: async (_db: unknown, owner: string) => ({
    eligibleRefIds: owner === A ? ["rice"] : [], excluded: [], rulesRevision: 7,
  }),
}));
vi.mock("@/lib/server/shopping-rule-marks", () => ({
  markShoppingItems: async (_db: unknown, owner: string, rows: object[]) =>
    rows.map(row => ({ ...row, ruleMark: { verdict: "unknown", reason: owner } })),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const periodId = crypto.randomUUID(), lineId = crypto.randomUUID(), requestId = crypto.randomUUID();
const date = "2026-10-10";
const macros = { kcal: 2000, protein: 110, carbs: 210, fat: 80 };
type Row = Record<string, unknown>;
type Handler = (input: Row) => Promise<{ isError?: boolean; content: { text: string }[] }>;

function harness(userId = A) {
  const handlers = new Map<string, Handler>();
  const calls: string[] = [];
  const scoped: boolean[] = [];
  const requests = new Set<string>();
  const tables: Record<string, Row[]> = {
    user_settings: [{ time_zone: "UTC" }],
    daily_energy: [{ local_date: date, amount: 325, items_with_value: 2, items_total: 2 }],
    daily_totals: [{ local_date: date, nutrient_code: "protein", amount: 17, items_with_value: 1 },
      { local_date: date, nutrient_code: "energy_kcal", amount: 50, items_with_value: 1 }],
    water_log: [{ local_date: date, rev: 2, cups: 4 }],
    change_log: [],
    plan_days: [],
    log_entries: [{ local_date: date, id: "meal", slot: "meal-1", eaten_at: date, log_items: [] }],
    target_profiles: [{ id: "active", rev: 2, effective_from: date, training_macros: macros,
      rest_macros: macros, target_source: "derived", input_weight_source: "manual",
      input_weight_kg: 75, input_training_weekdays: [2], input_activity_level: "light",
      input_goal: "maintain", formula_name: "test" }],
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

  const db = createClient("https://example.test", "fixture", { global: {
    fetch: async (url, init) => {
      const { pathname, searchParams } = new URL(String(url));
      const table = pathname.split("/").at(-1)!;
      calls.push(table);
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (pathname.includes("/rpc/")) {
        scoped.push(body.p_user_id === userId);
        if (table === "get_daily_energy") return Response.json([{ amount: 325, items_with_value: 2, items_total: 2 }]);
        if (table === "get_daily_totals") return Response.json([
          { nutrient_code: "protein", amount: 17, items_with_value: 1 },
          { nutrient_code: "energy_kcal", amount: 50, items_with_value: 1 },
        ]);
        if (table === "apply_sync_op") {
          const op = body.p_op;
          if (op.entity !== "water_log" || op.base_rev !== 2) return Response.error();
          if (requests.has(op.op_id)) return Response.json({ status: "duplicate" });
          requests.add(op.op_id);
          tables.change_log.push({
            user_id: body.p_user_id,
            op_id: op.op_id,
            entity: "water_log",
            entity_key: op.entity_id,
            current: { local_date: op.entity_id, cups: op.payload.cups, rev: 3 },
          });
          return Response.json({ status: "applied" });
        }
        return Response.error();
      }
      if (init?.method === "POST") {
        scoped.push(body.user_id === userId);
        const line = { ...body, id: crypto.randomUUID(), rev: 1 };
        tables[table].push(line);
        return Response.json(line);
      }
      scoped.push(searchParams.get("user_id") === `eq.${userId}`);
      const rows = tables[table].filter(row => [...searchParams].every(([key, value]) =>
        !value.startsWith("eq.") || key.includes(".") || String(row[key]) === value.slice(3)));
      if (init?.method === "PATCH") for (const row of rows) Object.assign(row, body);
      return Response.json(rows);
    },
  } });
  registerTools({ registerTool(name: string, _: unknown, handler: Handler) { handlers.set(name, handler); } } as never,
    { admin: db, userId });
  return { calls, requests, tables, async call(name: string, args: Row = {}) {
    const result = await handlers.get(name)!(args);
    expect(scoped).not.toContain(false);
    return JSON.parse(result.content[0].text);
  } };
}

beforeEach(() => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", "*");
  vi.setSystemTime(new Date(date));
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("uses the effective revision, live meals, canonical energy and water", async () => {
  const { call, tables } = harness();
  expect(await call("get_today")).toMatchObject({ date, status: "ready", water: { cups: 4 },
    target: { revision: { revision: 2 } }, meals: [{ entry: { id: "meal" } }] });
  const prevDate = "2026-10-09";
  tables.water_log.push({ local_date: prevDate, rev: 1, cups: 2, user_id: A });
  tables.log_entries.push({ local_date: prevDate, id: "meal-prev", slot: "meal-1", eaten_at: prevDate, log_items: [], user_id: A });
  expect(await call("get_today", { date: prevDate })).toMatchObject({
    date: prevDate, water: { cups: 2 }, meals: [{ entry: { id: "meal-prev" } }],
  });
  expect(await call("get_target_history")).toMatchObject([{ revision: 2 }]);
  expect(await call("get_pending_proposals")).toMatchObject([{ status: "pending" }]);
  expect(await call("get_nutrition_totals", { from: date, to: date }))
    .toMatchObject([{ kcal: 325, protein: 17, carbs: null, fat: null }]);
  const month = await call("get_nutrition_totals", { from: "2026-01-01", to: "2026-01-31" });
  expect(month).toHaveLength(31);
  expect(month[30]).toMatchObject({ local_date: "2026-01-31", kcal: null, carbs: null });
});

it("passes rule eligibility and never marks Avoid as eligible", async () => {
  expect((await harness().call("list_foods")).foods).toMatchObject([
    { name: "rice", role: "carb", eligible: true, per100g: { protein: 4 } },
    { name: "nuts", status: "avoid", eligible: false },
  ]);
});

it("uses sync receipts and a stable per-owner water operation id", async () => {
  const { call, requests } = harness();
  const args = { date, cups: 6, requestId };
  expect(await call("log_water", args)).toMatchObject({ status: "applied" });
  expect(await call("log_water", args)).toMatchObject({ status: "duplicate" });
  expect(await call("log_water", { ...args, cups: 9 })).toMatchObject({ error: "idempotency_conflict" });
  expect(requests.size).toBe(1);
  expect(requests.has(requestId)).toBe(false);
});

const check = { periodId, lineId, requestId, checked: true, expectedRevision: 1 };
const add = { periodId, requestId, name: "Beans" };
it("reads complete lists with windows and rule marks, and retries adds and checks", async () => {
  const { call, tables } = harness();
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
});

const shopping: [string, Row][] = [["list_shopping_lists", {}], ["get_shopping_list", { periodId }],
  ["add_shopping_item", add], ["set_shopping_checked", check]];
it.each(shopping)("checks recipe access before %s", async (name, args) => {
  vi.stubEnv("RECIPE_PLANNING_USER_IDS", B);
  const { call, calls } = harness();
  expect(await call(name, args)).toMatchObject({ error: "shopping_unavailable" });
  expect(calls).toHaveLength(0);
});

it("does not expose another owner's rows or act on their period id", async () => {
  const { call, tables } = harness(B);
  expect((await call("list_foods")).foods).toEqual([]);
  expect(await call("get_target_history")).toEqual([]);
  expect(await call("get_pending_proposals")).toEqual([]);
  expect((await call("list_shopping_lists")).periods).toEqual([]);
  for (const [name, args] of shopping.slice(1)) expect(await call(name, args)).toMatchObject({ error: "not_found" });
  expect(tables.shopping_lines).toMatchObject([{ checked: false }]);
});

it.each<[string, Row]>([
  ["get_today", { userId: B }], ["get_today", { date: "2026-02-29" }], ["get_target_history", { limit: 0 }], ["list_foods", { user_id: B }],
  ["get_pending_proposals", { status: "approved" }], ["log_water", { date, cups: -1, requestId }],
  ["get_nutrition_totals", { from: "2026-02-29", to: date }], ["get_nutrition_totals", { from: date, to: "2026-01-01" }],
  ["get_nutrition_totals", { from: "2026-01-01", to: "2026-02-01" }],
  ["list_shopping_lists", { userId: B }], ["get_shopping_list", { periodId: "bad" }],
  ["add_shopping_item", { ...add, name: " " }], ["set_shopping_checked", { ...check, checked: "yes" }],
  ["set_constraints", { baseRev: 0, userId: B }],
])("rejects bad input to %s before a database read", async (name, args) => {
  const { call, calls } = harness();
  expect(await call(name, args)).toHaveProperty("error");
  expect(calls).toHaveLength(0);
});
