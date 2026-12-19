import { ruleMarkFromWire } from "@/lib/foods/rule-mark-wire";
import type { RuleMark } from "@/lib/types";

export const RECIPE_WIRE_UNCHECKED = "We couldn't check this recipe against your food rules.";

export function recipeRuleMarkFromWire(owner: unknown): RuleMark | null {
  const value = owner && typeof owner === "object" && "ruleMark" in owner ? (owner as { ruleMark: unknown }).ruleMark : undefined;
  return value === null ? null : ruleMarkFromWire(value) ?? { verdict: "unknown", reason: RECIPE_WIRE_UNCHECKED };
}
export const withRecipeRuleMark = <T extends object>(owner: T): T & { ruleMark: RuleMark | null } =>
  ({ ...owner, ruleMark: recipeRuleMarkFromWire(owner) });

export class RecipeRulesUncheckedError extends Error {
  constructor(message: string, readonly ruleMark: RuleMark) {
    super(message);
    this.name = "RecipeRulesUncheckedError";
  }
}
export const rulesUncheckedMark = (cause: unknown): RuleMark | null =>
  cause instanceof RecipeRulesUncheckedError ? cause.ruleMark : null;
