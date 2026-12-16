/**
 * JA-009: Classify POST /api/coach turn errors strictly by typed code (never HTTP status).
 * Unknown or absent codes stay uncertain.
 */

import { formatUserError } from "@/lib/errors/user-message";

export type TurnErrorWording = "nothing_saved" | "uncertain";

const BEFORE_WRITE = /*#__PURE__*/ new Set(
  "not_found rate_limited rate_limit_unavailable unauthorized account_header_required account_mismatch too_large bad_request chat_limit nous_unconfirmed spend_cap spend_unavailable coach_unavailable attachment_mismatch catalog_failed policy_failed catalog_unavailable method_disabled media_not_owned unsupported_media duplicate_request".split(" "),
);

/** The code of a turn whose earlier try may have saved: a later refusal says nothing about that try. */
const MAYBE_SAVED = "maybe_saved";

/** What a send of `messageId` still carries from the last failure: only a retry of an uncertain turn does. */
export const carriedCode = (pendingId: string | null, code: string | null | undefined, messageId: string | null): string | null =>
  pendingId && pendingId === messageId && code && !BEFORE_WRITE.has(code) ? MAYBE_SAVED : null;

export const failureCode = (carried: string | null | undefined, code: string): string =>
  carried === MAYBE_SAVED ? carried : code;

/** Exhaustive code table for tests; unused at runtime so bundlers tree-shake it. */
export const TURN_ERROR_WORDING: Readonly<Record<string, TurnErrorWording>> = /*#__PURE__*/ (() => Object.freeze({
  ...Object.fromEntries([...BEFORE_WRITE].map((c) => [c, "nothing_saved" as const])),
  network: "uncertain",
  timeout: "uncertain",
  in_progress: "uncertain",
  history_unavailable: "uncertain",
  internal: "uncertain",
  http_error: "uncertain",
}))();

const NONE = "Nothing was saved.";
const SAVED = "This reply may have saved.";
const RECOVER = `${SAVED} Try again to recover it before sending another message.`;

export const turnFailureMessage = (error: { code: string; message: string } | null, fallback: string, carried: string | null = null): string => {
  const detail = error
    ? formatUserError({ code: error.code, message: error.message, fallback })
    : fallback;
  return error && BEFORE_WRITE.has(failureCode(carried, error.code))
    ? `${NONE} ${detail}`
    : `Could not confirm this message was sent. ${detail}`;
};

export function turnErrorView(
  threadId: string | null, retryable: boolean, pendingId: string | null, code?: string | null,
): readonly [unresolved: boolean, inline?: string, toast?: string] {
  if (!code) return [false];
  if (BEFORE_WRITE.has(code)) {
    const step = code === "nous_unconfirmed" ? "The rest of the app still works." : "Edit or try again.";
    return [false, `${NONE} ${step}`, step];
  }
  const unresolved = !threadId && retryable && !!pendingId;
  const detail = unresolved
    ? `${RECOVER} You can start a new conversation from Conversations.`
    : retryable ? RECOVER : `${SAVED} Check this chat before sending again.`;
  return [unresolved, detail, detail];
}
