import "fake-indexeddb/auto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { allOps, getRow, putOp, putRow } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";
import { __resetStoreCache, addExtra, getDay } from "@/lib/store";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import { buildCommitRequest, buildMealCommitRequest, liveStrip, resolveFoodRef, snapshotFor } from "./log-client";
import { localDateFor } from "@/lib/log/contract";
import { commitLogEntry, LOG_QUEUED_EVENT, outcomeFor, pendingEntryIds } from "./log-commit-client";
import { saveExtraNote } from "./log-note-client";
import { unbindAccount, type AccountHandle } from "@/lib/device/account";
import { failFetch, jsonFetch, resetIdbAccount } from "@/tests/helpers/coloc-client-harness";

let h: AccountHandle;
const mocks = vi.hoisted(() => ({
  browserClient: vi.fn<() => SupabaseClient>(), read: vi.fn(), enqueue: vi.fn(), enqueueWithRow: vi.fn(),
  actualEnqueue: null as null | ((...a: never[]) => Promise<unknown>),
}));
vi.mock("@/lib/supabase/client", () => ({ browserClient: mocks.browserClient }));
vi.mock("@/lib/sync/outbox", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sync/outbox")>();
  mocks.actualEnqueue = actual.enqueue as never;
  return {
    ...actual, enqueue: (...args: unknown[]) => mocks.enqueue(...args),
    enqueueWithRow: async (...a: Parameters<typeof actual.enqueueWithRow>) => {
      await mocks.enqueueWithRow();
      return actual.enqueueWithRow(...a);
    },
  };
});

const REV: CachedRevision = {
  revision_id: 910, catalog_food_id: 41, description: "Chicken breast, roasted", brand: null, source: "fdc_sr_legacy",
  version_label: "2026-04", per_100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6, fiber_total: null, iron: 1.04 },
  portions: [{ id: 3, description: "3 oz", gramWeight: 85, isDefault: true }], cached_at: "2026-09-11T10:00:00.000Z",
};
const ok = (extra?: object) => ({ status: "ok" as const, entry_id: "e1", rev: 1, items: [],
  totals: { local_date: "2026-09-13", nutrients: [], micro_coverage_pct: 0 }, ...extra });
const fl = (message: string, i = 0) => ({ path: `items.${i}`, message });
const bl = (name: string, i = 0) => fl(`blocked:allergen:${name}`, i);
const itm = (id: string, foodRefId: string, grams = 100, qty = 1, unit = "g", extra?: object) =>
  ({ id, foodRefId, revision: REV, grams, qty, unit, ...extra });
const mkReq = (entryId: string, items: Parameters<typeof buildCommitRequest>[0]["items"], extra?: object) =>
  buildCommitRequest({ entryId, eatenAt: new Date("2026-09-11T18:30:00.000Z"), tz: "UTC", slot: "meal-1", items, ...extra });
const mealReq = (entryId: string, items: Parameters<typeof buildMealCommitRequest>[0]["items"]) =>
  buildMealCommitRequest({ entryId, eatenAt: new Date("2026-09-13T18:30:00.000Z"), tz: "UTC", slot: "meal-2", items });
beforeEach(async () => {
  h = await resetIdbAccount();
  mocks.browserClient.mockReset();
  mocks.read.mockReset();
  mocks.enqueue.mockReset();
  mocks.enqueue.mockImplementation(mocks.actualEnqueue!);
  mocks.enqueueWithRow.mockReset();
});

describe("log-client", () => {
  it.each([["snapshotFor scales per-100 g values and preserves metadata", () => expect(snapshotFor(REV, 140).protein).toMatchObject({
      amount: expect.closeTo(43.4, 4), unit: "g", basis: "per_100g",
      source: "fdc_sr_legacy", source_version: "2026-04", revision_id: 910,
    })],
    ["snapshotFor keeps zero at 0 and unmeasured at null", () =>
      expect([snapshotFor(REV, 140).carbohydrate.amount, snapshotFor(REV, 140).fiber_total.amount]).toEqual([0, null])],
    ["buildCommitRequest emits snake_case wire shape on create", () => {
      const req = mkReq("11111111-1111-4111-8111-111111111111", [
        itm("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", 140, 140, "g", { portionId: null }),
      ], { tz: "America/New_York", slot: "meal-2" });
      expect([req.method, req.local_date, req.items[0]]).toEqual([
        "search", localDateFor("2026-09-11T18:30:00.000Z", "America/New_York"),
        expect.objectContaining({ seq: 1, food_ref_id: "33333333-3333-4333-8333-333333333333",
          grams: 140, qty: 140, unit: "g", food_revision_id: 910, portion_id: null, was_edited: false }),
      ]);
      expect([req, req.items[0]]).toEqual([expect.not.objectContaining({ base_rev: expect.anything() }),
        expect.not.objectContaining({ confidence: expect.anything() }),
      ]);
    }],
    ["buildCommitRequest carries confidence only when present", () => {
      const req = mkReq("e", [itm("a", "fa", 100, 1, "g", { confidence: 0.42 }), itm("b", "fb", 50, 50)]);
      expect([req.items[0].confidence, "confidence" in req.items[1]]).toEqual([0.42, false]);
    }],
    ["buildCommitRequest numbers items from 1 and carries base_rev on edit", () => {
      const r = mkReq("e", [itm("a", "fa", 100, 1, "portion", { portionId: 3, wasEdited: true }), itm("b", "fb", 50, 50)], { baseRev: 4 });
      expect([r.base_rev, r.items.map((i) => i.seq), r.items[0].was_edited]).toEqual([4, [1, 2], true]);
    }],
  ])("%s", (_l, fn) => fn());
  it.each([["five strip numbers", REV, 140, { kcal: 231, protein: 43.4, carbs: 0, fat: 5, fiber: 0 }],
    ["zero at zero grams", REV, 0, { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }],
    ["Atwater fallback", { ...REV, per_100g: { ...REV.per_100g, energy_kcal: null, energy_kcal_calc: 165 } }, 140,
      { kcal: 231, protein: 43.4, carbs: 0, fat: 5, fiber: 0 }],
  ])("liveStrip: %s", (_l, rev, grams, expected) => expect(liveStrip(rev, grams)).toEqual(expected));
  it.each([["signed_out without session", null, 9001, { data: null, error: null }, null, ["signed_out"]],
    ["rpc_error on RPC failure", "user-a", 9002, { data: null, error: { message: "boom" } }, null, ["rpc_error"]],
    ["ref id on success", "user-a", 9003, { data: "ref-123", error: null }, "ref-123", []],
  ])("resolveFoodRef: %s", async (_l, sub, foodId, rpcRes, expectedRef, expectedReasons) => {
    if (!sub) unbindAccount();
    mocks.browserClient.mockReturnValue({
      auth: { getClaims: async () => ({ data: { claims: sub ? { sub } : null } }) }, rpc: async () => rpcRes,
    } as unknown as SupabaseClient);
    const reasons: string[] = [];
    expect([await resolveFoodRef(foodId, (r) => reasons.push(r)), reasons]).toEqual([expectedRef, expectedReasons]);
  });
});

describe("commitLogEntry & outcomeFor", () => {
  const REQ = mkReq("44444444-4444-4444-8444-444444444444", [itm("i1", "f1", 140, 140)], { slot: "meal-2" });
  it.each([["200 ok", () => jsonFetch(200, ok({ entry_id: REQ.entry_id,
      totals: { local_date: "2026-09-11", nutrients: [], micro_coverage_pct: 0 } })), { status: "ok", rev: 1 }, false],
    ["409 conflict without queuing", () => jsonFetch(409, { status: "conflict", current_rev: 7, entity: {} }),
      { status: "conflict", current_rev: 7 }, true],
    ["401 queued", () => jsonFetch(401, { status: "unauthorized" }), { status: "queued" }, true],
    ["offline queued", failFetch, { status: "queued" }, true],
    ["enqueue failure -> unqueued", () => { mocks.enqueue.mockRejectedValue(new Error("IDB open failed")); return failFetch(); },
      { status: "unqueued" }, false],
  ])("commitLogEntry: %s", async (_l, makeFetch, expected, checkPending) => {
    await expect(commitLogEntry(REQ, { fetchImpl: makeFetch() })).resolves.toMatchObject(expected);
    if (checkPending) await expect(pendingEntryIds()).resolves.toEqual(new Set([REQ.entry_id]));
    if (expected.status === "conflict") await expect(allOps(h)).resolves.toHaveLength(0);
  });
  it.each([["announces a queued entry so the pending dot appears without a sync", async () => {
      const [dispatchEvent, had] = [vi.fn(), "window" in globalThis];
      (globalThis as { window?: unknown }).window = { dispatchEvent };
      try {
        await commitLogEntry(REQ, { fetchImpl: failFetch() });
        expect(dispatchEvent.mock.calls.map(([e]) => (e as Event).type)).toEqual([LOG_QUEUED_EVENT, LOG_QUEUED_EVENT]);
      } finally { if (!had) delete (globalThis as { window?: unknown }).window; }
    }],
    ["outcomeFor rejects every other failure status with a message", () => ([
      { status: "deleted", deleted_at: "2026-09-13T00:00:00.000Z" }, { status: "gone" },
      { status: "stale_revision", food_ref_id: "f1", revision_id: 5 },
    ] as Parameters<typeof outcomeFor>[0][]).forEach((f) =>
      expect([outcomeFor(f).keep, Boolean(outcomeFor(f).message)]).toEqual([false, true]))],
    ["buildMealCommitRequest carries every catalog item as one request", () => {
      const req = mealReq("55555555-5555-4555-8555-555555555555", [
        { itemId: "i1", foodRefId: "f1", revision: REV, grams: 140, qty: 140, unit: "g", portionId: null },
        { itemId: "i2", foodRefId: "f2", revision: REV, grams: 85, qty: 1, unit: "portion", portionId: 3 },
      ]);
      expect([req.entry_id, req.items.map((i) => i.seq), req.items[0], req.items[1]]).toEqual([
        "55555555-5555-4555-8555-555555555555", [1, 2], expect.objectContaining({ food_ref_id: "f1", grams: 140, qty: 140, unit: "g" }),
        expect.objectContaining({ food_ref_id: "f2", grams: 85, qty: 1, unit: "portion", portion_id: 3 }),
      ]);
    }],
    ["buildMealCommitRequest reaches the server once for the whole meal", async () => {
      const f = jsonFetch(200, ok());
      const req = mealReq("66666666-6666-4666-8666-666666666666", [
        { itemId: "i1", foodRefId: "f1", revision: REV, grams: 140, qty: 140, unit: "g", portionId: null },
      ]);
      await expect(commitLogEntry(req, { fetchImpl: f })).resolves.toMatchObject({ status: "ok" });
      expect(f).toHaveBeenCalledTimes(1);
    }],
  ])("%s", (_l, fn) => fn());
  it.each([["ok", ok(), true, [], []], ["queued", { status: "queued" }, true, [], []],
    ["flagged gluten", ok({ flagged: [bl("gluten")] }), true, [/gluten/i], []],
    ["multiple allergens", ok({ flagged: [bl("gluten"), bl("dairy", 1)] }), true, [/gluten/i, /dairy/i], []],
    ["unverified peanut", ok({ flagged: [fl("unverified:allergen:peanut")] }), true, [/peanut/i], [/off-plan/i]],
    ["blocked and unverified", ok({ flagged: [bl("gluten"), fl("unverified:allergen:peanut", 1)] }),
      true, [/off-plan/i, /gluten/i, /peanut/i], []],
    ["empty flagged list", ok({ flagged: [] }), true, [], []],
    ["invalid", { status: "invalid", issues: [{ path: "items[0]", message: "blocked:allergen:gluten" }] }, false, [], []],
    ["conflict", { status: "conflict", current_rev: 7, entity: {} }, true, [], []],
  ])("outcomeFor: %s", (_l, input, keep, matches, rejects) => {
    const o = outcomeFor(input as Parameters<typeof outcomeFor>[0]);
    expect(o.keep).toBe(keep);
    if (!matches.length && keep && input.status !== "conflict") expect(o.message).toBeNull();
    if (!keep || input.status === "conflict") expect(o.message).toBeTruthy();
    matches.forEach((re) => expect(o.message).toMatch(re));
    rejects.forEach((re) => expect(o.message).not.toMatch(re));
  });
});

const o = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) };
describe("saveExtraNote", () => {
  const [date, id] = ["2026-09-15", "11111111-1111-4111-8111-111111111111"];
  const items = [{ id: "22222222-2222-4222-8222-222222222222", food_ref_id: id,
    grams: 90, qty: 1, unit: "portion", seq: 1, food_revision_id: 71, snapshot: { iron: { amount: 2 } } }];
  const row = { id, rev: 4, note: "old", items, media_ref: "kept", eaten_at: "2026-09-15T12:00:00Z",
    tz: "UTC", local_date: date, slot: "meal-1", method: "search" };
  const extra = { id, foodId: "meal", name: "Lunch", portionLabel: "meal", qty: 1, grams: 90,
    macros: { kcal: 100, protein: 10, carbs: 10, fat: 2 }, at: row.eaten_at, note: "old" };
  const newer = [{ ...items[0], grams: 180, qty: 2, snapshot: { iron: { amount: 4 } } }];
  const theirs = [{ id: "99999999-9999-4999-8999-999999999999", food_ref_id: id, seq: 1,
    grams: 400, qty: 2, unit: "portion", snapshot: { iron: { amount: 4 } } }];
  const [cur, off] = [{ ...row, rev: 8, note: "other device", items: newer }, new Error("offline")];
  const [ops, get] = [() => allOps(h), () => getRow(h, "log_entries", id)];
  const save = (note: string, target = id) => saveExtraNote(date, target, note);
  const ec = (x: object) => expect.objectContaining(x);
  const commit = (rev: number, replyItems: unknown[], note?: string) => commitLogEntry(
    { entry_id: id, eaten_at: row.eaten_at, tz: row.tz, local_date: date, slot: "meal-1", method: "search", items,
      ...(note ? { note } : {}) }, { fetchImpl: jsonFetch(200, { status: "ok", entry_id: id, rev, items: replyItems, totals: {} }) });
  beforeEach(() => {
    __resetStoreCache();
    mocks.browserClient.mockReturnValue(o as unknown as SupabaseClient);
    addExtra(date, extra);
  });
  it.each<[string, boolean, () => Promise<void>]>([
    ["queues complete entry preserving items/snapshot on clear", true, async () => {
      await save("  ");
      expect([(await ops())[0], await get(), getDay(date)?.extras?.[0].note]).toEqual([
        ec({ kind: "update", base_rev: 4, payload: { ...row, note: null } }), { ...row, rev: 5, note: null }, undefined,
      ]);
    }],
    ["serializes overlapping saves and skips duplicate blur/close", true, async () => {
      await Promise.all([save("first"), save("second"), save("second")]);
      expect((await ops()).map((op) => [op.base_rev, op.payload.note])).toEqual([[4, "first"], [5, "second"]]);
    }],
    ["records the note each edit replaces", true, async () => {
      await save("first");
      await save("  ");
      expect((await ops()).map((op) => op.note_base)).toEqual(["old", "first"]);
    }],
    ["reads again when drain rebases queued note mid-write", true, async () => {
      await save("first");
      const [[q], rebased] = [await ops(), [{ ...items[0], grams: 200 }]];
      mocks.enqueueWithRow.mockImplementationOnce(() => putOp(h, { ...q, base_rev: 6, payload: { ...q.payload, items: rebased } }));
      await save("second");
      expect([(await ops()).length, (await ops())[1], mocks.enqueueWithRow.mock.calls.length])
        .toEqual([2, ec({ base_rev: 7, payload: ec({ note: "second", items: rebased }) }), 3]);
    }],
    ["does not pretend a failed durable queue saved the note", true, async () => {
      mocks.enqueueWithRow.mockImplementationOnce(() => { throw new Error("disk full"); });
      await expect(save("lost?")).rejects.toThrow("disk full");
      expect([getDay(date)?.extras?.[0].note, await ops()]).toEqual(["old", []]);
    }],
    ["queues offline edit after pending create without dropping items", false, async () => {
      await enqueue(h, { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: id,
        kind: "create", base_rev: null, payload: row, client_ts: row.eaten_at });
      await save(" felt fine ");
      expect([(await ops()).length, (await ops())[1]])
        .toEqual([2, ec({ kind: "update", base_rev: 1, payload: ec({ note: "felt fine", items }) })]);
    }],
    ["keeps legacy unbacked extras on existing persistence path", false, async () => {
      await save("legacy note");
      expect([await ops(), getDay(date)?.extras?.[0].note]).toEqual([[], "legacy note"]);
      expect(mocks.read).not.toHaveBeenCalled();
    }],
    ["recovers an older backed entry through authenticated read", false, async () => {
      const otherId = "33333333-3333-4333-8333-333333333333";
      addExtra(date, { ...extra, id: otherId, items: [{ ...items[0], snapshot: {},
        foodId: "catalog:71", name: "Food", portionLabel: "portion", macros: extra.macros }] });
      mocks.read.mockResolvedValueOnce({ data: { ...row, id: otherId }, error: null });
      await save("recovered", otherId);
      expect([(await ops())[0].payload.items, mocks.read.mock.calls.length]).toEqual([items, 1]);
    }],
  ])("%s", async (_l, doSeed, fn) => {
    if (doSeed) await putRow(h, "log_entries", id, row);
    await fn();
  });
  it.each([["edits online commit immediately offline", { data: { ...row, rev: 1 }, error: null },
      1, items.map((i) => ({ id: i.id, grams: i.grams, snapshot: i.snapshot })), "old", "offline edit", 1, items, undefined],
    ["caches newer entry on idempotent replay", { data: cur, error: null }, 8, newer, "original create", "new note", 8, newer, cur],
    ["keeps commit ok when cache read fails", { data: null, error: off }, 8, items, undefined, undefined, 8, items, undefined],
    ["mirrors server items we never sent", { data: null, error: off }, 12, theirs, undefined, undefined, 12, theirs, undefined],
  ])("%s", async (_l, readRes, rev, replyItems, note, editNote, expectRev, expectItems, expectCached) => {
    mocks.read.mockResolvedValueOnce(readRes);
    expect((await commit(rev, replyItems, note)).status).toBe("ok");
    if (expectCached) expect(await get()).toEqual(expectCached);
    if (!editNote) {
      expect([await get(), await ops()]).toEqual([ec(rev === 12 ? { rev: 12, items: theirs } : { id, rev: 8 }), []]);
      return;
    }
    await save(editNote);
    expect([(await ops())[0], mocks.read.mock.calls.length])
      .toEqual([ec({ base_rev: expectRev, payload: ec({ note: editNote, items: expectItems }) }), 1]);
  });
});
