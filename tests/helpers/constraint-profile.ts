/** Explicit test constraint profile fixture (replaced removed `DEFAULT_PROFILE`). */
import type { ConstraintProfile } from "@/lib/policy/constraints";

export const TEST_PROFILE: ConstraintProfile = {
  avoid_allergens: ["gluten", "dairy", "apple"],
  avoid_food_ref_ids: [],
  banned_categories: ["raw_cruciferous", "raw_leafy_greens", "onion_garlic", "beans", "simple_sugars"],
};
