/** Screens menu dishes against policy, Avoid list, and diet flags; restaurant dishes never clear as safe. */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FoodHit } from "@/lib/coach/executors";
import { MAX_MENU_CHECK } from "@/lib/plan/document-types";
import { cleanMenu, MAX_MENU_PICKS, pickFromMenu, type MenuCandidate, type MenuPick, type MenuVerdict } from "@/lib/plan/photo-result";
import { allergenKey } from "@/lib/policy/allergens";
import { evaluatePolicy, unresolvedFacets, type ConstraintProfile, type PolicyVerdict } from "@/lib/policy/constraints";
import { FACET_RULES, type PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { isActiveHardRule } from "@/lib/policy/profiles/types";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { readPolicyProfile, type PolicyProfile } from "@/lib/server/policy-profile";

/** `preferenceFlags`: `null` means unreadable (every dish says check it); absent means none. */
export type MenuProfile = (PolicyProfile | ConstraintProfile) & { preferenceFlags?: readonly PolicyPreferenceFlag[] | null };
export type MenuSearch = (userId: string, query: string, limit: number) => Promise<FoodHit[]>;
export const MAX_MENU_LOOKUPS = 48;

const freeClaim = (term: string): RegExp =>
  new RegExp(`\\b(?:${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s-]*free|(?:no|without)[\\s-]+${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\b`, "i");
const A: Readonly<Record<string, RegExp>> = {
  gluten: /\b(?:gluten[\s-]*free|wheat[\s-]*free|no[\s-]+(?:gluten|wheat)|without[\s-]+(?:gluten|wheat)|c(?:oe|e)liac[\s-]*(?:safe|friendly)|gf)\b/i,
  wheat: /\b(?:wheat[\s-]*free|gluten[\s-]*free|no[\s-]+(?:wheat|gluten)|without[\s-]+(?:wheat|gluten)|gf)\b/i,
  dairy: /\b(?:dairy[\s-]*free|milk[\s-]*free|lactose[\s-]*free|non[\s-]*dairy|no[\s-]+(?:dairy|milk|lactose)|without[\s-]+(?:dairy|milk|lactose)|vegan|plant[\s-]*based)\b/i,
  egg: /\b(?:egg[\s-]*free|no[\s-]+eggs?|without[\s-]+eggs?|vegan|plant[\s-]*based)\b/i,
  peanut: /\b(?:peanut[\s-]*free|nut[\s-]*free|no[\s-]+(?:peanuts?|nuts)|without[\s-]+(?:peanuts?|nuts))\b/i,
  "tree-nut": /\b(?:tree[\s-]*nut[\s-]*free|nut[\s-]*free|no[\s-]+(?:tree[\s-]*nuts?|nuts)|without[\s-]+(?:tree[\s-]*nuts?|nuts))\b/i,
  soy: /\b(?:soy[\s-]*free|soya[\s-]*free|no[\s-]+soya?|without[\s-]+soya?)\b/i, sesame: /\b(?:sesame[\s-]*free|no[\s-]+sesame|without[\s-]+sesame)\b/i,
  fish: /\b(?:fish[\s-]*free|seafood[\s-]*free|no[\s-]+(?:fish|seafood)|without[\s-]+(?:fish|seafood)|vegan|vegetarian|plant[\s-]*based)\b/i,
  shellfish: /\b(?:shellfish[\s-]*free|seafood[\s-]*free|no[\s-]+(?:shellfish|seafood)|without[\s-]+(?:shellfish|seafood)|vegan|vegetarian|kosher|plant[\s-]*based)\b/i,
};
const F: Readonly<Record<PolicyPreferenceFlag, RegExp>> = {
  vegan: /\b(?:vegan|plant[\s-]*based)\b/i, vegetarian: /\b(?:vegetarian|vegan|plant[\s-]*based|meat[\s-]*free|meatless)\b/i,
  pescatarian: /\b(?:pesc[ae]tarian|vegetarian|vegan|plant[\s-]*based|meat[\s-]*free|meatless)\b/i,
  halal: /\b(?:halal|zabihah?|dhabihah)\b/i, kosher: /\b(?:kosher|glatt|pareve|parve)\b/i,
  no_pork: /\b(?:pork[\s-]*free|no[\s-]+pork|without[\s-]+pork|halal|kosher)\b/i,
  no_beef: /\b(?:beef[\s-]*free|no[\s-]+beef|without[\s-]+beef)\b/i,
  no_shellfish: A.shellfish, no_eggs: A.egg, no_soy: A.soy, no_peanuts: A.peanut,
  low_fodmap: /\b(?:low[\s-]*fodmap|fodmap[\s-]*(?:friendly|free|safe))\b/i,
};
const FACET_CLAIMS: Readonly<Record<string, RegExp>> = {
  contains_gluten: A.gluten, contains_dairy: A.dairy, contains_egg: A.egg, contains_peanut: A.peanut,
  contains_tree_nut: A["tree-nut"], contains_soy: A.soy, contains_sesame: A.sesame, shellfish: A.shellfish,
  fish_seafood: A.fish, pork: F.no_pork, beef: F.no_beef, meat: F.vegetarian, animal_product: F.vegan,
  alcohol: /\b(?:alcohol[\s-]*free|non[\s-]*alcoholic|zero[\s-]*proof|no[\s-]+alcohol|without[\s-]+alcohol)\b/i,
};

/** True when an unverified dish's own name makes a dietary claim matching an unresolved rule (ignores ingredients). */
function unverifiedRuleClaim(profile: MenuProfile, dish: MenuCandidate, policy: PolicyVerdict): boolean {
  if (policy.verdict !== "unverified") return false;
  const text = dish.name;
  for (const finding of policy.allergens ?? []) {
    if (finding.outcome !== "unknown") continue;
    const key = allergenKey(finding.allergen);
    if ((key === "crustacean" ? A.shellfish : (A[key] ?? freeClaim(key))).test(text)) return true;
  }
  const unresolved = policy.marks ? unresolvedFacets(policy.marks) : null;
  for (const flag of profile.preferenceFlags ?? []) {
    if ((unresolved === null || unresolved.has(flag) || FACET_RULES[flag].some((r) => unresolved.has(r.facet))) && F[flag].test(text)) return true;
  }
  const pr = "profileRules" in profile ? profile.profileRules : undefined;
  for (const rule of pr?.items ?? []) {
    if (isActiveHardRule(rule, pr!.asOf) && (unresolved === null || unresolved.has(rule.facet)) && FACET_CLAIMS[rule.facet]?.test(text)) return true;
  }
  for (const facet of unresolved ?? []) {
    if (!facet.startsWith("custom_ingredient:")) continue;
    const term = facet.slice("custom_ingredient:".length).trim();
    if (term && freeClaim(term).test(text)) return true;
  }
  return false;
}

function judgeMenuDish(profile: MenuProfile, dish: MenuCandidate, onAvoidList = false): { policy: PolicyVerdict; verdict: MenuVerdict } {
  const flags = profile.preferenceFlags;
  const pr = "profileRules" in profile ? profile.profileRules : undefined;
  const policy = evaluatePolicy(profile, {
    foodRefId: null, allergenTags: null, category: null, onEatsList: false, onAvoidList,
    ingredientsText: [dish.name, ...dish.ingredients].join(", "), ingredientsTextIsLabel: false, foodName: dish.name, packaged: false,
    ...(flags && flags.length > 0 ? { preferenceFlags: flags } : {}), ...(pr ? { profileRules: pr } : {}),
  });
  if (policy.verdict === "blocked") return { policy, verdict: { blocked: true, check: null } };
  const asks = [...new Set(profile.avoid_allergens.map((a) => a.trim()).filter(Boolean))].slice(0, 3);
  if (policy.allergens?.some((f) => f.allergen === "tuna_mercury")) asks.push("the kind of tuna");
  if (asks.length > 0) return { policy, verdict: { blocked: false, check: askAbout(asks) } };
  const hasRules = (profile.custom_rules?.length ?? 0) > 0 || profile.banned_categories.length > 0
    || flags === null || (flags?.length ?? 0) > 0 || (pr?.items.some((r) => isActiveHardRule(r, pr.asOf)) ?? false);
  if (hasRules) return { policy, verdict: { blocked: false, check: "Check it against your food rules" } };
  // A search miss never clears Avoid marks, so accounts with any must check manually.
  return { policy, verdict: { blocked: false, check: profile.avoid_food_ref_ids.length > 0 ? "Check it against your Avoid list" : null } };
}
export const menuVerdict = (profile: MenuProfile, dish: MenuCandidate, onAvoidList = false): MenuVerdict =>
  judgeMenuDish(profile, dish, onAvoidList).verdict;

const OMITTED_MARKER = ", and others";
/** Formats "Ask about …" inside MAX_MENU_CHECK, marking truncation so omitted allergens are never silent. */
export function askAbout(allergens: readonly string[]): string {
  const prefix = "Ask about";
  if (allergens.length === 0) return prefix;
  const full = allergens.reduce((out, label, i) => `${out}${i === 0 ? " " : ", "}${label}`, prefix);
  if (full.length <= MAX_MENU_CHECK) return full;
  let out = prefix;
  let shown = 0;
  for (const label of allergens) {
    const next = `${out}${shown === 0 ? " " : ", "}${label}`;
    if (next.length + OMITTED_MARKER.length > MAX_MENU_CHECK) break;
    out = next; shown += 1;
  }
  if (shown === 0) {
    const room = Math.max(MAX_MENU_CHECK - prefix.length - 1 - OMITTED_MARKER.length, 0);
    out = `${prefix} ${allergens[0].slice(0, room).replace(/\s+\S*$/, "")}`;
  }
  return `${out}${OMITTED_MARKER}`;
}
/** Screens dishes in pick order, stopping once three pass; dishes exceeding lookup cap are dropped. */
export async function screenMenu(userId: string, candidates: readonly MenuCandidate[],
  targetKcal: number | undefined, profile: MenuProfile, searchFoods: MenuSearch): Promise<MenuPick[]> {
  const seen = new Map<string, Promise<boolean>>();
  const avoided = (term: string): Promise<boolean> | null => {
    const key = term.trim().toLowerCase();
    const known = seen.get(key);
    if (known) return known;
    if (seen.size >= MAX_MENU_LOOKUPS) return null;
    const look = searchFoods(userId, term, 1).then(([hit]) => Boolean(hit && hit.foodRefId !== null
      && (hit.prefStatus === "avoid" || hit.nameAvoided || profile.avoid_food_ref_ids.includes(hit.foodRefId))));
    seen.set(key, look);
    return look;
  };
  const order = targetKcal ? [...candidates].sort((a, b) =>
    Math.abs(a.kcal - targetKcal) - Math.abs(b.kcal - targetKcal) || b.protein - a.protein) : [...candidates];
  const verdicts = new Map<MenuCandidate, MenuVerdict>();
  let passed = 0;
  let at = 0;
  while (passed < MAX_MENU_PICKS && at < order.length) {
    const batch = order.slice(at, at + MAX_MENU_PICKS - passed);
    at += batch.length;
    const judged = await Promise.all(batch.map(async (dish) => {
      const own = judgeMenuDish(profile, dish);
      if (own.verdict.blocked || unverifiedRuleClaim(profile, dish, own.policy)) return { blocked: true, check: null };
      const looks = [dish.name, ...dish.ingredients].map(avoided);
      return looks.some((l) => l === null) ? { blocked: true, check: null }
        : menuVerdict(profile, dish, (await Promise.all(looks)).some(Boolean));
    }));
    batch.forEach((dish, i) => verdicts.set(dish, judged[i]));
    passed += judged.filter((v) => !v.blocked).length;
  }
  return pickFromMenu(order.slice(0, at), targetKcal, (dish) => verdicts.get(dish) ?? { blocked: true, check: null });
}
export async function screenMenuPicks(
  admin: SupabaseClient, client: SupabaseClient, userId: string,
  raw: Parameters<typeof cleanMenu>[0], req: { localDate: string; targetKcal?: number },
  deps: { readPolicy?: (a: SupabaseClient, u: string) => Promise<MenuProfile>; searchFoods?: MenuSearch },
): Promise<MenuPick[] | null> {
  const candidates = cleanMenu(raw);
  if (candidates.length === 0) return null;
  const [profile, searchFoods] = await Promise.all([
    (deps.readPolicy ?? readMenuProfile)(admin, userId),
    deps.searchFoods ?? defaultMenuSearch(admin, client, req.localDate),
  ]);
  return screenMenu(userId, candidates, req.targetKcal, profile, searchFoods);
}
/** Account diet flags, or null when unreadable (fails closed to "check it"). */
export async function readMenuFlags(admin: SupabaseClient, userId: string): Promise<PolicyPreferenceFlag[] | null> {
  try {
    const { data, error } = await admin.from("user_settings").select("diet_prefs").eq("user_id", userId).maybeSingle();
    if (error) return null;
    const raw = (data as { diet_prefs?: { flags?: unknown } | null } | null)?.diet_prefs?.flags;
    if (raw !== undefined && raw !== null && (!Array.isArray(raw) || raw.some((f) => typeof f !== "string"))) return null;
    return normalizePreferenceFlags(Array.isArray(raw) ? raw : []) as PolicyPreferenceFlag[];
  } catch { return null; }
}
export async function readMenuProfile(admin: SupabaseClient, userId: string): Promise<MenuProfile> {
  const [{ profile }, preferenceFlags] = await Promise.all([readPolicyProfile(admin, userId, new Date()), readMenuFlags(admin, userId)]);
  return { ...profile, preferenceFlags };
}
export async function defaultMenuSearch(admin: SupabaseClient, client: SupabaseClient, localDate: string): Promise<MenuSearch> {
  const { defaultPorts } = await import("@/lib/server/coach-ports");
  return defaultPorts(client, admin, randomUUID, { tz: "UTC", date: localDate }).searchFoods;
}
