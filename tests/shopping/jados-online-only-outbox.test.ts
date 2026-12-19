import "fake-indexeddb/auto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import {
  createOnlineCommerceGuard, executeOnlineOnlyCommerceAction, OFFLINE_NOT_SENT_MESSAGE,
} from "@/lib/shopping/commerce-guard";
import { allOps, type OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, enqueue, enqueueWithRow, pendingCount } from "@/lib/sync/outbox";
import { ENTITIES, OP_ENTITIES, SyncOpSchema, type Entity, type OpsResponse, type SyncOp } from "@/lib/sync/types";
import { resetTestAccount } from "@/tests/helpers/account";

const FORBIDDEN = [
  "checkout", "checkouts", "order", "orders", "mandate", "mandates", "redemption", "redemptions",
  "shopping_orders", "shopping_checkouts", "shopping_mandates", "shopping_periods", "shopping_lines",
] as const;
const makeOp = (entity: string, kind: SyncOp["kind"], entityId: string, payload: Record<string, unknown>): SyncOp => ({
  op_id: crypto.randomUUID(), entity: entity as Entity, entity_id: entityId,
  kind, base_rev: kind === "create" ? null : 1, payload, client_ts: "2026-12-12T18:00:00.000Z",
});

describe("JADOS shopping: online-only boundary (outbox & commerce guard)", () => {
  let account: AccountHandle;
  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    account = await resetTestAccount();
  });

  it("blocks forbidden sync entities/ops (incl. JD-004), forbids outbox imports, and drains zero orders", async () => {
    const [synced, allowed] = [new Set<string>(ENTITIES), new Set<string>(OP_ENTITIES)];
    for (const f of FORBIDDEN) {
      const id = crypto.randomUUID();
      expect([synced.has(f), allowed.has(f), SyncOpSchema.safeParse(makeOp(f, "create", id, { id })).success])
        .toEqual([false, false, false]);
    }
    for (const entity of ["checkout", "order", "mandate", "redemption"] as const) {
      for (const kind of ["create", "update"] as const) {
        const id = crypto.randomUUID();
        await expect(enqueue(account, makeOp(entity, kind, id, { id }))).rejects.toThrow(TypeError);
      }
      for (const kind of ["create", "update", "delete", "restore"] as const) {
        const id = crypto.randomUUID();
        await expect(enqueueWithRow(account, { id }, makeOp(entity, kind, id, { id }))).rejects.toThrow(TypeError);
      }
    }
    const id = crypto.randomUUID();
    await expect(enqueue(account, makeOp("order", "delete", id, {}))).rejects.toThrow(TypeError);
    await expect(enqueue(account, makeOp("mandate", "restore", id, {}))).rejects.toThrow(TypeError);
    expect([await pendingCount(account), await allOps(account)]).toEqual([0, []]);

    const dir = join(process.cwd(), "lib/shopping");
    const files = [join(process.cwd(), "lib/shopping-client.ts"),
      ...readdirSync(dir).filter((n) => n.endsWith(".ts")).map((n) => join(dir, n))];
    for (const file of files) expect(readFileSync(file, "utf8"), file).not.toMatch(/sync\/outbox/);

    const row = { local_date: "2026-12-12", cups: 4 };
    await enqueueWithRow(account, row, makeOp("water_log", "create", "2026-12-12", row));
    const pushed: OwnedOp[] = [];
    const push = async (ops: OwnedOp[]): Promise<OpsResponse> => {
      pushed.push(...ops);
      return {
        server_time: "2026-12-12T18:01:00.000Z",
        results: ops.map((op, i) => ({ op_id: op.op_id, status: "applied" as const, rev: 1, seq: i + 1 })),
      };
    };
    expect((await drainOutbox(account, push)).applied).toBe(1);
    expect(pushed.map((op) => op.entity)).toEqual(["water_log"]);
    expect(pushed.filter((op) => /checkout|order|mandate|redemption/i.test(op.entity))).toHaveLength(0);
    expect(await pendingCount(account)).toBe(0);
  });

  it("rejects offline actions with 'Not sent', requires state check after drop, and reconciles/retries safely", async () => {
    const send = vi.fn(async () => ({ ok: true }));
    for (const kind of [
      "checkout_submit", "checkout_retry", "mandate_create",
      "mandate_update", "mandate_revoke", "redemption_submit",
    ] as const) {
      const res = await executeOnlineOnlyCommerceAction({ kind, idempotencyKey: `key-${kind}`, online: false, send });
      expect(res).toMatchObject({
        status: "not_sent", kind, reason: "offline", message: OFFLINE_NOT_SENT_MESSAGE,
        queuedOffline: false, autoRetryScheduled: false,
      });
      if (res.status === "not_sent") expect(res.message).toContain("Not sent");
    }
    expect(send).not.toHaveBeenCalled();

    const guard = createOnlineCommerceGuard();
    const key = "order-attempt-123";
    const failing = vi.fn(async () => { throw new Error("network reset"); });
    expect(await guard.run({ kind: "checkout_submit", idempotencyKey: key, online: true, send: failing })).toMatchObject({
      status: "not_sent", reason: "ambiguous_outcome", queuedOffline: false,
      autoRetryScheduled: false, requiresStateCheckBeforeRetry: true,
    });
    expect([guard.needsStateCheck(key), guard.needsStateCheck(`  ${key}  `)]).toEqual([true, true]);
    expect(guard.onReconnect()).toEqual({ autoSubmitted: 0, pendingRetryCount: 0 });
    expect(failing).toHaveBeenCalledTimes(1);

    const retrySend = vi.fn(async () => ({ orderId: "ord-2" }));
    for (const k of [`  ${key}  `, key]) {
      expect(await guard.run({ kind: "checkout_submit", idempotencyKey: k, online: true, send: retrySend }))
        .toMatchObject({ status: "not_sent", reason: "state_check_required", queuedOffline: false });
    }
    expect(retrySend).not.toHaveBeenCalled();

    const check = vi.fn(async () => ({ status: "already_accepted" as const, orderOrMandateId: "ord-1" }));
    expect(await guard.run({
      kind: "checkout_retry", idempotencyKey: key, online: true, checkServerState: check, send: retrySend,
    })).toMatchObject({
      status: "reconciled", serverState: { status: "already_accepted", orderOrMandateId: "ord-1" },
      queuedOffline: false, autoRetryScheduled: false,
    });
    expect(check).toHaveBeenCalledWith(key);
    expect([retrySend.mock.calls.length, guard.needsStateCheck(key)]).toEqual([0, false]);

    const mKey = "mandate-revoke-456";
    guard.rememberMandateStatus({
      mandateId: "m-1", label: "Weekly eggs & oats", state: "active",
      lastSyncedAt: "2026-12-16T08:00:00Z", revokeOnlinePath: "/api/shopping/mandates/m-1/revoke",
    });
    const offRevoke = await guard.run({
      kind: "mandate_revoke", idempotencyKey: mKey, online: false, send: vi.fn(async () => ({ revoked: true })),
    });
    expect(offRevoke.status).toBe("not_sent");
    expect(guard.getLastKnownMandateStatus("m-1"))
      .toMatchObject({ state: "active", revokeOnlinePath: "/api/shopping/mandates/m-1/revoke" });
    const revSend = vi.fn(async () => ({ revoked: true }));
    expect(await guard.run({
      kind: "mandate_revoke", idempotencyKey: mKey, online: true, isRetry: true,
      checkServerState: async () => ({ status: "not_found" }), send: revSend,
    })).toMatchObject({ status: "sent", data: { revoked: true }, queuedOffline: false, autoRetryScheduled: false });
    expect(revSend).toHaveBeenCalledTimes(1);
  });
});
