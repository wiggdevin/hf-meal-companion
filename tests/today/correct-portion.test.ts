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
import { CATALOG_REF, makePortionCard, makePortionRow, PORTION_ID, PORTION_ITEM_ID, portionItem, portionValue } from "./_fixtures";

const mocks = vi.hoisted(() => ({ read: vi.fn(), sync: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) }) }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<typeof import("@/lib/sync/client")>()), syncOnce: mocks.sync }));

const DATE = "2026-12-13", EATEN = "2026-12-13T12:34:56.789+00:00", OTHER_USER = "99999999-9999-4999-8999-999999999999";
const CARD = makePortionCard(DATE, EATEN);
const row = (rev: number, grams: number, extra: object = {}) => makePortionRow(rev, grams, DATE, EATEN, extra);
const answer = (rev: number, grams: number, extra: object = {}) => ({
  status: "ok", entry_id: PORTION_ID, rev, items: [portionItem(grams, { qty: grams, unit: "g", portion_id: null })],
  totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...extra,
});
let h: AccountHandle;
const post = vi.fn();
const card = () => getDay(DATE)!.extras!.find((e) => e.id === PORTION_ID)!;
const shown = () => ({ entryId: PORTION_ID, date: DATE, item: CARD.items![0] });
const mirror = async () => (await getRow(h, "log_entries", PORTION_ID)) as Record<string, never> & { rev: number };
const reply = (body: unknown, status = 200) => post.mockResolvedValue(Response.json(body, { status }));
const serverHolds = (data: unknown) => mocks.read.mockResolvedValue({ data, error: null });
const sent = () => JSON.parse(post.mock.calls[0][1].body as string);
const untouched = async () => { expect(card()).toEqual(CARD); expect(await mirror()).toEqual(row(4, 100)); expect(await allOps(h)).toEqual([]); };
const resetEntry = async () => {
  h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); __resetStoreCache();
  post.mockReset(); mocks.read.mockReset(); mocks.sync.mockReset();
  if (getDay(DATE)?.extras?.some((e) => e.id === PORTION_ID)) removeExtra(DATE, PORTION_ID);
  addExtra(DATE, CARD); await putRow(h, "log_entries", PORTION_ID, row(4, 100)); serverHolds(row(4, 100));
};

beforeEach(async () => {
  vi.resetAllMocks(); vi.stubGlobal("navigator", { onLine: true }); vi.stubGlobal("fetch", post);
  vi.spyOn(console, "warn").mockImplementation(() => undefined); await resetEntry();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("correctPortion", () => {
  it("corrects weighed account food, catalog entry in place, tolerates failed read-back, and sequences notes", async () => {
    const own = (g: number) => portionItem(g, { food_revision_id: null, portion_id: null, was_edited: false,
      snapshot: { energy_kcal: { ...portionValue(g, "kcal"), source: "user", revision_id: null } } });
    await putRow(h, "log_entries", PORTION_ID, row(4, 100, { items: [own(100)] })); expect(await canCorrect(h, shown())).toBe(true);
    const items = [{ ...own(150), qty: 150, unit: "g", was_edited: true }];
    reply(answer(5, 150, { items })); serverHolds(row(5, 150, { items }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(sent().items[0]).toMatchObject({ food_revision_id: null, grams: 150, was_edited: true });
    await resetEntry(); reply(answer(5, 150)); serverHolds(row(5, 150, { items: [portionItem(150, { qty: 150, unit: "g", portion_id: null })] }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(post.mock.calls[0][0]).toBe("/api/log/commit");
    expect(sent()).toEqual({ entry_id: PORTION_ID, base_rev: 4, eaten_at: EATEN, tz: "UTC", local_date: DATE, slot: "meal-2", method: "search",
      title: "My toast", note: "felt fine",
      items: [{
        id: PORTION_ITEM_ID, seq: 1, food_ref_id: CATALOG_REF, food_revision_id: 71,
        grams: 150, qty: 150, unit: "g", portion_id: null, was_edited: true,
      }],
    });
    expect(logCommitRequestSchema.safeParse(sent()).success).toBe(true);
    expect([getDay(DATE)!.extras!.length, entryMacros(card()).kcal]).toEqual([1, 300]);
    expect(card()).toMatchObject({ id: PORTION_ID, rev: 5, grams: 150, portionLabel: "150 g", macros: { kcal: 300, protein: 15, carbs: 60, fat: 3 } });
    await resetEntry(); reply(answer(5, 150)); mocks.read.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(await mirror()).toMatchObject({ rev: 5, title: "My toast", items: [{ grams: 150 }] });
    await resetEntry(); serverHolds(row(5, 150, { items: [portionItem(150)] }));
    let note!: Promise<void>; post.mockImplementation(async () => { note = saveExtraNote(DATE, PORTION_ID, "better with butter"); return Response.json(answer(5, 150)); });
    await correctPortion(h, shown(), 150); await note;
    expect(await allOps(h)).toMatchObject([{ kind: "update", base_rev: 5, payload: { note: "better with butter", items: [{ id: PORTION_ITEM_ID, grams: 150 }] } }]);
    await resetEntry();
    await enqueue(h, {
      op_id: crypto.randomUUID(), entity: "log_entries", entity_id: PORTION_ID,
      kind: "update", base_rev: 4, payload: row(4, 100, { note: "typed" }), client_ts: EATEN,
    });
    mocks.sync.mockImplementation(async () => {
      for (const op of await allOps(h)) await deleteOp(h, op.op_id);
      await putRow(h, "log_entries", PORTION_ID, row(5, 100, { note: "typed" }));
    });
    reply(answer(6, 150)); serverHolds(row(6, 150, { note: "typed" }));
    expect((await correctPortion(h, shown(), 150)).status).toBe("corrected"); expect(sent()).toMatchObject({ base_rev: 5, note: "typed" });
  });

  it("reconciles conflicts/replays, network timeouts, and deletes/account switches", async () => {
    reply({ status: "conflict", current_rev: 5, entity: {} }, 409); serverHolds(row(5, 80, { note: "theirs" }));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "changed_elsewhere", grams: 80 });
    expect(card()).toMatchObject({ rev: 5, grams: 80, note: "theirs", macros: { kcal: 160 } });
    await resetEntry(); reply(answer(5, 120, { replayed: true })); serverHolds(row(5, 120));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "changed_elsewhere", grams: 120 });
    await resetEntry(); reply(answer(5, 150, { replayed: true })); mocks.read.mockResolvedValue({ data: null, error: { message: "down" } });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" }); await untouched();
    await resetEntry(); post.mockRejectedValue(new TypeError("network"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" }); await untouched();
    serverHolds(row(5, 150)); expect(await correctPortion(h, shown(), 150)).toEqual({ status: "corrected", grams: 150 });
    expect(opIdFor(PORTION_ID, JSON.parse(post.mock.calls[1][1].body).base_rev)).toBe(opIdFor(PORTION_ID, sent().base_rev));
    await resetEntry(); post.mockRejectedValue(new TypeError("network")); mocks.read.mockRejectedValue(new TypeError("network"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "unconfirmed" });
    expect(await recordFor(h, PORTION_ID)).toMatchObject({ state: "needs_reconcile", request: undefined });
    await resetEntry(); serverHolds(row(5, 150));
    post.mockImplementationOnce(async () => { await markDeleted(h, PORTION_ID, { userId: h.userId }); removeExtra(DATE, PORTION_ID); return Response.json(answer(5, 150)); });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "removed" }); expect(await mirror()).toMatchObject({ rev: 4 });
    await resetEntry(); post.mockImplementationOnce(async () => { unbindAccount(); bindAccount(OTHER_USER); return Response.json(answer(5, 150)); });
    await expect(correctPortion(h, shown(), 150)).rejects.toBeInstanceOf(AccountChanged); expect(mocks.read).not.toHaveBeenCalled();
    h = bindAccount(h.userId); expect(await mirror()).toEqual(row(4, 100));
    reply({ error: "account_mismatch" }, 409); await expect(correctPortion(h, shown(), 150)).rejects.toBeInstanceOf(AccountChanged); await untouched();
  });

  it.each([
    [409, { status: "stale_revision", food_ref_id: CATALOG_REF, revision_id: 71 }, "stale_food"],
    [422, { status: "invalid", issues: [] }, "refused"], [401, { error: "unauthorized" }, "refused"], [429, { error: "slow down" }, "refused"],
    [500, { error: "x" }, "unconfirmed"], [408, null, "unconfirmed"], [200, { odd: true }, "unconfirmed"],
  ])("leaves entry untouched on HTTP %i", async (status, body, outcome) => {
    reply(body, status); expect(await correctPortion(h, shown(), 150)).toEqual({ status: outcome }); await untouched();
  });

  it.each(["deleted", "gone"])("removes card when %s", async (status) => {
    reply({ status }, status === "gone" ? 410 : 409); serverHolds({ ...row(5, 100), deleted_at: EATEN });
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "removed" }); expect(getDay(DATE)?.extras ?? []).toEqual([]);
  });

  it("blocks invalid/offline/busy/note-waiting/stale/ineligible sends and settles card words", async () => {
    vi.stubEnv("NODE_ENV", "production"); expect(await canCorrect(h, shown())).toBe(true);
    expect([await correctPortion(h, shown(), 100), await correctPortion(h, shown(), 0)])
      .toEqual([{ status: "unchanged" }, { status: "not_sent", reason: "amount" }]);
    vi.stubGlobal("navigator", { onLine: false }); expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "offline" });
    vi.stubGlobal("navigator", { onLine: true }); const release = claimCommit(PORTION_ID, Promise.resolve());
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "busy" });
    release(); expect(await acquireCommitLock(PORTION_ID)).not.toBeNull();
    await saveExtraNote(DATE, PORTION_ID, "typed"); mocks.sync.mockRejectedValue(new Error("down"));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "note_waiting" });
    await deleteOp(h, (await allOps(h))[0].op_id); await putRow(h, "log_entries", PORTION_ID, row(5, 130));
    expect(await correctPortion(h, shown(), 150)).toEqual({ status: "not_sent", reason: "changed_here" });
    expect(card()).toMatchObject({ rev: 5, grams: 130, portionLabel: "130 g" }); expect(post).not.toHaveBeenCalled();
    for (const over of [{ method: "photo" }, { media_ref: "x" }, { local_date: "2026-12-12" }, { note: undefined },
      { items: [portionItem(100), portionItem(50, { id: CATALOG_REF, seq: 2 })] }, { items: [portionItem(100, { food_revision_id: null })] },
      { items: [portionItem(100, { nutrition_partial: false })] }]) {
      const { note, ...rest } = row(4, 100, over);
      await putRow(h, "log_entries", PORTION_ID, note === undefined ? rest : { ...rest, note });
      expect(await canCorrect(h, shown())).toBe(false); expect((await correctPortion(h, shown(), 150)).status).toBe("not_sent");
    }
    expect(correctableItem(CARD)?.id).toBe(PORTION_ITEM_ID);
    const [only] = CARD.items!;
    for (const over of [{ rev: undefined }, { localOnly: true }, { massUnknown: true }, { nutritionPartial: true },
      { items: undefined }, { items: [only, { ...only, id: CATALOG_REF }] }, { items: [{ ...only, grams: null }] },
      { items: [{ ...only, snapshot: {} }] }, { items: [{ ...only, food_ref_id: "local:bread" }] }]) expect(correctableItem({ ...CARD, ...over } as LoggedFood)).toBeNull();
    expect(["150", " 82.5 ", "82,5", "0.1", "5000"].map(parseGrams)).toEqual([150, 82.5, 82.5, 0.1, 5000]);
    expect(["", "0", "-5", "1.25", "5001", "1e3", "12 g", "NaN"].map(parseGrams)).toEqual(Array(8).fill(null));
    await resetEntry();
    const hold = async (over: object, grams: number) => {
      removeExtra(DATE, PORTION_ID); const held = { ...CARD, ...over, items: [{ ...only, grams }] } as LoggedFood;
      addExtra(DATE, held); await putRow(h, "log_entries", PORTION_ID, row(4, grams));
      await settleCardAmount(h, { entryId: PORTION_ID, date: DATE, item: held.items![0] }); return held;
    };
    for (const [over, g] of [[{}, 100], [{ foodId: "meal", grams: 118, portionLabel: "1 bowl" }, 117.5], [{ rev: 3 }, 150]] as const) {
      const held = await hold(over, g); expect(card()).toEqual(held);
    }
    await hold({}, 150); expect(card()).toMatchObject({ grams: 150, portionLabel: "150 g", note: "felt fine", rev: 4 });
  });
});
