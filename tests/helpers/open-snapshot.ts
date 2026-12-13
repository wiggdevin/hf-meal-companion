/**
 * Phase 18 W8 test bodies: a v3 snapshot for an open account built the way the server builds it,
 * from the D4 admission (lib/foods/world/admission.ts) and the pure foods builder
 * (lib/foods/world/snapshot-foods.ts), with no database. Plus the phone's side: the same body
 * through JSON and the strict parse, into `openWorldInputs`.
 */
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
import { mealFamily, partsOf } from "@/lib/meals/parts";
import { PREFERENCE_VERSION } from "@/lib/meals/preference";
import { RANKING_VERSION, type LocalRefs } from "@/lib/meals/snapshot";
import { parseMealSnapshotV3, SNAPSHOT_V3, type MealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import { openWorldInputs, type OpenWorldInputs } from "@/lib/meals/open-world";
import { EMPTY_PROFILE, type ConstraintProfile } from "@/lib/policy/constraints";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import type { TasteResult } from "@/lib/meals/taste";
import type { Part } from "@/lib/meals/parts";

export const OPEN_ACCOUNT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

export const ITEMS: readonly UniverseItem[] = UNIVERSE.map(deriveItem).filter((item): item is UniverseItem => item !== null);
export const UNIVERSE_PARTS: Readonly<Record<string, readonly Part[]>> =
  Object.fromEntries(ITEMS.map((item) => [item.entry.id, item.parts]));

/** One of the account's own Favored foods, with the refs the phone's ref cache holds for it. */
export type OwnFood = { food: Food; userRefId: string };

export type OpenOptions = {
  accountId?: string;
  profile?: ConstraintProfile;
  flags?: PolicyPreferenceFlag[];
  avoidNames?: string[];
  favored?: OwnFood[];
  /** Universe ids to drop from the admitted set after admission (an unverified item, acceptance 11). */
  withhold?: string[];
  taste?: Pick<TasteResult, "m" | "identities">;
  cuisines?: TasteContext["cuisines"];
  dislikes?: TasteContext["dislikes"];
  rulesVersion?: number;
  evidenceVersion?: number;
  computedAt?: string;
};

export function ownFood(id: string, name: string, role: Food["role"], per100: [number, number, number]): OwnFood {
  return { food: { id, name, role, unit: "g", perUnit: { protein: per100[0] / 100, carbs: per100[1] / 100,
    fat: per100[2] / 100 }, status: "eats", updatedAt: "2026-10-01" }, userRefId: `ref-${id}` };
}

/** A v3 body the way the server would build it for these rules and this taste. */
export function openSnapshot(options: OpenOptions = {}): MealSnapshotV3 {
  const families = avoidFamilies(options.avoidNames ?? []);
  const profile = options.profile ?? EMPTY_PROFILE;
  const flags = options.flags ?? [];
  const plateRules: PlateRuleKey[] = flags.includes("kosher") ? ["kosher_meat_dairy"] : [];
  const admitted = admitUniverse(ITEMS, { profile, preferenceFlags: flags, avoidFamilies: families });
  const withheld = new Set(options.withhold ?? []);
  const admittedUniverseIds = admitted.admitted.filter((id) => !withheld.has(id));
  const favored = options.favored ?? [];
  // JC-007: Favored foods pass the same fail-closed verdict (`suggestionItemsVerdict`, as
  // lib/server/eligible-foods.ts runs) and D4 ref admission (`admitRefs`, as candidateFoods runs).
  const judged = favored.map((own) => {
    const evidence: SuggestionEvidence = {
      status: "ready",
      preferenceFlags: flags,
      byIdentity: {
        [`ref:${own.userRefId}`]: {
          allergenTags: null,
          foodName: own.food.name,
          policyCategories: null,
          // A Favored food the account keeps is a known food. Without this the verdict reads "not
          // confirmed as a food yet" and the food drops out of the pool with no rule set at all.
          facets: { human_food: { p: 0.99, rubricVersion: 1, judgedAt: "2026-10-01" } },
          noCook: own.food.noCook ?? null,
          onEatsList: own.food.status === "eats",
          onAvoidList: own.food.status === "avoid",
          role: own.food.role,
        },
      },
    };
    const verdict = suggestionItemsVerdict(
      [{ foodRefId: own.userRefId, catalogFoodRevisionId: null, verdict: "allowed" }],
      evidence,
      profile,
      false,
    );
    return { own, verdict, ok: verdict.outcome === "allowed" && own.food.status === "eats" };
  });
  const allowedOwn = judged.filter(({ ok }) => ok).map(({ own }) => own);
  const eligibleRefIds = allowedOwn.map((own) => own.userRefId);
  const eligibleExcluded = judged.filter(({ ok }) => !ok).map(({ own, verdict }) => {
    const name = own.food.name.trim() || "This food";
    const markVerdict = verdict.outcome === "blocked" ? "blocked" as const : "unknown" as const;
    const reason = verdict.reason ?? (markVerdict === "blocked"
      ? "is excluded by your food rules."
      : "has not been verified against your food rules.");
    return { refId: own.userRefId, verdict: markVerdict, reason, name,
      mark: namedRuleMark(name, { verdict: markVerdict, reason }) };
  });
  const refFacts: RefFacts[] = allowedOwn.map((own) => {
    const unitGrams = accountUnitGrams(own.food);
    const nutrition = own.food.nutritionUnknown || !unitGrams
      ? null
      : {
          protein: (own.food.perUnit.protein * 100) / unitGrams,
          carbs: (own.food.perUnit.carbs * 100) / unitGrams,
          fat: (own.food.perUnit.fat * 100) / unitGrams,
        };
    return { refId: own.userRefId, name: own.food.name, nutrition };
  });
  const refs = admitRefs(refFacts, new Set(eligibleRefIds), families);
  const admittedRefIds = refs.admitted;
  const own: OwnSnapshotFood[] = allowedOwn.map((row) => ({ id: row.food.id, food: row.food, parts: partsOf(row.food),
    family: mealFamily(row.food.name)?.key ?? null, userRefId: row.userRefId, catalogRefId: null }));
  const foods = snapshotFoodsV3({ own, admittedRefIds, admittedUniverseIds, plateRules, context: {
    profile: options.taste ?? { m: 0, identities: [] }, identities: new Map(), dislikes: options.dislikes ?? [],
    cuisines: options.cuisines ?? [], prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
    universeParts: UNIVERSE_PARTS, graph: null } });
  return {
    schemaVersion: SNAPSHOT_V3, rankingVersion: RANKING_VERSION, universeVersion: UNIVERSE_VERSION, universeHash: UNIVERSE_HASH,
    prefVersion: PREFERENCE_VERSION, priorVersion: "neutral", graphVersion: "none",
    accountId: options.accountId ?? OPEN_ACCOUNT, rulesVersion: options.rulesVersion ?? 7,
    evidenceVersion: options.evidenceVersion ?? 3, computedAt: options.computedAt ?? new Date().toISOString(),
    inputsHash: "test", world: "open", focusUntil: null, plateRules, admittedUniverseIds, admittedRefIds, foods,
    excluded: [...refs.excluded, ...admitted.excluded].map((row) => ({ id: row.id, verdict: row.verdict, reason: row.reason })),
    eligible: { eligibleRefIds, eligibleFoodIds: allowedOwn.map((row) => row.food.id),
      eligibleCatalogFoodIds: [], excluded: eligibleExcluded, rulesRevision: 1, preferenceFlags: flags },
  };
}

/** The phone's side: the body through JSON and the strict parse. Throws if the body is malformed. */
export function overTheWire(snapshot: MealSnapshotV3): MealSnapshotV3 {
  const parsed = parseMealSnapshotV3(JSON.parse(JSON.stringify(snapshot)));
  if (!parsed) throw new Error("the v3 body did not parse");
  return parsed;
}

/** The local foods and ref cache a device holds for these Favored foods. */
export function device(favored: readonly OwnFood[] = [], extra: readonly Food[] = []):
  { foods: Record<string, Food>; refs: LocalRefs } {
  return { foods: Object.fromEntries([...favored.map((row) => row.food), ...extra].map((food) => [food.id, food])),
    refs: Object.fromEntries(favored.map((row) => [row.food.id, { userRefId: row.userRefId }])) };
}

export function inputsFor(snapshot: MealSnapshotV3, favored: readonly OwnFood[] = [], extra: readonly Food[] = []):
  OpenWorldInputs {
  const local = device(favored, extra);
  return openWorldInputs(snapshot, local.foods, local.refs);
}
