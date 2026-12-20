// Online-only commerce guard: never queues offline or auto-retries without server reconciliation.
export const COMMERCE_ACTION_KINDS = [
  "checkout_submit", "checkout_retry", "mandate_create", "mandate_update", "mandate_revoke", "redemption_submit",
] as const;
export type CommerceActionKind = (typeof COMMERCE_ACTION_KINDS)[number];
export type CommerceServerState =
  | { status: "not_found" } | { status: "unknown" }
  | { status: "already_accepted" | "completed"; orderOrMandateId: string };
export type MandateCachedStatus = {
  mandateId: string; label: string; state: "active" | "paused" | "revoked"; lastSyncedAt: string; revokeOnlinePath: string;
};
export type CommerceGuardResult<T> =
  | { status: "sent"; kind: CommerceActionKind; idempotencyKey: string; data: T; queuedOffline: false; autoRetryScheduled: false }
  | { status: "reconciled"; kind: CommerceActionKind; idempotencyKey: string; serverState: Extract<CommerceServerState, { status: "already_accepted" | "completed" }>; message: string; queuedOffline: false; autoRetryScheduled: false }
  | { status: "not_sent"; kind: CommerceActionKind; idempotencyKey: string; reason: "offline" | "state_check_required" | "ambiguous_outcome"; message: string; queuedOffline: false; autoRetryScheduled: false; requiresStateCheckBeforeRetry: boolean };
export type ExecuteCommerceActionInput<T> = {
  kind: CommerceActionKind; idempotencyKey: string; online?: boolean; isRetry?: boolean;
  checkServerState?: (idempotencyKey: string) => Promise<CommerceServerState>;
  send: (idempotencyKey: string) => Promise<T>;
};

export const OFFLINE_NOT_SENT_MESSAGE = "Not sent. You are offline — checkout, replenishment mandates, and redemptions require a live connection and never queue for automatic retry.";
export const AMBIGUOUS_OUTCOME_MESSAGE = "Not sent — connection was interrupted before the server confirmed. Check current status before retrying.";
export const STATE_CHECK_REQUIRED_MESSAGE = "Not sent — current server state must be checked before retrying this request.";

export const isDeviceOnline = (override?: boolean): boolean =>
  typeof override === "boolean" ? override
    : typeof navigator !== "undefined" && typeof navigator.onLine === "boolean" ? navigator.onLine : true;

export async function executeOnlineOnlyCommerceAction<T>(input: ExecuteCommerceActionInput<T>): Promise<CommerceGuardResult<T>> {
  const key = input.idempotencyKey.trim();
  if (!key) throw new RangeError("Commerce actions require a stable idempotencyKey.");
  const base = { kind: input.kind, idempotencyKey: key, queuedOffline: false as const, autoRetryScheduled: false as const };
  const notSent = (reason: "offline" | "state_check_required" | "ambiguous_outcome", message: string, requiresStateCheckBeforeRetry: boolean): CommerceGuardResult<T> =>
    ({ ...base, status: "not_sent", reason, message, requiresStateCheckBeforeRetry });
  if (!isDeviceOnline(input.online)) return notSent("offline", OFFLINE_NOT_SENT_MESSAGE, false);
  if (input.isRetry === true || input.kind === "checkout_retry") {
    if (!input.checkServerState) return notSent("state_check_required", STATE_CHECK_REQUIRED_MESSAGE, true);
    let state: CommerceServerState;
    try { state = await input.checkServerState(key); } catch { return notSent("state_check_required", STATE_CHECK_REQUIRED_MESSAGE, true); }
    if (state.status === "already_accepted" || state.status === "completed") {
      return { ...base, status: "reconciled", serverState: state, message: "Already processed on the server; no duplicate request was sent." };
    }
    if (state.status !== "not_found") return notSent("state_check_required", STATE_CHECK_REQUIRED_MESSAGE, true);
  }
  try { return { ...base, status: "sent", data: await input.send(key) }; }
  catch { return notSent("ambiguous_outcome", AMBIGUOUS_OUTCOME_MESSAGE, true); }
}

export function createOnlineCommerceGuard() {
  const ambiguousKeys = new Set<string>();
  const lastKnownMandates = new Map<string, MandateCachedStatus>();
  return {
    rememberMandateStatus: (status: MandateCachedStatus) => { lastKnownMandates.set(status.mandateId, { ...status }); },
    getLastKnownMandateStatus: (mandateId: string) => lastKnownMandates.get(mandateId) ?? null,
    needsStateCheck: (key: string) => Boolean(key.trim() && ambiguousKeys.has(key.trim())),
    onReconnect: () => ({ autoSubmitted: 0 as const, pendingRetryCount: 0 as const }),
    async run<T>(input: ExecuteCommerceActionInput<T>): Promise<CommerceGuardResult<T>> {
      const idempotencyKey = input.idempotencyKey.trim();
      const result = await executeOnlineOnlyCommerceAction({
        ...input, idempotencyKey, isRetry: input.isRetry === true || Boolean(idempotencyKey && ambiguousKeys.has(idempotencyKey)),
      });
      if (result.status === "not_sent" && result.requiresStateCheckBeforeRetry) ambiguousKeys.add(result.idempotencyKey);
      else if (result.status === "sent" || result.status === "reconciled") ambiguousKeys.delete(result.idempotencyKey);
      return result;
    },
  };
}
