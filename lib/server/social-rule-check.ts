import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FOOD_DB } from "@/lib/food-db";
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";
import { avoidFamilies, inAvoidFamily, universeVerdictById, type AdmissionRules } from "@/lib/foods/world/admission";
import { evaluatePolicy } from "@/lib/policy/constraints";
import { reasonFragment } from "@/lib/policy/reason-words";
import { readDietFlags } from "@/lib/profile/stored-diet-flags";
import { avoidedFoodDbIds, avoidRefNames, readAvoidNames } from "@/lib/server/avoid-list";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { errMsg } from "@/lib/server/log-shared";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { readUserSettings } from "@/lib/server/query-helpers";
import type { MealRuleCheck, SocialPostView } from "@/lib/social/types";

/** `null`: the account has no food rule, so no meal can break one. */
type ViewerRules = AdmissionRules | { unread: string } | null;
const UNREAD = "Your food rules could not be checked just now.";
const REVIEW = "Meals are not checked yet: confirm your food rules in Settings first.";
const MAX_NAMED = 3;
const norm = (s: string) => s.trim().toLowerCase();
/** "Tomatoes, crushed" as " tomato crushed ": whole words without their plural endings. */
const plainWords = (s: string) => ` ${baseWords(s).map(foldPlural).join(" ")} `;
const baseWords = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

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
    const none = ![names, diet.flags, profile.avoid_allergens, profile.avoid_food_ref_ids, profile.banned_categories,
      profile.custom_rules ?? [], profile.conditions, profile.profileRules?.items ?? []].some((rules) => rules.length);
    if (none) return null;
    const families = avoidFamilies(names);
    return { profile, preferenceFlags: diet.flags, avoidFamilies: families, avoidDbIds: new Set(avoidedFoodDbIds([...names, ...families])) };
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

type Finding = { state: "breaks"; words: string } | { state: "open" | "fits" };
function checkIngredient(rules: AdmissionRules, name: string): Finding {
  const breaks = (reason: string | undefined): Finding =>
    ({ state: "breaks", words: `${name} ${reasonFragment(reason).replace(/, which your rules exclude/, "")}` });
  if (inAvoidFamily([name, baseFoodName(name)], rules.avoidFamilies)) return breaks("avoid_list");
  const named = byName(rules, name);
  if (named.verdict === "blocked") return breaks(named.reason);
  const known = bundledIds(name).map((id) => universeVerdictById(rules, id));
  const blocked = known.find((v) => v?.verdict === "blocked");
  if (blocked) return breaks(blocked.reason === "avoid_family" ? "avoid_list" : blocked.reason);
  const allowed = named.verdict === "allowed" || (known.length > 0 && known.every((v) => v?.verdict === "allowed"));
  return { state: allowed ? "fits" : "open" };
}

/** The words of a post can name a food that its ingredient list leaves out. "No peanuts" does so too, so they only take back a "fits". */
const textNamesRule = (rules: AdmissionRules, texts: readonly string[]): boolean => texts.some((text) => {
  const words = plainWords(text);
  return byName(rules, text).verdict === "blocked" || [...rules.avoidFamilies].some((food) => words.includes(plainWords(food)));
});

const listed = (names: readonly string[]) => names.slice(0, MAX_NAMED).join(", ") + (names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : "");

function checkMeal(rules: AdmissionRules, post: SocialPostView, cache: Map<string, Finding>): MealRuleCheck {
  const names = [...new Set((post.recipePayload?.ingredients ?? []).map((i) => (typeof i?.name === "string" ? i.name.trim() : "")).filter(Boolean))];
  const found = names.map((name) => {
    const hit = cache.get(norm(name)) ?? checkIngredient(rules, name);
    cache.set(norm(name), hit);
    return { name, hit };
  });
  const broken = found.flatMap(({ hit }) => hit.state === "breaks" ? [hit.words] : []);
  if (broken.length) {
    const more = broken.length - MAX_NAMED;
    return { level: "breaks", text: ["Breaks your food rules.", ...broken.slice(0, MAX_NAMED), ...(more > 0 ? [`And ${more} more.`] : [])].join(" ") };
  }
  const named = textNamesRule(rules, [post.recipePayload?.title ?? "", post.caption, ...(post.recipePayload?.steps ?? []), ...names].filter((t) => t.trim()))
    ? " Its text names a food that your rules exclude." : "";
  if (!names.length) return { level: "open", text: `No ingredient list, so this meal is not checked for your food rules.${named}` };
  const open = found.flatMap(({ name, hit }) => hit.state === "open" ? [name] : []);
  if (open.length) return { level: "open", text: `Not verified for your food rules: ${listed(open)}.${named}` };
  return named ? { level: "open", text: `Not verified for your food rules.${named}` }
    : { level: "fits", text: "Fits your food rules, going by the ingredient names. Check the labels." };
}

const isMeal = (post: SocialPostView) => post.kind === "recipe" || Boolean(post.recipePayload)
  || ((post.kind === "photo" || post.kind === "video") && post.mealCostCents !== null);
/** Marks each meal for this reader. It changes no order and hides nothing. A page without a meal reads no rules. */
export async function withRuleChecks(client: SupabaseClient, userId: string, posts: SocialPostView[]): Promise<SocialPostView[]> {
  const rules = posts.some(isMeal) ? await readViewerRules(client, userId) : null;
  if (!rules) return posts;
  const cache = new Map<string, Finding>();
  return posts.map((post) => !isMeal(post) ? post
    : { ...post, ruleCheck: "unread" in rules ? { level: "open", text: rules.unread } : checkMeal(rules, post, cache) });
}
