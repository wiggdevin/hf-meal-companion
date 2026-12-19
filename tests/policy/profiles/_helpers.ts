import type { RawProfile } from "@/lib/policy/profiles/schema";
import { ruleId, type ProfileInstance, type RuleItem } from "@/lib/policy/profiles/types";

export const PROFILE_NO_ALLERGENS = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] };
export const TEST_AS_OF = new Date("2026-09-24T12:00:00Z");

export const makeRule = (facet: string, profileId = "p", over: Partial<RuleItem> = {}): RuleItem => ({
  id: ruleId(profileId, facet), profileId, facet, strength: "never", hardBasis: "user_confirmed_safety",
  evidenceStrength: "strong", confirmation: "confirmed", expiresAt: null, ...over,
});
export const makeInstance = (profileId: string, rules: RuleItem[], over: Partial<ProfileInstance> = {}): ProfileInstance => ({
  profileId, source: "user_stated", confirmedAt: "2026-09-24T00:00:00Z", rules, options: {}, ...over,
});
export const makeRawProfile = (over: Partial<RawProfile> & { id: string }): RawProfile => ({
  label: over.id, category: "medical_condition", synonyms: [], hard_avoid_facets: [], soft_limit_facets: [],
  prefer_facets: [], target_modifiers: {}, requires_user_confirmation: true, clinician_note: true,
  evidence: { strength: "moderate", note: null }, citations: [], hard_basis: null, do: [], dont: [],
  jev_design: "", options: [], time_window: null, flex_model: null, conflicts: [],
  existing_facets_used: [], new_facets_needed: [], ...over,
});
