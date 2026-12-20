import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";
import { registerTools } from "@/lib/mcp/registry";
import { makePostgrestClient, repeatUuid, type DbRow } from "../server/_helpers";

export const [MCP_A, MCP_B] = [repeatUuid("a"), repeatUuid("b")];
export const [MCP_DATE, MCP_PLAN_DATE, MCP_AT] = ["2026-10-10", "2026-12-12", "2026-12-12T18:00:00.000Z"];
export const MCP_MACROS = { kcal: 2000, protein: 110, carbs: 210, fat: 80 };
export type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };
export type ToolHandler = (input: DbRow) => Promise<ToolResult>;
export type ToolSchema = { parse: (v: unknown) => unknown };
export const parseTool = (res: ToolResult) => JSON.parse(res.content[0].text);
export const mcpFood = (name: string, kcal: number, role = "free") => ({
  name, qty: 1, unit: "whole", role,
  macros: { kcal, protein: 30, carbs: role === "protein" ? 10 : 70, fat: role === "protein" ? 5 : 20 },
});
export const mcpTarget = (user_id = MCP_A, extra: DbRow = {}): DbRow => ({
  id: "t1", user_id, rev: 4, effective_from: "2026-01-01", training_macros: MCP_MACROS, rest_macros: MCP_MACROS,
  target_source: "derived", input_weight_source: "manual", input_weight_kg: 70, input_training_weekdays: [1, 3],
  input_activity_level: "moderate", input_goal: "maintain", formula_name: "mifflin", ...extra,
});
export const planRow = (fields: DbRow, date = MCP_PLAN_DATE): DbRow => ({
  user_id: MCP_A, local_date: date, rev: 3, floor_day: false, swaps: {}, slot_notes: {},
  item_overrides: {}, eaten_slots: {}, ...fields,
});
export const mcpRpc = (method: string, name?: string, id = 1) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params: name ? { name, arguments: {} } : {} });
export const mcpPost = (body: string, o: { token?: string; headers?: Record<string, string> } = {}) =>
  new Request("https://app.test/api/mcp", {
    method: "POST", body,
    headers: { authorization: `Bearer ${o.token ?? "smc_x"}`, "content-type": "application/json", ...o.headers },
  });
export const mcpJsonPost = (body: string, o: { token?: string; headers?: Record<string, string> } = {}) =>
  mcpPost(body, { ...o, headers: { accept: "application/json, text/event-stream", ...o.headers } });
export const mountMcpTools = (admin: SupabaseClient, userId = MCP_A) => {
  const [handlers, schemas] = [new Map<string, ToolHandler>(), new Map<string, ToolSchema>()];
  registerTools({
    registerTool(name: string, meta: { inputSchema?: ToolSchema }, handler: ToolHandler) {
      handlers.set(name, handler);
      if (typeof meta?.inputSchema?.parse === "function") schemas.set(name, meta.inputSchema);
    },
  } as never, { admin, userId });
  return {
    handlers, schemas,
    async call(name: string, raw: DbRow = {}) {
      const s = schemas.get(name);
      return handlers.get(name)!(s ? (s.parse(raw) as DbRow) : raw);
    },
    async callJson(name: string, args: DbRow = {}) {
      const res = await handlers.get(name)!(args);
      return { isError: !!res.isError, text: res.content[0].text, body: parseTool(res) };
    },
  };
};
export function makeScopedMcpAgent(
  rows: Record<string, DbRow[]>,
  opts: { userId?: string; failing?: string; recordWrites?: boolean; filter?: (r: DbRow, q: URLSearchParams) => boolean } = {},
) {
  const [userId, unscoped, writes] = [opts.userId ?? MCP_A, [] as string[], [] as string[]];
  const db = makePostgrestClient(async ({ pathname, searchParams }, init) => {
    const [table, method] = [pathname.split("/").at(-1)!, init?.method ?? "GET"];
    if (opts.recordWrites && ((method !== "GET" && !pathname.includes("/rpc/")) || table === "apply_sync_op")) writes.push(table);
    if (pathname.includes("/rpc/")) return Response.json(rows[table] ?? []);
    if (opts.failing === table || opts.failing === `${table}:${searchParams.get("select")}`) {
      return Response.json({ message: "secret database detail" }, { status: 400 });
    }
    if (table !== "food_refs" && searchParams.get("user_id") !== `eq.${userId}`) unscoped.push(table);
    const found = (rows[table] ?? []).filter((r) => (opts.filter ?? ((row, q) => [...q].every(([col, f]) => {
      if (f === "is.null") return (row[col] ?? null) === null;
      const [, op, val] = /^(eq|gte|lte|in)\.(.*)$/.exec(f) ?? [];
      if (!op || row[col] === undefined) return true;
      const held = String(row[col]);
      return op === "in" ? val.slice(1, -1).split(",").includes(held)
        : op === "eq" ? held === val : op === "gte" ? held >= val : held <= val;
    })))(r, searchParams));
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    return Response.json(single ? found[0] ?? null : found);
  });
  const mcp = mountMcpTools(db, userId);
  return async (name: string, args: DbRow = {}) => {
    const out = await mcp.callJson(name, args);
    expect(unscoped).toEqual([]);
    if (opts.recordWrites) expect(writes).toEqual([]);
    return out;
  };
}
