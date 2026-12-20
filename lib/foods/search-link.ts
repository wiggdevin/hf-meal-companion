export const FOOD_SEARCH_PARAM = "search";
const MAX_FOOD_SEARCH = 120;

export function foodSearchIn(search: string): string | null {
  const words = (new URLSearchParams(search).get(FOOD_SEARCH_PARAM) ?? "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return [...words].slice(0, MAX_FOOD_SEARCH).join("").trim() || null;
}

export function withoutFoodSearch(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(FOOD_SEARCH_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
