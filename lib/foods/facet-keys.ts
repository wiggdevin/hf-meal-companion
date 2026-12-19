import { sha256Hex } from "@/lib/foods/sha256";

export type FacetFoodIdentity =
  | { kind: "catalog_revision"; id: string | number | bigint }
  | { kind: "user_food"; id: string; rev: number };
export type FacetFoodInput = {
  name: string; brand?: string | null; description?: string | null;
  preparation?: string | null; ingredientsText?: string | null;
};
export type WarmFoodIdentity = {
  identity: FacetFoodIdentity; name: string; brand?: string | null;
  ingredientsText?: string | null; category?: string | null; serving?: string | null;
};

const canonicalText = (value: string | null | undefined): string | null =>
  value?.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase() || null;

export const warmFoodHashInput = (food: WarmFoodIdentity): FacetFoodInput => ({
  name: food.name, brand: food.brand, description: food.category,
  preparation: food.serving, ingredientsText: food.ingredientsText,
});

export const foodKey = (food: FacetFoodIdentity): string =>
  food.kind === "catalog_revision" ? `catalog_revision:${food.id}` : `user_food:${food.id}:${food.rev}`;

export const canonicalFacetPayload = (food: FacetFoodInput): string => JSON.stringify({
  name: canonicalText(food.name) ?? "",
  brand: canonicalText(food.brand),
  description: canonicalText(food.description),
  preparation: canonicalText(food.preparation),
  ingredientsText: canonicalText(food.ingredientsText),
});

export const inputHash = (food: FacetFoodInput): string => `\\x${sha256Hex(canonicalFacetPayload(food))}`;

export const warmFoodCacheKey = (food: WarmFoodIdentity) => ({
  foodKey: foodKey(food.identity), inputHash: inputHash(warmFoodHashInput(food)),
});

/** Normalize PostgreSQL bytea hex (`\\x...`) or 32-byte base64 hash text to lowercase `\\x` hex. */
export function normalizeInputHash(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/^\\x[0-9a-f]{64}$/i.test(value)) return value.toLowerCase();
  if (!/^[A-Za-z0-9+/]{43}=?$/.test(value)) return null;
  const padded = value.endsWith("=") ? value : `${value}=`;
  let binary: string;
  try { binary = atob(padded); } catch { return null; }
  if (binary.length !== 32 || btoa(binary) !== padded) return null;
  return `\\x${Array.from(binary, (ch) => ch.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`;
}
