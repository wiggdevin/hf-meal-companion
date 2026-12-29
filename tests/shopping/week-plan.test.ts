// @vitest-environment jsdom
/** "Plan my week" on a real phone store: what is shown is what is saved, a changed rule saves nothing, and Undo gives the old meals back. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const foodsRead = vi.hoisted(() => vi.fn());
vi.mock("@/lib/sync/client", async (orig) => ({ ...await orig<typeof import("@/lib/sync/client")>(), foodsAreRead: foodsRead }));
import { DATE, acceptedRecipe, freshPhone, line, NEXT, openWorld, server, stockedKitchen } from "@/tests/coach/fixtures/jados-phone";
import type { AccountHandle } from "@/lib/device/account";
import { noteFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { searchWeek } from "@/lib/meals/week-search";
import { saveEatenSlot, saveItemOverride } from "@/lib/plan-day-client";
import { weekFoods, type PlannedPart } from "@/lib/shopping/week/foods";
import { readWeek, type WeekKnown } from "@/lib/shopping/week/load";
import { endsBefore, type WeekProposal } from "@/lib/shopping/week/plan";
import { PLAN_PORTS } from "@/lib/shopping/week/save-plan";
import { loadStore, saveStore } from "@/lib/store";
import type { SlotId, Store } from "@/lib/types";

const DAYS = 5;
let h: AccountHandle;
const key = (parts: readonly PlannedPart[]) => parts.map((p) => [p.mealKey, p.name, p.qty, p.unit, p.mark?.verdict ?? null]);
const toBuy = (parts: readonly PlannedPart[]) => weekFoods({ parts: [...parts], liked: [], avoid: [], pantry: [], listed: [], people: 1, metric: false }).foods.length;
const read = () => readWeek(h, DATE);
const proposed = async (week: WeekKnown, days = DAYS): Promise<WeekProposal> => {
  const proposal = await week.propose(days);
  if (!proposal?.meals.length) throw new Error("nothing proposed");
  return proposal;
};
const avoid = (name: string) => { const s = loadStore(); saveStore({ ...s, foods: { ...s.foods, off: { id: "off", name, role: "protein", unit: "g",
  perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-12T00:00:00Z" } } as Store["foods"] }); };
const overrides = () => Object.values(loadStore().days).flatMap((d) => Object.values(d.itemOverrides ?? {})).filter((o) => o && !o.cleared && !o.removed && !o.followPlan).length;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${DATE}T06:00:00`) });
  h = await freshPhone(); openWorld(); server.recipes = []; foodsRead.mockResolvedValue(true);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("planning the days of the grocery list", () => {
  it("starts from the meals of today's plan: with none moved, nothing would be saved", async () => {
    const week = await read(), same = await week.propose(DAYS, async (problem) => problem.meals.map((m) => m.start));
    expect(same?.meals).toEqual([]);
    expect(key(same!.after)).toEqual(key(await week.parts(DAYS)));
    expect(overrides()).toBe(0);
  });

  it("saves exactly what it showed, and Undo brings back the meals from before", async () => {
    const week = await read(), before = await week.parts(DAYS), plan = await proposed(week);
    expect(key(plan.before)).toEqual(key(before));
    expect(plan.repeats.after).toBeLessThanOrEqual(plan.repeats.before);
    expect(overrides()).toBe(0);
    const saved = await PLAN_PORTS.save(h, plan), now = await (await read()).parts(DAYS);
    expect(key(now)).toEqual(key(plan.after));
    expect(toBuy(now)).toBe(toBuy(plan.after));
    expect(await PLAN_PORTS.undo(h, saved)).toBeNull();
    expect(key(await (await read()).parts(DAYS))).toEqual(key(before));
  });

  it("saves nothing when a food of the proposal went on Avoid, or a target changed, before the tap", async () => {
    const first = await proposed(await read()); avoid(first.meals[0].components[0].name);
    await expect(PLAN_PORTS.save(h, first)).rejects.toThrow("so nothing was saved"); expect(overrides()).toBe(0);
    const second = await proposed(await read()), s = loadStore(), target = s.settings.activeTargetProfile!;
    saveStore({ ...s, settings: { ...s.settings, activeTargetProfile: { ...target, rest: { ...target.rest, kcal: 2600, carbs: 350 }, training: { ...target.training, kcal: 2600, carbs: 350 } } } });
    await expect(PLAN_PORTS.save(h, second)).rejects.toThrow("so nothing was saved"); expect(overrides()).toBe(0);
  });

  it("stops for a meal that they eat or change while the week is saving, and puts the others back", async () => {
    for (const touch of [
      (m: { date: string; slot: SlotId }) => saveEatenSlot(m.date, m.slot, `${DATE}T06:00:00.000Z`, `${DATE}T06:00:00.000Z`),
      (m: { date: string; slot: SlotId }) => saveItemOverride(m.date, m.slot, { baseMealId: null, title: "Mine", components: [line("White rice, cooked", 120)] }),
    ]) {
      const plan = await proposed(await read()), last = plan.meals.at(-1)!, base = overrides();
      const saving = PLAN_PORTS.save(h, { ...plan, stands: async () => { const ok = await plan.stands(); setTimeout(() => void touch(last), 0); return ok; } });
      await expect(saving).rejects.toThrow("Your meals or food rules changed, so nothing was saved");
      expect(overrides()).toBe(base + (loadStore().days[last.date]?.itemOverrides?.[last.slot]?.title === "Mine" ? 1 : 0));
    }
  });

  it("stops when the food rules change while the week is saving", async () => {
    const plan = await proposed(await read());
    // After the first meal is on the phone, at the first of the two looks at the rules that the next meal takes: that meal alone is fine under both.
    server.onRules = () => { if (overrides() > 0) { server.onRules = null; noteFoodRulesChanged(undefined, h.userId); } };
    await expect(PLAN_PORTS.save(h, plan)).rejects.toThrow("so nothing was saved"); expect(overrides()).toBe(0);
  });

  it("leaves a meal alone on Undo that they changed after the save", async () => {
    const plan = await proposed(await read()), saved = await PLAN_PORTS.save(h, plan), { date, slot } = plan.meals[0];
    await saveItemOverride(date, slot, { baseMealId: null, title: "Mine", components: [line("White rice, cooked", 120)] });
    expect(await PLAN_PORTS.undo(h, saved)).toContain("Any that you changed since stay");
    expect([overrides(), loadStore().days[date]?.itemOverrides?.[slot]?.title]).toEqual([1, "Mine"]);
  });

  it("leaves a single meal alone on Undo when they had it", async () => {
    const plan = await proposed(await read()), saved = (await PLAN_PORTS.save(h, plan)).slice(0, 1), { date, slot } = saved[0];
    await saveEatenSlot(date, slot, `${DATE}T06:00:00.000Z`, `${DATE}T06:00:00.000Z`);
    await expect(PLAN_PORTS.undo(h, saved)).rejects.toThrow("Undo left them alone");
    expect(loadStore().days[date]?.itemOverrides?.[slot]?.mutationId).toBe(saved[0].mutationId);
  });

  it("shows no proposal with a food that went on Avoid while it was made", async () => {
    const name = (await proposed(await read())).meals[0].components[0].name, week = await read();
    await expect(week.propose(DAYS, async (problem) => { avoid(name); return searchWeek(problem); })).rejects.toThrow("Your food rules changed just now");
  });

  it("does not offer a food that the rules have not cleared, because the save would refuse it", async () => {
    stockedKitchen(); // The person's own foods, and the server's answer has no verdict for them.
    const plan = await proposed(await read()), names = new Set(plan.meals.flatMap((m) => m.components.map((c) => c.name)));
    expect(names.has("White rice, cooked")).toBe(false);
    await PLAN_PORTS.save(h, plan);
    expect(key(await (await read()).parts(DAYS))).toEqual(key(plan.after));
  });

  it("never offers an avoided food", async () => {
    const first = await proposed(await read()), name = first.meals[0].components[0].name; avoid(name);
    expect((await proposed(await read())).meals.flatMap((m) => m.components.map((c) => c.name))).not.toContain(name);
  });

  it("leaves a meal that is set, eaten or a recipe as it is", async () => {
    await saveItemOverride(NEXT, "meal-1" as SlotId, { baseMealId: null, title: "Mine", components: [line("White rice, cooked", 120)] });
    await saveEatenSlot(DATE, "meal-2" as SlotId, `${DATE}T06:00:00.000Z`, `${DATE}T06:00:00.000Z`);
    const bowl = acceptedRecipe("Rice bowl", "White rice, cooked");
    Object.assign(bowl.ingredientSnapshot[0], { quantity: 200, unit: "g", foodRefId: null, foodDbId: null, foodRevisionId: null, grams: 200, state: "cooked" });
    server.recipes = [bowl];
    const week = await read(), plan = await proposed(week), moved = plan.meals.map((m) => `${m.date}:${m.slot}`), held = [`${NEXT}:meal-1`, `${DATE}:meal-1`, `${DATE}:meal-2`];
    expect(moved.filter((k) => held.includes(k))).toEqual([]);
    const of = (parts: readonly PlannedPart[]) => key(parts.filter((p) => held.includes(p.mealKey)));
    expect(of(plan.before).length).toBeGreaterThan(0);
    expect(of(plan.after)).toEqual(of(plan.before));
  });

  it("plans at most seven days, and still counts the foods of a longer list", async () => {
    const plan = await proposed(await read(), 10), dates = (parts: readonly PlannedPart[]) => new Set(parts.map((p) => p.mealKey.split(":")[0])).size;
    expect([plan.days, new Set(plan.meals.map((m) => m.date)).size <= 7, dates(plan.before), dates(plan.after)]).toEqual([7, true, 10, 10]);
  });
});

it("plans no day that a change of the food rules can fall in", () => {
  const boundary = new Date(2026, 9, 14).getTime();
  expect(["2026-10-13", "2026-10-14"].map((d) => endsBefore(d, boundary))).toEqual([true, false]);
  expect(endsBefore("2026-10-14", null)).toBe(true);
});

it("plans nothing while it is not known when the food rules change next", async () => {
  server.boundary = "not a date"; const week = await readWeek(h, DATE);
  await expect(week.propose(DAYS)).rejects.toThrow("Connect to the internet to plan your week.");
});
