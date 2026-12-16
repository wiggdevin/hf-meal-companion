/**
 * Phase 13 slice 4 (§4 "onboarding capture"): the plain-language half of the catalog. The map's
 * own `do`/`dont` prose (docs/research/dietary-profiles.draft.json) is already reviewed,
 * profile-specific copy — this module reads it straight off the validated document rather than
 * deriving anything from facet codes, so onboarding and the chat confirm card show the same words
 * a reviewer already signed off on. Pure: no I/O, no policy effect (loader.ts/account-rules.ts own
 * that half).
 */
import { DIETARY_PROFILES_DOCUMENT, PROFILE_DEFINITIONS } from "@/lib/policy/profiles/catalog";
import {
  conditionPacksEnabled, isConditionPackCategory, type ConditionPacksEnv,
} from "@/lib/policy/profiles/condition-packs";
import {
  isMedicalItem, itemLabel, needsOwnConfirmation,
  type ProfileOption, type ProfileSummary, type ProfileSummaryItem,
} from "@/lib/policy/profiles/confirm-item";

export {
  isMedicalItem, itemLabel, needsOwnConfirmation,
  type ProfileOption, type ProfileSummary, type ProfileSummaryItem,
};

let cached: readonly ProfileSummary[] | null = null;

/** Every profile the validated document carries, in its own catalog order. */
export function catalogSummaries(): readonly ProfileSummary[] {
  if (cached === null) {
    cached = DIETARY_PROFILES_DOCUMENT.profiles.map((profile) => {
      const definition = PROFILE_DEFINITIONS.get(profile.id);
      return {
        id: profile.id,
        label: profile.label,
        category: profile.category,
        synonyms: profile.synonyms,
        do: profile.do,
        dont: profile.dont,
        hardBasis: profile.hard_basis,
        requiresUserConfirmation: profile.requires_user_confirmation,
        items: (definition?.templates ?? []).map((template) => ({
          facet: template.facet, strength: template.strength, hardBasis: template.hardBasis,
        })),
        options: profile.options.flatMap((option) => typeof option.default === "boolean"
          ? [{ id: option.id, label: option.label, default: option.default }] : []),
      };
    });
  }
  return cached;
}

export function profileSummary(id: string): ProfileSummary | null {
  return catalogSummaries().find((summary) => summary.id === id) ?? null;
}

/**
 * Whether a capture surface may offer (show, propose or save) this profile right now: a condition
 * pack (medical_condition / clinician_directive) only while CONDITION_PACKS_ENABLED is on (§4 —
 * off in production until the pack wording is reviewed). Every other profile always.
 */
export function isOfferedProfile(
  summary: Pick<ProfileSummary, "category">, env?: ConditionPacksEnv,
): boolean {
  return !isConditionPackCategory(summary.category) || conditionPacksEnabled(env);
}

/** The catalog a capture surface offers: catalogSummaries() less any gated condition pack. */
export function offeredCatalogSummaries(env?: ConditionPacksEnv): readonly ProfileSummary[] {
  return catalogSummaries().filter((summary) => isOfferedProfile(summary, env));
}
