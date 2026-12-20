import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const acceptedSelectionFromRow = (row: any) => ({
  id: row.id, localDate: row.local_date, slotId: row.slot_id, recipeId: row.recipe_id,
  recipeRevisionId: row.recipe_revision_id, recipeName: row.recipe_name,
  servingFraction: Number(row.serving_fraction), ingredientSnapshot: row.ingredient_snapshot,
  nutritionSnapshot: row.nutrition_snapshot, exactFitAvailable: row.exact_fit_available,
  approximateFitAvailable: row.approximate_fit_available, evidenceIssues: row.evidence_issues,
  planRevision: row.plan_revision, batchId: row.batch_id, baselineSwap: row.baseline_swap,
  baselineOverride: row.baseline_override, acceptedAt: row.accepted_at,
  preparedOn: row.prepared_on, reuseLimitDays: row.reuse_limit_days, storageGuidance: row.storage_guidance,
}) satisfies AcceptedRecipeSelection;
