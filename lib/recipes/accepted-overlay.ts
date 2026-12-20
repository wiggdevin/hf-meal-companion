import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { FoodComponent, Macros, SlotId, Store, StoredDay } from "@/lib/types";

const MACRO_KEYS = ["kcal", "protein", "carbs", "fat"] as const;
const VERDICT_KEYS = ["ruleMark", "ruleMarkEpoch", "ruleMarkVerdictEpoch", "ruleMarkRulesKey"] as const;
const PROJECTION_KEYS = [...VERDICT_KEYS, "ruleIngredients", "ruleAvoided"] as const;

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.entries(v).sort(([a], [b]) => a.localeCompare(b))
      .map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "undefined";
}
const baselineMutationId = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v) && typeof (v as { mutationId?: unknown }).mutationId === "string"
    ? (v as { mutationId: string }).mutationId : null;
function withoutProjection<T extends object>(v: T): T {
  const copy = { ...v } as Record<string, unknown>;
  for (const k of PROJECTION_KEYS) delete copy[k];
  return copy as T;
}
function foodOverride(v: unknown): unknown {
  if (!v || typeof v !== "object" || Array.isArray(v)) return v;
  const { time: _t, mutationId: _m, ...food } = withoutProjection(v as Record<string, unknown>);
  void _t; void _m;
  return food;
}

/** Read-only phone projection of accepted recipe selections over the local store. */
export function withAcceptedRecipeSelections(store: Store, selections: readonly AcceptedRecipeSelection[]): Store {
  const days = { ...store.days };
  const avoids = localAvoids(store.foods);
  for (const sel of selections) {
    const slot = sel.slotId as SlotId;
    if (!/^meal-[1-6]$/.test(slot)) continue;
    const vals = MACRO_KEYS.map((k) => sel.nutritionSnapshot[k]?.value);
    if (vals.some((v) => v == null || !Number.isFinite(v))) continue;
    const macros = Object.fromEntries(MACRO_KEYS.map((k, i) => [k, vals[i]])) as Macros;
    const original: StoredDay = days[sel.localDate] ?? { date: sel.localDate };
    if (original.eaten?.[slot]) continue;
    const prior = original.itemOverrides?.[slot];
    const baseMut = baselineMutationId(sel.baselineOverride);
    if (prior?.mutationId && prior.mutationId !== baseMut) continue;
    if (original.swaps?.[slot] || (prior && !prior.followPlan)) {
      const sameIntent = prior?.mutationId && prior.mutationId === baseMut;
      const captured = sel.acceptedAt
        && (sameIntent || !original.updatedAt || Date.parse(original.updatedAt) <= Date.parse(sel.acceptedAt))
        && canonical(original.swaps?.[slot] ?? null) === canonical(sel.baselineSwap ?? null)
        && canonical(foodOverride(prior ?? null)) === canonical(foodOverride(sel.baselineOverride ?? null));
      if (!captured) continue;
    }
    const components: FoodComponent[] = [{ name: sel.recipeName, qty: sel.servingFraction, unit: "whole", role: "free", macros }];
    const ruleIngredients = Array.isArray(sel.ingredientSnapshot)
      ? sel.ingredientSnapshot.map((l) => l?.name).filter((n): n is string => typeof n === "string") : undefined;
    const ruleAvoided = avoidedLine(sel.ingredientSnapshot, avoids);
    days[sel.localDate] = {
      ...original,
      itemOverrides: {
        ...original.itemOverrides,
        [slot]: {
          ...withoutProjection(prior ?? {}), baseMealId: `recipe:${sel.recipeRevisionId}`,
          title: sel.recipeName, components, followPlan: false, cleared: false, removed: false,
          ...Object.fromEntries(VERDICT_KEYS.filter((k) => sel[k] !== undefined).map((k) => [k, sel[k]])),
          ...(ruleIngredients ? { ruleIngredients } : {}),
          ...(ruleAvoided !== undefined ? { ruleAvoided } : {}),
        },
      },
    };
  }
  return { ...store, days };
}
