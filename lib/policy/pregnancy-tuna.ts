/** Pregnancy mercury check: unspecified tuna stays unverified unless species sits beside tuna in the same field. */
import type { AllergenFinding } from "@/lib/policy/allergens";

const PREGNANCY = /\bpregnan(?:t|cy)\b|\bexpecting\b/i;
const SPECIES_WORDS = ["skipjack", "light", "chunk light", "yellowfin", "ahi", "tongol", "albacore", "white", "bigeye", "bluefin"];
const namesTuna = (text: string) => /(^|[^a-z])tuna([^a-z]|$)/i.test(text);
const escapeWord = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "White" and "light" after tuna may describe the next food ("tuna white bean salad"), so the phrase must end there. */
const DESCRIPTIVE = new Set(["white", "light", "chunk light"]);
const PHRASE_END = "\\s*($|[^\\sa-z]|(in|canned|meat)([^a-z]|$))";
const namesSpecies = (text: string, word: string) => {
  const w = escapeWord(word);
  const end = DESCRIPTIVE.has(word) ? PHRASE_END : "([^a-z]|$)";
  return new RegExp(`(^|[^a-z])${w}\\s+tuna([^a-z]|$)|(^|[^a-z])tuna\\s+${w}${end}`, "i").test(text.replace(/egg whites?/gi, "egg"));
};
export const isPregnant = (conditions: readonly string[] | undefined, profileIds?: readonly string[] | null): boolean =>
  (profileIds ?? []).includes("pregnancy") || (conditions ?? []).some((c) => PREGNANCY.test(c));
export function namesUnspecifiedTuna(
  text: string | null | undefined, tags?: readonly string[] | null, name?: string | null,
): boolean {
  const lower = (text ?? "").toLowerCase();
  const nameLower = (name ?? "").toLowerCase();
  const tagged = (tags ?? []).some((t) => t.toLowerCase().trim() === "tuna");
  if (!tagged && !namesTuna(lower) && !namesTuna(nameLower)) return false;
  return !SPECIES_WORDS.some((w) => namesSpecies(lower, w) || namesSpecies(nameLower, w));
}

export function pregnancyTunaFinding(input: {
  conditions: readonly string[] | undefined; profileIds?: readonly string[] | null;
  ingredientsText: string | null | undefined; tags?: readonly string[] | null; foodName?: string | null;
}): AllergenFinding | null {
  if (!isPregnant(input.conditions, input.profileIds) || !namesUnspecifiedTuna(input.ingredientsText, input.tags, input.foodName)) {
    return null;
  }
  return {
    allergen: "tuna_mercury", outcome: "unknown", checkable: false,
    text: "Unspecified tuna — mercury varies by species. Check the label for the kind, or ask your clinician about mercury limits during pregnancy.",
  };
}
