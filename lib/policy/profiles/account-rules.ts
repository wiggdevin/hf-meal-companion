/** Converts stored ProfileInstances into the ProfileRuleSet that evaluatePolicy checks. */
import { FACETS, type Facet } from "@/lib/foods/facet-vocabulary";
import { isActiveHardRule, type ProfileInstance } from "@/lib/policy/profiles/types";
import type { ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";

const FACET_SET = new Set<string>(FACETS);
export const activeHardRulesFor = (instances: readonly ProfileInstance[], now: Date): ProfileRuleSet => ({
  items: instances.flatMap((inst) => inst.rules.filter((rule) => isActiveHardRule(rule, now))),
  asOf: now,
});
export const profileRuleFacets = (ruleSet: ProfileRuleSet | undefined): Facet[] =>
  [...new Set((ruleSet?.items ?? []).map((r) => r.facet).filter((f): f is Facet => FACET_SET.has(f)))];
