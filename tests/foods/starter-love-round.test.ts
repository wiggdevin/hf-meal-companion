/** Starter selection, protein availability, and preference negation language. */
import { describe, expect, it } from "vitest";
import {
  initialStarterSelection, mentionedFoodChoices, STARTERS, starterChoices, starterFillShortRoles, starterSelectionValid,
} from "@/lib/foods/starter";
import { starterProteinAvailability } from "@/lib/foods/starter-availability";

const empty = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
const eats = (m: Record<string, string>) => Object.entries(m).filter(([, s]) => s === "eats").map(([id]) => id);

describe("love-round starter selection", () => {
  it("handles default preselect, pick-for-me filling, protein availability, and negation wording", () => {
    expect(eats(initialStarterSelection([], empty, "")).length).toBe(STARTERS.filter((s) => s.default).length);
    expect(initialStarterSelection([], empty, "", [], [], { preselectDefaults: false })).toEqual({});
    expect(eats(initialStarterSelection([], empty, "I love salmon", [], [], { preselectDefaults: false })))
      .toEqual(["salmon-wild-sockeye-cooked"]);
    const choices = starterChoices([], empty);
    const marks: Record<string, "eats" | "avoid" | "neutral"> = {
      "tofu-firm": "eats", "salmon-wild-sockeye-cooked": "eats", "chicken-breast-roasted": "avoid", "white-rice-cooked": "eats",
    };
    const added = starterFillShortRoles(choices, marks);
    expect(added).not.toContain("chicken-breast-roasted");
    expect(added.filter((id) => choices.find((c) => c.id === id)?.role === "protein")).toEqual([]);
    expect(added.filter((id) => choices.find((c) => c.id === id)?.role === "carb")).toHaveLength(1);
    expect(added.filter((id) => choices.find((c) => c.id === id)?.role === "fat")).toHaveLength(2);
    const next = { ...marks, ...Object.fromEntries(added.map((id) => [id, "eats" as const])) };
    expect(starterSelectionValid(eats(next), choices)).toBe(true);
    expect(eats(next)).toHaveLength(6); expect(starterFillShortRoles(choices, next)).toEqual([]);
    const pChoices = STARTERS.filter((i) => ["tofu-firm", "tempeh", "lentils-cooked"].includes(i.id));
    const pMarks = { "tofu-firm": "eats", tempeh: "eats", "chicken-breast-roasted": "eats" } as const;
    expect(starterProteinAvailability(pMarks, pChoices, 3)).toMatchObject({ selected: 2, eligible: 3, required: 3, ready: false });
    expect(starterProteinAvailability(pMarks, pChoices, 2).ready).toBe(true);
    const tofu = STARTERS.filter((i) => i.id === "tofu-firm");
    expect(mentionedFoodChoices("I don't like tofu", tofu).get("tofu-firm")).toBe("avoid");
    expect(mentionedFoodChoices("I do not like tofu", tofu).get("tofu-firm")).toBe("avoid");
    expect(mentionedFoodChoices("No problem with tofu", tofu).get("tofu-firm")).toBeUndefined();
    expect(mentionedFoodChoices("No complaints about tofu", tofu).get("tofu-firm")).toBeUndefined();
  });
});
