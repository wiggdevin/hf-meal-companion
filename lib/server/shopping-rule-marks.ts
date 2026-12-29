import "server-only";
/** Never-throw loader attaching policy, Avoid, and pinned-revision evidence for shopping response rule marks. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadSuggestionEvidence, type SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { baseFoodName } from "@/lib/foods/base-name";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { avoidedFoodDbIds, avoidRefNames, knownNamesOf, readAvoidMarks } from "@/lib/server/avoid-list";
import { errMsg } from "@/lib/server/plan-shopping-shared";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { cancellableWait, readPrefRefIds } from "@/lib/server/query-helpers";
import { evidenceKey, UNAVAILABLE_CONTEXT, withShoppingRuleMarks, type MarkableItem, type ShoppingAvoid, type ShoppingEvidence,
  type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { RuleMark } from "@/lib/types";

type RefItem = { foodRefId: string; catalogFoodRevisionId: number | null };
/** `avoid` is null when a part of the Avoid list could not be read; `knownAvoid` then holds the parts that were. */
type LoadedContext = ShoppingRuleContext & { knownAvoid?: ShoppingAvoid };
/** Long enough for two retries of the database client (1 + 2 s), short enough for the phone, which waits 6 s for the list. */
const RULE_NAMES_MS = 4_500;
const logFailure = (stage: "rules" | "avoid" | "evidence" | "context", error: unknown): void =>
  console.warn(`[shopping-rule-marks] ${stage} read failed; marking from what is known`, { error: errMsg(error, String(error)).slice(0, 200) });

export async function loadShoppingRuleContext(client: SupabaseClient, userId: string,
  items: readonly MarkableItem[], asOf: Date = new Date()): Promise<LoadedContext> {
  try {
    const reading = readPolicyProfile(client, userId, asOf);
    // Without the rules every line is already "unknown", so the marked foods alone are enough then.
    const ruleRefIds = reading.then(({ profile }) => profile.avoid_food_ref_ids, () => []);
    const [policy, { avoid, whole }] = await Promise.all([Promise.allSettled([reading]).then(([one]) => one), readAvoid(client, userId, ruleRefIds)]);
    if (policy.status === "rejected") logFailure("rules", policy.reason);
    const profile = policy.status === "fulfilled" ? policy.value.profile : null;
    const evidence = await readEvidence(userId, refItemsOf(items), profile);
    return whole ? { profile, avoid, evidence } : { profile, avoid: null, knownAvoid: avoid, evidence };
  } catch (error) { logFailure("context", error); return UNAVAILABLE_CONTEXT; }
}
export async function markShoppingItems<T extends MarkableItem>(client: SupabaseClient, userId: string,
  items: readonly T[] | null | undefined): Promise<(T & { ruleMark: RuleMark | null })[]> {
  if (!Array.isArray(items) || items.length === 0) return [];
  let context: LoadedContext;
  try { context = await loadShoppingRuleContext(client, userId, items); }
  catch (error) { logFailure("context", error); context = UNAVAILABLE_CONTEXT; }
  const marked = withShoppingRuleMarks(items, context);
  if (!context.knownAvoid) return marked;
  const known = withShoppingRuleMarks(items, { ...context, avoid: context.knownAvoid });
  return marked.map((line, i) => (known[i].ruleMark?.verdict === "blocked" ? known[i] : line));
}
function refItemsOf(items: readonly MarkableItem[]): RefItem[] {
  const out = new Map<string, RefItem>();
  for (const item of items) {
    try {
      const foodRefId = item.identity?.foodRefId;
      if (!foodRefId) continue;
      const rev = item.identity?.catalogFoodRevisionId ?? null;
      out.set(evidenceKey(foodRefId, rev), { foodRefId, catalogFoodRevisionId: rev });
    } catch { /* malformed lines mark themselves unknown in withShoppingRuleMarks */ }
  }
  return [...out.values()];
}
/** Splits distinct revisions of the same ref into separate rounds because the evidence port keys by ref id alone. */
async function readEvidence(userId: string, refItems: readonly RefItem[], profile: ConstraintProfile | null): Promise<ShoppingEvidence> {
  const rounds: RefItem[][] = [];
  const seen = new Map<string, number>();
  for (const item of refItems) {
    const round = seen.get(item.foodRefId) ?? 0;
    seen.set(item.foodRefId, round + 1);
    (rounds[round] ??= []).push(item);
  }
  if (rounds.length === 0) rounds.push([]); // Always query once so preference flags load without refs.
  try {
    const options = { needsNoCook: false, facets: profileRuleFacets(profile?.profileRules) };
    const answers = await Promise.all(rounds.map((round) => loadSuggestionEvidence(userId, round, options)));
    const facts = new Map<string, SuggestionFoodEvidence>();
    let damaged = false;
    for (const [i, answer] of answers.entries()) {
      if (answer.status !== "ready" && !answer.dietUnreadable) return { status: "unavailable" };
      damaged ||= answer.status !== "ready";
      for (const item of rounds[i]) {
        const found = answer.byIdentity[`ref:${item.foodRefId}`];
        if (found) facts.set(evidenceKey(item.foodRefId, item.catalogFoodRevisionId), found);
      }
    }
    const read = { status: "ready" as const, preferenceFlags: answers[0].preferenceFlags, facts };
    return damaged ? { status: "unavailable", known: read } : read;
  } catch (error) { logFailure("evidence", error); return { status: "unavailable" }; }
}
/** Every part that can be read counts, so that one failed read does not hide a food that is known to be avoided. */
async function readAvoid(client: SupabaseClient, userId: string, ruleRefIds: Promise<readonly string[]>): Promise<{ avoid: ShoppingAvoid; whole: boolean }> {
  const marked = readPrefRefIds(client, userId, "avoid");
  const parts = await Promise.allSettled([marked, ruleRefIds, marked.then((ids) => avoidRefNames(client, userId, ids)), readAvoidMarks(client, userId),
    ruleRefIds.then((ids) => inTime(avoidRefNames(client, userId, ids)))]);
  const [refIds, ruleIds, ...names] = parts.map((part) => (part.status === "fulfilled" ? part.value : knownNamesOf(part.reason)));
  const failed = parts.find((part) => part.status === "rejected");
  if (failed) logFailure("avoid", failed.reason);
  const said = names.flat();
  return { whole: !failed, avoid: { refIds: new Set([...refIds, ...(failed ? ruleIds : [])]), names: new Set(said.map(baseFoodName).filter(Boolean)),
    foodDbIds: new Set(avoidedFoodDbIds(said)), said } };
}
async function inTime<T>(work: Promise<T>): Promise<T> {
  const timer = cancellableWait(RULE_NAMES_MS);
  try { return await Promise.race([work, timer.done.then(() => { throw new Error("the names of the rules' avoided foods took too long"); })]); }
  finally { timer.cancel(); }
}
