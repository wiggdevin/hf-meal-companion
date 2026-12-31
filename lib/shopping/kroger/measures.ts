/** What one piece, one cup or one millilitre of a food weighs, from the app's own food table, so that an amount can be compared with any pack. Pure. */
import { FOOD_DB, type DbFood } from "@/lib/food-db";
import { starterPortionGrams } from "@/lib/foods/starter";
import { accountUnitGrams } from "@/lib/foods/unit-grams";
import { readWanted } from "@/lib/shopping/kroger/words";
import { familyKey, weekKey } from "@/lib/shopping/week/foods";
import { gramsPerMl } from "@/lib/units";

export const CUP_ML = 236.588;
export type Weights = {
  /** Grams of one piece of middle size: a banana, an egg, a slice of bread. */
  piece: number | null;
  /** That is its weight on the plate, not in the shop. */
  pieceCooked: boolean;
  /** One piece is less than what the shop sells as one: a slice, a stalk, a clove. */
  part: boolean;
  /** Grams of one millilitre, as the food lies in a cup. */
  ml: number | null;
  /** That is what a cup of it weighs cooked: the table has no other. */
  mlCooked: boolean;
  /** It is poured, so a cup of it is a volume and not a weight. */
  liquid: boolean;
};
const COOKED = /\b(?:cooked|roasted|baked|boiled|steamed|grilled|broiled|poached|braised|fried|saut[eé]ed|scrambled)\b/i;
/** Nobody counts leaves or pats on a list, and "1 grapes" in the table is ten of them. */
const NO_PIECE = "(?!grapes\\b|[a-z]*(?:cups?|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|g|grams?|ml|nlea|fl|units?|lea(?:f|ves)|pats?|servings?|cubic|balls?)\\b)";
const PIECE = new RegExp(`^1\\s+${NO_PIECE}[a-z]`, "i"), PIECES = new RegExp(`^(\\d+(?:\\.\\d+)?)\\s+${NO_PIECE}[a-z]`, "i");
const PART = /\b(?:slices?|strips?|stalks?|cloves?|sprigs?|spears?|wedges?|rings?|floweret|florets?)\b/i;
/** Sold by the bunch or the bag, so one of them is a part too. */
const IN_BUNCHES = /\b(?:green onions?|scallions?|radish(?:es)?|cherr(?:y|ies)(?! tomato)|dates?)\b/i;
/** What people mean by the plain word. */
const PLAIN: ReadonlyMap<string, string> = new Map([["rice", "white rice"], ["bread", "white bread"], ["pasta", "spaghetti"], ["macaroni", "spaghetti"], ["noodle", "egg noodle"]]);
/** The table's plain name of it is the cooked one. */
const DRY: ReadonlyMap<string, string> = new Map([["oat", "rolled oat, dry"]]);
/** The table has only a leaf of these. A head weighs what a head of green cabbage does. */
const LIKE = /\b(?:red|napa|savoy) cabbage\b/i;
const headOf = (name: string) => readWanted(name)?.head.join(" ") ?? "";
let table: { full: Map<string, DbFood[]>; family: Map<string, DbFood[]>; head: Map<string, DbFood[]> } | null = null;
function foods() {
  if (table) return table;
  table = { full: new Map(), family: new Map(), head: new Map() };
  const add = (map: Map<string, DbFood[]>, key: string, food: DbFood) => map.set(key, [...(map.get(key) ?? []), food]);
  for (const food of FOOD_DB) { add(table.full, weekKey(food.name), food); add(table.family, familyKey(food.name), food); add(table.head, headOf(food.name), food); }
  return table;
}
type Piece = { grams: number; part: boolean };
/** The piece the food is named after ("1 cherry" tomato), else the size in its name, else a medium one. */
function pieceOf(food: DbFood): Piece | null {
  const own = starterPortionGrams(food.name, "whole");
  const all = food.portions.map((p) => ({ label: p.label.trim().toLowerCase(), grams: p.grams })), pieces = all.filter((p) => PIECE.test(p.label)), name = food.name.toLowerCase();
  const size = /\b(?:small|large)\b/.exec(name)?.[0] ?? "medium", named = `1 ${name.split(/[ ,]/)[0]}`;
  const one = pieces.find((p) => p.label === named) ?? pieces.find((p) => new RegExp(`^1 (?:[a-z]+,? )*${size}\\b`).test(p.label)) ?? pieces.find((p) => /^1 fruit\b/.test(p.label)) ?? pieces[0];
  if (own || one) return { grams: own ?? one.grams, part: one ? PART.test(one.label) : false };
  // "4 spears", "0.5 fruit"
  const some = all.find((p) => PIECES.test(p.label)), count = Number(some && PIECES.exec(some.label)?.[1]);
  return some && count > 0 ? { grams: some.grams / count, part: PART.test(some.label) } : null;
}
/** The table has this very food, or its family. */
export const isTableFood = (name: string) => { const { full, family } = foods(); return full.has(weekKey(name)) || family.has(familyKey(name)); };
/** `cooked`: the amount is what lies on the plate. A cup of cooked broccoli weighs more than a cup of raw. `like`: another name of the same food, for a name the table does not know. */
export function weightsOf(name: string, cooked: boolean, like?: string): Weights {
  const { full, family, head } = foods(), key = weekKey(name), found = [full.get((cooked ? undefined : DRY.get(key)) ?? PLAIN.get(key) ?? key), family.get(familyKey(name)), head.get(headOf(name))].find((rows) => rows?.length) ?? [];
  const from = <T,>(rows: readonly DbFood[], wantCooked: boolean, read: (food: DbFood) => T | null) =>
    [...rows.filter((f) => COOKED.test(f.name) === wantCooked), ...rows.filter((f) => COOKED.test(f.name) !== wantCooked)].map((f) => ({ of: f, got: read(f) })).find((r) => r.got !== null) ?? null;
  const grams = (unit: "cup" | "tbsp") => from(found, cooked, (f) => accountUnitGrams({ name: f.name, unit }));
  const piece = from(found, false, pieceOf) ?? (LIKE.test(name) ? from(full.get("cabbage") ?? [], false, pieceOf) : null);
  const poured = gramsPerMl(name) ?? gramsPerMl(found[0]?.name ?? ""), cup = grams("cup"), spoon = grams("tbsp");
  const own: Weights = { piece: piece?.got?.grams ?? null, pieceCooked: piece ? COOKED.test(piece.of.name) : false, part: (piece?.got?.part ?? false) || IN_BUNCHES.test(name),
    ml: poured ?? (cup?.got ? cup.got / CUP_ML : spoon?.got ? spoon.got / (CUP_ML / 16) : null), mlCooked: poured === null && COOKED.test((cup ?? spoon)?.of.name ?? ""),
    liquid: poured !== null || /\b(?:juice|milk|broth|stock|wine|beer|soda|cola|lemonade)$/i.test(name.split(",")[0].trim()) };
  if (!like || (own.piece !== null && own.ml !== null)) return own;
  const other = weightsOf(like, cooked);
  return { ...(own.piece !== null ? own : { ...other, liquid: own.liquid }), ml: own.ml ?? other.ml, mlCooked: own.ml === null ? other.mlCooked : own.mlCooked, liquid: own.liquid || other.liquid };
}
