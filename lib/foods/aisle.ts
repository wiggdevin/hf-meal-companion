/** Grocery aisle classification: overrides → curated table → household → meal family → role → other. */
import { dbFood, FOOD_DB } from "@/lib/food-db";
import { mealFamily } from "@/lib/meals/parts";
import { normalizedNameKey } from "@/lib/shopping/name-key";
import sectionTable from "./section-table.json";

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
export const SECTION_TABLE: Readonly<Record<string, Aisle>> = sectionTable as Record<string, Aisle>;
export const FAMILY_SECTION: Readonly<Record<string, Aisle>> = {
  eggs: "dairy_eggs", "greek yogurt": "dairy_eggs", "cottage cheese": "dairy_eggs", paneer: "dairy_eggs", "protein shake": "drinks",
  "smoked salmon": "protein", "breakfast sausage": "protein", poultry: "protein", salmon: "protein", tuna: "protein", "white fish": "protein",
  scallops: "protein", shrimp: "protein", crab: "protein", beef: "protein", pork: "protein", lamb: "protein", tofu: "produce", legumes: "pantry", dal: "pantry",
};
const ROLE_AISLE: Readonly<Record<string, Aisle>> = { protein: "other", carb: "grains", fat: "pantry" };
const HOUSEHOLD = /\b(?:paper towels?|toilet paper|dish soap|detergent|foil|plastic wrap|trash bags?|sponges?|napkins?)\b/;
const normalName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
let byName: Map<string, Aisle> | null = null;
const sectionByName = (name: string) => {
  if (!byName) {
    byName = new Map();
    for (const row of FOOD_DB) { const k = normalName(row.name), s = SECTION_TABLE[row.id]; if (s && !byName.has(k)) byName.set(k, s); }
  }
  return byName.get(normalName(name));
};
export function aisleOf({ name, bundledId, role }: AisleInput, overrides?: ReadonlyMap<string, Aisle>): Aisle {
  if (overrides && name.trim()) { const own = overrides.get(normalizedNameKey(name)); if (own) return own; }
  const curated = (bundledId && dbFood(bundledId) ? SECTION_TABLE[bundledId] : undefined) ?? sectionByName(name);
  if (curated) return curated;
  if (HOUSEHOLD.test(normalName(name))) return "household";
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
