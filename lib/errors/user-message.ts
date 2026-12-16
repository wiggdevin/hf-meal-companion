/**
 * Plain-language user-facing error copy and human-readable retry durations (Loop 053).
 *
 * Server API routes keep their wire JSON error codes (`rate_limited`, `nous_unconfirmed`,
 * `stale_preview`, `social_unavailable`, ...) unchanged for contracts and telemetry. Every client
 * surface passes failures through these helpers so raw HTTP status codes, snake_case identifiers,
 * provider/infrastructure names, stack traces, and raw second counts never reach the screen.
 */

export type UserErrorInput = {
  status?: number | null;
  code?: string | null;
  message?: string | null;
  retryAfterSeconds?: number | null;
  retryAfterHeader?: string | null;
  /** Short plain-language subject (e.g. "Apple Health", "Shopping", "Recipes"). */
  subject?: string;
  /** Calm fallback sentence when no specific rule matches. */
  fallback?: string;
};

const DEFAULT_FALLBACK = "Something went wrong. Try again in a moment.";
const NETWORK_COPY = "Couldn't connect. Check your internet connection and try again.";
const TIMEOUT_COPY = "That took too long. Check your connection and try again.";
const UNAUTHORIZED_COPY = "Your session expired. Sign in again to continue.";
const FORBIDDEN_COPY = "You don't have permission to do that.";
const CONFLICT_COPY = "Something changed elsewhere — refresh and try again.";
const TOO_LARGE_COPY = "That file or message is too large. Shorten it and try again.";
const BAD_REQUEST_COPY = "That couldn't be processed. Check your entry and try again.";

const RAW_SERVER_PREFIX = /^server answered\s+(\d{3})\s+([a-z0-9_.-]+)\s*:\s*(.*)$/i;
const EMBEDDED_SECONDS = /\bin\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds)\b\.?/i;
const LEAKED_TECHNICAL_PATTERN = new RegExp(
  [
    String.raw`\bserver answered\b`,
    String.raw`\bhttp(?:_\d{3}|\s+\d{3})\b`,
    String.raw`\((?:http\s+)?[45]\d{2}\)`,
    String.raw`\b(?:error|failed|status|answered|timeout|gateway|rejected|unavailable)\s*[:(]?\s*[45]\d{2}\b`,
    String.raw`\b[45]\d{2}\s+(?:error|bad gateway|gateway timeout|service unavailable|internal server error|too many requests|unauthorized|forbidden)\b`,
    String.raw`\b(?:bad gateway|gateway timeout|internal server error)\b`,
    String.raw`/api/[a-z0-9_/-]+`,
    String.raw`\b(?:rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|social_unavailable|upstream_unavailable|coach_unavailable|spend_unavailable|spend_cap|http_error|mcp_http|mcp_unauthorized|jsonrpc_-?\d+|account_header_required|account_mismatch|bad_request|too_large|policy_failed|catalog_failed)\b`,
    String.raw`\b(?:supabase|openrouter|postgres(?:ql)?|vercel|openfda|typesafe|nous)\b`,
    String.raw`\b(?:typeerror|syntaxerror|referenceerror|nserror|nsurlerrordomain|error domain=)\b`,
    String.raw`\b(?:body over \d+ bytes|body does not match the expected shape|provider'?s retention terms|daily ai spend cap)\b`,
    String.raw`\n\s+at\s+`,
  ].join("|"),
  "i",
);

const NETWORK_ERROR_PATTERN =
  /^(?:failed to fetch|load failed|networkerror|network request failed|the internet connection appears to be offline|a server with the specified hostname could not be found|could not connect to the server|the network connection was lost|fetch failed)/i;

const TIMEOUT_ERROR_PATTERN =
  /(?:timed?\s*out|timeout|the request timed out|aborterror|did not answer in time)/i;

/**
 * Formats a retry wait duration into calm, human-scale copy.
 * - `< 90 s` -> `"a moment"`
 * - `90 s .. < 3600 s` -> `"about N minutes"` (e.g. `2837 s` -> `"about 47 minutes"`)
 * - `>= 3600 s .. < 86400 s` -> `"about 1 hour"` / `"about N hours"`
 * - `>= 86400 s` -> `"about 1 day"` / `"about N days"`
 */
export function formatRetryDuration(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 90) {
    return "a moment";
  }
  if (seconds < 3600) {
    const minutes = Math.max(2, Math.round(seconds / 60));
    return `about ${minutes} minutes`;
  }
  if (seconds < 86400) {
    const hours = Math.max(1, Math.round(seconds / 3600));
    return hours === 1 ? "about 1 hour" : `about ${hours} hours`;
  }
  const days = Math.max(1, Math.round(seconds / 86400));
  return days === 1 ? "about 1 day" : `about ${days} days`;
}

/** Parses a `Retry-After` HTTP header (integer seconds or HTTP-date) into positive seconds. */
export function parseRetryAfterHeader(
  header: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs > 0 ? Math.ceil(secs) : null;
  }
  const parsed = Date.parse(trimmed);
  if (Number.isFinite(parsed)) {
    const delta = Math.ceil((parsed - nowMs) / 1000);
    return delta > 0 ? delta : null;
  }
  return null;
}

/** Extracts retry wait seconds from structured fields, a `Retry-After` header, or embedded text. */
export function extractRetrySeconds(input: {
  retryAfterSeconds?: number | null;
  retryAfterHeader?: string | null;
  message?: string | null;
}): number | null {
  if (
    typeof input.retryAfterSeconds === "number" &&
    Number.isFinite(input.retryAfterSeconds) &&
    input.retryAfterSeconds > 0
  ) {
    return Math.ceil(input.retryAfterSeconds);
  }
  const fromHeader = parseRetryAfterHeader(input.retryAfterHeader);
  if (fromHeader !== null) return fromHeader;
  if (input.message) {
    const match = input.message.match(EMBEDDED_SECONDS);
    if (match) {
      const secs = Number(match[1]);
      if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs);
    }
  }
  return null;
}

function rateLimitCopy(wait: string, subject?: string): string {
  if (subject === "Apple Health") {
    return `Apple Health synced several times recently — try again in ${wait}.`;
  }
  if (subject) {
    return `${subject} had too many requests right now — try again in ${wait}.`;
  }
  return `Too many requests right now — try again in ${wait}.`;
}

function unavailableCopy(subject?: string): string {
  if (subject) {
    return `${subject} is temporarily unavailable. Try again in a moment.`;
  }
  return "The service is temporarily unavailable. Try again in a moment.";
}

function codeSpecificCopy(
  code: string,
  waitSeconds: number | null,
  subject?: string,
): string | null {
  switch (code) {
    case "rate_limited":
    case "auth_rate_limited":
      return rateLimitCopy(formatRetryDuration(waitSeconds), subject);
    case "rate_limit_unavailable":
      return subject
        ? `${subject} is busy right now — try again in a moment.`
        : "The service is busy right now — try again in a moment.";
    case "nous_unconfirmed":
      return "The assistant is temporarily paused while privacy checks finish. The rest of the app still works.";
    case "stale_preview":
    case "stale_revision":
      return "Your plan changed in the meantime — refresh and try again.";
    case "social_unavailable":
      return "Community is temporarily unavailable. Try again in a moment.";
    case "coach_unavailable":
    case "spend_unavailable":
    case "upstream_unavailable":
      return unavailableCopy(subject);
    case "spend_cap":
      return "You've reached today's assistant limit. Try again tomorrow.";
    case "unauthorized":
    case "account_header_required":
    case "mcp_http":
    case "mcp_unauthorized":
      return UNAUTHORIZED_COPY;
    case "account_mismatch":
      return "This request belongs to another account on this device. Refresh and try again.";
    case "too_large":
      return TOO_LARGE_COPY;
    case "bad_request":
      return BAD_REQUEST_COPY;
    default:
      return null;
  }
}

/** True when a raw string looks safe to show directly to a user (no leaked codes, statuses, or jargon). */
export function isCleanUserMessage(message: string | null | undefined): boolean {
  if (!message) return false;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 240) return false;
  if (NETWORK_ERROR_PATTERN.test(trimmed)) return false;
  if (LEAKED_TECHNICAL_PATTERN.test(trimmed)) return false;
  if (EMBEDDED_SECONDS.test(trimmed)) return false;
  return true;
}

/**
 * Rewrites a raw error string (including legacy native bridge strings like
 * `"Server answered 429 rate_limited: Too many requests. Try again in 2837 s."`) into calm,
 * plain-language copy while preserving already-clean user-facing messages.
 */
export function sanitizeUserErrorMessage(
  raw: string | null | undefined,
  opts: { subject?: string; fallback?: string } = {},
): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return opts.fallback ?? DEFAULT_FALLBACK;

  const serverMatch = trimmed.match(RAW_SERVER_PREFIX);
  if (serverMatch) {
    const status = Number(serverMatch[1]);
    const code = serverMatch[2].toLowerCase();
    const body = serverMatch[3].trim();
    return formatUserError({
      status: Number.isFinite(status) ? status : null,
      code,
      message: body,
      subject: opts.subject,
      fallback: opts.fallback,
    });
  }

  if (NETWORK_ERROR_PATTERN.test(trimmed)) return NETWORK_COPY;
  if (TIMEOUT_ERROR_PATTERN.test(trimmed) && !isCleanUserMessage(trimmed)) return TIMEOUT_COPY;

  if (isCleanUserMessage(trimmed)) return trimmed;

  // Rewrite embedded raw seconds inside an otherwise plain message when no other technical token leaks.
  if (EMBEDDED_SECONDS.test(trimmed) && !LEAKED_TECHNICAL_PATTERN.test(trimmed)) {
    const seconds = extractRetrySeconds({ message: trimmed });
    const wait = formatRetryDuration(seconds);
    if (/too many/i.test(trimmed)) {
      return rateLimitCopy(wait, opts.subject);
    }
    return trimmed.replace(EMBEDDED_SECONDS, `in ${wait}.`).replace(/\.\.+$/, ".");
  }

  // Extract a recognizable HTTP status or known code from technical strings before falling back.
  const statusMatch = trimmed.match(/\b(401|403|408|409|413|429|500|502|503|504)\b/);
  const knownCodeMatch = trimmed.match(
    /\b(rate_limited|auth_rate_limited|rate_limit_unavailable|nous_unconfirmed|stale_preview|stale_revision|social_unavailable|upstream_unavailable|coach_unavailable|spend_cap|spend_unavailable)\b/i,
  );
  if (statusMatch || knownCodeMatch) {
    return formatUserError({
      status: statusMatch ? Number(statusMatch[1]) : null,
      code: knownCodeMatch ? knownCodeMatch[1].toLowerCase() : null,
      message: trimmed,
      subject: opts.subject,
      fallback: opts.fallback,
    });
  }

  return opts.fallback ?? DEFAULT_FALLBACK;
}

/**
 * Maps an HTTP/API failure into calm, plain-language copy with a concrete recovery step.
 * Preserves clean server-authored sentences when they contain no leaked codes, statuses, or raw seconds.
 */
export function formatUserError(input: UserErrorInput): string {
  const status = typeof input.status === "number" && Number.isFinite(input.status) ? input.status : null;
  const code = input.code?.trim().toLowerCase() || null;
  const rawMessage = input.message?.trim() || null;
  const retrySeconds = extractRetrySeconds({
    retryAfterSeconds: input.retryAfterSeconds,
    retryAfterHeader: input.retryAfterHeader,
    message: rawMessage,
  });

  if (code === "spend_cap") {
    return "You've reached today's assistant limit. Try again tomorrow.";
  }

  if (status === 429 || code === "rate_limited" || code === "auth_rate_limited") {
    return rateLimitCopy(formatRetryDuration(retrySeconds), input.subject);
  }

  if (rawMessage && isCleanUserMessage(rawMessage)) {
    return rawMessage;
  }

  if (code) {
    const mapped = codeSpecificCopy(code, retrySeconds, input.subject);
    if (mapped) return mapped;
  }

  if (status === 401) return UNAUTHORIZED_COPY;
  if (status === 403) return FORBIDDEN_COPY;
  if (status === 408 || status === 504) return TIMEOUT_COPY;
  if (status === 409) return CONFLICT_COPY;
  if (status === 413) return TOO_LARGE_COPY;
  if (status !== null && status >= 500) return unavailableCopy(input.subject);

  if (rawMessage && NETWORK_ERROR_PATTERN.test(rawMessage)) return NETWORK_COPY;
  if (rawMessage && TIMEOUT_ERROR_PATTERN.test(rawMessage)) return TIMEOUT_COPY;

  return input.fallback ?? DEFAULT_FALLBACK;
}

type ErrorLike = Error & {
  status?: unknown;
  code?: unknown;
  serverMessage?: unknown;
  retryAfterSeconds?: unknown;
};

/**
 * Formats any thrown client error (`TypeError("Failed to fetch")`, `HealthRequestError`,
 * `CoachError`, `ShoppingRequestFailed`, etc.) into safe, plain-language user copy.
 */
export function formatUnknownError(
  cause: unknown,
  opts: { subject?: string; fallback?: string } = {},
): string {
  if (typeof cause === "string") {
    return sanitizeUserErrorMessage(cause, opts);
  }
  if (!(cause instanceof Error)) {
    return opts.fallback ?? DEFAULT_FALLBACK;
  }
  if (cause.name === "AbortError" || cause.name === "TimeoutError") {
    return TIMEOUT_COPY;
  }
  if (cause.name === "NetworkError" || NETWORK_ERROR_PATTERN.test(cause.message)) {
    return NETWORK_COPY;
  }

  const typed = cause as ErrorLike;
  const status = typeof typed.status === "number" ? typed.status : null;
  const code = typeof typed.code === "string" ? typed.code : null;
  const retryAfterSeconds = typeof typed.retryAfterSeconds === "number" ? typed.retryAfterSeconds : null;
  const serverMessage = typeof typed.serverMessage === "string" ? typed.serverMessage : null;

  if (status !== null || code !== null || retryAfterSeconds !== null) {
    return formatUserError({
      status,
      code,
      message: serverMessage ?? cause.message,
      retryAfterSeconds,
      subject: opts.subject,
      fallback: opts.fallback,
    });
  }

  return sanitizeUserErrorMessage(cause.message, opts);
}
