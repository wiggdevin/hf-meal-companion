import { COMPLEMENT_TRIES, fillsRole, NOTHING_LEFT, snackTarget, sum, type ComposedMeal } from "@/lib/coach/compose";
import { composeTemplateMeal } from "@/lib/coach/compose-template";
import { hitVerdict } from "@/lib/coach/compose-item";
import { familyKey, pairingFamily } from "@/lib/coach/meal-pairings";
import { isUntimed, mealTypeAt, resolveMealClock } from "@/lib/coach/meal-type";
import { sidePartOf } from "@/lib/coach/portion-bands";
import { familyRotation, orderAnchors } from "@/lib/coach/suggest-anchors";
import { fitNote, fitsTarget, macroSources, macrosFor, roleOf, type MealMacros } from "@/lib/coach/compose-size";
import type { FoodHit, SuggestInput } from "@/lib/coach/executors";
import { checkItem, allergenFacts } from "@/lib/coach/policy";
import type { SuggestPorts } from "@/lib/coach/suggest";
import { fitNamedMealPortions } from "@/lib/coach/fit-portions";
import { buildPoolCandidates } from "@/lib/coach/suggest-pool";

export { fitNamedMealPortions } from "@/lib/coach/fit-portions";
export const NO_SAVED_FOODS = "no-saved-foods" as const, NO_TARGET = "no-target" as const;
const MAX_CANDIDATES = 12, ANCHOR_SEARCH_LIMIT = 3, MAX_PARALLEL_SEARCHES = 4, PREFETCH_ANCHORS = 12, PREFETCH_PARALLEL = 8;
const KCAL_SIZE = /\b(\d{1,4}(?:\.\d+)?)\s*(?:kcal|calories?)\b/i;
const GRAM_SIZE = /\b\d+(?:\.\d+)?\s*(?:g|grams?)\b(?!\s*(?:protein|carbs?|fat|fibre|fiber)\b)/i;
const normalizedName = (v: string) => v.trim().toLocaleLowerCase().replace(/\s+/g, " ");

export type SuggestionCandidate = {
  meal: ComposedMeal; fit: number; index: number; pairing?: number; jevEligible?: boolean; coverage?: number;
  /** How well the plate suits this meal of this day, against the best of the list (0 to 1). Close macros alone do not make tuna and rice a breakfast. */
  place?: number;
  /** The planner itself would serve it: calories and protein are close, whatever the carbs and fat. */
  near?: boolean;
};
export type CandidateBuild = {
  candidates: SuggestionCandidate[]; requested: number; pendingSlots: { slot: string; label: string }[] | undefined;
  hiddenUnverified: number; interrupted: boolean; openWorld?: boolean; notice?: string; offer?: "add_items";
};

export function fitScore(actual: MealMacros, target: MealMacros): number {
  const misses = (["kcal", "protein", "carbs", "fat"] as const).map((k) => target[k] <= 0 ? (actual[k] <= 0 ? 0 : 1) : Math.abs(actual[k] - target[k]) / target[k]);
  return Math.max(0, Math.min(1, 1 - misses.reduce((t, m) => t + m, 0) / 4));
}
/** What a card says of its macros. A candidate's own `fit` also holds taste and the chip's weight. */
export const fitsNote = ({ totals, target }: ComposedMeal): string => `fits ${Math.round(fitScore(totals, target) * 100)} %`;
/** Under this share of the best plate's worth, a plate is no choice for the meal: clams for breakfast. */
export const OUT_OF_PLACE = 0.35;

export async function buildCandidates(
  input: SuggestInput, ports: SuggestPorts, signal: AbortSignal,
  abortable: <T>(promise: Promise<T>, signal: AbortSignal) => Promise<T>,
  isAbort: (error: unknown) => boolean,
): Promise<CandidateBuild | typeof NOTHING_LEFT | typeof NO_SAVED_FOODS | typeof NO_TARGET> {
  const requested = Math.max(1, Math.min(5, Math.trunc(input.count ?? 3))), cap = snackCap(input);
  if (ports.ideasPool) return buildPoolCandidates(input, ports, await abortable(ports.ideasPool(ports.userId), signal), requested, cap, signal, abortable);
  let open: Awaited<ReturnType<NonNullable<SuggestPorts["openWorld"]>>> | null = null;
  try { open = await abortable(ports.openWorld?.(ports.userId) ?? Promise.resolve(null), signal); }
  catch (e) { if (isAbort(e)) throw e; console.warn("[suggest] open-world pool unavailable; building from Eats", { error: e }); }
  if (open) return buildPoolCandidates(input, ports, open, requested, cap, signal, abortable);

  const names = await abortable(ports.eatsNames?.(ports.userId) ?? Promise.resolve([]), signal);
  if (!names.length) return NO_SAVED_FOODS;
  const listed = ports.eatsAnchors ? await abortable(ports.eatsAnchors(ports.userId), signal) : names;
  const mealClock = await abortable(resolveMealClock(input.slot, ports, signal), signal), mealType = mealTypeAt(mealClock, input.kind);
  const anchors = orderAnchors(listed, mealType, input.wish, isUntimed(mealType, mealClock)), rotation = familyRotation(anchors);
  const available = await abortable(ports.target(input), signal);
  if (available === null) return NO_TARGET;
  const snack = input.kind === "snack" ? snackTarget(available, cap) : null;
  if (snack === NOTHING_LEFT) return NOTHING_LEFT;
  const target = snack ?? available, eatsNames = new Set(names.map(normalizedName)), searches = new Map<string, Promise<FoodHit[]>>();
  const cachedPorts: SuggestPorts = {
    ...ports, eatsNames: async () => names,
    searchFoods: async (userId, query, limit) => {
      const key = `${userId}\u0000${query.trim().toLowerCase()}`;
      const pending = (searches.get(key) ?? (() => {
        const p = (async () => {
          if (ports.ownFood && eatsNames.has(normalizedName(query))) {
            const own = await ports.ownFood(userId, query, signal);
            if (own && normalizedName(own.name) === normalizedName(query)) return [own];
          }
          return ports.searchFoods(userId, query, Math.max(3, limit), signal);
        })();
        searches.set(key, p); return p;
      })());
      return (await abortable(pending, signal)).slice(0, limit);
    },
  };
  const ofPart = (part: string) => names.filter((n) => sidePartOf(n) === part).slice(0, COMPLEMENT_TRIES);
  const upFront = [...new Set([...anchors.slice(0, PREFETCH_ANCHORS), ...ofPart("starch"), ...ofPart("veg"),
    ...names.filter((n) => fillsRole(n, "fat")).slice(0, COMPLEMENT_TRIES), ...(mealType === "breakfast" || mealType === "snack" ? ofPart("fruit") : [])])];
  let nextFetch = 0, nextName = 0, hiddenUnverified = 0;
  const fetcher = async () => { while (!signal.aborted && nextFetch < upFront.length) await cachedPorts.searchFoods(ports.userId, upFront[nextFetch++], ANCHOR_SEARCH_LIMIT).catch(() => undefined); };
  for (let i = 0; i < PREFETCH_PARALLEL; i += 1) void fetcher();

  const candidates: SuggestionCandidate[] = [], seen = new Set<string>(), families = new Set<string>();
  const worker = async () => {
    while (!signal.aborted && nextName < anchors.length && seen.size < MAX_CANDIDATES) {
      const nameIndex = nextName++, name = anchors[nameIndex], norm = normalizedName(name);
      try {
        const hits = await cachedPorts.searchFoods(ports.userId, name, ANCHOR_SEARCH_LIMIT);
        const ordered = [...hits.filter((r) => normalizedName(r.name) === norm), ...hits.filter((r) => normalizedName(r.name) !== norm)];
        for (let hitIndex = 0; hitIndex < ordered.length && seen.size < MAX_CANDIDATES; hitIndex++) {
          const anchor = ordered[hitIndex], anchorVerdict = verdictOf(anchor, ports);
          if (anchorVerdict !== "allowed") { if (anchorVerdict === "unverified") hiddenUnverified += 1; continue; }
          const identity = anchor.foodRefId === null ? `name:${normalizedName(anchor.name)}` : `ref:${anchor.foodRefId}`, family = familyKey(anchor.name);
          if (seen.has(identity) || families.has(family)) continue;
          seen.add(identity); families.add(family);
          const release = (e: unknown): never => { families.delete(family); seen.delete(identity); throw e; };
          const composed = await abortable(composeTemplateMeal(cachedPorts.userId, {
            wish: input.wish?.trim() || input.kind, slot: input.slot ?? null, target, anchorProtein: anchor.name,
            mealType, mealClock, rotation: rotation.get(family) ?? 0, userWish: input.wish?.trim() || null,
          }, cachedPorts.profile, { searchFoods: cachedPorts.searchFoods, eatsNames: cachedPorts.eatsNames }), signal).catch(release);
          const titled = input.wish?.trim() ? composed : { ...composed, wish: anchor.name };
          const sized = input.kind === "snack" && cap !== null ? cappedSnack(titled, target.kcal) : titled;
          if (!sized.items.length || sized.items.some((i) => i.verdict !== "allowed")) {
            if (sized.items.some((i) => i.verdict === "unverified") && !sized.items.some((i) => i.verdict === "blocked")) hiddenUnverified += 1;
            families.delete(family); continue;
          }
          const named = input.kind === "meal" && Boolean(input.slot), fitted = named ? fitNamedMealPortions(sized) : sized;
          if (named ? !fitted.fitsTarget : !admitted(sized.totals, target)) { families.delete(family); continue; }
          // Re-check verdicts whenever portions changed so amount-sensitive rules see final grams.
          const ready = fitted.items.some((i, idx) => i.grams !== composed.items[idx]?.grams)
            ? await verdictsAt(fitted, cachedPorts.userId, cachedPorts).catch(release) : fitted;
          if (ready.items.some((i) => i.verdict !== "allowed")) { families.delete(family); continue; }
          candidates.push({
            meal: { ...ready, allItemsOnEats: ready.items.every((i) => eatsNames.has(normalizedName(i.name))) },
            fit: fitScore(ready.totals, target), index: nameIndex * MAX_CANDIDATES + hitIndex, pairing: ready.pairing ?? 1,
          });
        }
      } catch (e) { if (!isAbort(e)) throw e; }
    }
  };
  let pendingSlots: { slot: string; label: string }[] | undefined;
  const pendingTask = cachedPorts.pendingSlots
    ? abortable(cachedPorts.pendingSlots(), signal).then((v) => { pendingSlots = v; }).catch((e: unknown) => { if (!isAbort(e)) throw e; })
    : Promise.resolve();
  await Promise.all([...Array.from({ length: Math.min(MAX_PARALLEL_SEARCHES, Math.max(1, anchors.length)) }, worker), pendingTask]);
  return { candidates, requested, pendingSlots, hiddenUnverified, interrupted: signal.aborted };
}

export async function verdictsAt(meal: ComposedMeal, userId: string, ports: Pick<SuggestPorts, "searchFoods" | "profile">): Promise<ComposedMeal> {
  const items = await Promise.all(meal.items.map(async (item) => {
    const hit = (await ports.searchFoods(userId, item.name, ANCHOR_SEARCH_LIMIT)).find((r) => r.foodRefId === item.foodRefId);
    const verdict = !hit ? "unverified" as const : checkItem({
      foodRefId: hit.foodRefId, name: hit.name, grams: item.grams, allergenTags: hit.allergenTags ?? null,
      ...allergenFacts(hit), category: hit.category ?? null, rowRead: hit.rowRead,
      onEatsList: hit.prefStatus === "eats", onAvoidList: hit.prefStatus === "avoid",
    }, ports.profile).verdict;
    return { ...item, verdict };
  }));
  return { ...meal, items, flagged: items.filter((i) => i.verdict === "blocked").map((i) => i.name) };
}

function snackCap(input: SuggestInput): number | null {
  if (input.kind !== "snack") return null;
  const wish = input.wish ?? "", namedKcal = KCAL_SIZE.exec(wish)?.[1];
  return namedKcal !== undefined ? Number(namedKcal) : GRAM_SIZE.test(wish) ? null : /\b(?:small|light)\b/i.test(wish) ? 200 : 300;
}
function cappedSnack(meal: ComposedMeal, cap: number): ComposedMeal {
  if (meal.totals.kcal <= cap) return meal;
  const ratio = (cap - meal.items.length * 0.5) / meal.totals.kcal;
  const items = meal.items.map((item) => { const g = Math.max(1, Math.floor(item.grams * ratio)); return { ...item, grams: g, macros: macrosFor(item, g) }; });
  const totals = sum(items), fits = fitsTarget(totals, meal.target);
  return { ...meal, items, totals, fitsTarget: fits, fitNote: fits ? null : fitNote(totals, meal.target) };
}
const admitted = (actual: MealMacros, target: MealMacros) =>
  (target.kcal <= 0 ? actual.kcal <= 0 : Math.abs(actual.kcal - target.kcal) <= target.kcal * 0.15)
  && (["protein", "carbs", "fat"] as const).every((k) => target[k] <= 0 ? actual[k] <= 0 : actual[k] <= target[k] * 1.25);

function verdictOf(hit: FoodHit, ports: SuggestPorts): "allowed" | "blocked" | "unverified" | null {
  if (hit.prefStatus !== "eats" || (roleOf(hit) !== "protein" && !(pairingFamily(hit.name) !== null && macroSources(hit).has("protein")))) return null;
  return hitVerdict(hit, ports.profile, null);
}
