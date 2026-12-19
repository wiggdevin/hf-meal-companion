import type { FoodPreferenceStrength } from "@/lib/policy/profiles/food-preference-rule";

export type FoodPreferenceCandidate = { foodName: string; strength: FoodPreferenceStrength };
const NAME = "([a-z][a-z '-]*)";
const AVOID_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\bi\\s+(?:can'?t|cannot|can not)\\s+stand\\s+${NAME}`, "i"),
  new RegExp(`\\bi\\s+don'?t\\s+like\\s+${NAME}`, "i"),
  new RegExp(`\\bi\\s+(?:really\\s+)?hate\\s+${NAME}`, "i"),
  new RegExp(`\\bi\\s+(?:really\\s+)?dislike\\s+${NAME}`, "i"),
];
const PREFER_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\bi\\s+(?:really\\s+)?love\\s+${NAME}`, "i"),
  new RegExp(`\\bi\\s+(?:really\\s+)?like\\s+${NAME}`, "i"),
];
const CLAUSE_BREAK = /[,.!?;]| but | and | though | because | when | while | for /i;

function firstMatch(text: string, patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    const found = pattern.exec(text);
    if (!found) continue;
    const cut = found[1].search(CLAUSE_BREAK);
    const phrase = (cut === -1 ? found[1] : found[1].slice(0, cut)).trim().replace(/\s+/g, " ").slice(0, 40).trim();
    if (phrase.length >= 2) return phrase;
  }
  return null;
}

export function detectFoodPreference(text: string): FoodPreferenceCandidate | null {
  const avoided = firstMatch(text, AVOID_PATTERNS);
  if (avoided) return { foodName: avoided, strength: "avoid" };
  const preferred = firstMatch(text, PREFER_PATTERNS);
  return preferred ? { foodName: preferred, strength: "prefer" } : null;
}
