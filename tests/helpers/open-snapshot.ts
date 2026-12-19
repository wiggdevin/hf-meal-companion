/** Phase 18 W8 test helper: build v3 open-world snapshots via production admission without a DB. */
import type { SuggestionEvidence } from "@/lib/coach/suggest-evidence-types";
import { suggestionItemsVerdict } from "@/lib/coach/suggest-verdict";
import type { Food } from "@/lib/foods";
import { namedRuleMark } from "@/lib/foods/rule-reason";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE, UNIVERSE_HASH, UNIVERSE_VERSION } from "@/lib/foods/universe/manifest";
import { admitRefs, admitUniverse, avoidFamilies, type RefFacts } from "@/lib/foods/world/admission";
import { snapshotFoodsV3, type OwnSnapshotFood } from "@/lib/foods/world/snapshot-foods";
import type { TasteContext } from "@/lib/foods/world/taste-inputs";
import { openWorldInputs, type OpenWorldInputs } from "@/lib/meals/open-world";
import { mealFamily, partsOf, type Part } from "@/lib/meals/parts";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION, type LocalRefs } from "@/lib/meals/snapshot";
import { parseMealSnapshotV3, SNAPSHOT_V3, type MealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import type { TasteResult } from "@/lib/meals/taste";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
export const OPEN_ACCOUNT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
export const ITEMS: readonly UniverseItem[] = UNIVERSE.map(deriveItem).filter((item): item is UniverseItem => item !== null);
export const UNIVERSE_PARTS: Readonly<Record<string, readonly Part[]>> = Object.fromEntries(ITEMS.map((i) => [i.entry.id, i.parts]));
export type OwnFood = { food: Food; userRefId: string };
export type OpenOptions = {
  accountId?: string; profile?: ConstraintProfile; flags?: PolicyPreferenceFlag[]; avoidNames?: string[];
  favored?: OwnFood[]; withhold?: string[]; taste?: Pick<TasteResult, "m" | "identities">;
  cuisines?: TasteContext["cuisines"]; dislikes?: TasteContext["dislikes"];
  rulesVersion?: number; evidenceVersion?: number; computedAt?: string;
};
export const ownFood = (id: string, name: string, role: Food["role"], [p, c, f]: [number, number, number]): OwnFood => ({
  food: { id, name, role, unit: "g", status: "eats", updatedAt: "2026-10-01", perUnit: { protein: p / 100, carbs: c / 100, fat: f / 100 } },
  userRefId: `ref-${id}`,
});
export function openSnapshot(o: OpenOptions = {}): MealSnapshotV3 {
  const [families, profile, flags] = [avoidFamilies(o.avoidNames ?? []), o.profile ?? EMPTY_PROFILE, o.flags ?? []];
  const plateRules: PlateRuleKey[] = flags.includes("kosher") ? ["kosher_meat_dairy"] : [];
  const admitted = admitUniverse(ITEMS, { profile, preferenceFlags: flags, avoidFamilies: families });
  const withheld = new Set(o.withhold ?? []);
  const admittedUniverseIds = admitted.admitted.filter((id) => !withheld.has(id));
  // JC-007: Favored foods pass the same fail-closed verdict and D4 ref admission as the server.
  const judged = (o.favored ?? []).map((own) => {
    const f = own.food;
    const ev: SuggestionEvidence = { status: "ready", preferenceFlags: flags, byIdentity: { [`ref:${own.userRefId}`]: {
      allergenTags: null, foodName: f.name, policyCategories: null, noCook: f.noCook ?? null, role: f.role,
      facets: { human_food: { p: 0.99, rubricVersion: 1, judgedAt: "2026-10-01" } },
      onEatsList: f.status === "eats", onAvoidList: f.status === "avoid",
    } } };
    const verdict = suggestionItemsVerdict([{ foodRefId: own.userRefId, catalogFoodRevisionId: null, verdict: "allowed" }], ev, profile,
      false);
    return { own, verdict, ok: verdict.outcome === "allowed" && f.status === "eats" };
  });
  const allowedOwn = judged.filter(({ ok }) => ok).map(({ own }) => own);
  const eligibleRefIds = allowedOwn.map((own) => own.userRefId);
  const eligibleExcluded = judged.filter(({ ok }) => !ok).map(({ own, verdict }) => {
    const [name, v] = [own.food.name.trim() || "This food", verdict.outcome === "blocked" ? "blocked" as const : "unknown" as const];
    const reason = verdict.reason
      ?? (v === "blocked" ? "is excluded by your food rules." : "has not been verified against your food rules.");
    return { refId: own.userRefId, verdict: v, reason, name, mark: namedRuleMark(name, { verdict: v, reason }) };
  });
  const refFacts: RefFacts[] = allowedOwn.map((own) => {
    const g = accountUnitGrams(own.food); const p = own.food.perUnit;
    return { refId: own.userRefId, name: own.food.name, nutrition: own.food.nutritionUnknown || !g ? null
      : { protein: (p.protein * 100) / g, carbs: (p.carbs * 100) / g, fat: (p.fat * 100) / g } };
  });
  const refs = admitRefs(refFacts, new Set(eligibleRefIds), families);
  const own: OwnSnapshotFood[] = allowedOwn.map((r) => ({ id: r.food.id, food: r.food, parts: partsOf(r.food),
    family: mealFamily(r.food.name)?.key ?? null, userRefId: r.userRefId, catalogRefId: null }));
  const foods = snapshotFoodsV3({ own, admittedRefIds: refs.admitted, admittedUniverseIds, plateRules, context: {
    profile: o.taste ?? { m: 0, identities: [] }, identities: new Map(), dislikes: o.dislikes ?? [], cuisines: o.cuisines ?? [],
    prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" }, universeParts: UNIVERSE_PARTS, graph: null } });
  return { schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION,
    universeHash: UNIVERSE_HASH, prefVersion: PREFERENCE_VERSION, priorVersion: "neutral", graphVersion: "none",
    accountId: o.accountId ?? OPEN_ACCOUNT, rulesVersion: o.rulesVersion ?? 7, evidenceVersion: o.evidenceVersion ?? 3,
    computedAt: o.computedAt ?? new Date().toISOString(), inputsHash: "test", world: "open", focusUntil: null, plateRules,
    admittedUniverseIds, admittedRefIds: refs.admitted, foods,
    excluded: [...refs.excluded, ...admitted.excluded].map((r) => ({ id: r.id, verdict: r.verdict, reason: r.reason })),
    eligible: { eligibleRefIds, eligibleFoodIds: allowedOwn.map((r) => r.food.id),
      eligibleCatalogFoodIds: [], excluded: eligibleExcluded, rulesRevision: 1, preferenceFlags: flags } };
}
export function overTheWire(snapshot: MealSnapshotV3): MealSnapshotV3 {
  const parsed = parseMealSnapshotV3(JSON.parse(JSON.stringify(snapshot)));
  if (!parsed) throw new Error("the v3 body did not parse");
  return parsed;
}
export const device = (favored: readonly OwnFood[] = [], extra: readonly Food[] = []):
{ foods: Record<string, Food>; refs: LocalRefs } => ({
  foods: Object.fromEntries([...favored.map((r) => r.food), ...extra].map((f) => [f.id, f])),
  refs: Object.fromEntries(favored.map((r) => [r.food.id, { userRefId: r.userRefId }])),
});
export const inputsFor = (snapshot: MealSnapshotV3, favored: readonly OwnFood[] = [], extra: readonly Food[] = []): OpenWorldInputs => {
  const local = device(favored, extra); return openWorldInputs(snapshot, local.foods, local.refs);
};
