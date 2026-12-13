// @vitest-environment jsdom
/**
 * JA-015 (W13-F5 A1, A2): the marks for one food reach the server in the order they were made, and
 * this phone holds the newest one still queued. The server keeps whichever op it runs last, so an
 * older Favored mark in retry backoff must never arrive after a newer Avoid, and a late answer about
 * the older mark must never put it back on the phone.
 */
import { webcrypto } from "node:crypto";
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { FOOD_PREF_REFS_KEY, forgetUnsavedPrefRefs } from "@/lib/foods/pref-ref-store";
import {
  __resetFoodMembershipState, acknowledgeFoodMembership, readFoodMembership, restoreQueuedMemberships,
  setFoodMembership,
} from "@/lib/foods/prefs-client";
import { __resetStoreCache } from "@/lib/store";
import { SyncHttpError } from "@/lib/sync/client";
import { allOps, type OwnedOp } from "@/lib/sync/idb";
import { drainOutbox, type PushFn } from "@/lib/sync/outbox";
import { resetTestAccount } from "@/tests/helpers/account";

let h: AccountHandle;
let full = false;
/** The phone's clock for the queue: marks are queued on it and passes run on it. */
let clock = 1_000_000;
const MINUTE = 60_000;

/** The server's half: marks run in arrival order, an op id it has seen is never written twice. */
function fakeServer() {
  const ledger = new Map<string, number>();
  const order: string[] = [];
  let status: unknown = null;
  let rev = 8;
  const write = (opId: string, next: unknown): number => {
    const known = ledger.get(opId);
    if (known !== undefined) return known;
    rev += 1;
    ledger.set(opId, rev);
    order.push(String(next));
    status = next;
    return rev;
  };
  const push: PushFn = async (ops: OwnedOp[]) => ({ results: ops.map((op, i) =>
    ({ op_id: op.op_id, status: "applied" as const, rev: write(op.op_id, op.payload.status), seq: i + 1 })) }) as never;
  return { push, write, order, get status() { return status; } };
}

const offline: PushFn = async () => { throw new TypeError("offline"); };
const offlineClient = { rpc: async () => { throw new TypeError("offline"); } } as never;
const drain = (push: PushFn) => drainOutbox(h, push, () => clock);
const mark = (status: "eats" | "avoid" | null, opts: Record<string, unknown> = {}) =>
  setFoodMembership("Noodles", status, { supabase: offlineClient, ...opts });
const queued = async () => (await allOps(h)).map((op) => op.payload.status);
const phone = () => readFoodMembership(h.userId, "noodles")?.status;
const store = (entry: unknown) => localStorage.setItem(FOOD_PREF_REFS_KEY,
  JSON.stringify({ [h.userId]: { "membership:noodles": entry } }));

function storage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(), getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null, removeItem: (key) => { data.delete(key); },
    setItem: (key, value) => {
      if (full) throw new DOMException("full", "QuotaExceededError");
      data.set(key, value);
    },
  };
}

beforeEach(async () => {
  full = false;
  clock = 1_000_000;
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("localStorage", storage());
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  __resetStoreCache(); __resetFoodMembershipState();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); forgetUnsavedPrefRefs(); });

/** The older mark's own push failed `times` times, so it waits out a backoff the newer one does not. */
async function failPushes(times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await drain(offline);
    if (i < times - 1) clock += 60 * MINUTE;
  }
}

describe("marks for one food reach the server in queue order", () => {
  it("an older Favored mark in retry backoff never lands after a newer Avoid", async () => {
    full = true;
    const server = fakeServer();
    await mark("eats");
    await failPushes(4);
    await mark("avoid");
    await drain(server.push);
    clock += 60 * MINUTE;
    await drain(server.push);
    expect(server.order).toEqual(["eats", "avoid"]);
    expect(server.status).toBe("avoid");
    expect(phone()).toBe("avoid");
    expect(await queued()).toEqual([]);
  });

  it("the newer mark does not wait out the older one's backoff", async () => {
    const server = fakeServer();
    await mark("eats");
    await failPushes(4);
    await mark("avoid");
    await drain(server.push);
    await drain(server.push); // the follow-up pass, at the same moment
    expect(server.order).toEqual(["eats", "avoid"]);
  });

  it("the newer mark waits until the older one is answered, so a lost answer cannot turn them round", async () => {
    const server = fakeServer();
    await mark("eats");
    await mark("avoid");
    const sent: unknown[][] = [];
    // The server ran what it was sent, the older op failed there, and the answer never came back.
    await drain(async (ops) => {
      sent.push(ops.map((op) => op.payload.status));
      for (const op of ops) if (op.payload.status === "avoid") server.write(op.op_id, "avoid");
      throw new TypeError("connection lost");
    });
    for (let pass = 0; pass < 3; pass += 1) { clock += 60 * MINUTE; await drain(server.push); }
    expect(sent).toEqual([["eats"]]);
    expect(server.status).toBe("avoid");
  });

  it.each([
    ["refused for good", { status: "error" as const, message: "bad row" }],
    ["failing with a retryable error every time", { status: "error" as const, message: "busy", retryable: true }],
  ])("an Avoid is not stuck behind an older mark that is %s", async (_name, answer) => {
    const server = fakeServer();
    const push: PushFn = async (ops) => {
      const results = [];
      for (const op of ops) {
        if (op.payload.status === "eats") results.push({ op_id: op.op_id, ...answer });
        else results.push(...(await server.push([op])).results);
      }
      return { results } as never;
    };
    await mark("eats");
    await drain(push); // refused once while it was the only mark: it waits for its retry
    expect(await queued()).toEqual(["eats"]);
    await mark("avoid");
    await drain(push);
    await drain(push);
    expect(server.order).toEqual(["avoid"]);
    expect(await queued()).toEqual([]);
    expect(phone()).toBe("avoid");
  });

  it("an Avoid lands although the older mark is parked, and the parked one is gone", async () => {
    const server = fakeServer();
    const refuse: PushFn = async () => { throw new SyncHttpError(422, "refused"); };
    await mark("eats");
    for (let i = 0; i < 3; i += 1) { await drain(refuse); clock += 60 * MINUTE; }
    expect((await allOps(h))[0].next_attempt_at).toBeGreaterThan(clock + 24 * 60 * MINUTE);
    await mark("avoid");
    await drain(async (ops) => {
      if (ops.some((op) => op.payload.status === "eats")) throw new SyncHttpError(422, "refused");
      return server.push(ops);
    });
    await drain(server.push);
    expect(server.order).toEqual(["avoid"]);
    expect(await queued()).toEqual([]);
  });

  it("a mark refused for good with nothing newer stays queued and parked, as before", async () => {
    await mark("avoid");
    for (let i = 0; i < 3; i += 1) {
      await drain(async (ops) => ({ results: ops.map((op) =>
        ({ op_id: op.op_id, status: "error", message: "bad row" })) }) as never);
      clock += 60 * MINUTE;
    }
    expect(await queued()).toEqual(["avoid"]);
    expect(phone()).toBe("avoid");
  });

  it("marks made between the first and the last are not sent at all", async () => {
    const server = fakeServer();
    await mark("eats");
    await mark(null);
    await mark("avoid");
    await drain(server.push);
    await drain(server.push);
    expect(server.order).toEqual(["eats", "avoid"]);
    expect(await queued()).toEqual([]);
  });

  it("another food's mark is not held back", async () => {
    const server = fakeServer();
    await mark("eats");
    await mark("avoid");
    await setFoodMembership("Rice", "avoid", { supabase: offlineClient });
    await drain(server.push);
    expect(server.order).toEqual(["eats", "avoid"]); // noodles' first and rice
    await drain(server.push);
    expect(server.order).toEqual(["eats", "avoid", "avoid"]);
  });

  it("the direct acknowledgement stays home when another tab queued an older mark meanwhile", async () => {
    const rpc = vi.fn(async () => ({ data: { rev: 20, status: "avoid", updated: 1, truncated: false }, error: null }));
    // The other tab's op takes its place in the queue just before this one's.
    const realUuid = webcrypto.randomUUID.bind(webcrypto);
    let raced = false;
    vi.stubGlobal("crypto", { subtle: webcrypto.subtle, getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
      randomUUID: realUuid });
    const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
    vi.spyOn(webcrypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
      const hash = await digest(algorithm, data);
      if (!raced) {
        raced = true;
        const { appendOp } = await import("@/lib/sync/idb");
        const { uuidV5 } = await import("@/lib/foods/uuid5");
        const id = await uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", `food-membership:${h.userId}:noodles`);
        await appendOp(h, { op_id: realUuid(), entity: "food_membership", entity_id: id, kind: "update",
          base_rev: null, payload: { id, name_norm: "noodles", status: "eats", note: null, rev: 1 },
          client_ts: new Date(clock).toISOString() }, clock);
      }
      return hash;
    });
    await mark("avoid", { supabase: { rpc } as never, acknowledge: true });
    expect(await queued()).toEqual(["eats", "avoid"]);
    expect(rpc).not.toHaveBeenCalled();
    expect(phone()).toBe("avoid");
  });
});

describe("an outbox that cannot be read once the mark is in it", () => {
  let broken = false;
  beforeEach(() => {
    broken = false;
    const getAll = IDBIndex.prototype.getAll;
    vi.spyOn(IDBIndex.prototype, "getAll").mockImplementation(function (this: IDBIndex, ...args) {
      if (broken) throw new DOMException("gone", "UnknownError");
      return getAll.apply(this, args);
    });
  });

  it("keeps the Avoid on the phone and in the queue, and sends nothing past the queue", async () => {
    const rpc = vi.fn(async () => ({ data: { rev: 20, status: "avoid", updated: 1, truncated: false }, error: null }));
    // The id is worked out after the first read of the queue and before the mark goes into it.
    const digest = webcrypto.subtle.digest.bind(webcrypto.subtle);
    vi.spyOn(webcrypto.subtle, "digest").mockImplementation((algorithm, data) => {
      broken = true;
      return digest(algorithm, data);
    });
    await expect(mark("avoid", { supabase: { rpc } as never, acknowledge: true })).resolves.toBeNull();
    broken = false;
    expect(rpc).not.toHaveBeenCalled();
    expect(phone()).toBe("avoid");
    expect(await queued()).toEqual(["avoid"]);
  });

  it("is no failure after the server's direct answer either", async () => {
    const rpc = vi.fn(async () => {
      broken = true;
      return { data: { rev: 20, status: "avoid", updated: 1, truncated: false }, error: null };
    });
    await expect(mark("avoid", { supabase: { rpc } as never, acknowledge: true })).resolves.toBeNull();
    broken = false;
    expect(rpc).toHaveBeenCalledOnce();
    expect(phone()).toBe("avoid");
    expect(await queued()).toEqual(["avoid"]);
  });
});

describe("the phone holds the newest mark still queued", () => {
  it("after a restart, over a server revision cached for the older mark", async () => {
    await mark("eats");
    await mark("avoid");
    // Another tab's late answer for the Favored mark: the server wrote it at 9.
    store({ status: "eats", note: null, rev: 9, sentRev: 1 });
    __resetFoodMembershipState(); __resetStoreCache();
    expect(await restoreQueuedMemberships(h)).toBe(1);
    expect(phone()).toBe("avoid");
    expect(await restoreQueuedMemberships(h)).toBe(0);
  });

  it("with full storage too, and a second look changes nothing", async () => {
    store({ status: "eats", note: null, rev: 9 });
    full = true;
    await mark("avoid");
    __resetFoodMembershipState(); __resetStoreCache();
    expect(phone()).toBe("eats");
    expect(await restoreQueuedMemberships(h)).toBe(1);
    expect(phone()).toBe("avoid");
    expect(await restoreQueuedMemberships(h)).toBe(0);
  });

  it("by queue order, not by the revision each tab asked for", async () => {
    store({ status: null, note: null, rev: 6 });
    await mark("eats"); // asks for 7
    __resetFoodMembershipState();
    store({ status: null, note: null, rev: 1 });
    // The other tab had not read revision 6 yet. Its Avoid is queued later, whatever it asks for.
    const { appendOp } = await import("@/lib/sync/idb");
    const [first] = await allOps(h);
    await appendOp(h, { op_id: webcrypto.randomUUID(), entity: "food_membership", entity_id: first.entity_id,
      kind: "update", base_rev: null, payload: { ...first.payload, status: "avoid", rev: 2 },
      client_ts: new Date(clock).toISOString() }, clock);
    store({ status: "eats", note: null, rev: 7 });
    expect(await restoreQueuedMemberships(h)).toBe(1);
    expect(phone()).toBe("avoid");
    expect(await restoreQueuedMemberships(h)).toBe(0);
  });

  it("when the late answer lands between the tap and its cache write", async () => {
    await mark("eats");
    const add = IDBObjectStore.prototype.put;
    let raced = false;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function put(this: IDBObjectStore, ...args) {
      const value = args[0] as { payload?: { status?: unknown } } | undefined;
      if (!raced && value?.payload?.status === "avoid") {
        raced = true;
        store({ status: "eats", note: null, rev: 9, sentRev: 1 });
      }
      return add.apply(this, args as never);
    });
    await mark("avoid");
    expect(raced).toBe(true);
    expect(phone()).toBe("avoid");
  });

  it("over the copy in memory: an answer for the older mark does not stand in for a later mark", async () => {
    await mark("eats");
    full = true;
    await mark("avoid");
    full = false;
    store({ status: "eats", note: null, rev: 9, sentRev: 1 });
    expect(phone()).toBe("avoid");
  });

  it("while the older mark's own answer arrives in the drain", async () => {
    const server = fakeServer();
    await mark("eats");
    let tapped = false;
    await drain(async (ops) => {
      const answer = await server.push(ops);
      if (!tapped) {
        tapped = true;
        await mark("avoid");
        // The cache still shows the older mark (this tab has not seen the other tab's tap).
        store({ status: "eats", note: null, rev: 1 });
      }
      return answer;
    });
    await restoreQueuedMemberships(h);
    expect(phone()).toBe("avoid");
    expect(await queued()).toEqual(["avoid"]);
    clock += MINUTE;
    await drain(server.push);
    expect(server.status).toBe("avoid");
    expect(phone()).toBe("avoid");
  });

  it("and its own answer still settles it at the server's revision", async () => {
    store({ status: "eats", note: null, rev: 9, sentRev: 1 });
    await mark("avoid");
    const [op] = await allOps(h);
    expect(acknowledgeFoodMembership(h, "Noodles", "avoid", Number(op.payload.rev), 30)).toBe(true);
    expect(readFoodMembership(h.userId, "noodles")).toMatchObject({ status: "avoid", rev: 30 });
  });
});
