/** "What am I allergic to?": the food rules as the account holds them, without a model. A model answer that names a food they leave out is held back. */
import { foodRulesAsked } from "@/lib/coach/food-rules-ask";
import type { CustomRule } from "@/lib/policy/custom-rules";
import { profileSummary } from "@/lib/policy/profiles/catalog-summary";
import { FOOD_PREFERENCE_PROFILE_ID } from "@/lib/policy/profiles/food-preference-rule";
import { legacyProfileIdsFor } from "@/lib/policy/profiles/legacy-flags";
import { isActiveHardRule, type ProfileInstance } from "@/lib/policy/profiles/types";
import { DIET_LABELS, ruleLabel } from "@/lib/reference";
import { foodLists } from "@/lib/server/coach-context";
import { errMsg } from "@/lib/server/coach-helpers";
import { saidByApp } from "@/lib/server/coach-turn/food-list";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { getProfile } from "@/lib/server/constraints";
import { readAccountProfileSets } from "@/lib/server/dietary-profiles";

type Held = { profile: Awaited<ReturnType<typeof getProfile>>; sets: Awaited<ReturnType<typeof readAccountProfileSets>>; avoided: number | null };
/** What is no secret in a chat. A condition or a medicine stays out: the chat goes to a model, and those go there under rules of their own. */
const SAYABLE = new Set(["religious_cultural", "ethical_lifestyle", "preference_aversion"]);
const NOT_A_RULE = new Set(["goal"]);

/** A rule can be saved and still block nothing: it waits for a Confirm, or its time is over. */
function named(instance: ProfileInstance, now: Date): string {
  const label = profileSummary(instance.profileId)?.label ?? instance.profileId.replace(/_/g, " ");
  const hard = instance.rules.filter((rule) => rule.strength === "never" && rule.hardBasis !== null);
  if (hard.length === 0 || hard.every((rule) => isActiveHardRule(rule, now))) return label;
  return `${label} (${hard.some((rule) => isActiveHardRule(rule, now)) ? "only a part of it is on" : "saved, but not on now"})`;
}

export function rulesSaid(asked: "allergies" | "rules", { profile: { profile, reviewRequired, reviewedAt }, sets: { stored, legacy }, avoided }: Held, now: Date): string {
  const category = (instance: ProfileInstance) => profileSummary(instance.profileId)?.category ?? "";
  const of = (pick: (kind: string) => boolean) => stored.filter((one) => one.profileId !== FOOD_PREFERENCE_PROFILE_ID && pick(category(one))).map((one) => named(one, now));
  const allergies = of((kind) => kind === "allergy_intolerance"), storedIds = new Set(stored.map((one) => one.profileId));
  const flags = legacy.flags.filter((flag) => { const ids = [...legacyProfileIdsFor([flag])]; return !ids.length || !ids.every((id) => storedIds.has(id)); });
  const custom = (kind: CustomRule["kind"]) => (profile.custom_rules ?? []).filter((rule) => rule.kind === kind).map((rule) => rule.text);
  const less = stored.filter((one) => one.profileId === FOOD_PREFERENCE_PROFILE_ID).flatMap((one) => one.rules)
    .filter((rule) => rule.strength === "avoid" && rule.confirmation === "confirmed").map((rule) => rule.facet.replace(/^food_named:/, ""));
  const byName = custom("ingredient");
  const lines = ([["Allergens left out", profile.avoid_allergens.map(ruleLabel)], ["Allergies and intolerances", allergies], ["Left out by name", byName],
    ["Diet", [...flags.map((flag) => DIET_LABELS[flag] ?? flag), ...of((kind) => SAYABLE.has(kind))]], ["Off the plan", profile.banned_categories.map(ruleLabel)],
    ["Cuisines left out", custom("cuisine")], ["Suggested less", less], ["Followed where it fits", custom("guidance")]] as const)
    .flatMap(([label, names]) => names.length ? [`• ${label}: ${[...new Set(names)].join(", ")}`] : []);
  const health = profile.conditions.length > 0 || of((kind) => kind !== "allergy_intolerance" && !SAYABLE.has(kind) && !NOT_A_RULE.has(kind)).length > 0;
  const none = asked === "allergies" && !profile.avoid_allergens.length && !allergies.length && !byName.length;
  return [
    ...(none || !lines.length ? [`No ${asked === "allergies" ? "allergy" : "food rule"} is saved. Tell me one, for example: I'm allergic to peanuts.`] : []),
    ...(lines.length ? [none ? "Your other food rules:" : "Your food rules:", ...lines] : []),
    ...(health ? ["Rules for your health are saved too. I do not write those in the chat."] : []),
    ...(legacy.readable ? [] : ["One of your diet choices could not be read, so there can be more."]),
    ...(reviewRequired && reviewedAt === null ? ["Some of these rules are old. Your avoids page asks if you still want them."] : []),
    avoided === null ? "I could not read your Avoid list just now." : avoided === 0 ? "Nothing is on your Avoid list." : `${avoided === 1 ? "1 food is" : `${avoided} foods are`} on your Avoid list. Ask me what is on it.`,
  ].join("\n");
}

export async function readOutFoodRules(turn: OpenTurn): Promise<TurnOutcome | null> {
  const { client, userId, question, req, deps, now } = turn, asked = question === req.text && !deps.connected ? foodRulesAsked(question) : null;
  if (!asked) return null;
  const held = await beforeDeadline(async (): Promise<Held> => {
    const [profile, sets, avoided] = await Promise.all([getProfile(client, userId), readAccountProfileSets(client, userId),
      foodLists(client, userId).then((lists) => lists.allAvoided === null && lists.avoid.length === 0 ? null : lists.avoid.length + lists.avoidMore, () => null)]);
    return { profile, sets, avoided };
  }, turn.replyDeadlineAt).catch((error: unknown) => { console.error("coach food rules failed", { error: errMsg(error) }); return null; });
  return saidByApp(turn, held === LATE || held === null ? "I could not read your food rules just now. Try again, or open your avoids." : rulesSaid(asked, held, new Date(now())), "avoids");
}
