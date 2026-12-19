/** Versioned food universe manifest and canonical SHA-256 content hash. */
import { dbFood } from "@/lib/food-db";
import { sha256Hex } from "@/lib/foods/sha256";
import { BASE_SEEDS } from "@/lib/foods/universe/data/base";
import { PACKS } from "@/lib/foods/universe/data/packs";
import { STAPLE_SEEDS } from "@/lib/foods/universe/data/staples";
import type { UniverseSeed } from "@/lib/foods/universe/seed";
import { CUISINES, TIERS, type CuisineKey, type Tier } from "@/lib/foods/universe/vocabulary";

export const UNIVERSE_VERSION = "1.0.0";
export const UNIVERSE_HASH = "15505315ca8a18e75f37ab751f8475b0ee4f2aed0f7b5e6cfcd7a158e2b95be3";
export type UniverseLayer = "base" | "pack";
export type UniverseEntry = UniverseSeed & { layer: UniverseLayer; tiers: Readonly<Partial<Record<CuisineKey, Tier>>> };

function tiersOf(id: string): Partial<Record<CuisineKey, Tier>> {
  const tiers: Partial<Record<CuisineKey, Tier>> = {};
  for (const cuisine of CUISINES) {
    const tier = TIERS.find((name) => PACKS[cuisine][name].includes(id));
    if (tier) tiers[cuisine] = tier;
  }
  return tiers;
}

export const UNIVERSE: readonly UniverseEntry[] = [
  ...BASE_SEEDS.map((item) => ({ ...item, layer: "base" as const, tiers: tiersOf(item.id) })),
  ...STAPLE_SEEDS.map((item) => ({ ...item, layer: "pack" as const, tiers: tiersOf(item.id) })),
];

const BY_ID = new Map(UNIVERSE.map((entry) => [entry.id, entry]));
export const universeEntry = (id: string): UniverseEntry | undefined => BY_ID.get(id);
export const cuisineEntries = (cuisine: CuisineKey): UniverseEntry[] =>
  UNIVERSE.filter((entry) => entry.layer === "base" || entry.tiers[cuisine] !== undefined);

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

export const universeContent = (): string => canonical(UNIVERSE.map((entry) => {
  const food = dbFood(entry.id);
  return { ...entry, food: food ? { name: food.name, sr: food.sr, fdcId: food.fdcId, srCategory: food.srCategory, per100g: food.per100g } : null };
}));
export const universeContentHash = (): string => sha256Hex(universeContent());
