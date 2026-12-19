// @vitest-environment jsdom
/** JA-015 (W13-F5 A1, A2): per-food marks drain in queue order and hold the newest queued mark. */
import { webcrypto } from "node:crypto";
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { FOOD_PREF_REFS_KEY, forgetUnsavedPrefRefs } from "@/lib/foods/pref-ref-store";
import {
  __resetFoodMembershipState, acknowledgeFoodMembership, readFoodMembership, restoreQueuedMemberships, setFoodMembership,
} from "@/lib/foods/prefs-client";
import { uuidV5 } from "@/lib/foods/uuid5";
import { __resetStoreCache } from "@/lib/store";
import { SyncHttpError } from "@/lib/sync/client";
import { allOps, appendOp, type OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, type PushFn } from "@/lib/sync/outbox";
import { drainRepeated, errorPush, resetMembershipIdb } from "./_world_helpers";

let h: AccountHandle; let full = false; let clock = 1_000_000;
const MINUTE = 60_000; const HOUR = 60 * MINUTE;
const offline: PushFn = async () => { throw new TypeError("offline"); };
const offlineClient = { rpc: async () => { throw new TypeError("offline"); } } as never;
const drain = (push: PushFn) => drainOutbox(h, push, () => clock);
const mark = (status: "eats" | "avoid" | null, opts: Record<string, unknown> = {}) =>
  setFoodMembership("Noodles", status, { supabase: offlineClient, ...opts });
const queued = async () => (await allOps(h)).map((op) => op.payload.status);
const phone = () => readFoodMembership(h.userId, "noodles")?.status;
const store = (entry: unknown) => localStorage.setItem(FOOD_PREF_REFS_KEY,
  JSON.stringify({ [h.userId]: { "membership:noodles": entry } }));
const resetMem = () => { __resetFoodMembershipState(); __resetStoreCache(); };
const rpcOk = () => ({ data: { rev: 20, status: "avoid", updated: 1, truncated: false }, error: null });
function fakeServer() {
  const ledger = new Map<string, number>(); const order: string[] = []; let status: unknown = null; let rev = 8;
  const write = (opId: string, next: unknown): number => {
    const known = ledger.get(opId); if (known !== undefined) return known;
    rev += 1; ledger.set(opId, rev); order.push(String(next)); status = next; return rev;
  };
  const push: PushFn = async (ops: OwnedOp[]) => ({ results: ops.map((op, i) =>
    ({ op_id: op.op_id, status: "applied" as const, rev: write(op.op_id, op.payload.status), seq: i + 1 })) }) as never;
  return { push, write, order, get status() { return status; } };
}
const stepHours = async (push: PushFn, times: number) => { for (let i = 0; i < times; i += 1) { await drain(push); clock += HOUR; } };

beforeEach(async () => {
  full = false; clock = 1_000_000; vi.stubGlobal("crypto", webcrypto);
  h = await resetMembershipIdb(undefined, () => full);
  vi.spyOn(Date, "now").mockImplementation(() => clock); vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); forgetUnsavedPrefRefs(); });

describe("marks for one food reach the server in queue order", () => {
  it("handles backoff, lost answer, dropped middles, unrelated food, refused/parked marks, and cross-tab race", async () => {
    const resetM = (isFull = false) => resetMembershipIdb(undefined, () => isFull);
    for (const isFull of [true, false]) {
      full = isFull; h = await resetM(isFull); const s = fakeServer();
      await mark("eats"); await drainRepeated(h, offline, 4, () => { const now = clock; clock += HOUR; return now; });
      await mark("avoid"); await drain(s.push); if (isFull) clock += HOUR; await drain(s.push);
      expect(s.order).toEqual(["eats", "avoid"]);
      if (isFull) { expect(s.status).toBe("avoid"); expect(phone()).toBe("avoid"); expect(await queued()).toEqual([]); }
    }
    const s1 = fakeServer(); const sent: unknown[][] = [];
    await mark("eats"); await mark("avoid");
    await drain(async (ops) => {
      sent.push(ops.map((op) => op.payload.status));
      for (const op of ops) if (op.payload.status === "avoid") s1.write(op.op_id, "avoid");
      throw new TypeError("connection lost");
    });
    await stepHours(s1.push, 3); expect(sent).toEqual([["eats"]]); expect(s1.status).toBe("avoid");
    const s2 = fakeServer();
    await mark("eats"); await mark(null); await mark("avoid"); await drain(s2.push); await drain(s2.push);
    expect(s2.order).toEqual(["eats", "avoid"]); expect(await queued()).toEqual([]);
    await mark("eats"); await mark("avoid"); await setFoodMembership("Rice", "avoid", { supabase: offlineClient });
    await drain(s2.push); expect(s2.order).toEqual(["eats", "avoid", "eats", "avoid"]);
    await drain(s2.push); expect(s2.order).toEqual(["eats", "avoid", "eats", "avoid", "avoid"]);
    for (const extra of [{}, { retryable: true }]) {
      h = await resetM(); const s = fakeServer();
      const push: PushFn = async (ops) => ({ results: await Promise.all(ops.map(async (op) =>
        op.payload.status === "eats" ? { op_id: op.op_id, status: "error", message: "bad row", ...extra }
          : (await s.push([op])).results[0])) }) as never;
      await mark("eats"); await drain(push); expect(await queued()).toEqual(["eats"]);
      await mark("avoid"); await drain(push); await drain(push);
      expect(s.order).toEqual(["avoid"]); expect(await queued()).toEqual([]); expect(phone()).toBe("avoid");
    }
    h = await resetM(); const s3 = fakeServer();
    const refuse: PushFn = async () => { throw new SyncHttpError(422, "refused"); };
    await mark("eats"); await stepHours(refuse, 3);
    expect((await allOps(h))[0].next_attempt_at).toBeGreaterThan(clock + 24 * HOUR);
    await mark("avoid");
    await drain(async (ops) => ops.some((o) => o.payload.status === "eats")
      ? (() => { throw new SyncHttpError(422, "refused"); })() : s3.push(ops));
    await drain(s3.push); expect(s3.order).toEqual(["avoid"]); expect(await queued()).toEqual([]);
    h = await resetM(); await mark("avoid"); await stepHours(errorPush(), 3);
    expect(await queued()).toEqual(["avoid"]); expect(phone()).toBe("avoid");
    h = await resetM(); const rpc = vi.fn(async () => rpcOk());
    const realUuid = webcrypto.randomUUID.bind(webcrypto); let raced = false;
    vi.stubGlobal("crypto", { subtle: webcrypto.subtle, getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      randomUUID: realUuid });
    const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
    vi.spyOn(webcrypto.subtle, "digest").mockImplementation(async (alg, data) => {
      const hash = await digest(alg, data);
      if (!raced) {
        raced = true;
        const id = await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", `food-membership:${h.userId}:noodles`);
        await appendOp(h, { op_id: realUuid(), entity: "food_membership", entity_id: id, kind: "update", base_rev: null,
          payload: { id, name_norm: "noodles", status: "eats", note: null, rev: 1 }, client_ts: new Date(clock).toISOString() }, clock);
      } return hash;
    });
    await mark("avoid", { supabase: { rpc } as never, acknowledge: true });
    expect(await queued()).toEqual(["eats", "avoid"]); expect(rpc).not.toHaveBeenCalled(); expect(phone()).toBe("avoid");
  });

  it("handles unreadable outbox and retains newest queued mark across restart, quota, race, drain, and ack", async () => {
    let broken = false; const getAll = IDBIndex.prototype.getAll;
    const gSpy = vi.spyOn(IDBIndex.prototype, "getAll").mockImplementation(function (this: IDBIndex, ...args) {
      if (broken) throw new DOMException("gone", "UnknownError"); return getAll.apply(this, args);
    });
    const rpc = vi.fn(async () => rpcOk()); const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
    const dSpy = vi.spyOn(webcrypto.subtle, "digest").mockImplementation((alg, d) => { broken = true; return digest(alg, d); });
    await expect(mark("avoid", { supabase: { rpc } as never, acknowledge: true })).resolves.toBeNull();
    broken = false; dSpy.mockRestore();
    expect(rpc).not.toHaveBeenCalled(); expect(phone()).toBe("avoid"); expect(await queued()).toEqual(["avoid"]);
    const rpc2 = vi.fn(async () => { broken = true; return rpcOk(); });
    h = await resetMembershipIdb();
    await expect(mark("avoid", { supabase: { rpc: rpc2 } as never, acknowledge: true })).resolves.toBeNull();
    broken = false; gSpy.mockRestore();
    expect(rpc2).toHaveBeenCalledOnce(); expect(phone()).toBe("avoid"); expect(await queued()).toEqual(["avoid"]);
    h = await resetMembershipIdb(undefined, () => full);
    await mark("eats"); await mark("avoid"); store({ status: "eats", note: null, rev: 9, sentRev: 1 }); resetMem();
    expect(await restoreQueuedMemberships(h)).toBe(1); expect(phone()).toBe("avoid"); expect(await restoreQueuedMemberships(h)).toBe(0);
    store({ status: "eats", note: null, rev: 9 }); full = true; await mark("avoid"); resetMem();
    expect(phone()).toBe("eats"); expect(await restoreQueuedMemberships(h)).toBe(1);
    expect(phone()).toBe("avoid"); expect(await restoreQueuedMemberships(h)).toBe(0);
    h = await resetMembershipIdb(undefined, () => false); full = false;
    store({ status: null, note: null, rev: 6 }); await mark("eats");
    __resetFoodMembershipState(); store({ status: null, note: null, rev: 1 });
    const [first] = await allOps(h);
    await appendOp(h, { op_id: webcrypto.randomUUID(), entity: "food_membership", entity_id: first.entity_id, kind: "update",
      base_rev: null, payload: { ...first.payload, status: "avoid", rev: 2 }, client_ts: new Date(clock).toISOString() }, clock);
    store({ status: "eats", note: null, rev: 7 });
    expect(await restoreQueuedMemberships(h)).toBe(1); expect(phone()).toBe("avoid"); expect(await restoreQueuedMemberships(h)).toBe(0);
    h = await resetMembershipIdb(undefined, () => full); await mark("eats");
    const put = IDBObjectStore.prototype.put; let raced = false;
    const putSpy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (!raced && (args[0] as { payload?: { status?: unknown } })?.payload?.status === "avoid") {
        raced = true; store({ status: "eats", note: null, rev: 9, sentRev: 1 });
      } return put.apply(this, args as never);
    });
    await mark("avoid"); putSpy.mockRestore(); expect(raced).toBe(true); expect(phone()).toBe("avoid");
    h = await resetMembershipIdb(undefined, () => full);
    await mark("eats"); full = true; await mark("avoid"); full = false;
    store({ status: "eats", note: null, rev: 9, sentRev: 1 }); expect(phone()).toBe("avoid");
    h = await resetMembershipIdb(undefined, () => full); await mark("eats"); const s = fakeServer();
    await drain(async (ops) => {
      const ans = await s.push(ops); await mark("avoid"); store({ status: "eats", note: null, rev: 1 }); return ans;
    });
    await restoreQueuedMemberships(h); expect(phone()).toBe("avoid"); expect(await queued()).toEqual(["avoid"]);
    clock += MINUTE; await drain(s.push); expect(s.status).toBe("avoid"); expect(phone()).toBe("avoid");
    h = await resetMembershipIdb(undefined, () => full);
    store({ status: "eats", note: null, rev: 9, sentRev: 1 }); await mark("avoid");
    const [op] = await allOps(h);
    expect(acknowledgeFoodMembership(h, "Noodles", "avoid", Number(op.payload.rev), 30)).toBe(true);
    expect(readFoodMembership(h.userId, "noodles")).toMatchObject({ status: "avoid", rev: 30 });
  });
});
