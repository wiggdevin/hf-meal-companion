/** Tool I/O ports built once per turn; every port is `(userId, ...)` with no model-supplied account scope. */
import { statedEvidence } from "@/lib/foods/catalog-ingredients";
import { isFoodKey } from "@/lib/meals/food-key";
import { readAllergenChecks, readAllergenEvidence } from "@/lib/server/allergen-evidence";
import type { SupabaseClient } from "@supabase/supabase-js";
import { evaluatePolicy, type ConstraintProfile } from "@/lib/policy/constraints";
import { allergenFacts } from "@/lib/coach/policy";
import { getProfile, getRuleReviewStatus, type StoredProfile } from "@/lib/server/constraints";
import { judgeFood, readPolicyProfile, readVerdictProfile, type VerdictProfile } from "@/lib/server/policy-profile";
import { latestEstimate } from "@/lib/server/expenditure";
import { activeTargets } from "@/lib/server/targets";
import { addIsoDays, isoDateIn, resolveAccountDay } from "@/lib/server/account-day";
import { isMealSlot } from "@/lib/meals";
import { HttpError } from "@/lib/server/auth";
import { mapCatalogFoodHit } from "@/lib/server/coach";
import { escapeLike, withSignal } from "@/lib/server/coach-helpers";
import { observedOwnFood, type FoodLookupObserver } from "@/lib/server/coach-turn/food-evidence";
import type { ExecutorPorts, FoodHit } from "@/lib/coach/executors";
import { clampMealTarget } from "@/lib/coach/compose";
import { recipeSearchFromWish } from "@/lib/coach/recipe-query";
import type { ShownDay } from "@/lib/coach/shown-day";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import type { SuggestInput } from "@/lib/coach/suggest";
import { RECIPES_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { runLookup } from "@/lib/server/lookup-lane";
import type { DayContext } from "@/lib/server/day-context";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { viewedDay } from "@/lib/server/viewed-day";
import type { SkipPreview } from "@/lib/plan/skip-preview";
import type { SlotId, Store } from "@/lib/types";

type UserFoodSearchRow = {
  id: string; name: string; brand: string | null; per_100g: Record<string, number | null> | null;
  ingredients_text?: string | null; rev: number; allergen_tags: string[] | null; kind: string;
};
const loadDayContext = async (admin: SupabaseClient, userId: string, date: string, tz: string, slot?: string) =>
  (await import("@/lib/server/day-context")).buildDayContext(admin, userId, date, tz, slot);

async function coachExpenditureStatus(admin: SupabaseClient, userId: string): Promise<unknown> {
  const status = await latestEstimate(admin, userId);
  if (process.env.COACH_ACTIVITY_CONTEXT_ENABLED === "true") return status;
  const { activityContext: _a, learningDaysRemaining: _l, ...legacy } = status;
  return legacy;
}

/** A failed read ends the search: a catalog food of the same name must not stand in for a food that could not be checked. */
const unread = () => new HttpError(500, "search_failed", "Search is unavailable right now.");
const STRICTEST_FIRST = ["blocked", "unverified", "allowed"] as const, SAME_NAME_LIMIT = 50;
type OwnFood = { row: UserFoodSearchRow } & Pick<FoodHit, "prefStatus" | "allergenEvidence" | "checkedAllergens" | "nameAvoided"> & { foodRefId: string };
/** The words do not say which of several own foods with one name is meant, and each later check reads the picked one again
 *  by its id. So the one that the food rules judge most strictly stands for all of them. Between equals, the rules without the
 *  diet decide, then the allergy and profile rules alone, then the oldest. The reply check does not read the diet: when another
 *  food is stricter for it than the picked one, that food comes second. A menu check reads only the marks, so each says when
 *  any food of the name is on Avoid. */
async function strictestFoods(
  admin: SupabaseClient, userId: string, rows: UserFoodSearchRow[], refOf: (row: UserFoodSearchRow) => Promise<string>, profile: ConstraintProfile,
): Promise<OwnFood[]> {
  const [{ loadSuggestionEvidence, suggestionFoodIdentity }, { suggestionPolicyEvidence }] = await Promise.all([
    import("@/lib/coach/suggest-policy"), import("@/lib/coach/suggest-verdict")]);
  const foods = (await Promise.all(rows.map(refOf))).map((foodRefId) => ({ foodRefId, catalogFoodRevisionId: null }));
  const evidence = await loadSuggestionEvidence(userId, foods, { needsNoCook: false, client: admin });
  if (evidence.status !== "ready") throw unread();
  const judged = foods.map((food, i) => {
    const facts = evidence.byIdentity[suggestionFoodIdentity(food)];
    if (!facts) throw unread();
    const withoutDiet = suggestionPolicyEvidence(food.foodRefId, facts, [], profile);
    const rank = (rules: ConstraintProfile, about: typeof withoutDiet) => STRICTEST_FIRST.indexOf(evaluatePolicy(rules, about).verdict);
    // The facts are a later read than the name search. A food whose judged words changed in between is not one food, so the
    // search ends. The tags keep both reads, and a food that either read found without tags stays unchecked.
    const listed = rows[i];
    if (facts.foodName !== listed.name || (facts.foodBrand ?? null) !== listed.brand
      || (facts.ingredientsText ?? null) !== (listed.ingredients_text ?? null)
      || facts.ingredientsTextIsLabel !== (listed.kind === "label_scan")) throw unread();
    const row = { ...listed, allergen_tags: listed.allergen_tags && facts.allergenTags ? [...new Set([...listed.allergen_tags, ...facts.allergenTags])] : null };
    return { food: { row, foodRefId: food.foodRefId, prefStatus: facts.onAvoidList ? "avoid" as const : facts.onEatsList ? "eats" as const : null,
      allergenEvidence: facts.allergenEvidence, checkedAllergens: facts.checkedAllergens },
      avoided: facts.onAvoidList || profile.avoid_food_ref_ids.includes(food.foodRefId), all: rank(profile, { ...withoutDiet, preferenceFlags: evidence.preferenceFlags }), reply: rank(profile, withoutDiet),
      hard: rank({ ...profile, avoid_food_ref_ids: [] }, { ...withoutDiet, onAvoidList: false }) };
  });
  const forReply = [...judged].sort((a, b) => a.reply - b.reply)[0];
  const picked = [...judged].sort((a, b) => a.all - b.all || a.reply - b.reply || a.hard - b.hard)[0];
  const found = forReply.reply < picked.reply ? [picked.food, forReply.food] : [picked.food];
  return judged.some((j) => j.avoided) ? found.map((food) => ({ ...food, nameAvoided: true })) : found;
}

/** Exact account-scoped fallback for custom/label-scan foods the catalog RPC cannot return. The first one stands for the name. */
export async function searchExactUserFoods(
  admin: SupabaseClient, userId: string, query: string, profileOf: (userId: string) => Promise<ConstraintProfile>, signal?: AbortSignal,
): Promise<FoodHit[]> {
  const foods = await admin.from("user_foods").select("id,name,brand,per_100g,allergen_tags,ingredients_text,rev,kind")
    .eq("user_id", userId).in("kind", ["custom", "label_scan"]).is("deleted_at", null).ilike("name", escapeLike(query))
    .order("created_at").order("id").limit(SAME_NAME_LIMIT + 1);
  // One row more than the limit: a food past it would never be judged.
  if (foods.error || (foods.data?.length ?? 0) > SAME_NAME_LIMIT) throw unread();
  if (!foods.data?.length) return [];
  signal?.throwIfAborted();
  const rows = foods.data as UserFoodSearchRow[];
  const refOf = async (food: UserFoodSearchRow): Promise<string> => {
    const ref = await withSignal(admin.rpc("get_or_create_food_ref", {
      p_user_id: userId, p_kind: "user", p_catalog_food_id: null, p_user_food_id: food.id }), signal);
    if (ref.error || typeof ref.data !== "string") throw unread();
    return ref.data;
  };
  const found = rows.length === 1 ? [await readOwnFood(admin, userId, rows[0], refOf)] : await strictestFoods(admin, userId, rows, refOf, await profileOf(userId));
  signal?.throwIfAborted();
  return found.map(ownFoodHit);
}

async function readOwnFood(
  admin: SupabaseClient, userId: string, row: UserFoodSearchRow, refOf: (row: UserFoodSearchRow) => Promise<string>,
): Promise<OwnFood> {
  const foodKey = `user_food:${row.id}:${row.rev}`;
  // Run allergen reads beside the ref->pref chain to avoid a serial round trip.
  const factsRead = Promise.all([readAllergenEvidence(admin, [foodKey]), readAllergenChecks(admin, userId, [foodKey])]);
  factsRead.catch(() => {});
  const foodRefId = await refOf(row);
  const pref = await admin.from("user_food_prefs").select("status").eq("user_id", userId).eq("food_ref_id", foodRefId).maybeSingle();
  const [evidence, checks] = await factsRead;
  if (pref.error || checks.failed) throw unread();
  const prefStatus = pref.data?.status === "eats" || pref.data?.status === "avoid" ? pref.data.status : null;
  return { row, foodRefId, prefStatus, allergenEvidence: evidence.get(foodKey) ?? {}, checkedAllergens: checks.get(foodKey) ?? [] };
}

function ownFoodHit({ row, ...read }: OwnFood): FoodHit {
  const values = row.per_100g ?? {}, amount = (k: string) => typeof values[k] === "number" ? values[k] : null;
  const isLabel = row.kind === "label_scan";
  return {
    ...read, name: row.name, brand: row.brand, catalogFoodRevisionId: null,
    ...(isFoodKey(`food:${row.id}`) ? { foodKey: `food:${row.id}` } : {}),
    kcalPer100g: amount("energy_kcal") ?? amount("energy_kcal_calc"),
    proteinPer100g: amount("protein"), carbsPer100g: amount("carbohydrate"), fatPer100g: amount("fat_total"),
    allergenTags: row.allergen_tags, ingredientsText: row.ingredients_text ?? null,
    allergenEvidence: statedEvidence({ text: row.ingredients_text ?? null, verbatim: isLabel }, read.allergenEvidence),
    // Only label scans come from printed labels; custom text may never clear allergens or act as whole food.
    ingredientsTextIsLabel: isLabel, packaged: isLabel, category: null, portionGrams: null, portionLabel: null,
  };
}

/** A catalog hit comes with its verdict. An own food gets one here, under the same rules and diet choices. */
function withSearchVerdict(profile: VerdictProfile, hit: FoodHit): FoodHit {
  const { verdict } = judgeFood(profile, { foodRefId: hit.foodRefId, foodName: hit.name, allergenTags: hit.allergenTags ?? null,
    ...allergenFacts(hit), category: hit.category ?? null, rowRead: hit.rowRead,
    onEatsList: hit.prefStatus === "eats", onAvoidList: hit.prefStatus === "avoid" });
  return verdict === "blocked" ? { ...hit, blocked: true } : verdict === "unverified" ? { ...hit, unverified: true } : hit;
}

function remainingMealShare(day: DayContext): NonNullable<DayContext["remaining"]> {
  if (!day.remaining) throw new Error("Profile setup is required before sizing a meal.");
  const pending = Math.max(1, day.slots.filter((r) => (r.state === "pending" || r.state === "empty") && isMealSlot(r.slot)).length);
  const share = (v: number) => Math.round(v / pending);
  return { kcal: share(day.remaining.kcal), protein: share(day.remaining.protein), carbs: share(day.remaining.carbs), fat: share(day.remaining.fat) };
}

export async function composeTarget(admin: SupabaseClient, userId: string, slot: string | undefined, clock: { tz: string; date: string }) {
  const day = await loadDayContext(admin, userId, clock.date, clock.tz, slot);
  if (!day.remaining) throw new Error("Profile setup is required before sizing a meal.");
  const named = slot ? day.slots.find((r) => r.slot === slot) : undefined;
  return named && named.state !== "empty" ? named.totals
    : named?.state === "empty" && day.planningTarget ? day.planningTarget : remainingMealShare(day);
}

export async function suggestionTarget(
  admin: SupabaseClient, userId: string, input: SuggestInput, clock: { tz: string; date: string }, loaded?: Promise<DayContext>,
) {
  const day = await (loaded ?? loadDayContext(admin, userId, clock.date, clock.tz, input.slot));
  if (!day.remaining) return null;
  if (input.kind === "snack") return day.remaining;
  const planned = input.slot ? day.slots.find((r) => r.slot === input.slot) : undefined;
  const fit = (t: NonNullable<DayContext["remaining"]>) => input.fitRemaining ? clampMealTarget(t, day.remaining!) : t;
  if (planned?.state === "empty") return day.planningTarget ? fit(day.planningTarget) : remainingMealShare(day);
  if (planned?.state === "pending" && input.fitRemaining && day.planningTarget) return clampMealTarget(day.planningTarget, day.remaining);
  if (planned) return fit(planned.totals);
  if (input.fitRemaining) {
    return clampMealTarget(day.slots.find((r) => r.state === "pending" && isMealSlot(r.slot))?.totals ?? day.remaining, day.remaining);
  }
  return composeTarget(admin, userId, undefined, clock);
}

export async function skipPreview(admin: SupabaseClient, userId: string, date: string, slot: string): Promise<SkipPreview> {
  const [{ loggedEntries, serverStoreFor }, { previewSkip }] = await Promise.all([
    import("@/lib/server/day-context"), import("@/lib/plan/skip-preview")]);
  const [store, logged] = await Promise.all([serverStoreFor(admin, userId, date), loggedEntries(admin, userId, date)]);
  const merged: Store = { ...store, days: { ...store.days, [date]: { ...(store.days[date] ?? { date }), extras: logged.map(({ entry }) => entry) } } };
  return previewSkip(merged, date, slot as SlotId);
}

type PortClock = { tz: string; date: string; now?: string; shown?: ShownDay; training?: TrainingPlan };
const pendingMealSlots = async (admin: SupabaseClient, userId: string, clock: { tz: string; date: string }) =>
  (await loadDayContext(admin, userId, clock.date, clock.tz)).slots
    .filter((r) => r.state === "pending" && isMealSlot(r.slot)).map((r) => ({ slot: r.slot, label: r.label }));

async function recipeSuggestions(
  client: SupabaseClient, userId: string, args: SuggestInput, now: string | undefined, meals: ExecutorPorts["suggest"],
) {
  const { search, unsupportedExclusion } = recipeSearchFromWish(args.wish ?? "", args.count ?? 3);
  if (unsupportedExclusion) return { candidates: [], noResultReasons: [
    "This search cannot check a one-off ingredient exclusion. Add the ingredient to Avoids, then search again."] };
  if (!recipeAccessEnabled(userId)) {
    if (search.effort === "none") {
      const result = await meals(userId, { ...args, kind: "meal", count: Math.min(3, args.count ?? 3) });
      if (Array.isArray(result) && result.length) return result;
      const reason = Array.isArray(result) ? (result as typeof result & { message?: string }).message : null;
      return { candidates: [], noResultReasons: [[RECIPES_COMING_SOON, reason].filter(Boolean).join(" ")] };
    }
    return { candidates: [], noResultReasons: [RECIPES_COMING_SOON] };
  }
  const [{ loadRecipeCandidates }, { accountTasteValues }] = await Promise.all([
    import("@/lib/server/recipe-candidates"), import("@/lib/server/meal-snapshot-v3")]);
  const asOf = now ? new Date(now) : new Date();
  const res = await loadRecipeCandidates(client, userId, search, asOf, () => accountTasteValues(client, userId, asOf));
  return { candidates: res.candidates, noResultReasons: res.noResultReasons, exactMatch: res.exactMatch };
}

export function defaultPorts(
  client: SupabaseClient, admin: SupabaseClient, newId: () => string,
  clock: PortClock, opts: FoodLookupObserver & { profile?: StoredProfile } = {},
): ExecutorPorts {
  const policyProfile = async (userId: string): Promise<StoredProfile> => opts.profile
    ?? (await readPolicyProfile(client, userId, clock.now ? new Date(clock.now) : new Date())).profile;
  /** `clock.date` can be a day the person is looking at, so today comes from the clock itself. */
  const realDay = () => ({ tz: clock.tz, today: isoDateIn(clock.tz, clock.now ? new Date(clock.now) : new Date()) });
  /** Reports each food behind the name, also to a caller that takes only the first: the reply check reads what was reported. */
  const ownFoods = async (userId: string, name: string, signal = opts.signal): Promise<FoodHit[]> => {
    const found = await searchExactUserFoods(admin, userId, name, policyProfile, signal);
    signal?.throwIfAborted();
    if (found.length > 1) opts.onFoodHits?.(userId, found);
    return found;
  };
  const ports: ExecutorPorts = {
    dayTotals: async (userId, date) => (await (await import("@/lib/server/day-totals")).dayTotalsWithCaveats(admin, userId, [date]))[0],
    weekTotals: async (userId, weekStart) => {
      const { dayTotalsWithCaveats } = await import("@/lib/server/day-totals");
      const start = Date.parse(`${weekStart}T00:00:00.000Z`);
      return dayTotalsWithCaveats(admin, userId, Array.from({ length: 7 }, (_, i) => new Date(start + i * 86_400_000).toISOString().slice(0, 10)));
    },
    activeTargets: async (userId) => activeTargets(client, userId, clock.date),
    latestEstimate: (userId) => coachExpenditureStatus(admin, userId),
    searchFoods: async (userId, query, limit) => {
      const { getFoodDetail, searchFoods } = await import("@/lib/server/catalog");
      const [result, own, profile] = await Promise.all([searchFoods(client, { q: query, limit }, userId), ownFoods(userId, query),
        readVerdictProfile(client, userId)]);
      opts.signal?.throwIfAborted();
      const catalog = await Promise.all(result.hits.map(async (hit) => {
        const [{ data }, detail] = await Promise.all([
          withSignal(admin.rpc("get_or_create_food_ref", {
            p_user_id: userId, p_kind: "catalog", p_catalog_food_id: hit.catalogFoodId, p_user_food_id: null }), opts.signal),
          getFoodDetail(client, hit.catalogFoodId, userId, { catalogVersion: result.catalogVersion, profile }),
        ]);
        return mapCatalogFoodHit(hit, detail, typeof data === "string" ? data : null);
      }));
      // A second own food takes no place from the catalog: a lookup and a usual portion still need the catalog foods.
      const hits = [...own.map((hit) => withSearchVerdict(profile, hit)), ...catalog].slice(0, limit > 1 ? limit + Math.max(0, own.length - 1) : limit);
      opts.signal?.throwIfAborted();
      opts.onFoodHits?.(userId, hits);
      return hits;
    },
    getConstraints: policyProfile,
    recentGut: async (userId, days) => {
      const now = clock.now ? new Date(clock.now) : new Date();
      const from = addIsoDays(resolveAccountDay({ purpose: "recentGut", requestZone: clock.tz, now }).date, -days);
      const { data } = await client.from("gut_log").select("local_date, state, note")
        .eq("user_id", userId).is("deleted_at", null).gte("local_date", from).order("local_date", { ascending: false });
      return (data ?? []) as { local_date: string; state: string; note: string | null }[];
    },
    compose: async (userId, args) => {
      const [{ composeMeal }, { composePoolPorts }] = await Promise.all([
        import("@/lib/coach/compose"), import("@/lib/server/compose-pool-ports")]);
      const [target, profile, day] = await Promise.all([composeTarget(admin, userId, args.slot, clock), policyProfile(userId),
        args.slot ? loadDayContext(admin, userId, clock.date, clock.tz, args.slot) : null]);
      const slotClock = args.slot ? day?.slots.find((r) => r.slot === args.slot)?.time ?? null : null;
      const meal = await composeMeal(userId, { wish: args.wish, slot: args.slot ?? null, target, date: clock.date, slotClock },
        profile, { searchFoods: ports.searchFoods,
          eatsNames: async (uid) => (await (await import("@/lib/server/coach-context")).foodLists(client, uid)).eats,
          ...composePoolPorts(client, admin, clock.now, clock.date) });
      return { ...meal, pendingSlots: await pendingMealSlots(admin, userId, clock) };
    },
    suggest: async (userId, args) => {
      if (args.kind === "recipe") return recipeSuggestions(client, userId, args, clock.now, ports.suggest);
      const [{ suggestOptions }, { eatsForSuggestions }, { composePoolPorts }] = await Promise.all([
        import("@/lib/coach/suggest"), import("@/lib/server/coach-context"), import("@/lib/server/compose-pool-ports")]);
      let eats: ReturnType<typeof eatsForSuggestions> | null = null;
      const suggestionEats = (uid: string) => (eats ??= eatsForSuggestions(client, uid));
      const day = viewedDay(admin, userId, clock, args.slot);
      const [target, profile] = await Promise.all([suggestionTarget(admin, userId, args, clock, day.viewed), policyProfile(userId)]);
      return suggestOptions({ ...args, date: args.date ?? clock.date }, {
        userId, profile, target: async () => target, searchFoods: ports.searchFoods,
        ownFood: observedOwnFood(client, async (uid, name, signal) => (await ownFoods(uid, name, signal))[0] ?? null, opts),
        eatsNames: async (uid) => (await suggestionEats(uid)).all, eatsAnchors: async (uid) => (await suggestionEats(uid)).anchors,
        ...composePoolPorts(client, admin, clock.now, clock.date),
        // Intentionally unmemoized per call so each call checks its own `uid` and `signal`.
        ruleReviewRequired: async (uid, signal) => (await getRuleReviewStatus(client, uid, signal)).required,
        pendingSlots: () => pendingMealSlots(admin, userId, clock), slotClock: day.slotClock, timeOfDay: day.timeOfDay,
      });
    },
    recipes: async (userId, query) => (await import("@/lib/server/coach-context")).recipeLookup(client, userId, query),
    dayPlan: async (userId, date) => {
      const { unseenPlates, UNSEEN_PLATES, withShownDay } = await import("@/lib/server/day-context");
      const day = withShownDay(await loadDayContext(admin, userId, date, clock.tz), clock.shown);
      return { date: day.date, dayType: day.dayType, targets: day.targets, stillToEat: day.remaining, slots: day.slots,
        ...(day.consumedPartial ? { remaining_is_upper_bound: true } : {}),
        ...(day.nutritionUnchecked ? { nutrition_unchecked: true } : {}),
        ...(unseenPlates(day) ? { slots_note: UNSEEN_PLATES } : {}) };
    },
    dayEntries: async (userId, date) => {
      const day = await loadDayContext(admin, userId, date, clock.tz);
      return day.nutritionUnchecked ? day.entries.map((e) => ({ ...e, nutrition_unchecked: true })) : day.entries;
    },
    lookup: async (userId, subject) => {
      const { profile } = await getProfile(client, userId);
      return runLookup(admin, userId, subject, { searchFoods: ports.searchFoods },
        { allergens: profile.avoid_allergens, conditions: profile.conditions }, { signal: opts.signal });
    },
    skipPreview: (userId, date, slot) => skipPreview(admin, userId, date, slot),
    bodyDays: async (userId, range) => (await import("@/lib/server/coach-body")).bodyDays(client, userId, range, realDay()),
    training: async (userId, range) => (await import("@/lib/server/coach-training")).trainingDays(client, userId, range, clock.now ? new Date(clock.now) : new Date(), clock.training && { plan: clock.training, today: realDay().today }),
    shopping: async (userId) => (await import("@/lib/server/coach-shopping")).shoppingNow(client, userId, realDay()),
    busyTimes: async (userId, days) => (await import("@/lib/server/calendar-busy")).readBusyTimes(admin, userId, days, clock.tz),
    newDraftId: newId,
  };
  return ports;
}
