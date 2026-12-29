import { expect, it } from "vitest";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { policyCategoriesOf } from "@/lib/server/catalog";

// A never-sorted row that only the pea wording knows stays unsorted: knowing it is a bean says nothing about onions.
const judge = (foodName: string, banned: string) => evaluatePolicy(
  { avoid_allergens: [], avoid_food_ref_ids: [], conditions: [], banned_categories: [banned] },
  { foodRefId: null, allergenTags: null, onEatsList: false, onAvoidList: false, foodName, category: policyCategoriesOf(null, { description: foodName, category: null }) },
).verdict;

it.each(["Peas, dry", "Dried green peas", "Green peas, dried", "Chicken with peas, dried"])(
  "a never-sorted %s is blocked by a beans ban and stays not verified under an onion ban", (name) => {
    expect(judge(name, "beans")).toBe("blocked");
    expect(judge(name, "onion_garlic")).toBe("unverified");
  });
