/** Turns validated RawProfile entries into typed RuleTemplates and per-item confirmed ProfileInstances. */
import type { RawProfile } from "@/lib/policy/profiles/schema";
import { timeWindowKind, type ActiveWindow, type TimeWindowKind } from "@/lib/policy/profiles/time-windows";
import {
  ruleId, type EvidenceStrength, type HardBasis, type ProfileInstance, type ProfileSource,
  type RuleContext, type RuleItem, type RuleStrength,
} from "@/lib/policy/profiles/types";

export type RuleTemplate = Omit<RuleItem, "confirmation">;
export type ProfileDefinition = {
  id: string; label: string; category: string; hardBasis: HardBasis | null;
  requiresUserConfirmation: boolean; evidenceStrength: EvidenceStrength;
  timeWindow: TimeWindowKind; templates: readonly RuleTemplate[];
};
export type RuleItemConfirmation = {
  facet: string; confirmed: boolean; expiresAt?: string | null;
  budget?: RuleItem["budget"]; context?: readonly RuleContext[]; activeWindows?: readonly ActiveWindow[];
};
const normStrength = (raw: string): RuleStrength => (raw === "allowed_in_budget" ? "sometimes" : raw as RuleStrength);
function templatesFor(profile: RawProfile, window: TimeWindowKind): RuleTemplate[] {
  const templates: RuleTemplate[] = [];
  const push = (facet: string, strength: RuleStrength, hardBasis: HardBasis | null = profile.hard_basis) =>
    templates.push({
      id: ruleId(profile.id, facet), profileId: profile.id, facet, strength, hardBasis,
      evidenceStrength: profile.evidence.strength, expiresAt: null, targetModifiers: profile.target_modifiers, window,
    });
  for (const f of profile.hard_avoid_facets) push(f, "never");
  for (const f of profile.soft_limit_facets) push(f, "limit");
  for (const f of profile.prefer_facets) push(f, "prefer");
  const base = profile.flex_model?.base;
  if (base && typeof base.facet === "string" && !templates.some((t) => t.facet === base.facet)) {
    push(base.facet, typeof base.strength === "string" ? normStrength(base.strength) : "limit");
  }
  for (const ex of profile.flex_model?.exceptions ?? []) {
    if (!templates.some((t) => t.facet === ex.facet)) push(ex.facet, normStrength(ex.strength), null);
  }
  return templates;
}

export function profileDefinitionFrom(profile: RawProfile): ProfileDefinition {
  const timeWindow = timeWindowKind(profile);
  return {
    id: profile.id, label: profile.label, category: profile.category, hardBasis: profile.hard_basis,
    requiresUserConfirmation: profile.requires_user_confirmation,
    evidenceStrength: profile.evidence.strength, timeWindow, templates: templatesFor(profile, timeWindow),
  };
}
export const loadProfileCatalog = (profiles: readonly RawProfile[]): Map<string, ProfileDefinition> =>
  new Map(profiles.map((p) => [p.id, profileDefinitionFrom(p)]));
const windowAnswered = (template: RuleTemplate, override: RuleItemConfirmation | undefined): boolean =>
  template.window === "calendar" ? (override?.activeWindows?.length ?? 0) > 0
    : template.window === "expiry" ? override?.expiresAt !== undefined : true;
export function buildProfileInstance(
  definition: ProfileDefinition,
  params: {
    source: ProfileSource; confirmedAt: string; confirmations?: readonly RuleItemConfirmation[];
    options?: Readonly<Record<string, boolean>>; drug?: string; notes?: string;
  },
): ProfileInstance {
  const byFacet = new Map((params.confirmations ?? []).map((c) => [c.facet, c]));
  const rules: RuleItem[] = definition.templates.map((t) => {
    const o = byFacet.get(t.facet);
    const isHard = t.strength === "never" && t.hardBasis !== null;
    const confirmed = isHard ? o?.confirmed === true && windowAnswered(t, o) : o?.confirmed !== false;
    return {
      ...t,
      confirmation: confirmed ? "confirmed" : (isHard && o?.confirmed === false ? "declined" : "unconfirmed"),
      ...(o?.expiresAt !== undefined ? { expiresAt: o.expiresAt } : {}),
      ...(o?.budget !== undefined ? { budget: o.budget } : {}),
      ...(o?.context !== undefined ? { context: o.context } : {}),
      ...(o?.activeWindows !== undefined ? { activeWindows: o.activeWindows } : {}),
    };
  });
  return {
    profileId: definition.id, source: params.source, confirmedAt: params.confirmedAt,
    rules, options: params.options ?? {},
    ...(params.drug !== undefined ? { drug: params.drug } : {}),
    ...(params.notes !== undefined ? { notes: params.notes } : {}),
  };
}
