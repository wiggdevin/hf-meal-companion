// Plan-sheet chip shaping for the admitted-pool suggestion build.
import type { SuggestInput } from "@/lib/coach/executors";
import type { Food } from "@/lib/foods";
import type { Occasion } from "@/lib/meals/occasion";
import { foodKey } from "@/lib/meals/parts";
import type { Plate } from "@/lib/meals/plate";
import { tasteZ, type TasteValues } from "@/lib/meals/preference";
import type { MealEvidence } from "@/lib/meals/snapshot";
import { proteinFit } from "@/lib/meals/size";
import { plateMinutes } from "@/lib/plan/prep-minutes";
import { ON_HAND_COPY, ON_HAND_EMPTY_MESSAGE, ON_HAND_NO_FIT_MESSAGE, ON_HAND_SOURCES, type OnHandSource } from "@/lib/plan/chips";
import type { Macros } from "@/lib/types";

export type OnHandEntry = { name: string; source: Exclude<OnHandSource, "favored"> };
export type ShapedPlates = {
  plates: Plate[]; notice?: string; offer?: "add_items";
  sources?: ReadonlyMap<string, string>; minutes?: ReadonlyMap<string, number>;
};
export type PlateFilter = { minutes?: Map<string, number>; excludedAnchors: Set<string>; noneQuick: boolean };

export function lightTarget(target: Macros, scale: number | undefined): Macros {
  if (scale === undefined || !Number.isFinite(scale) || scale < 0.5 || scale >= 1) return target;
  // Protein never shrinks; kcal floor keeps protein's own energy intact.
  const kcal = Math.max(Math.round(target.kcal * scale), Math.round(target.protein * 4 * 1.1));
  return { kcal, protein: target.protein, carbs: Math.round(target.carbs * scale), fat: Math.round(target.fat * scale) };
}

const words = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ")
  .split(/\s+/).filter(Boolean).map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));

export function onHandMatches(food: Pick<Food, "name">, name: string): boolean {
  const want = words(name);
  if (!want.length) return false;
  const have = new Set(words(food.name));
  return want.every((w) => have.has(w));
}

export const isFavored = (food: Pick<Food, "id">) => !food.id.startsWith("universe:");

export function onHandSources(foods: readonly Food[], entries: readonly OnHandEntry[]): Map<string, OnHandSource> {
  const out = new Map<string, OnHandSource>(), rank = (s: OnHandSource) => ON_HAND_SOURCES.indexOf(s);
  for (const food of foods) for (const entry of entries) {
    if (!onHandMatches(food, entry.name)) continue;
    const current = out.get(food.id);
    if (current === undefined || rank(entry.source) < rank(current)) out.set(food.id, entry.source);
  }
  return out;
}

export function plateSource(plate: Plate, sources: ReadonlyMap<string, OnHandSource>): string {
  const ranked = plate.rows.map((r) => sources.get(r.food.id))
    .filter((s): s is OnHandSource => s !== undefined)
    .sort((a, b) => ON_HAND_SOURCES.indexOf(a) - ON_HAND_SOURCES.indexOf(b));
  return ON_HAND_COPY[ranked[0] ?? "favored"];
}

export function onHandPlates(foods: readonly Food[], entries: readonly OnHandEntry[], rank: (pool: readonly Food[]) => Plate[]): ShapedPlates {
  const sources = onHandSources(foods, entries);
  const favored = foods.filter(isFavored);
  const labelled = (plates: Plate[], notice?: string, offer?: "add_items"): ShapedPlates => ({
    plates, sources: new Map(plates.map((p) => [p.key, plateSource(p, sources)])),
    ...(notice ? { notice } : {}), ...(offer ? { offer } : {}),
  });
  if (!entries.length) return labelled(rank(favored), ON_HAND_EMPTY_MESSAGE, "add_items");
  if (!sources.size) return labelled(rank(favored), ON_HAND_NO_FIT_MESSAGE);
  const onHand = foods.filter((f) => sources.has(f.id));
  const strict = rank(onHand);
  if (strict.length) return labelled(strict);
  const mixed = rank([...new Map([...favored, ...onHand].map((f) => [f.id, f])).values()])
    .filter((p) => p.rows.some((r) => sources.has(r.food.id)));
  return mixed.length ? labelled(mixed) : labelled(rank(favored), ON_HAND_NO_FIT_MESSAGE);
}

export function familiarity(
  plate: Plate, occasion: Occasion, evidence: MealEvidence | undefined, taste: TasteValues | undefined,
): number {
  let most = 0;
  for (const row of plate.rows) {
    const key = foodKey(row.food);
    const history = evidence?.history[key]?.[occasion];
    if (typeof history === "number") most = Math.max(most, 0.5 + 2 * (history - 0.75));
    if (tasteZ(taste, key, occasion) > 0) most = Math.max(most, 0.5);
  }
  return Math.min(1, Math.max(0, most));
}

// Run before bestPerAnchor so an anchor's alternate plate can replace an excluded or slow best plate.
export function filterPlates(plates: readonly Plate[], input: SuggestInput, target: Macros, filter: PlateFilter): Plate[] {
  const excluded = new Set(input.excludeIds ?? []);
  for (const plate of plates) if (excluded.has(plate.key) && plate.anchorKey !== null) filter.excludedAnchors.add(plate.anchorKey);
  let kept = plates.filter((p) => !excluded.has(p.key));
  if (input.maxMinutes !== undefined) {
    const minutes = (filter.minutes ??= new Map());
    for (const plate of kept) if (!minutes.has(plate.key)) minutes.set(plate.key, plateMinutes(plate.rows.map((r) => r.food)));
    kept = kept.filter((p) => (minutes.get(p.key) as number) <= input.maxMinutes!);
    if (!kept.length) filter.noneQuick = true;
  }
  const meets = input.proteinFirst ? kept.filter((p) => proteinFit(p.macros, target) >= 0.97) : [];
  return meets.length ? meets : kept;
}

function seededUnit(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967296;
}

export function weighPlates(
  plates: readonly Plate[], input: SuggestInput, filter: PlateFilter,
  context: { occasion: Occasion; evidence?: MealEvidence; taste?: TasteValues },
): { plate: Plate; weight: number }[] {
  return plates.map((plate) => {
    let weight = filter.excludedAnchors.has(plate.anchorKey ?? "") ? 0.8 : 1;
    if (input.proteinFirst && plate.macros.kcal > 0) weight *= 0.75 + Math.min(0.45, Math.max(0, (plate.macros.protein * 4) / plate.macros.kcal));
    if (input.novelty) weight *= (1 - 0.5 * familiarity(plate, context.occasion, context.evidence, context.taste)) * (0.75 + 0.5 * seededUnit(`${input.date ?? ""}|${plate.key}`));
    return { plate, weight };
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const placeableRef = (id: string | null | undefined): boolean => typeof id === "string" && UUID.test(id);
export const isShaped = (input: SuggestInput): boolean => Boolean(
  input.plateTitles || input.proteinFirst || input.onHandOnly || input.novelty
  || input.maxMinutes !== undefined || input.sizeScale !== undefined || input.excludeIds?.length || input.date,
);
