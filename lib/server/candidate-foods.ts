import type { SupabaseClient } from "@supabase/supabase-js";
import { admitRefs, admitUniverse, avoidFamilies, type ExcludedCandidate, type RefFacts } from "@/lib/foods/world/admission";
import { effectiveFoodWorld } from "@/lib/foods/world/access";
import { sameRulesToken, type RulesToken } from "@/lib/foods/world/freshness";
import { deriveItem, type UniverseItem } from "@/lib/foods/universe/derive";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { HttpError } from "@/lib/server/auth";
import { avoidedFoodDbIds, avoidRefNames, readAvoidNames } from "@/lib/server/avoid-list";
import { EVIDENCE_UNAVAILABLE, eligibleFoods, type EligibleFoods } from "@/lib/server/eligible-foods";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { fetchActiveRevisions, ownFoodRow, readFoodRefsChunked, readUserSettings } from "@/lib/server/query-helpers";
import { readRulesToken } from "@/lib/server/rules-clock";

export type FoodWorld = "closed" | "open";
export type AdmittedFact = RefFacts & { kind: "user" | "catalog" | null; catalogFoodId: number | null; catalogRevisionId: number | null };
export type CandidateFoods = {
  world: FoodWorld; token: RulesToken; admittedRefIds: string[]; admittedUniverseIds: string[];
  excluded: ExcludedCandidate[]; flags?: ReturnType<typeof normalizePreferenceFlags>; admittedFacts?: AdmittedFact[];
};
export type CandidateFoodsDeps = {
  universe?: readonly UniverseItem[]; eligible?: (client: SupabaseClient, userId: string) => Promise<EligibleFoods>; now?: () => Date;
};
let universeCache: UniverseItem[] | null = null;
const universeItems = () => (universeCache ??= UNIVERSE.map(deriveItem).filter((i): i is UniverseItem => i !== null));
type OwnRow = { id: string; user_id: string; name: string | null; per_100g: Record<string, unknown> | null };
type RefRow = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null; user_foods: OwnRow | OwnRow[] | null };
type RevisionRow = { id: number; catalog_food_id: number; description: string | null;
  catalog_food_nutrients: { nutrient_code: string; amount_per_100g: number | null }[] | null };
const macros = (values: Record<string, unknown> | null | undefined): RefFacts["nutrition"] => {
  const pick = (k: string) => (typeof values?.[k] === "number" ? values[k] as number : null);
  const [protein, carbs, fat] = [pick("protein"), pick("carbohydrate"), pick("fat_total")];
  return protein === null || carbs === null || fat === null ? null : { protein, carbs, fat };
};
function unavailable(cause: unknown): never {
  if (cause instanceof HttpError && cause.status === 409) throw cause;
  throw new HttpError(503, "admission_unavailable", "Your food rules could not be checked right now.", { cause });
}
async function readRefFacts(client: SupabaseClient, userId: string, refIds: readonly string[]): Promise<AdmittedFact[]> {
  const refs = await readFoodRefsChunked<RefRow>(client, refIds, "id,kind,catalog_food_id,user_food_id,user_foods(id,user_id,name,per_100g)");
  const catalogIds = refs.flatMap((r) => (r.kind === "catalog" && r.catalog_food_id !== null ? [r.catalog_food_id] : []));
  const byCatalog = new Map((await fetchActiveRevisions<RevisionRow>(
    client, catalogIds, "id,catalog_food_id,description,catalog_food_nutrients(nutrient_code,amount_per_100g)")).map((r) => [r.catalog_food_id, r]));
  const byRef = new Map(refs.map((r) => [r.id, r]));
  return refIds.map((refId): AdmittedFact => {
    const ref = byRef.get(refId);
    if (ref?.kind === "user") {
      const mine = ownFoodRow(ref, userId);
      return { refId, name: mine?.name ?? null, nutrition: macros(mine?.per_100g), kind: "user", catalogFoodId: null, catalogRevisionId: null };
    }
    const rev = ref?.kind === "catalog" && ref.catalog_food_id !== null ? byCatalog.get(ref.catalog_food_id) : undefined;
    return {
      refId, name: rev?.description ?? null,
      nutrition: macros(rev ? Object.fromEntries((rev.catalog_food_nutrients ?? []).map((n) => [n.nutrient_code, n.amount_per_100g])) : null),
      kind: ref?.kind === "catalog" ? "catalog" : null, catalogFoodId: rev?.catalog_food_id ?? null, catalogRevisionId: rev?.id ?? null,
    };
  });
}
export async function candidateFoods(client: SupabaseClient, userId: string, deps: CandidateFoodsDeps = {}): Promise<CandidateFoods> {
  const before = await readRulesToken(client, userId).catch(unavailable);
  const [settingsRow, eligible, policy, avoidNames] = await Promise.all([
    readUserSettings<{ food_world?: unknown; diet_prefs?: { flags?: unknown } | null }>(client, userId, "food_world,diet_prefs"),
    (deps.eligible ?? eligibleFoods)(client, userId),
    readPolicyProfile(client, userId, deps.now?.() ?? new Date()),
    readAvoidNames(client, userId),
  ]).catch(unavailable);
  const diet = readDietFlags(settingsRow?.diet_prefs);
  if (!diet.readable) unavailable(new Error("diet choices unreadable"));
  const world = effectiveFoodWorld(settingsRow?.food_world, userId) as FoodWorld;
  const flags = diet.flags;
  if (eligible.preferenceFlags === undefined || eligible.excluded.some((r) => r.reason === EVIDENCE_UNAVAILABLE)) {
    unavailable(new Error("eats evidence unavailable"));
  }
  const ruleNames = await avoidRefNames(client, userId, policy.profile.avoid_food_ref_ids).catch(unavailable);
  const avoided = [...avoidNames, ...ruleNames];
  const families = avoidFamilies(avoided);
  const refFacts = await readRefFacts(client, userId, eligible.eligibleRefIds).catch(unavailable);
  const refs = admitRefs(refFacts, new Set(eligible.eligibleRefIds), families);
  const universe = world === "open"
    ? admitUniverse(deps.universe ?? universeItems(), { profile: policy.profile, preferenceFlags: flags, avoidFamilies: families,
        avoidDbIds: new Set(avoidedFoodDbIds([...avoided, ...families])) })
    : { admitted: [], excluded: [] };
  const after = await readRulesToken(client, userId).catch(unavailable);
  if (!sameRulesToken(before, after)) throw new HttpError(409, "rules_changed", "Your food rules just changed. Try again.");
  const admittedSet = new Set(refs.admitted);
  return {
    world, token: after, admittedRefIds: refs.admitted, admittedUniverseIds: universe.admitted,
    excluded: [...refs.excluded, ...universe.excluded], flags: [...flags],
    admittedFacts: refFacts.filter((f) => admittedSet.has(f.refId)),
  };
}
