/** Single policy-input builder shared by catalog read-back and newly written barcode drafts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { labelEvidence, mergeStoredEvidence, namedAllergenHints, withCrustaceanAllowance,
  type StoredAllergenEvidence } from "@/lib/policy/allergens";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { readAllergenChecks, readAllergenEvidence } from "@/lib/server/allergen-evidence";
import { policyCategoriesOf } from "@/lib/server/catalog";

export type ScannedAllergenSources = { checks: Map<string, string[]>; stored: Map<string, Record<string, StoredAllergenEvidence>> };
export function policyEvidence(input: {
  foodRefId: string; prefStatus: "eats" | "avoid" | null; description: string;
  category: string | null; policyCategories: string[] | null | undefined;
  qualityFlags: string[]; ingredientCount: number; allergenTags: string[];
}) {
  const unconfirmed = !input.allergenTags.length && input.qualityFlags.includes("allergens_text_unconfirmed");
  return {
    foodRefId: input.foodRefId, allergenTags: input.ingredientCount > 0 && !unconfirmed ? input.allergenTags : null,
    category: policyCategoriesOf(input.policyCategories, { description: input.description, category: input.category }),
    rowRead: true as const, onEatsList: input.prefStatus === "eats", onAvoidList: input.prefStatus === "avoid",
  };
}
export async function readScannedAllergenSources(client: SupabaseClient, userId: string, revisionId: number): Promise<ScannedAllergenSources> {
  const key = `catalog_revision:${revisionId}`;
  const [checks, stored] = await Promise.all([readAllergenChecks(client, userId, [key]), readAllergenEvidence(client, [key])]);
  return { checks, stored };
}
export function mergeScannedAllergenFacts(
  profile: ConstraintProfile, revisionId: number, ingredientsText: string | null,
  tags: readonly string[], sources: ScannedAllergenSources, verbatim = true,
) {
  const key = `catalog_revision:${revisionId}`;
  const live = labelEvidence(withCrustaceanAllowance(profile.avoid_allergens), ingredientsText, tags, { verbatim });
  // A dairy rule may be held only in the profile, so a label's own milk statement is read for every account.
  const milk = labelEvidence(["dairy"], ingredientsText, tags, { verbatim }).dairy;
  const stored = sources.stored.get(key) ?? {};
  // A custom rule is no allergy, so `live` holds none of its keys: keep what is stored as listed for it to read.
  // A stored "not listed" clears a diet choice, so it is never passed through.
  const listed = profile.custom_rules?.length ? Object.entries(stored).filter(([, found]) => found.level === "listed") : [];
  const allergenEvidence = { ...Object.fromEntries(listed),
    ...(milk?.level === "listed" ? { dairy: milk } : {}), // never as "not listed", which would clear a diet choice
    ...mergeStoredEvidence(live, stored) };
  return {
    allergenEvidence,
    checkedAllergens: sources.checks.get(key) ?? [], ingredientsText, ingredientsTextIsLabel: verbatim,
  };
}
export async function scannedAllergenFacts(
  client: SupabaseClient, userId: string, profile: ConstraintProfile, revisionId: number,
  ingredientsText: string | null, tags: readonly string[], verbatim = true,
) {
  return mergeScannedAllergenFacts(profile, revisionId, ingredientsText, tags,
    await readScannedAllergenSources(client, userId, revisionId), verbatim);
}
export const scannedAllergenTags = (
  ingredients: readonly { name: string; allergen_tags?: readonly string[] | null }[], avoidAllergens: readonly string[],
): string[] => [...new Set([
  ...ingredients.flatMap((i) => i.allergen_tags ?? []),
  ...namedAllergenHints(ingredients.map((i) => i.name).join(", "), avoidAllergens),
])];
