/** Pure helpers for the JADOS paired journey replay (no network, fs, or clock side effects). */
import { createHash } from "node:crypto";

export const DEFAULT_PORT = 3000, DEFAULT_SEED = "jados-a-seed-1";
export const STATUSES = ["PASS", "FAIL", "GAP", "BLOCKED"];
export const CASES = ["A1", "A2", "A3", "A5", "A6", "A7", "A8"], PATHS = ["human", "agent"];
export const SCRUBBED_ENV = [
  "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DATABASE_URL",
  "TYPESAFE_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY", "FDC_API_KEY", "CATALOG_IMPORT_DB_URL", "OURA_CLIENT_SECRET", ];
export const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TERM",
  "PNPM_HOME", "COREPACK_HOME", "NODE_EXTRA_CA_CERTS"];
const LOCAL_KEYS = new Set(SCRUBBED_ENV.slice(0, 5)); const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_TS = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const VOLATILE_KEYS = new Set((
  "id user_id created_at updated_at deleted_at client_ts server_ts eaten_at logged_at last_used_at revoked_at "
  + "expires_at op_id token_hash token_prefix request_id requestId screenshot durationMs ms email at onboarded_at "
  + "first_opened_at food_world_set_at food_world_default_due_at seq change_seq server_seq hash etag tokenId "
  + "label_suffix time consumed_at"
).split(" "));
export const localDate = (zone, at = new Date()) => new Intl.DateTimeFormat("en-CA", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
export function parseArgs(argv) {
  const out = { baseline: false, port: DEFAULT_PORT, seed: DEFAULT_SEED, runs: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i]; if (a === "--baseline") out.baseline = true;
    else if (a === "--port" || a === "--seed" || a === "--runs") {
      const v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`);
      if (a === "--seed") { out.seed = v; continue; } const n = Number(v);
      if (!Number.isInteger(n) || n < 1) throw new Error(`${a} must be a positive integer`);
      if (a === "--port" && (n < 1024 || n > 65535)) throw new Error("--port must be 1024-65535");
      if (a === "--runs" && n > 3) throw new Error("--runs must be 1-3");
      out[a.slice(2)] = n;
    } else throw new Error(`Unknown argument: ${a}`); }
  return out; }
export function assertLoopback(raw, label = "SUPABASE_TEST_URL") {
  if (!raw) throw new Error(`${label} is missing`);
  let u; try { u = new URL(raw); } catch { throw new Error(`${label} is invalid`); }
  if (u.protocol !== "http:" || !LOOPBACK.has(u.hostname))
    throw new Error(`Refusing non-local ${label} host: ${u.hostname || "unknown"}`);
  if (u.username || u.password) throw new Error(`Refusing ${label} with credentials`);
  return u; }
export function assertLoopbackDb(raw) {
  if (!raw) return null;
  const host = /^postgres(?:ql)?:\/\/[^@]*@([^:/?]+)/i.exec(raw)?.[1];
  if (!host || !LOOPBACK.has(host)) throw new Error(`Refusing non-local database host: ${host ?? "unknown"}`);
  return host; }
export function serverEnv(parent, local, extra = {}) {
  assertLoopback(local.url);
  const env = Object.fromEntries(INHERITED_ENV.filter((k) => parent[k] !== undefined).map((k) => [k, parent[k]]));
  Object.assign(env, { NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
    SUPABASE_TEST_URL: local.url, SUPABASE_TEST_SERVICE_ROLE_KEY: local.serviceKey,
    SUPABASE_URL: local.url, SUPABASE_SERVICE_ROLE_KEY: local.serviceKey,
    NEXT_PUBLIC_SUPABASE_URL: local.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.anonKey,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: local.anonKey }, extra);
  for (const k of SCRUBBED_ENV) if (env[k] !== undefined && !LOCAL_KEYS.has(k)) delete env[k];
  for (const k of ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_TEST_URL"]) assertLoopback(env[k], k);
  return env; }
export function redact(value, exact = []) {
  let t = String(value ?? ""); for (const s of exact.filter(Boolean)) t = t.split(s).join("<redacted>");
  return t.replace(/([?#&](?:access_token|refresh_token|token|token_hash|code)=)[^&#\s'"`]+/gi, "$1<redacted>")
    .replace(/eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}/g, "<redacted>")
    .replace(/\b(?:sb|smc|mc)_[A-Za-z0-9_-]{12,}/g, "<redacted>")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer <redacted>")
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, "<redacted>"); }
export const dayOffset = (anchor, date) => {
  const d = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000);
  return !Number.isFinite(d) ? date : d === 0 ? "D0" : `D${d > 0 ? "+" : ""}${d}`; };
/** @param {unknown} v @param {{ anchor?: string | null }} [opts] @returns {unknown} */
export function normalize(v, { anchor = null } = {}) {
  if (Array.isArray(v)) return v.map((i) => normalize(i, { anchor }));
  if (v && typeof v === "object") return Object.fromEntries(
    Object.keys(v).sort().filter((k) => !VOLATILE_KEYS.has(k)).map((k) => [k, normalize(v[k], { anchor })]));
  if (typeof v !== "string") return v;
  const t = v.replace(ISO_TS, "<ts>").replace(UUID, "<uuid>").replace(EMAIL, "<email>");
  return anchor ? t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => dayOffset(anchor, d)) : t; }
export const stableStringify = (v) => Array.isArray(v) ? `[${v.map(stableStringify).join(",")}]`
  : v && typeof v === "object"
    ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(",")}}`
    : JSON.stringify(v ?? null);
export function icsFacts(text) {
  const u = text.replace(/\r?\n[ \t]/g, ""), all = (re) => [...u.matchAll(re)].map((m) => m[1].trim());
  return { events: (u.match(/^BEGIN:VEVENT/gm) ?? []).length, alarms: (u.match(/^BEGIN:VALARM/gm) ?? []).length,
    uids: all(/^UID:(.+)$/gm), starts: all(/^DTSTART[^:\r\n]*:(.+)$/gm),
    zones: [...new Set([...all(/TZID=([^:;\r\n]+)/g), ...all(/^TZID:(.+)$/gm), ...all(/^X-WR-TIMEZONE:(.+)$/gm)])].sort() }; }
export const digest = (v) => createHash("sha256").update(stableStringify(v)).digest("hex").slice(0, 16);
export function diffPaths(a, b, prefix = "") {
  if (Object.is(a, b)) return [];
  const bothObj = a && b && typeof a === "object" && typeof b === "object";
  if (!bothObj || Array.isArray(a) !== Array.isArray(b)) return [prefix || "<root>"];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((k) =>
    diffPaths(a[k], b[k], Array.isArray(a) ? `${prefix}[${k}]` : prefix ? `${prefix}.${k}` : k)); }
/** @param {{ blocked?: string | null; gap?: string | null; pass?: boolean }} [opts] */
export const stepStatus = ({ blocked = null, gap = null, pass = false }) => blocked ? "BLOCKED" : gap ? "GAP" : pass ? "PASS" : "FAIL";
export const comparableStep = (s) => ({
  case: s.case, path: s.path, id: s.id, title: s.title, status: s.status, expected: s.expected,
  actual: normalize(s.actual ?? "", { anchor: s.anchor ?? null }),
  persisted: normalize(s.persisted ?? null, { anchor: s.anchor ?? null }),
  afterReload: normalize(s.afterReload ?? null, { anchor: s.anchor ?? null }), });
export const comparableReceipt = (r) => ({ seed: r.seed, steps: r.steps.map(comparableStep),
  comparisons: (r.comparisons ?? []).map((c) => normalize(c)) });
export function compareRuns(first, second) {
  const a = comparableReceipt(first), b = comparableReceipt(second), differences = diffPaths(a, b);
  return { agree: !differences.length, digestA: digest(a), digestB: digest(b), differences }; }
export const summarize = (steps) => Object.fromEntries(CASES.flatMap((id) => PATHS.map((path) => {
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const s of steps) if (s.case === id && s.path === path) counts[s.status] += 1;
  return [`${id}/${path}`, counts];
}))); const cell = (t) => String(t ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");
export function markdownReceipt(r) {
  const lines = [`# JADOS paired journey replay — ${r.label}`, "",
    `Date: ${r.date}  `, `Seed: \`${r.seed}\`  `, `Commit: \`${r.commit}\`  `,
    `Target: \`${r.origin}\` against local Supabase \`${r.backend}\` only  `, `Agent path: ${r.agentPath}  `,
    `Model: ${r.model}  `, `Cleanup: ${r.cleanup}  `, `Digest: \`${digest(comparableReceipt(r))}\``, "",
    "## Summary", "", "| Case/path | PASS | FAIL | GAP | BLOCKED |", "|---|---:|---:|---:|---:|",
    ...Object.entries(summarize(r.steps)).map(([k, c]) => `| ${k} | ${c.PASS} | ${c.FAIL} | ${c.GAP} | ${c.BLOCKED} |`)];
  for (const id of CASES) {
    lines.push("", `## ${id}`, "", "| Step | Path | Input / taps | Expected | Actual | After reload | Result | Evidence |",
      "|---|---|---|---|---|---|:---:|---|",
      ...r.steps.filter((x) => x.case === id).map((s) => {
        const rel = typeof s.afterReload === "string" ? s.afterReload : JSON.stringify(s.afterReload ?? "—");
        return `| ${cell(s.id)} ${cell(s.title)} | ${s.path} | ${cell(s.input)} | ${cell(s.expected)} | ${cell(s.actual)} | `
          + `${cell(rel)} | **${s.status}** | ${cell([s.before, s.after].filter(Boolean).join(" → ") || "—")} |`;
      }));
    const comps = (r.comparisons ?? []).filter((c) => c.case === id);
    if (comps.length) lines.push("", "Human vs agent persisted state:", "",
      ...comps.map((c) => `- ${c.what}: ${c.equal ? "equal" : `differs at ${c.differences.join(", ")}`}`)); }
  if (r.tools?.length) lines.push("", "## Tools the agent was offered", "", r.tools.map((t) => `\`${t}\``).join(", "));
  if (r.gaps?.length) lines.push("", "## Missing tools and capabilities", "", ...r.gaps.map((g) => `- ${g}`));
  if (r.issues?.length) lines.push("", "## Browser and server issues seen", "", ...r.issues.map((i) => `- ${cell(i)}`));
  return [...lines, ""].join("\n"); }
export function jsonReceipt(r) {
  const c = comparableReceipt(r);
  return { label: r.label, date: r.date, seed: r.seed, commit: r.commit, origin: r.origin, backend: r.backend,
    agentPath: r.agentPath, model: r.model, cleanup: r.cleanup, digest: digest(c),
    summary: summarize(r.steps), gaps: r.gaps ?? [], tools: r.tools ?? [], ...c }; }
