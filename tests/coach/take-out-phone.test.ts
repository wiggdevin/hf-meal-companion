// @vitest-environment jsdom
/** The coach takes foods out of a logged meal: what the phone sends, what the card says then, and Undo with the same foods, words and marks. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction, UNDONE_REASON } from "@/lib/coach/apply-client";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
import { projectPulledEntry } from "@/lib/log/pulled-entry";
import { reconcileFromServer } from "@/lib/log/reconcile";
import { __resetStoreCache, addExtra, getDay } from "@/lib/store";
import { putRow } from "@/lib/sync/idb";
import type { LoggedFood, LoggedItem } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { makePortionCard, makePortionRow, PORTION_ID, PORTION_ITEM_ID, portionItem } from "@/tests/today/_fixtures";
import { STAMP } from "./fixtures/rules-stamp";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }) }) }) }));
vi.mock("@/lib/recipes-client", async (o) => ({ ...(await o<typeof import("@/lib/recipes-client")>()), loadPartialRecipeRefIds: async () => new Set() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<typeof import("@/lib/sync/client")>()), syncOnce: vi.fn() }));
vi.mock("@/lib/coach/undo-client", async (o) => ({ ...(await o<object>()), startRecording: vi.fn() }));

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", EATEN = "2026-12-13T12:34:56.789+00:00", COMMIT = "/api/log/commit";
const RICE_ID = "77777777-7777-4777-8777-777777777777", RICE_REF = "66666666-6666-4666-8666-666666666666", SALT_ID = "77777777-7777-4777-8777-777777777778", SALT_REF = "66666666-6666-4666-8666-666666666667";
const RICE_ROW = portionItem(200, { id: RICE_ID, seq: 2, food_ref_id: RICE_REF, qty: 1, unit: "cup", portion_id: 9, was_edited: false, confidence: 0.8 }), BREAD_ROW = portionItem(100, { was_edited: false }), SALT_ROW = portionItem(10, { id: SALT_ID, seq: 3, food_ref_id: SALT_REF, qty: 10, unit: "g", portion_id: null });
const BREAD = makePortionCard(DATE, EATEN).items![0], RICE = { ...BREAD, id: RICE_ID, seq: 2, food_ref_id: RICE_REF, foodId: "catalog:9", grams: 200, qty: 1, unit: "cup", name: "Rice, white, cooked", portionLabel: "1 × cup", snapshot: RICE_ROW.snapshot, macros: { kcal: 400, protein: 20, carbs: 80, fat: 4 } } as LoggedItem;
const SALT = { ...RICE, id: SALT_ID, seq: 3, food_ref_id: SALT_REF, foodId: "catalog:10", grams: 10, qty: 10, unit: "g", name: "Salt", portionLabel: "10 g", snapshot: SALT_ROW.snapshot, macros: { kcal: 20, protein: 1, carbs: 4, fat: 0.2 } } as LoggedItem;
const CARD = makePortionCard(DATE, EATEN, { foodId: "meal", name: "Lunch", portionLabel: "3 items", qty: 1, grams: 310, macros: { kcal: 620, protein: 31, carbs: 124, fat: 6.2 }, items: [BREAD, RICE, SALT], flags: ["Rice, white, cooked", "rice", "gluten"] }) as LoggedFood;
type Row = Record<string, unknown> & { rev: number; title: string | null; items: Record<string, unknown>[] };
let row: Row, sent: { base_rev: number; title: string | null; items: Record<string, unknown>[] }[], mode: "ok" | "lost" | "refused" | "stale", flagged: { path: string; message: string }[] | undefined;
/** The server saves what it is sent, as the commit route does: the foods that are not sent are gone. */
const online = () => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url) !== COMMIT) return Response.json({ undos: [], next: null });
  const body = JSON.parse(String(init!.body)); sent = [...sent, body];
  if (mode === "refused") return Response.json({ status: "invalid" }, { status: 422 }); if (mode === "stale") return Response.json({ status: "stale_revision" }, { status: 409 });
  if (body.base_rev !== row.rev) return Response.json({ status: "conflict" }, { status: 409 });
  row = { ...row, rev: row.rev + 1, title: body.title, items: body.items.map((i: { grams: number }) => ({ ...portionItem(i.grams), ...i })) }; if (mode === "lost") throw new TypeError("connection lost");
  return Response.json({ status: "ok", entry_id: PORTION_ID, rev: row.rev, items: row.items, totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 }, ...(flagged ? { flagged } : {}) });
}));
const fresh = (card: LoggedFood) => { __resetStoreCache(); localStorage.clear(); addExtra(DATE, card); };
const here = async (card = CARD) => { fresh(card); await putRow(currentAccountOrNull()!, "log_entries", PORTION_ID, row); };
const rice = { name: "Rice, white, cooked", itemId: RICE_ID }, salt = { name: "Salt", itemId: SALT_ID }, bread = { name: "Bread", itemId: PORTION_ITEM_ID };
const action = (foods: object[], over: object = {}) => ({ actionId: crypto.randomUUID(), kind: "remove_logged_food", entryId: PORTION_ID, what: "Lunch at 12:34", foods, flagged: [], ...over }) as CoachAction;
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC" });
const why = async (a: CoachAction) => { const r = await run(a); return r.status === "failed" ? r.reason : r.status; };
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const card = () => getDay(DATE)!.extras!.find((e) => e.id === PORTION_ID)!, foods = () => card().items!.map((i) => `${i.name}: ${i.portionLabel}`);
const ALL = ["Bread: 2 × slice", "Rice, white, cooked: 1 × cup", "Salt: 10 g"];
beforeEach(async () => {
  resetApplyState(); await resetTestAccount(A); bindAccount(A); [sent, mode, flagged] = [[], "ok", undefined]; online();
  row = makePortionRow(4, 100, DATE, EATEN, { title: "Lunch", items: [BREAD_ROW, RICE_ROW, SALT_ROW] }) as never; mocks.read.mockImplementation(async () => ({ data: row, error: null })); await here();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("on the phone", () => {
  it("takes a food out with one write, and puts it back once as it was", async () => {
    flagged = [{ path: "items.0", message: "blocked:allergen:gluten" }];
    const a = action([rice]), done = await run(a); expect(done).toMatchObject({ status: "applied", token: { kind: "remove_logged_food", date: DATE, entryId: PORTION_ID } }); expect(JSON.stringify(done), "the nutrients come from the server again").not.toContain("snapshot");
    expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ base_rev: 4, title: "Lunch", note: "felt fine" }); expect(sent[0].items).toMatchObject([{ id: PORTION_ITEM_ID, seq: 1, grams: 100, qty: 2, unit: "slice", portion_id: 5, was_edited: false }, { id: SALT_ID, seq: 3, grams: 10, unit: "g" }]);
    expect(foods()).toEqual([ALL[0], ALL[2]]); expect(card()).toMatchObject({ name: "Lunch", portionLabel: "2 items", qty: 1, grams: 110, flags: ["gluten"], note: "felt fine" }); expect(card().macros.kcal).toBe(220);
    expect(await run(a), "the same card again").toMatchObject({ status: "applied" }); expect(sent).toHaveLength(1); flagged = undefined;
    await takeBack(a, done); expect(sent[1].items).toMatchObject([{ id: PORTION_ITEM_ID }, { id: RICE_ID, seq: 2, food_ref_id: RICE_REF, food_revision_id: 71, grams: 200, qty: 1, unit: "cup", portion_id: 9, was_edited: false, confidence: 0.8 }, { id: SALT_ID }]);
    expect(foods()).toEqual(ALL); expect(card()).toMatchObject({ portionLabel: "3 items", grams: 310, flags: CARD.flags }); expect(card().items![1]).toMatchObject({ foodId: "catalog:9", macros: { kcal: 400 } }); expect(card().macros.kcal).toBe(620); expect(await run(a)).toEqual({ status: "failed", reason: UNDONE_REASON });
  });
  it("takes two foods out, and says one item for the rest", async () => {
    const a = action([salt, rice]), done = await run(a); expect(done).toMatchObject({ status: "applied" }); expect(foods()).toEqual([ALL[0]]); expect(card()).toMatchObject({ portionLabel: "1 item", grams: 100, flags: undefined, macros: { kcal: 200 } });
    await takeBack(a, done); expect(foods()).toEqual(ALL);
  });
  it("gives the meal a name without the food, and the old one back", async () => {
    const title = { was: "Toast and rice", now: "Bread & Salt" }; row = { ...row, title: title.was }; await here({ ...CARD, name: title.was }); const a = action([rice], { title }), done = await run(a);
    expect(sent[0].title).toBe("Bread & Salt"); expect(card().name).toBe("Bread & Salt"); await takeBack(a, done); expect(sent[1].title).toBe("Toast and rice"); expect(card().name).toBe("Toast and rice");
    row = { ...row, title: "Mum's lunch" }; await here({ ...CARD, name: "Mum's lunch", rev: row.rev }); const b = action([rice], { title }), again = await run(b); expect(sent[2].title, "they gave it another name since").toBe("Mum's lunch"); await takeBack(b, again); expect(sent[3].title).toBe("Mum's lunch");
    row = { ...row, title: null }; await here({ ...CARD, name: "Bread, Rice, white, cooked & Salt", rev: row.rev }); const c = action([rice]), last = await run(c); expect(card().name, "a name that the phone made of the foods").toBe("Bread & Salt"); await takeBack(c, last); expect(card().name).toBe("Bread, Rice, white, cooked & Salt");
  });
  it("keeps the marks when the food rules could not be read", async () => {
    flagged = [{ path: "items.0", message: "unverified:food_rules:Your food rules could not be checked." }]; expect(await run(action([rice]))).toMatchObject({ status: "applied" }); expect(card().flags).toEqual(CARD.flags);
  });
  it("never takes a mark off that another food needs, when Undo brings a food back", async () => {
    const gluten = [{ path: "items.0", message: "blocked:allergen:gluten" }], a = action([bread]), first = await run(a), b = action([salt]), second = await run(b); expect(card().flags, "the rice alone").toBeUndefined();
    flagged = gluten; await takeBack(a, first); expect(card().flags).toContain("gluten"); await takeBack(b, second); expect(foods()).toEqual(ALL); expect(card().flags).toContain("gluten");
    await here({ ...CARD, flags: undefined, rev: row.rev }); const c = action([rice]), third = await run(c); expect(card().flags, "a rule that is new").toEqual(["gluten"]); await takeBack(c, third); expect(card().flags).toEqual(["gluten"]);
    flagged = undefined; await here({ ...CARD, flags: undefined, rev: row.rev }); const d = action([rice]), last = await run(d); fresh({ ...card(), flags: ["gluten"] }); flagged = [{ path: "items.0", message: "unverified:food_rules:Your food rules could not be checked." }]; await takeBack(d, last); expect(card().flags, "the rules cannot be read").toEqual(["gluten"]);
  });
  it("says which food was gone already", async () => {
    const less = [BREAD_ROW, RICE_ROW]; row = { ...row, items: less }; await here({ ...CARD, items: [BREAD, RICE], portionLabel: "2 items" });
    expect(await run(action([rice, salt]))).toMatchObject({ status: "applied", token: { foods: [{ sent: { id: RICE_ID } }] }, notices: ["Salt is not in this meal any more."] }); expect(foods()).toEqual([ALL[0]]);
  });
  it("says why it did not save, each time", async () => {
    expect(await why(action([rice], { entryId: RICE_ID }))).toBe("That entry is not on this phone."); expect(await why(action([rice, bread, salt]))).toBe("There is no other food left in this meal. Ask me to delete it.");
    addExtra(DATE, { ...CARD, id: RICE_REF, rev: undefined }); expect(await why(action([rice], { entryId: RICE_REF }))).toContain("still being saved"); fresh({ ...CARD, nutritionPartial: true }); expect(await why(action([rice]))).toBe("I cannot take a food out of this meal. Delete the meal and log it again."); await here();
    vi.stubGlobal("navigator", { onLine: false }); expect(await why(action([rice]))).toContain("You are offline"); vi.stubGlobal("navigator", { onLine: true }); expect(sent).toHaveLength(0);
    mode = "refused"; expect(await why(action([rice]))).toBe("That did not save. Nothing changed."); mode = "stale"; expect(await why(action([rice]))).toContain("changed after you logged it, so I cannot take one out"); expect(foods()).toEqual(ALL);
    mode = "ok"; row = { ...row, rev: 6 }; const other = { ...row, rev: 7, items: [BREAD_ROW, SALT_ROW] }; mocks.read.mockImplementation(async () => ({ data: other, error: null })); expect(await why(action([bread])), "another phone took the rice out first").toContain("changed in the meantime"); expect(foods()).toEqual([ALL[0], ALL[2]]);
  });
  it("takes a food out also when its amount changed since", async () => {
    row = { ...row, items: [BREAD_ROW, { ...RICE_ROW, grams: 80, qty: 80, unit: "g", portion_id: null, was_edited: true }, SALT_ROW] }; await here({ ...CARD, items: [BREAD, { ...RICE, grams: 80, qty: 80, unit: "g", portionLabel: "80 g" }, SALT] });
    const a = action([rice]), done = await run(a); expect(done).toMatchObject({ status: "applied" }); await takeBack(a, done); expect(row.items[1]).toMatchObject({ id: RICE_ID, grams: 80, unit: "g" }); expect(foods()[1]).toBe("Rice, white, cooked: 80 g");
  });
  it("counts an answer that got lost when the food is gone, and can undo it", async () => {
    mode = "lost"; const a = action([rice]), done = await run(a); expect(done).toMatchObject({ status: "applied" }); expect(row.items).toHaveLength(2); expect(foods()).toHaveLength(2); mode = "ok"; await takeBack(a, done); expect(foods()).toEqual(ALL);
  });
  it("finds out on the next tap that it was saved", async () => {
    mode = "lost"; mocks.read.mockResolvedValue({ data: null, error: { message: "down" } }); const a = action([rice]); expect(await why(a)).toContain("may not be saved"); mode = "ok"; mocks.read.mockImplementation(async () => ({ data: row, error: null }));
    await reconcileFromServer(currentAccountOrNull()!, PORTION_ID); expect(foods(), "the next sync").toHaveLength(2); expect(await run(a)).toEqual({ status: "applied", notices: ["Rice, white, cooked is not in this meal any more. Nothing was changed now."] }); expect(sent).toHaveLength(1);
  });
  it("puts the food back beside what changed since, and not a second time", async () => {
    const a = action([rice]), done = await run(a); row = { ...row, rev: 9, items: [{ ...BREAD_ROW, grams: 50, qty: 50, unit: "g", portion_id: null, was_edited: true }, SALT_ROW] }; await reconcileFromServer(currentAccountOrNull()!, PORTION_ID);
    vi.stubGlobal("navigator", { onLine: false }); await expect(takeBack(a, done)).rejects.toThrow("You are offline, so nothing changed."); vi.stubGlobal("navigator", { onLine: true }); mode = "stale"; await expect(takeBack(a, done)).rejects.toThrow("Log it on its own."); mode = "ok";
    await takeBack(a, done); expect(foods()).toEqual(["Bread: 50 g", ALL[1], ALL[2]]); expect(card().macros.kcal).toBe(520); const count = sent.length;
    const b = action([rice]), again = await run(b); row = { ...row, rev: 20, items: [BREAD_ROW, RICE_ROW, SALT_ROW] }; await here(); await takeBack(b, again); expect(sent, "it is there already").toHaveLength(count + 1);
    const c = action([rice]), gone = await run(c); fresh({ ...CARD, id: "x" }); await expect(takeBack(c, gone)).rejects.toThrow("That entry is not on this phone.");
  });
  it("knows the food by what the server said, on a phone that has no names", async () => {
    const unnamed = "Added on another device"; await here({ ...CARD, items: [BREAD, { ...RICE, name: unnamed }, SALT] }); const a = action([rice]), done = await run(a); await takeBack(a, done); expect(foods()).toEqual(ALL);
  });
  it("shows the meal without the food on their other phone too", async () => {
    const pulled = (items: object[], days = { [DATE]: { date: DATE, extras: [CARD] } }) => projectPulledEntry(days as never, PORTION_ID, { ...row, rev: 5, items })[DATE].extras![0];
    expect(pulled([BREAD_ROW, SALT_ROW])).toMatchObject({ name: "Lunch", portionLabel: "2 items", grams: 110, macros: { kcal: 220 }, items: [{ name: "Bread" }, { name: "Salt" }] });
    const typed = { ...CARD, foodId: BREAD.foodId }; expect(pulled([BREAD_ROW, SALT_ROW], { [DATE]: { date: DATE, extras: [typed] } }), "a typed meal has the id of its first food").toMatchObject({ portionLabel: "2 items", grams: 110, macros: { kcal: 220 } });
    const less = { ...CARD, items: [BREAD, SALT], portionLabel: "2 items", grams: 110, macros: { ...CARD.macros, kcal: 220 } }; expect(pulled([RICE_ROW, SALT_ROW, BREAD_ROW], { [DATE]: { date: DATE, extras: [less] } })).toMatchObject({ portionLabel: "3 items", grams: 310, macros: { kcal: 620 }, items: [{ name: "Bread" }, { id: RICE_ID }, { name: "Salt" }] });
  });
  it("writes nothing for another account", async () => {
    unbindAccount(); await resetTestAccount(B); bindAccount(B); expect(await run(action([rice]))).toEqual({ status: "failed", reason: OTHER_ACCOUNT_REASON }); expect(sent).toEqual([]);
  });
});
