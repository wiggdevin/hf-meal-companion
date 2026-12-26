/** The amounts of foods in a meal of several: the others stay as they are, and Undo writes the old amounts as they were. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { logCommitRequestSchema } from "@/lib/log/contract";
import { correctableItems, correctPortions, type ShownAmounts } from "@/lib/log/correct-portion";
import type { PortionWords } from "@/lib/log/mass";
import { entryPatchFromRow } from "@/lib/log/reconcile";
import { entryMacros } from "@/lib/resolve";
import { __resetStoreCache, addExtra, getDay } from "@/lib/store";
import { getRow, putRow } from "@/lib/sync/idb";
import type { LoggedFood } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { CATALOG_REF, makePortionCard, makePortionRow, PORTION_ID, PORTION_ITEM_ID, portionItem } from "./_fixtures";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) }) }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<typeof import("@/lib/sync/client")>()), syncOnce: vi.fn() }));

const DATE = "2026-12-13", EATEN = "2026-12-13T12:34:56.789+00:00", RICE_ID = "77777777-7777-4777-8777-777777777777", RICE_REF = "66666666-6666-4666-8666-666666666666";
const rice = (extra: object = {}) => portionItem(200, { id: RICE_ID, seq: 2, food_ref_id: RICE_REF, qty: 1, unit: "cup", portion_id: 9, was_edited: false, confidence: 0.8, ...extra });
const row = (rev: number, bread: object, extra: object = {}) => makePortionRow(rev, 100, DATE, EATEN, { items: [bread, rice()], ...extra });
const BREAD = makePortionCard(DATE, EATEN).items![0];
const CARD = makePortionCard(DATE, EATEN, { foodId: "meal", portionLabel: "2 items", qty: 1, grams: 300, macros: { kcal: 600, protein: 30, carbs: 120, fat: 6 },
  items: [BREAD, { ...BREAD, id: RICE_ID, seq: 2, food_ref_id: RICE_REF, grams: 200, qty: 1, unit: "cup", name: "Rice", portionLabel: "1 × cup", snapshot: rice().snapshot, macros: { kcal: 400, protein: 20, carbs: 80, fat: 4 } }] }) as LoggedFood;
let h: AccountHandle; const post = vi.fn(), card = () => getDay(DATE)!.extras!.find((e) => e.id === PORTION_ID)!;
const shown = (grams: number | null, riceGrams?: number, words?: PortionWords): ShownAmounts => ({ entryId: PORTION_ID, date: DATE, foods: 2, changes: correctableItems(card()).flatMap((item, i) => {
  const now = [grams, riceGrams][i]; return typeof now === "number" ? [{ item, grams: now, ...(words ? { words } : {}) }] : [];
}) });
/** The server saves what it is sent, as the commit route does. */
const server = (rev: number) => {
  post.mockImplementation(async (_url: string, init: RequestInit) => {
    const { items } = JSON.parse(String(init.body)), saved = items.map((i: { grams: number }) => ({ ...portionItem(i.grams), ...i }));
    mocks.read.mockResolvedValue({ data: row(rev, {}, { items: saved }), error: null });
    return Response.json({ status: "ok", entry_id: PORTION_ID, rev, items: saved, totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
  });
};
const shownOf = (entry: LoggedFood): ShownAmounts => ({ entryId: PORTION_ID, date: DATE, foods: entry.items!.length, changes: [] });
const sent = (call = 0) => JSON.parse(post.mock.calls[call][1].body as string);
beforeEach(async () => {
  vi.stubGlobal("navigator", { onLine: true }); vi.stubGlobal("fetch", post.mockReset()); h = await resetTestAccount(); globalThis.indexedDB = new IDBFactory(); __resetStoreCache();
  addExtra(DATE, CARD); await putRow(h, "log_entries", PORTION_ID, row(4, portionItem(100))); mocks.read.mockResolvedValue({ data: row(4, portionItem(100)), error: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("changes one food and sends the others as they are", async () => {
  server(5); expect(await correctPortions(h, shown(150))).toEqual({ status: "corrected", grams: 150 });
  expect(logCommitRequestSchema.safeParse(sent()).success).toBe(true); expect(sent()).toMatchObject({ base_rev: 4, title: "My toast", note: "felt fine" });
  expect(sent().items).toEqual([{ id: PORTION_ITEM_ID, seq: 1, food_ref_id: CATALOG_REF, food_revision_id: 71, grams: 150, qty: 150, unit: "g", portion_id: null, was_edited: true },
    { id: RICE_ID, seq: 2, food_ref_id: RICE_REF, food_revision_id: 71, grams: 200, qty: 1, unit: "cup", portion_id: 9, was_edited: false, confidence: 0.8 }]);
  expect(card()).toMatchObject({ rev: 5, foodId: "meal", qty: 1, grams: 350, macros: { kcal: 700 } }); expect(entryMacros(card()).kcal).toBe(700);
  expect(card().items!.map((i) => [i.name, i.grams, i.portionLabel, i.macros.kcal])).toEqual([["Bread", 150, "150 g", 300], ["Rice", 200, "1 × cup", 400]]);
});
it("changes two foods with one write, or none of them", async () => {
  server(5); expect(await correctPortions(h, shown(150, 0))).toEqual({ status: "not_sent", reason: "amount" }); expect(await correctPortions(h, shown(100, 200))).toEqual({ status: "unchanged" });
  await putRow(h, "log_entries", PORTION_ID, row(4, portionItem(100), { items: [portionItem(100), rice({ grams: 250 })] })); expect(await correctPortions(h, shown(150, 100))).toEqual({ status: "not_sent", reason: "changed_here" });
  expect(post).not.toHaveBeenCalled(); __resetStoreCache(); addExtra(DATE, { ...CARD, id: "other" }); await putRow(h, "log_entries", PORTION_ID, row(4, portionItem(100)));
  expect(await correctPortions(h, { ...shownOf(CARD), changes: [{ item: CARD.items![1], grams: 100 }, { item: CARD.items![0], grams: 50 }] })).toEqual({ status: "corrected", grams: 100 });
  expect(sent().items.map((i: { grams: number }) => i.grams)).toEqual([50, 100]); expect(post).toHaveBeenCalledOnce();
});
it("says it when only one of the two arrived", async () => {
  server(5); const asked = shown(150, 100); mocks.read.mockResolvedValue({ data: row(5, portionItem(150)), error: null }); post.mockImplementation(async () => { throw new TypeError("no answer"); });
  expect(await correctPortions(h, asked)).toEqual({ status: "changed_elsewhere", grams: 150 });
});
it("brings the old amount back in its own words", async () => {
  server(5); await correctPortions(h, shown(150)); server(6);
  expect(await correctPortions(h, shown(100, undefined, { qty: 2, unit: "slice", portionId: 5, wasEdited: false, label: "2 × slice" }))).toEqual({ status: "corrected", grams: 100 });
  expect(sent(1).items[0]).toMatchObject({ grams: 100, qty: 2, unit: "slice", portion_id: 5, was_edited: false }); expect(card()).toMatchObject({ grams: 300, macros: { kcal: 600 } });
  expect(card().items).toEqual(CARD.items!.map((i) => expect.objectContaining({ id: i.id, grams: i.grams, qty: i.qty, unit: i.unit, portionLabel: i.portionLabel, macros: i.macros })));
});
it("keeps the old words off an amount that came from another phone", async () => {
  const words = { qty: 2, unit: "slice", portionId: 5, wasEdited: false, label: "2 × slice" }, other = () => row(6, portionItem(200, { qty: 200, unit: "g", portion_id: null, was_edited: true }));
  server(5); await correctPortions(h, shown(150)); const asked = shown(100, undefined, words);
  // The server refuses it, or this phone has the other amount already.
  mocks.read.mockResolvedValue({ data: other(), error: null }); post.mockImplementation(async () => Response.json({ status: "conflict" }, { status: 409 }));
  expect(await correctPortions(h, asked)).toEqual({ status: "changed_elsewhere", grams: 200 }); expect(card().items!.map((i) => [i.grams, i.portionLabel])).toEqual([[200, "200 g"], [200, "1 × cup"]]);
  __resetStoreCache(); addExtra(DATE, { ...CARD, rev: 5 }); expect(await correctPortions(h, asked)).toEqual({ status: "not_sent", reason: "changed_here" }); expect(card().items![0]).toMatchObject({ grams: 200, portionLabel: "200 g" });
});
it("brings back an old amount with more decimals than one can type", async () => {
  await putRow(h, "log_entries", PORTION_ID, row(4, portionItem(28.35, { qty: 1, unit: "oz" }))); __resetStoreCache(); addExtra(DATE, { ...CARD, items: [{ ...BREAD, grams: 28.35, qty: 1, unit: "oz", portionLabel: "1 oz" }, CARD.items![1]] });
  server(5); expect(await correctPortions(h, shown(60))).toEqual({ status: "corrected", grams: 60 }); server(6); const words = { qty: 1, unit: "oz", portionId: null, wasEdited: false, label: "1 oz" };
  expect(await correctPortions(h, shown(28.35, undefined, words))).toEqual({ status: "corrected", grams: 28.35 }); expect(sent(1).items[0]).toMatchObject({ grams: 28.35, qty: 1, unit: "oz" });
  for (const grams of [0, -5, Number.NaN]) expect(await correctPortions(h, shown(grams, undefined, words)), `${grams}`).toEqual({ status: "not_sent", reason: "amount" }); expect(await correctPortions(h, shown(28.36))).toEqual({ status: "not_sent", reason: "amount" });
});
it("changes nothing when the meal is not the one on the card, or a food in it cannot be sent again", async () => {
  server(5); const before = shown(150);
  for (const items of [[portionItem(100)], [portionItem(100), rice(), rice({ id: CATALOG_REF, seq: 3 })], [portionItem(100, { food_ref_id: RICE_REF }), rice()], [portionItem(130), rice()]]) {
    await putRow(h, "log_entries", PORTION_ID, row(4, {}, { items })); expect(await correctPortions(h, before)).toEqual({ status: "not_sent", reason: "changed_here" });
  }
  for (const other of [{ food_revision_id: null }, { nutrition_partial: true }, { recipe_rev: 2 }, { grams: null }]) {
    await putRow(h, "log_entries", PORTION_ID, row(4, {}, { items: [portionItem(100), rice(other)] })); expect(await correctPortions(h, before), JSON.stringify(other)).toEqual({ status: "not_sent", reason: "unsupported" });
  }
  await putRow(h, "log_entries", PORTION_ID, row(4, {}, { items: [portionItem(100), rice({ id: CATALOG_REF })] })); expect(await correctPortions(h, shown(150, 100)), "one of the two is another food now").toEqual({ status: "not_sent", reason: "changed_here" });
  expect(post).not.toHaveBeenCalled(); expect((await getRow(h, "log_entries", PORTION_ID))?.rev).toBe(4);
  expect([CARD, { ...CARD, notSaved: "x" } as never, { ...CARD, nutritionPartial: true }, { ...CARD, items: [{ ...BREAD, snapshot: {} }, CARD.items![1]] }, { ...CARD, items: undefined }].map((entry) => correctableItems(entry).length)).toEqual([2, 0, 0, 1, 0]);
});
it("shows an amount that was corrected on another phone", () => {
  const fixed = portionItem(150, { qty: 150, unit: "g", portion_id: null }), patch = entryPatchFromRow(CARD, row(5, fixed));
  expect(patch).toMatchObject({ grams: 350, macros: { kcal: 700 } }); expect(patch.items!.map((i) => [i.portionLabel, i.macros.kcal])).toEqual([["150 g", 300], ["1 × cup", 400]]);
  expect(entryPatchFromRow(CARD, row(5, portionItem(100))), "nothing was corrected").not.toHaveProperty("grams");
  const fixedCard = { ...CARD, ...patch }, back = entryPatchFromRow(fixedCard, row(6, portionItem(100))), [only] = patch.items!;
  expect(back, "Undo on the other phone").toMatchObject({ grams: 300, macros: { kcal: 600 } }); expect(back.items!.map((i) => [i.portionLabel, i.macros.kcal])).toEqual([["100 g", 200], ["1 × cup", 400]]);
  expect(entryPatchFromRow({ ...fixedCard, foodId: "bread", items: [only], portionLabel: "150 g", grams: 150 }, row(6, {}, { items: [portionItem(100)] }))).toMatchObject({ grams: 100, qty: 2, portionLabel: "100 g", macros: { kcal: 200 } });
  const words = (bread: object, other: object = {}, held = CARD) => entryPatchFromRow(held, row(5, portionItem(150, { portion_id: null, was_edited: false, ...bread }), { items: [portionItem(150, { portion_id: null, was_edited: false, ...bread }), rice(other)] }));
  for (const asWritten of [{ qty: 150, unit: "g" }, { qty: 150, unit: "ml", was_edited: true }, { qty: 1, unit: "g", was_edited: true }]) expect(words(asWritten).items!.map((i) => i.portionLabel), JSON.stringify(asWritten)).toEqual(["2 × slice", "1 × cup"]);
  expect(words({ qty: 150, unit: "g" }, { grams: 200, qty: 200, unit: "g", was_edited: true }).items!.map((i) => i.portionLabel), "only the food that was corrected").toEqual(["2 × slice", "200 g"]);
  expect(words({ qty: 150, unit: "g", was_edited: true }, {}, { ...CARD, items: patch.items }), "the card has it already").not.toHaveProperty("macros");
});
