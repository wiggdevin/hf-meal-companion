/** Grocery aisle classification: overrides → curated table → household → meal family → role → other. */
import { dbFood, FOOD_DB } from "@/lib/food-db";
import { baseFoodName, foldPlural } from "@/lib/foods/base-name";
import { mealFamily } from "@/lib/meals/parts";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import { SECTION_RUNS } from "./section-runs.generated";

export type Aisle = "produce" | "bakery" | "protein" | "dairy_eggs" | "grains" | "pantry" | "spices_condiments" | "snacks" | "drinks" | "frozen" | "household" | "other";
export type AisleInput = { name: string; bundledId?: string | null; role?: string | null };
export const AISLES: readonly { id: Aisle; label: string }[] = [
  { id: "produce", label: "Produce" }, { id: "bakery", label: "Bread and bakery" }, { id: "protein", label: "Meat and seafood" },
  { id: "dairy_eggs", label: "Dairy and eggs" }, { id: "grains", label: "Grains, pasta and cereal" }, { id: "pantry", label: "Pantry" },
  { id: "spices_condiments", label: "Spices and condiments" }, { id: "snacks", label: "Snacks" }, { id: "drinks", label: "Drinks" },
  { id: "frozen", label: "Frozen" }, { id: "household", label: "Household (non-food)" }, { id: "other", label: "Other" },
];
const LABELS = new Map(AISLES.map((r) => [r.id, r.label])), ORDER = new Map(AISLES.map((r, i) => [r.id, i]));
export const aisleLabel = (aisle: Aisle) => LABELS.get(aisle) ?? "Other";
export const aisleRank = (aisle: Aisle) => ORDER.get(aisle) ?? AISLES.length;
const sections = SECTION_RUNS.split(";").flatMap((run) => { const [aisle, foods] = run.split(" "); return Array<Aisle>(Number(foods)).fill(aisle as Aisle); });
export const SECTION_TABLE: Readonly<Record<string, Aisle>> = Object.fromEntries(FOOD_DB.map((food, i) => [food.id, sections[i]]));
export const FAMILY_SECTION: Readonly<Record<string, Aisle>> = {
  eggs: "dairy_eggs", "greek yogurt": "dairy_eggs", "cottage cheese": "dairy_eggs", paneer: "dairy_eggs", "protein shake": "drinks",
  "smoked salmon": "protein", "breakfast sausage": "protein", poultry: "protein", salmon: "protein", tuna: "protein", "white fish": "protein",
  scallops: "protein", shrimp: "protein", crab: "protein", beef: "protein", pork: "protein", lamb: "protein", tofu: "produce", legumes: "pantry", dal: "pantry",
};
const ROLE_AISLE: Readonly<Record<string, Aisle>> = { protein: "other", carb: "grains", fat: "pantry" };
const HOUSEHOLD = new RegExp(`\\b(?:${[
  "paper (?:towels?|plates?|cups?)|toilet paper|(?:face |facial )?tissues?|napkins?|(?:tin |aluminum )?foil|plastic (?:wrap|cups?|forks?|bags?|cutlery)|cling film|parchment paper|wax paper|straws|toothpicks|coffee filters?",
  "(?:trash|garbage|freezer|storage|sandwich|snack|zip ?lock) bags?|ziplocs?|dish(?:washer)? (?:soap|tabs?|pods?|detergent)|(?:hand |laundry |bar )?soap|laundry (?:pods?|sheets?)|dryer sheets?|fabric softener|detergent|bleach|(?:glass |oven |toilet |all[- ]purpose )?cleaner",
  "sponges?(?! cakes?)|batter(?:y|ies)|light bulbs?|candles?|matches|kleenex|lysol|windex|febreze|air freshener|shampoo|conditioner|body wash|lotion|sunscreen|razors?|shaving cream|mouthwash|(?:dental )?floss(?!ing)|toothpaste|tooth ?brush(?:es)?|deodorant",
  "tampons?|(?:sanitary |maxi )pads?|cotton (?:balls?|swabs?)|q-?tips?|band-?aids?|diapers?|(?:baby |disinfecting |wet )?wipes|tylenol|advil|ibuprofen|aspirin|(?:cat|dog|pet) (?:food|litter|treats?)|(?:cat|kitty) litter",
].join("|")})\\b`);
/** Paper towels, soap, cat food: on the list, and nothing to eat. */
export const isHousehold = (name: string): boolean => HOUSEHOLD.test(normalName(name));
/** The whole name is the household item: "razor clams" and "salmon in foil" only mention one. */
export const isOnlyHousehold = (name: string): boolean => HOUSEHOLD.exec(normalName(name))?.[0] === normalName(name);
const normalName = (name: string) => name.trim().toLowerCase().replace(/[’']/g, "").replace(/\s+/g, " ");
/** "Bananas", "Sweet potatoes": the plain food behind a name, so a shopper's word finds the table's row. */
const plainName = (name: string) => foldPlural(baseFoodName(name));
let byName: Map<string, Aisle> | null = null, byPlain: Map<string, Aisle | null> | null = null;
const sectionByName = (name: string): Aisle | undefined => {
  if (!byName || !byPlain) {
    byName = new Map(); byPlain = new Map();
    for (const row of FOOD_DB) {
      const k = normalName(row.name), p = plainName(row.name), s = SECTION_TABLE[row.id];
      if (!s) continue;
      if (!byName.has(k)) byName.set(k, s);
      // Tuna is fresh and canned: a plain name two sections share names neither.
      byPlain.set(p, byPlain.has(p) && byPlain.get(p) !== s ? null : s);
    }
  }
  // Frozen peas are not next to the fresh ones.
  return byName.get(normalName(name)) ?? (/\bfrozen\b/i.test(name) ? undefined : byPlain.get(plainName(name)) ?? undefined);
};
export function aisleOf({ name, bundledId, role }: AisleInput, overrides?: ReadonlyMap<string, Aisle>): Aisle {
  if (overrides && name.trim()) { const own = overrides.get(normalizedNameKey(name)); if (own) return own; }
  const curated = (bundledId && dbFood(bundledId) ? SECTION_TABLE[bundledId] : undefined) ?? sectionByName(name);
  if (curated) return curated;
  if (isHousehold(name)) return "household";
  const family = name.trim() ? mealFamily(name) : null;
  return (family && FAMILY_SECTION[family.key]) || (role && ROLE_AISLE[role]) || "other";
}
export function walkSections(order?: readonly Aisle[] | null): readonly { id: Aisle; label: string }[] {
  if (!order?.length) return AISLES;
  const named = [...new Set(order)].flatMap((id) => { const r = AISLES.find((a) => a.id === id); return r ? [r] : []; });
  return [...named, ...AISLES.filter((r) => !named.includes(r))];
}
export function groupByAisle<T>(items: readonly T[], aisleFor: (item: T) => Aisle, order?: readonly Aisle[] | null) {
  const groups = new Map<Aisle, T[]>();
  for (const item of items) { const a = aisleFor(item); groups.set(a, [...(groups.get(a) ?? []), item]); }
  return walkSections(order).flatMap(({ id, label }) => { const list = groups.get(id); return list ? [{ aisle: id, label, items: list }] : []; });
}
