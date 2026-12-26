// @vitest-environment jsdom
/** Meals for several days on the phone: all of them or none, behind one tap, with one Undo. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applied, apply, chicken, CHICKEN, DATE, freshPhone, held, line, meal, NEXT, noRecord, own, server, shown, SLOT, undo, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { writeReceipt } from "@/lib/coach/action-receipt";
import { applyCoachAction, MAYBE_DONE_REASON, OTHER_ACCOUNT_REASON } from "@/lib/coach/apply-client";
import { bindAccount, type AccountHandle } from "@/lib/device/account";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { loadStore, saveStore } from "@/lib/store";
import { allOps } from "@/lib/sync/idb";
import type { SlotId, Store } from "@/lib/types";
import { TEST_USER } from "@/tests/helpers/account";

const LAST = "2026-10-14", DINNER = "meal-2" as SlotId, OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", [RICE, EGG, SALMON] = ["Rice, white, cooked", "Egg, boiled", "Salmon, baked"];
const salmon: GroundedActionItem = { ...chicken, name: SALMON, foodRefId: "33333333-3333-4333-8333-333333333333", grams: 160 };
type Planned = [date: string, item: GroundedActionItem, slot?: SlotId];
let n = 0, h: AccountHandle;
const plan = (...meals: Planned[]) => ({ kind: "plan_meals", actionId: `week-${n += 1}`, flagged: [], meals: meals.map(([date, item, slot = SLOT]) => ({ date, slot, title: item === salmon ? "Salmon" : "Chicken", items: [item] })) }) as unknown as CoachAction;
const week = () => plan([DATE, chicken], [NEXT, salmon], [LAST, chicken]);
const days = () => [DATE, NEXT, LAST].map((d) => shown(d).join()), RICE_DAYS = Array.from({ length: 3 }, () => `${RICE} 50`), ops = async () => (await allOps(h)).length;
const avoid = (name: string) => { const s = loadStore(); saveStore({ ...s, foods: { ...s.foods, [`avoid-${name}`]: { id: `avoid-${name}`, name, role: "carb", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] }); };
beforeEach(async () => { h = await freshPhone(); own({ [RICE]: "allowed", [EGG]: "allowed" }); for (const date of [DATE, NEXT, LAST]) await meal(date, line(RICE)); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a week of meals", () => {
  it("puts each meal on its own day, queues them for the account, and one Undo takes all of them back", async () => {
    const before = await ops(), action = week(), token = await applied(action, STAMP);
    expect(days()).toEqual([`${CHICKEN} 150`, `${SALMON} 160`, `${CHICKEN} 150`]); expect([DATE, NEXT].map((d) => held(d)?.title)).toEqual(["Chicken", "Salmon"]);
    expect(await ops()).toBeGreaterThanOrEqual(before + 1); expect(token).toMatchObject({ kind: "plan_meals", dates: [{ date: DATE, slot: SLOT }, { date: NEXT }, { date: LAST }] });
    await undo(action, token); expect(days()).toEqual(RICE_DAYS);
  });
  it("takes two meals of a day, and leaves the other meals of that day alone", async () => {
    await applied(plan([DATE, salmon, DINNER], [NEXT, chicken]), STAMP); expect([shown(DATE), shown(DATE, DINNER), shown(NEXT)]).toEqual([[`${RICE} 50`], [`${SALMON} 160`], [`${CHICKEN} 150`]]);
  });
  it("saves nothing before the tap, and saves it once", async () => {
    const action = week(), ctx = { owner: TEST_USER, rules: STAMP, tz: "UTC", now: new Date(`${DATE}T08:00:00Z`), fetchImpl: noRecord }, before = await ops();
    expect((await applyCoachAction(action, ctx)).status).toBe("failed"); expect([days(), await ops()]).toEqual([RICE_DAYS, before]);
    expect((await applyCoachAction(action, { ...ctx, confirmed: true })).status).toBe("applied"); await meal(DATE, line(EGG));
    expect((await applyCoachAction(action, { ...ctx, confirmed: true })).status).toBe("applied"); expect(shown(DATE), "the second tap changes nothing").toEqual([`${EGG} 50`]);
  });
  it("after a late tap, leaves the days that are over and the meals that they had, and says how many are planned", async () => {
    await saveEatenSlot(NEXT, SLOT, `${NEXT}T07:30:00.000Z`, `${NEXT}T07:30:00.000Z`);
    const action = week(), done = await apply(action, STAMP, NEXT); expect(done).toMatchObject({ status: "applied", notices: ["1 of 3 meals are planned. The others are over, or you had them already."] });
    expect(days()).toEqual([`${RICE} 50`, `${RICE} 50`, `${CHICKEN} 150`]); if (done.status === "applied" && done.token) await undo(action, done.token); expect(days()).toEqual(RICE_DAYS);
    const before = await ops(); expect(await apply(week(), STAMP, "2026-10-15")).toEqual({ status: "failed", reason: "These days are over, or you had these meals already, so nothing changed. Ask for new ones." }); expect(await ops()).toBe(before);
  });
  it("holds a series to the same when one of its days is left, and saves one meal that is asked for by itself at once", async () => {
    const one = (over: object) => ({ kind: "set_slot_meal", actionId: `one-${n += 1}`, flagged: [], slot: SLOT, title: "Chicken", items: [chicken], date: DATE, from: DATE, through: DATE, dates: [DATE], ...over }) as unknown as CoachAction;
    for (const part of [{ through: LAST }, { series: true }]) expect(await apply(one(part), STAMP, NEXT)).toMatchObject({ status: "failed", reason: expect.stringContaining("These days are over") }); expect(days()).toEqual(RICE_DAYS);
    expect((await apply(one({}), STAMP, NEXT)).status).toBe("applied"); expect(shown(DATE)).toEqual([`${CHICKEN} 150`]);
  });
});

describe("when one of them cannot be saved", () => {
  it("saves none when a food went on Avoid, also for a food of the last day only", async () => {
    avoid(SALMON); expect(await apply(plan([DATE, chicken], [NEXT, chicken], [LAST, salmon]), STAMP)).toEqual({ status: "failed", reason: `${SALMON} is on your Avoid list, so nothing was saved.` }); expect(days()).toEqual(RICE_DAYS);
  });
  it("saves none when the food rules changed since it was asked", async () => {
    server.verdicts = { ...server.verdicts, [SALMON]: "blocked" }; server.rulesVersion += 1;
    expect(await apply(week(), STAMP)).toEqual({ status: "failed", reason: "Your food rules or the food data changed since this was suggested, so nothing was saved. Ask for it again." }); expect(days()).toEqual(RICE_DAYS);
  });
  it("puts the first days back when it stops half-way", async () => {
    server.onRules = () => { if (shown(DATE)[0]?.startsWith("Chicken")) { server.onRules = null; avoid(SALMON); } };
    expect(await apply(week(), STAMP)).toEqual({ status: "failed", reason: `${SALMON} is on your Avoid list, so nothing was saved.` }); expect(days()).toEqual(RICE_DAYS);
  });
  it("does not run again when the page closed while it was saved", async () => {
    const lost = week(); writeReceipt(h, lost, "pending"); expect(await apply(lost, STAMP)).toEqual({ status: "failed", reason: MAYBE_DONE_REASON }); expect(days()).toEqual(RICE_DAYS);
  });
  it("does not go to another account on this phone", async () => {
    bindAccount(OTHER); expect(await applyCoachAction(week(), { owner: TEST_USER, rules: STAMP, tz: "UTC", confirmed: true, now: new Date(`${DATE}T08:00:00Z`), fetchImpl: noRecord })).toMatchObject({ status: "failed", reason: OTHER_ACCOUNT_REASON });
    expect(days()).toEqual(["", "", ""]); bindAccount(TEST_USER); expect(days()).toEqual(RICE_DAYS);
  });
});

describe("Undo", () => {
  it("leaves a day that changed since, says which one, and takes the others back", async () => {
    const action = week(), token = await applied(action, STAMP); await meal(NEXT, line(EGG)); const said = await undoSays(action, token);
    expect(shown(NEXT)).toEqual([`${EGG} 50`]); expect(said).not.toBe("undone"); expect(said).toContain("2026-10-13");
  });
  it("names a day once when both of its meals changed since", async () => {
    const action = plan([DATE, chicken], [DATE, salmon, DINNER]), token = await applied(action, STAMP); for (const slot of [SLOT, DINNER]) await saveItemOverride(DATE, slot, { baseMealId: null, components: [line(EGG)] });
    expect(await undoSays(action, token)).toBe("Could not restore dates: 2026-10-12.");
  });
  it("when it comes late, leaves the days that are over and the meals that they had, and says so", async () => {
    const PLANNED = [`${CHICKEN} 150`, `${SALMON} 160`, `${CHICKEN} 150`], EATEN = `${NEXT}T07:30:00.000Z`, late = week(), token = await applied(late, STAMP); await saveEatenSlot(NEXT, SLOT, EATEN, EATEN);
    expect(await undo(late, token, NEXT)).toEqual({ note: "1 of 3 meals are what they were before. The others are over, or you had them already." }); expect(days()).toEqual([PLANNED[0], PLANNED[1], `${RICE} 50`]);
    const over = week(), all = await applied(over, STAMP), was = days(); await expect(undo(over, all, "2026-10-15")).rejects.toThrow("These days are over, or you had these meals already, so Undo left them alone."); expect(days()).toEqual(was);
    const series = { kind: "set_slot_meal", actionId: "series-1", flagged: [], slot: DINNER, title: "Chicken", items: [chicken], from: DATE, dates: [DATE, NEXT] } as unknown as CoachAction, done = await applied(series, STAMP);
    expect(await undo(series, done, NEXT)).toEqual({ note: "1 of 2 meals are what they were before. The others are over, or you had them already." }); expect([shown(DATE, DINNER), shown(NEXT, DINNER)]).toEqual([[`${CHICKEN} 150`], []]);
  });
  it("when it comes late, does not mind a food that went on Avoid and was planned on a day that is over", async () => {
    await meal(DATE, line(EGG)); const action = week(), token = await applied(action, STAMP); avoid(EGG);
    expect(await undo(action, token, NEXT)).toEqual({ note: "2 of 3 meals are what they were before. The others are over, or you had them already." }); expect(days()).toEqual([`${CHICKEN} 150`, `${RICE} 50`, `${RICE} 50`]);
  });
  it("still takes one meal back after its day", async () => {
    const one = plan([DATE, chicken]), token = await applied(one, STAMP); expect(await undo(one, token, NEXT)).toBeUndefined(); expect(shown(DATE)).toEqual([`${RICE} 50`]);
  });
  it("does not bring back a meal that the food rules stop now", async () => {
    const action = week(), token = await applied(action, STAMP); avoid(RICE); expect(await undoSays(action, token)).toContain("so Undo left"); expect(days()).toEqual([`${CHICKEN} 150`, `${SALMON} 160`, `${CHICKEN} 150`]);
  });
});
