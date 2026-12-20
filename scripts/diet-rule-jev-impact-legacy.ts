// Pre-W2c "before" half for scripts/diet-rule-jev-impact.ts (offline report only, never imported by app).
import { FACETS, type Facet } from "@/lib/foods/facet-vocabulary";
import { evaluatePolicy, resolvePolicyVerdict, type ConstraintProfile, type PolicyEvidence,
  type PolicyMark, type PolicyMarkSource, type PolicyVerdict } from "@/lib/policy/constraints";
import { FACET_RULES, facetOutcome } from "@/lib/policy/facet-rules";
import { profileFacetOutcome } from "@/lib/policy/profiles/hard-rules";
import { isActiveHardRule } from "@/lib/policy/profiles/types";
import { absentAnimalFacets, classifyWholeFood, clearanceNameOf } from "@/lib/policy/whole-foods";

type Verdict = PolicyVerdict["verdict"];
const FACET_SET = new Set<string>(FACETS);
const SOURCES: readonly PolicyMarkSource[] = ["floor", "profile", "avoid", "ingredient", "category", "jev"];
const norm = (v: string) => v.toLowerCase().trim();

export const combineVerdicts = (...v: readonly Verdict[]): Verdict =>
  v.includes("blocked") ? "blocked" : v.includes("unverified") ? "unverified" : "allowed";
export const baseVerdict = (profile: ConstraintProfile, e: PolicyEvidence): Verdict =>
  evaluatePolicy(profile, { ...e, preferenceFlags: [], verifiedPreferenceFlags: [], profileRules: undefined }).verdict;

export function legacyPreferenceMarks(e: PolicyEvidence): PolicyMark[] {
  const by = Object.fromEntries(SOURCES.map((s) => [s, [] as PolicyMark[]])) as Record<PolicyMarkSource, PolicyMark[]>;
  const [tags, cats] = [e.allergenTags?.map(norm) ?? null, e.category?.map(norm) ?? null];
  const action = e.facetAction ?? "exclude";
  const flags = [...new Set(e.preferenceFlags ?? [])];
  const verified = new Set(e.verifiedPreferenceFlags ?? []);
  for (const flag of flags) {
    const [isVer, catOnly] = [verified.has(flag), flag === "low_fodmap"];
    for (const rule of FACET_RULES[flag]) {
      const det = rule.deterministic;
      if (det) {
        const ev = det.source === "ingredient" ? tags : cats;
        if (ev !== null) by[det.source].push({ facet: rule.facet, source: det.source,
          outcome: ev.some((item) => det.keys.map(norm).includes(item)) ? "present" : "absent" });
        else if ((det.source === "ingredient" || catOnly) && !(isVer && rule.requiresVerification)) {
          by[det.source].push({ facet: rule.facet, source: det.source, outcome: "unknown" });
        }
      }
      if (isVer && rule.requiresVerification) by.ingredient.push({ facet: rule.facet, source: "ingredient", outcome: "absent" });
      if (catOnly) continue;
      const p = e.facets?.[rule.facet]?.p;
      by.jev.push({ facet: rule.facet, ...(p === undefined ? {} : { p }), source: "jev", outcome: facetOutcome(rule.facet, p, action) });
    }
  }
  const rules = flags.flatMap((f) => FACET_RULES[f]);
  const match = rules.length ? classifyWholeFood({ foodName: clearanceNameOf(e),
    brand: e.foodBrand, ingredientsText: e.ingredientsText, packaged: e.packaged }) : null;
  if (match) {
    const ruled = new Set(absentAnimalFacets(match));
    by.ingredient = [...by.ingredient.filter((m) => !(ruled.has(m.facet) && m.outcome === "unknown")),
      ...rules.filter((r) => ruled.has(r.facet)).map((r): PolicyMark => ({ facet: r.facet, source: "ingredient", outcome: "absent" }))];
  }
  for (const flag of flags) {
    if (!FACET_RULES[flag].some((r) => r.requiresVerification) || verified.has(flag)) continue;
    const all = SOURCES.flatMap((s) => by[s]);
    if (!FACET_RULES[flag].some((r) => all.find((m) => m.facet === r.facet)?.outcome === "present")) {
      by.jev.push({ facet: flag, source: "jev", outcome: "unknown" });
    }
  }
  return SOURCES.flatMap((s) => by[s]);
}

export const legacyProfileMarks = (e: PolicyEvidence): PolicyMark[] =>
  (e.profileRules?.items ?? []).flatMap((rule): PolicyMark[] => {
    if (!isActiveHardRule(rule, e.profileRules!.asOf)) return [];
    const outcome = FACET_SET.has(rule.facet)
      ? facetOutcome(rule.facet as Facet, e.facets?.[rule.facet as Facet]?.p, e.facetAction ?? "exclude")
      : profileFacetOutcome(rule.facet, e);
    return outcome === "absent" ? [] : [{ facet: rule.facet, source: "profile", outcome }];
  });

export const legacyVerdict = (profile: ConstraintProfile, e: PolicyEvidence): Verdict =>
  combineVerdicts(baseVerdict(profile, e), resolvePolicyVerdict([...legacyProfileMarks(e), ...legacyPreferenceMarks(e)]).verdict);
