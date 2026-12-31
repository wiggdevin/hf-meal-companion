/** Ranks coherent sized plates for one slot (shared by daily layout and Swap). Pure. */
import type { Food } from "@/lib/foods";
import { affinity, PAIR_FLOOR, pairScore, type Scored } from "@/lib/meals/affinity";
import { cuisineFactor, type CuisineRanking } from "@/lib/meals/cuisine";
import type { Occasion } from "@/lib/meals/occasion";
import { byCode, carriesPart, displayName, foodKey, mealFamily, partsOf, proteinKind, unitBand, type Part } from "@/lib/meals/parts";
import { generationPool, poolAnchors } from "@/lib/meals/pool";
import { hasTasteValues, tasteMultiplier, tasteZ, type TasteValues } from "@/lib/meals/preference";
import { fitsTarget, macroFit, proteinFit, shapeFit, sizePlate, totalOf, type PlateRow, type SizedRow } from "@/lib/meals/size";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { ANCHORLESS_SNACK, appeal, coherentWhole, shortageReason, templateFor, TEMPLATES, unmetRequirements, type Template, type TemplateKey } from "@/lib/meals/templates";
import { daysSinceEpoch } from "@/lib/rotation";
import { macroKcal } from "@/lib/scaling";
import type { FoodComponent, Macros } from "@/lib/types";

export type Plate = {
  key: string; anchor: Food | null; anchorKey: string | null; occasion: Occasion; template: TemplateKey;
  rows: SizedRow[]; components: FoodComponent[]; macros: Macros; name: string; score: number;
  fit: number; fits: boolean; affinity: Scored; pairing: number; taste?: number; coverage?: number;
};
export type OpenRanking = { anchorLimit: number; plateOk?: (foods: readonly Food[]) => boolean };
export type Shortage = { missing: Part[]; reason: string };
export type FocusRanking = { coverageOf: (items: readonly { key: string; kcal: number }[]) => number };
export type PlateInput = {
  date: string; slot: string; occasion: Occasion; untimed?: boolean; target: Macros;
  foods: readonly Food[] | Readonly<Record<string, Food>>; evidence?: MealEvidence; taste?: TasteValues;
  foodWorld?: "open" | "closed"; open?: OpenRanking; focus?: FocusRanking; cuisine?: CuisineRanking;
};
/** `worth` is what a side counts for on this date: those near the best are equally good and take turns. */
type Candidate = { food: Food; score: number; worth: number };
type PartPool = { foods: readonly Food[]; id: number };
type PartPools = ReadonlyMap<Part, PartPool>;

export const OPEN_ANCHOR_LIMIT = 24;
export const SMALL_SNACK_KCAL = 350;
export const FIT_FIRST = 10; // Exceeds max plate score (~e^0.8) so fitting plates always outrank misses in open mode.
const SIDES_PER_PART: Record<Part, number> = { anchor: 1, starch: 2, fruit: 2, veg: 2, fat: 1, protein: 1 };
/** Sides this close to the best one take turns by date, and the last in the date's order counts for this much less. */
const SIDE_BAND = 0.25, SIDE_SPREAD = 0.3;
/** How far the last protein in the date's order falls behind the first. */
const ANCHOR_SPREAD = 0.45;
/** Under this share of the meal's fat a plate is dry: plain fish and rice with nothing on it. */
const DRY_UNDER = 0.45, DRY = 0.85;
/** Tofu and tempeh step back for a person who eats meat, unless their own meals, marks or cuisine say otherwise. */
const MEAT: ReadonlySet<string> = new Set(["poultry", "beef", "pork", "lamb"]), BESIDE_MEAT = 0.75;
const SIDE_PARTS: readonly Part[] = ["starch", "fruit", "veg", "fat", "protein"];
const LEAD_WITH_FRUIT = new Set(["greek yogurt", "cottage cheese", "protein shake"]);
const COOKING_FAT = /\b(?:oil|butter|ghee|lard)\b/i;
const POOL_IDS = new Map<string, number>(), SIDE_ORDER = new Map<string, { at: number; score: number }[]>();
const rotate = <T>(items: readonly T[], by: number): T[] => {
  if (!items.length) return [];
  const start = ((by % items.length) + items.length) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
};
/** A cuisine the person named has this protein. */
const inCuisine = (food: Food, cuisine?: CuisineRanking) => !!cuisine && cuisineFactor([{ food, part: "anchor", kcal: 1 }], "main", cuisine) > 1;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** Where a date starts in a list of n: it moves about 0.38 n a day, starts at every place once in each
 * round of n dates, and never at the same place two days running. */
export function turn(day: number, n: number): number {
  if (n < 3) return n < 2 ? 0 : ((day % 2) + 2) % 2;
  const step = Math.max(1, Math.round(n * 0.382)), lap = n / gcd(n, step);
  return (((day * step + Math.floor(day / lap)) % n) + n) % n;
}
/** One of each kind of protein before the second of any, so neighbours in the order make different meals. */
function byKind(foods: readonly Food[]): Food[] {
  const seen = new Map<string, number>();
  const nth = foods.map((food) => { const kind = proteinKind(food), n = seen.get(kind) ?? 0; seen.set(kind, n + 1); return n; });
  return foods.map((food, i) => ({ food, i })).sort((a, b) => nth[a.i] - nth[b.i] || a.i - b.i).map((r) => r.food);
}
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
function poolId(foods: readonly Food[]): number {
  const sig = foods.map((f) => f.name).join("\u0001");
  let id = POOL_IDS.get(sig);
  if (id === undefined) {
    if (POOL_IDS.size > 2_000) { POOL_IDS.clear(); SIDE_ORDER.clear(); }
    POOL_IDS.set(sig, (id = POOL_IDS.size + 1));
  }
  return id;
}
const partPools = (pool: readonly Food[]): PartPools => new Map(SIDE_PARTS.map((part) => {
  const foods = pool.filter((f) => partsOf(f).includes(part) && carriesPart(f, part));
  return [part, { foods, id: poolId(foods) }];
}));
function sideOrder(anchor: Food | null, pool: PartPool, part: Part, template: TemplateKey, occasion: Occasion) {
  const key = `${pool.id}\u0001${anchor?.name ?? "\u0000"}\u0001${part}\u0001${template}\u0001${occasion}`;
  let order = SIDE_ORDER.get(key);
  if (order) return order;
  if (SIDE_ORDER.size > 20_000) SIDE_ORDER.clear();
  const anchorKey = anchor ? foodKey(anchor) : null;
  order = pool.foods.map((food, at) => ({ food, at }))
    .filter(({ food }) => anchorKey === null || foodKey(food) !== anchorKey)
    .map(({ food, at }) => ({ food, at, score: pairScore(anchor, food, part, template, occasion).score }))
    .filter((r) => r.score >= PAIR_FLOOR)
    .sort((a, b) => b.score - a.score || byCode(foodKey(a.food), foodKey(b.food)))
    .map(({ at, score }) => ({ at, score }));
  SIDE_ORDER.set(key, order);
  return order;
}

function sideCandidates(anchor: Food | null, pools: PartPools, part: Part, template: TemplateKey, occasion: Occasion, day: number, limit = SIDES_PER_PART[part]): Candidate[] {
  const pool = pools.get(part);
  if (!pool) return [];
  const scored = sideOrder(anchor, pool, part, template, occasion).map(({ at, score }) => ({ food: pool.foods[at], score, worth: score }));
  if (!scored.length) return [];
  const top = scored.filter((r) => r.score >= scored[0].score - SIDE_BAND);
  const first = rotate(top, turn(day + part.length, top.length)).slice(0, limit).map((r, i) => ({ ...r, worth: scored[0].score * (1 - SIDE_SPREAD * (i / top.length)) }));
  return [...first, ...scored.slice(top.length)].slice(0, limit);
}

function plateName(rows: readonly PlateRow[], template: TemplateKey): string {
  const anchor = rows.find((r) => r.part === "anchor");
  const family = anchor ? mealFamily(anchor.food.name)?.key ?? "" : "";
  const order: Part[] = template !== "main" && LEAD_WITH_FRUIT.has(family) ? ["fruit", "starch", "veg", "protein"] : ["starch", "fruit", "veg", "protein"];
  const named = rows.filter((r) => r.part !== "anchor" && r.part !== "fat").sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part)).slice(0, 2);
  const fat = rows.find((r) => r.part === "fat" && !COOKING_FAT.test(r.food.name));
  if (named.length < 2 && fat) named.push(fat);
  const lead = anchor ?? named.shift();
  if (!lead) return "Meal";
  const second = named.findIndex((r) => r.part === "protein");
  const partner = second >= 0 ? named.splice(second, 1)[0] : null;
  const words = named.map((r) => lowerFirst(displayName(r.food.name)));
  const head = partner ? `${displayName(lead.food.name)} and ${lowerFirst(displayName(partner.food.name))}` : displayName(lead.food.name);
  return words.length ? `${head} with ${words.length === 1 ? words[0] : `${words[0]} and ${words[1]}`}` : head;
}

const combinations = (options: readonly (Candidate | null)[][]) =>
  options.reduce<(Candidate | null)[][]>((acc, list) => acc.flatMap((c) => list.map((o) => [...c, o])), [[]]);

function platesFor(anchor: Food | null, pool: PartPools, input: PlateInput, day: number, variety: number, wide = false, forced?: ReadonlyMap<Part, Food>): Plate[] {
  const key = anchor ? templateFor(input.occasion, input.untimed, mealFamily(anchor.name)?.usual ?? []) : "snack";
  const template: Template = anchor ? TEMPLATES[key] : ANCHORLESS_SNACK;
  const allowed = (p: Part) => !template.never.includes(p) && (template.optional.includes(p) || template.required.some((r) => r.includes(p)));
  const cands = new Map(SIDE_PARTS.map((part) => {
    const pin = forced?.get(part);
    // Pinned sides bypass shortlist and PAIR_FLOOR, but still face coherence, policy and honest pairing weight.
    if (pin) { const { score } = pairScore(anchor, pin, part, key, input.occasion); return [part, [{ food: pin, score, worth: score }]]; }
    return [part, allowed(part) ? sideCandidates(anchor, pool, part, key, input.occasion, day, wide ? 6 : undefined) : []];
  }));
  if (anchor && !forced?.has("protein")) {
    const band = unitBand(anchor, "anchor");
    if (band && anchor.perUnit.protein * band.hi >= input.target.protein * 0.9) cands.set("protein", []);
  }
  const context = { anchorCarriesStarch: !!anchor && partsOf(anchor).includes("starch") };
  const vegPreferred = template.vegIfAvailable && (cands.get("veg") ?? []).length > 0;
  const options = SIDE_PARTS.map((p) => (forced?.has(p) ? (cands.get(p) ?? []) : [null, ...(cands.get(p) ?? [])]));
  const aff = anchor ? affinity(anchor, input.occasion, input.untimed, input.evidence) : { score: 0.5, source: "neutral" as const };
  const own = aff.source === "history" || (!!anchor && inCuisine(anchor, input.cuisine));
  const plates: Plate[] = [];
  for (const combo of combinations(options)) {
    const rows: PlateRow[] = anchor ? [{ food: anchor, part: "anchor" }] : [];
    combo.forEach((opt, i) => { if (opt) rows.push({ food: opt.food, part: SIDE_PARTS[i] }); });
    if (rows.length > 5 || new Set(rows.map((r) => foodKey(r.food))).size !== rows.length) continue;
    if (unmetRequirements(template, rows.map((r) => r.part), context).length || !coherentWhole(key, rows)) continue;
    if (input.open?.plateOk && !input.open.plateOk(rows.map((r) => r.food))) continue;
    const sized = sizePlate(rows, input.target);
    if (!sized) continue;
    const macros = totalOf(sized);
    const sides = combo.filter((o): o is Candidate => o !== null);
    const pairing = sides.length ? sides.reduce((s, x) => s + x.score, 0) / sides.length : 0.5;
    // A fat that suits the main food is how it is cooked, so it never counts against the plate.
    const match = sides.length ? combo.reduce((s, x, i) => s + (!x ? 0 : SIDE_PARTS[i] === "fat" && x.score >= 0.7 ? 1 : x.worth), 0) / sides.length : 0.5;
    const fits = fitsTarget(macros, input.target);
    const shape = shapeFit(macros, input.target);
    const base = proteinFit(macros, input.target) * (fits ? 0.7 + 0.3 * shape : 0.7 * shape)
      * aff.score * match * variety * sides.reduce((p, s) => p * (s.score >= 0.7 ? 1 : s.score >= 0.5 ? 0.85 : 0.6), 1) * appeal(key, rows, own) * (macros.fat < input.target.fat * DRY_UNDER ? DRY : 1)
      * (vegPreferred && !rows.some((r) => r.part === "veg") ? 0.6 : 1);
    const taste = hasTasteValues(input.taste) ? tasteMultiplier(sized.map((r) => ({ key: foodKey(r.food), amount: r.qty * macroKcal(r.food.perUnit) })), input.taste, input.occasion) : undefined;
    const cuisine = input.cuisine ? cuisineFactor(sized.map((r) => ({ food: r.food, part: r.part, kcal: r.component.macros.kcal })), key, input.cuisine) : 1;
    const ranked = (taste === undefined ? base : base * taste) * cuisine;
    const coverage = input.focus?.coverageOf(sized.map((r) => ({ key: foodKey(r.food), kcal: r.component.macros.kcal })));
    plates.push({
      key: rows.map((r) => r.food.id).join("+"), anchor, anchorKey: anchor ? foodKey(anchor) : null,
      occasion: input.occasion, template: key, rows: sized, components: sized.map((r) => r.component),
      macros, name: plateName(rows, key), fit: macroFit(macros, input.target), fits, affinity: aff, pairing,
      score: input.open && fits ? FIT_FIRST + ranked : ranked, ...(taste === undefined ? {} : { taste }), ...(coverage === undefined ? {} : { coverage }),
    });
  }
  return !plates.length && !wide ? platesFor(anchor, pool, input, day, variety, true, forced) : plates;
}

export const byScore = (a: Plate, b: Plate) => b.score - a.score || byCode(a.key, b.key);
export const byFocus = (a: Plate, b: Plate) => Number(b.fits) - Number(a.fits) || (b.coverage ?? 0) - (a.coverage ?? 0) || byScore(a, b);
const prepare = (input: PlateInput) => {
  const pool = generationPool(input.foods), rawDay = daysSinceEpoch(input.date);
  return { pools: partPools(pool), day: Number.isFinite(rawDay) ? rawDay : 0, anchors: poolAnchors(pool) };
};
const finish = (plates: Plate[], input: PlateInput, onEmpty: () => Shortage) => {
  plates.sort(input.focus ? byFocus : byScore);
  return plates.length ? { plates, shortage: null } : { plates, shortage: onEmpty() };
};
function shortageFor(anchors: readonly Food[], pool: PartPools, input: PlateInput, day: number): Shortage {
  if (!anchors.length) return { missing: ["anchor"], reason: shortageReason(input.occasion, ["anchor"], input.foodWorld) };
  const best = [...anchors].sort((a, b) => affinity(b, input.occasion, input.untimed, input.evidence).score - affinity(a, input.occasion, input.untimed, input.evidence).score || byCode(foodKey(a), foodKey(b)))[0];
  const key = templateFor(input.occasion, input.untimed, mealFamily(best.name)?.usual ?? []);
  const present: Part[] = ["anchor", ...SIDE_PARTS.filter((p) => sideCandidates(best, pool, p, key, input.occasion, day).length > 0)];
  const missing = [...new Set(unmetRequirements(TEMPLATES[key], present, { anchorCarriesStarch: partsOf(best).includes("starch") }).flat())];
  if (missing.length) return { missing, reason: shortageReason(input.occasion, missing, input.foodWorld) };
  return (key === "breakfast" || key === "snack") && present.includes("starch")
    ? { missing: ["starch"], reason: "No bread, porridge or cereal fits this meal yet — try another food" }
    : { missing: [], reason: "No plate fits this meal inside usual portions" };
}

function openAnchors(all: readonly Food[], input: PlateInput, limit: number, day: number): Food[] {
  if (all.length <= limit) return [...all];
  const keyOf = (a: Food) => affinity(a, input.occasion, input.untimed, input.evidence).score * Math.exp(tasteZ(input.taste, foodKey(a), input.occasion));
  const ranked = [...all].sort((a, b) => keyOf(b) - keyOf(a) || byCode(foodKey(a), foodKey(b)) || byCode(a.id, b.id));
  const best = Math.ceil(limit / 2);
  const chosen = new Set([...ranked.slice(0, best), ...rotate(ranked.slice(best), day).slice(0, limit - best)]);
  return all.filter((a) => chosen.has(a));
}

/** What each protein keeps of its score on this date: all of it for the first in its tier, less for each one after it. */
function anchorTurns(searched: readonly Food[], input: PlateInput, day: number): ReadonlyMap<Food, number> {
  const tiers = new Map<number, Food[]>(), kept = new Map<Food, number>();
  const meatToo = searched.some((a) => MEAT.has(proteinKind(a)));
  for (const food of searched) {
    const { score } = affinity(food, input.occasion, input.untimed, input.evidence), key = foodKey(food);
    const liked = !!input.evidence?.history[key] || tasteZ(input.taste, key, input.occasion) > 0 || inCuisine(food, input.cuisine);
    tiers.set(score, [...(tiers.get(score) ?? []), food]);
    kept.set(food, meatToo && !liked && proteinKind(food) === "tofu" ? BESIDE_MEAT : 1);
  }
  for (const tier of tiers.values()) {
    rotate(byKind(tier), turn(day, tier.length)).forEach((food, place) => kept.set(food, kept.get(food)! * (1 - ANCHOR_SPREAD * (place / tier.length))));
  }
  return kept;
}

export function rankPlates(input: PlateInput) {
  const { pools, day, anchors } = prepare(input);
  const searched = input.open ? openAnchors(anchors, input, input.open.anchorLimit, day) : anchors;
  const turns = anchorTurns(searched, input, day);
  const plates = searched.flatMap((anchor) => platesFor(anchor, pools, input, day, turns.get(anchor)!));
  if (input.occasion === "snack" && input.target.kcal <= SMALL_SNACK_KCAL) plates.push(...platesFor(null, pools, input, day, 0.9));
  return finish(plates, input, () => shortageFor(anchors, pools, input, day));
}

const pinnedAssignments = (pinned: readonly Food[]): ReadonlyMap<Part, Food>[] => {
  if (!pinned.length) return [new Map()];
  const [food, ...rest] = pinned;
  const tails = pinnedAssignments(rest);
  return partsOf(food).flatMap((part) => tails.filter((t) => !t.has(part)).map((t) => new Map([...t, [part, food]])));
};

function pinnedShortage(pinned: readonly Food[], pools: PartPools, anchors: readonly Food[], input: PlateInput): Shortage {
  const lead = pinned.find((f) => partsOf(f).includes("anchor")) ?? pinned[0];
  const key = templateFor(input.occasion, input.untimed, mealFamily(lead.name)?.usual ?? []);
  const template = TEMPLATES[key];
  for (const a of pinned) {
    if (!partsOf(a).includes("anchor")) continue;
    for (const b of pinned) {
      const sides = a === b ? [] : partsOf(b).filter((p) => p !== "anchor");
      if (sides.length && sides.every((p) => template.never.includes(p) || pairScore(a, b, p, key, input.occasion).score < PAIR_FLOOR)) {
        return { missing: [], reason: `${displayName(a.name)} and ${displayName(b.name)} don't go together on one plate` };
      }
    }
  }
  const present = new Set<Part>(pinned.flatMap((f) => partsOf(f)));
  if (anchors.length) present.add("anchor");
  for (const p of SIDE_PARTS) if ((pools.get(p)?.foods.length ?? 0) > 0) present.add(p);
  const missing = [...new Set(unmetRequirements(template, [...present], { anchorCarriesStarch: pinned.some((f) => partsOf(f).includes("anchor") && partsOf(f).includes("starch")) }).flat())];
  return missing.length ? { missing, reason: shortageReason(input.occasion, missing, input.foodWorld) } : { missing: [], reason: "No coherent plate holds every named food" };
}

export function rankPinnedPlates(input: PlateInput, pinned: readonly Food[]) {
  if (!pinned.length) return rankPlates(input);
  const { pools, day, anchors } = prepare(input);
  const anchorlessOk = input.occasion === "snack" && input.target.kcal <= SMALL_SNACK_KCAL;
  const plates = pinnedAssignments(pinned).flatMap((assignment) => {
    const sides = new Map(assignment);
    sides.delete("anchor");
    const pinnedAnchor = assignment.get("anchor");
    if (pinnedAnchor) return platesFor(pinnedAnchor, pools, input, day, 1, false, sides);
    return [...anchors.flatMap((a) => platesFor(a, pools, input, day, 1, false, sides)), ...(anchorlessOk ? platesFor(null, pools, input, day, 1, false, sides) : [])];
  });
  return finish(plates, input, () => pinnedShortage(pinned, pools, anchors, input));
}

export function bestPerAnchor(plates: readonly Plate[]): Plate[] {
  const seen = new Set<string>();
  return plates.filter((p) => { const k = p.anchorKey ?? `none:${p.key}`; return !seen.has(k) && !!seen.add(k); });
}
