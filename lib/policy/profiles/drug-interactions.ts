/** Drug- and formulation-specific MAOI and bisphosphonate rules (unknown drug stays unverified). */
import type { ProfileInstance } from "@/lib/policy/profiles/types";

export type DrugFinding = { outcome: "unknown" | "present" | "absent"; text: string };
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (text: string, word: string) =>
  new RegExp(`(^|[^a-z])${escape(word.toLowerCase())}([^a-z]|$)`).test(text.toLowerCase());
export const MAOI_DRUGS = ["phenelzine", "tranylcypromine"] as const;
export type MaoiDrug = (typeof MAOI_DRUGS)[number];
export const MAOI_TYRAMINE_LISTS: Record<MaoiDrug, { keywords: readonly string[]; citation: string }> = {
  phenelzine: {
    citation: "dailymed_phenelzine",
    keywords: ["aged cheese", "cheese", "pickled herring", "beer", "wine", "liver", "yeast extract", "dry sausage", "fava pod", "fava pods", "yogurt"],
  },
  tranylcypromine: {
    citation: "maoi_2012",
    keywords: ["aged cheese", "cheese", "cured meat", "pepperoni", "salami", "tap beer", "red wine", "sauerkraut", "soy sauce", "tofu", "fermented soy", "fava pod", "fava pods"],
  },
};
const MAOI_ALCOHOL_KEYWORDS = ["beer", "wine", "spirits", "liqueur", "alcohol"];
export function maoiTyramineFinding(drug: string, ingredientsText: string | null): DrugFinding {
  const list = Object.hasOwn(MAOI_TYRAMINE_LISTS, drug) ? MAOI_TYRAMINE_LISTS[drug as MaoiDrug] : undefined;
  if (!list) return { outcome: "unknown", text: "Unknown MAOI — check with your pharmacist" };
  if (!ingredientsText || ingredientsText.trim() === "") return { outcome: "unknown", text: "Check with your pharmacist" };
  const present = [...list.keywords, ...MAOI_ALCOHOL_KEYWORDS].some((w) => hasWord(ingredientsText, w));
  return present
    ? { outcome: "present", text: "Contains a tyramine-restricted ingredient for this MAOI" }
    : { outcome: "unknown", text: "Check with your pharmacist" };
}
export const BISPHOSPHONATE_FORMULATIONS = [
  "alendronate_tablet", "risedronate_immediate_release", "risedronate_delayed_release_atelvia", "ibandronate_oral",
] as const;
export type BisphosphonateFormulation = (typeof BISPHOSPHONATE_FORMULATIONS)[number];
export type BisphosphonateTiming = { instructions: string; separateFrom: readonly string[]; citation: string };
export const BISPHOSPHONATE_TIMING: Record<BisphosphonateFormulation, BisphosphonateTiming> = {
  alendronate_tablet: {
    citation: "ml_alendronate", separateFrom: [],
    instructions: "First thing in the morning, with 6-8 oz plain water. Nothing else to eat, drink, or take for at least 30 minutes. Stay upright until after your first food.",
  },
  risedronate_immediate_release: {
    citation: "ml_alendronate", separateFrom: [],
    instructions: "At least 30 minutes before your first food or drink of the day, with 6-8 oz plain water. Stay upright for 30 minutes.",
  },
  risedronate_delayed_release_atelvia: {
    citation: "fda_atelvia_label", separateFrom: ["calcium", "antacids", "iron"],
    instructions: "Immediately after breakfast, with at least 4 oz plain water. Swallow whole while upright, and do not lie down for 30 minutes. Take calcium, antacids and iron supplements at a different time from this dose — they can block how much you absorb.",
  },
  ibandronate_oral: {
    citation: "fda_boniva_label", separateFrom: [],
    instructions: "60 minutes before food, drink, or any other medicine, with plain water. Stay upright for 60 minutes.",
  },
};
export type BisphosphonateCard =
  | { known: true; formulation: BisphosphonateFormulation; timing: BisphosphonateTiming }
  | { known: false; text: "No timing advice until the exact product is known" };

export function bisphosphonateCard(formulation: string): BisphosphonateCard {
  const timing = Object.hasOwn(BISPHOSPHONATE_TIMING, formulation)
    ? BISPHOSPHONATE_TIMING[formulation as BisphosphonateFormulation] : undefined;
  return timing
    ? { known: true, formulation: formulation as BisphosphonateFormulation, timing }
    : { known: false, text: "No timing advice until the exact product is known" };
}
export const medicationTimingCard = (instance: ProfileInstance): BisphosphonateCard | null =>
  instance.profileId === "bisphosphonate" ? bisphosphonateCard(instance.drug ?? "") : null;
export const medicationFoodFinding = (instance: ProfileInstance, ingredientsText: string | null): DrugFinding | null =>
  instance.profileId === "maoi" ? maoiTyramineFinding(instance.drug ?? "", ingredientsText) : null;
