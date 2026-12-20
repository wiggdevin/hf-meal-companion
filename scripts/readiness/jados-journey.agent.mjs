/** Agent path helpers: member-minted MCP tokens, scoped /api/mcp client, and health ingest. */
import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export const INTENT_TOOLS = {
  "read today": ["get_today"], "connect or skip a health permission": ["connect_health", "skip_permission"],
  "switch profile": ["switch_profile", "switch_account"], "plan a meal": ["plan_meal", "set_meal", "put_recipe_in_meal"],
  "change meals per day": ["set_meals_per_day", "update_schedule", "update_settings"],
  "preview affected dates": ["preview_schedule_change", "preview_meals_per_day"],
  "swap a dish": ["swap_meal", "swap_dish"], "log a meal": ["log_meal", "mark_eaten", "log_food"],
  "undo a log": ["undo_log", "undo", "unmark_eaten"], "change a setting": ["update_settings", "set_setting"],
  "schedule a reminder": ["schedule_reminder", "create_reminder"],
  "build or scale a shopping list": ["create_shopping_list", "plan_shopping_list", "scale_shopping_list"],
  "remove a pantry item": ["remove_pantry_item", "update_pantry"], "compare stores": ["compare_stores", "compare_prices"],
  "revoke a permission": ["revoke_token", "revoke_permission"], "log water (idempotent retry)": ["log_water"], };
/** @param {readonly string[]} toolNames @param {Record<string, readonly string[]>} [intents] */
export const missingIntents = (toolNames, intents = INTENT_TOOLS) => {
  const have = new Set(toolNames); return Object.entries(intents).filter(([, ts]) => !ts.some((t) => have.has(t))).map(([k]) => k); };
export async function missingToolSteps(h, defs) {
  for (const [id, title, intent] of defs)
    await h.s(id, title, "(no call: no tool)", "Agent can do what the person did", async () => (
      missingIntents(h.toolNames).includes(intent)
        ? { actual: `tools/list has no tool to ${intent}`, gap: true }
        : { actual: `a tool for "${intent}" exists; this replay does not call it yet`, blocked: true })); }
export async function checkMissingTools(h, mcp, intents) {
  const missing = missingIntents((await mcp.tools()).names, intents);
  missing.forEach((i) => h.gapNote(`agent: no tool to ${i}`));
  return { actual: missing.length ? `no tool to: ${missing.join("; ")}` : "all present",
    gap: missing.length > 0, pass: !missing.length }; }
export const requestIdFor = (seed, purpose) => {
  const h = createHash("sha256").update(`${seed}:${purpose}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
export function parseMcpBody(text) {
  const t = text.trim(); if (!t) return null; if (t.startsWith("{")) return JSON.parse(t);
  const data = t.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
  return data.length ? JSON.parse(data.at(-1)) : null; }
export function toolPayload(msg) {
  const r = msg?.result; if (!r) return { error: msg?.error?.message ?? "no result" };
  if (r.structuredContent) return r.structuredContent;
  const text = r.content?.find((c) => c.type === "text")?.text ?? "";
  try { return JSON.parse(text); } catch { return { text, isError: Boolean(r.isError) }; } }
const safeError = (t) => {
  try { const j = JSON.parse(t); return j.error?.code ?? j.code ?? j.error ?? "error"; } catch { return t.slice(0, 80); } };
export class McpClient {
  constructor(origin, token) { this.origin = origin; this.token = token; this.id = 0; this.calls = 0; }
  async rpc(method, params = {}) {
    for (let i = 0; i < 6; i += 1) {
      this.calls += 1;
      const res = await fetch(`${this.origin}/api/mcp`, { method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json",
          Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: (this.id += 1), method, params }) });
      const text = await res.text();
      if (res.status === 429) { await sleep(Math.min(65, Number(res.headers.get("retry-after")) || 15) * 1000); continue; }
      let message = null; try { message = parseMcpBody(text); } catch { /* leave null */ }
      return { status: res.status, message, error: res.ok ? null : safeError(text) }; }
    return { status: 429, message: null, error: "rate limited after retries" }; }
  async tools() {
    const res = await this.rpc("tools/list");
    return { status: res.status, names: (res.message?.result?.tools ?? []).map((t) => t.name).sort() }; }
  async call(name, args = {}) {
    const res = await this.rpc("tools/call", { name, arguments: args });
    return { status: res.status, payload: res.message ? toolPayload(res.message) : null, error: res.error }; } }
export async function mintToken(page, origin, userId, label, scopes) {
  const res = await page.request.post(`${origin}/api/connectors/tokens`, {
    headers: { "x-smc-account": userId, "content-type": "application/json", origin }, data: { label, scopes } });
  const body = await res.json().catch(() => ({}));
  if (res.status() !== 201 || !body.raw) throw new Error(`token mint ${res.status()} ${body.error?.code ?? body.code ?? ""}`);
  return { id: body.token.id, raw: body.raw, scopes: body.token.scopes }; }
export const revokeToken = async (page, origin, userId, id) => (await page.request.delete(
  `${origin}/api/connectors/tokens/${id}`, { headers: { "x-smc-account": userId, origin } })).status();
export async function mintHealthToken(page, origin, userId, deviceLabel, timeZone) {
  const data = { kind: "apple_healthkit", device_label: deviceLabel, ...(timeZone ? { time_zone: timeZone } : {}) };
  const minted = await page.request.post(`${origin}/api/health/tokens`, {
    headers: { "x-smc-account": userId, "content-type": "application/json", origin }, data });
  const { token } = await minted.json().catch(() => ({}));
  if (!token) throw new Error(`health token ${minted.status()}`);
  return token; }
export const ingestHealth = (origin, token, payload) => fetch(`${origin}/api/health/ingest`, { method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
export function todaySummary(p) {
  if (!p || p.error) return { error: p?.error ?? "none" };
  const energy = p.totals?.nutrients?.find((n) => n.code === "energy_kcal");
  const caveats = Object.keys(p.totals ?? {}).filter((k) => !["local_date", "nutrients", "micro_coverage_pct"].includes(k));
  return { status: p.status, zone: p.zone ?? null, hasTarget: Boolean(p.target),
    meals: Array.isArray(p.meals) ? p.meals.length : null, caveats, waterCups: p.water?.cups ?? 0,
    kcal: p.intake ? p.intake.kcal.value : energy?.itemsWithValue > 0 ? energy.amount : null }; }
