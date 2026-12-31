import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { avoidFamilies, universeVerdictById, type AdmissionRules } from "@/lib/foods/world/admission";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { normalizeRuleText } from "@/lib/policy/custom-rules";
import { reasonFragment } from "@/lib/policy/reason-words";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { avoidedFoodDbIds, avoidRefNames, readAvoidNames } from "@/lib/server/avoid-list";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { errMsg } from "@/lib/server/log-shared";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { readUserSettings } from "@/lib/server/query-helpers";
import type { MealRuleCheck, SocialPostView } from "@/lib/social/types";

/** `avoided`: each avoided name as its folded words. `onlyAvoid`: nothing but names to check, so a name settles it.
 *  `blind`: what no ingredient name can answer, so no meal is said to fit. */
type Rules = AdmissionRules & { avoided: string[][]; onlyAvoid: boolean; blind: string };
/** `null`: the account has no food rule, so no meal can break one. */
type ViewerRules = Rules | { unread: string } | null;
const UNREAD = "Your food rules could not be checked just now.";
const REVIEW = "Meals are not checked yet: confirm your food rules in Settings first.";
const UNSURE = "This meal could not be checked for your food rules.";
const MAX_NAMED = 3;
const norm = (s: string) => s.trim().toLowerCase();
/** "Peaches, crushed" as peach, crushed: no accents, no plurals. For comparing, not for showing. */
const folded = (s: string): string[] => normalizeRuleText(s.normalize("NFD").replace(/\p{M}/gu, "")).split(" ").filter(Boolean)
  .map((w) => w.replace(/ie$/, "y").replace(/e$/, ""));

/** The reader's own rules, read once for a page of posts. A failed read never clears a meal and never fails the page. */
async function readViewerRules(client: SupabaseClient, userId: string, asOf = new Date()): Promise<ViewerRules> {
  try {
    const [review, { profile }, settings, avoid] = await Promise.all([
      getRuleReviewStatus(client, userId), readPolicyProfile(client, userId, asOf),
      readUserSettings<{ diet_prefs?: unknown }>(client, userId, "diet_prefs"), readAvoidNames(client, userId),
    ]);
    if (review.required) return { unread: REVIEW };
    const diet = readDietFlags(settings?.diet_prefs);
    if (!diet.readable) return { unread: UNREAD };
    const names = [...avoid, ...await avoidRefNames(client, userId, profile.avoid_food_ref_ids)];
    const custom = profile.custom_rules ?? [];
    const onlyAvoid = ![diet.flags, profile.avoid_allergens, profile.banned_categories, custom, profile.conditions,
      profile.profileRules?.items ?? []].some((rules) => rules.length);
    if (onlyAvoid && !names.length && !profile.avoid_food_ref_ids.length) return null;
    const families = avoidFamilies(names);
    const blind = [profile.conditions.length > 0 && "your health conditions",
      custom.some((rule) => rule.kind !== "ingredient") && "your rules on cuisines and habits"].filter(Boolean).join(" and ");
    return { profile, preferenceFlags: diet.flags, avoidFamilies: families, avoidDbIds: new Set(avoidedFoodDbIds([...names, ...families])),
      avoided: [...families].map(folded).filter((words) => words.length), onlyAvoid, blind };
  } catch (error) {
    console.error("community meals not checked against the food rules", { error: errMsg(error) });
    return { unread: UNREAD };
  }
}

let idsByName: Map<string, string[]> | undefined;
function bundledIds(name: string): string[] {
  if (!idsByName) {
    idsByName = new Map();
    for (const row of FOOD_DB) for (const key of new Set([norm(row.name), norm(row.sr)])) idsByName.set(key, [...idsByName.get(key) ?? [], row.id]);
  }
  return idsByName.get(norm(name)) ?? [];
}
const byName = (rules: AdmissionRules, foodName: string) => evaluatePolicy(rules.profile, {
  foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList: false,
  foodName, preferenceFlags: rules.preferenceFlags, profileRules: rules.profile.profileRules,
});

/** Names that carry the word of another food. */
const OTHER_FOOD = /\b(?:butter ?(?:beans?|lettuce)|(?:oyster|chestnut) mushrooms?|water ?chestnuts?|crab ?apples?|hemp milk|cream of tartar)\b/giu;
const WITHOUT = /\b(\p{L}+)[ -]free\b|\b(?:non|no|without)[ -](\p{L}+)|\b(meat|egg)less\b/giu;
const PLANTS_ONLY = /\b(?:vegan|plant[ -]based)\b/iu;
const ANIMAL = ["dairy", "egg", "meat", "pork", "beef", "fish", "seafood", "shellfish", "animal"];
/** "Dairy-free cheese" and "Butter beans": the name says that the food is something else. It is then open, never cleared. */
function deniesReason(rules: AdmissionRules, name: string, reason: string | undefined): boolean {
  const denied = [...name.matchAll(WITHOUT)].map((m) => norm(m[1] ?? m[2] ?? m[3])).concat(PLANTS_ONLY.test(name) ? ANIMAL : []);
  if ((reason ?? "").split(/[^a-z]+/).some((word) => denied.includes(word))) return true;
  const rest = name.replace(OTHER_FOOD, " ").replace(WITHOUT, " ").trim();
  return rest !== name.trim() && (!rest || byName(rules, rest).verdict !== "blocked");
}

type Finding = { state: "breaks"; words: string } | { state: "open" | "fits" };
function checkIngredient(rules: Rules, name: string): Finding {
  const breaks = (reason: string | undefined): Finding => ({ state: "breaks",
    words: `${name} (${reasonFragment(reason).replace(/(?:, which your rules exclude)?\.$/, "").replace(/^is /, "").replace(/-/g, " ")})` });
  const [whole, base] = [name, baseFoodName(name)].map((text) => new Set(folded(text)));
  const same = (words: string[], other: Set<string>) => new Set(words).size === other.size && words.every((w) => other.has(w));
  if (rules.avoided.some((words) => same(words, whole) || same(words, base))) return breaks("avoid_list");
  const known = bundledIds(name).flatMap((id) => universeVerdictById(rules, id) ?? []);
  const blocked = known.find((v) => v.verdict === "blocked");
  if (blocked) return breaks(blocked.reason === "avoid_family" ? "avoid_list" : blocked.reason);
  const named = byName(rules, name);
  if (named.verdict === "blocked") return deniesReason(rules, name, named.reason) ? { state: "open" } : breaks(named.reason);
  // An avoided name inside a longer one, such as "Olive oil spread": it may be that food.
  if (rules.avoided.some((words) => words.every((w) => whole.has(w)))) return { state: "open" };
  // What the food list holds back stays held back, whatever the bare name says.
  if (known.some((v) => v.verdict !== "allowed")) return { state: "open" };
  return { state: rules.onlyAvoid || known.length > 0 || named.verdict === "allowed" ? "fits" : "open" };
}

/** The words of a post can name a food that its ingredient list leaves out. "No peanuts" does so too, so they only take back a "fits". */
const textNamesRule = (rules: Rules, texts: readonly string[]): boolean => texts.some((text) => {
  const words = ` ${folded(text).join(" ")} `;
  return rules.avoided.some((food) => words.includes(` ${food.join(" ")} `)) || byName(rules, text).verdict === "blocked";
});

const listed = (names: readonly string[]) => names.slice(0, MAX_NAMED).join(", ") + (names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : "");

function checkMeal(rules: Rules, post: SocialPostView, cache: Map<string, Finding>): MealRuleCheck {
  const rows = [...new Set((post.recipePayload?.ingredients ?? []).map((i) => i?.name?.trim() ?? ""))], names = rows.filter(Boolean);
  const found = names.map((name) => {
    const hit = cache.get(norm(name)) ?? checkIngredient(rules, name);
    cache.set(norm(name), hit);
    return { name, hit };
  });
  const broken = found.flatMap(({ hit }) => hit.state === "breaks" ? [hit.words] : []);
  if (broken.length) return { level: "breaks", text: `Breaks your food rules: ${listed(broken)}.` };
  const texts = [post.recipePayload?.title ?? "", post.caption, ...(post.recipePayload?.steps ?? []), ...post.tags].filter((t) => t.trim());
  const named = textNamesRule(rules, texts) ? " Its text names a food that your rules exclude." : "";
  if (!rows.length) return { level: "open", text: `No ingredient list, so this meal is not checked for your food rules.${named}` };
  const open = [...found.flatMap(({ name, hit }) => hit.state === "open" ? [name] : []),
    ...(rows.length > names.length ? ["an ingredient without a name"] : [])];
  if (open.length) return { level: "open", text: `Not verified for your food rules: ${listed(open)}.${named}` };
  if (named) return { level: "open", text: `Not verified for your food rules.${named}` };
  const clean = "No ingredient breaks your food rules by its name.";
  return rules.blind ? { level: "open", text: `${clean} Not checked: ${rules.blind}.` } : { level: "fits", text: `${clean} Check the labels.` };
}

const isMeal = (post: SocialPostView) => post.kind === "recipe" || Boolean(post.recipePayload)
  || ((post.kind === "photo" || post.kind === "video") && post.mealCostCents !== null);
/** Marks each meal for this reader. It changes no order and hides nothing. A page without a meal reads no rules. */
export async function withRuleChecks(client: SupabaseClient, userId: string, posts: SocialPostView[]): Promise<SocialPostView[]> {
  const rules = posts.some(isMeal) ? await readViewerRules(client, userId) : null;
  if (!rules) return posts;
  const cache = new Map<string, Finding>();
  const check = (post: SocialPostView): MealRuleCheck => {
    if ("unread" in rules) return { level: "open", text: rules.unread };
    // A stored recipe can have any shape. One that cannot be read never takes the page with it.
    try { return checkMeal(rules, post, cache); } catch { return { level: "open", text: UNSURE }; }
  };
  return posts.map((post) => isMeal(post) ? { ...post, ruleCheck: check(post) } : post);
}
