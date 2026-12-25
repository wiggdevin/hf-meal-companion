// @vitest-environment jsdom
/** The coach corrects the amount of foods in a logged meal: which food it is, what the phone sends, and Undo in the old words. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, OTHER_ACCOUNT_REASON, resetApplyState, undoCoachAction, UNDONE_REASON } from "@/lib/coach/apply-client";
import { foodNamed } from "@/lib/coach/food-names";
import { bindAccount, currentAccountOrNull, unbindAccount } from "@/lib/device/account";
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

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"], DATE = "2026-12-13", EATEN = "2026-12-13T12:34:56.789+00:00";
const RICE_ID = "77777777-7777-4777-8777-777777777777", RICE_REF = "66666666-6666-4666-8666-666666666666", COMMIT = "/api/log/commit";
const rice = (extra: object = {}) => portionItem(200, { id: RICE_ID, seq: 2, food_ref_id: RICE_REF, qty: 1, unit: "cup", portion_id: 9, was_edited: false, ...extra });
const BREAD = makePortionCard(DATE, EATEN).items![0], RICE = { ...BREAD, id: RICE_ID, seq: 2, food_ref_id: RICE_REF, grams: 200, qty: 1, unit: "cup", name: "Rice, white, cooked", portionLabel: "1 × cup", snapshot: rice().snapshot, macros: { kcal: 400, protein: 20, carbs: 80, fat: 4 } } as LoggedItem;
const CARD = makePortionCard(DATE, EATEN, { foodId: "meal", name: "Lunch", portionLabel: "2 items", qty: 1, grams: 300, macros: { kcal: 600, protein: 30, carbs: 120, fat: 6 }, items: [BREAD, RICE] }) as LoggedFood;
let row: Record<string, unknown> & { rev: number; items: Record<string, unknown>[] }, sent: { base_rev: number; items: Record<string, unknown>[] }[], mode: "ok" | "lost" | "refused";
const answer = () => Response.json({ status: "ok", entry_id: PORTION_ID, rev: row.rev, items: row.items, totals: { local_date: DATE, nutrients: [], micro_coverage_pct: 0 } });
/** The server saves what it is sent, as the commit route does. */
const online = () => vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
  if (String(url) !== COMMIT) return Response.json({ undos: [], next: null });
  const body = JSON.parse(String(init!.body)); sent = [...sent, body]; if (mode === "refused") return Response.json({ status: "invalid" }, { status: 422 });
  if (body.base_rev !== row.rev) return Response.json({ status: "conflict" }, { status: 409 });
  row = { ...row, rev: row.rev + 1, items: body.items.map((i: { grams: number }) => ({ ...portionItem(i.grams), ...i })) }; if (mode === "lost") throw new TypeError("connection lost"); return answer();
}));
const here = async () => { __resetStoreCache(); localStorage.clear(); addExtra(DATE, CARD); await putRow(currentAccountOrNull()!, "log_entries", PORTION_ID, row); };
const action = (foods: object[], over: object = {}) => ({ actionId: crypto.randomUUID(), kind: "correct_amount", entryId: PORTION_ID, what: "Lunch at 12:34", foods, flagged: [], ...over }) as CoachAction;
const run = (a: CoachAction, owner = A) => applyCoachAction(a, { owner, rules: STAMP, tz: "UTC" });
const takeBack = (a: CoachAction, done: Awaited<ReturnType<typeof run>>) => undoCoachAction(a.actionId, done.status === "applied" ? done.token ?? null : null, { owner: A });
const card = () => getDay(DATE)!.extras!.find((e) => e.id === PORTION_ID)!, amounts = () => card().items!.map((i) => i.portionLabel);
beforeEach(async () => {
  resetApplyState(); await resetTestAccount(A); bindAccount(A); [sent, mode] = [[], "ok"]; online();
  row = makePortionRow(4, 100, DATE, EATEN, { items: [portionItem(100, { was_edited: false }), rice()] }) as never; mocks.read.mockImplementation(async () => ({ data: row, error: null })); await here();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("on the phone", () => {
  it("corrects two foods with one write, shows what it was, and brings the old words back once", async () => {
    const a = action([{ name: "rice", grams: 100 }, { name: "Bread", grams: 150 }]), done = await run(a);
    expect(done).toMatchObject({ status: "applied", notices: ["Before: Rice, white, cooked 200 g, Bread 100 g."], token: { kind: "correct_amount", date: DATE, entryId: PORTION_ID } });
    expect(sent).toHaveLength(1); expect(sent[0].items).toMatchObject([{ id: PORTION_ITEM_ID, grams: 150, qty: 150, unit: "g" }, { id: RICE_ID, grams: 100, qty: 100, unit: "g" }]); expect(amounts()).toEqual(["150 g", "100 g"]); expect(card().macros.kcal).toBe(500);
    expect(await run(a), "the same card again").toMatchObject({ status: "applied" }); expect(sent).toHaveLength(1);
    await takeBack(a, done); expect(sent[1].items).toMatchObject([{ grams: 100, qty: 2, unit: "slice", portion_id: 5, was_edited: false }, { grams: 200, qty: 1, unit: "cup", portion_id: 9, was_edited: false }]);
    expect(amounts()).toEqual(["2 × slice", "1 × cup"]); expect(card().macros.kcal).toBe(600); expect(await run(a)).toEqual({ status: "failed", reason: UNDONE_REASON });
  });
  it("says which foods there are when it cannot tell, and changes nothing", async () => {
    for (const foods of [[{ name: "chicken", grams: 100 }], [{ name: "Bread", grams: 150 }, { name: "bread", grams: 160 }]]) expect(await run(action(foods))).toEqual({ status: "failed", reason: `I could not tell which food is "${foods.at(-1)!.name}". Lunch has Bread (100 g), Rice, white, cooked (200 g).` });
    expect(sent).toEqual([]);
  });
  it("says why it did not save, each time", async () => {
    const more = action([{ name: "Bread", grams: 150 }]), why = async (a = more) => { const r = await run(a); return r.status === "failed" ? r.reason : r.status; };
    expect(await why(action([{ name: "Bread", grams: 100 }]))).toBe("That is the amount that is logged already."); expect(await why(action([{ name: "Bread", grams: 150 }], { entryId: RICE_ID }))).toBe("That entry is not on this phone.");
    addExtra(DATE, { ...CARD, id: RICE_REF, rev: undefined }); expect(await why(action([{ name: "Bread", grams: 150 }], { entryId: RICE_REF }))).toContain("still being saved");
    __resetStoreCache(); localStorage.clear(); addExtra(DATE, { ...CARD, nutritionPartial: true }); expect(await why()).toContain("cannot be corrected"); await here();
    vi.stubGlobal("navigator", { onLine: false }); expect(await why()).toContain("You are offline"); vi.stubGlobal("navigator", { onLine: true });
    mode = "refused"; expect(await why()).toBe("That did not save. Nothing changed."); mode = "ok"; expect(sent).toHaveLength(1);
    row = { ...row, rev: 6, items: [portionItem(130), rice()] }; expect(await why()).toContain("changed in the meantime"); expect(card().items![0].grams, "the card has the newer amount").toBe(130);
  });
  it("counts an answer that got lost when the amount is there", async () => {
    mode = "lost"; const a = action([{ name: "Bread", grams: 150 }]), done = await run(a); expect(done).toMatchObject({ status: "applied" }); expect(row.items[0]).toMatchObject({ grams: 150 });
    mode = "ok"; await takeBack(a, done); expect(row.items[0]).toMatchObject({ grams: 100, unit: "slice" });
  });
  it("says why Undo did not save, and takes an Undo that arrived after all for done", async () => {
    row = { ...row, items: [portionItem(100, { was_edited: true }), rice()] }; await here(); const a = action([{ name: "Bread", grams: 150 }]), done = await run(a); expect(done).toMatchObject({ status: "applied" });
    vi.stubGlobal("navigator", { onLine: false }); await expect(takeBack(a, done)).rejects.toThrow("You are offline, so nothing changed."); vi.stubGlobal("navigator", { onLine: true }); expect(sent).toHaveLength(1);
    const later = structuredClone(row); await takeBack(a, done); expect(sent[1].items[0]).toMatchObject({ grams: 100, was_edited: true });
    const b = action([{ name: "Bread", grams: 150 }]), again = await run(b); expect(again).toMatchObject({ status: "applied" }); expect(row.rev).toBeGreaterThan(later.rev); expect(sent).toHaveLength(3);
    row = { ...row, items: [portionItem(100), rice()] }; await here(); await takeBack(b, again); expect(sent, "the old amount is there already").toHaveLength(3);
  });
  it("knows the foods by what the server said, on a phone that has no names for them", async () => {
    const unnamed = "Added on another device"; __resetStoreCache(); localStorage.clear(); addExtra(DATE, { ...CARD, items: [{ ...BREAD, name: unnamed }, { ...RICE, name: unnamed }] });
    const done = await run(action([{ name: "Rice, white, cooked", grams: 100, itemId: RICE_ID, was: 200 }])); expect(done).toMatchObject({ status: "applied", notices: ["Before: Rice, white, cooked 200 g."] }); expect(sent[0].items).toMatchObject([{ grams: 100, unit: "slice" }, { id: RICE_ID, grams: 100 }]);
    expect(await run(action([{ name: "Bread", grams: 150, itemId: RICE_REF, was: 100 }])), "a food that is not there any more").toMatchObject({ status: "failed", reason: expect.stringContaining("changed in the meantime") }); expect(sent).toHaveLength(1);
  });
  it("corrects only the amount that it was asked about, also when the card is tapped again later", async () => {
    const first = action([{ name: "Bread", grams: 200, itemId: PORTION_ITEM_ID, was: 100 }]); vi.stubGlobal("navigator", { onLine: false }); expect(await run(first)).toMatchObject({ status: "failed" }); vi.stubGlobal("navigator", { onLine: true });
    expect(await run(action([{ name: "Bread", grams: 180, itemId: PORTION_ITEM_ID, was: 100 }]))).toMatchObject({ status: "applied" });
    expect(await run(first), "the older card").toMatchObject({ status: "failed", reason: expect.stringContaining("changed in the meantime") }); expect(row.items[0]).toMatchObject({ grams: 180 });
  });
  it("finds out on the next tap that it was saved, and can still undo it", async () => {
    mode = "lost"; mocks.read.mockResolvedValue({ data: null, error: { message: "down" } }); const a = action([{ name: "Bread", grams: 150, itemId: PORTION_ITEM_ID, was: 100 }]);
    expect(await run(a)).toMatchObject({ status: "failed", reason: expect.stringContaining("may not be saved") }); mode = "ok"; mocks.read.mockImplementation(async () => ({ data: row, error: null }));
    await reconcileFromServer(currentAccountOrNull()!, PORTION_ID); expect(card().items![0].grams, "the next sync").toBe(150);
    const done = await run(a); expect(done).toMatchObject({ status: "applied", notices: ["Before: Bread 100 g."] }); expect(sent).toHaveLength(1);
    await takeBack(a, done); expect(row.items[0]).toMatchObject({ grams: 100, unit: "g" }); expect(amounts()).toEqual(["100 g", "1 × cup"]);
  });
  it("leaves a meal alone that changed since", async () => {
    const a = action([{ name: "Bread", grams: 150 }]), done = await run(a); expect(done).toMatchObject({ status: "applied" }); await here();
    addExtra(DATE, { ...CARD, id: "x" }); __resetStoreCache(); localStorage.clear(); addExtra(DATE, { ...CARD, items: [{ ...BREAD, grams: 170 }, RICE] }); await expect(takeBack(a, done)).rejects.toThrow("This meal changed since, so Undo left it alone."); expect(sent).toHaveLength(1);
    __resetStoreCache(); localStorage.clear(); await expect(takeBack(a, done)).rejects.toThrow("That entry is not on this phone.");
  });
  it("writes nothing for another account", async () => {
    unbindAccount(); await resetTestAccount(B); bindAccount(B); expect(await run(action([{ name: "Bread", grams: 150 }]))).toEqual({ status: "failed", reason: OTHER_ACCOUNT_REASON }); expect(sent).toEqual([]);
  });
});

it("finds the one food that they mean", () => {
  const named = (names: readonly string[], said: string, meal = "Lunch") => foodNamed(names.map((name, i) => ({ id: `${i}`, name }) as LoggedItem), said, meal)?.name ?? null;
  for (const [names, said, name] of [[["Rice, white, cooked", "Rice vinegar"], "rice", "Rice, white, cooked"], [["Rolled oats", "Milk"], "oats", "Rolled oats"], [["Rolled oats", "Milk"], "oat", "Rolled oats"], [["Rice", "Rice, white, cooked"], "rice", "Rice"], [["Chicken breast", "Rice"], "chicken", "Chicken breast"], [["Eggs"], "egg", "Eggs"],
    [["Greek yogurt, plain", "Yogurt drink"], "yogurt", "Greek yogurt, plain"], [["Bread"], "my toast", "Bread"], [["Jalapeño", "Rice"], "jalapeno", "Jalapeño"], [["Nuts, almonds", "Rice"], "almonds", "Nuts, almonds"], [["Nuts, almonds", "Nuts, walnuts"], "walnuts", "Nuts, walnuts"]] as const) expect(named(names, said, "My toast"), `${said} in ${names}`).toBe(name);
  for (const [names, said] of [[["Rice vinegar"], "rice"], [["Rice", "Rice"], "Rice"], [["White rice", "Brown rice"], "rice"], [["Bread", "Butter"], "Lunch"], [["Bread"], "chicken"], [["Nuts, almonds", "Nuts, walnuts"], "nuts"], [["White rice", "Beans"], "brown rice"], [["Bread"], "?"]] as const) expect(named(names, said), `${said} in ${names}`).toBeNull();
});
