/** Pure reward preview: runs Today's `resolveDay` over the draft settings and picked foods. */
import type { Food } from "@/lib/foods";
import { normalizeFoodName } from "@/lib/foods/normalize";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesKey, mealEvidenceOf } from "@/lib/foods/rule-marks";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import type { FoodComponent, Settings, Store, TargetRevision } from "@/lib/types";

export type PreviewAccount = { store: Store; verified: ReadonlySet<string> | null };
/** Preview-only revision number; server revisions start at 1. */
export const PREVIEW_TARGET_REVISION = 0;
export type PlanPreviewMeal = {
  label: string; time: string; name: string; kcal: number; proteinG: number; components: FoodComponent[];
};
export type PlanPreview = { date: string; meals: PlanPreviewMeal[]; emptySlots: number };

function previewTargetSettings(settings: Settings, date: string): Settings {
  const candidate = settings.activeTargetProfile;
  if (!candidate || typeof candidate.revision === "number") return settings;
  const preview = { ...candidate, revision: PREVIEW_TARGET_REVISION, effectiveFrom: date } as TargetRevision;
  delete preview.id;
  return { ...settings, activeTargetProfile: preview, targetHistory: [], targetHistorySince: null };
}

function foodsAfterSave(existing: Record<string, Food>, picks: readonly Food[]): Record<string, Food> {
  const marks = new Map(picks.map((f) => [normalizeFoodName(f.name), f.status]));
  const foods: Record<string, Food> = Object.fromEntries(Object.entries(existing).map(([id, f]) => {
    const mark = marks.get(normalizeFoodName(f.name));
    return [id, mark ? { ...f, status: mark } : { ...f }];
  }));
  for (const pick of picks) foods[pick.id] = { ...pick };
  return foods;
}
/** Reuse server-verified Eats only when stamped for the draft settings' exact rules key. */
function previewVerified(
  foods: Record<string, Food>, picks: readonly Food[], verified: ReadonlySet<string> | null, settings: Settings,
): ReadonlySet<string> {
  const pickIds = picks.filter((f) => f.status === "eats").map((f) => f.id);
  if (!(verified instanceof StampedEligibleSet) || verified.revoked || verified.rulesKey !== foodRulesKey(settings)) {
    return new Set(pickIds);
  }
  const ids = [...pickIds, ...[...verified].filter((id) => foods[id]?.status === "eats")];
  return new StampedEligibleSet(ids, verified.marks, verified.rulesKey, verified.epoch,
    mealEvidenceOf(verified), verified.verifiedAt, verified.accountId, verified.sentences, undefined, verified.boundary);
}

export function onboardingPlanPreview(
  settings: Settings, foods: readonly Food[], date: string, account?: PreviewAccount,
): PlanPreview {
  const store: Store = account ? { ...account.store } : defaultStore();
  store.settings = { ...previewTargetSettings(settings, date), ruleReviewReady: true };
  store.foods = account
    ? foodsAfterSave(account.store.foods, foods)
    : Object.fromEntries(foods.filter((f) => f.status === "eats").map((f) => [f.id, { ...f }]));
  const verified = account
    ? previewVerified(store.foods, foods, account.verified, store.settings)
    : new Set(Object.keys(store.foods));
  const day = resolveDay(store, date, 0, verified);
  const meals = day.slots
    .filter((s) => s.meal !== null && s.components.length > 0)
    .map((s) => ({
      label: s.label, time: s.time, name: s.meal!.name,
      kcal: Math.round(s.macros.kcal), proteinG: Math.round(s.macros.protein),
      components: s.components.map((p) => ({ ...p, macros: { ...p.macros } })),
    }));
  return { date, meals, emptySlots: day.slots.length - meals.length };
}
