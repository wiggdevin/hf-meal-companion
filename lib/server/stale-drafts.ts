/** A stored attachment card carries the verdicts of the food rules and the food evidence it was made under. Read back, it says what holds today. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { doubtBlock, isPendingDraft, list, obj, withFoods } from "@/lib/capture/unchecked";
import { loadSuggestionEvidence, suggestionFoodIdentity } from "@/lib/coach/suggest-policy";
import { suggestionPolicyEvidence } from "@/lib/coach/suggest-verdict";
import { barcodeDraftSchema } from "@/lib/coach/ui-blocks";
import type { PolicyEvidence, PolicyVerdict } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { labelPolicyEvidence, type LabelFoodInput } from "@/lib/server/log-label-food";
import { judgeFood, readVerdictProfile } from "@/lib/server/policy-profile";
import { sameFacts, verdictStamp, type VerdictStamp } from "@/lib/server/rules-clock";

if (typeof window !== "undefined") throw new Error("lib/server/stale-drafts.ts is server-only.");

type Obj = Record<string, unknown>;
type Judge = (food: Obj, asked?: { label?: unknown; diet?: false }) => PolicyVerdict;
const pendingCards = (row: { tool_calls?: unknown }): Obj[] => list(obj(row.tool_calls).blocks).filter(isPendingDraft);
const refOf = (food: Obj): string | null => (typeof food.foodRefId === "string" ? food.foodRefId : null);
const verdictOf = (food: Obj): unknown => obj(food.policy).verdict;

/** Reads once what is known today about every food of these cards. Without a revision the product as it is now is judged. */
async function judgeOfToday(client: SupabaseClient, userId: string, cards: Obj[], under: VerdictStamp): Promise<Judge> {
  const refs = new Set<string>();
  for (const card of cards) withFoods(card.draft, (food) => { const ref = refOf(food); if (ref) refs.add(ref); return food; });
  const profile = await readVerdictProfile(client, userId);
  const known = await loadSuggestionEvidence(userId, [...refs].map((foodRefId) => ({ foodRefId, catalogFoodRevisionId: null })),
    { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) });
  if (known.status !== "ready") throw new Error("food evidence unreadable");
  if ((await verdictStamp(client, userId))?.rulesVersion !== under.rulesVersion) throw new Error("food rules changed meanwhile");
  return (food, { label, diet } = {}) => {
    const foodRefId = refOf(food), rules = diet === false ? { ...profile, preferenceFlags: [] } : profile;
    const judge = (about: Partial<PolicyEvidence>) => judgeFood(rules, { foodRefId, allergenTags: null, category: null,
      onEatsList: false, onAvoidList: false, packaged: true, rowRead: true, ...about });
    const facts = foodRefId === null ? undefined : known.byIdentity[suggestionFoodIdentity({ foodRefId, catalogFoodRevisionId: null })];
    const matched = facts && foodRefId ? judge(suggestionPolicyEvidence(foodRefId, facts, [], rules)) : null;
    // A label answers for itself. What is known about its match can only add a block.
    if (label) return matched?.verdict === "blocked" ? matched : judge({ ...labelPolicyEvidence(label as LabelFoodInput), checkedAllergens: facts?.checkedAllergens });
    return matched ?? (foodRefId === null ? judge({ foodName: String(food.label ?? "") }) : { verdict: "unverified" });
  };
}

const policyOnCard = barcodeDraftSchema.shape.match.shape.policy;
/** A verdict with a rule name too long for a chat card goes without its details: a card that does not fit is not shown at all. */
const onCard = (policy: PolicyVerdict): PolicyVerdict =>
  policyOnCard.safeParse(policy).success && (policy.reason ?? "").length <= 160 ? policy : { verdict: policy.verdict };
/** The card with today's verdict on each food where that is stricter. A block stays until the food is scanned or sent again. */
function checkedAgain(card: Obj, judge: Judge): Obj {
  const { labelFood: label } = obj(card.draft);
  const draft = withFoods(card.draft, (food) => {
    if (verdictOf(food) !== "allowed" && verdictOf(food) !== "unverified") return food;
    const today = onCard(judge(food, { label: food.seq === undefined ? undefined : label })); // only an item has a seq, its other matches have none
    return today.verdict === "blocked" || (today.verdict === "unverified" && verdictOf(food) === "allowed") ? { ...food, policy: today } : food;
  });
  const match = obj(obj(draft).match);
  // A scanned card only warns about a diet choice from the setup, so the other rules alone decide if it can be logged.
  const rule = verdictOf(match) === "blocked" ? onCard(judge(match, { diet: false })) : null;
  if (rule?.verdict !== "blocked" || obj(card.policy).blocked) return { ...card, draft };
  return { ...card, draft, policy: { blocked: true, blockedItemIds: [match.foodRefId], reason: rule.reason } };
}

/** Stored message rows with the verdicts of today on each unlogged card. A card does not hold everything a new rule may ask about,
 *  so under changed food rules no food on it stays "allowed", and neither when something cannot be read. */
export async function withCurrentVerdicts<T extends { tool_calls?: unknown }>(client: SupabaseClient, userId: string, rows: T[]): Promise<T[]> {
  if (!rows.some((row) => pendingCards(row).length > 0)) return rows;
  const now = await verdictStamp(client, userId);
  const sameRules = (row: T) => now !== null && obj(row.tool_calls).rulesRev === now.rulesVersion;
  const old = new Set(rows.filter((row) => pendingCards(row).length > 0
    && !(now && sameRules(row) && sameFacts(obj(row.tool_calls).facts, now))));
  const judge = !now || old.size === 0 ? null
    : await judgeOfToday(client, userId, [...old].flatMap(pendingCards), now).catch((error: unknown) => {
      console.warn("[stale-drafts] cards could not be checked again", { error: error instanceof Error ? error.message : "unknown" });
      return null;
    });
  return rows.map((row) => {
    if (!old.has(row)) return row;
    const calls = obj(row.tool_calls), known = judge && sameRules(row);
    const today = (block: Obj) => {
      if (!judge || !isPendingDraft(block)) return block;
      try { return checkedAgain(block, judge); } catch { return doubtBlock(block); } // one card that cannot be read must not close the chat
    };
    return { ...row, tool_calls: { ...calls, blocks: list(calls.blocks).map((block) => known ? today(block) : doubtBlock(today(block))) } };
  });
}
