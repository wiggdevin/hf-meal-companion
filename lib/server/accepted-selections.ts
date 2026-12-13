/** One `recipe_plan_selections` row as the contract the accepted-recipe overlay reads. */
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

// The row is database output in the column types of the recipe-plan migrations; callers pass
// PostgREST's untyped rows, exactly as the plan route read them before this moved here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function acceptedSelectionFromRow(row: any) {
  return { id: row.id,
    localDate: row.local_date, slotId: row.slot_id, recipeId: row.recipe_id,
    recipeRevisionId: row.recipe_revision_id, recipeName: row.recipe_name,
    servingFraction: Number(row.serving_fraction), ingredientSnapshot: row.ingredient_snapshot,
    nutritionSnapshot: row.nutrition_snapshot, exactFitAvailable: row.exact_fit_available,
    approximateFitAvailable: row.approximate_fit_available, evidenceIssues: row.evidence_issues,
    planRevision: row.plan_revision, batchId: row.batch_id,
    baselineSwap: row.baseline_swap, baselineOverride: row.baseline_override,
    acceptedAt: row.accepted_at,
    preparedOn: row.prepared_on, reuseLimitDays: row.reuse_limit_days,
    storageGuidance: row.storage_guidance } satisfies AcceptedRecipeSelection;
}
