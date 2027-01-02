"use client";
/** Reads what the app already knows for the grocery flow: the day plans, the likes, the Avoid list and the kitchen. */
import { AccountChanged, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { listFavorites, UNNAMED_FAVORITE } from "@/lib/favorites-client";
import type { FavoriteRow } from "@/lib/favorites";
import type { Food, FoodUnit } from "@/lib/foods";
import { sameBaseName } from "@/lib/foods/base-name";
import { loadEligibleLocalFoodIds, type StampedEligibleSet } from "@/lib/foods/eligible-client";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { avoidMark, componentRuleMark, currentEligibleView, foodRulesKey, knownBlocks, openWorldOf } from "@/lib/foods/rule-marks";
import { recipeVerdictEpoch } from "@/lib/foods/rules-epoch";
import { loadTaste } from "@/lib/foods/taste-client";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { bundledIdOf } from "@/lib/meals/open-world";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { nameOnAvoid } from "@/lib/coach/avoid-now";
import { avoidedLine, localAvoids, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import type { WeekSearch } from "@/lib/meals/week-run";
import { resolveDay } from "@/lib/resolve";
import { listPantry } from "@/lib/shopping-client";
import { isPantryStockFresh } from "@/lib/shopping/aggregate";
import { pantryAmountCounts } from "@/lib/shopping/focus";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { IngredientIdentity } from "@/lib/shopping/types";
import { foodRecord as record, OZ_G, unitOf, usesMetric, weekKey, type HomeStock, type LikedFood, type PlannedPart } from "@/lib/shopping/week/foods";
import { homeStock } from "@/lib/shopping/week/home-stock";
import { mealStamp } from "@/lib/shopping/week/memory";
import { askedOf, proposeWeek, type WeekProposal } from "@/lib/shopping/week/plan";
import { loadStore } from "@/lib/store";
import { foodsAreRead } from "@/lib/sync/client";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";
import type { ResolvedDay, RuleMark, Store } from "@/lib/types";

export type WeekKnown = {
  today: string; metric: boolean; liked: LikedFood[]; avoid: string[]; pantry: HomeStock[];
  /** The foods of the first `days` days of the person's own plan, today included. Read once per day. */
  parts: (days: number) => Promise<PlannedPart[]>;
  /** Of the days that `parts` read: the meals that are eaten. They ask for nothing any more. */
  eaten: ReadonlySet<string>;
  /** The plan stands on today's food rules and, of the days that `parts` read, on their targets. Without them a day has fewer meals, and that is no change of the person's. */
  sure: boolean;
  /** What these meals stand on (`mealStamp`). Of the planned recipes only once `parts` read them. */
  stamp: () => string;
  /** Asks for the food rules again. False when they changed, or this read is too old to stand on: then the week has to be read again. */
  holds: () => Promise<boolean>;
  /** The first days planned together, against the foods of the first `days` days. Null when there is nothing to plan. */
  propose: (days: number, search?: WeekSearch) => Promise<WeekProposal | null>;
};
export const WEEK_DAYS_MAX = 14;
/** What a planned amount weighs, when that is known. */
const gramsOf = (name: string, qty: number, unit: FoodUnit): number | undefined => {
  const each = unit === "g" ? 1 : unit === "oz" ? OZ_G : accountUnitGrams({ name, unit });
  return each === null ? undefined : each * qty;
};
/** The parts of one day still to be eaten. A planned recipe gives its ingredients, with the recipe's own verdict. */
export function dayParts(day: ResolvedDay, recipes: readonly AcceptedRecipeSelection[], own: (name: string) => RuleMark | null,
  avoids?: LocalAvoids, recordOf: (name: string) => IngredientIdentity | undefined = () => undefined): PlannedPart[] {
  return day.slots.flatMap((slot): PlannedPart[] => {
    if (slot.eaten || !slot.meal) return [];
    const mealKey = `${day.date}:${slot.slot}`;
    const recipe = slot.meal.id.startsWith("recipe:")
      ? recipes.find((r) => r.localDate === day.date && r.slotId === slot.slot && `recipe:${r.recipeRevisionId}` === slot.meal!.id) : undefined;
    if (!recipe) {
      // Preserve individual marks. A whole-meal warning without a marked component applies to every part.
      const whole = slot.componentRuleMarks?.some(Boolean) ? null : (slot.ruleMark ?? null);
      return slot.components.map((c, i) => ({ mealKey, of: { localDate: day.date, slotId: slot.slot, recipeId: null, recipeRevisionId: null, ingredientSeq: i + 1 }, name: c.name, qty: c.qty, unit: c.unit, role: c.role === "free" ? null : c.role,
        mark: slot.componentRuleMarks?.[i] ?? whole, identity: recordOf(c.name), grams: gramsOf(c.name, c.qty, c.unit) }));
    }
    const whole = slot.ruleMark ?? null, dropped = whole?.verdict === "blocked";
    return recipe.ingredientSnapshot.map((line) => {
      const mark = own(line.name), avoided = avoids && avoidedLine([line], avoids) !== undefined ? avoidMark(line.name) : null;
      return { mealKey, of: { localDate: day.date, slotId: slot.slot, recipeId: recipe.recipeId, recipeRevisionId: recipe.recipeRevisionId, ingredientSeq: line.seq }, name: line.name, qty: line.quantity, unit: unitOf(line.unit), role: null,
        mark: avoided ?? (mark?.verdict === "blocked" ? mark : whole), ...(dropped ? { dropped } : {}),
        identity: record(line.foodRefId, line.foodDbId, line.foodRevisionId), grams: line.grams ?? undefined, ...(line.state === "cooked" ? { cooked: true } : {}) };
    });
  });
}
const orElse = async <T,>(work: Promise<T>, fallback: T): Promise<T> => {
  try { return await work; } catch (cause) { if (cause instanceof AccountChanged) throw cause; return fallback; }
};
/** Lets the sheet draw and scroll between two days: building a day's meals is work for the phone. */
const breathe = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

async function starters(account: AccountHandle, store: Store): Promise<LikedFood[]> {
  const [{ loadConstraints }, { fetchProfileInstances }, { starterChoices, starterFood }] = await Promise.all([
    import("@/lib/constraints-client"), import("@/lib/profile/instances-client"), import("@/lib/foods/starter")]);
  const [constraints, profiles] = await Promise.all([loadConstraints({ account }), fetchProfileInstances(account)]);
  if (!constraints) return [];
  const flags = (store.settings.dietPrefs?.flags ?? []).filter((f): f is string => typeof f === "string");
  return starterChoices(flags, constraints.profile, profiles.instances).filter((s) => s.default)
    .map((s) => { const food = starterFood(s.id, "eats"); return { name: food.name, why: "starter" as const, role: food.role, mark: null, identity: record(null, s.id) }; });
}

/** Everything a verdict of this week stands on. Another stamp means that a food may have another verdict. */
function rulesStamp({ foods, settings }: Store, eligible: StampedEligibleSet): string {
  const view = currentEligibleView(foods, settings, eligible), open = openWorldOf(eligible);
  return JSON.stringify([foodRulesKey(settings), Object.values(foods).filter((f) => f.status === "avoid").map((f) => f.name).sort(),
    view ? [[...view.ids].sort(), [...view.marks].map(([id, mark]) => `${id} ${mark.verdict}`).sort()] : null, open ? Object.keys(open.foods).sort() : null,
    typeof eligible.boundary === "number" ? eligible.boundary : null, recipeVerdictEpoch()]);
}
const readRecipes = (today: string) => loadAcceptedRecipeSelections(today, addDays(today, WEEK_DAYS_MAX - 1));
/** The stamp of the meals as they are now, without planning them. */
export async function stampNow(account: AccountHandle, today: string): Promise<string> {
  if (!await foodsAreRead(account)) throw new Error("Your foods could not be read.");
  const recipes = await readRecipes(today);
  assertCurrent(account);
  return mealStamp(loadStore(), today, recipes);
}
class RulesMoved extends Error { constructor() { super("Your food rules changed just now. Try again."); this.name = "RulesMoved"; } }
/** Throws when the person's foods, the food rules or the planned recipes cannot be read: an unchecked food is never offered as fine. */
export async function readWeek(account: AccountHandle, today: string, mode: "shop" | "today-only" = "shop"): Promise<WeekKnown> {
  if (!await foodsAreRead(account)) throw new Error("Your foods could not be read.");
  const first = await readOnce(account, today, mode === "today-only").catch((cause) => { if (cause instanceof RulesMoved) return null; throw cause; });
  // The read itself can bring news of the rules, from another device or on the first visit. Then it counts for nothing, and one more is made.
  return first && !first.moved() ? first.week : (await readOnce(account, today, mode === "today-only")).week;
}
async function readOnce(account: AccountHandle, today: string, todayOnly: boolean): Promise<{ week: WeekKnown; moved: () => boolean }> {
  const store = loadStore(), { foods, settings } = store, all = Object.values(foods);
  const [eligible, favorites, taste, pantry] = await Promise.all([
    loadEligibleLocalFoodIds(account, foods), todayOnly ? [] : orElse(listFavorites(), []),
    todayOnly ? null : loadTaste({ account }), todayOnly ? [] : orElse(listPantry(), []),
  ]);
  assertCurrent(account);
  const view = currentEligibleView(foods, settings, eligible), open = openWorldOf(eligible);
  const admitted = open ? Object.values(open.foods) : undefined;
  const stamp = rulesStamp(store, eligible), refs = readPrefRefCache(account.userId);
  /** The account's record of a food, by its name: the one its mark is about, when it has a mark. A bundled food has its place in the food list. */
  const records = new Map<string, { name: string; marked: boolean; identity: IngredientIdentity }[]>();
  const hold = (name: string, marked: boolean, identity: IngredientIdentity | undefined) => {
    if (identity) records.set(weekKey(name), [...(records.get(weekKey(name)) ?? []), { name, marked, identity }]);
  };
  /** The record that the list keeps for a food of the account: the one its mark is about. For a food that nothing checked it is the shop's record,
   * because that one can hold the ingredients. The person's own copy has only the name, so the list would show the food as fine. */
  const refOf = (f: Food): string | null =>
    eligible.markedRefs.get(f.id) ?? (view?.ids.has(f.id) ? null : refs[f.id]?.catalogRefId) ?? refs[f.id]?.userRefId ?? null;
  for (const f of all) if (f.status !== "avoid") hold(f.name, view?.marks.has(f.id) ?? false, record(refOf(f), null));
  for (const f of admitted ?? []) hold(f.name, false, record(null, bundledIdOf(f.id)));
  const recordOf = (name: string) => {
    const rows = records.get(weekKey(name)) ?? [];
    return (rows.find((r) => r.name === name && r.marked) ?? rows.find((r) => r.name === name) ?? rows.find((r) => r.marked) ?? rows[0])?.identity;
  };
  const avoids = localAvoids(foods), markOf = (name: string) => componentRuleMark({ name }, foods, view ?? knownBlocks(eligible), admitted);
  const roleOf = (name: string) => all.find((f) => f.status !== "avoid" && sameBaseName(f.name, name))?.role ?? null;
  // The rule check clears a whole family. Here the food itself must be the checked one: "Milk, oat" says nothing of "Milk, whole".
  const checked = new Set([...all.filter((f) => view?.ids.has(f.id)), ...(admitted ?? [])].map((f) => weekKey(f.name)));
  const likedMark = (name: string, isChecked = checked.has(weekKey(name))): RuleMark | null => markOf(name) ?? (isChecked ? null
    : { verdict: "unknown", reason: `${name} could not be checked against your food rules yet.` });
  const like = (why: LikedFood["why"]) => (name: string): LikedFood => ({ name, why, role: roleOf(name), mark: likedMark(name), identity: recordOf(name) });
  const owner = new Map(all.flatMap((f) => [refs[f.id]?.userRefId, refs[f.id]?.catalogRefId].flatMap((ref) => (ref ? [[ref, f] as const] : []))));
  /** A star is for one product. That product can have the name of a checked food and still be another one, so only its own record counts. */
  const starred = ({ name: said, foodRefId: ref }: FavoriteRow): LikedFood[] => {
    const own = ref ? owner.get(ref) : undefined, name = own?.name ?? said, isChecked = own !== undefined && view?.ids.has(own.id) === true;
    if (!name.trim() || name === UNNAMED_FAVORITE) return [];
    return [ref ? { ...like("starred")(name), mark: likedMark(name, isChecked), identity: record(own && !isChecked ? refOf(own) : ref, null) } : like("starred")(name)];
  };
  const newest = (a: Food, b: Food) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name);
  const liked = [
    ...favorites.filter((r) => r.kind === "food").flatMap(starred),
    ...(taste?.status === "ok" ? taste.items : []).map((r) => r.name).map(like("often")),
    ...all.filter((f) => f.status === "eats").sort(newest).map((f) => f.name).map(like("favorite")),
  ];
  const days = new Map<string, PlannedPart[]>(), eaten = new Set<string>(), untargeted = new Set<string>();
  let recipes: Promise<AcceptedRecipeSelection[]> | null = null, planned: readonly AcceptedRecipeSelection[] = [];
  const dates = (count: number) => Array.from({ length: Math.min(WEEK_DAYS_MAX, Math.max(1, Math.round(count))) }, (_, i) => addDays(today, i));
  /** The rows of accepted recipes, and the store that a date is read from. */
  const accepted = async () => {
    // The verdicts are the ones of that read. A day that comes on top later would have been checked by rules that no longer hold.
    if (eligible.revoked) throw new RulesMoved();
    if (todayOnly) return [];
    recipes ??= readRecipes(today).catch((cause) => { recipes = null; throw cause; });
    planned = await recipes;
    return planned;
  };
  const inputsOf = (from: Store, date: string, rows: readonly AcceptedRecipeSelection[]) =>
    todayResolveInputs(from, date, { eligibleFoodIds: eligible, accepted: { date, rows: rows.filter((r) => r.localDate === date) },
      recipeAccessEnabled: !todayOnly, ruleReviewReady: from.settings.ruleReviewReady === true });
  const parts = async (count: number) => {
    const rows = await accepted(), out: PlannedPart[] = [];
    for (const date of dates(count)) {
      if (!days.has(date)) {
        await breathe(); assertCurrent(account);
        const day = resolveDay(...inputsOf(store, date, rows).args);
        for (const slot of day.slots) if (slot.eaten) eaten.add(`${date}:${slot.slot}`);
        if (!day.targets) untargeted.add(date);
        // A gated account can review its own generated plates. It never reads, saves or reconstructs a shared recipe.
        const own = todayOnly ? { ...day, slots: day.slots.filter((s) => !s.meal?.id.startsWith("recipe:")) } : day;
        const parts = dayParts(own, rows, markOf, avoids, recordOf);
        days.set(date, todayOnly ? parts.map((p) => ({ ...p, mark: p.mark ?? likedMark(p.name) })) : parts);
      }
      out.push(...days.get(date)!);
    }
    return out;
  };
  const holds = async () => {
    const now = loadStore(), again = await loadEligibleLocalFoodIds(account, now.foods);
    assertCurrent(account);
    return !eligible.revoked && rulesStamp(now, again) === stamp;
  };
  // Starters are safe only when the rules this phone holds are the ones the server checked.
  if (!todayOnly && view && !liked.length && !(await parts(7)).length) liked.push(...await orElse(starters(account, store), []));
  const week: WeekKnown = {
    today, parts, eaten, get sure() { return !untargeted.size && !!view && settings.ruleReviewReady === true && (view.ids.size > 0 || !!open); }, stamp: () => mealStamp(store, today, planned), liked, avoid: [...avoids.families].filter((name): name is string => typeof name === "string"),
    metric: usesMetric(settings),
    holds,
    propose: async (count, search) => {
      if (todayOnly) return null;
      const rows = await accepted(), stores = new Map(dates(count).map((date) => [date, inputsOf(store, date, rows).store]));
      const proposal = await proposeWeek({ dates: [...stores.keys()], storeOf: (date) => stores.get(date)!, eligible, search, cleared: (name) => markOf(name) === null && !nameOnAvoid(account, name),
        // A food seen too long ago is on the list to check, so it is no reason to cook with it.
        atHome: pantry.filter((i) => !i.unsure && pantryAmountCounts(i.confirmedGrams) && isPantryStockFresh(i, today)).map((i) => i.name),
        partsOf: (_date, day) => dayParts(day, rows, markOf, avoids, recordOf),
        between: async () => { await breathe(); assertCurrent(account); if (eligible.revoked) throw new RulesMoved(); },
        stands: async (asked) => {
          if (!await holds()) return false;
          const fresh = await readRecipes(today), now = loadStore();
          assertCurrent(account);
          return [...asked].every(([date, slots]) => askedOf(inputsOf(now, date, fresh).store, date, eligible) === slots);
        } });
      // They may have put a food on Avoid while the search ran.
      if (proposal?.meals.some((m) => m.components.some((c) => nameOnAvoid(account, c.name)))) throw new RulesMoved();
      return proposal;
    },
    pantry: homeStock(pantry, today),
  };
  return { week, moved: () => eligible.revoked };
}
