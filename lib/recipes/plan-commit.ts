import type { CatalogRecipe } from "@/lib/recipe-catalog/types";
import type { ConstraintProfile, PolicyEvidence } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { TargetRevision } from "@/lib/types";
import { adaptRecipeServing, type Adaptation, type AdaptationEvidence } from "@/lib/recipes/adapt";
import { recipeEligibility } from "@/lib/recipes/eligibility";

export type PlanRecipeRequest = {
  userId: string; localDate: string; slotId: string; recipeId: string; recipeRevisionId: string;
  servingFraction: number; acceptApproximate: boolean; expectedTargetRevision: number;
  expectedRulesRevision: string; expectedPlanRevision: number; idempotencyKey: string;
};
export type PlanRecipeSelection = Readonly<{
  userId: string; localDate: string; slotId: string; recipeId: string; recipeRevisionId: string;
  targetRevisionId: string; targetRevision: number; rulesRevision: string; planRevision: number;
  idempotencyKey: string; requestFingerprint: string; servingFraction: number;
  ingredientSnapshot: Adaptation["lines"]; nutritionSnapshot: Adaptation["nutrition"];
  exactFitAvailable: boolean; approximateFitAvailable: boolean; evidenceIssues: Adaptation["issues"];
}>;
export type CurrentPlanAuthority = {
  recipe: CatalogRecipe; target: TargetRevision; rulesRevision: string; profile: ConstraintProfile;
  evidenceBySeq: Readonly<Record<number, Partial<PolicyEvidence>>>;
  explicitAvoidFoodRefIds: readonly string[]; explicitAvoidFoodDbIds?: readonly string[];
  explicitAvoidNames?: readonly string[]; preferenceFlags: readonly PolicyPreferenceFlag[];
  adaptationEvidence: AdaptationEvidence;
};
export type PlanCommitPort = {
  findByIdempotencyKey: (userId: string, key: string) => Promise<PlanRecipeSelection | null>;
  loadCurrent: (userId: string, recipeId: string, revisionId: string) => Promise<CurrentPlanAuthority>;
  saveIfCurrent: (selection: PlanRecipeSelection, expected: PlanRecipeRequest) => Promise<PlanRecipeSelection>;
};

const fingerprint = (r: PlanRecipeRequest) => JSON.stringify([
  r.userId, r.localDate, r.slotId, r.recipeId, r.recipeRevisionId, r.servingFraction,
  r.acceptApproximate, r.expectedTargetRevision, r.expectedRulesRevision, r.expectedPlanRevision,
]);

export async function commitRecipeToPlan(request: PlanRecipeRequest, port: PlanCommitPort): Promise<PlanRecipeSelection> {
  if (!request.userId || !request.idempotencyKey || !request.slotId || !/^\d{4}-\d{2}-\d{2}$/.test(request.localDate)) {
    throw new Error("Invalid plan selection identity");
  }
  const requestFingerprint = fingerprint(request);
  const prior = await port.findByIdempotencyKey(request.userId, request.idempotencyKey);
  if (prior) {
    if (prior.requestFingerprint !== requestFingerprint) throw new Error("Idempotency key conflict");
    return prior;
  }
  const current = await port.loadCurrent(request.userId, request.recipeId, request.recipeRevisionId);
  if (current.recipe.recipeId !== request.recipeId || current.recipe.revisionId !== request.recipeRevisionId
    || current.recipe.publicationState !== "published") {
    throw new Error("Recipe revision changed or was withdrawn; refresh the preview");
  }
  if (current.target.revision !== request.expectedTargetRevision || !current.target.id) {
    throw new Error("Target revision changed; refresh the preview");
  }
  if (current.rulesRevision !== request.expectedRulesRevision) throw new Error("Food rules changed; refresh the preview");
  const eligibility = recipeEligibility(current.recipe, current);
  if (eligibility.status !== "eligible") {
    throw new Error(`Recipe is no longer eligible: ${eligibility.reasons[0]?.message ?? eligibility.status}`);
  }
  const adaptation = adaptRecipeServing(current.recipe, request.servingFraction, current.adaptationEvidence);
  if (!adaptation.exactFitAvailable && !request.acceptApproximate) {
    throw new Error("Recipe evidence is incomplete; review the approximate plan before saving");
  }
  if (adaptation.lines.some((l) => l.quantity <= 0 || (l.foodRevisionId === null && l.foodDbId === null))) {
    throw new Error("Recipe quantity or ingredient identity cannot be pinned");
  }
  const selection: PlanRecipeSelection = {
    userId: request.userId, localDate: request.localDate, slotId: request.slotId,
    recipeId: request.recipeId, recipeRevisionId: request.recipeRevisionId,
    targetRevisionId: current.target.id, targetRevision: current.target.revision,
    rulesRevision: current.rulesRevision, planRevision: request.expectedPlanRevision + 1,
    idempotencyKey: request.idempotencyKey, requestFingerprint, servingFraction: request.servingFraction,
    ingredientSnapshot: adaptation.lines.map((l) => ({ ...l })),
    nutritionSnapshot: Object.fromEntries(Object.entries(adaptation.nutrition).map(([k, v]) => [k, { ...v }])),
    exactFitAvailable: adaptation.exactFitAvailable, approximateFitAvailable: adaptation.approximateFitAvailable,
    evidenceIssues: adaptation.issues.map((i) => ({ ...i })),
  };
  return port.saveIfCurrent(selection, request);
}
