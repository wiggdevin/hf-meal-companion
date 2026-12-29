/** Pure D4 admission core: family Avoid + `evaluatePolicy` before any ranking score runs. */
import { baseFoodName } from "@/lib/foods/base-name";
import { ALLERGEN_KEYS, deriveItem, universePolicyEvidence, type UniverseItem } from "@/lib/foods/universe/derive";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { universeAvoidNames } from "@/lib/foods/world/avoid-names";
import { usableForGeneration } from "@/lib/meals/pool";
import { macroKcal } from "@/lib/scaling";
import { evaluatePolicy, type ConstraintProfile, type PolicyVerdict } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";

export type AdmissionRules = Readonly<{ profile: ConstraintProfile; preferenceFlags: readonly PolicyPreferenceFlag[]; avoidFamilies: ReadonlySet<string>;
  /** Bundled ids that recipes leave out for the same Avoid names. */
  avoidDbIds?: ReadonlySet<string> }>;
export type ExcludedCandidate = Readonly<{ id: string; verdict: "blocked" | "unverified"; reason: string }>;
export type UniverseAdmission = { admitted: string[]; excluded: ExcludedCandidate[] };
export type RefFacts = Readonly<{ refId: string; name: string | null; nutrition: Readonly<{ protein: number; carbs: number; fat: number }> | null }>;
export type GraphEdge = Readonly<{ from: string; to: string; weight: number }>;

export function avoidFamilies(names: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const name of names) { const key = baseFoodName(name); if (key) out.add(key); }
  return out;
}
export const inAvoidFamily = (names: readonly (string | null | undefined)[], families: ReadonlySet<string>) =>
  names.some((name) => { const key = baseFoodName(name ?? ""); return key.length > 0 && families.has(key); });

export function admissionEvidence(item: UniverseItem): ReturnType<typeof universePolicyEvidence> {
  const states = ALLERGEN_KEYS.map((key) => [key, item.allergens[key]] as const);
  const complete = states.every(([, state]) => state === "listed" || state === "clear");
  return { ...universePolicyEvidence(item), perAllergenEvidence: true, allergenTags: complete ? states.filter(([, s]) => s === "listed").map(([k]) => k) : null };
}
const EVIDENCE = new WeakMap<UniverseItem, ReturnType<typeof universePolicyEvidence>>();
const evidenceOf = (item: UniverseItem) => EVIDENCE.get(item) ?? (EVIDENCE.set(item, admissionEvidence(item)), EVIDENCE.get(item)!);

export function universeVerdict(rules: AdmissionRules, item: UniverseItem): { verdict: PolicyVerdict["verdict"]; reason?: string } {
  if (rules.avoidDbIds?.has(item.entry.id) || inAvoidFamily(universeAvoidNames(item.row), rules.avoidFamilies)) return { verdict: "blocked", reason: "avoid_family" };
  const v = evaluatePolicy(rules.profile, { ...evidenceOf(item), preferenceFlags: rules.preferenceFlags, profileRules: rules.profile.profileRules });
  return { verdict: v.verdict, ...(v.reason ? { reason: v.reason } : {}) };
}
/** The same verdict for one food by its bundled id. Null when the universe does not have it. */
export function universeVerdictById(rules: AdmissionRules, foodDbId: string): ReturnType<typeof universeVerdict> | null {
  const entry = universeEntry(foodDbId), item = entry && deriveItem(entry);
  return item ? universeVerdict(rules, item) : null;
}
export function admitUniverse(items: readonly UniverseItem[], rules: AdmissionRules): UniverseAdmission {
  const admitted: string[] = [], excluded: ExcludedCandidate[] = [];
  for (const item of [...items].sort((a, b) => (a.entry.id < b.entry.id ? -1 : a.entry.id > b.entry.id ? 1 : 0))) {
    const j = universeVerdict(rules, item);
    if (j.verdict === "allowed" && usableForGeneration(item.food)) admitted.push(item.entry.id);
    else excluded.push({ id: item.entry.id, verdict: j.verdict === "blocked" ? "blocked" : "unverified", reason: j.verdict === "allowed" ? "nutrition_unusable" : j.reason ?? "unverified" });
  }
  return { admitted, excluded };
}
export const usableNutrition = (n: RefFacts["nutrition"]) =>
  !!n && [n.protein, n.carbs, n.fat].every((v) => Number.isFinite(v) && v >= 0) && macroKcal(n) > 0;
export function admitRefs(refs: readonly RefFacts[], eligibleRefIds: ReadonlySet<string>, families: ReadonlySet<string>) {
  const admitted: string[] = [], excluded: ExcludedCandidate[] = [];
  for (const ref of refs) {
    if (!eligibleRefIds.has(ref.refId)) continue;
    const name = ref.name?.trim() ?? "";
    if (!name) excluded.push({ id: ref.refId, verdict: "unverified", reason: "unmapped" });
    else if (inAvoidFamily([name], families)) excluded.push({ id: ref.refId, verdict: "blocked", reason: "avoid_family" });
    else if (!usableNutrition(ref.nutrition)) excluded.push({ id: ref.refId, verdict: "unverified", reason: "nutrition_unknown" });
    else admitted.push(ref.refId);
  }
  return { admitted: admitted.sort(), excluded };
}
export const admittedGraph = (edges: readonly GraphEdge[], admitted: ReadonlySet<string>) => edges.filter((e) => admitted.has(e.from) && admitted.has(e.to));
export const rankAdmitted = (admitted: readonly string[], scores: Readonly<Record<string, number>>) => {
  const score = (id: string) => (Number.isFinite(scores[id]) ? scores[id] : Number.NEGATIVE_INFINITY);
  return [...new Set(admitted)].sort((a, b) => score(b) - score(a) || (a < b ? -1 : a > b ? 1 : 0));
};
