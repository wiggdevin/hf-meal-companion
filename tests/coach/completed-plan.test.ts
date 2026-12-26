import { describe, expect, it } from "vitest";
import { completedIdeasReply } from "@/lib/coach/completed-ideas";
import { completedPlanReply } from "@/lib/coach/completed-plan";
import { planRead, withoutPlanReports, type PlanRead } from "@/lib/coach/plan-report";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { UiBlock } from "@/lib/coach/ui-blocks";
import { RECIPE_IDEAS_INSTEAD } from "@/lib/recipe-pilot-copy";

describe("completed plan report is an exact authored fact", () => {
  const slot = { slot: "meal-4", label: "Meal 4", title: "Sourdough toast, bacon & eggs", time: "08:00", state: "pending",
    items: ["75 g Bread, sourdough - 200 kcal", "75 g Bacon, pan-fried - 325 kcal", "37.5 g Eggs, cooked - 55 kcal"] };
  const read: PlanRead = { date: "2026-11-22", slots: [slot] };
  const req = "What's my breakfast a week from today?";
  const calls = [{ name: "get_plan", ok: true }];
  const reply = (msg = req, reads: PlanRead[] = [read], tools = calls) => completedPlanReply(msg, tools, reads, "2026-11-15");

  it.each([1, 2, 3])("renders %s items cleanly and leaves later advice unexempted", (count) => {
    const selected = { ...read, slots: [{ ...slot, items: slot.items.slice(0, count) }] };
    const text = reply(req, [selected])!;
    expect(text).toContain(`On November 22, your breakfast is ${slot.title} at 08:00.`);
    expect(withoutPlanReports(text, [selected])).toBe("");
    expect(text).not.toContain("not re-checked");
    if (count === 3) expect(text).toContain("37.5 g Eggs, cooked");
    if (count === 1) expect(text).not.toContain(" and ");
  });

  it("gives no pass to a meal that Today marks against the food rules", () => {
    const marked = { ...read, slots: [{ ...slot, rule_mark: "Today marks this meal" }] };
    expect(reply(req, [marked])).toBeNull();
    expect(withoutPlanReports(reply()!, [marked])).toBe(reply());
  });

  it("handles eaten/slot-id requests, multi-slot selection, and rejects unbound/invalid inputs", () => {
    expect(reply("Show me my meal 4 on 2026-11-22.", [{ ...read, slots: [{ ...slot, state: "eaten" }] }]))
      .toContain("your meal-4");
    expect(reply(req, [{ ...read, slots: [slot, { ...slot, slot: "meal-1", time: "18:00", title: "Rice bowl" }] }]))
      .toContain(`your breakfast is ${slot.title}`);
    expect(withoutPlanReports(`${reply()!} Try sourdough toast for dinner.`, [read])).toBe("Try sourdough toast for dinner.");
    for (const msg of ["What's my plan a week from today?", "What's my breakfast a week from today and is it safe?",
      "Swap my breakfast a week from today", "What's my breakfast on November 22 then recommend dinner?",
      "What's my breakfast next made-up day?"]) expect(reply(msg)).toBeNull();
    for (const t of [[], [{ name: "get_plan", ok: false }], [...calls, { name: "search_foods", ok: true }], [...calls, ...calls]]) {
      expect(reply(req, [read], t)).toBeNull();
    }
    for (const r of [[], [{ ...read, date: "2026-11-23" }], [read, read], [{ ...read, slots: [{ ...slot, time: "18:00" }] }],
      [{ ...read, slots: [slot, { ...slot, slot: "meal-2" }] }], [{ ...read, slots: [{ ...slot, state: "empty" }] }],
      [{ ...read, slots: [{ ...slot, state: "unknown" }] }], [{ ...read, slots: [{ ...slot, items: [] }] }]]) {
      expect(reply(req, r)).toBeNull();
    }
    const malformed = planRead({ ...read, slots: [slot, { slot: "meal-5" }] });
    expect(malformed).toBeNull();
    expect(reply(req, malformed ? [malformed] : [])).toBeNull();
    for (const title of ["Tofu is safe", "Gluten-free toast", "Healthy oats", "Toast. Try tofu", "Toast; recommend tofu"]) {
      expect(reply(req, [{ ...read, slots: [{ ...slot, title }] }])).toBeNull();
    }
    for (const item of ["2 slices toast - 80 kcal", "75 g toast", "75 g tofu recommended for dinner - 80 kcal",
      "75 g toast. Try tofu - 80 kcal"]) expect(reply(req, [{ ...read, slots: [{ ...slot, items: [item] }] }])).toBeNull();
  });
});

describe("completed-ideas review and recipe fallback copy", () => {
  const meal: ComposedMeal = {
    wish: "chicken wrap", slot: null,
    items: [{ name: "Chicken breast, roasted", foodRefId: "ref", catalogFoodRevisionId: 1, grams: 100,
      kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4,
      macros: { kcal: 165, protein: 31, carbs: 0, fat: 4 }, verdict: "allowed" }],
    totals: { kcal: 165, protein: 31, carbs: 0, fat: 4 }, target: { kcal: 300, protein: 9, carbs: 40, fat: 8 },
    flagged: [], fitsTarget: false, fitNote: "Over on protein by 22 g for this slot",
  };
  const reply = (meals: ComposedMeal[], result?: unknown, msg?: string) =>
    completedIdeasReply("make me a chicken wrap that fits my macros", [{ name: "compose_meal", ok: true, result }], meals,
      [{ kind: "food_ideas", id: "i", v: 1, ideas: meals }] as UiBlock[], msg);

  it("handles non-fitting, fitting shortcut, shortfalls, gated notices, holds, and fallback copy", async () => {
    expect(reply([meal])).toBe("Here is 1 option to review. Over on protein by 22 g for this slot.");
    const fit = { ...meal, fitsTarget: true, fitNote: null };
    expect(reply([fit])).toBe("Here are 1 meal ideas. The cards show portions and target fit.");
    const short = { ...fit, shortfallNote: "2 of 3 fit your remaining macros",
      leftOut: [{ term: "chicken parmesan", why: "not_found" as const }] };
    const st = reply([short, short])!;
    expect(st).toBe("Here are 2 options to review. 2 of 3 fit your remaining macros. The card shows what was left out.");
    expect(st).not.toContain("chicken");
    const msg = "Only one option could be checked.";
    const gated = reply([meal], { notice: RECIPE_IDEAS_INSTEAD, message: msg }, msg)!;
    expect(gated.startsWith(RECIPE_IDEAS_INSTEAD)).toBe(true);
    expect(gated.split(msg)).toHaveLength(2);
    expect(gated.indexOf("Here is")).toBeGreaterThan(gated.indexOf(RECIPE_IDEAS_INSTEAD));
    expect(gated.indexOf(msg)).toBeGreaterThan(gated.indexOf(meal.fitNote!));
    for (const bad of [{ ...meal, refusals: ["Cheese was refused."] }, { ...meal, items: [{ ...meal.items[0], grams: 0 }] },
      { ...meal, incomplete: { reason: "incoherent" } }, { ...meal, items: [{ ...meal.items[0], verdict: "blocked" as const }] },
      { ...meal, items: [{ ...meal.items[0], foodRefId: "" }] }]) expect(reply([bad])).toBeNull();
    expect(reply([meal], { refusals: ["Cheese was refused."] })).toBeNull();
    const authored = reply([{ ...meal, shortfallNote: msg, leftOut: [{ term: "cheese", why: "not_found" as const }] }])!
      .replace(meal.fitNote!, "").replace(msg, "");
    expect(authored).not.toMatch(/\b(?:fits?|target|within|safe|allowed)\b/i);
    expect(authored.toLowerCase()).not.toContain("chicken");
    expect(authored.toLowerCase()).not.toContain("cheese");
    const { fastSuggestionReply } = await import("@/lib/server/coach-turn/fast-path-copy");
    expect(fastSuggestionReply("recipe", false, [{ fitsTarget: true, allItemsOnEats: true }] as never)).not.toMatch(/unavailable/i);
  });
});
