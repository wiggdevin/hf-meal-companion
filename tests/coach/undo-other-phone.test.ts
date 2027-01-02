// @vitest-environment jsdom
/** A change that the coach made on one phone, undone on another: that phone has the synced data and nothing that the first one kept for itself. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import { UNDO_PHONE_ONLY_REASON } from "@/lib/coach/undo-client";
import { NOT_HERE_YET_REASON, NOT_READ_REASON, NOTHING_HERE_REASON } from "@/lib/coach/undo-newest";
import { saveEatenSlot, saveSlotNote } from "@/lib/plan-day-client";
import { toUndoView } from "@/lib/server/coach-undo";
import { getDay, loadStore, saveStore, updateDay } from "@/lib/store";
import { TEST_USER } from "@/tests/helpers/account";
import { STAMP } from "./fixtures/rules-stamp";
import { act, chicken, DATE, freshPhone, line, meal, NEXT, SLOT, stockedKitchen } from "./fixtures/jados-phone";

const sync = vi.hoisted(() => ({ syncOnce: vi.fn() }));
vi.mock("@/lib/sync/client", async (o) => ({ ...(await o<object>()), syncOnce: sync.syncOnce, flushOutboxNow: async () => true }));

const NOW = new Date(`${DATE}T08:00:00Z`), DONE = { pull: { hasMore: false, projectionError: null } };
type Kept = Parameters<typeof toUndoView>[0];
let kept: Kept[];
const keep = (said: { actionId: string; kind: string; token: Record<string, unknown>; undone?: true }) => {
  let row = kept.find((r) => r.action_id === said.actionId);
  if (!row) {
    row = { id: `u${kept.length}`, action_id: said.actionId, kind: said.kind, inverse: said.token, thread_id: null, message_id: null, record_mode: "legacy",
      source_check: null, expected_rev: null, created_at: NOW.toISOString(), expires_at: "2099-01-01T00:00:00Z", undone_at: null } as unknown as Kept;
    kept = [...kept, row];
  }
  if (said.undone) row.undone_at ??= NOW.toISOString();
  return row;
};
/** The server's record of each change: what one phone posts, and what another one reads by the id of the action. */
const records = (async (input: string, init: RequestInit = {}) => {
  if (init.method === "POST" && input === "/api/coach/undo") return Response.json({ undo: toUndoView(keep(JSON.parse(String(init.body))), NOW) });
  if (!input.startsWith("/api/coach/undo?")) return Response.json({ error: "not_found" }, { status: 404 });
  const row = kept.find((r) => r.action_id === new URL(input, "http://x").searchParams.get("actionId")), view = row && toUndoView(row, NOW);
  return Response.json({ undos: view ? [{ ...view, ...(view.phoneUndoable ? { token: row.inverse } : {}) }] : [], next: null });
}) as unknown as typeof fetch;
const ctx = { owner: TEST_USER, now: NOW, fetchImpl: records };
const run = async (a: CoachAction) => {
  const done = await applyCoachAction(a, { ...ctx, rules: STAMP, tz: "UTC", confirmed: true });
  if (done.status !== "applied" || !done.token) throw new Error(`not applied: ${JSON.stringify(done)}`);
  return done.token;
};
/** What this phone kept for itself is gone. What it synced is there. */
const otherPhone = async () => {
  await vi.waitFor(() => expect(kept.length).toBeGreaterThan(0)); resetApplyState();
  for (const key of Object.keys(localStorage)) if (/coach-(?:undo|action)/.test(key)) localStorage.removeItem(key);
};
const undo = (a: CoachAction, token: Awaited<ReturnType<typeof run>> | null = null) => undoCoachAction(a.actionId, token, ctx);
/** The days and the settings, without the times of writing. */
const plan = () => JSON.stringify({ days: loadStore().days, settings: loadStore().settings }, (k, v: unknown) => (/^(?:updatedAt|at|mutationId)$/.test(k) ? undefined : v));
const settings = (over: object) => saveStore({ ...loadStore(), settings: { ...loadStore().settings, ...over } });
const kitchen = async () => { await freshPhone(); kept = []; stockedKitchen(); sync.syncOnce.mockReset().mockResolvedValue(DONE); };
beforeEach(kitchen);

const [RICE, SALAD] = [line("White rice, cooked"), line("Green salad")], both = () => meal(DATE, RICE, SALAD);
/** An action that names no meal of its own. */
const whole = (kind: string, rest: object) => act(kind, { date: undefined, slot: undefined, ...rest });
const CASES: [string, () => CoachAction, (() => unknown)?][] = [
  ["set_slot_meal", () => act("set_slot_meal", { date: undefined, dates: [DATE, NEXT], items: [chicken], title: "Chicken" }), both],
  ["add_slot_item", () => act("add_slot_item", { item: chicken }), both],
  ["remove_slot_item", () => act("remove_slot_item", { name: SALAD.name }), both],
  ["set_slot_item", () => act("set_slot_item", { name: RICE.name, grams: 120, foodRefId: "r", verdict: "allowed" }), both],
  ["move_slot", () => act("move_slot", { time: "09:00" })],
  ["shift_schedule", () => act("shift_schedule", { slot: undefined, minutes: 30, scope: "all" })],
  ["note_meal", () => whole("note_meal", { how: "add", note: "too salty", at: { date: DATE, slot: SLOT }, what: "Meal 1" }), () => saveSlotNote(DATE, SLOT, "with lemon")],
  ["set_day_type", () => whole("set_day_type", { dates: [DATE, NEXT], dayAs: "training" })],
  ["mark_eaten", () => act("mark_eaten")],
  ["mark_not_eaten", () => act("mark_not_eaten"), async () => { await both(); await saveEatenSlot(DATE, SLOT, NOW.toISOString(), NOW.toISOString()); }],
  ["plan_meals", () => whole("plan_meals", { meals: [DATE, NEXT].map((date) => ({ date, slot: SLOT, title: "Chicken", items: [chicken] })) }), both],
  ["set_meal_count", () => whole("set_meal_count", { count: 5 }), () => settings({ mealsPerDay: 3 })],
];

describe("Undo on another phone", () => {
  it.each(CASES)("of %s does what it does on the first phone", async (_kind, make, before) => {
    const start = async () => { await before?.(); const was = plan(), a = make(), token = await run(a); expect(plan()).not.toBe(was); return { a, token }; };
    const here = await start(); await undo(here.a, here.token); const same = plan();
    await kitchen(); const there = await start(); await otherPhone(); await undo(there.a);
    expect(plan()).toBe(same); expect(sync.syncOnce).toHaveBeenCalled(); await vi.waitFor(() => expect(kept[0].undone_at).not.toBeNull());
    expect(await undo(there.a), "a second tap").toEqual({ already: true }); expect(plan()).toBe(same);
  });
  const moved = async () => { const a = act("move_slot", { time: "09:00" }); await run(a); await otherPhone(); return a; };
  it("reads the newest data first, and changes nothing without it", async () => {
    const a = await moved(), was = plan();
    for (const answer of [() => Promise.reject(new Error("offline")), async () => ({ pull: { hasMore: true, projectionError: null } }), async () => ({ pull: { hasMore: false, projectionError: "x" } })]) {
      sync.syncOnce.mockImplementationOnce(answer); await expect(undo(a)).rejects.toThrow(NOT_READ_REASON);
    }
    expect(plan()).toBe(was); expect(kept[0].undone_at).toBeNull(); await undo(a); expect(plan()).not.toBe(was);
  });
  it("leaves a change alone that came after it", async () => {
    const a = await moved(), time = () => getDay(DATE)?.itemOverrides?.[SLOT]?.time; expect(time()).toBe("09:00");
    sync.syncOnce.mockImplementation(async () => { const now = getDay(DATE)!.itemOverrides!; updateDay(DATE, { itemOverrides: { ...now, [SLOT]: { ...now[SLOT]!, time: "10:00" } } }); return DONE; });
    await expect(undo(a)).rejects.toThrow("Meal 1 has another time since"); expect(time()).toBe("10:00"); expect(kept[0].undone_at).toBeNull();
  });
  it("keeps the record open when the change has not arrived here", async () => {
    settings({ mealsPerDay: 3 }); const a = whole("set_meal_count", { count: 5 }); await run(a); await otherPhone(); settings({ mealsPerDay: 3 });
    await expect(undo(a)).rejects.toThrow(NOTHING_HERE_REASON); expect(kept[0].undone_at).toBeNull(); expect(loadStore().settings.mealsPerDay).toBe(3);
    settings({ mealsPerDay: 5 }); expect(await undo(a)).not.toMatchObject({ already: true }); expect(loadStore().settings.mealsPerDay).toBe(3);
  });
  it("names the date that shows nothing to take back", async () => {
    const a = whole("set_day_type", { dates: [DATE, NEXT], dayAs: "training" }), day = (date: string) => getDay(date)?.dayTypeOverride ?? null; await run(a); await otherPhone(); expect([day(DATE), day(NEXT)]).not.toContain(null);
    updateDay(NEXT, { dayTypeOverride: undefined }); expect(await undo(a)).toEqual({ note: "Tue, Oct 13 was back already." }); expect([day(DATE), day(NEXT)]).toEqual([null, null]);
  });
  it("does not take a food that was in the meal before the same one was added", async () => {
    const add = () => act("add_slot_item", { item: chicken }); await both(); await run(add()); const was = plan(), a = add(); await run(a); await otherPhone(); await undo(a); expect(plan()).toBe(was);
    // The tab closed before the record did, so the card still has Undo.
    const record = kept.find((r) => r.action_id === a.actionId)!; await vi.waitFor(() => expect(record.undone_at).not.toBeNull()); record.undone_at = null; await otherPhone(); await expect(undo(a)).rejects.toThrow(NOTHING_HERE_REASON); expect(plan()).toBe(was);
  });
  it("leaves a log alone while the meal that it took the place of has not come here", async () => {
    await both(); const { itemOverrides } = getDay(DATE)!, extra = { id: "e1", name: "Eggs", slot: SLOT, at: NOW.toISOString(), items: [] };
    updateDay(DATE, { extras: [extra as never] }); const was = plan();
    keep({ actionId: "x2", kind: "log_meal", token: { kind: "log_meal", date: DATE, entryId: "e1", baseRev: 1, instead: { slot: SLOT, previous: itemOverrides![SLOT]!, left: "the log stands here", eatenAt: NOW.toISOString() } } });
    await expect(undoCoachAction("x2", null, ctx)).rejects.toThrow(NOT_HERE_YET_REASON); expect(plan()).toBe(was); expect(kept[0].undone_at).toBeNull();
  });
  it("stays on the first phone for the training plan and the weight, and for a recipe that is not here", async () => {
    const left = (kind: string, inverse: object) => { kept = []; keep({ actionId: "x1", kind, token: { kind, ...inverse } }); return undoCoachAction("x1", null, ctx); };
    await expect(left("move_workout", { before: [], after: [] })).rejects.toThrow(UNDO_PHONE_ONLY_REASON); await expect(left("log_weight", { date: DATE, previousLb: null, tz: "UTC" })).rejects.toThrow(UNDO_PHONE_ONLY_REASON);
    // A phone never reads the usual meal times of another one.
    await expect(left("set_meal_times", { slots: [] })).rejects.toThrow(UNDO_PHONE_ONLY_REASON);
    await expect(left("save_recipe", { recipeId: "r1" })).rejects.toThrow(NOT_HERE_YET_REASON); expect(kept[0].undone_at).toBeNull();
  });
});
