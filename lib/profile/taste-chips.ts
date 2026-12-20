/** Fixed Jev taste-chip question builder and validated chip extraction (threshold >= 0.8). */
import { noul, type NoulQuestion } from "@/lib/ai/jev-types";
import { baseFoodName } from "@/lib/foods/base-name";
import { CUISINE_LABELS, CUISINES, parseCuisines, type CuisineKey } from "@/lib/profile/cuisines";
import { parseTaste, SENSORY_TAGS, tasteDislike, type SensoryTag, type TasteDislike } from "@/lib/profile/taste";
import { normalizeTasteText, type TasteLocalReason } from "@/lib/profile/taste-safety";

export const TASTE_CHIP_THRESHOLD = 0.8;
export const TASTE_FAMILIES_MAX = 4;
export type TasteChip<K extends string = string> = { key: K; label: string; p: number };
export type TasteChips = {
  likes: TasteChip<`f:${string}`>[]; dislikes: TasteChip<TasteDislike>[]; cuisines: TasteChip<CuisineKey>[];
};
export type TasteLocalOffer = "rule_editor" | "plain_prefs";
export type TasteSuggestion =
  | { route: "local"; reason: TasteLocalReason; offer: TasteLocalOffer }
  | ({ route: "send"; jev: boolean } & TasteChips);
export const localOffer = (reason: TasteLocalReason): TasteLocalOffer =>
  reason === "unsure" ? "plain_prefs" : "rule_editor";
const splitQ = (s: string) => s.split("|");
export const SENSORY_TAG_TEXT: Readonly<Record<SensoryTag, { question: string; label: string }>> = Object.fromEntries(
  splitQ("soft:soft or mushy in texture:Soft or mushy textures|slimy:slimy in texture:Slimy textures|spicy_hot:spicy hot (chili heat):Spicy heat|strong_fish:strongly fishy in taste or smell:Strong fishy flavors|bitter:bitter:Bitter flavors|crunchy:crunchy:Crunchy textures|chewy:chewy:Chewy textures|pungent:pungent or strong-smelling:Pungent smells|sour:sour:Sour flavors|creamy:creamy:Creamy textures|gamey:gamey (a strong wild-meat taste):Gamey meats|organ_meat:organ meat, such as liver or kidney:Organ meats")
    .map((row) => { const [k, question, label] = row.split(":"); return [k, { question, label }]; }),
) as Record<SensoryTag, { question: string; label: string }>;
const CUISINE_HINTS: Partial<Record<CuisineKey, string>> = {
  american: "including Southern, soul food and barbecue", latin_american: "including Tex-Mex",
  mediterranean: "including Greek, Turkish, Lebanese and Persian", south_asian: "including Pakistani, Bangladeshi and Sri Lankan",
  southeast_asian: "including Thai, Vietnamese, Filipino and Indonesian", caribbean: "including Jamaican, Cuban and Puerto Rican",
};
const yesNo = (yes: string, no: string) => ({ yes, no });
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
export const chipFamily = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= 80 && tasteDislike(`f:${value}`) !== null ? value : null;
export function tasteQuestions(families: readonly string[]): Record<string, NoulQuestion> {
  if (families.length > TASTE_FAMILIES_MAX || families.some((f) => chipFamily(f) === null)) {
    throw new Error("taste questions take at most four canonical family names");
  }
  const questions: Record<string, NoulQuestion> = {};
  families.forEach((family, i) => {
    questions[`like_${i}`] = noul(
      `Does state.text say the person likes, loves or enjoys eating state.foods[${i}] ("${family}")?`,
      yesNo("The text states a liking for this food.", "The text states no liking for it, or a dislike."),
    );
    questions[`dislike_${i}`] = noul(
      `Does state.text say the person dislikes, hates or cannot stand eating state.foods[${i}] ("${family}")?`,
      yesNo("The text states a dislike of this food.", "The text states no dislike of it, or a liking."),
    );
  });
  SENSORY_TAGS.forEach((tag, i) => {
    questions[`tag_${i}`] = noul(
      `Does state.text say the person dislikes food that is ${SENSORY_TAG_TEXT[tag].question}?`,
      yesNo("The text states a dislike of food with this quality.", "The text states no dislike of this quality, or a liking for it."),
    );
  });
  CUISINES.forEach((cuisine, i) => {
    const hint = CUISINE_HINTS[cuisine];
    questions[`cuisine_${i}`] = noul(
      `Does state.text say the person likes, enjoys or grew up eating ${CUISINE_LABELS[cuisine]} food${hint ? ` (${hint})` : ""}?`,
      yesNo("The text states a liking for, or a background in, this cuisine.", "The text says nothing about this cuisine, or states a dislike of it."),
    );
  });
  return questions;
}

function phrasesOf(family: string): string[] {
  const inner = /\(([^)]+)\)/.exec(family)?.[1];
  const bases = [family.replace(/\s*\([^)]*\)\s*/g, " ").trim(), ...(inner ? [inner.trim()] : [])]
    .flatMap((p) => p.split(/\s*\/\s*/)).filter((p) => p.length > 1);
  return [...new Set(bases.flatMap((p) => {
    const forms = [p];
    if (/ies$/.test(p)) forms.push(p.replace(/ies$/, "y"));
    else if (/(o|ch|sh|s|x)es$/.test(p)) forms.push(p.replace(/es$/, ""));
    else if (/s$/.test(p)) forms.push(p.slice(0, -1));
    else if (/y$/.test(p)) forms.push(`${p.slice(0, -1)}ies`);
    else if (/(o|ch|sh|x)$/.test(p)) forms.push(`${p}es`, `${p}s`);
    else forms.push(`${p}s`);
    return forms;
  }))];
}

export function matchFamilies(text: string, families: readonly string[]): string[] {
  const norm = normalizeTasteText(text);
  const hits: { family: string; start: number; end: number }[] = [];
  for (const family of families) {
    if (chipFamily(family) === null) continue;
    for (const phrase of phrasesOf(family)) {
      const found = new RegExp(`(?<![a-z])${escape(phrase)}(?![a-z])`).exec(norm);
      if (found) hits.push({ family, start: found.index, end: found.index + phrase.length });
    }
  }
  hits.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const kept: typeof hits = [];
  for (const hit of hits) {
    if (!kept.some((k) => k.family === hit.family || (hit.start < k.end && k.start < hit.end))) kept.push(hit);
  }
  return kept.sort((a, b) => a.start - b.start).slice(0, TASTE_FAMILIES_MAX).map((h) => h.family);
}
type NoulAnswers = Readonly<Record<string, { noul: number } | undefined>>;
const byP = <T extends { p: number }>(a: T, b: T) => b.p - a.p;
export function tasteChipsFromAnswers(families: readonly string[], answers: NoulAnswers): TasteChips {
  const p = (id: string) => {
    const v = answers[id]?.noul;
    return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1 ? v : 0;
  };
  const likes: TasteChips["likes"] = [];
  const dislikes: TasteChips["dislikes"] = [];
  families.slice(0, TASTE_FAMILIES_MAX).forEach((raw, i) => {
    const family = chipFamily(raw);
    if (family === null || baseFoodName(family) !== family) return;
    const [like, dislike] = [p(`like_${i}`), p(`dislike_${i}`)];
    if (like >= TASTE_CHIP_THRESHOLD && dislike >= TASTE_CHIP_THRESHOLD) return;
    if (like >= TASTE_CHIP_THRESHOLD) likes.push({ key: `f:${family}`, label: family, p: like });
    if (dislike >= TASTE_CHIP_THRESHOLD) dislikes.push({ key: `f:${family}` as TasteDislike, label: family, p: dislike });
  });
  SENSORY_TAGS.forEach((tag, i) => {
    const value = p(`tag_${i}`);
    if (value >= TASTE_CHIP_THRESHOLD) dislikes.push({ key: `t:${tag}`, label: SENSORY_TAG_TEXT[tag].label, p: value });
  });
  const cuisines = CUISINES.flatMap((cuisine, i): TasteChip<CuisineKey>[] => {
    const value = p(`cuisine_${i}`);
    return value >= TASTE_CHIP_THRESHOLD ? [{ key: cuisine, label: CUISINE_LABELS[cuisine], p: value }] : [];
  }).sort(byP).slice(0, 6);
  return {
    likes: likes.sort(byP),
    dislikes: parseTaste({ dislikes: dislikes.map((c) => c.key) }) ? dislikes.sort(byP) : [],
    cuisines: parseCuisines(cuisines.map((c) => c.key)) ? cuisines : [],
  };
}
