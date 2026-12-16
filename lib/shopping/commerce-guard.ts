/**
 * Online-only commerce guard (JADOS 04c / 04d).
 *
 * Checkout submissions, automatic replenishment mandate changes, and reward redemptions
 * NEVER queue offline and NEVER auto-retry when a device reconnects. An offline tap fails
 * immediately with "Not sent", and any retry after an ambiguous network drop requires an
 * explicit server state check first so duplicate orders, charges, or grants cannot happen.
 */

export const COMMERCE_ACTION_KINDS = [
  "checkout_submit",
  "checkout_retry",
  "mandate_create",
  "mandate_update",
  "mandate_revoke",
  "redemption_submit",
] as const;

export type CommerceActionKind = (typeof COMMERCE_ACTION_KINDS)[number];

export type CommerceServerState =
  | { status: "not_found" }
  | { status: "already_accepted"; orderOrMandateId: string }
  | { status: "completed"; orderOrMandateId: string }
  | { status: "unknown" };

export type MandateCachedStatus = {
  mandateId: string;
  label: string;
  state: "active" | "paused" | "revoked";
  lastSyncedAt: string;
  revokeOnlinePath: string;
};

export type CommerceGuardResult<T> =
  | {
      status: "sent";
      kind: CommerceActionKind;
      idempotencyKey: string;
      data: T;
      queuedOffline: false;
      autoRetryScheduled: false;
    }
  | {
      status: "reconciled";
      kind: CommerceActionKind;
      idempotencyKey: string;
      serverState: Extract<CommerceServerState, { status: "already_accepted" | "completed" }>;
      message: string;
      queuedOffline: false;
      autoRetryScheduled: false;
    }
  | {
      status: "not_sent";
      kind: CommerceActionKind;
      idempotencyKey: string;
      reason: "offline" | "state_check_required" | "ambiguous_outcome";
      message: string;
      queuedOffline: false;
      autoRetryScheduled: false;
      requiresStateCheckBeforeRetry: boolean;
    };

export const OFFLINE_NOT_SENT_MESSAGE =
  "Not sent. You are offline — checkout, replenishment mandates, and redemptions require a live connection and never queue for automatic retry.";

export const AMBIGUOUS_OUTCOME_MESSAGE =
  "Not sent — connection was interrupted before the server confirmed. Check current status before retrying.";

export const STATE_CHECK_REQUIRED_MESSAGE =
  "Not sent — current server state must be checked before retrying this request.";

/** Determines whether the device currently reports an active network connection. */
export function isDeviceOnline(override?: boolean): boolean {
  if (typeof override === "boolean") return override;
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    return navigator.onLine;
  }
  return true;
}

export type ExecuteCommerceActionInput<T> = {
  kind: CommerceActionKind;
  idempotencyKey: string;
  /** Optional explicit connectivity flag (for tests or caller-observed online state). */
  online?: boolean;
  /** True when retrying a key whose previous outcome was unknown or interrupted. */
  isRetry?: boolean;
  /** Required before retrying an ambiguous action: queries current server state first. */
  checkServerState?: (idempotencyKey: string) => Promise<CommerceServerState>;
  /** Executes the live server request exactly once when online and safe to proceed. */
  send: (idempotencyKey: string) => Promise<T>;
};

/**
 * Executes an online-only commerce action with fail-closed offline refusal and mandatory
 * server-state reconciliation before any retry. Never queues offline and never schedules
 * background or reconnect retries.
 */
export async function executeOnlineOnlyCommerceAction<T>(
  input: ExecuteCommerceActionInput<T>,
): Promise<CommerceGuardResult<T>> {
  const key = input.idempotencyKey.trim();
  if (!key) {
    throw new RangeError("Commerce actions require a stable idempotencyKey.");
  }

  if (!isDeviceOnline(input.online)) {
    return {
      status: "not_sent",
      kind: input.kind,
      idempotencyKey: key,
      reason: "offline",
      message: OFFLINE_NOT_SENT_MESSAGE,
      queuedOffline: false,
      autoRetryScheduled: false,
      requiresStateCheckBeforeRetry: false,
    };
  }

  const needsReconciliation = input.isRetry === true || input.kind === "checkout_retry";
  if (needsReconciliation) {
    if (!input.checkServerState) {
      return {
        status: "not_sent",
        kind: input.kind,
        idempotencyKey: key,
        reason: "state_check_required",
        message: STATE_CHECK_REQUIRED_MESSAGE,
        queuedOffline: false,
        autoRetryScheduled: false,
        requiresStateCheckBeforeRetry: true,
      };
    }

    let serverState: CommerceServerState;
    try {
      serverState = await input.checkServerState(key);
    } catch {
      return {
        status: "not_sent",
        kind: input.kind,
        idempotencyKey: key,
        reason: "state_check_required",
        message: STATE_CHECK_REQUIRED_MESSAGE,
        queuedOffline: false,
        autoRetryScheduled: false,
        requiresStateCheckBeforeRetry: true,
      };
    }

    if (serverState.status === "already_accepted" || serverState.status === "completed") {
      return {
        status: "reconciled",
        kind: input.kind,
        idempotencyKey: key,
        serverState,
        message: "Already processed on the server; no duplicate request was sent.",
        queuedOffline: false,
        autoRetryScheduled: false,
      };
    }

    if (serverState.status !== "not_found") {
      return {
        status: "not_sent",
        kind: input.kind,
        idempotencyKey: key,
        reason: "state_check_required",
        message: STATE_CHECK_REQUIRED_MESSAGE,
        queuedOffline: false,
        autoRetryScheduled: false,
        requiresStateCheckBeforeRetry: true,
      };
    }
  }

  try {
    const data = await input.send(key);
    return {
      status: "sent",
      kind: input.kind,
      idempotencyKey: key,
      data,
      queuedOffline: false,
      autoRetryScheduled: false,
    };
  } catch {
    return {
      status: "not_sent",
      kind: input.kind,
      idempotencyKey: key,
      reason: "ambiguous_outcome",
      message: AMBIGUOUS_OUTCOME_MESSAGE,
      queuedOffline: false,
      autoRetryScheduled: false,
      requiresStateCheckBeforeRetry: true,
    };
  }
}

/**
 * Stateful online-only session helper that tracks ambiguous keys (requiring state-check before
 * retry) and holds read-only last-known mandate status for offline display. Reconnection alone
 * performs ZERO sends.
 */
export function createOnlineCommerceGuard() {
  const ambiguousKeys = new Set<string>();
  const lastKnownMandates = new Map<string, MandateCachedStatus>();

  return {
    /** Offline display helper: remembers last known mandate status + online revocation route. */
    rememberMandateStatus(status: MandateCachedStatus): void {
      lastKnownMandates.set(status.mandateId, { ...status });
    },
    getLastKnownMandateStatus(mandateId: string): MandateCachedStatus | null {
      return lastKnownMandates.get(mandateId) ?? null;
    },
    needsStateCheck(idempotencyKey: string): boolean {
      const normalized = idempotencyKey.trim();
      return normalized.length > 0 && ambiguousKeys.has(normalized);
    },
    /** Reconnect hook: strictly a no-op that guarantees zero automatic sends on reconnect. */
    onReconnect(): { autoSubmitted: 0; pendingRetryCount: 0 } {
      return { autoSubmitted: 0, pendingRetryCount: 0 };
    },
    async run<T>(input: ExecuteCommerceActionInput<T>): Promise<CommerceGuardResult<T>> {
      const normalizedKey = input.idempotencyKey.trim();
      const mustReconcile = input.isRetry === true || (normalizedKey.length > 0 && ambiguousKeys.has(normalizedKey));
      const result = await executeOnlineOnlyCommerceAction({
        ...input,
        idempotencyKey: normalizedKey,
        isRetry: mustReconcile,
      });
      if (result.status === "not_sent" && result.requiresStateCheckBeforeRetry) {
        ambiguousKeys.add(result.idempotencyKey);
      } else if (result.status === "sent" || result.status === "reconciled") {
        ambiguousKeys.delete(result.idempotencyKey);
      }
      return result;
    },
  };
}
