/** A log takes the place of a planned meal on Today. When that log is deleted, the planned meal is there again, and not eaten. */
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyDeleteEntry, undoDeleteEntry } from "@/lib/coach/apply-entries";
import { applyLog, undoLog } from "@/lib/coach/apply-log";
import { projectServerUndo } from "@/lib/coach/undo-projection";
import type { AccountHandle } from "@/lib/device/account";
import type { LogCommitRequest } from "@/lib/log/contract";
import { deferredKey } from "@/lib/log/deferred-store";
import { readPending } from "@/lib/log/pending";
import { planAgain, standInAgain, unlogEntry } from "@/lib/log/plan-again";
import { fullyUndone, planRelog, runRelog, undoRelog } from "@/lib/log/relog-batch";
import { commitLogEntry, forgetLoggedEntry } from "@/lib/log-commit-client";
import { EATEN_LOGGED_NAME } from "@/lib/plan/eaten-estimate";
import { saveEatenSlot, saveItemOverride, saveMealEdit } from "@/lib/plan-day-client";
import { resolveDay } from "@/lib/resolve";
import { getDay, loadStore, removeExtra, saveStore, upsertExtra } from "@/lib/store";
import { allOps, getRow, putMeta } from "@/lib/sync/idb";
import { countLogOnce } from "@/lib/today/count-log-once";
import type { SlotId } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeComp, makePlanStore, resetLocalPlanState, savedOverride } from "@/tests/plan/_store";

const disk = vi.hoisted(() => ({ full: false, stuck: false }));
const server = vi.hoisted(() => ({ row: null as Record<string, unknown> | null, wait: null as Promise<void> | null }));
vi.mock("@/lib/supabase/client", () => {
  const maybeSingle = async () => (await server.wait, server.row ? { data: server.row, error: null } : { data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "user-a" } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }) }) };
});

vi.mock("@/lib/log-commit-settle", async (o) => { const real = await o<typeof import("@/lib/log-commit-settle")>();
  return { ...real, dropQueuedOps: async (...a: Parameters<typeof real.dropQueuedOps>) => { if (disk.stuck) throw new Error("stuck"); return real.dropQueuedOps(...a); } }; });
vi.mock("@/lib/sync/outbox", async (o) => { const real = await o<typeof import("@/lib/sync/outbox")>();
  return { ...real, enqueueWithRow: async (...a: Parameters<typeof real.enqueueWithRow>) => { if (disk.full) throw new Error("full"); return real.enqueueWithRow(...a); } }; });

const DATE = "2026-11-02", DAY = { kcal: 1800, protein: 135, carbs: 180, fat: 60 }, AT = `${DATE}T12:30:00.000Z`, LATER = `${DATE}T14:00:00.000Z`;
const REF = "cccccccc-3333-4333-8333-333333333333", offline = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
let h: AccountHandle;
const slot = (id: SlotId = "meal-2") => { const s = resolveDay(loadStore(), DATE).slots.find((x) => x.slot === id)!; return { eaten: s.eaten, name: s.meal?.name, time: s.time }; };
const stored = (id: SlotId = "meal-2") => ({ override: getDay(DATE)?.itemOverrides?.[id], eaten: getDay(DATE)?.eaten?.[id] });
const counted = () => resolveDay(loadStore(), DATE).consumed.kcal;
/** The card has no slot yet, as every new card. */
async function log(id: SlotId | "snack" = "meal-2", name = "Burger"): Promise<string> {
  const entryId = crypto.randomUUID(), itemId = crypto.randomUUID(), line = { id: itemId, seq: 1, food_ref_id: REF, qty: 1, unit: "g", grams: 100 };
  const req = { entry_id: entryId, eaten_at: AT, tz: "UTC", local_date: DATE, slot: id, method: "search", items: [line] } as LogCommitRequest;
  await commitLogEntry(req, { account: h, fetchImpl: offline, optimistic: { date: DATE, entry: { id: entryId, foodId: "catalog:7", name, portionLabel: "100 g",
    qty: 1, grams: 100, macros: { kcal: 700, protein: 30, carbs: 50, fat: 30 }, at: AT, items: [{ ...line, snapshot: {} }] as never } } });
  return entryId;
}
/** What Today does after a log from the card of a planned meal. */
const inPlace = (id: SlotId = "meal-2") => countLogOnce({ eaten: Boolean(stored(id).eaten), before: stored(id).override, baseMealId: null },
  { isCurrent: () => true, saveOverride: (o) => saveItemOverride(DATE, id, o), saveEaten: (at) => saveEatenSlot(DATE, id, at, at) }, () => AT);
const remove = (entryId: string, onRemoved?: () => void) => unlogEntry(DATE, entryId, h, { onRemoved });
/** A first log without signal: only a card and a record of its own, until a sync can make the food. */
const waiting = async (id: string) => {
  const card = { id, foodId: "oats", name: "Oats", portionLabel: "1 bowl", qty: 1, grams: 60, macros: { kcal: 230, protein: 8, carbs: 40, fat: 4 }, at: AT };
  upsertExtra(DATE, card); await putMeta(h, deferredKey(id), { entryId: id, userId: h.userId, picks: [], slot: "meal-2", at: AT, tz: "UTC", localDate: DATE, card, createdAt: AT, attempts: 0, nextAttemptAt: 0 });
};

beforeEach(async () => {
  h = await resetLocalPlanState(); vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {}); disk.full = disk.stuck = false; server.row = server.wait = null;
  saveStore({ ...makePlanStore(DAY, { meals: 3 }), days: {} });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a deleted log", () => {
  it("gives the planned meal back, not eaten, on the screen and for the account", async () => {
    const before = slot(), entry = await log(); await inPlace();
    expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(counted()).toBe(700);
    const seen: unknown[] = [];
    await remove(entry, () => { seen.push([getDay(DATE)?.extras?.length, slot().eaten]); });
    expect(seen, "the card goes at once, then the meal comes back").toEqual([[0, true], [0, false]]);
    expect(slot()).toEqual(before); expect(stored()).toEqual({ override: undefined, eaten: undefined }); expect(counted()).toBe(0);
    const open = { item_overrides: {}, eaten_slots: { "meal-2": { eaten_at: null } } };
    expect(await getRow(h, "plan_days", DATE)).toMatchObject(open);
    expect((await allOps(h)).filter((o) => o.entity === "plan_days").at(-1)).toMatchObject({ payload: open });
  });
  it("keeps the time of the slot, a meal that they added, and the other marks", async () => {
    await saveMealEdit(DATE, "meal-2", null, { time: "13:15", planned: [] });
    await saveItemOverride(DATE, "meal-4", { baseMealId: null, components: [], added: true, followPlan: true, time: "21:00" });
    await saveEatenSlot(DATE, "meal-1", AT, AT);
    const two = await log(); await inPlace(); const four = await log("meal-4"); await inPlace("meal-4");
    await remove(two); await remove(four);
    expect(stored().override).toEqual({ baseMealId: null, components: [], followPlan: true, time: "13:15" });
    expect(stored("meal-4").override).toMatchObject({ added: true, followPlan: true, time: "21:00", components: [] });
    expect((["meal-1", "meal-2", "meal-4"] as const).map((id) => slot(id).eaten)).toEqual([true, false, false]);
  });
  it("leaves the meal eaten while another log of it is there", async () => {
    const first = await log(), second = await log("meal-2", "Fries"), snack = await log("snack", "Apple"); await inPlace();
    await remove(first); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME });
    await remove(snack); expect(slot().eaten).toBe(true);
    await remove(second); expect(slot().eaten).toBe(false);
  });
  it("knows the meal of a log that still waits for a signal", async () => {
    const burger = await log(); await inPlace(); await waiting("w1");
    await remove(burger); expect(slot().eaten, "the oats are lunch too").toBe(true);
    await remove("w1"); expect(slot().eaten).toBe(false);
  });
  it("leaves the meal eaten when the deletion itself fails: the log can come back", async () => {
    const entry = await log(); await inPlace(); disk.stuck = true;
    await expect(remove(entry)).rejects.toThrow("stuck");
    await new Promise((r) => setTimeout(r, 30)); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME });
  });
  it("does not wait for the server to give the meal back", async () => {
    const entry = await log(); await inPlace(); let answer = () => {}; server.wait = new Promise((r) => { answer = r; });
    let over = false; const removing = remove(entry).then(() => { over = true; });
    await vi.waitFor(() => expect(slot().eaten).toBe(false)); expect(over).toBe(false); answer(); await removing;
  });
  it("gives it back with Undo of a meal that was logged again", async () => {
    const burger = await log(); await inPlace(); const again = await runRelog(await planRelog([{ ...getDay(DATE)!.extras![0], rev: 1 }], { at: new Date(AT), tz: "UTC", slot: "meal-2" }), {});
    expect(getDay(DATE)?.extras).toHaveLength(2); await remove(burger); expect(slot().eaten).toBe(true);
    expect(fullyUndone(await undoRelog(again))).toBe(true); expect(getDay(DATE)?.extras).toEqual([]); expect(slot().eaten).toBe(false);
  });
  it("does not give it back when that Undo is refused", async () => {
    const id = await log(); await inPlace(); server.row = { ...await getRow(h, "log_entries", id) as object, id, rev: 2, local_date: DATE, deleted_at: null };
    expect(await unlogEntry(DATE, id, h, { expectRev: 1 })).toBe("conflict"); expect(slot().eaten).toBe(true);
  });
  it("does not touch a meal that the log did not replace", async () => {
    const own = savedOverride([makeComp("Chicken", 400)]); await saveItemOverride(DATE, "meal-2", own); await saveEatenSlot(DATE, "meal-2", AT, AT);
    await remove(await log()); expect(stored()).toMatchObject({ override: own, eaten: AT });
    await saveEatenSlot(DATE, "meal-3", AT, AT); await remove(await log("meal-3")); expect(slot("meal-3").eaten).toBe(true);
    expect(vi.mocked(console.warn).mock.calls.flat().join()).not.toContain("did not come back");
  });
  it("knows the meal of a log that is only a card on this phone", async () => {
    const card = (id: string) => ({ id, foodId: "rice", name: "Rice", slot: "meal-2" as const, portionLabel: "1 bowl", qty: 1, grams: 200, macros: { kcal: 260, protein: 5, carbs: 57, fat: 1 }, at: AT });
    upsertExtra(DATE, card("a")); upsertExtra(DATE, card("b")); await inPlace();
    await remove("a"); expect(slot().eaten).toBe(true); await remove("b"); expect(slot().eaten).toBe(false);
  });
  it("keeps a change of the meal that is being saved at that moment", async () => {
    const own = savedOverride([makeComp("Chicken", 400)]), entry = await log(); await inPlace(); removeExtra(DATE, entry);
    const edit = saveItemOverride(DATE, "meal-2", own); await expect(planAgain(h, DATE, "meal-2")).rejects.toThrow("This meal changed since."); await edit;
    expect(stored().override).toMatchObject(own);
  });
  it("is gone also when the plan cannot be saved", async () => {
    const entry = await log(); await inPlace(); disk.full = true;
    await remove(entry); expect(getDay(DATE)?.extras).toEqual([]); expect(slot().eaten).toBe(true);
    expect((await readPending(h)).map((r) => [r.entryId, r.state])).toEqual([[entry, "deleted"]]);
  });
  it("is what Remove on Today and Undo on the coach's log card do", () => {
    for (const file of ["app/page.tsx", "components/coach/blocks/log_draft.tsx"]) {
      const names = readFileSync(file, "utf8").match(/unlogEntry|forgetLoggedEntry/g); expect(names).toEqual(["unlogEntry", "unlogEntry"]);
    }
  });
  it("leaves the meal eaten when only a second copy of the log goes", async () => {
    const copy = await log(); await inPlace(); await forgetLoggedEntry(DATE, copy, h, { expectRev: 1 });
    expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME });
  });
  it("counts a recipe again that was eaten before the log took its place", async () => {
    const entry = await log(), consumed = { baseMealId: "recipe:1", title: "Chili", components: [makeComp("Chili", 500)] as [ReturnType<typeof makeComp>] };
    saveStore({ ...loadStore(), days: { [DATE]: { ...getDay(DATE)!, eaten: { "meal-2": AT }, consumedSlots: { "meal-2": consumed } } } });
    await inPlace(); expect(counted()).toBe(700);
    await remove(entry); expect(slot()).toMatchObject({ eaten: true, name: "Chili" }); expect(counted()).toBe(500);
  });
  it("writes to no other account", async () => {
    await log(); await inPlace(); const days = loadStore().days, { extras: _gone, ...day } = days[DATE]; void _gone;
    await resetTestAccount("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"); saveStore({ ...loadStore(), days: { [DATE]: day } });
    await expect(planAgain(h, DATE, "meal-2")).rejects.toThrow(); expect(stored()).toEqual({ override: day.itemOverrides!["meal-2"], eaten: AT });
  });
});

describe("when the coach deletes it", () => {
  const token = async (entryId: string) => {
    const done = await applyDeleteEntry({ kind: "delete_entry", actionId: "a1", flagged: [], entryId, what: "Burger" } as Extract<CoachAction, { kind: "delete_entry" }>, { tz: "UTC", account: h });
    if (done.status !== "applied" || done.token?.kind !== "delete_entry") throw new Error("not deleted");
    return done.token;
  };
  it("gives the planned meal back, and Undo puts the log in its place again", async () => {
    await saveItemOverride(DATE, "meal-1", savedOverride([makeComp("Eggs", 300)])); await saveEatenSlot(DATE, "meal-1", AT, AT); await saveMealEdit(DATE, "meal-2", null, { time: "13:15", planned: [] });
    const entry = await log(); await inPlace(); const { override } = stored(), t = await token(entry);
    expect(slot().eaten).toBe(false); expect(t.stoodFor).toEqual({ slot: "meal-2", shell: override, eatenAt: AT });
    await undoDeleteEntry(JSON.parse(JSON.stringify(t)));
    expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(stored()).toEqual({ override: expect.objectContaining({ time: "13:15" }), eaten: AT }); expect(counted()).toBe(1000);
  });
  it("does not fail the Undo when only the meal could not be saved: the log is back", async () => {
    const entry = await log(); await inPlace(); const t = await token(entry); disk.full = true;
    await expect(undoDeleteEntry(t)).resolves.not.toThrow(); expect(getDay(DATE)?.extras).toHaveLength(1); expect(slot().eaten).toBe(false);
  });
  it("leaves a slot alone on Undo that they changed or ate since", async () => {
    const entry = await log(); await inPlace(); const t = await token(entry), own = savedOverride([makeComp("Chicken", 400)]);
    await saveItemOverride(DATE, "meal-2", own); await undoDeleteEntry(t); expect(stored()).toMatchObject({ override: own, eaten: undefined });
    await saveItemOverride(DATE, "meal-2", null); await saveEatenSlot(DATE, "meal-2", LATER, LATER); await undoDeleteEntry(t);
    expect(stored()).toEqual({ override: undefined, eaten: LATER });
    await saveEatenSlot(DATE, "meal-2", null, LATER); const edit = saveItemOverride(DATE, "meal-2", own);
    await expect(standInAgain(h, DATE, t.stoodFor!)).rejects.toThrow("This meal changed since."); await edit; expect(stored().override).toMatchObject(own);
  });
  it("says nothing of a meal when the log stood for none", async () => {
    expect(await token(await log())).not.toHaveProperty("stoodFor"); expect(await token(await log("snack"))).not.toHaveProperty("stoodFor");
    await saveItemOverride(DATE, "meal-3", savedOverride([makeComp("Chicken", 400)])); await saveEatenSlot(DATE, "meal-3", AT, AT);
    expect(await token(await log("meal-3")), "a meal of their own").not.toHaveProperty("stoodFor");
    const entry = await log(); await inPlace();
    await saveEatenSlot(DATE, "meal-2", null, LATER); expect(await token(entry), "they took the mark off before").not.toHaveProperty("stoodFor"); expect(stored().override).toBeUndefined();
  });
  it("puts each of two logs in the place of the meal again", async () => {
    const first = await token(await log().then(async (id) => { await log("meal-2", "Fries"); await inPlace(); return id; }));
    expect(slot().eaten).toBe(true); await undoDeleteEntry(first); expect(getDay(DATE)?.extras).toHaveLength(2); expect(stored().eaten).toBe(AT);
    for (const { id } of getDay(DATE)!.extras!) await remove(id);
    expect(slot().eaten).toBe(false); await undoDeleteEntry(first); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME });
  });
  describe("and logs the right one in the same answer", () => {
    const LINE = { name: "Wrap", foodRefId: REF, catalogFoodRevisionId: 7, grams: 100, kcalPer100g: 500, proteinPer100g: 30, carbsPer100g: 50, fatPer100g: 20, verdict: "allowed" };
    type LogMeal = Extract<CoachAction, { kind: "log_meal" }>;
    const right = async (deleted: Awaited<ReturnType<typeof token>>[], over: Partial<LogMeal> = {}) => {
      const action = { kind: "log_meal", actionId: crypto.randomUUID(), flagged: [], date: DATE, slot: "meal-2", title: "Wrap", at: "12:30", items: [LINE], ...over } as LogMeal;
      const done = await applyLog(action, { tz: "UTC", account: h, fetchImpl: offline, deleted });
      if (done.status !== "applied" || done.token?.kind !== "log_meal") throw new Error("not logged");
      return done.token;
    };
    it("has the plan until the right log is there, and only that log then", async () => {
      const burger = await log(); await inPlace(); const deleted = await token(burger); expect(slot().eaten).toBe(false);
      const wrap = await right([deleted]); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(stored().eaten).toBe(AT); expect(counted()).toBe(500);
      await undoLog(wrap); expect(slot().eaten).toBe(false); expect(counted()).toBe(0);
      await undoDeleteEntry(deleted); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(counted()).toBe(700);
    });
    it("counts both logs when only the deletion is undone", async () => {
      const burger = await log(); await inPlace(); const deleted = await token(burger), wrap = await right([deleted]);
      await undoDeleteEntry(deleted); expect(counted()).toBe(1200); await undoLog(wrap); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(counted()).toBe(700);
    });
    it("leaves the plan open for a log of another meal or day, and with no deletion", async () => {
      const deleted = await log().then(async (id) => { await inPlace(); return token(id); });
      await right([deleted], { slot: "meal-3" }); await right([deleted], { slot: "snack" }); await right([{ ...deleted, date: "2026-11-01" }]); await right([]);
      expect(slot().eaten).toBe(false); expect(slot("meal-3").eaten).toBe(false);
    });
    it("keeps the log when the slot changed since or cannot be saved", async () => {
      const deleted = await log().then(async (id) => { await inPlace(); return token(id); }), own = savedOverride([makeComp("Chicken", 400)]);
      await saveItemOverride(DATE, "meal-2", own); await right([deleted]); expect(stored()).toMatchObject({ override: own, eaten: undefined });
      await saveItemOverride(DATE, "meal-2", null); disk.full = true; await right([deleted]); expect(getDay(DATE)?.extras).toHaveLength(2); expect(slot().eaten).toBe(false);
    });
  });
});

describe("when the coach takes its own log back", () => {
  /** The coach writes the slot on its card. */
  const byCoach = async (name?: string) => { const id = await log("meal-2", name); upsertExtra(DATE, { ...getDay(DATE)!.extras!.find((e) => e.id === id)!, slot: "meal-2" }); return id; };
  it.each([
    ["on this phone", (entryId: string) => undoLog({ kind: "log_meal", date: DATE, entryId, baseRev: null })],
    ["on the server", (entryId: string) => projectServerUndo(h, { kind: "log_meal", target: { date: DATE, entryId } } as Parameters<typeof projectServerUndo>[1], null)],
  ])("gives the planned meal back with the last log of it: %s", async (_name, undo) => {
    const first = await byCoach(), second = await byCoach("Fries"); await inPlace();
    await undo(first); expect(slot()).toMatchObject({ eaten: true, name: EATEN_LOGGED_NAME }); expect(getDay(DATE)?.extras).toHaveLength(1);
    await undo(second); expect(slot().eaten).toBe(false); expect(stored()).toEqual({ override: undefined, eaten: undefined }); expect(counted()).toBe(0);
  });
});
