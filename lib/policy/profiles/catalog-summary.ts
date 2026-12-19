/** Plain-language summary projections of the validated dietary-profiles catalog. */
import { DIETARY_PROFILES_DOCUMENT, PROFILE_DEFINITIONS } from "@/lib/policy/profiles/catalog";
import { conditionPacksEnabled, isConditionPackCategory, type ConditionPacksEnv } from "@/lib/policy/profiles/condition-packs";
import {
  isMedicalItem, itemLabel, needsOwnConfirmation,
  type ProfileOption, type ProfileSummary, type ProfileSummaryItem,
} from "@/lib/policy/profiles/confirm-item";

export { isMedicalItem, itemLabel, needsOwnConfirmation, type ProfileOption, type ProfileSummary, type ProfileSummaryItem };
let cached: readonly ProfileSummary[] | null = null;
export function catalogSummaries(): readonly ProfileSummary[] {
  if (cached === null) {
    cached = DIETARY_PROFILES_DOCUMENT.profiles.map((p) => ({
      id: p.id, label: p.label, category: p.category, synonyms: p.synonyms, do: p.do, dont: p.dont,
      hardBasis: p.hard_basis, requiresUserConfirmation: p.requires_user_confirmation,
      items: (PROFILE_DEFINITIONS.get(p.id)?.templates ?? []).map((t) => ({ facet: t.facet, strength: t.strength, hardBasis: t.hardBasis })),
      options: p.options.flatMap((o) => typeof o.default === "boolean" ? [{ id: o.id, label: o.label, default: o.default }] : []),
    }));
  }
  return cached;
}
export const profileSummary = (id: string): ProfileSummary | null =>
  catalogSummaries().find((s) => s.id === id) ?? null;
export const isOfferedProfile = (summary: Pick<ProfileSummary, "category">, env?: ConditionPacksEnv): boolean =>
  !isConditionPackCategory(summary.category) || conditionPacksEnabled(env);
export const offeredCatalogSummaries = (env?: ConditionPacksEnv): readonly ProfileSummary[] =>
  catalogSummaries().filter((s) => isOfferedProfile(s, env));
