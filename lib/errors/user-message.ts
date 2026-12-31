/** Plain-language client error copy; raw statuses, codes, and provider names never reach UI. */
export type UserErrorInput = {
  status?: number | null; code?: string | null; message?: string | null;
  retryAfterSeconds?: number | null; retryAfterHeader?: string | null;
  subject?: string; fallback?: string;
};
const DEFAULT_FALLBACK = "Something went wrong. Try again in a moment.";
const NETWORK_COPY = "Couldn't connect. Check your internet connection and try again.";
const TIMEOUT_COPY = "That took too long. Check your connection and try again.";
const UNAUTHORIZED_COPY = "Your session expired. Sign in again to continue.";
const TOO_LARGE_COPY = "That file or message is too large. Shorten it and try again.";
const RAW_SERVER_PREFIX = /^server answered\s+(\d{3})\s+([a-z0-9_.-]+)\s*:\s*(.*)$/i;
const EMBEDDED_SECONDS = /\bin\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b\.?/i;
const LEAKED_TECHNICAL_PATTERN = new RegExp([
  String.raw`\bserver answered\b`, String.raw`\bhttp(?:_\d{3}|\s+\d{3})\b`, String.raw`\((?:http\s+)?[45]\d{2}\)`,
  String.raw`\b(?:error|failed|status|answered|timeout|gateway|rejected|unavailable)\s*[:(]?\s*[45]\d{2}\b`,
  String.raw`\b[45]\d{2}\s+(?:error|bad gateway|gateway timeout|service unavailable|internal server error|too many requests|unauthorized|forbidden)\b`,
  String.raw`\b(?:bad gateway|gateway timeout|internal server error)\b`, String.raw`/api/[a-z0-9_/-]+`,
  String.raw`\b(?:rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|social_unavailable|upstream_unavailable|coach_unavailable|spend_unavailable|spend_cap|http_error|mcp_http|mcp_unauthorized|jsonrpc_-?\d+|account_header_required|account_mismatch|bad_request|too_large|policy_failed|catalog_failed)\b`,
  String.raw`\b(?:supabase|openrouter|postgres(?:ql)?|vercel|openfda|typesafe|nous)\b`,
  String.raw`\b(?:typeerror|syntaxerror|referenceerror|nserror|nsurlerrordomain|error domain=)\b`,
  String.raw`\b(?:body over \d+ bytes|body does not match the expected shape|provider'?s retention terms|daily ai spend cap)\b`,
  String.raw`\n\s+at\s+`,
].join("|"), "i");
const NETWORK_ERROR_PATTERN =
  /^(?:failed to fetch|load failed|networkerror|network request failed|the internet connection appears to be offline|a server with the specified hostname could not be found|could not connect to the server|the network connection was lost|fetch failed)/i;
const TIMEOUT_ERROR_PATTERN = /(?:timed?\s*out|timeout|the request timed out|aborterror|did not answer in time)/i;
/** What the browsers say when a request reached nobody. */
export const isNetworkMessage = (message: string): boolean => NETWORK_ERROR_PATTERN.test(message);
const KNOWN_CODES = /\b(rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|social_unavailable|upstream_unavailable|coach_unavailable|spend_cap|spend_unavailable)\b/i;
export function formatRetryDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 90) return "a moment";
  if (seconds < 3600) return `about ${Math.max(2, Math.round(seconds / 60))} minutes`;
  const [n, unit] = seconds < 86400 ? [Math.max(1, Math.round(seconds / 3600)), "hour"] : [Math.max(1, Math.round(seconds / 86400)), "day"];
  return `about ${n} ${n === 1 ? unit : `${unit}s`}`;
}
export function parseRetryAfterHeader(header: string | null | undefined, nowMs: number = Date.now()): number | null {
  const trimmed = header?.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) { const s = Number(trimmed); return Number.isFinite(s) && s > 0 ? Math.ceil(s) : null; }
  const delta = Number.isFinite(Date.parse(trimmed)) ? Math.ceil((Date.parse(trimmed) - nowMs) / 1000) : 0;
  return delta > 0 ? delta : null;
}
export function extractRetrySeconds(input: { retryAfterSeconds?: number | null; retryAfterHeader?: string | null; message?: string | null }): number | null {
  if (typeof input.retryAfterSeconds === "number" && Number.isFinite(input.retryAfterSeconds) && input.retryAfterSeconds > 0) {
    return Math.ceil(input.retryAfterSeconds);
  }
  const fromHeader = parseRetryAfterHeader(input.retryAfterHeader);
  if (fromHeader !== null) return fromHeader;
  const secs = Number(input.message?.match(EMBEDDED_SECONDS)?.[1]);
  return Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : null;
}
const rateLimitCopy = (wait: string, subject?: string) =>
  subject === "Apple Health"
    ? `Apple Health synced several times recently — try again in ${wait}.`
    : `${subject ? `${subject} had too` : "Too"} many requests right now — try again in ${wait}.`;
const unavailableCopy = (subject?: string) => `${subject ?? "The service"} is temporarily unavailable. Try again in a moment.`;
const STATIC_CODE_COPY: Record<string, string> = {
  nous_unconfirmed: "The assistant is temporarily paused while privacy checks finish. The rest of the app still works.",
  stale_preview: "Your plan changed in the meantime — refresh and try again.",
  stale_revision: "Your plan changed in the meantime — refresh and try again.",
  social_unavailable: "Community is temporarily unavailable. Try again in a moment.",
  spend_cap: "You've reached today's assistant limit. Try again tomorrow.",
  unauthorized: UNAUTHORIZED_COPY, account_header_required: UNAUTHORIZED_COPY, mcp_http: UNAUTHORIZED_COPY, mcp_unauthorized: UNAUTHORIZED_COPY,
  account_mismatch: "This request belongs to another account on this device. Refresh and try again.",
  too_large: TOO_LARGE_COPY,
  bad_request: "That couldn't be processed. Check your entry and try again.",
};
const codeSpecificCopy = (code: string, waitSeconds: number | null, subject?: string): string | null =>
  code === "rate_limited" || code === "auth_rate_limited" ? rateLimitCopy(formatRetryDuration(waitSeconds), subject)
    : code === "rate_limit_unavailable" ? `${subject ?? "The service"} is busy right now — try again in a moment.`
    : code === "coach_unavailable" || code === "spend_unavailable" || code === "upstream_unavailable" ? unavailableCopy(subject)
    : STATIC_CODE_COPY[code] ?? null;
export const isCleanUserMessage = (message: string | null | undefined): boolean => {
  const t = message?.trim();
  return !!t && t.length <= 240 && !NETWORK_ERROR_PATTERN.test(t) && !LEAKED_TECHNICAL_PATTERN.test(t) && !EMBEDDED_SECONDS.test(t);
};
export function sanitizeUserErrorMessage(raw: string | null | undefined, opts: { subject?: string; fallback?: string } = {}): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return opts.fallback ?? DEFAULT_FALLBACK;
  const serverMatch = trimmed.match(RAW_SERVER_PREFIX);
  if (serverMatch) {
    const status = Number(serverMatch[1]);
    return formatUserError({ status: Number.isFinite(status) ? status : null, code: serverMatch[2].toLowerCase(), message: serverMatch[3].trim(), ...opts });
  }
  if (NETWORK_ERROR_PATTERN.test(trimmed)) return NETWORK_COPY;
  if (TIMEOUT_ERROR_PATTERN.test(trimmed) && !isCleanUserMessage(trimmed)) return TIMEOUT_COPY;
  if (isCleanUserMessage(trimmed)) return trimmed;
  if (EMBEDDED_SECONDS.test(trimmed) && !LEAKED_TECHNICAL_PATTERN.test(trimmed)) {
    const wait = formatRetryDuration(extractRetrySeconds({ message: trimmed }));
    return /too many/i.test(trimmed) ? rateLimitCopy(wait, opts.subject) : trimmed.replace(EMBEDDED_SECONDS, `in ${wait}.`).replace(/\.\.+$/, ".");
  }
  const statusMatch = trimmed.match(/\b(401|403|408|409|413|429|500|502|503|504)\b/);
  const codeMatch = trimmed.match(KNOWN_CODES);
  return statusMatch || codeMatch
    ? formatUserError({ status: statusMatch ? Number(statusMatch[1]) : null, code: codeMatch ? codeMatch[1].toLowerCase() : null, message: trimmed, ...opts })
    : opts.fallback ?? DEFAULT_FALLBACK;
}
export function formatUserError(input: UserErrorInput): string {
  const status = typeof input.status === "number" && Number.isFinite(input.status) ? input.status : null;
  const code = input.code?.trim().toLowerCase() || null;
  const rawMessage = input.message?.trim() || null;
  const retrySeconds = extractRetrySeconds({ retryAfterSeconds: input.retryAfterSeconds, retryAfterHeader: input.retryAfterHeader, message: rawMessage });
  if (code === "spend_cap") return STATIC_CODE_COPY.spend_cap;
  if (status === 429 || code === "rate_limited" || code === "auth_rate_limited") return rateLimitCopy(formatRetryDuration(retrySeconds), input.subject);
  if (rawMessage && isCleanUserMessage(rawMessage)) return rawMessage;
  if (code) { const mapped = codeSpecificCopy(code, retrySeconds, input.subject); if (mapped) return mapped; }
  if (status === 401) return UNAUTHORIZED_COPY;
  if (status === 403) return "You don't have permission to do that.";
  if (status === 408 || status === 504) return TIMEOUT_COPY;
  if (status === 409) return "Something changed elsewhere — refresh and try again.";
  if (status === 413) return TOO_LARGE_COPY;
  if (status !== null && status >= 500) return unavailableCopy(input.subject);
  if (rawMessage && NETWORK_ERROR_PATTERN.test(rawMessage)) return NETWORK_COPY;
  if (rawMessage && TIMEOUT_ERROR_PATTERN.test(rawMessage)) return TIMEOUT_COPY;
  return input.fallback ?? DEFAULT_FALLBACK;
}
export function formatUnknownError(cause: unknown, opts: { subject?: string; fallback?: string } = {}): string {
  if (typeof cause === "string") return sanitizeUserErrorMessage(cause, opts);
  if (!(cause instanceof Error)) return opts.fallback ?? DEFAULT_FALLBACK;
  if (["AbortError", "TimeoutError", "DeadlineExceeded"].includes(cause.name)) return TIMEOUT_COPY;
  if (cause.name === "NetworkError" || NETWORK_ERROR_PATTERN.test(cause.message)) return NETWORK_COPY;
  const t = cause as Error & { status?: unknown; code?: unknown; serverMessage?: unknown; retryAfterSeconds?: unknown };
  const status = typeof t.status === "number" ? t.status : null;
  const code = typeof t.code === "string" ? t.code : null;
  const retryAfterSeconds = typeof t.retryAfterSeconds === "number" ? t.retryAfterSeconds : null;
  const serverMessage = typeof t.serverMessage === "string" ? t.serverMessage : null;
  return status !== null || code !== null || retryAfterSeconds !== null
    ? formatUserError({ status, code, message: serverMessage ?? cause.message, retryAfterSeconds, ...opts })
    : sanitizeUserErrorMessage(cause.message, opts);
}
