/**
 * Pure helpers for the JADOS paired journey replay (Lane A, plan "01 · Audit and repair").
 * Nothing here touches the network, the file system or the clock, so tests/readiness can run it
 * with no server. The runner is scripts/readiness/jados-journey.mjs.
 */
import { createHash } from "node:crypto";

export const DEFAULT_PORT = 3000;
export const DEFAULT_SEED = "jados-a-seed-1";
export const STATUSES = ["PASS", "FAIL", "GAP", "BLOCKED"];
export const CASES = ["A1", "A2", "A3", "A5", "A6", "A7", "A8"];
export const PATHS = ["human", "agent"];

/** Every variable that could point the app or a model call at something real. */
export const SCRUBBED_ENV = [
  "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DATABASE_URL",
  "TYPESAFE_API_KEY", "OPENROUTER_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY", "FDC_API_KEY", "CATALOG_IMPORT_DB_URL", "OURA_CLIENT_SECRET",
];
/** The only parent variables the dev server inherits. */
export const INHERITED_ENV = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TERM",
  "PNPM_HOME", "COREPACK_HOME", "NODE_EXTRA_CA_CERTS"];

export function parseArgs(argv) {
  const out = { baseline: false, port: DEFAULT_PORT, seed: DEFAULT_SEED, runs: 1 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--baseline") out.baseline = true;
    else if (arg === "--port" || arg === "--seed" || arg === "--runs") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      i += 1;
      if (arg === "--seed") out.seed = value;
      else {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new Error(`${arg} must be a positive integer`);
        if (arg === "--port" && (n < 1024 || n > 65535)) throw new Error("--port must be 1024-65535");
        if (arg === "--runs" && n > 3) throw new Error("--runs must be 1-3");
        out[arg.slice(2)] = n;
      }
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** Refuses anything that is not plain http on the loopback interface. */
export function assertLoopback(raw, label = "SUPABASE_TEST_URL") {
  if (!raw) throw new Error(`${label} is missing`);
  let url;
  try { url = new URL(raw); } catch { throw new Error(`${label} is invalid`); }
  if (url.protocol !== "http:" || !LOOPBACK.has(url.hostname)) {
    throw new Error(`Refusing non-local ${label} host: ${url.hostname || "unknown"}`);
  }
  if (url.username || url.password) throw new Error(`Refusing ${label} with credentials`);
  return url;
}

/** Postgres URL guard: the local stack's database only. */
export function assertLoopbackDb(raw) {
  if (!raw) return null;
  const match = /^postgres(?:ql)?:\/\/[^@]*@([^:/?]+)/i.exec(raw);
  const host = match?.[1];
  if (!host || !LOOPBACK.has(host)) throw new Error(`Refusing non-local database host: ${host ?? "unknown"}`);
  return host;
}

/**
 * The dev server's environment, built from an allowlist: the parent shell may hold production
 * Supabase and paid model keys, and none of them may reach the app.
 */
export function serverEnv(parent, local, extra = {}) {
  assertLoopback(local.url);
  const env = {};
  for (const name of INHERITED_ENV) if (parent[name] !== undefined) env[name] = parent[name];
  // mise.toml unsets SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY inside `mise exec`; the server's
  // admin client then falls back to the TEST names (lib/server/admin.ts), so both are passed.
  Object.assign(env, {
    NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
    SUPABASE_TEST_URL: local.url, SUPABASE_TEST_SERVICE_ROLE_KEY: local.serviceKey,
    SUPABASE_URL: local.url, SUPABASE_SERVICE_ROLE_KEY: local.serviceKey,
    NEXT_PUBLIC_SUPABASE_URL: local.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: local.anonKey,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: local.anonKey,
  }, extra);
  for (const name of SCRUBBED_ENV) {
    if (env[name] === undefined) continue;
    const allowed = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];
    if (!allowed.includes(name)) delete env[name];
  }
  for (const name of ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_TEST_URL"]) {
    assertLoopback(env[name], name);
  }
  return env;
}

export function redact(value, exact = []) {
  let text = String(value ?? "");
  for (const secret of exact.filter(Boolean)) text = text.split(secret).join("<redacted>");
  return text
    .replace(/([?#&](?:access_token|refresh_token|token|token_hash|code)=)[^&#\s'"`]+/gi, "$1<redacted>")
    .replace(/eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}/g, "<redacted>")
    .replace(/\b(?:sb|smc|mc)_[A-Za-z0-9_-]{12,}/g, "<redacted>")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer <redacted>")
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, "<redacted>");
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ISO_TS = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Volatile keys: their values change every run by design, so the comparison drops them. */
export const VOLATILE_KEYS = new Set([
  "id", "user_id", "created_at", "updated_at", "deleted_at", "client_ts", "server_ts",
  "eaten_at", "logged_at", "last_used_at", "revoked_at", "expires_at", "op_id", "token_hash",
  "token_prefix", "request_id", "requestId", "screenshot", "durationMs", "ms", "email", "at",
  "onboarded_at", "first_opened_at", "food_world_set_at", "food_world_default_due_at", "seq",
  "change_seq", "server_seq", "hash", "etag", "tokenId", "label_suffix", "time", "consumed_at",
]);

/**
 * One value with everything run-specific removed: uuids, timestamps, emails and the volatile
 * keys. Dates are replaced by their offset from `anchor` (D0, D+1 …) so two runs on two days
 * still compare equal.
 * @param {any} value
 * @param {{ anchor?: string | null }} [options]
 * @returns {any}
 */
export function normalize(value, { anchor = null } = {}) {
  if (Array.isArray(value)) return value.map((item) => normalize(item, { anchor }));
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (VOLATILE_KEYS.has(key)) continue;
      out[key] = normalize(value[key], { anchor });
    }
    return out;
  }
  if (typeof value !== "string") return value;
  let text = value.replace(ISO_TS, "<ts>").replace(UUID, "<uuid>").replace(EMAIL, "<email>");
  if (anchor) text = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => dayOffset(anchor, date));
  return text;
}

export function dayOffset(anchor, date) {
  const diff = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000);
  if (!Number.isFinite(diff)) return date;
  return diff === 0 ? "D0" : `D${diff > 0 ? "+" : ""}${diff}`;
}

/** Stable JSON (sorted keys) so a digest depends on content only. */
export function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** What an .ics file says: events, alarms, zones, start times and whether each event has a UID. */
export function icsFacts(text) {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const all = (re) => [...unfolded.matchAll(re)].map((m) => m[1].trim());
  return {
    events: (unfolded.match(/^BEGIN:VEVENT/gm) ?? []).length, alarms: (unfolded.match(/^BEGIN:VALARM/gm) ?? []).length,
    uids: all(/^UID:(.+)$/gm), starts: all(/^DTSTART[^:\r\n]*:(.+)$/gm),
    zones: [...new Set([...all(/TZID=([^:;\r\n]+)/g), ...all(/^TZID:(.+)$/gm), ...all(/^X-WR-TIMEZONE:(.+)$/gm)])].sort(),
  };
}

export function digest(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 16);
}

/**
 * Paths where two values differ, as `a.b[2].c`. Used both for the human-vs-agent persisted-state
 * comparison and for the run-vs-run determinism check.
 */
export function diffPaths(a, b, prefix = "") {
  if (Object.is(a, b)) return [];
  const bothObjects = a && b && typeof a === "object" && typeof b === "object";
  if (!bothObjects || Array.isArray(a) !== Array.isArray(b)) return [prefix || "<root>"];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const out = [];
  for (const key of [...keys].sort()) {
    const path = Array.isArray(a) ? `${prefix}[${key}]` : prefix ? `${prefix}.${key}` : key;
    out.push(...diffPaths(a[key], b[key], path));
  }
  return out;
}

/**
 * The status a step gets from what was observed; every input is explicit, nothing is inferred.
 * @param {{ blocked?: unknown, gap?: unknown, pass?: boolean }} observed
 */
export function stepStatus({ blocked = null, gap = null, pass = false }) {
  if (blocked) return "BLOCKED";
  if (gap) return "GAP";
  return pass ? "PASS" : "FAIL";
}

/** The comparable part of one step: what the determinism check and the digest read. */
export function comparableStep(step) {
  return { case: step.case, path: step.path, id: step.id, title: step.title, status: step.status,
    expected: step.expected, actual: normalize(step.actual ?? "", { anchor: step.anchor ?? null }),
    persisted: normalize(step.persisted ?? null, { anchor: step.anchor ?? null }),
    afterReload: normalize(step.afterReload ?? null, { anchor: step.anchor ?? null }) };
}

export function comparableReceipt(receipt) {
  return { seed: receipt.seed, steps: receipt.steps.map(comparableStep),
    comparisons: (receipt.comparisons ?? []).map((c) => normalize(c)) };
}

/** Two receipts agree when their comparable parts are identical. */
export function compareRuns(first, second) {
  const a = comparableReceipt(first);
  const b = comparableReceipt(second);
  const differences = diffPaths(a, b);
  return { agree: differences.length === 0, digestA: digest(a), digestB: digest(b), differences };
}

export function summarize(steps) {
  /** @type {Record<string, Record<string, number>>} */
  const table = {};
  for (const id of CASES) {
    for (const path of PATHS) {
      const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
      for (const step of steps) if (step.case === id && step.path === path) counts[step.status] += 1;
      table[`${id}/${path}`] = counts;
    }
  }
  return table;
}

function cell(text) { return String(text ?? "").replaceAll("|", "\\|").replaceAll("\n", " "); }

export function markdownReceipt(receipt) {
  const lines = [
    `# JADOS paired journey replay — ${receipt.label}`, "",
    `Date: ${receipt.date}  `, `Seed: \`${receipt.seed}\`  `, `Commit: \`${receipt.commit}\`  `,
    `Target: \`${receipt.origin}\` against local Supabase \`${receipt.backend}\` only  `,
    `Agent path: ${receipt.agentPath}  `, `Model: ${receipt.model}  `,
    `Cleanup: ${receipt.cleanup}  `, `Digest: \`${digest(comparableReceipt(receipt))}\``, "",
    "## Summary", "", "| Case/path | PASS | FAIL | GAP | BLOCKED |", "|---|---:|---:|---:|---:|",
  ];
  for (const [key, counts] of Object.entries(summarize(receipt.steps))) {
    lines.push(`| ${key} | ${counts.PASS} | ${counts.FAIL} | ${counts.GAP} | ${counts.BLOCKED} |`);
  }
  for (const id of CASES) {
    lines.push("", `## ${id}`, "", "| Step | Path | Input / taps | Expected | Actual | After reload | Result | Evidence |",
      "|---|---|---|---|---|---|:---:|---|");
    for (const s of receipt.steps.filter((x) => x.case === id)) {
      lines.push(`| ${cell(s.id)} ${cell(s.title)} | ${s.path} | ${cell(s.input)} | ${cell(s.expected)} | `
        + `${cell(s.actual)} | ${cell(typeof s.afterReload === "string" ? s.afterReload : JSON.stringify(s.afterReload ?? "—"))} | `
        + `**${s.status}** | ${cell([s.before, s.after].filter(Boolean).join(" → ") || "—")} |`);
    }
    const comps = (receipt.comparisons ?? []).filter((c) => c.case === id);
    if (comps.length) {
      lines.push("", "Human vs agent persisted state:", "");
      for (const c of comps) lines.push(`- ${c.what}: ${c.equal ? "equal" : `differs at ${c.differences.join(", ")}`}`);
    }
  }
  if (receipt.tools?.length) lines.push("", "## Tools the agent was offered", "", receipt.tools.map((t) => `\`${t}\``).join(", "));
  if (receipt.gaps?.length) {
    lines.push("", "## Missing tools and capabilities", "");
    for (const gap of receipt.gaps) lines.push(`- ${gap}`);
  }
  if (receipt.issues?.length) {
    lines.push("", "## Browser and server issues seen", "");
    for (const issue of receipt.issues) lines.push(`- ${cell(issue)}`);
  }
  lines.push("");
  return lines.join("\n");
}

/** The sanitized JSON receipt: run-specific values stay out, the digest says what was compared. */
export function jsonReceipt(receipt) {
  const comparable = comparableReceipt(receipt);
  return { label: receipt.label, date: receipt.date, seed: receipt.seed, commit: receipt.commit,
    origin: receipt.origin, backend: receipt.backend, agentPath: receipt.agentPath,
    model: receipt.model, cleanup: receipt.cleanup, digest: digest(comparable),
    summary: summarize(receipt.steps), gaps: receipt.gaps ?? [], tools: receipt.tools ?? [], ...comparable };
}
