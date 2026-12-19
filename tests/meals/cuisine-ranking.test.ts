// onb3: stated cuisines visibly rank plates without filtering or bypassing Avoid.
import { describe, expect, it } from "vitest";
import { starterFood } from "@/lib/foods/starter";
import { cuisineFactor, cuisineRanking } from "@/lib/meals/cuisine";
import { onboardingPlanPreview } from "@/lib/onboarding/plan-preview";
import { buildCompletedSettings, createOnboardingState, onboardingReducer } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import { datesFrom } from "./_helpers";
const foods = ["chicken-breast-roasted", "ground-beef-90-10-cooked", "salmon-wild-sockeye-cooked", "egg-whole-large",
  "tofu-firm", "lentils-cooked", "black-beans-cooked", "white-rice-cooked", "brown-rice-cooked", "sweet-potato-baked",
  "potato-baked-with-skin", "oatmeal-cooked", "corn-tortilla", "whole-wheat-bread", "broccoli-cooked", "spinach-cooked",
  "green-beans-cooked", "avocado", "olive-oil", "almonds", "greek-yogurt-plain-nonfat", "banana", "blueberries"]
  .map((id) => starterFood(id, "eats"));
const WEEK = datesFrom("2026-10-08", 7);
function settings(cuisines: string[] | null) {
  let state = createOnboardingState(defaultSettings());
  for (const action of [{ type: "edit_body", key: "heightCm", value: "178" },
    { type: "edit_body", key: "birthYear", value: "1990" }, { type: "set_sex", value: "male" },
    { type: "edit_weight", value: "185" }, { type: "set_activity", value: "moderate" },
    { type: "set_goal", value: "recomp" }] as const) state = onboardingReducer(state, action);
  return { ...buildCompletedSettings(defaultSettings(), state, new Date(2026, 9, 8, 9, 30)),
    mealsPerDay: 4, cuisines: cuisines as never };
}
const week = (c: string[] | null) => WEEK.map((d) => onboardingPlanPreview(settings(c), foods, d).meals.map((m) => m.name));
describe("stated cuisines shape the plan", () => {
  it("shapes plates, stays neutral when empty/unknown, stays inside pool, and obeys Avoid", () => {
    const american = week(["american"]), latin = week(["latin_american"]);
    const southAsian = week(["south_asian", "mediterranean"]);
    const diff = (a: string[][], b: string[][]) => a.flat().filter((n, i) => n !== b.flat()[i]).length;
    const cnt = (p: string[][], w: string) => p.flat().filter((n) => n.includes(w)).length;
    expect([diff(american, latin) >= 3, diff(american, southAsian) >= 3,
      cnt(latin, "corn tortilla") > cnt(american, "corn tortilla"),
      cnt(american, "whole wheat bread") > cnt(latin, "whole wheat bread"), week([]),
      cuisineRanking([]), cuisineRanking(["not_a_cuisine"]),
      cuisineFactor([{ food: { ...foods[0], name: "Unlisted test food" }, part: "anchor", kcal: 300 }],
        "main", cuisineRanking(["japanese"])!)]).toEqual([true, true, true, true, week(null), undefined, undefined, 1]);
    const names = new Set(foods.map((f) => f.name));
    for (const c of [["japanese"], ["african", "caribbean"], ["italian"]]) for (const d of WEEK) {
      const day = onboardingPlanPreview(settings(c), foods, d);
      expect([day.emptySlots, day.meals.every((m) => m.components.every((p) => names.has(p.name)))]).toEqual([0, true]);
    }
    const avoided = foods.map((f) => f.name.startsWith("Corn tortilla") ? { ...f, status: "avoid" as const } : f);
    const tort = foods.find((f) => f.name.startsWith("Corn tortilla"))!.name;
    for (const d of WEEK) expect(onboardingPlanPreview(settings(["latin_american"]), avoided, d).meals
      .flatMap((m) => m.components.map((p) => p.name))).not.toContain(tort);
  });
});
