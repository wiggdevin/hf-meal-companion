/**
 * The store section a food sits in, for lists grouped the way a shop is walked (UI makeover W0,
 * Phase 20 1a spec D8). Shared by Foods, Shopping and the build flow. Runs on the phone.
 *
 * Rules, in order:
 *  0. the account's override for the line's normalized full name (`overrides`);
 *  1. the curated section table (`section-table.json`) by bundled id, else by exact food-db name;
 *  2. a household keyword in a typed line;
 *  3. a curated meal family (`mealFamily`) through `FAMILY_SECTION`;
 *  4. the stored role (carb → grains, fat → pantry, protein → other);
 *  5. other.
 *
 * Pure apart from one lazily built name index. The ids are stored values: rename labels only.
 */

import { dbFood, FOOD_DB } from "@/lib/food-db";
import { mealFamily } from "@/lib/meals/parts";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import sectionTable from "./section-table.json";

export type Aisle =
  | "produce" | "bakery" | "protein" | "dairy_eggs" | "grains" | "pantry"
  | "spices_condiments" | "snacks" | "drinks" | "frozen" | "household" | "other";

/** Every section in the fixed walking order lists show them, with its header label. */
export const AISLES: readonly { id: Aisle; label: string }[] = [
  { id: "produce", label: "Produce" },
  { id: "bakery", label: "Bread and bakery" },
  { id: "protein", label: "Meat and seafood" },
  { id: "dairy_eggs", label: "Dairy and eggs" },
  { id: "grains", label: "Grains, pasta and cereal" },
  { id: "pantry", label: "Pantry" },
  { id: "spices_condiments", label: "Spices and condiments" },
  { id: "snacks", label: "Snacks" },
  { id: "drinks", label: "Drinks" },
  { id: "frozen", label: "Frozen" },
  { id: "household", label: "Household (non-food)" },
  { id: "other", label: "Other" },
];

const LABELS = new Map(AISLES.map((row) => [row.id, row.label]));
const ORDER = new Map(AISLES.map((row, index) => [row.id, index]));

export function aisleLabel(aisle: Aisle): string {
  return LABELS.get(aisle) ?? "Other";
}

/** A section's place in `AISLES`, for sorting. */
export function aisleRank(aisle: Aisle): number {
  return ORDER.get(aisle) ?? AISLES.length;
}

/** The curated table: food-db id → section. Covers every food-db row (tests/foods/section-table.test.ts). */
export const SECTION_TABLE: Readonly<Record<string, Aisle>> = sectionTable as Record<string, Aisle>;

/** The section each curated meal family (lib/meals/data) is bought in. Covers every family. */
export const FAMILY_SECTION: Readonly<Record<string, Aisle>> = {
  eggs: "dairy_eggs",
  "greek yogurt": "dairy_eggs",
  "cottage cheese": "dairy_eggs",
  paneer: "dairy_eggs",
  "protein shake": "drinks",
  "smoked salmon": "protein",
  "breakfast sausage": "protein",
  poultry: "protein",
  salmon: "protein",
  tuna: "protein",
  "white fish": "protein",
  scallops: "protein",
  shrimp: "protein",
  crab: "protein",
  beef: "protein",
  pork: "protein",
  lamb: "protein",
  tofu: "produce",
  legumes: "pantry",
  dal: "pantry",
};

const ROLE_AISLE: Readonly<Record<string, Aisle>> = {
  protein: "other",
  carb: "grains",
  fat: "pantry",
};

/** Words that mark a hand-typed non-food line. */
const HOUSEHOLD =
  /\b(?:paper towels?|toilet paper|dish soap|detergent|foil|plastic wrap|trash bags?|sponges?|napkins?)\b/;

const normalName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");

let byName: Map<string, Aisle> | null = null;
function sectionByName(name: string): Aisle | undefined {
  if (!byName) {
    byName = new Map();
    // First row wins, so a name the database repeats keeps one answer.
    for (const row of FOOD_DB) {
      const key = normalName(row.name);
      const section = SECTION_TABLE[row.id];
      if (section && !byName.has(key)) byName.set(key, section);
    }
  }
  return byName.get(normalName(name));
}

export type AisleInput = { name: string; bundledId?: string | null; role?: string | null };

export function aisleOf(
  { name, bundledId, role }: AisleInput,
  overrides?: ReadonlyMap<string, Aisle>,
): Aisle {
  if (overrides && name.trim()) {
    const own = overrides.get(normalizedNameKey(name));
    if (own) return own;
  }
  const curated = (bundledId && dbFood(bundledId) ? SECTION_TABLE[bundledId] : undefined) ?? sectionByName(name);
  if (curated) return curated;
  if (HOUSEHOLD.test(normalName(name))) return "household";
  if (name.trim()) {
    const family = mealFamily(name);
    if (family && FAMILY_SECTION[family.key]) return FAMILY_SECTION[family.key];
  }
  if (role && ROLE_AISLE[role]) return ROLE_AISLE[role];
  return "other";
}

/**
 * Items grouped by aisle in `AISLES` order, each group keeping the items' own order; empty
 * aisles are left out. A store's walk order (Phase 20 2a) puts the sections it names first, in
 * its order, then every other section in `AISLES` order; with no order the result is the default
 * order, unchanged.
 */
export function groupByAisle<T>(items: readonly T[], aisleFor: (item: T) => Aisle,
  order?: readonly Aisle[] | null): { aisle: Aisle; label: string; items: T[] }[] {
  const groups = new Map<Aisle, T[]>();
  for (const item of items) {
    const aisle = aisleFor(item);
    const list = groups.get(aisle);
    if (list) list.push(item);
    else groups.set(aisle, [item]);
  }
  return walkSections(order).flatMap(({ id, label }) => {
    const list = groups.get(id);
    return list ? [{ aisle: id, label, items: list }] : [];
  });
}

/** `AISLES` with a store's named sections moved to the front, each once, unknown ids ignored. */
export function walkSections(order?: readonly Aisle[] | null): readonly { id: Aisle; label: string }[] {
  if (!order || order.length === 0) return AISLES;
  const named = [...new Set(order)].flatMap((id) => {
    const row = AISLES.find((aisle) => aisle.id === id);
    return row ? [row] : [];
  });
  return [...named, ...AISLES.filter((row) => !named.includes(row))];
}
