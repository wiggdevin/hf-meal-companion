import type { AccountHandle } from "@/lib/device/account";
import { noteRulesToken } from "@/lib/foods/rules-epoch";

/** JG-002: a stamp, and a server whose rules still are what it says. For tests about other things. */
export const STAMP = { rulesVersion: 4, evidenceVersion: 9, ruleBoundaryAt: null } as const;

/** For `vi.mock("@/lib/foods/world/rules-version-client", …)`. Like the real one it notes the token it read. */
export const unmovedRules = {
  readRulesState: async (h: AccountHandle) => {
    const token = { rulesVersion: 4, evidenceVersion: 9 };
    noteRulesToken(token, h.userId);
    return { token, world: "open" as const, ruleBoundaryAt: null };
  },
};

/**
 * For `vi.mock("@/lib/foods/eligible-client", …)` and `vi.mock("@/lib/foods/rule-marks", …)`: the
 * account's verified foods can be read and clear every line, so a test about something else never
 * meets the rules check of lib/coach/plan-write.ts. That check is tested in plan-write.test.ts.
 */
export const allVerified = {
  loadEligibleLocalFoodIds: async () => new Set<string>(),
};
export const everyLineClear = async (original: () => Promise<typeof import("@/lib/foods/rule-marks")>) =>
  ({ ...(await original()), componentRuleMark: () => null, recipeRuleMark: () => null });

/** For `vi.mock("@/lib/recipes/accepted-client", …)`: the person planned no recipe for any meal. */
export const noPlannedRecipe = { loadAcceptedRecipeSelections: async () => [] };
