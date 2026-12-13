/** Deterministic contracts of the agent path, and defects the replay reproduced that a unit test can hold. */
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { registerTools } from "@/lib/mcp/registry";
import { eatenSlotsSchema } from "@/lib/sync/plan-days-schema";
import { INTENT_TOOLS, missingIntents, parseMcpBody, requestIdFor, todaySummary, toolPayload }
  from "../../scripts/readiness/jados-journey.agent.mjs";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE = "2026-12-12";
const EATEN_AT = "2026-12-12T18:00:00.000Z";
const EPOCH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
/** One eaten mark in the stored shape (lib/sync/plan-days-schema.ts `eatenSlotsSchema`). */
const MARK = { eaten_at: EATEN_AT, changed_at: EATEN_AT, history_epoch: EPOCH, consumed: { baseMealId: "recipe:fixture-1", title: "Fixture bowl",
  components: [{ name: "Fixture bowl", qty: 1, unit: "whole", role: "free", macros: { kcal: 595, protein: 30, carbs: 70, fat: 20 } }] } };
type Handler = (input: Record<string, unknown>) => Promise<{ isError?: boolean; content: { text: string }[] }>;

/** The real MCP registry over a fake PostgREST: one plan day with Meal 2 eaten and nothing in the log. */
function tools() {
  const handlers = new Map<string, Handler>();
  const plan = { user_id: USER, local_date: DATE, eaten_slots: { "meal-2": MARK }, slot_notes: {}, item_overrides: {}, swaps: {} };
  const rows: Record<string, unknown[]> = { user_settings: [{ user_id: USER, time_zone: "America/Denver" }], plan_days: [plan],
    recipe_consumed_slot_state: [{ user_id: USER, local_date: DATE, slot_id: "meal-2", mark: MARK, history_epoch: EPOCH }] };
  const db = createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const table = new URL(String(url)).pathname.split("/").at(-1)!;
    const found = rows[table] ?? [];
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    return Response.json(single ? found[0] ?? null : found);
  } } });
  const server = { registerTool: (name: string, _meta: unknown, handler: Handler) => { handlers.set(name, handler); } };
  registerTools(server as never, { admin: db, userId: USER, scopes: ["read", "log:write"] } as never);
  return handlers;
}

describe("agent path helpers", () => {
  it("reads JSON and event-stream answers", () => {
    const msg = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: '{"status":"ready"}' }] } };
    expect(toolPayload(parseMcpBody(`event: message\ndata: ${JSON.stringify(msg)}\n\n`))).toEqual({ status: "ready" });
    expect(toolPayload(parseMcpBody(JSON.stringify(msg)))).toEqual({ status: "ready" });
    expect(toolPayload({ error: { message: "nope" } })).toEqual({ error: "nope" });
  });
  it("gives one seed and purpose one request id", () => {
    expect(requestIdFor("s", "water")).toBe(requestIdFor("s", "water"));
    expect(requestIdFor("s", "water")).not.toBe(requestIdFor("t", "water"));
    expect(requestIdFor("s", "water")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("reads energy from the nutrients list and keeps unmeasured energy unknown", () => {
    const at = (itemsWithValue: number) => ({ status: "ready", meals: [], totals: { nutrients: [{ code: "energy_kcal", amount: 0, itemsWithValue }] } });
    expect(todaySummary(at(0)).kcal).toBeNull();
    expect(todaySummary(at(1)).kcal).toBe(0);
  });
  it("reports an intent as missing only when none of its tools exists", () => {
    expect(missingIntents(Object.values(INTENT_TOOLS).map((names) => names[0]))).toEqual([]);
    expect(missingIntents([])).toEqual(Object.keys(INTENT_TOOLS));
  });
});

describe("agent contracts the journeys need", () => {
  it("registers the tools this replay calls", () => {
    expect([...tools().keys()]).toEqual(expect.arrayContaining(["get_today", "log_water"]));
  });
  it("get_today answers for the fixture day", async () => {
    const answer = await tools().get("get_today")!({ date: DATE });
    expect(answer.isError).toBeFalsy();
    expect(toolPayload({ result: answer })).toMatchObject({ date: DATE, zone: "America/Denver" });
  });
  it("the JA-001 fixture is a valid stored day", () => {
    expect(eatenSlotsSchema.safeParse({ "meal-2": MARK }).success).toBe(true);
  });
  it("JA-001 get_today tells the agent which planned meals were eaten", async () => {
    const answer = await tools().get("get_today")!({ date: DATE });
    const payload = toolPayload({ result: answer });
    expect(payload.meals).toMatchObject([{ slot: "meal-2", source: "planned", name: "Fixture bowl", kcal: 595 }]);
    expect(todaySummary(payload)).toMatchObject({ meals: 1, kcal: 595 });
  });
  // Matches the guessed names in INTENT_TOOLS: when a tool ships under another name, add it there.
  it.fails("JA-002 the agent can change meals per day, plan, swap, log and undo", () => {
    const needed = ["change meals per day", "plan a meal", "swap a dish", "log a meal", "undo a log"];
    expect(missingIntents([...tools().keys()]).filter((intent) => needed.includes(intent))).toEqual([]);
  });
});
