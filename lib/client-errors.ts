/** Allowlisted client crash reports: raw error messages and paths never leave the device. */
export const CLIENT_ERRORS_URL = "/api/client-errors";
export const CLIENT_ERROR_LOG_PREFIX = "[client-error]";
export const CLIENT_ERROR_MAX_BYTES = 4 * 1024;
export const CLIENT_ERROR_SOURCES = ["boundary", "global-boundary", "window-error", "unhandled-rejection"] as const;
export type ClientErrorSource = (typeof CLIENT_ERROR_SOURCES)[number];
export const CLIENT_ERROR_NAMES = [
  "Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError",
  "AggregateError", "ChunkLoadError", "AbortError", "TimeoutError", "NetworkError", "NotAllowedError",
  "NotFoundError", "NotReadableError", "NotSupportedError", "QuotaExceededError", "SecurityError",
  "InvalidStateError", "DataCloneError", "DataError", "ConstraintError", "TransactionInactiveError",
  "VersionError", "UnknownError", "Other",
] as const;
export type ClientErrorName = (typeof CLIENT_ERROR_NAMES)[number];
export const CLIENT_ERROR_CODES = [
  "chunk_load", "hydration", "network", "quota", "abort", "storage", "undefined_value",
  "not_a_function", "not_defined", "render_loop", "server_render", "non_error", "unknown",
] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];
export const CLIENT_ERROR_ROUTES = [
  "/billing/return", "/refunds", "/reports/advanced",
  "/", "/body", "/chefs", "/chefs/apply", "/chefs/review", "/coach", "/community", "/community/review", "/foods", "/log", "/onboarding", "/recipes", "/privacy", "/pricing",
  "/routine", "/scan", "/settings", "/settings/agent", "/settings/reminders", "/shop", "/sign-in", "/support/review", "/train", "/week", "/design", "/design/:page", "other",
] as const;
export type ClientErrorRoute = (typeof CLIENT_ERROR_ROUTES)[number];
export type ClientErrorReport = {
  source: ClientErrorSource; name: ClientErrorName; code: ClientErrorCode;
  digest: string | null; route: ClientErrorRoute; build: string | null; at: string;
};
const includes = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === "string" && (list as readonly string[]).includes(value);
// First matching rule wins.
const CODE_RULES: readonly [ClientErrorCode, (name: string, message: string) => boolean][] = [
  ["chunk_load", (n, m) => n === "ChunkLoadError" || /loading (css )?chunk|dynamically imported module/i.test(m)],
  ["hydration", (_, m) => /hydrat/i.test(m)],
  ["quota", (n, m) => n === "QuotaExceededError" || /quota/i.test(m)],
  ["abort", (n) => n === "AbortError" || n === "TimeoutError"],
  ["network", (n, m) => n === "NetworkError" || /^(failed to fetch|load failed|networkerror)/i.test(m)],
  ["storage", (n, m) => /^(DataError|ConstraintError|TransactionInactiveError|VersionError|UnknownError|InvalidStateError)$/.test(n)
    || /indexeddb|idbdatabase|localstorage/i.test(m)],
  ["undefined_value", (_, m) => /cannot read propert|undefined is not an object|null is not an object|of (undefined|null)/i.test(m)],
  ["not_a_function", (_, m) => /is not a function/i.test(m)],
  ["not_defined", (n, m) => n === "ReferenceError" || /is not defined/i.test(m)],
  ["render_loop", (_, m) => /maximum update depth|too many re-renders/i.test(m)],
  ["server_render", (_, m) => /server components render/i.test(m)],
];
export function classifyError(name: string, message: string): ClientErrorCode {
  for (const [code, test] of CODE_RULES) if (test(name, message)) return code;
  return "unknown";
}
export function routePattern(value: string): ClientErrorRoute {
  let path: string;
  try { path = new URL(value, "http://local").pathname; } catch { return "other"; }
  if (path.length > 1) path = path.replace(/\/+$/, "");
  if (path === "/design/:page" || /^\/design\/[a-z0-9-]+$/.test(path)) return "/design/:page";
  return includes(CLIENT_ERROR_ROUTES, path) && path !== "other" ? path : "other";
}
const cleanMatch = (value: unknown, re: RegExp) =>
  typeof value === "string" && re.test(value) ? value : null;
function cleanAt(value: unknown, now: Date): string {
  const parsed = typeof value === "string" && value.length <= 40 ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : now.toISOString();
}
export function cleanReport(input: unknown, now: Date = new Date()): ClientErrorReport {
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  return {
    source: includes(CLIENT_ERROR_SOURCES, raw.source) ? raw.source : "boundary",
    name: includes(CLIENT_ERROR_NAMES, raw.name) ? raw.name : "Other",
    code: includes(CLIENT_ERROR_CODES, raw.code) ? raw.code : "unknown",
    digest: cleanMatch(raw.digest, /^\d{1,12}(@E\d{1,6})?$/),
    route: typeof raw.route === "string" ? routePattern(raw.route) : "other",
    build: cleanMatch(raw.build, /^[0-9a-f]{7,40}$/),
    at: cleanAt(raw.at, now),
  };
}
export function describeThrown(value: unknown): { name: string; code: ClientErrorCode; digest: unknown } {
  if (value instanceof Error) {
    return { name: value.name, code: classifyError(value.name, String(value.message ?? "")),
      digest: (value as { digest?: unknown }).digest };
  }
  if (typeof value === "string") return { name: "Error", code: classifyError("Error", value), digest: undefined };
  return { name: "Other", code: "non_error", digest: undefined };
}
