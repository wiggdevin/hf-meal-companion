import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { registerTools, TOOL_SCOPES } from "@/lib/mcp/registry";

vi.mock("@/lib/server/recipe-access", () => ({
  recipeAccessEnabled: async () => false,
}));

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DATE = "2026-10-10";

type Row = Record<string, unknown>;
type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };
type Handler = (args: Row) => Promise<ToolResult>;

type ActionInventory = {
  actions: { id: string; mcpTools: string[] }[];
  readOnlyMcpTools: { name: string; scope: string; ownerModule: string }[];
};

function loadInventory(): ActionInventory {
  const file = path.resolve(process.cwd(), "docs/audit/jados-actions/action-inventory.json");
  return JSON.parse(readFileSync(file, "utf8")) as ActionInventory;
}

function createMcpHarness(opts: { timeZone?: string; constraintsFail?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const schemas = new Map<string, { parse: (v: unknown) => unknown }>();
  const waterOps = new Map<string, { date: string; cups: number }>();
  const changeLog: Row[] = [];
  const workouts: Row[] = [];
  const sleepRows: Row[] = [];
  const constraintWrites: Row[] = [];
  const shoppingLines: Row[] = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      period_id: "22222222-2222-4222-8222-222222222222",
      user_id: USER_A,
      rev: 1,
      name: "Oats",
      origin: "plan",
      checked: false,
    },
  ];
  const shoppingCheckedOps = new Map<string, boolean>();

  const db = createClient("https://example.test", "fixture", {
    global: {
      fetch: async (url, init) => {
        const { pathname, searchParams } = new URL(String(url));
        const table = pathname.split("/").at(-1) ?? "";
        const method = init?.method ?? "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Row) : {};

        if (pathname.includes("/rpc/")) {
          if (table === "apply_sync_op") {
            const op = body.p_op as { op_id: string; entity: string; entity_id: string; payload: { cups?: number } };
            if (op.entity === "water_log") {
              if (waterOps.has(op.op_id)) {
                return Response.json({ op_id: op.op_id, status: "duplicate" });
              }
              const cups = Number(op.payload.cups ?? 0);
              waterOps.set(op.op_id, { date: op.entity_id, cups });
              changeLog.push({
                user_id: body.p_user_id,
                op_id: op.op_id,
                entity: "water_log",
                entity_key: op.entity_id,
                current: { user_id: body.p_user_id, local_date: op.entity_id, cups, rev: 1 },
              });
              return Response.json({ op_id: op.op_id, status: "applied" });
            }
          }
          return Response.json({ error: "unexpected_rpc" }, { status: 500 });
        }

        if (table === "change_log") {
          const opId = searchParams.get("op_id")?.replace(/^eq\./, "");
          const uid = searchParams.get("user_id")?.replace(/^eq\./, "");
          const match = changeLog.find((r) => r.op_id === opId && (!uid || r.user_id === uid)) ?? null;
          return Response.json(match);
        }

        if (table === "user_settings") {
          return Response.json({ time_zone: opts.timeZone ?? "America/Los_Angeles" });
        }

        if (table === "water_log") {
          return Response.json({ local_date: DATE, rev: 1, cups: 2 });
        }

        if (table === "health_workouts") {
          if (method === "POST") {
            const reqId = body.request_id as string | null | undefined;
            if (reqId && workouts.some((w) => w.request_id === reqId)) {
              return Response.json(
                { code: "23505", message: "duplicate key value violates unique constraint" },
                { status: 409 },
              );
            }
            const inserted = { id: crypto.randomUUID(), rev: 1, ...body };
            workouts.push(inserted);
            return Response.json(inserted);
          }
          const reqFilter = searchParams.get("request_id")?.replace(/^eq\./, "");
          const match = reqFilter
            ? workouts.find((w) => w.request_id === reqFilter) ?? null
            : workouts[0] ?? null;
          return Response.json(match);
        }

        if (table === "manual_sleep_logs") {
          if (method === "POST") {
            const reqId = body.request_id as string | undefined;
            if (reqId && sleepRows.some((s) => s.request_id === reqId)) {
              return Response.json(
                { code: "23505", message: "duplicate key value violates unique constraint" },
                { status: 409 },
              );
            }
            const inserted = { id: crypto.randomUUID(), rev: 1, ...body };
            sleepRows.push(inserted);
            return Response.json(inserted);
          }
          const reqFilter = searchParams.get("request_id")?.replace(/^eq\./, "");
          const match = reqFilter
            ? sleepRows.find((s) => s.request_id === reqFilter) ?? null
            : sleepRows[0] ?? null;
          return Response.json(match);
        }

        if (table === "shopping_lines") {
          const line = shoppingLines[0];
          if (method === "PATCH") {
            const reqId = body.last_request_id as string | undefined;
            if (reqId && shoppingCheckedOps.has(reqId)) {
              return Response.json(
                { code: "23505", message: "duplicate key value" },
                { status: 409 },
              );
            }
            if (reqId) shoppingCheckedOps.set(reqId, Boolean(body.checked));
            line.checked = Boolean(body.checked);
            return Response.json([line]);
          }
          return Response.json(line);
        }

        if (table === "constraint_profiles") {
          if (opts.constraintsFail) {
            return Response.json(
              { message: "database connection reset" },
              { status: 500 },
            );
          }
          if (method === "POST" || method === "PATCH") {
            constraintWrites.push(body);
            return Response.json(body);
          }
          return Response.json(null);
        }

        return Response.json([]);
      },
    },
  });

  registerTools(
    {
      registerTool(
        name: string,
        meta: { inputSchema?: { parse?: (v: unknown) => unknown } },
        handler: Handler,
      ) {
        handlers.set(name, handler);
        if (meta?.inputSchema && typeof meta.inputSchema.parse === "function") {
          schemas.set(name, meta.inputSchema as { parse: (v: unknown) => unknown });
        }
      },
    } as never,
    { admin: db, userId: USER_A },
  );

  return {
    workouts,
    sleepRows,
    waterOps,
    constraintWrites,
    schemas,
    handlers,
    async call(name: string, rawArgs: Row = {}): Promise<ToolResult> {
      const schema = schemas.get(name);
      const parsed = schema ? (schema.parse(rawArgs) as Row) : rawArgs;
      return handlers.get(name)!(parsed);
    },
  };
}

describe("Gate 03 inventory guard — MCP tools", () => {
  it("covers every registered MCP tool in TOOL_SCOPES in docs/audit/jados-actions/action-inventory.json", () => {
    const inventory = loadInventory();
    const writeTools = inventory.actions.flatMap((row) => row.mcpTools);
    const readTools = inventory.readOnlyMcpTools.map((row) => row.name);
    const inventoried = new Set([...writeTools, ...readTools]);
    const codeTools = Object.keys(TOOL_SCOPES);

    const missing = codeTools.filter((tool) => !inventoried.has(tool));
    const stale = [...inventoried].filter((tool) => !(tool in TOOL_SCOPES));

    expect(missing, `Uninventoried MCP tools: ${missing.join(", ")}`).toEqual([]);
    expect(stale, `Stale MCP tools in inventory: ${stale.join(", ")}`).toEqual([]);

    // No tool should be listed as both write and read-only.
    const overlap = writeTools.filter((tool) => readTools.includes(tool));
    expect(overlap).toEqual([]);
  });
});

describe("JG-005 (S2) — MCP log_workout allows omitting requestId and duplicates on retry", () => {
  it("companion: log_workout deduplicates retries when requestId is supplied", async () => {
    const h = createMcpHarness();
    const args = {
      modality: "endurance",
      start: "2026-10-10T07:00:00-07:00",
      end: "2026-10-10T07:45:00-07:00",
      requestId: "req-workout-1",
    };

    const first = await h.call("log_workout", args);
    const second = await h.call("log_workout", args);
    expect(first.isError).toBeUndefined();
    expect(second.isError).toBeUndefined();
    expect(h.workouts).toHaveLength(1);
  });

  it("JG-005: log_workout requires requestId and rejects calls without one without inserting rows", async () => {
    const h = createMcpHarness();
    const argsWithoutRequestId = {
      modality: "endurance",
      start: "2026-10-10T07:00:00-07:00",
      end: "2026-10-10T07:45:00-07:00",
    };

    // Parity with log_sleep, log_water, add_shopping_item, set_shopping_checked:
    // omitting requestId must be refused by both the input schema and the handler.
    await expect(h.call("log_workout", argsWithoutRequestId)).rejects.toThrow();
    const direct = await h.handlers.get("log_workout")!(argsWithoutRequestId);
    expect(direct.isError).toBe(true);
    expect(JSON.parse(direct.content[0].text)).toMatchObject({ error: "invalid_arguments" });
    expect(h.workouts).toHaveLength(0);
  });
});

describe("JG-011 (S3) — a reused request id with another entry", () => {
  const CASES = [
    ["log_workout", "workouts", { modality: "strength" }],
    ["log_sleep", "sleepRows", {}],
  ] as const;
  it.each(CASES)("JG-011: %s refuses it and keeps the first entry", async (tool, rows, extra) => {
    const h = createMcpHarness();
    const first = { ...extra, requestId: "reused", start: "2026-10-10T17:00:00Z", end: "2026-10-10T18:00:00Z" };
    const changed = [
      { ...first, start: "2026-10-11T07:00:00Z", end: "2026-10-11T08:00:00Z" },
      ...(tool === "log_workout" ? [{ ...first, modality: "endurance" }] : []),
    ];
    expect((await h.call(tool, first)).isError).toBeUndefined();
    for (const args of changed) {
      const out = await h.call(tool, args);
      expect(out.isError).toBe(true);
      expect(JSON.parse(out.content[0].text)).toMatchObject({ error: "idempotency_conflict" });
    }
    // The same moment in another offset is still a retry.
    expect((await h.call(tool, { ...first, start: "2026-10-10T10:00:00-07:00" })).isError).toBeUndefined();
    expect(h[rows]).toHaveLength(1);
  });

  it("JG-011: a retry of a workout that was corrected since then still replays", async () => {
    const h = createMcpHarness();
    const args = { modality: "strength", requestId: "edited", start: "2026-10-10T17:00:00Z", end: "2026-10-10T18:00:00Z" };
    await h.call("log_workout", args);
    Object.assign(h.workouts[0], { rev: 2, end_time: "2026-10-10T18:30:00Z" });
    expect((await h.call("log_workout", args)).isError).toBeUndefined();
    expect(h.workouts).toHaveLength(1);
  });
});

describe("JG-006 (S2) — MCP log_sleep defaults tz to UTC instead of account time_zone", () => {
  it("companion: log_workout omitting tz resolves account time_zone America/Los_Angeles", async () => {
    const h = createMcpHarness({ timeZone: "America/Los_Angeles" });
    await h.call("log_workout", {
      modality: "endurance",
      start: "2026-10-10T22:30:00-07:00",
      end: "2026-10-10T23:00:00-07:00",
      requestId: "req-tz-workout",
    });

    expect(h.workouts).toHaveLength(1);
    expect(h.workouts[0]?.tz).toBe("America/Los_Angeles");
  });

  it("JG-006: log_sleep omitting tz resolves account time_zone America/Los_Angeles instead of UTC", async () => {
    const h = createMcpHarness({ timeZone: "America/Los_Angeles" });
    await h.call("log_sleep", {
      start: "2026-10-10T22:30:00-07:00",
      end: "2026-10-11T06:30:00-07:00",
      requestId: "req-tz-sleep",
    });

    expect(h.sleepRows).toHaveLength(1);
    // Expected: 22:30 PDT on 2026-10-10 belongs to local_date "2026-10-10", not UTC "2026-10-11".
    expect(h.sleepRows[0]?.local_date).toBe("2026-10-10");
  });
});

describe("JG-007 (S2) — MCP log_water returns duplicate instead of idempotency_conflict on conflicting cups", () => {
  it("companion: log_water with same requestId and same cups succeeds idempotently", async () => {
    const h = createMcpHarness();
    const requestId = "33333333-3333-4333-8333-333333333333";

    const first = await h.call("log_water", { date: DATE, cups: 6, requestId });
    const retry = await h.call("log_water", { date: DATE, cups: 6, requestId });
    expect(first.isError).toBeUndefined();
    expect(retry.isError).toBeUndefined();
    expect(JSON.parse(retry.content[0].text)).toMatchObject({ status: "duplicate" });
  });

  it("JG-007: log_water reusing requestId with different cups or date returns isError idempotency_conflict", async () => {
    const h = createMcpHarness();
    const requestId = "44444444-4444-4444-8444-444444444444";

    const first = await h.call("log_water", { date: DATE, cups: 6, requestId });
    expect(first.isError).toBeUndefined();

    // Parity with set_shopping_checked (lib/mcp/shopping-tools.ts:51) and add_shopping_item:
    // reusing a requestId with a conflicting cup count or date must fail as idempotency_conflict.
    const conflictingCups = await h.call("log_water", { date: DATE, cups: 9, requestId });
    expect(conflictingCups.isError).toBe(true);
    expect(JSON.parse(conflictingCups.content[0].text)).toMatchObject({ error: "idempotency_conflict" });

    const conflictingDate = await h.call("log_water", { date: "2026-10-11", cups: 6, requestId });
    expect(conflictingDate.isError).toBe(true);
    expect(JSON.parse(conflictingDate.content[0].text)).toMatchObject({ error: "idempotency_conflict" });

    // A later distinct requestId updating water does not break an idempotent retry of the original request.
    const later = await h.call("log_water", {
      date: DATE,
      cups: 8,
      requestId: "66666666-6666-4666-8666-666666666666",
    });
    expect(later.isError).toBeUndefined();
    const retryOriginal = await h.call("log_water", { date: DATE, cups: 6, requestId });
    expect(retryOriginal.isError).toBeUndefined();
    expect(JSON.parse(retryOriginal.content[0].text)).toMatchObject({ status: "duplicate", requestId });
  });
});

describe("JG-008 (S3) — MCP set_constraints bypasses tool() error wrapping and strict schema", () => {
  it("companion: tool()-wrapped MCP write tools catch HttpError and return structured isError", async () => {
    const h = createMcpHarness();
    const result = await h.call("set_shopping_checked", {
      periodId: "22222222-2222-4222-8222-222222222222",
      lineId: "11111111-1111-4111-8111-111111111111",
      checked: true,
      expectedRevision: 1,
      requestId: "55555555-5555-4555-8555-555555555555",
    });

    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toHaveProperty("error");
  });

  it("JG-008: set_constraints catches HttpError, rejects unknown keys, and never mutates on refusal", async () => {
    const failing = createMcpHarness({ constraintsFail: true });

    // Like every tool()-wrapped MCP handler (lib/mcp/tool.ts:6-22), set_constraints catches
    // HttpError and returns { isError: true, content } without leaking raw database errors.
    const result = await failing.call("set_constraints", {
      baseRev: 0,
      avoidAllergens: ["peanut"],
    });
    expect(result.isError).toBe(true);
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      error: "internal",
      message: "Could not read the constraint profile.",
    });
    expect(result.content[0].text).not.toContain("database connection reset");

    // Unknown keys are refused at both schema parse and direct handler invocation, with zero writes.
    const h = createMcpHarness();
    const withUnknown = { baseRev: 0, avoidAllergens: ["peanut"], userId: "other-user" };
    await expect(h.call("set_constraints", withUnknown)).rejects.toThrow();
    const directUnknown = await h.handlers.get("set_constraints")!(withUnknown);
    expect(directUnknown.isError).toBe(true);
    expect(JSON.parse(directUnknown.content[0].text)).toEqual({ error: "invalid_arguments" });
    expect(h.constraintWrites).toHaveLength(0);

    // Existing allergen/rule validation (one-line rule names) still refuses bad input as isError without writing.
    const badName = await h.call("set_constraints", {
      baseRev: 0,
      avoidAllergens: ["peanut\ninjected"],
    });
    expect(badName.isError).toBe(true);
    expect(JSON.parse(badName.content[0].text)).toMatchObject({ error: "invalid_rule_name" });
    expect(h.constraintWrites).toHaveLength(0);
  });
});
