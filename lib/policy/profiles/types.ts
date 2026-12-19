/** Typed dietary-profile rule model and `isActiveHardRule` activation gate. */
import { insideAnyWindow, type ActiveWindow, type TimeWindowKind } from "@/lib/policy/profiles/time-windows";

export const RULE_STRENGTHS = ["never", "avoid", "limit", "sometimes", "prefer"] as const;
export type RuleStrength = (typeof RULE_STRENGTHS)[number];
export const HARD_BASES = ["allergy", "celiac", "religious", "user_rule", "user_confirmed_safety"] as const;
export type HardBasis = (typeof HARD_BASES)[number];
export const EVIDENCE_STRENGTHS = [
  "regulatory", "strong", "moderate", "limited", "insufficient", "expert_opinion", "religious_rule", "user_rule",
] as const;
export type EvidenceStrength = (typeof EVIDENCE_STRENGTHS)[number];
export const CONFIRMATION_STATES = ["unconfirmed", "confirmed", "declined"] as const;
export type ConfirmationState = (typeof CONFIRMATION_STATES)[number];
export const RULE_CONTEXTS = ["eating_out", "family_meals", "holidays", "travel"] as const;
export type RuleContext = (typeof RULE_CONTEXTS)[number];
export type Budget = { count: number; per: "meal" | "day" | "week" };
export type RuleId = string & { readonly __brand: "ProfileRuleId" };
export const ruleId = (profileId: string, facet: string): RuleId => `${profileId}::${facet}` as RuleId;
export function parseRuleId(id: RuleId): { profileId: string; facet: string } | null {
  const at = id.indexOf("::");
  return at < 0 ? null : { profileId: id.slice(0, at), facet: id.slice(at + 2) };
}
export type RuleItem = {
  id: RuleId; profileId: string; facet: string; strength: RuleStrength;
  hardBasis: HardBasis | null; evidenceStrength: EvidenceStrength | null;
  confirmation: ConfirmationState; expiresAt: string | null;
  budget?: Budget; context?: readonly RuleContext[];
  targetModifiers?: Readonly<Record<string, unknown>>;
  window?: TimeWindowKind; activeWindows?: readonly ActiveWindow[];
};
export type ProfileSource = "user_stated" | "clinician_directed_per_user" | "coach_suggested_confirmed";
export type ProfileInstance = {
  profileId: string; source: ProfileSource; confirmedAt: string;
  rules: readonly RuleItem[]; options: Readonly<Record<string, boolean>>;
  drug?: string; notes?: string; derivedFromFlag?: true;
};
export const isActiveHardRule = (item: RuleItem, now: Date): boolean =>
  item.strength === "never" && item.hardBasis !== null && item.confirmation === "confirmed"
  && (item.expiresAt === null || Date.parse(item.expiresAt) > now.getTime())
  && (item.window !== "calendar" || insideAnyWindow(item.activeWindows, now));
