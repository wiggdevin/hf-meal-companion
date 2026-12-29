/** T0 §3 / AC3 — optimistic commit: local write first, reconcile or roll back, durable retry/delete. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { localDateFor } from "@/lib/log/contract";
import { saveExtraNote } from "@/lib/log-note-client";
import {
  commitLogEntry, committedEntry, forgetLoggedEntry, LOG_QUEUED_EVENT, logEntryStates,
  outcomeFor, pendingEntryIds, reconcileEntry, retryPendingReconciles, retryUnsavedCommit,
} from "@/lib/log-commit-client";
import { getDay, upsertExtra } from "@/lib/store";
import { allOps, deleteOp, getRow, putRow } from "@/lib/sync/idb";
import { drainOutbox, OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import {
  countAttempt, FREE_ATTEMPTS, isDeleted, isInFlight, markDeleted, markInFlight,
  markNeedsReconcile, MAX_ATTEMPTS, MAX_UNCONFIRMED, readPending,
} from "@/lib/log/pending";
import { reconcileFromServer } from "@/lib/log/reconcile";
import { HOLD_BUDGET_MS, isCommitting, resetLiveCommits } from "@/lib/log/live-commits";
import type { LoggedFood } from "@/lib/types";
import { entryMacros, snapshotMacros } from "@/lib/resolve";
import { commitNutritionUnchecked } from "@/lib/nutrition-display";
import type { AccountHandle } from "@/lib/device/account";
import {
  ALT_ID, DATE, DAY_MS, DELETED_AT, ENTRY, ENTRY_ID, ITEM_ID, OK, OPTIMISTIC as optimistic, REF_ID, REQ,
  SERVER_ROW, downFetch, hangingFetch, heldFetch, jsonFetch, jsonRes, makeItem, serverItem, unreadableFetch,
} from "./_fixtures";
import { makePush, makeWindowBus, opsFor, resetSpeedEnv } from "./_harness";

let h: AccountHandle;
let serverRead: Record<string, unknown> | null = null;
let readRow: (() => Promise<Record<string, unknown> | null>) | null = null;
let signedInAs: string | null = "user-a";
let reads = 0;
let warnSpy: ReturnType<typeof vi.spyOn>;

const readsServerRow = (row: Record<string, unknown> | null) => { serverRead = row; readRow = null; };
const reader = (fn: () => Promise<Record<string, unknown> | null>) => { readRow = fn; };
const signIn = (userId: string | null) => { signedInAs = userId; };
const { bus, memory, fakeWindow } = makeWindowBus();

vi.mock("@/lib/supabase/client", () => ({
  browserClient: () => ({
    auth: { getClaims: async () => ({ data: signedInAs === null ? null : { claims: { sub: signedInAs } } }) },
    from: () => ({ select: () => ({ eq: () => ({
      maybeSingle: async () => { reads += 1; return { data: readRow === null ? serverRead : await readRow(), error: null }; },
    }) }) }),
  }),
}));

const entryRow = async () => await getRow(h, "log_entries", ENTRY_ID) as Record<string, unknown> | undefined;
const rowRev = async () => (await entryRow())?.rev ?? null;
const ops = () => opsFor(h);
const opKinds = async () => (await ops()).map((o) => o.kind);
const extras = () => getDay(DATE)?.extras ?? [];
const forget = () => forgetLoggedEntry(DATE, ENTRY_ID);
const expectPending = async (on: boolean) => expect((await pendingEntryIds()).has(ENTRY_ID)).toBe(on);
const expectOps = async (n: number) => expect(await ops()).toHaveLength(n);
const expectExtras = (n: number) => expect(extras()).toHaveLength(n);
const expectNoRead = async (fn: () => Promise<unknown>) => { const before = reads; await fn(); expect(reads).toBe(before); };
const retryWith = async (row: Record<string, unknown> | null) => { readsServerRow(row); await retryPendingReconciles(h); };
const expectNoFurtherReads = async () => {
  await expectNoRead(async () => { await retryPendingReconciles(h); await retryPendingReconciles(h); });
};
const TOMBSTONE = { ...SERVER_ROW, deleted_at: DELETED_AT };
const INVALID = { status: "invalid", issues: [] };
const post = (status: number, body: unknown, opts: { req?: typeof REQ; entry?: LoggedFood | null } = {}) =>
  commitLogEntry(opts.req ?? REQ, {
    fetchImpl: jsonFetch(status, body),
    ...(opts.entry === null ? {} : { optimistic: opts.entry ? { date: DATE, entry: opts.entry } : optimistic }),
  });
const commitOk = (row: Record<string, unknown> | null = SERVER_ROW, body: unknown = OK, entry?: LoggedFood) => {
  readsServerRow(row);
  return post(200, body, entry ? { entry } : {});
};
const commitDown = () => commitLogEntry(REQ, { fetchImpl: downFetch(), optimistic });
const startHanging = async (waitFor: "inFlight" | "row" | "op" = "inFlight", req = REQ) => {
  void commitLogEntry(req, { fetchImpl: hangingFetch(), optimistic });
  await vi.waitFor(async () => {
    if (waitFor === "inFlight") expect(await isInFlight(h, req.entry_id)).toBe(true);
    else if (waitFor === "row") expect(await getRow(h, "log_entries", req.entry_id)).toBeDefined();
    else expect((await allOps(h)).length).toBe(1);
  });
};
const seedOrphan = async () => {
  await startHanging();
  for (const op of await allOps(h)) await deleteOp(h, op.op_id);
  resetLiveCommits();
};
const reloadApp = async () => { vi.resetModules(); return (await import("@/tests/helpers/account")).resetTestAccount(); };
const exhaustRetries = async () => {
  for (let i = 0; i < MAX_ATTEMPTS * 2; i += 1) await retryPendingReconciles(h, () => Date.now() + i * DAY_MS);
};
const conflictEntity = (rev: number) => ({
  id: ENTRY_ID, rev, note: "other device",
  items: [{ id: ITEM_ID, grams: 175, snapshot: { energy_kcal: { amount: 200 } } }],
});
const cardWithItem = (over: Partial<LoggedFood> = {}): LoggedFood => ({ ...ENTRY, items: [makeItem()], ...over });
const mixedCard = (items: NonNullable<LoggedFood["items"]>): LoggedFood => ({
  ...ENTRY, rev: 5, macros: { kcal: 260, protein: 12, carbs: 30, fat: 6 }, items,
});
const BASE_MIXED = [
  makeItem({ foodId: "catalog:41", macros: { kcal: 160, protein: 3, carbs: 30, fat: 1 } }),
  makeItem({ id: ALT_ID, seq: 2, food_ref_id: "local:chicken", grams: 90, unit: "portion",
    foodId: "chicken", name: "Chicken", portionLabel: "1 portion", macros: { kcal: 100, protein: 9, carbs: 0, fat: 5 } }),
];
const deleteMidPost = async (settle: (d: ReturnType<typeof heldFetch>) => void, opts: { req?: typeof REQ; tab?: boolean } = {}) => {
  const d = heldFetch();
  const commit = commitLogEntry(opts.req ?? REQ, { fetchImpl: d.fetchImpl, optimistic });
  await d.called();
  if (opts.tab) await markDeleted(h, ENTRY_ID); else await forget();
  settle(d);
  return commit;
};
const seedUnconfirmed = async (prefix: string, count: number, cap = false) => {
  const ids = Array.from({ length: count }, (_, i) => `${prefix}-0000-4000-8000-${String(i).padStart(12, "0")}`);
  for (const id of ids) {
    await markInFlight(h, id, "user-a", { request: { ...REQ, entry_id: id }, baseRev: 0 });
    await markNeedsReconcile(h, id, "user-a");
    if (cap) for (let i = 0; i < MAX_ATTEMPTS; i += 1) await countAttempt(h, id, Date.now() + i * DAY_MS);
  }
  return ids;
};

beforeEach(async () => {
  h = await resetSpeedEnv({ flush: 5, resetCommits: true });
  signIn("user-a"); reads = 0;
  (globalThis as { window?: unknown }).window = fakeWindow;
  memory.clear(); readsServerRow(null);
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("the local write comes first, reply reconciles, and server-down queues once", () => {
  it("puts card on Today, mirrors into IDB with items, and emits LOG_QUEUED_EVENT", async () => {
    const seen: string[] = [];
    const listener = () => seen.push("queued");
    bus.addEventListener(LOG_QUEUED_EVENT, listener);
    await startHanging("row");
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    bus.removeEventListener(LOG_QUEUED_EVENT, listener);
    expect(extras()).toHaveLength(1);
    expect(extras()[0].id).toBe(ENTRY_ID);
    await expectPending(true);
    const row = await entryRow();
    expect(row?.method).toBe("search");
    expect((row?.items as { confidence: number }[])[0].confidence).toBe(0.4);
  });
  it("clears pending on 200, applies off-plan flags, and removes card on 422", async () => {
    await post(200, { ...OK, flagged: [{ path: "items.0", message: "blocked:allergen:gluten" }] });
    expect(extras()).toHaveLength(1);
    expect(extras()[0].flags).toEqual(["gluten"]);
    await expectPending(false);
    expect(await post(422, INVALID)).toMatchObject({ status: "invalid" });
    expectExtras(0); await expectPending(false);
  });
  it("keeps card/pending on network error and clears op with no duplicate card on retry", async () => {
    expect(await commitDown()).toEqual({ status: "queued" });
    expectExtras(1); await expectPending(true);
    await post(200, OK);
    expectExtras(1); await expectOps(0);
  });
});

describe("with no card to show — the mirror and the mark still come first", () => {
  it("marks pending and mirrors request row (rev: null) before the POST", async () => {
    let pending: Set<string> | null = null;
    let during: unknown = null;
    await commitLogEntry(REQ, { fetchImpl: vi.fn(async () => {
      pending = await pendingEntryIds(); during = await getRow(h, "log_entries", ENTRY_ID); return jsonRes(OK);
    }) as never });
    expect(pending!).toContain(ENTRY_ID);
    expect(during).toMatchObject({ id: ENTRY_ID, slot: "meal-2", method: "search", rev: null });
    expect((during as { items: { id: string }[] }).items[0].id).toBe(ITEM_ID);
  });
  it("clears mark and reconciles rev, totals and flagged on 2xx", async () => {
    const body = { ...OK, rev: 4, flagged: [{ path: "items.0", message: "blocked:allergen:gluten" }] };
    await post(200, body, { entry: null });
    await expectPending(false);
    expect(await entryRow()).toMatchObject({ rev: 4, totals: OK.totals, flagged: body.flagged });
  });
  it("keeps mark and 1 op on 503 and clears both on drain", async () => {
    expect(await post(503, { error: "down" }, { entry: null })).toEqual({ status: "queued" });
    await expectPending(true); await expectOps(1);
    readsServerRow(SERVER_ROW); await drainOutbox(h, makePush("applied", { rev: 1 }));
    await expectOps(0); await expectPending(false);
  });
  it("removes created row on 422, leaves pre-existing row untouched on 410", async () => {
    await post(422, INVALID, { entry: null });
    await expect(getRow(h, "log_entries", ENTRY_ID)).resolves.toBeUndefined();
    await expectPending(false);
    const existing = { id: ENTRY_ID, rev: 3, slot: "meal-1", items: [] };
    await putRow(h, "log_entries", ENTRY_ID, existing);
    await post(410, { status: "gone" }, { req: { ...REQ, base_rev: 3 }, entry: null });
    await expect(getRow(h, "log_entries", ENTRY_ID)).resolves.toEqual(existing);
  });
});

describe("2xx invariants, outbox dedup, refusals, committedEntry, and commitDraft", () => {
  it.each([
    ["no items (with server row)", { status: "ok", rev: 1, totals: {}, flagged: [] }, SERVER_ROW, false, null],
    ["no items (no server row)", { status: "ok", rev: 1, totals: {} }, null, true, null],
    ["empty body", {}, SERVER_ROW, false, true],
    ["rev with no items", { status: "ok", rev: 1 }, null, true, true],
    ["throwing card reconcile", { ...OK, flagged: "gluten" }, null, false, true],
  ] as const)("never queues or drops row on 2xx with %s", async (_l, body, row, stayPending, keepCard) => {
    readsServerRow(row);
    const res = await post(200, body, keepCard === null ? { entry: null } : {});
    if (keepCard !== null) { expectExtras(1); await expect(getRow(h, "log_entries", ENTRY_ID)).resolves.toBeTruthy(); }
    else expect(res.status).toBe("ok");
    expect(await allOps(h)).toHaveLength(0);
    if (stayPending) expect(await rowRev()).toBeNull();
    await expectPending(stayPending);
  });
  it("keeps one op across repeated 503/429s and drops it on a subsequent 200", async () => {
    await post(429, { error: "slow down" }, { entry: null }); await expectOps(1);
    await post(503, { error: "down" }, { entry: null }); await expectOps(1);
    await post(200, OK); await expectOps(0); await expectPending(false);
    const pushed: { op_id: string }[] = [];
    await drainOutbox(h, makePush("applied", { rev: 1, seen: pushed }));
    expect(pushed).toHaveLength(0);
  });
  it("keeps card on conflict (rev 9) and removes it on invalid", async () => {
    await post(409, { status: "conflict", current_rev: 9, entity: conflictEntity(9) }, { req: { ...REQ, base_rev: 1 } });
    expectExtras(1); expect(await rowRev()).toBe(9);
    await post(422, INVALID); expectExtras(0);
  });
  it("committedEntry returns reconciled flags/grams or falls back when absent", async () => {
    await post(200, { ...OK, flagged: [{ path: "items.0", message: "blocked:allergen:gluten" }] });
    expect(committedEntry(DATE, ENTRY)).toMatchObject({ id: ENTRY_ID, flags: ["gluten"] });
    const card = cardWithItem({ items: [makeItem({ grams: 90, portionLabel: "90 g" })] });
    await post(200, { ...OK, items: [{ id: ITEM_ID, grams: 100, snapshot: {} }] }, { entry: card });
    expect(committedEntry(DATE, card).items?.[0].grams).toBe(100);
    expect(committedEntry("2026-12-25", ENTRY)).toBe(ENTRY);
  });
  it("commitDraft puts a card on Today before the server answers", async () => {
    const { commitDraft } = await import("@/lib/capture-client");
    const draft = {
      draftId: "3b1f0c62-3d2c-4a52-9a1e-0c2f5d8a7b10", method: "photo" as const, notes: [], spend: { usedToday: 1, softCap: 30 },
      items: [{ seq: 1, label: "Rice", foodRefId: REF_ID, catalogFoodRevisionId: 910, grams: 100, qty: 1,
        unit: "g", portionId: null, confidence: 0.9, policy: { verdict: "allowed" as const }, alternatives: [], autoResolved: true }],
    };
    const at = new Date(REQ.eaten_at);
    void commitDraft(draft, {}, { entryId: ENTRY_ID, eatenAt: at, tz: "UTC", slot: "meal-2", fetchImpl: hangingFetch() });
    const date = localDateFor(at.toISOString(), "UTC")!;
    await vi.waitFor(() => expect(getDay(date)?.extras).toHaveLength(1));
    expect(getDay(date)?.extras?.[0]).toMatchObject({ id: ENTRY_ID, name: "Rice" });
    await expectPending(true);
  });
});

describe("when the mirror cannot be read before the write", () => {
  const withBlocked = async (fn: () => Promise<void>) => {
    const spy = vi.spyOn(await import("@/lib/sync/idb"), "getRow").mockRejectedValueOnce(new Error("blocked"));
    try { await fn(); } finally { spy.mockRestore(); }
  };
  it("leaves existing row on refusal, removes card without row, and still posts/reconciles on 2xx", async () => {
    await putRow(h, "log_entries", ENTRY_ID, { id: ENTRY_ID, rev: 3, slot: "meal-1", method: "search", items: [] });
    await withBlocked(() => post(422, INVALID, { entry: null }).then(() => undefined));
    expect(await rowRev()).toBe(3);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await withBlocked(async () => { expect(outcomeFor(await post(422, INVALID)).keep).toBe(false); });
    expectExtras(0);
    const fetchImpl = jsonFetch(200, { ...OK, rev: 4 });
    await withBlocked(() => commitLogEntry(REQ, { fetchImpl }).then(() => undefined));
    expect(fetchImpl).toHaveBeenCalled(); await expectPending(false); expect(await rowRev()).toBe(4);
  });
  it("keeps the card when a later attempt's row is the one in the mirror", async () => {
    const [d1, d2] = [heldFetch(), heldFetch()];
    const first = commitLogEntry(REQ, { fetchImpl: d1.fetchImpl, optimistic });
    await d1.called(); resetLiveCommits();
    void commitLogEntry(REQ, { fetchImpl: d2.fetchImpl, optimistic });
    await d2.called(); d1.resolve(jsonRes(INVALID, 422));
    await first; expectExtras(1);
  });
});

describe("what the mirror takes from a 2xx", () => {
  it("strips _ keys from acknowledged row and subsequent note-edit payload", async () => {
    await commitOk(null, { ...OK, rev: 12 });
    expect(Object.keys((await entryRow())!).filter((k) => k.startsWith("_"))).toEqual([]);
    upsertExtra(DATE, cardWithItem());
    await saveExtraNote(DATE, ENTRY_ID, "with butter");
    expect(Object.keys((await ops())[0].payload).filter((k) => k.startsWith("_"))).toEqual([]);
  });
  it("stores whole server items verbatim (including changed ref or unfamiliar id)", async () => {
    const theirs = { ...serverItem(), food_ref_id: "77777777-7777-4777-8777-777777777777" };
    await post(200, { ...OK, rev: 12, items: [theirs] }, { entry: null });
    expect(await entryRow()).toMatchObject({ rev: 12, items: [theirs] });
    const other = serverItem("99999999-9999-4999-8999-999999999999", 400);
    await post(200, { ...OK, rev: 12, items: [other] }, { entry: null });
    expect(await entryRow()).toMatchObject({ rev: 12, items: [{ id: other.id }] });
  });
  it("refuses a revision over thin items or absent items", async () => {
    await post(200, { ...OK, rev: 12, items: [{ id: ITEM_ID, grams: 100, snapshot: {} }] }, { entry: null });
    const row = (await entryRow())!;
    expect(row.rev).toBeNull();
    expect((row.items as { id: string; food_ref_id?: string }[])[0].id).toBe(ITEM_ID);
    expect((row.items as { food_ref_id?: string }[])[0].food_ref_id).toBeDefined();
    await post(200, { status: "ok", rev: 7 }, { entry: null });
    expect(await entryRow()).toMatchObject({ rev: null, items: [{ id: ITEM_ID }] });
  });
});

describe("killed mid-flight", () => {
  it("holds drain off a hanging POST, queues before POST, clears on 200, keeps on network error", async () => {
    await startHanging("row"); await expectOps(1);
    const pushed: { op_id: string }[] = [];
    readsServerRow(SERVER_ROW);
    await drainOutbox(h, makePush("applied", { rev: 1, seen: pushed }), () => Date.now() + 120_000);
    expect(pushed).toHaveLength(0); await expectOps(1);
    resetLiveCommits();
    let atPost = 0;
    await commitLogEntry(REQ, { fetchImpl: vi.fn(async () => { atPost = (await ops()).length; return jsonRes(OK); }) as never });
    expect(atPost).toBe(1); await expectOps(0);
    expect(await commitDown()).toEqual({ status: "queued" }); await expectOps(1);
  });
  it("has the durable record down before it paints the card", async () => {
    const store = await import("@/lib/store");
    const real = store.upsertExtra;
    let atPaint: Promise<unknown[]> | null = null;
    const spy = vi.spyOn(store, "upsertExtra").mockImplementation((d, e) => { atPaint ??= readPending(h); return real(d, e); });
    await post(503, { error: "down" }); spy.mockRestore();
    expect(await (atPaint as unknown as Promise<unknown[]>)).toHaveLength(1);
    expectExtras(1);
  });
  it("settles a conflicted create from the server rather than merging payload", async () => {
    await commitDown(); await expectOps(1);
    readsServerRow(SERVER_ROW);
    await drainOutbox(h, makePush("conflict", { rev: 6, current: { ...SERVER_ROW } }));
    expect(await entryRow()).toMatchObject({ rev: 6, items: [{ grams: 175 }] });
    await expectOps(0); await expectPending(false);
  });
  it("keeps a note she typed while a later commit settles", async () => {
    await commitOk(); await saveExtraNote(DATE, ENTRY_ID, "after the gym"); await expectOps(1);
    readsServerRow({ ...SERVER_ROW, rev: 7 });
    await post(200, { ...OK, rev: 7 }, { req: { ...REQ, base_rev: 6 } });
    expect(await opKinds()).toEqual(["update"]);
    expect(extras()[0].note).toBe("after the gym");
  });
  it("wakes a drain again once the entry is nobody's to hold", async () => {
    const types: string[] = [];
    const had = "dispatchEvent" in globalThis;
    const orig = (globalThis as { dispatchEvent?: unknown }).dispatchEvent;
    (globalThis as { dispatchEvent?: unknown }).dispatchEvent = (e: Event) => { types.push(e.type); return true; };
    try {
      expect(await post(503, { error: "down" })).toEqual({ status: "queued" });
      const whileHeld = types.filter((t) => t === OUTBOX_QUEUED_EVENT).length;
      await vi.waitFor(() => expect(types.filter((t) => t === OUTBOX_QUEUED_EVENT).length).toBeGreaterThan(whileHeld));
    } finally {
      if (had) (globalThis as { dispatchEvent?: unknown }).dispatchEvent = orig;
      else delete (globalThis as { dispatchEvent?: unknown }).dispatchEvent;
    }
    expect(await isCommitting(ENTRY_ID)).toBe(false);
    const push = vi.fn(makePush("applied"));
    await drainOutbox(h, push); expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("a final answer drops the queued op", () => {
  it.each([
    ["conflict", 409, { status: "conflict", current_rev: 9, entity: { id: ENTRY_ID, rev: 9, items: [] } }],
    ["invalid", 422, INVALID], ["gone", 410, { status: "gone" }],
    ["deleted", 409, { status: "deleted", deleted_at: DELETED_AT }],
    ["stale_revision", 409, { status: "stale_revision", food_ref_id: REF_ID, revision_id: 7 }],
  ] as const)("drops it after a timeout answered %s", async (name, status, body) => {
    await commitDown(); await expectOps(1); await post(status, body); await expectOps(0);
    await expectPending(name === "conflict");
  });
  it("keeps it for a transient 503", async () => { await post(503, { error: "down" }); await expectOps(1); });
});

describe("verdict agreement between settle and the sheet", () => {
  it.each([
    [{ status: "accepted" } as const, { keep: true, message: "Logged. The details will catch up in a moment." }],
    [{ status: "conflict", current_rev: 9, entity: {} } as const,
      { keep: true, message: "Logged. Another device had already changed this one." }],
    [{ status: "invalid", issues: [] } as const, { keep: false, message: "That food could not be logged as sent." }],
  ])("outcomeFor(%o)", (res, expected) => { expect(outcomeFor(res as never)).toEqual(expected); });
  it("handles gone, unreadable 200/HTML 422, empty 409, 200 invalid, and 429 consistently", async () => {
    expect(outcomeFor({ status: "gone" }).keep).toBe(false);
    const txt200 = vi.fn(async () => new Response("not json", { status: 200, headers: { "content-type": "text/plain" } })) as never;
    // A page that is not the server's answer keeps the request for another try (LOG-W3).
    expect((await commitLogEntry(REQ, { fetchImpl: txt200, optimistic })).status).toBe("queued");
    expectExtras(1);
    const html422 = vi.fn(async () => new Response("<html>err</html>", {
      status: 422, headers: { "content-type": "text/html" },
    })) as never;
    expect(outcomeFor(await commitLogEntry(REQ, { fetchImpl: html422, optimistic }))).toEqual({
      keep: true, message: "Still saving. It will settle on the next sync.",
    });
    expectExtras(1); await expect(getRow(h, "log_entries", ENTRY_ID)).resolves.toBeDefined(); await expectPending(true);
    expect(outcomeFor(await post(409, {})).keep).toBe(false); expectExtras(0);
    expect(outcomeFor(await commitOk(SERVER_ROW, INVALID)).keep).toBe(true);
    expectExtras(1); expect(await allOps(h)).toHaveLength(0); await expectPending(false);
    expect(await post(429, {})).toEqual({ status: "queued" }); expectExtras(1);
  });
  it("leaves a conflict entity's rev/note/items, or refuses when entity missing or removeExtra throws", async () => {
    const req = { ...REQ, base_rev: 1 };
    const card = cardWithItem({ items: [makeItem({ grams: 90, portionLabel: "90 g" })] });
    await post(409, { status: "conflict", current_rev: 4, entity: conflictEntity(4) }, { req, entry: card });
    expect(extras()[0]).toMatchObject({ rev: 4, note: "other device", items: [{ grams: 175 }] });
    readsServerRow(null);
    await post(409, { status: "conflict", current_rev: 4, entity: { id: ENTRY_ID, rev: 4, items: [] } }, { req });
    expectExtras(1); await expectPending(true);
    expect(outcomeFor(await post(409, { status: "conflict", current_rev: 4 }, { req })).keep).toBe(false); expectExtras(0);
    const spy = vi.spyOn(await import("@/lib/store"), "removeExtra").mockImplementation(() => { throw new Error("gone"); });
    expect(outcomeFor(await post(409, { status: "conflict", current_rev: 4 }, { req })).keep).toBe(false);
    spy.mockRestore();
  });
});

describe("the drain settles a log entry from the server, never from the request", () => {
  it("leaves a settled row alone, settles duplicate with row, leaves rev null/pending without row, updates card", async () => {
    await commitOk(); await post(503, {}); await drainOutbox(h, makePush("applied"));
    expect(await entryRow()).toMatchObject({ rev: 6, items: [{ grams: 175 }] });
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await commitDown(); expect(await rowRev()).toBeNull();
    readsServerRow(null); await drainOutbox(h, makePush("duplicate"));
    expect(await rowRev()).toBeNull(); await expectPending(true);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    const entry = { ...ENTRY, items: [{ id: ITEM_ID, name: "Rice", grams: 100, macros: ENTRY.macros }] as LoggedFood["items"] };
    await commitLogEntry(REQ, { fetchImpl: downFetch(), optimistic: { date: DATE, entry } });
    readsServerRow(SERVER_ROW); await drainOutbox(h, makePush("duplicate"));
    expect(await rowRev()).toBe(6); await expectPending(false);
    expect(extras()[0]).toMatchObject({ rev: 6, items: [{ grams: 175 }] });
  });
});

describe("the pending mark follows the mirror", () => {
  const okRev7 = () => commitOk(null, { status: "ok", rev: 7 });
  const deleteOffline = async () => {
    await commitOk(); reader(async () => { throw new Error("offline"); }); await forget();
  };

  it("follows read-back completeness, coalescing null snapshot and rejecting thin items", async () => {
    await okRev7(); await expectPending(true);
    await commitOk(SERVER_ROW, { hello: "world" }); expect(await rowRev()).toBe(6); await expectPending(false);
    await commitOk({ ...SERVER_ROW, items: [{ ...SERVER_ROW.items[0], unit: null }] }, { status: "ok", rev: 7 });
    expect(await rowRev()).toBeNull(); await expectPending(true);
    await commitOk({ ...SERVER_ROW, items: [{ ...SERVER_ROW.items[0], snapshot: null }] }, { status: "ok", rev: 7 });
    expect(await entryRow()).toMatchObject({ rev: 6, items: [{ snapshot: {} }] });
  });
  it("promotes orphaned records on reload, respects base_rev, and clears already-settled orphans", async () => {
    await startHanging();
    const freshH = await reloadApp();
    readsServerRow(SERVER_ROW);
    const before = reads;
    await (await import("@/lib/log/reconcile")).retryPendingReconciles(freshH);
    expect(reads).toBeGreaterThan(before);
    expect(await (await import("@/lib/log/today-state")).pendingIds(freshH)).not.toContain(ENTRY_ID);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await putRow(h, "log_entries", ENTRY_ID, { ...SERVER_ROW, rev: 3 });
    await markInFlight(h, ENTRY_ID, h.userId, { request: { ...REQ, base_rev: 3 }, baseRev: 3 });
    await retryWith(null); await expectPending(true);
    expect((await readPending(h))[0].state).toBe("needs_reconcile");
    await commitOk(); await markInFlight(h, ENTRY_ID, "user-a"); resetLiveCommits();
    await expectNoRead(() => retryPendingReconciles(h)); await expectPending(false);
  });
  it("takes base_rev from the request even when the pre-write mirror read fails", async () => {
    await putRow(h, "log_entries", ENTRY_ID, { ...SERVER_ROW, rev: 3 });
    const spy = vi.spyOn(await import("@/lib/sync/idb"), "getRow").mockRejectedValue(new Error("blocked"));
    await startHanging("inFlight", { ...REQ, base_rev: 3 }); spy.mockRestore();
    resetLiveCommits(); for (const op of await allOps(h)) await deleteOp(h, op.op_id);
    await retryWith(null); expect((await readPending(h))[0].state).toBe("needs_reconcile");
  });
  it("persists record across reload and hands killed page's queued op to drain", async () => {
    await okRev7();
    const freshH = await reloadApp();
    const fresh = await import("@/lib/log-commit-client");
    expect(await fresh.pendingEntryIds(freshH)).toContain(ENTRY_ID);
    readsServerRow(SERVER_ROW); await fresh.retryPendingReconciles(freshH);
    expect(await fresh.pendingEntryIds(freshH)).not.toContain(ENTRY_ID); expect(await rowRev()).toBe(6);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await startHanging("op");
    const h2 = await reloadApp();
    readsServerRow(SERVER_ROW); const push = vi.fn(makePush("applied"));
    await (await import("@/lib/sync/outbox")).drainOutbox(h2, push);
    expect(push).toHaveBeenCalledTimes(1); expect(push.mock.calls[0][0]).toHaveLength(1);
    expect(await (await import("@/lib/sync/idb")).allOps(h2)).toHaveLength(0);
  });
  it("holds drain and retry off live commits, ignores foreign records, lets drain run after 503", async () => {
    await startHanging("op");
    const push = vi.fn(makePush("applied"));
    await expectNoRead(() => drainOutbox(h, push)); expect(push).not.toHaveBeenCalled(); await expectOps(1);
    await expectNoRead(() => retryPendingReconciles(h)); expect(await rowRev()).toBeNull();
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await markNeedsReconcile(h, ENTRY_ID, "user-b");
    readsServerRow(SERVER_ROW);
    await expectNoRead(() => retryPendingReconciles(h)); await expectPending(false);
    await post(503, { error: "down" }); readsServerRow(SERVER_ROW);
    await drainOutbox(h, push); expect(push).toHaveBeenCalledTimes(1); await expectOps(0);
  });
  it("keeps trying after lag misses, separates unsaved from stale, and forgets tombstoned/empty deletes", async () => {
    await okRev7(); await retryPendingReconciles(h); await retryPendingReconciles(h); await expectPending(true);
    await retryWith(SERVER_ROW); await expectPending(false); expect(await rowRev()).toBe(6);
    await seedOrphan(); readsServerRow(null); await exhaustRetries();
    const s = await logEntryStates(); expect(s.unsaved).toContain(ENTRY_ID); expect(s.stale).not.toContain(ENTRY_ID);
    await okRev7(); await expectPending(true); readsServerRow(TOMBSTONE); await forget();
    expect(await readPending(h)).toHaveLength(0); expectExtras(0);
    await okRev7(); await forget();
    const rec = (await readPending(h))[0]; expect(rec.state).toBe("deleted"); expect(rec.request).toBeUndefined(); expectExtras(0);
  });
  it.each([
    [409, true, 1, 0, true, "needs_reconcile"],
    [410, false, 0, 0, undefined, undefined],
    [422, true, 1, null, false, undefined],
  ] as const)("handles unreadable %i body cleanly", async (status, keep, cardCount, opsCount, confirmed, state) => {
    const res = await commitLogEntry(REQ, { fetchImpl: unreadableFetch(status), optimistic });
    expect(outcomeFor(res).keep).toBe(keep); expectExtras(cardCount);
    if (opsCount !== null) await expectOps(opsCount);
    if (status === 410) {
      expect(await entryRow()).toBeUndefined();
      const push = vi.fn(makePush("applied")); await drainOutbox(h, push); expect(push).not.toHaveBeenCalled();
      await retryWith(SERVER_ROW); expectExtras(0);
    } else {
      await expect(getRow(h, "log_entries", ENTRY_ID)).resolves.toBeDefined();
      const rec = (await readPending(h))[0]; expect(rec.confirmed).toBe(confirmed);
      if (state) expect(rec.state).toBe(state); else expect(rec.request).toBeTruthy();
    }
  });
  it("ignores local-only foods on delete, drops 503 op on delete, and queues delete for committed entries", async () => {
    const localId = "eeeeeeee-5555-4555-8555-555555555555";
    upsertExtra(DATE, { ...ENTRY, id: localId });
    await expectNoRead(() => forgetLoggedEntry(DATE, localId));
    expectExtras(0); expect(await readPending(h)).toHaveLength(0);
    await post(503, { error: "down" }); await expectOps(1); await forget();
    await expectOps(0); expect(await entryRow()).toBeUndefined(); expectExtras(0);
    await commitOk(); expect(await allOps(h)).toHaveLength(0); await forget();
    expect(await ops()).toMatchObject([{ kind: "delete", base_rev: 6 }]);
  });
  it.each([
    ["200 ok", (d: ReturnType<typeof heldFetch>) => { readsServerRow(SERVER_ROW); d.resolve(jsonRes(OK)); }, ["delete"]],
    ["network error", (d: ReturnType<typeof heldFetch>) => d.reject(new TypeError("Failed to fetch")), []],
    ["503 down", (d: ReturnType<typeof heldFetch>) => d.resolve(jsonRes({ error: "down" }, 503)), []],
    ["409 conflict", (d: ReturnType<typeof heldFetch>) => {
      readsServerRow(SERVER_ROW); d.resolve(jsonRes({ status: "conflict", current_rev: 6, entity: { ...SERVER_ROW } }, 409));
    }, ["delete"]],
    ["other tab markDeleted", (d: ReturnType<typeof heldFetch>) => {
      readsServerRow(SERVER_ROW); d.resolve(jsonRes(OK));
    }, ["delete"]],
  ] as const)("honours a mid-post delete settled by %s", async (label, settle, kinds) => {
    const req = label === "409 conflict" ? { ...REQ, base_rev: 1 } : REQ;
    const res = await deleteMidPost(settle, { req, tab: label === "other tab markDeleted" });
    expectExtras(0); expect(await opKinds()).toEqual(kinds);
    if (label === "200 ok") expect(await entryRow()).toBeUndefined();
    if (label === "503 down") {
      const outcome = outcomeFor(res); if (outcome.keep) upsertExtra(DATE, committedEntry(DATE, ENTRY));
      expect(outcome.keep).toBe(false); expectExtras(0);
    }
  });
  it("honours a delete landing during read-back and unconfirmed mid-post delete", async () => {
    let deleted = false;
    reader(async () => { if (!deleted) { deleted = true; await forget(); } return SERVER_ROW; });
    const res = await post(200, OK);
    expect(res).toEqual({ status: "discarded" }); expect(outcomeFor(res).keep).toBe(false);
    expectExtras(0); expect(await entryRow()).toBeUndefined(); expect(await opKinds()).toEqual(["delete"]);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await deleteMidPost((d) => { readsServerRow(SERVER_ROW); d.reject(new TypeError("Failed to fetch")); });
    expect(await ops()).toMatchObject([{ kind: "delete", base_rev: 6 }]); expect(await readPending(h)).toHaveLength(0);
  });
  it.each([
    ["offline read", async () => { reader(async () => { throw new Error("offline"); }); }],
    ["null read", async () => { readsServerRow(null); }],
  ])("retries a delete it could not aim after %s", async (_l, setupRead) => {
    await commitOk(); await setupRead(); await forget();
    expect(await allOps(h)).toHaveLength(0); expect((await readPending(h))[0].state).toBe("deleted");
    await retryWith(SERVER_ROW);
    expect(await ops()).toMatchObject([{ kind: "delete", base_rev: 6 }]); expect(await readPending(h)).toHaveLength(0);
  });
  it("draws nothing for deleted entries, retires server tombstones, and stops aiming at cap", async () => {
    await deleteOffline(); expect((await readPending(h))[0].state).toBe("deleted");
    const s1 = await logEntryStates();
    expect([...s1.pending, ...s1.stale, ...s1.unsaved, ...s1.lost]).toEqual([]);
    expect([...await pendingEntryIds()]).toEqual([]);
    const before = reads; await exhaustRetries(); expect(reads - before).toBeLessThanOrEqual(MAX_ATTEMPTS);
    await expectNoRead(() => retryPendingReconciles(h, () => Date.now() + 999 * DAY_MS));
    const s2 = await logEntryStates();
    expect([...s2.pending, ...s2.stale, ...s2.unsaved, ...s2.lost]).toEqual([]);
    expect((await readPending(h))[0].state).toBe("deleted"); expect(await isDeleted(h, ENTRY_ID)).toBe(true);
    await commitOk(); readsServerRow(TOMBSTONE); await forget();
    expect(await readPending(h)).toHaveLength(0); await expectOps(0);
  });
  it("re-aims a delete the server refused, and backs off on repeated conflicts", async () => {
    await commitOk(); await forget(); expect(await opKinds()).toEqual(["delete"]);
    await drainOutbox(h, makePush("conflict", { rev: 9 }));
    const first = (await ops())[0];
    expect(first).toMatchObject({ kind: "delete", base_rev: 9 }); expect(await entryRow()).toBeUndefined(); expectExtras(0);
    await drainOutbox(h, makePush("conflict", { rev: 10 }), () => Date.now() + 60_000);
    const second = (await ops())[0];
    expect(second).toMatchObject({ kind: "delete", base_rev: 10 });
    expect(second.error_attempts ?? 0).toBeGreaterThan(first.error_attempts ?? 0);
    expect(second.next_attempt_at).toBeGreaterThan(Date.now());
  });
  it("refuses retry when deleted or posting, allows past HOLD_BUDGET_MS, and passes nutrition_unchecked", async () => {
    await startHanging("row"); resetLiveCommits(); await putRow(h, "log_entries", ENTRY_ID, TOMBSTONE);
    const none = jsonFetch(200, {});
    expect(await retryUnsavedCommit(ENTRY_ID, { fetchImpl: none })).toBeNull(); expect(none).not.toHaveBeenCalled();
    await startHanging();
    expect(await retryUnsavedCommit(ENTRY_ID, { fetchImpl: none })).toBeNull(); expect(none).not.toHaveBeenCalled();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + HOLD_BUDGET_MS + 1_000);
    try {
      expect(await isCommitting(ENTRY_ID)).toBe(false);
      const posts = jsonFetch(200, OK); await retryUnsavedCommit(ENTRY_ID, { fetchImpl: posts });
      expect(posts).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); }
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await seedOrphan(); readsServerRow(SERVER_ROW);
    const posts = jsonFetch(200, { ...OK, nutrition_unchecked: true });
    expect(commitNutritionUnchecked(await retryUnsavedCommit(ENTRY_ID, { fetchImpl: posts }))).toBe(true);
    expect(posts).toHaveBeenCalledTimes(1); await expectPending(false);
  });
  it("marks dropped records lost, keeps only MAX_UNCONFIRMED requests, and warns", async () => {
    const ids = await seedUnconfirmed("ffffffff", MAX_UNCONFIRMED + 1);
    const s = await logEntryStates(); expect([...s.lost]).toEqual([ids[0]]); expect(s.pending).not.toContain(ids[0]);
    for (let i = 0; i < MAX_UNCONFIRMED + 3; i += 1) {
      const id = `eeeeeeee-0000-4000-8000-${String(i).padStart(12, "0")}`;
      await markInFlight(h, id, "user-a", { request: { ...REQ, entry_id: id }, baseRev: 0 });
    }
    expect((await readPending(h)).filter((r) => r.request !== undefined).length).toBeLessThanOrEqual(MAX_UNCONFIRMED);
    expect(warnSpy.mock.calls.some(([m]: unknown[]) => /unsaved/i.test(String(m)))).toBe(true);
  });
  it("does not offer a retry it cannot honour", async () => {
    const ids = await seedUnconfirmed("eeeeeeee", MAX_UNCONFIRMED + 1, true);
    const states = await logEntryStates();
    expect([...states.lost]).toEqual([ids[0]]);
    expect(states.unsaved).not.toContain(ids[0]); expect(states.unsaved).toContain(ids[ids.length - 1]);
    const posts = jsonFetch(200, {});
    expect(await retryUnsavedCommit(ids[0], { fetchImpl: posts })).toBeNull(); expect(posts).not.toHaveBeenCalled();
  }, 15_000);
  it("spaces reads out, caps stale entries with warning, retires tombstones, and catches up without re-POST", async () => {
    await okRev7(); const b1 = reads;
    for (let i = 0; i < 20; i += 1) await retryPendingReconciles(h);
    expect(reads - b1).toBeLessThanOrEqual(FREE_ATTEMPTS + 1); await expectPending(true);
    await exhaustRetries();
    const s = await logEntryStates(); expect(s.stale).toContain(ENTRY_ID); expect(s.pending).not.toContain(ENTRY_ID);
    expect(reads).toBeLessThanOrEqual(MAX_ATTEMPTS + 1);
    await expectNoRead(() => retryPendingReconciles(h, () => Date.now() + 999 * DAY_MS));
    await expectPending(true); expectExtras(1);
    expect(warnSpy.mock.calls.some(([m]: unknown[]) => /gave up|stopped/i.test(String(m)))).toBe(true);
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    await okRev7(); await retryWith(TOMBSTONE); await expectPending(false); expectExtras(0); await expectNoFurtherReads();
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    const res = await commitOk(TOMBSTONE); expect(res).toEqual({ status: "discarded" });
    if (outcomeFor(res).keep) upsertExtra(DATE, committedEntry(DATE, ENTRY));
    await expectPending(false); expectExtras(0); await expectNoFurtherReads();
    h = await resetSpeedEnv({ flush: 5, resetCommits: true, muteWarn: true });
    const p = jsonFetch(200, { status: "ok", rev: 7 });
    readsServerRow(null); await commitLogEntry(REQ, { fetchImpl: p, optimistic }); await expectPending(true);
    await retryWith(SERVER_ROW); await expectPending(false); expect(p).toHaveBeenCalledTimes(1);
  });
});

describe("a retry pass that overlaps a commit", () => {
  it("does not read an entry a commit claimed after the pass had started", async () => {
    await commitOk(null, { status: "ok", rev: 7 });
    const other = "eeeeeeee-7777-4777-8777-777777777777";
    await post(200, { status: "ok", rev: 7 }, { req: { ...REQ, entry_id: other }, entry: null });
    let tapped = false;
    reader(async () => {
      if (!tapped) {
        tapped = true; void commitLogEntry({ ...REQ, entry_id: other }, { fetchImpl: hangingFetch() });
        await vi.waitFor(async () => expect(await isInFlight(h, other)).toBe(true));
      }
      return null;
    });
    const before = reads; await retryPendingReconciles(h); expect(reads - before).toBe(1);
  });
  it("lets go of an entry whose own local write hung, so the next tap can post", async () => {
    vi.useFakeTimers();
    try {
      const spy = vi.spyOn(await import("@/lib/sync/idb"), "putRow").mockImplementation(() => new Promise<void>(() => {}));
      void commitLogEntry(REQ, { fetchImpl: hangingFetch(), optimistic });
      await vi.advanceTimersByTimeAsync(HOLD_BUDGET_MS + 1000); spy.mockRestore();
      expect(await isCommitting(ENTRY_ID)).toBe(false);
    } finally { vi.useRealTimers(); }
  });
  it("does not roll back a row another attempt has already settled", async () => {
    const d = heldFetch();
    const first = commitLogEntry(REQ, { fetchImpl: d.fetchImpl, optimistic });
    await d.called(); readsServerRow(SERVER_ROW); await reconcileFromServer(h, ENTRY_ID);
    expect(await rowRev()).toBe(6); d.resolve(jsonRes(INVALID, 422));
    await first; expect(await rowRev()).toBe(6); expectExtras(1);
  });
  it.each([
    ["succeeds", 0, (d: ReturnType<typeof heldFetch>) => { readsServerRow(SERVER_ROW); d.resolve(jsonRes(OK)); }],
    ["fails", 1, (d: ReturnType<typeof heldFetch>) => d.reject(new TypeError("Failed to fetch"))],
  ])("sends one POST when two commits overlap and %s (queues %i ops)", async (_l, expectedOps, settle) => {
    const d = heldFetch();
    const first = commitLogEntry(REQ, { fetchImpl: d.fetchImpl, optimistic });
    await d.called(); const second = commitLogEntry(REQ, { fetchImpl: d.fetchImpl, optimistic });
    settle(d); const [a, b] = await Promise.all([first, second]);
    expect(d.fetchImpl).toHaveBeenCalledTimes(1);
    if (expectedOps === 0) expect(b).toBe(a);
    await expectOps(expectedOps);
  });
  it("refreshes capped budget on recommit, keeps owner on null session, and preserves trying attempts", async () => {
    await commitOk(null, { status: "ok", rev: 7 });
    for (let i = 0; i < 3; i += 1) await retryPendingReconciles(h, () => Date.now() + i * DAY_MS);
    const tried = (await readPending(h)).find((r) => r.entryId === ENTRY_ID);
    expect(tried?.attempts).toBeGreaterThan(0);
    await post(200, { status: "ok", rev: 7 });
    const after = (await readPending(h)).filter((r) => r.entryId === ENTRY_ID);
    expect(after).toHaveLength(1); expect(after[0].attempts).toBe(tried?.attempts);
    signIn(null); await markInFlight(h, ENTRY_ID, null);
    expect((await readPending(h)).find((r) => r.entryId === ENTRY_ID)?.userId).toBe(h.userId);
    signIn("user-a"); await exhaustRetries();
    expect((await readPending(h)).find((r) => r.entryId === ENTRY_ID)?.state).toBe("stale");
    await post(200, { status: "ok", rev: 8 }); await retryWith(SERVER_ROW);
    await expectPending(false); expect(await rowRev()).toBe(6);
  });
});

describe("what may move a card or a mirror row", () => {
  const twoItems = {
    ...SERVER_ROW, rev: 5,
    items: [
      { ...SERVER_ROW.items[0], snapshot: { energy_kcal: { amount: 200, unit: "kcal" } } },
      { ...SERVER_ROW.items[0], id: ALT_ID, seq: 2, grams: 40, snapshot: { energy_kcal: { amount: 90, unit: "kcal" } } },
    ],
  };
  const card = cardWithItem({ rev: 5 });

  it("takes fuller/added/swapped server items at the same revision", async () => {
    await commitOk(twoItems, { status: "ok", rev: 5 }, card);
    const logged = extras()[0] as LoggedFood;
    expect(logged.items).toHaveLength(2);
    expect(logged.items?.[0].grams).toBe(175);
    expect(logged.items?.map((i) => i.id)).toContain(ALT_ID);
    expect(entryMacros(logged).kcal).toBe(snapshotMacros(logged.items)?.kcal);
    await commitOk({ ...SERVER_ROW, rev: 5, items: [{ ...SERVER_ROW.items[0],
      food_ref_id: "eeeeeeee-5555-4555-8555-555555555555", qty: 2, unit: "portion" }] }, { status: "ok", rev: 5 }, card);
    expect(extras()[0].items?.[0].food_ref_id).toBe("eeeeeeee-5555-4555-8555-555555555555");
    expect(extras()[0].items?.[0].name).not.toBe("Rice");
  });
  it("preserves local/bundled lines and never matches bundled lines to server rows by seq", async () => {
    await commitOk({ ...SERVER_ROW, rev: 5 }, { status: "ok", rev: 5 }, mixedCard(BASE_MIXED));
    expect(extras()[0].items?.map((i) => i.name)).toEqual(["Rice", "Chicken"]);
    expect(entryMacros(extras()[0] as LoggedFood).kcal).toBe(260);
    await commitOk({ ...SERVER_ROW, rev: 5, items: [SERVER_ROW.items[0], { ...SERVER_ROW.items[0],
      id: "ffffffff-6666-4666-8666-666666666666", seq: 2, grams: 90, qty: 1, unit: "portion",
      snapshot: { energy_kcal: { amount: 100, unit: "kcal" } } }] }, { status: "ok", rev: 5 }, mixedCard(BASE_MIXED));
    expect(extras()[0].items).toHaveLength(3); expect(extras()[0].items?.map((i) => i.name)).toContain("Chicken");
    const riceRef = "88888888-8888-4888-8888-888888888888";
    const mixed = mixedCard([
      makeItem({ foodId: "catalog:41", name: "Chicken", macros: { kcal: 160, protein: 30, carbs: 0, fat: 4 } }),
      makeItem({ id: ALT_ID, seq: 2, food_ref_id: "local:banana", grams: 120, unit: "portion",
        foodId: "banana", name: "Banana", portionLabel: "1 banana", macros: { kcal: 105, protein: 1, carbs: 27, fat: 0 } }),
      makeItem({ id: "99999999-9999-4999-8999-999999999999", seq: 3, food_ref_id: riceRef, grams: 150,
        foodId: "catalog:42", portionLabel: "150 g", macros: { kcal: 200, protein: 4, carbs: 44, fat: 1 } }),
    ]);
    await commitOk({ ...SERVER_ROW, rev: 5, items: [SERVER_ROW.items[0], { ...SERVER_ROW.items[0],
      id: "77777777-7777-4777-8777-777777777777", seq: 2, grams: 150, food_ref_id: riceRef,
      snapshot: { energy_kcal: { amount: 200, unit: "kcal" } } }] }, { status: "ok", rev: 5 }, mixed);
    const items = extras()[0].items ?? [];
    expect(items).toHaveLength(3); expect(items.map((i) => i.name)).toContain("Banana");
    expect(items.find((i) => i.food_ref_id === riceRef)?.grams).toBe(150);
  });
  it("guards against lagging replicas, older mirror rows, late 2xx, and rev-less cards", async () => {
    await putRow(h, "log_entries", ENTRY_ID, { ...SERVER_ROW, rev: 3 });
    await markInFlight(h, ENTRY_ID, h.userId, { request: { ...REQ, base_rev: 3 }, baseRev: 3 });
    await markNeedsReconcile(h, ENTRY_ID, h.userId);
    await retryWith({ ...SERVER_ROW, rev: 3 });
    const held = (await readPending(h))[0];
    expect(held.confirmed).toBe(false); expect(held.request).toBeTruthy(); expect(held.state).toBe("needs_reconcile");
    await retryWith({ ...SERVER_ROW, rev: 4 });
    expect(await readPending(h)).toHaveLength(0); expect(await rowRev()).toBe(4);
    await commitOk({ ...SERVER_ROW, rev: 5 }, { ...OK, rev: 5 }); expect(await rowRev()).toBe(5);
    readsServerRow({ ...SERVER_ROW, rev: 4, items: [{ ...SERVER_ROW.items[0], grams: 10 }] });
    await reconcileFromServer(h, ENTRY_ID);
    expect(await entryRow()).toMatchObject({ rev: 5, items: [{ grams: 175 }] });
    await commitOk(null, { status: "ok", rev: 7 }, card);
    readsServerRow({ ...SERVER_ROW, rev: 9 }); await reconcileFromServer(h, ENTRY_ID);
    expect(extras()[0].rev).toBe(9);
    await post(200, { ...OK, rev: 5 }, { entry: card });
    expect(extras()[0]).toMatchObject({ rev: 9, items: [{ grams: 175 }] });
    await commitOk({ ...SERVER_ROW, rev: 5 }, { ...OK, rev: 5 }, { ...card, rev: undefined });
    readsServerRow({ ...SERVER_ROW, rev: 4, items: [{ ...SERVER_ROW.items[0], grams: 10 }] });
    await reconcileFromServer(h, ENTRY_ID);
    expect(extras()[0].items?.[0].grams).not.toBe(10);
  });
});

describe("reconcileEntry", () => {
  it("takes server grams/snapshot, leaves unflagged undefined, and carries acknowledged rev", () => {
    const withItems: LoggedFood = {
      ...ENTRY, items: [{ id: ITEM_ID, name: "Rice", grams: 90, macros: ENTRY.macros }] as LoggedFood["items"],
    };
    const patch = reconcileEntry(withItems, {
      ...OK, items: [serverItem(ITEM_ID, 100, { snapshot: { energy_kcal: { amount: 130 } } })],
    });
    expect(patch.items?.[0]).toMatchObject({ grams: 100, snapshot: { energy_kcal: { amount: 130 } } });
    expect(reconcileEntry(ENTRY, OK).flags).toBeUndefined();
    expect(reconcileEntry(ENTRY, { ...OK, rev: 4 }).rev).toBe(4);
  });
});
