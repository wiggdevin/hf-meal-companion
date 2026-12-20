/** Build-time/load-time schema and cross-reference validation for dietary-profiles.draft.json. */
import { z } from "zod";
import { FACETS, NEW_FACETS, isTemplateFacet } from "@/lib/foods/facet-vocabulary";
import { EVIDENCE_STRENGTHS, HARD_BASES } from "@/lib/policy/profiles/types";

const CATEGORIES = [
  "allergy_intolerance", "religious_cultural", "ethical_lifestyle", "medical_condition",
  "medication_interaction", "life_stage", "goal", "clinician_directive", "texture_swallowing", "preference_aversion",
] as const;
const citationSchema = z.object({ id: z.string().min(1), ref: z.string().min(1), url: z.string().min(1) });
const optionSchema = z.object({
  id: z.string().min(1), label: z.string().min(1),
  default: z.union([z.boolean(), z.string(), z.number()]), effect: z.string().optional(),
}).passthrough();
const flexModelSchema = z.object({
  base: z.object({ facet: z.string().min(1) }).passthrough().optional(),
  exceptions: z.array(z.object({ facet: z.string().min(1), strength: z.string().min(1) }).passthrough()).optional(),
}).passthrough().nullable();
const profileSchema = z.object({
  id: z.string().min(1), label: z.string().min(1), category: z.enum(CATEGORIES),
  synonyms: z.array(z.string()), hard_avoid_facets: z.array(z.string()),
  soft_limit_facets: z.array(z.string()), prefer_facets: z.array(z.string()),
  target_modifiers: z.record(z.string(), z.unknown()),
  requires_user_confirmation: z.boolean(), clinician_note: z.boolean(),
  evidence: z.object({ strength: z.enum(EVIDENCE_STRENGTHS), note: z.string().nullable() }),
  citations: z.array(citationSchema), hard_basis: z.enum(HARD_BASES).nullable(),
  do: z.array(z.string()), dont: z.array(z.string()), jev_design: z.string(),
  options: z.array(optionSchema), time_window: z.record(z.string(), z.unknown()).nullable(),
  flex_model: flexModelSchema, conflicts: z.array(z.string()),
  existing_facets_used: z.array(z.string()), new_facets_needed: z.array(z.string()),
});
export const dietaryProfilesDocumentSchema = z.object({
  version: z.string(), date: z.string(), profiles: z.array(profileSchema),
  new_facets: z.array(z.object({
    id: z.string().min(1), primitive: z.enum(["noul", "score", "choice"]),
    jev_question: z.string().min(1), value: z.number(),
  }).passthrough()),
  sources: z.record(z.string(), z.object({ ref: z.string(), url: z.string() })),
  ambiguous_phrases: z.record(z.string(), z.unknown()),
  existing_facet_fixes: z.array(z.object({ facet: z.string(), fix: z.string(), value: z.number() })),
});
export type DietaryProfilesDocument = z.infer<typeof dietaryProfilesDocumentSchema>;
export type RawProfile = z.infer<typeof profileSchema>;
export type ValidationIssue = { path: string; message: string };
export type ValidationResult =
  | { valid: true; data: DietaryProfilesDocument }
  | { valid: false; issues: readonly ValidationIssue[] };
const baseProfileId = (ref: string) => { const at = ref.indexOf(" ("); return at < 0 ? ref : ref.slice(0, at); };
const isFrozen = (f: string) => (FACETS as readonly string[]).includes(f);
const knownFacet = (f: string, newIds: ReadonlySet<string>) =>
  isFrozen(f) || newIds.has(f) || (NEW_FACETS as readonly string[]).includes(f) || isTemplateFacet(f);
export function validateDietaryProfilesDocument(raw: unknown): ValidationResult {
  const parsed = dietaryProfilesDocumentSchema.safeParse(raw);
  if (!parsed.success) {
    return { valid: false, issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) };
  }
  const data = parsed.data;
  const issues: ValidationIssue[] = [];
  const profileIds = new Set(data.profiles.map((p) => p.id));
  const newFacetIds = new Set(data.new_facets.map((f) => f.id));
  const sourceIds = new Set(Object.keys(data.sources));
  const badFacet = (path: string, facet: string) => issues.push({ path, message: `unresolved facet reference "${facet}"` });
  const badProfile = (path: string, ref: string) => issues.push({ path, message: `unresolved profile reference "${ref}"` });
  for (const [index, profile] of data.profiles.entries()) {
    const at = (suffix: string) => `profiles[${index}:${profile.id}].${suffix}`;
    for (const key of ["hard_avoid_facets", "soft_limit_facets", "prefer_facets", "existing_facets_used", "new_facets_needed"] as const) {
      for (const facet of profile[key]) {
        if (key === "existing_facets_used" ? !isFrozen(facet) : !knownFacet(facet, newFacetIds)) badFacet(at(key), facet);
      }
    }
    const baseFacet = profile.flex_model?.base?.facet;
    if (baseFacet !== undefined && !knownFacet(baseFacet, newFacetIds)) badFacet(at("flex_model.base"), baseFacet);
    for (const [i, ex] of (profile.flex_model?.exceptions ?? []).entries()) {
      if (!knownFacet(ex.facet, newFacetIds)) badFacet(at(`flex_model.exceptions[${i}]`), ex.facet);
    }
    for (const c of profile.conflicts) if (!profileIds.has(baseProfileId(c))) badProfile(at("conflicts"), c);
    for (const c of profile.citations) {
      if (!sourceIds.has(c.id)) issues.push({ path: at("citations"), message: `unresolved source reference "${c.id}"` });
    }
  }
  for (const [phrase, entry] of Object.entries(data.ambiguous_phrases)) {
    if (phrase === "_rule" || typeof entry !== "object" || entry === null) continue;
    const activate = (entry as { activate_until_clarified?: unknown }).activate_until_clarified;
    if (!Array.isArray(activate)) continue;
    for (const ref of activate) {
      if (typeof ref === "string" && !profileIds.has(baseProfileId(ref))) {
        badProfile(`ambiguous_phrases["${phrase}"].activate_until_clarified`, ref);
      }
    }
  }
  for (const [i, fix] of data.existing_facet_fixes.entries()) {
    if (!isFrozen(fix.facet)) badFacet(`existing_facet_fixes[${i}]`, fix.facet);
  }
  return issues.length > 0 ? { valid: false, issues } : { valid: true, data };
}
