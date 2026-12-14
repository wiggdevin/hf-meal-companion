/** Correcting the grams of one logged food (local Craft demo): what is sent, kept and refused. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { logCommitRequestSchema } from "@/lib/log/contract";
import { canCorrect, correctableItem, correctPortion, parseGrams, settleCardAmount } from "@/lib/log/correct-portion";
import { acquireCommitLock, claimCommit } from "@/lib/log/live-commits";
import { opIdFor } from "@/lib/log/op-id";
import { markDeleted, recordFor } from "@/lib/log/pending";
import { saveExtraNote } from "@/lib/log-note-client";
import { entryMacros } from "@/lib/resolve";
import { __resetStoreCache, addExtra, getDay, removeExtra } from "@/lib/store";
import { allOps, deleteOp, getRow, putRow } from "@/lib/sync/idb";
import { enqueue } from "@/lib/sync/outbox";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ read: vi.fn(), sync: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({
  select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
}) }) }));
vi.mock("@/lib/recipes-client", async (original) => ({
  ...await original<typeof import("@/lib/recipes-client")>(), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/sync/client", async (original) => ({
  ...await original<typeof import("@/lib/sync/client")>(), syncOnce: mocks.sync }));

const DATE = "2026-12-13";
const ID = "aaaaaaaa-1111-4111-8111-111111111111";
const ITEM = "bbbbbbbb-2222-4222-8222-222222222222";
const REF = "cccccccc-3333-4333-8333-333333333333";
const OTHER_USER = "99999999-9999-4999-8999-999999999999";
const EATEN = "2026-12-13T12:34:56.789+00:00";

const value = (amount: number, unit: string) => ({ amount, unit, basis: "per_100g", source: "fdc",
  source_version: "v1", revision_id: 71 });
const snapshot = (grams: number) => ({ energy_kcal: value(2 * grams, "kcal"),
  protein: value(0.1 * grams, "g"), carbohydrate: value(0.4 * grams, "g"), fat_total: value(0.02 * grams, "g") });
const item = (grams: number, over: object = {}) => ({ id: ITEM, entry_id: ID, seq: 1, food_ref_id: REF,
  grams, qty: 2, unit: "slice", portion_id: 5, food_revision_id: 71, was_edited: true, confidence: null,
  nutrition_partial: null, snapshot: snapshot(grams), ...over });
const row = (rev: number, grams: number, over: object = {}) => ({ id: ID, rev, deleted_at: null,
  eaten_at: EATEN, tz: "UTC", local_date: DATE, slot: "meal-2", method: "search", title: "My toast",
  note: "felt fine", media_ref: null, items: [item(grams)], ...over });
const answer = (rev: number, grams: number, over: object = {}) => ({ status: "ok", entry_id: ID, rev,
  items: [item(grams, { qty: grams, unit: "g", portion_id: null })],
  totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...over });

const CARD = { id: ID, foodId: "catalog:7", name: "My toast", slot: "meal-2", portionLabel: "2 × slice", qty: 2,
  grams: 100, macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 }, note: "felt fine", rev: 4, at: EATEN,
  items: [{ id: ITEM, seq: 1, food_ref_id: REF, grams: 100, qty: 2, unit: "slice", snapshot: snapshot(100),
    foodId: "catalog:7", name: "Bread", portionLabel: "2 × slice",
    macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 } }] } as unknown as LoggedFood;

let h: AccountHandle;
const post = vi.fn();
const card = () => getDay(DATE)!.extras!.find((extra) => extra.id === ID)!;
const shown = () => ({ entryId: ID, date: DATE, item: CARD.items![0] });
const mirror = async () => await getRow(h, "log_entries", ID) as Record<string, never> & { rev: number };
const reply = (body: unknown, status = 200) => post.mockResolvedValue(Response.json(body, { status }));
const serverHolds = (data: unknown) => mocks.read.mockResolvedValue({ data, error: null });
const sent = () => JSON.parse(post.mock.calls[0][1].body as string);
const untouched = async () => {
  expect(card()).toEqual(CARD);
  expect(await mirror()).toEqual(row(4, 100));
  expect(await allOps(h)).toEqual([]);
};

beforeEach(async () => {
  h = await resetTestAccount();
  globalThis.indexedDB = new IDBFactory();
  __resetStoreCache();
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("fetch", post);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  if (getDay(DATE)?.extras?.some((extra) => extra.id === ID)) removeExtra(DATE, ID);
  addExtra(DATE, CARD);
  await putRow(h, "log_entries", ID, row(4, 100));
  serverHolds(row(4, 100));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a correction the account takes", () => {
  it("corrects a weighed account food with no catalog revision", async () => {
    const own = (grams: number) => item(grams, { food_revision_id: null, portion_id: null,
      was_edited: false, snapshot: { energy_kcal: { ...value(grams, "kcal"), source: "user", revision_id: null } } });
    await putRow(h, "log_entries", ID, row(4, 100, { items: [own(100)] }));
    expect(await canCorrect(h, shown())).toBe(true);
    const items = [{ ...own(150), qty: 150, unit: "g", was_edited: true }];
    reply(answer(5, 150, { items }));
    serverHolds(row(5, 150, { items }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(sent().items[0]).toMatchObject({ food_revision_id: null, grams: 150, was_edited: true });
  });

  it("edits the same entry and item at the held revision, and keeps everything else", async () => {
    reply(answer(5, 150));
    serverHolds(row(5, 150, { items: [item(150, { qty: 150, unit: "g", portion_id: null })] }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe("/api/log/commit");
    expect(sent()).toEqual({
      entry_id: ID, base_rev: 4, eaten_at: EATEN, tz: "UTC", local_date: DATE, slot: "meal-2",
      method: "search", title: "My toast", note: "felt fine",
      items: [{ id: ITEM, seq: 1, food_ref_id: REF, food_revision_id: 71, grams: 150, qty: 150, unit: "g",
        portion_id: null, was_edited: true }],
    });
    expect(logCommitRequestSchema.safeParse(sent()).success).toBe(true);

    expect(getDay(DATE)!.extras).toHaveLength(1);
    expect(card()).toMatchObject({ id: ID, rev: 5, grams: 150, portionLabel: "150 g", name: "My toast",
      note: "felt fine", slot: "meal-2", at: EATEN, macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 } });
    expect(card().items).toHaveLength(1);
    expect(card().items![0]).toMatchObject({ id: ITEM, food_ref_id: REF, name: "Bread", grams: 150, qty: 150,
      unit: "g", portionLabel: "150 g", macros: { kcal: 300 } });
    expect(entryMacros(card()).kcal).toBe(300);
    expect(await mirror()).toMatchObject({ rev: 5, title: "My toast", note: "felt fine" });
    expect(await allOps(h)).toEqual([]);
  });

  it("stands on the answer when the read-back fails", async () => {
    reply(answer(5, 150));
    mocks.read.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(card()).toMatchObject({ rev: 5, grams: 150, portionLabel: "150 g" });
    expect(await mirror()).toMatchObject({ rev: 5, title: "My toast", items: [{ grams: 150 }] });
  });

  it("hands the next note the corrected row, even one saved while it runs", async () => {
    serverHolds(row(5, 150, { items: [item(150)] }));
    let note: Promise<void> | undefined;
    post.mockImplementation(async () => {
      note = saveExtraNote(DATE, ID, "better with butter");
      return Response.json(answer(5, 150));
    });
    await correctPortion(h, shown(), 150);
    await note;
    const ops = await allOps(h);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ kind: "update", base_rev: 5,
      payload: { note: "better with butter", items: [{ id: ITEM, grams: 150 }] } });
    expect(card()).toMatchObject({ grams: 150, note: "better with butter" });
  });

  it("sends a waiting note before the amount, on the revision the note made", async () => {
    await enqueue(h, { op_id: crypto.randomUUID(), entity: "log_entries", entity_id: ID, kind: "update",
      base_rev: 4, payload: row(4, 100, { note: "typed" }), client_ts: EATEN });
    mocks.sync.mockImplementation(async () => {
      for (const op of await allOps(h)) await deleteOp(h, op.op_id);
      await putRow(h, "log_entries", ID, row(5, 100, { note: "typed" }));
    });
    reply(answer(6, 150));
    serverHolds(row(6, 150, { note: "typed" }));
    expect((await correctPortion(h, shown(), 150)).status).toBe("corrected");
    expect(sent()).toMatchObject({ base_rev: 5, note: "typed" });
  });
});

describe("a correction that does not land", () => {
  it("shows the other device's amount on a conflict", async () => {
    reply({ status: "conflict", current_rev: 5, entity: {} }, 409);
    serverHolds(row(5, 80, { note: "theirs" }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "changed_elsewhere", grams: 80 });
    expect(card()).toMatchObject({ rev: 5, grams: 80, portionLabel: "80 g", note: "theirs", macros: { kcal: 160 } });
    expect(await mirror()).toMatchObject({ rev: 5 });
    expect(await allOps(h)).toEqual([]);
  });

  it("says what an earlier try saved when the server replays it", async () => {
    reply(answer(5, 120, { replayed: true }));
    serverHolds(row(5, 120));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "changed_elsewhere", grams: 120 });
    expect(card().grams).toBe(120);
  });

  it("does not build a row from a replay it cannot read back", async () => {
    reply(answer(5, 150, { replayed: true }));
    mocks.read.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" });
    await untouched();
  });

  it.each(["deleted", "gone"])("takes the card off when the entry is %s", async (status) => {
    reply({ status }, status === "gone" ? 410 : 409);
    serverHolds({ ...row(5, 100), deleted_at: EATEN });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "removed" });
    expect(getDay(DATE)?.extras ?? []).toEqual([]);
  });

  it.each([
    [409, { status: "stale_revision", food_ref_id: REF, revision_id: 71 }, "stale_food"],
    [422, { status: "invalid", issues: [] }, "refused"],
    [401, { error: "unauthorized" }, "refused"], [429, { error: "slow down" }, "refused"],
  ])("changes nothing on a %i", async (status, body, outcome) => {
    reply(body, status);
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: outcome });
    await untouched();
  });

  it("is corrected after a timeout only when the server says so", async () => {
    post.mockRejectedValue(new TypeError("network"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" });
    await untouched();
    serverHolds(row(5, 150));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(opIdFor(ID, JSON.parse(post.mock.calls[1][1].body).base_rev)).toBe(opIdFor(ID, sent().base_rev));
  });

  it.each([[500, { error: "x" }], [408, null], [200, { odd: true }]])(
    "does not confirm a %i it cannot read", async (status, body) => {
      reply(body, status);
      expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" });
      await untouched();
    });

  it("queues nothing and leaves a read for later when the read-back fails too", async () => {
    post.mockRejectedValue(new TypeError("network"));
    mocks.read.mockRejectedValue(new TypeError("network"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" });
    await untouched();
    const record = await recordFor(h, ID);
    expect(record).toMatchObject({ state: "needs_reconcile" });
    expect(record?.request).toBeUndefined();
  });
});

describe("nothing is sent", () => {
  it.each([["NODE_ENV", "production"], ["NODE_ENV", "test"], ["NEXT_PUBLIC_CRAFT_DEMO", ""],
    ["NEXT_PUBLIC_CRAFT_DEMO", "true"]])("outside the demo (%s=%s)", async (name, setting) => {
    vi.stubEnv(name, setting);
    expect(await canCorrect(h, shown())).toBe(false);
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "off" });
    expect(post).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("offline, for the same amount, or for an amount that is not one", async () => {
    expect(await correctPortion(h, shown(), 100)).toEqual({ status: "unchanged" });
    expect(await correctPortion(h, shown(), 0)).toEqual({ status: "not_sent", reason: "amount" });
    vi.stubGlobal("navigator", { onLine: false });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "offline" });
    expect(post).not.toHaveBeenCalled();
    await untouched();
  });

  it("while a note cannot reach the account", async () => {
    await saveExtraNote(DATE, ID, "typed");
    mocks.sync.mockRejectedValue(new Error("down"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "note_waiting" });
    expect(await allOps(h)).toHaveLength(1);
    expect(card().note).toBe("typed");
    expect(post).not.toHaveBeenCalled();
  });

  it("while the entry is being saved by something else", async () => {
    const release = claimCommit(ID, Promise.resolve());
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "busy" });
    release();
    expect(post).not.toHaveBeenCalled();
    expect(await acquireCommitLock(ID)).not.toBeNull();
  });

  it("when the entry moved under the sheet, and shows what it holds", async () => {
    await putRow(h, "log_entries", ID, row(5, 130));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "changed_here" });
    expect(card()).toMatchObject({ rev: 5, grams: 130, portionLabel: "130 g" });
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ["a photo entry", { method: "photo" }], ["a kept photo", { media_ref: "x" }],
    ["another day", { local_date: "2026-12-12" }], ["an unread note", { note: undefined }],
    ["two foods", { items: [item(100), item(50, { id: REF, seq: 2 })] }],
    ["no catalog revision", { items: [item(100, { food_revision_id: null })] }],
    ["a recipe serving", { items: [item(100, { nutrition_partial: false })] }],
  ])("for %s", async (_name, over) => {
    const { note, ...rest } = row(4, 100, over);
    await putRow(h, "log_entries", ID, note === undefined ? rest : { ...rest, note });
    expect(await canCorrect(h, shown())).toBe(false);
    expect((await correctPortion(h, shown(), 150)).status).toBe("not_sent");
    expect(post).not.toHaveBeenCalled();
  });
});

describe("a delete or another account during the request", () => {
  it("does not bring back an entry deleted meanwhile", async () => {
    serverHolds(row(5, 150));
    post.mockImplementation(async () => {
      await markDeleted(h, ID, { userId: h.userId });
      removeExtra(DATE, ID);
      return Response.json(answer(5, 150));
    });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "removed" });
    expect(getDay(DATE)?.extras ?? []).toEqual([]);
    expect(await mirror()).toMatchObject({ rev: 4 });
  });

  it("writes nothing for either account after a switch", async () => {
    post.mockImplementation(async () => {
      unbindAccount();
      bindAccount(OTHER_USER);
      return Response.json(answer(5, 150));
    });
    await expect(correctPortion(h, shown(), 150)).rejects.toBeInstanceOf(AccountChanged);
    expect(getDay(DATE)?.extras ?? []).toEqual([]);
    expect(mocks.read).not.toHaveBeenCalled();
    h = bindAccount(h.userId);
    expect(await mirror()).toEqual(row(4, 100));
  });

  it("stops when the session belongs to another account", async () => {
    reply({ error: "account_mismatch" }, 409);
    await expect(correctPortion(h, shown(), 150)).rejects.toBeInstanceOf(AccountChanged);
    await untouched();
  });
});

describe("the simple entries it takes", () => {
  it("takes one synced, weighed, measured food", () => {
    expect(correctableItem(CARD)?.id).toBe(ITEM);
    const [only] = CARD.items!;
    for (const over of [{ rev: undefined }, { localOnly: true }, { massUnknown: true }, { nutritionPartial: true },
      { items: undefined }, { items: [only, { ...only, id: REF }] }, { items: [{ ...only, grams: null }] },
      { items: [{ ...only, snapshot: {} }] }, { items: [{ ...only, food_ref_id: "local:bread" }] }]) {
      expect(correctableItem({ ...CARD, ...over } as LoggedFood)).toBeNull();
    }
  });

  it("reads typed grams", () => {
    expect(["150", " 82.5 ", "82,5", "0.1", "5000"].map(parseGrams)).toEqual([150, 82.5, 82.5, 0.1, 5000]);
    expect(["", "0", "-5", "1.25", "5001", "1e3", "12 g", "NaN"].map(parseGrams)).toEqual(Array(8).fill(null));
  });
});

describe("the card's own words when an entry opens", () => {
  const hold = async (over: object, grams: number) => {
    removeExtra(DATE, ID);
    const held = { ...CARD, ...over, items: [{ ...CARD.items![0], grams }] } as LoggedFood;
    addExtra(DATE, held);
    await putRow(h, "log_entries", ID, row(4, grams));
    await settleCardAmount(h, { entryId: ID, date: DATE, item: held.items![0] });
    return held;
  };

  it.each([
    ["a portion that still agrees", {}, 100],
    ["a logged meal, whose total is kept to the whole gram", { foodId: "meal", grams: 118, portionLabel: "1 bowl" }, 117.5],
    ["a card behind a newer row", { rev: 3 }, 150],
  ])("stay for %s", async (_name, over, grams) => {
    const held = await hold(over, grams);
    expect(card()).toEqual(held);
  });

  it("follow an amount that moved without them, and never outside the demo", async () => {
    vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "");
    const held = await hold({}, 150);
    expect(card()).toEqual(held);
    vi.stubEnv("NEXT_PUBLIC_CRAFT_DEMO", "1");
    await hold({}, 150);
    expect(card()).toMatchObject({ grams: 150, portionLabel: "150 g", note: "felt fine", rev: 4 });
    expect(await allOps(h)).toEqual([]);
  });
});
