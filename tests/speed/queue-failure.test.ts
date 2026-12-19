/** Post-POST outbox failures, catch-up re-POSTs, crash recovery, and delete durability under blocked IDB. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitLogEntry, forgetLoggedEntry, logEntryStates, outcomeFor, pendingEntryIds } from "@/lib/log-commit-client";
import {
  confirmEntry, markDeleted, markDurable, markInFlight, markNeedsReconcile, MAX_ATTEMPTS, readPending,
} from "@/lib/log/pending";
import { retryPendingReconciles } from "@/lib/log/reconcile";
import { getDay, upsertExtra } from "@/lib/store";
import { allOps, putRow } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";
import type { AccountHandle } from "@/lib/device/account";
import {
  ALT_ID, DATE, DAY_MS, ENTRY, ENTRY_ID, OK, OPTIMISTIC as optimistic, REQ, SERVER_ROW,
  downFetch, hangingFetch, jsonFetch, makeItem,
} from "./_fixtures";
import { opsFor, resetSpeedEnv } from "./_harness";

let h: AccountHandle;
let goodWrites = 0;
let outboxReadable = true;
let refuseWrites = 0;
let readsBlocked = false;
let reads = 0;
let serverAnswer: () => Promise<Record<string, unknown> | null> = async () => null;

vi.mock("@/lib/sync/outbox", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sync/outbox")>();
  return { ...actual, enqueue: async (...a: Parameters<typeof actual.enqueue>) => {
    if (goodWrites <= 0) throw new Error("the database is blocked");
    goodWrites -= 1; return actual.enqueue(...a);
  } };
});
vi.mock("@/lib/sync/idb", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sync/idb")>();
  return {
    ...actual,
    allOps: async (...a: Parameters<typeof actual.allOps>) => {
      if (!outboxReadable || readsBlocked) throw new Error("the database is blocked");
      return actual.allOps(...a);
    },
    getRow: async (...a: Parameters<typeof actual.getRow>) => {
      if (readsBlocked) throw new Error("the database is blocked");
      return actual.getRow(...a);
    },
    openAccountDb: async (...a: Parameters<typeof actual.openAccountDb>) => {
      const db = await actual.openAccountDb(...a);
      return new Proxy(db as object, { get(t, p, r) {
        if (p === "get" && readsBlocked) return async () => { throw new Error("the database is blocked"); };
        if (p === "put") return async (...args: unknown[]) => {
          if (refuseWrites > 0) { refuseWrites -= 1; throw new Error("the database is blocked"); }
          return (Reflect.get(t, p, r) as (...x: unknown[]) => unknown).apply(t, args);
        };
        const v = Reflect.get(t, p, r);
        return typeof v === "function" ? v.bind(t) : v;
      } }) as typeof db;
    },
  };
});
vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) },
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => { reads += 1; return { data: await serverAnswer(), error: null }; },
    }) }) }),
  }),
}));

const extras = () => getDay(DATE)?.extras ?? [];
const unsentRecord = () => { goodWrites = 0; return commitLogEntry(REQ, { fetchImpl: downFetch(), optimistic }); };
const seedRecord = async (opts: { durable?: boolean; req?: typeof REQ; card?: LoggedFood; reconcile?: boolean } = {}) => {
  await markInFlight(h, ENTRY_ID, h.userId, {
    ...(opts.req ? { request: opts.req, baseRev: 0 } : {}), ...(opts.card ? { card: opts.card } : {}),
  });
  if (opts.durable !== undefined) await markDurable(h, ENTRY_ID, opts.durable);
  if (opts.reconcile) await markNeedsReconcile(h, ENTRY_ID, h.userId);
};
const retryWith = async (mode: "ok" | "down", nowOffset = 0) => {
  const posts = mode === "ok" ? jsonFetch(200, OK) : downFetch();
  vi.stubGlobal("fetch", posts);
  await retryPendingReconciles(h, nowOffset ? () => Date.now() + nowOffset : undefined);
  return posts;
};

beforeEach(async () => {
  h = await resetSpeedEnv({ flush: 20, resetCommits: true, muteWarn: true });
  reads = 0; outboxReadable = true; refuseWrites = 0; readsBlocked = false; serverAnswer = async () => null;
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("an outbox write that fails after the POST", () => {
  it("keeps the card, the record and the op already queued", async () => {
    goodWrites = 1;
    const res = await commitLogEntry(REQ, { fetchImpl: jsonFetch(503, { error: "down" }), optimistic });
    expect(await opsFor(h)).toHaveLength(1);
    expect(res).toEqual({ status: "queued" });
    expect(outcomeFor(res).keep).toBe(true);
    expect(extras()).toHaveLength(1);
    expect(await readPending(h)).toHaveLength(1);
  });
  it("keeps the durable=false flag through a window before the POST", async () => {
    await seedRecord({ req: REQ, durable: false });
    await markInFlight(h, ENTRY_ID, h.userId, { request: REQ, baseRev: 0 });
    expect((await readPending(h))[0].durable).toBe(false);
  });
  it("keeps card and in_flight record when nothing could be queued", async () => {
    const res = await unsentRecord();
    expect(await opsFor(h)).toHaveLength(0);
    expect(outcomeFor(res)).toEqual({ keep: true, message: "Logged. It will catch up when you are back online." });
    expect(extras()).toHaveLength(1);
    expect((await readPending(h))[0]).toMatchObject({ state: "in_flight", durable: false });
  });
});

describe("the catch-up for a write no outbox holds", () => {
  it("re-sends an unsent record rather than reading the server about it", async () => {
    await unsentRecord();
    expect((await readPending(h))[0].durable).toBe(false);
    goodWrites = 5;
    expect(await retryWith("ok")).toHaveBeenCalledTimes(1);
    expect(await readPending(h)).toHaveLength(0);
  });
  it("still reads a record whose queue write landed", async () => {
    await seedRecord({ req: REQ, durable: true, reconcile: true });
    expect(await retryWith("ok")).not.toHaveBeenCalled();
    expect(reads).toBe(1);
    const held = (await readPending(h))[0];
    expect(held.state).toBe("needs_reconcile");
    expect(held.request).toBeTruthy();
  });
  it("gives up at the cap instead of posting for ever", async () => {
    goodWrites = 0;
    const down = downFetch();
    await commitLogEntry(REQ, { fetchImpl: down, optimistic });
    expect(down).toHaveBeenCalledTimes(1);
    const posts = downFetch() as unknown as ReturnType<typeof vi.fn>;
    vi.stubGlobal("fetch", posts);
    for (let i = 0; i < MAX_ATTEMPTS + 5; i += 1) await retryPendingReconciles(h, () => Date.now() + i * 30 * DAY_MS);
    expect(posts.mock.calls.length).toBeLessThanOrEqual(MAX_ATTEMPTS);
    const spent = posts.mock.calls.length;
    await retryPendingReconciles(h, () => Date.now() + 9_999 * DAY_MS);
    expect(posts.mock.calls.length).toBe(spent);
    const states = await logEntryStates();
    expect([...states.unsaved, ...states.lost]).toContain(ENTRY_ID);
    expect(states.pending).not.toContain(ENTRY_ID);
  });
  it.each([
    ["missing -> lost", () => null, true],
    ["present -> logged", () => ({ ...SERVER_ROW, rev: 4 }), false],
  ])("handles an unresendable record when server row is %s", async (_l, answer, isLost) => {
    await seedRecord({ durable: false, reconcile: true });
    serverAnswer = async () => answer();
    await retryPendingReconciles(h);
    const states = await logEntryStates();
    if (isLost) { expect(reads).toBe(1); expect(states.lost).toContain(ENTRY_ID); }
    else { expect([...states.lost, ...states.unsaved]).not.toContain(ENTRY_ID); expect(await readPending(h)).toHaveLength(0); }
  });
});

describe("before any re-POST", () => {
  it.each([
    ["server has row", async () => ({ ...SERVER_ROW, rev: 4 }), 0, 0],
    ["confirmed since claim", async () => { await confirmEntry(h, ENTRY_ID); return null; }, 0, null],
    ["server read throws", async () => { throw new Error("offline"); }, 0, 1],
  ])("does not re-post when %s", async (_l, answer, postsCount, expectedAttempts) => {
    await unsentRecord();
    serverAnswer = answer;
    expect(await retryWith("ok")).toHaveBeenCalledTimes(postsCount);
    if (expectedAttempts === 0) expect(await readPending(h)).toHaveLength(0);
    if (expectedAttempts === 1) expect((await readPending(h))[0].attempts).toBe(1);
  });
  it("waits rather than posting while the outbox cannot be read", async () => {
    await unsentRecord();
    outboxReadable = false;
    expect(await retryWith("ok")).not.toHaveBeenCalled();
    expect(await readPending(h)).toHaveLength(1);
    outboxReadable = true;
    expect(await retryWith("ok", DAY_MS)).toHaveBeenCalledTimes(1);
  });
  it("keeps the record durable when markDurable has to retry a write", async () => {
    await seedRecord({ req: REQ });
    refuseWrites = 1;
    await markDurable(h, ENTRY_ID, true);
    expect((await readPending(h))[0].durable).toBe(true);
  });
});

describe("a commit the app never finished", () => {
  it("sends and draws a record left with no card and no write behind it", async () => {
    await seedRecord({ req: REQ });
    expect((await readPending(h))[0].durable).toBe(false);
    expect(extras()).toHaveLength(0);
    goodWrites = 5;
    expect(await retryWith("down")).toHaveBeenCalledTimes(1);
    expect(extras().map((e) => e.id)).toEqual([ENTRY_ID]);
    expect(await pendingEntryIds()).toContain(ENTRY_ID);
  });
  it("brings back the saved card, or falls back to request name and note", async () => {
    const meal: LoggedFood = {
      id: ENTRY_ID, foodId: "meal", name: "Chicken and rice", note: "after the gym", portionLabel: "2 items",
      qty: 1, grams: 220, macros: { kcal: 420, protein: 40, carbs: 45, fat: 8 }, at: REQ.eaten_at,
      items: [
        makeItem({ foodId: "catalog:41", name: "Chicken", macros: { kcal: 160, protein: 30, carbs: 0, fat: 4 } }),
        makeItem({ id: ALT_ID, seq: 2, food_ref_id: "local:banana", grams: 120, unit: "portion",
          foodId: "banana", name: "Banana", portionLabel: "1 banana", macros: { kcal: 105, protein: 1, carbs: 27, fat: 0 } }),
      ],
    };
    await seedRecord({ req: REQ, card: meal });
    goodWrites = 5; await retryWith("down");
    expect(extras()[0]).toMatchObject({ name: "Chicken and rice", foodId: "meal", note: "after the gym" });
    expect(extras()[0]?.items?.map((i) => i.name)).toContain("Banana");

    h = await resetSpeedEnv({ flush: 20, resetCommits: true, muteWarn: true });
    await seedRecord({ req: { ...REQ, note: "after the gym", items: [REQ.items[0], { ...REQ.items[0], id: ALT_ID, seq: 2 }] } });
    goodWrites = 5; await retryWith("down");
    expect(extras()[0]).toMatchObject({ name: "Meal · 2 items", foodId: "meal", note: "after the gym" });
  });
  it("sends a record whose card went up but whose write never did", async () => {
    await seedRecord({ req: REQ });
    upsertExtra(DATE, ENTRY);
    goodWrites = 5;
    expect(await retryWith("down")).toHaveBeenCalledTimes(1);
    expect(extras()).toHaveLength(1);
  });
});

describe("deleting when IDB cannot read or enqueue", () => {
  it("keeps the durable tombstone while reads are blocked", async () => {
    goodWrites = 5;
    void commitLogEntry(REQ, { fetchImpl: hangingFetch(), optimistic });
    await vi.waitFor(async () => expect(await readPending(h)).toHaveLength(1));
    readsBlocked = true;
    await forgetLoggedEntry(DATE, ENTRY_ID);
    readsBlocked = false;
    expect((await readPending(h))[0]?.state).toBe("deleted");
    expect(extras()).toHaveLength(0);
  });
  it("keeps the record until the delete is queued, and asks even for unconfirmed tombstones", async () => {
    serverAnswer = async () => ({ id: ENTRY_ID, rev: 6, deleted_at: null });
    await putRow(h, "log_entries", ENTRY_ID, { id: ENTRY_ID, rev: 6, local_date: DATE, items: [] });
    goodWrites = 0;
    await forgetLoggedEntry(DATE, ENTRY_ID);
    expect(await allOps(h)).toHaveLength(0);
    expect((await readPending(h))[0].state).toBe("deleted");
    goodWrites = 5;
    await retryPendingReconciles(h);
    expect((await allOps(h)).map((o) => o.kind)).toEqual(["delete"]);
    expect(await readPending(h)).toHaveLength(0);

    h = await resetSpeedEnv({ flush: 20, resetCommits: true, muteWarn: true });
    goodWrites = 5;
    await markDeleted(h, ENTRY_ID);
    await retryPendingReconciles(h);
    expect(await allOps(h)).toMatchObject([{ kind: "delete", base_rev: 6 }]);
  });
});
