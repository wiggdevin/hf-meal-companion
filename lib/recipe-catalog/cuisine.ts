// Fold cuisine labels to their family ("Italian-inspired" -> "italian") without inventing synonyms.
export function normalizeCuisineFamily(value: string): string {
  return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+inspired$/, "");
}

/** SQL `ilike` pattern: only letters/digits survive normalization, so callers cannot inject wildcards. */
export function cuisineSearchPattern(value: string): string {
  const family = normalizeCuisineFamily(value);
  return family ? `%${family.split(" ").join("%")}%` : "%";
}
