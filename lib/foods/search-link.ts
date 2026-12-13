/**
 * The `/foods?search=rice` link (the chat's "Search all foods"). The words come from an address, so
 * they are cleaned to what the food search takes (`app/api/foods/search`: 1 to 120 characters) and
 * only ever become the text of its search field.
 */
export const FOOD_SEARCH_PARAM = "search";
const MAX_FOOD_SEARCH = 120;

/** The food words an address asks for, or null when it asks for none. */
export function foodSearchIn(search: string): string | null {
  const words = (new URLSearchParams(search).get(FOOD_SEARCH_PARAM) ?? "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
  return [...words].slice(0, MAX_FOOD_SEARCH).join("").trim() || null;
}

/** The same query string without the food search, `?` included when anything is left. */
export function withoutFoodSearch(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(FOOD_SEARCH_PARAM);
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}
