/**
 * The agent path: the same endpoints a member's own agent uses. A token is minted through the
 * app's connector endpoint with the member's session (POST /api/connectors/tokens), and every
 * action after that goes through the scoped MCP route (/api/mcp) with that bearer token.
 * No service key, no database write and no internal module is used here.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";

/**
 * The intents A1, A2, A3 and A6 need, with the tool names each one could ship under. The names are
 * guesses: none exists today, so a tool that ships under another name must be added here. The full
 * tools/list answer is in the receipt, so a reader can check a "missing" verdict by eye.
 * `set_constraints` (food rules: allergies, avoided foods, conditions) is not one of these intents.
 */
export const INTENT_TOOLS = {
  "read today": ["get_today"],
  "connect or skip a health permission": ["connect_health", "skip_permission"],
  "switch profile": ["switch_profile", "switch_account"],
  "plan a meal": ["plan_meal", "set_meal", "put_recipe_in_meal"],
  "change meals per day": ["set_meals_per_day", "update_schedule", "update_settings"],
  "preview affected dates": ["preview_schedule_change", "preview_meals_per_day"],
  "swap a dish": ["swap_meal", "swap_dish"],
  "log a meal": ["log_meal", "mark_eaten", "log_food"],
  "undo a log": ["undo_log", "undo", "unmark_eaten"],
  "change a setting": ["update_settings", "set_setting"],
  "schedule a reminder": ["schedule_reminder", "create_reminder"],
  "build or scale a shopping list": ["create_shopping_list", "plan_shopping_list", "scale_shopping_list"],
  "remove a pantry item": ["remove_pantry_item", "update_pantry"],
  "compare stores": ["compare_stores", "compare_prices"],
  "revoke a permission": ["revoke_token", "revoke_permission"],
  "log water (idempotent retry)": ["log_water"],
};

/**
 * Intents with no matching tool in a tools/list answer.
 * @param {Iterable<string>} toolNames
 * @param {Record<string, string[]>} [intents]
 */
export function missingIntents(toolNames, intents = INTENT_TOOLS) {
  const have = new Set(toolNames);
  return Object.entries(intents).filter(([, tools]) => !tools.some((t) => have.has(t))).map(([intent]) => intent);
}

/** A fixed request id per seed and purpose, so a retry reuses it and two runs agree. */
export function requestIdFor(seed, purpose) {
  const h = createHash("sha256").update(`${seed}:${purpose}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Parses a JSON or text/event-stream MCP answer into the JSON-RPC message. */
export function parseMcpBody(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) return JSON.parse(trimmed);
  const data = trimmed.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
  return data.length ? JSON.parse(data[data.length - 1]) : null;
}

/** The tool's own answer: structured content, or the JSON text block, or the text. */
export function toolPayload(message) {
  const result = message?.result;
  if (!result) return { error: message?.error?.message ?? "no result" };
  if (result.structuredContent) return result.structuredContent;
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  try { return JSON.parse(text); } catch { return { text, isError: Boolean(result.isError) }; }
}

export class McpClient {
  constructor(origin, token) { this.origin = origin; this.token = token; this.id = 0; this.calls = 0; }

  async rpc(method, params = {}) {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      this.calls += 1;
      const res = await fetch(`${this.origin}/api/mcp`, { method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json",
          Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: (this.id += 1), method, params }) });
      const text = await res.text();
      if (res.status === 429) { await sleep(Math.min(65, Number(res.headers.get("retry-after")) || 15) * 1000); continue; }
      let message = null;
      try { message = parseMcpBody(text); } catch { message = null; }
      return { status: res.status, message, error: res.ok ? null : safeError(text) };
    }
    return { status: 429, message: null, error: "rate limited after retries" };
  }

  async tools() {
    const res = await this.rpc("tools/list");
    return { status: res.status, names: (res.message?.result?.tools ?? []).map((t) => t.name).sort() };
  }

  async call(name, args = {}) {
    const res = await this.rpc("tools/call", { name, arguments: args });
    return { status: res.status, payload: res.message ? toolPayload(res.message) : null, error: res.error };
  }
}

function safeError(text) {
  try { const j = JSON.parse(text); return j.error?.code ?? j.code ?? j.error ?? "error"; } catch { return text.slice(0, 80); }
}

/** Mints a token with the member's own session, the way Settings does. */
export async function mintToken(page, origin, userId, label, scopes) {
  const res = await page.request.post(`${origin}/api/connectors/tokens`, {
    headers: { "x-smc-account": userId, "content-type": "application/json", origin },
    data: { label, scopes } });
  const body = await res.json().catch(() => ({}));
  if (res.status() !== 201 || !body.raw) throw new Error(`token mint ${res.status()} ${body.error?.code ?? body.code ?? ""}`);
  return { id: body.token.id, raw: body.raw, scopes: body.token.scopes };
}

export async function revokeToken(page, origin, userId, id) {
  const res = await page.request.delete(`${origin}/api/connectors/tokens/${id}`, {
    headers: { "x-smc-account": userId, origin } });
  return res.status();
}

/** The facts from get_today that a comparison should read; no ids or timestamps. */
export function todaySummary(payload) {
  if (!payload || payload.error) return { error: payload?.error ?? "none" };
  const energy = payload.totals?.nutrients?.find((n) => n.code === "energy_kcal");
  const caveats = Object.keys(payload.totals ?? {}).filter((k) => !["local_date", "nutrients", "micro_coverage_pct"].includes(k));
  return { status: payload.status, zone: payload.zone ?? null, hasTarget: Boolean(payload.target),
    meals: Array.isArray(payload.meals) ? payload.meals.length : null,
    // `intake` (JA-001) adds the eaten planned meals; `totals` is the food log only.
    kcal: payload.intake ? payload.intake.kcal.value : energy && energy.itemsWithValue > 0 ? energy.amount : null, caveats, waterCups: payload.water?.cups ?? 0 };
}
