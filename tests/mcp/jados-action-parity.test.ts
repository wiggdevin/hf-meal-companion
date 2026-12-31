import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TOOL_SCOPES } from "@/lib/mcp/registry";
import { makeFakeSupabase, repeatUuid, type DbRow } from "../server/_helpers";
import { MCP_A as USER_A, MCP_DATE as DATE, mountMcpTools, parseTool } from "./_helpers";

vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: async () => false }));

type ActionInventory = { actions: { id: string; mcpTools: string[] }[]; readOnlyMcpTools: { name: string }[] };
const dupErr = { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };

function createMcpHarness(opts: { timeZone?: string; constraintsFail?: boolean } = {}) {
  const [waterOps, shoppingOps] = [new Set<string>(), new Map<string, boolean>()];
  const [changeLog, workouts, sleepRows, constraintWrites] = [[] as DbRow[], [] as DbRow[], [] as DbRow[], [] as DbRow[]];
  const line: DbRow = { id: repeatUuid("1"), period_id: repeatUuid("2"), user_id: USER_A, rev: 1,
    name: "Oats", origin: "plan", checked: false };
  const insertUnique = (store: DbRow[], body: DbRow) => {
    if (body.request_id && store.some((r) => r.request_id === body.request_id)) return dupErr;
    const inserted = { id: crypto.randomUUID(), rev: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...body };
    store.push(inserted);
    return { data: inserted, error: null };
  };
  const db = makeFakeSupabase({
    change_log: changeLog, user_settings: [{ user_id: USER_A, time_zone: opts.timeZone ?? "America/Los_Angeles" }],
    water_log: [{ user_id: USER_A, local_date: DATE, rev: 1, cups: 2 }],
    health_workouts: workouts, manual_sleep_logs: sleepRows, shopping_lines: [line],
  }, {
    onQuery: (s) => {
      if (s.table === "health_workouts" && s.op === "insert") return insertUnique(workouts, s.payload as DbRow);
      if (s.table === "manual_sleep_logs" && s.op === "insert") return insertUnique(sleepRows, s.payload as DbRow);
      if (s.table === "shopping_lines" && s.op === "update") {
        const body = s.payload as DbRow;
        const reqId = body.last_request_id as string | undefined;
        if (reqId && shoppingOps.has(reqId)) return dupErr;
        if (reqId) shoppingOps.set(reqId, Boolean(body.checked));
        line.checked = Boolean(body.checked);
        return { data: [line], error: null };
      }
      if (s.table === "constraint_profiles") {
        if (opts.constraintsFail) return { data: null, error: { message: "database connection reset" } };
        if (s.op === "insert" || s.op === "update") { constraintWrites.push(s.payload as DbRow); return { data: s.payload, error: null }; }
        return { data: null, error: null };
      }
      return undefined;
    },
    rpc: (name, body) => {
      if (name === "apply_sync_op") {
        const op = body.p_op as { op_id: string; entity: string; entity_id: string; payload: { cups?: number } };
        if (op.entity === "water_log") {
          if (waterOps.has(op.op_id)) return { data: { op_id: op.op_id, status: "duplicate" }, error: null };
          waterOps.add(op.op_id);
          const cups = Number(op.payload.cups ?? 0);
          changeLog.push({ user_id: body.p_user_id, op_id: op.op_id, entity: "water_log", entity_key: op.entity_id,
            current: { user_id: body.p_user_id, local_date: op.entity_id, cups, rev: 1 } });
          return { data: { op_id: op.op_id, status: "applied" }, error: null };
        }
      }
      return { data: null, error: { message: "unexpected_rpc" } };
    },
  });
  return { workouts, sleepRows, waterOps, constraintWrites, ...mountMcpTools(db, USER_A) };
}

describe("Gate 03 inventory guard — MCP tools", () => {
  it("covers every registered MCP tool in TOOL_SCOPES in docs/audit/jados-actions/action-inventory.json", () => {
    const file = path.resolve(process.cwd(), "docs/audit/jados-actions/action-inventory.json");
    const inv = JSON.parse(readFileSync(file, "utf8")) as ActionInventory;
    const [writeTools, readTools] = [inv.actions.flatMap((r) => r.mcpTools), inv.readOnlyMcpTools.map((r) => r.name)];
    const inventoried = new Set([...writeTools, ...readTools]);
    const missing = Object.keys(TOOL_SCOPES).filter((t) => !inventoried.has(t));
    const stale = [...inventoried].filter((t) => !(t in TOOL_SCOPES));
    expect(missing, `Uninventoried MCP tools: ${missing.join(", ")}`).toEqual([]);
    expect(stale, `Stale MCP tools in inventory: ${stale.join(", ")}`).toEqual([]);
    expect(writeTools.filter((t) => readTools.includes(t))).toEqual([]);
  });
});

describe("JG-005..JG-011 MCP action parity", () => {
  it("JG-005: log_workout deduplicates retries with requestId and rejects calls without one", async () => {
    const base = { modality: "endurance", start: "2026-10-10T07:00:00-07:00", end: "2026-10-10T07:45:00-07:00" };
    const [h, h2] = [createMcpHarness(), createMcpHarness()];
    const args = { ...base, requestId: "req-workout-1" };
    expect((await h.call("log_workout", args)).isError).toBeUndefined();
    expect((await h.call("log_workout", args)).isError).toBeUndefined();
    expect(h.workouts).toHaveLength(1);
    await expect(h2.call("log_workout", base)).rejects.toThrow();
    const direct = await h2.handlers.get("log_workout")!(base);
    expect([direct.isError, parseTool(direct), h2.workouts.length]).toEqual([
      true, expect.objectContaining({ error: "invalid_arguments" }), 0,
    ]);
  });

  it.each([["log_workout", "workouts", { modality: "strength" }], ["log_sleep", "sleepRows", {}]] as const)(
    "JG-011: %s refuses reused requestId with changed entry and replays offset/corrected retry", async (tool, rows, extra) => {
      const h = createMcpHarness();
      const first = { ...extra, requestId: "reused", start: "2026-10-10T17:00:00Z", end: "2026-10-10T18:00:00Z" };
      const changed = [{ ...first, start: "2026-10-11T07:00:00Z", end: "2026-10-11T08:00:00Z" },
        ...(tool === "log_workout" ? [{ ...first, modality: "endurance" }] : [])];
      expect((await h.call(tool, first)).isError).toBeUndefined();
      for (const args of changed) {
        const out = await h.call(tool, args);
        expect([out.isError, parseTool(out)]).toEqual([true, expect.objectContaining({ error: "idempotency_conflict" })]);
      }
      expect((await h.call(tool, { ...first, start: "2026-10-10T10:00:00-07:00" })).isError).toBeUndefined();
      expect(h[rows]).toHaveLength(1);
      if (tool === "log_workout") {
        const edited = { modality: "strength", requestId: "edited", start: "2026-10-10T17:00:00Z", end: "2026-10-10T18:00:00Z" };
        await h.call("log_workout", edited);
        Object.assign(h.workouts[1], { rev: 2, end_time: "2026-10-10T18:30:00Z" });
        expect((await h.call("log_workout", edited)).isError).toBeUndefined();
        expect(h.workouts).toHaveLength(2);
      }
    });

  it("JG-006/007/008: resolves account tz, enforces log_water idempotency, and wraps set_constraints errors", async () => {
    const h = createMcpHarness({ timeZone: "America/Los_Angeles" });
    await h.call("log_workout", { modality: "endurance", start: "2026-10-10T22:30:00-07:00",
      end: "2026-10-10T23:00:00-07:00", requestId: "req-tz-workout" });
    await h.call("log_sleep", { start: "2026-10-10T22:30:00-07:00", end: "2026-10-11T06:30:00-07:00", requestId: "req-tz-sleep" });
    expect([h.workouts[0]?.tz, h.sleepRows[0]?.local_date]).toEqual(["America/Los_Angeles", "2026-10-10"]);

    const requestId = repeatUuid("4");
    expect((await h.call("log_water", { date: DATE, cups: 6, requestId })).isError).toBeUndefined();
    expect(parseTool(await h.call("log_water", { date: DATE, cups: 6, requestId }))).toMatchObject({ status: "duplicate" });
    for (const conflict of [{ date: DATE, cups: 9, requestId }, { date: "2026-10-11", cups: 6, requestId }]) {
      const out = await h.call("log_water", conflict);
      expect([out.isError, parseTool(out)]).toEqual([true, expect.objectContaining({ error: "idempotency_conflict" })]);
    }
    await h.call("log_water", { date: DATE, cups: 8, requestId: repeatUuid("6") });
    expect(parseTool(await h.call("log_water", { date: DATE, cups: 6, requestId }))).toMatchObject({ status: "duplicate", requestId });

    const shop = await h.call("set_shopping_checked", { periodId: repeatUuid("2"), lineId: repeatUuid("1"),
      checked: true, expectedRevision: 1, requestId: repeatUuid("5") });
    expect(shop.isError).toBe(true);
    expect(parseTool(shop)).toHaveProperty("error");

    const fail = await createMcpHarness({ constraintsFail: true }).call("set_constraints", { baseRev: 0, avoidAllergens: ["peanut"] });
    expect([fail.isError, parseTool(fail)]).toEqual([true,
      expect.objectContaining({ error: "internal", message: "Could not read the constraint profile." })]);
    expect(fail.content[0].text).not.toContain("database connection reset");

    const bad = { baseRev: 0, avoidAllergens: ["peanut"], userId: "other-user" };
    await expect(h.call("set_constraints", bad)).rejects.toThrow();
    expect(parseTool(await h.handlers.get("set_constraints")!(bad))).toEqual({ error: "invalid_arguments" });
    expect(parseTool(await h.call("set_constraints", { baseRev: 0, avoidAllergens: ["peanut\ninjected"] })))
      .toMatchObject({ error: "invalid_rule_name" });
    expect(h.constraintWrites).toHaveLength(0);
  });
});
