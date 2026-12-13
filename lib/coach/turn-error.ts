/**
 * JA-009: Classify POST /api/coach turn errors strictly by typed server/client code — never by
 * guessing from the HTTP status — so pre-write refusals say plainly that nothing was sent or saved
 * and what the person can do, while genuinely uncertain failures keep the careful wording.
 * An unknown or missing code always stays uncertain.
 */

export type TurnErrorWording = "nothing_saved" | "uncertain";

/**
 * Every typed error code POST /api/coach (app/api/coach/route.ts, lib/server/coach-turn/**,
 * coach-threads, coach-attachments, auth/http/ratelimit/attestation/spend/capture) and its client
 * transport (lib/coach-client.ts, CoachShell) can emit.
 */
export const TURN_ERROR_WORDING: Readonly<Record<string, TurnErrorWording>> = Object.freeze({
  // Refused before storing or applying anything.
  not_found: "nothing_saved",
  rate_limited: "nothing_saved",
  rate_limit_unavailable: "nothing_saved",
  unauthorized: "nothing_saved",
  account_header_required: "nothing_saved",
  account_mismatch: "nothing_saved",
  too_large: "nothing_saved",
  bad_request: "nothing_saved",
  chat_limit: "nothing_saved",
  nous_unconfirmed: "nothing_saved",
  spend_cap: "nothing_saved",
  spend_unavailable: "nothing_saved",
  coach_unavailable: "nothing_saved",
  attachment_mismatch: "nothing_saved",
  catalog_failed: "nothing_saved",
  policy_failed: "nothing_saved",
  catalog_unavailable: "nothing_saved",
  method_disabled: "nothing_saved",
  media_not_owned: "nothing_saved",
  unsupported_media: "nothing_saved",
  duplicate_request: "nothing_saved",

  // Uncertain: transport lost, deadline expired while work may finish, racing/existing write, or untyped 5xx.
  network: "uncertain",
  timeout: "uncertain",
  in_progress: "uncertain",
  history_unavailable: "uncertain",
  internal: "uncertain",
  http_error: "uncertain",
});

export const UNRESOLVED_FIRST_TURN_DETAIL =
  "This reply may have saved. Try again to recover it before sending another message. You can start a new conversation from Conversations.";

const UNCERTAIN_RETRY_DETAIL =
  "This reply may have saved. Try again to recover it before sending another message.";

const UNCERTAIN_CHECK_DETAIL =
  "This reply may have saved. Check this conversation before sending another message.";

/** Decide wording strictly from the typed code; an unknown or absent code stays uncertain. */
export function turnErrorWording(code: string | null | undefined): TurnErrorWording {
  if (typeof code === "string" && Object.prototype.hasOwnProperty.call(TURN_ERROR_WORDING, code)) {
    return TURN_ERROR_WORDING[code];
  }
  return "uncertain";
}

/** Plain next step for a pre-write refusal. */
export function turnErrorNextStep(code: string | null | undefined): string {
  switch (code) {
    case "nous_unconfirmed":
      return "Wait until data terms are recorded, or use the app’s other tools.";
    case "unauthorized":
      return "Sign in again, then resend your message.";
    case "account_header_required":
    case "account_mismatch":
      return "Reload the app and check your account, then try again.";
    case "chat_limit":
      return "Open an existing chat from Conversations or delete one to make room.";
    case "rate_limited":
    case "spend_cap":
      return "Wait for your limit to reset, then try again.";
    case "too_large":
      return "Shorten your message or pick a smaller photo, then try again.";
    case "bad_request":
    case "attachment_mismatch":
    case "unsupported_media":
    case "media_not_owned":
    case "duplicate_request":
      return "Edit your message or pick a different file, then try again.";
    case "not_found":
    case "method_disabled":
      return "Start a new conversation or log another way.";
    default:
      return "Try again in a moment, or send a different message.";
  }
}

export function turnFailureMessage(
  error: { code: string; message: string } | null,
  fallbackCopy: string,
): string {
  if (error && turnErrorWording(error.code) === "nothing_saved") {
    return `Nothing was sent or saved. ${error.message}`;
  }
  return `Could not confirm this message was sent. ${error ? error.message : fallbackCopy}`;
}

export function turnErrorDetail(opts: {
  outcome: TurnErrorWording | null | undefined;
  code: string | null | undefined;
  retryable: boolean;
  unresolvedFirstTurn: boolean;
  includePrefix: boolean;
}): string | undefined {
  if (opts.outcome === "nothing_saved") {
    const nextStep = turnErrorNextStep(opts.code);
    return opts.includePrefix ? `Nothing was sent or saved. ${nextStep}` : nextStep;
  }
  if (opts.outcome === "uncertain") {
    if (opts.unresolvedFirstTurn) return UNRESOLVED_FIRST_TURN_DETAIL;
    return opts.retryable ? UNCERTAIN_RETRY_DETAIL : UNCERTAIN_CHECK_DETAIL;
  }
  return undefined;
}

export function turnErrorPresentation(state: {
  threadId: string | null;
  retryable: boolean;
  pendingMessageId: string | null;
  errorOutcome?: TurnErrorWording | null;
  errorCode?: string | null;
}): { unresolvedFirstTurn: boolean; inlineDetail?: string; toastDetail?: string } {
  const unresolvedFirstTurn = !state.threadId && state.retryable && !!state.pendingMessageId
    && state.errorOutcome === "uncertain";
  const base = { outcome: state.errorOutcome, code: state.errorCode, retryable: state.retryable, unresolvedFirstTurn };
  return {
    unresolvedFirstTurn,
    inlineDetail: turnErrorDetail({ ...base, includePrefix: true }),
    toastDetail: turnErrorDetail({ ...base, includePrefix: false }),
  };
}
