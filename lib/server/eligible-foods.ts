import type { SupabaseClient } from "@supabase/supabase-js";
import { loadSuggestionEvidence, suggestionItemsVerdict } from "@/lib/coach/suggest-policy";
import { avoidFamilies, inAvoidFamily } from "@/lib/foods/world/admission";
import { namedRuleMark } from "@/lib/foods/rule-reason";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { HttpError } from "@/lib/server/auth";
import { avoidRefNames, knownNamesOf, readAvoidList, readAvoidMarks } from "@/lib/server/avoid-list";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { fetchByKeyChunks } from "@/lib/server/paged-read";
import { ownFoodRow, readPrefRefIds } from "@/lib/server/query-helpers";
import type { RuleMark } from "@/lib/types";

type UserFoodRow = { id: string; user_id: string; name?: string | null };
type Ref = { id: string; kind: string; catalog_food_id: number | null; user_food_id: string | null; user_foods: UserFoodRow | UserFoodRow[] | null };
export type ExcludedFoodRef = { refId: string; verdict: "blocked" | "unknown"; reason: string; name: string; mark: RuleMark };
export const EVIDENCE_UNAVAILABLE = "could not be checked against your food rules right now.";
export type EligibleFoods = {
  eligibleRefIds: string[]; eligibleFoodIds: string[]; eligibleCatalogFoodIds: number[];
  excluded: ExcludedFoodRef[]; rulesRevision: number; preferenceFlags?: string[];
};
const excludedRef = (refId: string, verdict: RuleMark["verdict"], reason: string, name?: string | null): ExcludedFoodRef => {
  const label = name?.trim() || "This food";
  return { refId, verdict, reason, name: label, mark: namedRuleMark(label, { verdict, reason }) };
};
export async function eligibleFoods(client: SupabaseClient, userId: string): Promise<EligibleFoods> {
  if ((await getRuleReviewStatus(client, userId)).required) {
    throw new HttpError(409, "rule_review_required", "Review your existing food rules in Settings before getting meal suggestions.");
  }
  const [refIds, policy] = await Promise.all([readPrefRefIds(client, userId, "eats"), readPolicyProfile(client, userId, new Date())]);
  const rulesRevision = policy.rev;
  const names = new Map<string, string>();
  const unchecked = (ids: readonly string[], reason: string) => ids.map((id) => excludedRef(id, "unknown", reason, names.get(id)));
  const refs = await fetchByKeyChunks<string, Ref>(refIds, (batch) => client.from("food_refs")
    .select("id,kind,catalog_food_id,user_food_id,user_foods(id,user_id,name)").in("id", batch));
  const catalogIds = [...new Set(refs.flatMap((r) => (r.kind === "catalog" && r.catalog_food_id !== null ? [r.catalog_food_id] : [])))];
  const revRows = await fetchByKeyChunks<number, { id: number; catalog_food_id: number; description?: string | null }>(catalogIds, (batch) =>
    client.from("catalog_food_revisions").select("id,catalog_food_id,description").in("catalog_food_id", batch).eq("is_active", true));
  const byCat = new Map(revRows.map((r) => [r.catalog_food_id, r]));
  for (const r of refs) {
    const name = r.kind === "user" ? ownFoodRow(r, userId)?.name : r.catalog_food_id !== null ? byCat.get(r.catalog_food_id)?.description : null;
    if (typeof name === "string" && name.trim()) names.set(r.id, name.trim());
  }
  type Candidate = { ref: Ref; item: { foodRefId: string; catalogFoodRevisionId: number | null; verdict: "allowed" } };
  const candidates: Candidate[] = refs.flatMap((ref): Candidate[] => {
    if (ref.kind === "user" && ownFoodRow(ref, userId)) return [{ ref, item: { foodRefId: ref.id, catalogFoodRevisionId: null, verdict: "allowed" } }];
    const revId = ref.kind === "catalog" && ref.catalog_food_id !== null ? byCat.get(ref.catalog_food_id)?.id : undefined;
    return revId === undefined ? [] : [{ ref, item: { foodRefId: ref.id, catalogFoodRevisionId: revId, verdict: "allowed" } }];
  });
  const candidateIds = new Set(candidates.map(({ ref }) => ref.id));
  const uncheckable = unchecked(refIds.filter((id) => !candidateIds.has(id)), "could not be checked against your food rules.");
  const evidence = await loadSuggestionEvidence(userId, candidates.map(({ item }) => item), {
    needsNoCook: false, facets: profileRuleFacets(policy.profile.profileRules),
  });
  const avoidReads = await Promise.allSettled([
    readAvoidList(client, userId).then((list) => list.names), readAvoidMarks(client, userId),
    avoidRefNames(client, userId, policy.profile.avoid_food_ref_ids),
  ]);
  // A part that cannot be read admits nothing, and hides no block that could be read.
  const avoidWhole = avoidReads.every((read) => read.status === "fulfilled");
  const families = avoidFamilies(avoidReads.flatMap((read) => (read.status === "fulfilled" ? read.value : knownNamesOf(read.reason))));
  const judged = candidates.map((c) => {
    const rules = suggestionItemsVerdict([c.item], evidence, policy.profile, false);
    const verdict = rules.outcome === "blocked" ? rules
      : inAvoidFamily([names.get(c.ref.id)], families) ? { outcome: "blocked" as const, reason: "is on your Avoid list." }
      : avoidWhole ? rules : { outcome: "unverified" as const, reason: EVIDENCE_UNAVAILABLE };
    return { ...c, verdict, ok: verdict.outcome === "allowed" && evidence.byIdentity[`ref:${c.item.foodRefId}`]?.onEatsList === true };
  });
  const allowed = judged.filter(({ ok }) => ok);
  return {
    excluded: [...uncheckable, ...judged.filter(({ ok }) => !ok).map(({ ref, verdict }) =>
      verdict.outcome === "blocked"
        ? excludedRef(ref.id, "blocked", verdict.reason ?? "is excluded by your food rules.", names.get(ref.id))
        : excludedRef(ref.id, "unknown", verdict.reason ?? "has not been verified against your food rules.", names.get(ref.id)))],
    // No flags: every reader of this answer then holds what it has not seen blocked.
    rulesRevision, ...(evidence.status === "ready" && avoidWhole ? { preferenceFlags: [...evidence.preferenceFlags] } : {}),
    eligibleRefIds: allowed.map(({ ref }) => ref.id),
    eligibleFoodIds: [...new Set(allowed.flatMap(({ ref }) => { const id = ownFoodRow(ref, userId)?.id; return id ? [id] : []; }))],
    eligibleCatalogFoodIds: [...new Set(allowed.flatMap(({ ref }) => (ref.catalog_food_id !== null ? [ref.catalog_food_id] : [])))],
  };
}
