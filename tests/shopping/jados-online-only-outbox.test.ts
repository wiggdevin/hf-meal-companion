import "fake-indexeddb/auto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { allOps, type OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, enqueue, enqueueWithRow, pendingCount } from "@/lib/sync/outbox";
import { ENTITIES, OP_ENTITIES, SyncOpSchema, type Entity, type OpsResponse, type SyncOp } from "@/lib/sync/types";
import { resetTestAccount } from "@/tests/helpers/account";

const FORBIDDEN_ONLINE_ONLY_ENTITIES = [
  "checkout",
  "checkouts",
  "order",
  "orders",
  "mandate",
  "mandates",
  "redemption",
  "redemptions",
  "shopping_orders",
  "shopping_checkouts",
  "shopping_mandates",
  "shopping_periods",
  "shopping_lines",
] as const;

let account: AccountHandle;

function makeOp(entity: string, kind: SyncOp["kind"], entityId: string, payload: Record<string, unknown>): SyncOp {
  return {
    op_id: crypto.randomUUID(),
    entity: entity as Entity,
    entity_id: entityId,
    kind,
    base_rev: kind === "create" ? null : 1,
    payload,
    client_ts: "2026-12-12T18:00:00.000Z",
  };
}

describe("JADOS shopping: online-only boundary (offline outbox & reconnect)", () => {
  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    account = await resetTestAccount();
  });

  it("excludes all checkout, order, mandate, redemption and shopping entities from sync contracts and server schema", () => {
    const synced = new Set<string>(ENTITIES);
    const opAllowed = new Set<string>(OP_ENTITIES);

    for (const forbidden of FORBIDDEN_ONLINE_ONLY_ENTITIES) {
      expect(synced.has(forbidden)).toBe(false);
      expect(opAllowed.has(forbidden)).toBe(false);
      const parsed = SyncOpSchema.safeParse({
        op_id: crypto.randomUUID(),
        entity: forbidden,
        entity_id: crypto.randomUUID(),
        kind: "create",
        base_rev: null,
        payload: { id: crypto.randomUUID() },
        client_ts: "2026-12-12T18:00:00.000Z",
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("rejects checkout, order, mandate and redemption create/update ops before they can enter the offline outbox", async () => {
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
    expect(await pendingCount(account)).toBe(0);
    expect(await allOps(account)).toEqual([]);
  });

  it.fails("JD-004 rejects checkout, order, mandate and redemption delete/restore ops in enqueue()", async () => {
    // lib/sync/outbox.ts assertKeyMatchesPayload returns early when op.kind is "delete" or "restore"
    // without verifying op.entity is in OP_ENTITIES, and appendOp writes directly into OUTBOX_STORE.
    // As a result, a delete/restore op for "checkout", "order", "mandate" or "redemption" enters the
    // offline outbox and gets pushed on reconnect instead of being rejected before queueing.
    const id = crypto.randomUUID();
    await expect(enqueue(account, makeOp("order", "delete", id, {}))).rejects.toThrow(TypeError);
    await expect(enqueue(account, makeOp("mandate", "restore", id, {}))).rejects.toThrow(TypeError);
    expect(await pendingCount(account)).toBe(0);
  });

  it("verifies no shopping module imports lib/sync/outbox and reconnect drain creates zero orders", async () => {
    const shoppingDir = join(process.cwd(), "lib/shopping");
    const files = [
      join(process.cwd(), "lib/shopping-client.ts"),
      ...readdirSync(shoppingDir).filter((name) => name.endsWith(".ts")).map((name) => join(shoppingDir, name)),
    ];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, `${file} must never import offline sync outbox`).not.toMatch(/sync\/outbox/);
    }

    // Queue a legitimate offline edit (water_log) and simulate reconnect drain.
    const waterOp: SyncOp = {
      op_id: crypto.randomUUID(),
      entity: "water_log",
      entity_id: "2026-12-12",
      kind: "create",
      base_rev: null,
      payload: { local_date: "2026-12-12", cups: 4 },
      client_ts: "2026-12-12T18:00:00.000Z",
    };
    await enqueueWithRow(account, { local_date: "2026-12-12", cups: 4 }, waterOp);

    const pushed: OwnedOp[] = [];
    const push = async (ops: OwnedOp[]): Promise<OpsResponse> => {
      pushed.push(...ops);
      return {
        server_time: "2026-12-12T18:01:00.000Z",
        results: ops.map((op, index) => ({
          op_id: op.op_id,
          status: "applied" as const,
          rev: 1,
          seq: index + 1,
        })),
      };
    };

    const result = await drainOutbox(account, push);
    expect(result.applied).toBe(1);
    expect(pushed).toHaveLength(1);
    expect(pushed[0].entity).toBe("water_log");
    expect(pushed.filter((op) => /checkout|order|mandate|redemption/i.test(op.entity))).toHaveLength(0);
    expect(await pendingCount(account)).toBe(0);
  });
});
