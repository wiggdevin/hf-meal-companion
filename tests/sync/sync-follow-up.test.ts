// @vitest-environment jsdom
/**
 * E2E-2 (audit 2026-12-08): a meal ticked and then undone about 200 ms later showed "not eaten" on
 * screen, but the Undo stayed in the outbox for 45 s and more. The drain sends one op per row per
 * push (`headOfLine`, lib/sync/row-queue.ts), so the pass that sent the tick left the Undo behind it,
 * due and never tried, and nothing woke the sync until the tab came back or signal returned.
 *
 * A pass that settled an op now runs once more when due ops remain. A pass that settled nothing does
 * not, so an op the server keeps refusing waits for its own backoff instead of looping.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSyncPasses, syncOnce } from "@/lib/sync/client";
import { allOps, appendOp } from "@/lib/sync/idb";
import { MAX_OPS_PER_PUSH } from "@/lib/sync/outbox";
import { enqueue } from "@/lib/sync/outbox";
import type { OpsResponse, SyncOp } from "@/lib/sync/types";
import { defaultStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { closeAccount, type AccountHandle } from "@/lib/device/account";

const foodSpies = vi.hoisted(() => ({ loadAccountFoodSnapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: foodSpies.loadAccountFoodSnapshot }));

let h: AccountHandle;
/** Every push the server double received, as the ops it carried. */
let pushes: SyncOp[][] = [];
/** How the server answers one op. Default: applied. */
let answer: (op: SyncOp) => "applied" | "error" | "gone" | "rejected" = () => "applied";
/** When set, the first push waits until the test releases it. */
let hold: Promise<void> | null = null;
let seq = 0;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json" },
});

const fetchFn = (async (url: string, init?: RequestInit) => {
  if (url.startsWith("/api/sync/changes")) {
    return json({ changes: [], next_cursor: seq, has_more: false });
  }
  const body = JSON.parse(String(init?.body)) as { ops: SyncOp[] };
  pushes.push(body.ops);
  if (pushes.length === 1 && hold) await hold;
  return json({
    results: body.ops.map((o) => {
      const status = answer(o);
      if (status === "error") return { op_id: o.op_id, status, message: "refused" };
      if (status === "rejected") {
        return { op_id: o.op_id, status, user_id: h.userId, name_norm: String(o.payload.name_norm),
          current_status: "avoid", current_rev: 1_000 };
      }
      return { op_id: o.op_id, status, rev: (o.base_rev ?? 0) + 1, seq: ++seq };
    }) as OpsResponse["results"],
    server_time: "2026-12-08T08:00:01.000Z",
  } satisfies OpsResponse);
}) as unknown as typeof fetch;

/** A water_log write; two on the same date are two ops on one row. */
const water = (date: string, cups: number, baseRev: number): SyncOp => ({
  op_id: crypto.randomUUID(), entity: "water_log", entity_id: date, kind: "update", base_rev: baseRev,
  payload: { local_date: date, cups }, client_ts: "2026-12-08T08:00:00.000Z",
});

/** Lets every pass the last one scheduled run to its end. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  resetSyncPasses();
  foodSpies.loadAccountFoodSnapshot.mockReset().mockResolvedValue({ foods: [], prefs: [], refs: [] });
  saveStore(defaultStore());
  pushes = []; answer = () => "applied"; hold = null; seq = 0;
});
afterEach(() => { vi.restoreAllMocks(); });

describe("a sync pass that settled an op runs again for the ops still due (E2E-2)", () => {
  it("sends an Undo queued behind its tick on the same row, with no further trigger", async () => {
    const tick = water("2026-12-08", 1, 1);
    const undo = water("2026-12-08", 0, 2);
    await enqueue(h, tick);
    await enqueue(h, undo);

    await syncOnce(h, { fetchFn });
    // One op per row per push: the first pass can only send the tick.
    expect(pushes[0].map((o) => o.op_id)).toEqual([tick.op_id]);

    await vi.waitFor(() => { expect(pushes).toHaveLength(2); });
    expect(pushes[1].map((o) => o.op_id)).toEqual([undo.op_id]);
    await settle();
    expect(pushes).toHaveLength(2);
    expect(await allOps(h)).toEqual([]);
  });

  it("sends an op queued while a push was open, though nothing woke the sync again", async () => {
    let release!: () => void;
    hold = new Promise<void>((resolve) => { release = resolve; });
    const first = water("2026-12-08", 1, 1);
    await enqueue(h, first);
    const pass = syncOnce(h, { fetchFn });
    await vi.waitFor(() => { expect(pushes).toHaveLength(1); });

    const later = water("2026-12-08", 0, 2);
    await enqueue(h, later);
    release();
    await pass;

    await vi.waitFor(() => { expect(pushes).toHaveLength(2); });
    expect(pushes[1].map((o) => o.op_id)).toEqual([later.op_id]);
    expect(await allOps(h)).toEqual([]);
  });

  it("does not loop on an op the server keeps refusing", async () => {
    // The refused row's op is answered `error` on every push and backs off; the other row applies.
    answer = (op) => (op.entity_id === "2026-12-07" ? "error" : "applied");
    await enqueue(h, water("2026-12-07", 3, 1));
    await enqueue(h, water("2026-12-08", 1, 1));

    await syncOnce(h, { fetchFn });
    await settle();
    expect(pushes).toHaveLength(1);
    const [left] = await allOps(h);
    expect(left.entity_id).toBe("2026-12-07");
    expect(left.next_attempt_at).toBeGreaterThan(Date.now());
  });

  it("stops when a follow-up settles nothing, even for an op the answer leaves due at once", async () => {
    // `gone` re-queues an update as a create, due now (lib/sync/outbox.ts onGone). A server that
    // answers `gone` for ever must cost one follow-up, not a loop.
    answer = (op) => (op.entity_id === "2026-12-07" ? "gone" : "applied");
    await enqueue(h, water("2026-12-07", 3, 1));
    await enqueue(h, water("2026-12-08", 1, 1));

    await syncOnce(h, { fetchFn });
    await settle();
    expect(pushes).toHaveLength(2);
    expect(pushes[1].map((o) => o.entity_id)).toEqual(["2026-12-07"]);
  });

  it("counts a terminal refusal that removes its op as progress (a full push of rejections)", async () => {
    // A membership `rejected` is terminal: the op leaves the queue, though the answer class is
    // counted with the conflicts. A full push of them must not strand the op past the cap.
    answer = () => "rejected";
    const total = MAX_OPS_PER_PUSH + 1;
    for (let i = 0; i < total; i += 1) {
      await appendOp(h, {
        op_id: crypto.randomUUID(), entity: "food_membership", entity_id: `food-${i}`, kind: "update",
        base_rev: null, payload: { name_norm: `food ${i}`, status: "eats", rev: 1 },
        client_ts: "2026-12-08T08:00:00.000Z",
      }, Date.now());
    }

    await syncOnce(h, { fetchFn });
    expect(pushes[0]).toHaveLength(MAX_OPS_PER_PUSH);
    await vi.waitFor(() => { expect(pushes).toHaveLength(2); });
    expect(pushes[1]).toHaveLength(1);
    await settle();
    expect(pushes).toHaveLength(2);
    expect(await allOps(h)).toEqual([]);
  });

  it("starts no follow-up once the account is leaving", async () => {
    // closeAccount() stops sync but keeps the handle, so work already running can finish
    // (lib/device/departure.ts). A follow-up is new work and must not start.
    let release!: () => void;
    hold = new Promise<void>((resolve) => { release = resolve; });
    await enqueue(h, water("2026-12-08", 1, 1));
    await enqueue(h, water("2026-12-08", 0, 2));
    const pass = syncOnce(h, { fetchFn });
    await vi.waitFor(() => { expect(pushes).toHaveLength(1); });

    closeAccount();
    release();
    await pass.catch(() => undefined);
    await settle();
    expect(pushes).toHaveLength(1);
  });

  it("does not run again after a refused request: the outbox backs off", async () => {
    const refusing = (async (url: string) => url.startsWith("/api/sync/changes")
      ? json({ changes: [], next_cursor: 0, has_more: false })
      : (pushes.push([]), json({}, 503))) as unknown as typeof fetch;
    await enqueue(h, water("2026-12-08", 1, 1));
    await enqueue(h, water("2026-12-08", 0, 2));

    await syncOnce(h, { fetchFn: refusing });
    await settle();
    expect(pushes).toHaveLength(1);
  });
});
