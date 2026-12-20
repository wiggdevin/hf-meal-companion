import type { RecipeSearch } from "@/lib/recipe-catalog/types";
import { parseOccasionPhrase } from "@/lib/meals/occasion-phrase";
import { NO_COOK_PATTERN as NO_COOK } from "@/lib/coach/no-cook-wish";

const MINIMAL_COOK = String.raw`\b(?:minimal|little|without\s+much)\s+cooking\b`;
const CUISINE_RE = /\b(italian|mexican|indian|thai|japanese|chinese|korean|french|greek|mediterranean|vietnamese)\b/i;
const TIME_RE = /\b(?:under|within|in|less than|at most)\s+(\d{1,3})\s*(?:minutes?|mins?)\b/i;

export function recipeSearchFromWish(wish: string, count = 3): { search: RecipeSearch; unsupportedExclusion: boolean } {
  const effort = new RegExp(NO_COOK, "i").test(wish) ? "none" as const
    : new RegExp(MINIMAL_COOK, "i").test(wish) ? "minimal" as const : undefined;
  const rest = wish.replace(new RegExp(NO_COOK, "gi"), " ").replace(new RegExp(MINIMAL_COOK, "gi"), " ");
  const unsupportedExclusion = /\b(?:without|excluding|exclude|leave out)\b/i.test(rest)
    || /\b(?:with\s+no|but\s+no|no)\s+(?!time\b|preference\b|preferences\b)[a-z][\w-]*(?:\s+[a-z][\w-]*)?\b/i.test(rest);
  const time = TIME_RE.exec(wish);
  const { occasion, rest: dish } = parseOccasionPhrase(rest);
  const cuisine = CUISINE_RE.exec(wish)?.[1]?.toLowerCase();
  const query = dish.replace(new RegExp(TIME_RE.source, "gi"), " ")
    .replace(/\b(?:can you|could you|would you|i can eat|i could eat|i want|that i can eat|that i could eat)\b/gi, " ")
    .replace(/\b(?:find|search|look|show|suggest|give|me|you|can|could|would|i|eat|want|like|a|an|some|recipe|recipes|for|please|amazing|good|great|tasty|ideas?|that|to)\b/gi, " ")
    .replace(new RegExp(CUISINE_RE.source, "gi"), " ")
    .replace(/[,:;]+/g, " ").replace(/\s+/g, " ").trim();
  return {
    search: {
      query, limit: Math.min(3, count),
      ...(time ? { maxMinutes: Number(time[1]) } : {}), ...(effort ? { effort } : {}),
      ...(cuisine ? { cuisine } : {}), ...(occasion ? { occasion } : {}),
    },
    unsupportedExclusion,
  };
}
