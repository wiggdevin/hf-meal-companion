/** How much a list line asks for, and how much one pack holds, in units that can be compared. Pure. */
import type { Aisle } from "@/lib/foods/aisle";
import { CUP_ML, type Weights } from "@/lib/shopping/kroger/measures";

/** `ct` counts pieces (12 eggs), `pack` counts what the shop sells as one (3 cans). */
export type Kind = "g" | "ml" | "ct" | "pack";
export type Amount = {
  kind: Kind; n: number; /** The weight on the plate, not in the shop. */ cooked?: true;
  /** Packs that are named one by one, also when the shop sells six together: cans, pouches, bottles. */ each?: true;
  /** A bag or a bunch: one loose piece is not one. */ bulk?: true;
  /** A case: many bottles or cans. */ crate?: true;
  /** A bare number before the food: "10 tortillas" can be pieces, "2 milks" are packs. */ few?: true;
};
const UNIT: ReadonlyMap<string, readonly [Kind, number]> = new Map(Object.entries<readonly [Kind, number]>({
  g: ["g", 1], kg: ["g", 1000], oz: ["g", 28.3495], ounce: ["g", 28.3495], lb: ["g", 453.592], pound: ["g", 453.592],
  ml: ["ml", 1], l: ["ml", 1000], liter: ["ml", 1000], floz: ["ml", 29.5735], pt: ["ml", 473.176], pint: ["ml", 473.176],
  qt: ["ml", 946.353], quart: ["ml", 946.353], gal: ["ml", 3785.41], gallon: ["ml", 3785.41],
  ct: ["ct", 1], count: ["ct", 1], each: ["ct", 1], ea: ["ct", 1], pack: ["ct", 1], pk: ["ct", 1], can: ["ct", 1], pouch: ["ct", 1], bottle: ["ct", 1],
  // A bunch is what the shop sells, and nobody knows how many stalks are in it.
  bunch: ["pack", 1],
}));
const AMOUNT = /(\d+(?:\.\d+)?|\d*\.\d+|\d+\/\d+)\s*(fl\.?\s*oz|[a-z]+)\b/gi;
const number = (text: string) => { const [a, b] = text.split("/").map(Number); return b ? a / b : a; };
function amounts(text: string): Amount[] {
  return [...text.toLowerCase().matchAll(AMOUNT)].flatMap(([, n, word]) => {
    const key = word.replace(/[.\s]/g, ""), unit = UNIT.get(key) ?? UNIT.get(key.replace(/s$/, "")) ?? UNIT.get(key.replace(/es$/, ""));
    return unit && number(n) > 0 ? [{ kind: unit[0], n: number(n) * unit[1] }] : [];
  });
}
/** "16 oz", "12 ct", "6 pk / 12 fl oz": the whole pack. Null when the size says nothing the app can measure. */
export function packAmount(size: string | null): Amount | null {
  const found = amounts(size ?? ""), measured = found.find((a) => a.kind === "g" || a.kind === "ml"), count = found.find((a) => a.kind === "ct");
  if (measured && count) return { kind: measured.kind, n: measured.n * count.n };
  return measured ?? count ?? found[0] ?? null;
}
/** How many pieces the size counts: "12 ct" and "12 ct / 1 oz" are twelve. Null when it counts none: "1 ct / 3 lb" is one bag. */
export function packCount(size: string | null): number | null {
  const found = amounts(size ?? ""), count = found.find((a) => a.kind === "ct")?.n ?? null;
  return count !== null && (count > 1 || found.length === 1) ? count : null;
}
/** How many cans or pouches one product holds: "15 oz" is one, "4 pk / 5 oz" is four. A carton of "12 ct" is one carton. */
export const packPieces = (size: string | null): number => (amounts(size ?? "").some((a) => a.kind === "g" || a.kind === "ml") ? packCount(size) ?? 1 : 1);
/** Raw weight for one unit of cooked weight: meat loses water in the pan, grain, pasta and dry beans take it up. A bowl of porridge is mostly water. */
export const DRY_SHARE = 0.4;
const PORRIDGE_SHARE = 0.17, MEAT_SHARE = 4 / 3;
/** Sold dry, wherever the list files it. */
const GRAIN = /\b(?:rice|pasta|spaghetti|macaroni|noodles?|quinoa|couscous|barley|bulgur|farro|millet)\b/i, PORRIDGE = /\b(?:oats|oatmeal|porridge|grits|polenta|cream of wheat|farina)\b/i;
/** What to buy for one gram on the plate. Null when the product decides: a can of beans is cooked and a bag is not. */
export const shopShare = (name: string, aisle: Aisle): number | null =>
  PORRIDGE.test(name) ? PORRIDGE_SHARE : aisle === "grains" || GRAIN.test(name) ? DRY_SHARE : aisle === "protein" ? MEAT_SHARE : null;
/** Spoons and cups, which only a meal is measured in. */
const SPOON: Readonly<Record<string, number>> = { cup: CUP_ML, cups: CUP_ML, tbsp: CUP_ML / 16, tsp: CUP_ML / 48 };

/**
 * The same amount counted another way: 1.2 lb of eggs is 11 eggs. Null when the app does not know what one weighs.
 * 14 roasted drumsticks counted in grams are grams on the plate, and say so.
 */
export function asKind(amount: Amount, kind: Kind, w: Weights | null | undefined): Amount | null {
  if (amount.kind === kind) return amount;
  const each = (k: Kind) => (k === "g" ? 1 : k === "ml" ? w?.ml : k === "ct" ? w?.piece : null) ?? null, from = each(amount.kind), to = each(kind);
  if (from === null || to === null) return null;
  return { kind, n: (amount.n * from) / to, ...(amount.cooked || (amount.kind === "ct" && w?.pieceCooked) ? { cooked: true as const } : {}) };
}
/**
 * What the list says the meals use, before anything is made of it: "About 2.5 lb cooked · 5 meals", "About 3 cups + 2 oz".
 * A bare number counts pieces ("About 12 · 3 meals"). Null when the note names no amount the app can read.
 */
export function saidAmount(note: string | null, w?: Weights | null): Amount | null {
  const said = /^about ([^·]+)/i.exec(note ?? "")?.[1].trim();
  if (!said) return null;
  const cooked = /\bcooked\b/i.test(said), parts = said.replace(/\bcooked\b/i, "").split("+").map((part) => {
    const text = part.trim(), spoon = /^(\d+(?:\.\d+)?) (cups?|tbsp|tsp)$/i.exec(text);
    if (/^\d+$/.test(text)) return { kind: "ct" as const, n: Number(text) };
    if (spoon) {
      const amount: Amount = { kind: "ml", n: Number(spoon[1]) * SPOON[spoon[2].toLowerCase()] };
      return w?.liquid ? amount : asKind(amount, "g", w);
    }
    const packs = /^(\d+(?:\.\d+)?) (?:(cans?|pouch(?:es)?)|bunch(?:es)?|packs?|jars?|bags?|box(?:es)?)$/i.exec(text);
    if (packs) return { kind: "pack" as const, n: Number(packs[1]), ...(packs[2] ? { each: true as const } : {}) };
    const [only, more] = amounts(text);
    return only && !more ? only : null;
  });
  const [first] = parts;
  if (!first || parts.some((p) => p === null)) return null;
  const kind = parts.every((p) => p?.kind === first.kind) ? first.kind : "g", all = parts.map((p) => p && asKind(p, kind, w));
  if (all.some((p) => p === null)) return null;
  return { kind, n: all.reduce((sum, p) => sum + (p?.n ?? 0), 0), ...(kind === "pack" && parts.every((p) => p && "each" in p) ? { each: true as const } : {}), ...(cooked || all.some((p) => p?.cooked) ? { cooked: true as const } : {}) };
}
/** What the line needs from the shop: its own grams, else the amount in the note the app wrote. Null when neither says it: then one pack is bought. */
export function needOf(grams: number | null, note: string | null, aisle: Aisle, of?: { name: string; w: Weights }): Amount | null {
  if (grams !== null && grams > 0) return { kind: "g", n: grams };
  const said = saidAmount(note, of?.w);
  if (!said) return null;
  const { cooked, ...amount } = said;
  if (amount.kind !== "g" || !cooked) return amount;
  const share = shopShare(of?.name ?? "", aisle);
  return share ? { kind: "g", n: amount.n * share } : said;
}
