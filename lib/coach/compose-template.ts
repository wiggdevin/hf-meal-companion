import type { FoodHit } from "@/lib/coach/executors";
import { eatsMatch, type ComposedItem, type ComposedMeal, type ComposePorts } from "@/lib/coach/compose";
import { pickComplement } from "@/lib/coach/compose-complement";
import { emptyMeal, flaggedNames, headOf, hitToComposedItem, hitVerdict, isEatsRow, sumMacros, usableHit } from "@/lib/coach/compose-item";
import { coveredMacros, FIT_TOLERANCE, fitNote, fitsTarget, macroSources, macrosFor, missingMacro, roleOf, type MealMacros } from "@/lib/coach/compose-size";
import { wishTerms } from "@/lib/coach/compose-terms";
import { sizeWithinBands } from "@/lib/coach/fit-portions";
import { anchorSuitability, familyKey, pairingFamily, pairingRank, sidesFor, type Sides } from "@/lib/coach/meal-pairings";
import { isUntimed, templateOf, type MealType } from "@/lib/coach/meal-type";
import { portionBand, sidePartOf, type Part, type SidePart } from "@/lib/coach/portion-bands";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { refusedBy, splitWish } from "@/lib/coach/wish-negation";

export type TemplateArgs = {
  wish: string; slot: string | null; target: MealMacros; anchorProtein: string;
  mealType: MealType; mealClock: string | null; rotation: number; userWish?: string | null;
};
const ROW_SEARCH = 3, SIDE_TRIES = 6, ROTATE_WITHIN = 3, MAX_EXTRAS = 2, MAX_ITEMS = 6;
type Picked = { hit: FoodHit; part: Part; listed: boolean };

const playsPart = (hit: FoodHit, part: SidePart) => {
  const role = roleOf(hit);
  return part === "fat" ? role === "fat" : part === "veg" ? role !== "fat" && (hit.kcalPer100g ?? macrosFor(hit, 100).kcal) <= 120 : role === "carb";
};
export function sidePool(
  eats: readonly string[], part: SidePart, words: readonly string[], rotation: number, allowUnlisted: boolean,
): { name: string; listed: boolean }[] {
  const ofPart = eats.filter((name) => sidePartOf(name) === part);
  const listed = ofPart.map((name) => ({ name, rank: pairingRank(name, words) }))
    .filter((row) => row.rank >= 0).sort((a, b) => a.rank - b.rank).map((row) => row.name);
  const k = Math.min(ROTATE_WITHIN, listed.length);
  const lead = k === 0 ? [] : Array.from({ length: k }, (_, i) => listed[(i + rotation) % k]);
  const unlisted = allowUnlisted ? ofPart.filter((name) => !listed.includes(name)) : [];
  return [...lead, ...listed.slice(k)].map((name) => ({ name, listed: true })).concat(unlisted.map((name) => ({ name, listed: false })));
}
const roleWords = (sides: Sides, template: "breakfast" | "main" | "snack") => ({
  starch: { words: sides.starch, unlisted: template !== "breakfast" },
  fruit: { words: sides.fruit, unlisted: template === "snack" },
  veg: { words: sides.veg, unlisted: template === "main" },
  fat: { words: sides.fat, unlisted: true },
} as const);
function seedGrams(rows: Picked[], target: MealMacros, anchorSeed: number, template: "breakfast" | "main" | "snack"): number[] {
  const count = (parts: Part[]) => Math.max(1, rows.filter((r) => parts.includes(r.part)).length);
  const anchor = macrosFor(rows[0].hit, anchorSeed);
  return rows.map(({ hit, part }) => {
    const band = portionBand(hit.name, part);
    if (part === "anchor") return anchorSeed;
    if (part === "protein") return band.typical;
    if (part === "veg") return template !== "main" ? band.min : target.kcal >= 600 ? 150 : target.kcal >= 400 ? 120 : 100;
    const isFat = part === "fat", gap = isFat ? target.fat - anchor.fat : target.carbs - anchor.carbs;
    const density = (isFat ? hit.fatPer100g : hit.carbsPer100g) ?? 0;
    return gap <= 0 || density <= 0 ? band.min : ((gap / count(isFat ? ["fat"] : ["starch", "fruit"])) / density) * 100;
  });
}
const toItem = (hit: FoodHit, part: Part, grams: number): ComposedItem =>
  hitToComposedItem(hit, grams, "allowed", {
    part, ...(part === "fat" ? { addedFor: "fat" as const } : part === "starch" || part === "fruit" ? { addedFor: "carbs" as const } : {}),
  });

/** Builds a meal card matching the slot's meal type and pairing table using Eats rows only. */
export async function composeTemplateMeal(
  userId: string, args: TemplateArgs, profile: ConstraintProfile, ports: ComposePorts,
): Promise<ComposedMeal> {
  const refused = splitWish(args.userWish).negated;
  const eats = ((await ports.eatsNames?.(userId)) ?? []).filter((n) => !refusedBy(n, refused));
  const ownRow = async (name: string): Promise<FoodHit | null> =>
    (await ports.searchFoods(userId, name, ROW_SEARCH)).find((h) => usableHit(h) && isEatsRow(h, name) && hitVerdict(h, profile, null) === "allowed") ?? null;
  const meta = { mealType: args.mealType, mealClock: args.mealClock, anchorProtein: args.anchorProtein };
  const anchor = refusedBy(args.anchorProtein, refused) ? null : await ownRow(args.anchorProtein);
  if (!anchor) return emptyMeal(args.wish, args.slot, args.target, { pairing: 0, ...meta });

  const untimed = isUntimed(args.mealType, args.mealClock);
  const template = templateOf(args.mealType, untimed, pairingFamily(anchor.name)?.usual ?? []);
  const roles = roleWords(sidesFor(anchor.name, template), template);
  const used = new Set([headOf(anchor.name)]), tried = new Set<string>(), picked: Picked[] = [{ hit: anchor, part: "anchor", listed: true }];

  const pick = async (part: SidePart, extra = false, gap?: number): Promise<Picked | null> => {
    if (template === "main" && part === "fruit") return null;
    const { words, unlisted } = roles[part];
    const pool = sidePool(eats, part, words, part === "fat" ? 0 : args.rotation + (extra ? 1 : 0), unlisted)
      .filter((row) => !used.has(headOf(row.name)) && !tried.has(row.name.toLowerCase()));
    let fallback: { hit: FoodHit; row: { name: string; listed: boolean } } | null = null;
    for (const row of pool.slice(0, SIDE_TRIES)) {
      const hit = await ownRow(row.name);
      if (!hit || used.has(headOf(hit.name)) || !playsPart(hit, part)) continue;
      fallback = { hit, row };
      if (gap === undefined || ((hit.carbsPer100g ?? 0) * portionBand(hit.name, part).max) / 100 >= gap * 0.9) break;
    }
    if (!fallback) return null;
    tried.add(fallback.row.name.toLowerCase()); used.add(headOf(fallback.hit.name)); used.add(headOf(fallback.row.name));
    return { hit: fallback.hit, part, listed: fallback.row.listed };
  };
  for (const term of wishTerms(args.userWish ?? "")) {
    const own = eatsMatch(term, eats), part = own === null ? null : sidePartOf(own);
    if (own === null || part === null || picked.some((r) => r.part === part)) continue;
    const hit = await ownRow(own);
    if (hit && !used.has(headOf(hit.name))) { used.add(headOf(hit.name)); picked.push({ hit, part, listed: true }); }
  }
  const has = (part: Part) => picked.some((r) => r.part === part);
  const anchorBand = portionBand(anchor.name, "anchor"), anchorDensity = anchor.proteinPer100g ?? 0;
  const anchorSeed = anchorDensity > 0 ? Math.min(anchorBand.max, Math.max(anchorBand.min, (args.target.protein / anchorDensity) * 100)) : anchorBand.typical;
  const anchorMacros = macrosFor(anchor, anchorSeed), carbGap = args.target.carbs - anchorMacros.carbs;
  const add = async (part: SidePart, extra = false, gap?: number) => {
    if (picked.length >= MAX_ITEMS) return null;
    const row = await pick(part, extra, gap);
    if (row) picked.push(row);
    return row;
  };
  if (template === "main") {
    if (carbGap > Math.max(8, args.target.carbs * 0.1) && !has("starch")) await add("starch", false, carbGap);
    if (!has("veg")) await add("veg");
  } else {
    const order: SidePart[] = template === "breakfast" ? ["starch", "fruit"] : ["fruit", "starch"];
    if (carbGap > Math.max(8, args.target.carbs * 0.1) && !has("starch") && !has("fruit")) {
      if (!(await add(order[0]))) await add(order[1]);
      if (carbGap > 45) await add(has(order[0]) ? order[1] : order[0]);
    }
    if (template === "breakfast" && !has("veg") && args.target.kcal >= 350) await add("veg");
  }
  if (args.target.fat - anchorMacros.fat > Math.max(3, args.target.fat * 0.1) && !has("fat")) await add("fat");

  const addProtein = async (): Promise<boolean> => {
    if (template === "main" || has("protein") || picked.length >= MAX_ITEMS) return false;
    const family = familyKey(anchor.name);
    const names = eats.filter((n) => sidePartOf(n) === null && pairingFamily(n) !== null && familyKey(n) !== family
      && anchorSuitability(n, args.mealType, args.userWish, untimed) === 2 && !used.has(headOf(n)));
    for (const name of names.slice(0, SIDE_TRIES)) {
      const hit = await ownRow(name);
      if (hit && !used.has(headOf(hit.name)) && macroSources(hit).has("protein")) {
        used.add(headOf(hit.name)); picked.push({ hit, part: "protein", listed: true }); return true;
      }
    }
    return false;
  };
  const size = (rows: Picked[], target: MealMacros, final = false): ComposedItem[] => {
    const base = rows.map(({ hit, part }) => toItem(hit, part, 0));
    const seeds = seedGrams(rows, target, anchorSeed, template);
    const solved = sizeWithinBands(base, target, seeds, rows.map((r) => r.part === "veg"));
    // Keep protein-first seed when the solver cannot fit every macro.
    const chosen = !final || fitsTarget(sumMacros(solved), target) ? solved : base.map((item, i) => {
      const band = portionBand(item.name, item.part ?? "anchor");
      const grams = Math.min(band.max, Math.max(band.min, Math.round(seeds[i] / band.step) * band.step));
      return { ...item, grams, macros: macrosFor(item, grams) };
    });
    return chosen.map((item, i) => ({ ...item, verdict: hitVerdict(rows[i].hit, profile, item.grams) }));
  };

  let items = size(picked, args.target);
  for (let extra = 0; extra < MAX_EXTRAS && !fitsTarget(sumMacros(items), args.target); extra += 1) {
    if (sumMacros(items).protein < args.target.protein * (1 - FIT_TOLERANCE / 2) && await addProtein()) { items = size(picked, args.target); continue; }
    const need = missingMacro(sumMacros(items), args.target);
    if (need === null) break;
    const part: SidePart = need === "fat" ? "fat" : template === "main" ? "starch" : has("fruit") ? "starch" : "fruit";
    let row = await add(part, true);
    if (!row && template !== "main" && need === "carbs") row = await add(part === "fruit" ? "starch" : "fruit", true);
    if (!row && (need === "fat" ? has("fat") : has("starch") || has("fruit"))) break;
    if (!row) {
      const hit = picked.length < MAX_ITEMS ? await pickComplement(userId, need, eats,
        new Set(picked.map((p) => p.hit.name.toLowerCase())), coveredMacros(sumMacros(items), args.target), profile, ports, true) : null;
      if (!hit || used.has(headOf(hit.name)) || (template === "main" && sidePartOf(hit.name) === "fruit")) break;
      used.add(headOf(hit.name)); picked.push({ hit, part: need === "fat" ? "fat" : "starch", listed: false });
    }
    items = size(picked, args.target);
  }
  items = size(picked, args.target, true);
  const totals = sumMacros(items), fits = fitsTarget(totals, args.target), sides = picked.slice(1);
  const suit = anchorSuitability(anchor.name, args.mealType, args.userWish, untimed) / 2;
  const vegMissing = template === "main" && !has("veg") && eats.some((n) => sidePartOf(n) === "veg");
  const pairing = (suit + sides.reduce((t, r) => t + (r.listed ? 1 : 0.5), 0)) / (1 + sides.length + (vegMissing ? 1 : 0));
  return {
    wish: args.wish, slot: args.slot, items, totals, target: args.target,
    flagged: flaggedNames(items), fitsTarget: fits, fitNote: fits ? null : fitNote(totals, args.target),
    pairing: Math.round(pairing * 100) / 100, ...meta,
  };
}
