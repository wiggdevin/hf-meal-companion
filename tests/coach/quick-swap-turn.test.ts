import { expect, it, vi } from "vitest";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { clearEvidence } from "@/tests/coach/fixtures/read-evidence";
import { finalStep, makeDb, noClassify, stubCoachEnv, toolStep, uid } from "./_w4c3_turn_harness";
import { makeComposedMeal } from "@/tests/today/_fixtures";

vi.mock("@/lib/coach/suggest-policy", async orig => ({
  ...await orig<typeof import("@/lib/coach/suggest-policy")>(), loadSuggestionEvidence: () => clearEvidence(),
}));
vi.mock("@/lib/server/catalog-names", () => ({ sameNameRefIds: async () => [] }));
stubCoachEnv();
it("supplies the main Coach with portioned quick options and grounds the selected swap under current account rules", async () => {
  const id = uid("1"), date = "2026-11-15", now = date + "T09:14:00Z";
  const { client } = makeDb({ constraint_profiles: [{ avoid_allergens: [], avoid_food_ref_ids: [],
    banned_categories: [], custom_rules: [] }], account_rules_clock: [{ rules_rev: 4 }], evidence_clock: [{ evidence_rev: 9 }] });
  const idea = makeComposedMeal("Eggs", { prepMinutes: 10 });
  idea.items[0].foodRefId = id;
  const suggest = vi.fn().mockResolvedValue([idea]);
  const searchFoods = async () => [{ ...idea.items[0], brand: null, prefStatus: "eats", allergenTags: [],
    category: [], checkedAllergens: [], portionGrams: 50 }];
  const generate = vi.fn().mockResolvedValueOnce(toolStep("suggest_options", { kind: "meal", wish: "quick meal in 15 minutes", slot: "meal-2" }))
    .mockResolvedValue(finalStep("Swapped lunch.", { actions: [{ kind: "set_slot_meal", from: date, slot: "meal-2",
      title: "Eggs", items: [{ name: "Eggs", grams: 150 }] }] }));
  const result = await runTurn(client, client, "u", { threadId: null, messageId: id,
    shownDay: { date, slots: [{ slot: "meal-2", title: "Roasted chicken", clear: true, macros: [240, 40, 0, 9],
      items: [{ name: "Roasted chicken", qty: 150, unit: "g", macros: [240, 40, 0, 9] }] }] },
    text: "Swap meal 2 today for something I can make in 15 minutes", now, tz: "UTC" }, {
    generate: generate as never, classifyIntent: noClassify(), ports: { suggest, searchFoods } as never, newId: () => id,
    now: () => Date.parse(now), replyCheck: { searchFoods: async () => [], profileRules: async () => null },
  });
  expect(suggest).toHaveBeenCalledWith("u", expect.objectContaining({ maxMinutes: 15, novelty: true, slot: "meal-2", date }));
  expect(generate).toHaveBeenCalledTimes(2);
  const transcript = JSON.stringify(generate.mock.calls[1]);
  expect(transcript.includes("prepMinutes")).toBe(true);
  expect(result.actions).toMatchObject([{ kind: "set_slot_meal", slot: "meal-2", dates: [date],
    items: [{ verdict: "allowed", grams: 150, foodRefId: id }] }]);
  expect(result.rules).toMatchObject({ rulesVersion: 4, evidenceVersion: 9 });
});
