import { describe, expect, it, vi } from "vitest";
import {
  createOnlineCommerceGuard,
  executeOnlineOnlyCommerceAction,
  OFFLINE_NOT_SENT_MESSAGE,
} from "@/lib/shopping/commerce-guard";

describe("Online-only commerce guard (JADOS 04c / 04d)", () => {
  it("rejects offline checkout, mandate, and redemption actions with 'Not sent' and zero offline queuing", async () => {
    const send = vi.fn(async () => ({ ok: true }));

    for (const kind of [
      "checkout_submit",
      "checkout_retry",
      "mandate_create",
      "mandate_update",
      "mandate_revoke",
      "redemption_submit",
    ] as const) {
      const result = await executeOnlineOnlyCommerceAction({
        kind,
        idempotencyKey: `key-${kind}`,
        online: false,
        send,
      });

      expect(result).toMatchObject({
        status: "not_sent",
        kind,
        reason: "offline",
        message: OFFLINE_NOT_SENT_MESSAGE,
        queuedOffline: false,
        autoRetryScheduled: false,
      });
      expect(result.status).toBe("not_sent");
      if (result.status === "not_sent") {
        expect(result.message).toContain("Not sent");
      }
    }

    expect(send).not.toHaveBeenCalled();
  });

  it("guarantees zero automatic retries on reconnect and requires server state check after ambiguous network drop", async () => {
    const guard = createOnlineCommerceGuard();
    const key = "order-attempt-123";

    // 1. First tap while online fails mid-flight (ambiguous network drop).
    const failingSend = vi.fn(async () => {
      throw new Error("network reset");
    });
    const first = await guard.run({
      kind: "checkout_submit",
      idempotencyKey: key,
      online: true,
      send: failingSend,
    });
    expect(first).toMatchObject({
      status: "not_sent",
      reason: "ambiguous_outcome",
      queuedOffline: false,
      autoRetryScheduled: false,
      requiresStateCheckBeforeRetry: true,
    });
    expect(guard.needsStateCheck(key)).toBe(true);

    // 2. Reconnect event does NOT auto-submit anything.
    expect(guard.onReconnect()).toEqual({ autoSubmitted: 0, pendingRetryCount: 0 });
    expect(failingSend).toHaveBeenCalledTimes(1);

    // 3. Retrying without checking server state is refused (fails closed), including with
    //    whitespace-variant idempotency keys that must normalize to the same tracked key.
    const retrySend = vi.fn(async () => ({ orderId: "ord-2" }));
    expect(guard.needsStateCheck(`  ${key}  `)).toBe(true);
    const uncheckedWhitespaceRetry = await guard.run({
      kind: "checkout_submit",
      idempotencyKey: `  ${key}  `,
      online: true,
      send: retrySend,
    });
    expect(uncheckedWhitespaceRetry).toMatchObject({
      status: "not_sent",
      reason: "state_check_required",
      queuedOffline: false,
    });
    const uncheckedRetry = await guard.run({
      kind: "checkout_submit",
      idempotencyKey: key,
      online: true,
      send: retrySend,
    });
    expect(uncheckedRetry).toMatchObject({
      status: "not_sent",
      reason: "state_check_required",
      queuedOffline: false,
    });
    expect(retrySend).not.toHaveBeenCalled();

    // 4. Retrying with server state reconciliation discovers the server already accepted the order ->
    //    reconciles cleanly WITHOUT creating a duplicate charge/order!
    const checkServerState = vi.fn(async () => ({
      status: "already_accepted" as const,
      orderOrMandateId: "ord-1",
    }));
    const reconciled = await guard.run({
      kind: "checkout_retry",
      idempotencyKey: key,
      online: true,
      checkServerState,
      send: retrySend,
    });
    expect(checkServerState).toHaveBeenCalledWith(key);
    expect(reconciled).toMatchObject({
      status: "reconciled",
      serverState: { status: "already_accepted", orderOrMandateId: "ord-1" },
      queuedOffline: false,
      autoRetryScheduled: false,
    });
    expect(retrySend).not.toHaveBeenCalled();
    expect(guard.needsStateCheck(key)).toBe(false);
  });

  it("allows retry only when server state check explicitly confirms 'not_found', and preserves read-only offline mandate status", async () => {
    const guard = createOnlineCommerceGuard();
    const key = "mandate-revoke-456";

    guard.rememberMandateStatus({
      mandateId: "m-1",
      label: "Weekly eggs & oats",
      state: "active",
      lastSyncedAt: "2026-12-16T08:00:00Z",
      revokeOnlinePath: "/api/shopping/mandates/m-1/revoke",
    });

    // Offline revocation fails with "Not sent" while last-known status & online revocation route stay visible.
    const offlineRevoke = await guard.run({
      kind: "mandate_revoke",
      idempotencyKey: key,
      online: false,
      send: vi.fn(async () => ({ revoked: true })),
    });
    expect(offlineRevoke.status).toBe("not_sent");
    expect(guard.getLastKnownMandateStatus("m-1")).toMatchObject({
      state: "active",
      revokeOnlinePath: "/api/shopping/mandates/m-1/revoke",
    });

    // Online retry after verifying server state is "not_found" succeeds once.
    const send = vi.fn(async () => ({ revoked: true }));
    const sent = await guard.run({
      kind: "mandate_revoke",
      idempotencyKey: key,
      online: true,
      isRetry: true,
      checkServerState: async () => ({ status: "not_found" }),
      send,
    });
    expect(sent).toMatchObject({
      status: "sent",
      data: { revoked: true },
      queuedOffline: false,
      autoRetryScheduled: false,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
