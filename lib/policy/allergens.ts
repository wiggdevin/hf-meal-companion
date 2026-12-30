/** Pure deterministic allergen evidence and finding logic (no Jev input). */
import { isCompleteLabelStatement } from "@/lib/policy/label-completeness";
import { classifyWholeFood, clearanceNameOf } from "@/lib/policy/whole-foods";
import { HELD_ALLERGEN_TEXT, isDeterministicListed } from "@/lib/policy/allergen-holds";
import { provenDifferentFood } from "@/lib/policy/food-identity";
import { ALLERGEN_RULES, EVIDENCE_KEYS, allergenKey, allergenRule, isBuiltInAllergen } from "@/lib/policy/allergen-rules";

export { ALLERGEN_RULES, EVIDENCE_KEYS, allergenKey, allergenRule };
export type AllergenLevel = "listed" | "not_listed" | "no_evidence";
export type StoredAllergenEvidence = { level: AllergenLevel; labelComplete: boolean; held?: true };
export type AllergenFinding = { allergen: string; outcome: "present" | "absent" | "unknown"; text: string; checkable: boolean };
export const CROSS_CONTACT_NOTE = "Labels do not have to warn about cross-contact, so check with the maker if that matters to you.";
const USDA_COCONUT_HEAD = /^\s*nuts,\s*(?=coconut (?:meat|milk|cream|water)\b)/i;
const nameForScan = (name: string | null | undefined) => (typeof name === "string" ? name.replace(USDA_COCONUT_HEAD, "") : name);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A plant milk starts a word: "oat milk" is not dairy, "goat milk" is. "Nut butter" also counts inside "hazelnut butter". */
const withoutPhrase = (text: string, phrase: string): string => phrase.endsWith(" milk")
  ? text.replace(new RegExp(`(^|[^a-z])${escape(phrase)}`, "g"), "$1 ") : text.replaceAll(phrase, " ");
export function textNames(name: string, text: string | null | undefined): boolean {
  if (!text || text.trim() === "") return false;
  const rule = allergenRule(name);
  const lower = (rule.exclusions ?? []).reduce(withoutPhrase, text.toLowerCase());
  return rule.keywords.some((w) => new RegExp(`(^|[^a-z])${escape(w)}([^a-z]|$)`).test(lower));
}
export const namedAllergenHints = (text: string | null | undefined, extraKeys: readonly string[] = []): string[] =>
  [...new Set([...EVIDENCE_KEYS, ...extraKeys.map(allergenKey)])].filter((k) => textNames(k, text));
const CRUSTACEAN_CLASS_TAGS = new Set(["crustacean", "crustaceans", "shellfish"]);
/** A tag of several words that says it is not the food it names: "plant-based-milk", "milk-substitutes". */
const TAG_STAND_IN = /\b(?:vegan|plant based|imitation|substitutes?|alternatives?)\b/;
/** Such words deny an animal food only: "vegan-peanut-butter" is still peanut. */
const isAnimalKey = (key: string): boolean => /^(?:chicken|turkey|duck|beef|pork|lamb|meat|bacon|ham|sausages?)$/.test(key)
  || ["dairy", "egg", "fish", "shellfish", "crustacean"].some((group) => textNames(group, key));
/** What such a tag denies, "non dairy", "milk free", and a first word that only describes: "oyster mushrooms", "butter beans". */
const TAG_NOT_THERE = /\b(?:non|no|without|free from|free of) \w+|\b\w+ free\b|\b(?:oyster(?= (?:mushroom|cracker))|butter(?= (?:bean|lettuce|squash))|cream(?= soda)|crab(?= apple)|egg(?= plant))/g;
/** A denial or a plant source speaks for the whole tag of its own group: "dairy-free-cheese", "nut-milks". */
const TAG_NOT_THIS_GROUP: Readonly<Record<string, RegExp>> = {
  dairy: /\b(?:dairy|milk) free\b|\b(?:non|no|without|free from|free of) (?:dairy|milk)\b|\b(?:plant|nut|sunflower) (?:milks?|butter)\b/,
  egg: /\beggs? free\b|\b(?:non|no|without|free from|free of) eggs?\b/,
};
/** A compound tag, "cheddar-cheese", counts as a food's name would. */
const compoundNames = (words: string, key: string): boolean =>
  words.includes(" ") && !(TAG_STAND_IN.test(words) && isAnimalKey(key)) && !TAG_NOT_THIS_GROUP[key]?.test(words)
  && textNames(key, words.replace(TAG_NOT_THERE, " "));
/** A tag may name the group, one food in it, "en:cheddar", or a compound of one: "oyster-mushrooms" and "dairy-free" name neither. */
const tagCovers = (tag: string, key: string): boolean => {
  const bare = tag.toLowerCase().trim().replace(/^[a-z]{2}:/, ""), words = bare.replace(/[-_]/g, " ");
  return allergenKey(tag) === key || (key === "crustacean" && CRUSTACEAN_CLASS_TAGS.has(bare))
    || [bare, words].some((name) => allergenKey(name) === key || allergenRule(key).keywords.includes(name)) || compoundNames(words, key);
};
const OTHER_GRAIN = "(?:barley|rye|oats?|malt)", NOT_JOINED = "(?!(?:and|or|with)\\b)", DENIED = "(?:(?!contain|with\\b|may\\b|but\\b)[a-z, ])";
/** Gluten that a label says is absent, or ties to a grain other than wheat: "no gluten", "corn gluten", "rye flour (gluten)", "gluten (oats, barley)". */
const EXPLAINED_GLUTEN = [
  /\bno\sgluten\b/g, /\bno(?: (?!contain)[a-z]+)+ or gluten\b/g,
  new RegExp(`(?<=^|[.;!(]\\s?|\\n)(?:contains:? )?no ${DENIED}* (?:or|nor|and) ${DENIED}+(?=[.;!)\\n]|$)`, "g"), // a whole sentence: "no egg, gluten or soy"
  /(?<=(?:^|[,.;:(\n]|\b(?:and|or|contains))\s?)(?:barley|rye|oat|corn|maize|rice) gluten\b/g,
  new RegExp(`\\b${OTHER_GRAIN}(?:\\s${NOT_JOINED}[a-z]+)*\\s?[([]\\s?(?:contains:?\\s)?gluten\\s?[)\\]]`, "g"),
  new RegExp(`\\bgluten\\s?(?:[([:]|from\\s)(?:[\\s,]|(?:${OTHER_GRAIN}|corn|maize|rice|malted|extract|flour|and|or)\\b)+(?=[)\\].;]|$)`, "g"),
];
/** A label that says "gluten" and not from which grain cannot rule wheat out: the dietary map's wheat entry falls back to contains_gluten. */
export const leavesWheatOpen = (text: string): boolean => /\bgluten\b/.test(EXPLAINED_GLUTEN.reduce((cur, said) => cur.replace(said, " "),
  text.toLowerCase().replace(/[_*\d]+/g, " ").replace(/[\r\u2028\u2029]/g, "\n").replace(/[^\S\n]+/g, " ").replace(/ ?\n\s*/g, "\n").trim()));
/** A "gluten" tag may mean wheat, unless the label names the other grain it stands for. */
const taggedGlutenLeavesWheatOpen = (key: string, tags: readonly string[] | null | undefined, text: string): boolean =>
  key === "wheat" && !new RegExp(`\\b${OTHER_GRAIN}\\b`, "i").test(text) && (tags ?? []).some((tag) => tagCovers(tag, "gluten")
    && tag.toLowerCase().trim().replace(/^[a-z]{2}:/, "") === "gluten");
export function deriveEvidence(name: string, input: {
  ingredientsText: string | null | undefined; labelComplete: boolean;
  tags?: readonly string[] | null; foodName?: string | null;
}): StoredAllergenEvidence {
  const key = allergenKey(name);
  const tagged = (input.tags ?? []).some((tag) => tagCovers(tag, key));
  const text = input.ingredientsText ?? "", labelComplete = text.trim() !== "" && input.labelComplete;
  if (tagged || textNames(key, text) || textNames(key, nameForScan(input.foodName))) {
    return { level: "listed", labelComplete };
  }
  const clears = labelComplete && !(key === "wheat" && leavesWheatOpen(text)) && !taggedGlutenLeavesWheatOpen(key, input.tags, text);
  return { level: clears ? "not_listed" : "no_evidence", labelComplete: clears };
}
/** Monotonic merge: deterministic listed > held > not_listed > no_evidence. */
export function mergeEvidence(
  a: StoredAllergenEvidence | undefined, b: StoredAllergenEvidence | undefined,
): StoredAllergenEvidence | undefined {
  if (!a || !b) return a ?? b;
  if (isDeterministicListed(a) || isDeterministicListed(b)) return { level: "listed", labelComplete: a.labelComplete || b.labelComplete };
  if (a.held || b.held) return { level: "listed", labelComplete: a.labelComplete || b.labelComplete, held: true };
  if (a.level === "not_listed" || b.level === "not_listed") return { level: "not_listed", labelComplete: true };
  return { level: "no_evidence", labelComplete: false };
}
/** Expand combined `shellfish` to also judge FALCPA-major `crustacean`. */
export function withCrustaceanAllowance(keys: readonly string[]): string[] {
  const normalized = [...new Set(keys.map(allergenKey))];
  return normalized.includes("shellfish") && !normalized.includes("crustacean") ? [...normalized, "crustacean"] : normalized;
}
export const mergeStoredEvidence = (
  live: Readonly<Record<string, StoredAllergenEvidence>>,
  stored: Readonly<Record<string, StoredAllergenEvidence>>,
): Record<string, StoredAllergenEvidence> => Object.fromEntries(
  Object.entries(live).map(([k, v]) => [k, mergeEvidence(stored[allergenKey(k)], v) ?? v]),
);
const wholeFoodLacks = (wholeFood: { intrinsic: readonly string[] }, key: string, foodName: string) =>
  isBuiltInAllergen(key) ? !wholeFood.intrinsic.includes(key) : provenDifferentFood(key, foodName);
export function allergenFinding(name: string, input: {
  stored?: StoredAllergenEvidence; tags?: readonly string[] | null; ingredientsText?: string | null;
  userChecked?: boolean; isLabelText?: boolean; foodName?: string | null;
  brand?: string | null; packaged?: boolean; wholeFoodName?: string | null;
}): AllergenFinding {
  const key = allergenKey(name);
  const rule = allergenRule(key);
  const live = deriveEvidence(key, {
    ingredientsText: input.ingredientsText,
    labelComplete: looksLikeCompleteList(input.ingredientsText, { verbatim: input.isLabelText !== false }),
    tags: input.tags, foodName: input.foodName,
  });
  // Drop stale stored not_listed if the current ingredient text no longer parses as complete.
  const tagOpen = taggedGlutenLeavesWheatOpen(key, input.tags, input.ingredientsText ?? "");
  const recheck = input.stored?.level === "not_listed" && live.level !== "not_listed" && ((input.ingredientsText ?? "").trim() !== "" || tagOpen);
  const evidence = mergeEvidence(recheck ? undefined : input.stored, live) ?? { level: "no_evidence", labelComplete: false };
  if (evidence.level === "listed" && evidence.held) {
    return { allergen: key, outcome: "unknown", text: HELD_ALLERGEN_TEXT, checkable: false };
  }
  if (evidence.level === "listed") return { allergen: key, outcome: "present", text: `Contains ${rule.label}`, checkable: false };
  if (input.userChecked) return { allergen: key, outcome: "absent", text: `You checked this label for ${rule.label}`, checkable: false };
  if (evidence.level === "not_listed" && rule.major) {
    return { allergen: key, outcome: "absent", text: `No ${rule.label} listed on the label`, checkable: false };
  }
  if (evidence.level === "not_listed") {
    return {
      allergen: key, outcome: "unknown", checkable: true,
      text: `No ${rule.label} listed, but labels need not declare it. Check with the maker and mark this product checked`,
    };
  }
  const wholeFood = tagOpen ? null : classifyWholeFood({
    foodName: clearanceNameOf(input), brand: input.brand, ingredientsText: input.ingredientsText, packaged: input.packaged,
  });
  if (wholeFood && wholeFoodLacks(wholeFood, key, clearanceNameOf(input) ?? "")) {
    return { allergen: key, outcome: "absent", checkable: false, text: `Plain ${wholeFood.label} has no ${rule.label}` };
  }
  return { allergen: key, outcome: "unknown", text: `Check the label for ${rule.label}`, checkable: true };
}
export const looksLikeCompleteList = (
  text: string | null | undefined, opts: { verbatim?: boolean; lossy?: boolean } = {},
): boolean => isCompleteLabelStatement({ text, verbatim: opts.verbatim ?? true, lossy: opts.lossy });
export function evidenceFromInputs(input: {
  ingredientsText: string | null | undefined; labelComplete: boolean;
  tags?: readonly string[] | null; foodName?: string | null;
}): Record<string, StoredAllergenEvidence> {
  return Object.fromEntries(EVIDENCE_KEYS.map((k) => [k, deriveEvidence(k, input)]));
}

/** A complete label's allergen statement up to its period or closing bracket. It names allergens, so milk in it is milk:
 * "Contains soy milk egg" lists soy, milk and egg without commas. */
const STATEMENT = /\bcontains?\b(?:\([^()]*\)|\[[^[\]]*\]|[^.()[\]])*/gi;
/** A plant milk stays one name with its own ingredients in brackets, "oat milk (water, oats)", or first in brackets behind an item, "almonds (almond milk)". */
const PLAIN_MILK = /(?<!\bcontains?\s?)(?<=[a-z]\s?)[([]\s?[a-z]+ milk\s?[)\],]|\bcoconut milk powder\b|\bmilk\b(?!\s?[([](?!\s?(?:may )?contains?\b))/gi;
const readsMilk = (label: string) => textNames("dairy", label.replace(STATEMENT, (said) =>
  said.replace(PLAIN_MILK, (name) => /^milk$/i.test(name) ? `, ${name}` : name)));
/** A bracket that qualifies ("soy (lecithin)", "almonds (ground)") rather than lists a plant milk's ingredients, which include
 * water. Behind "milk" it lists them, "oat milk (oats)", unless it only names a dairy kind, "soy milk (skim)". */
const QUALIFIER = / ?(?!(?<=\bmilk\s?)[([](?!(?:skim|skimmed|whole|cow's|goat's)[)\]]))[([](?![^()[\]]*\b(?:water|contains?)\b)[^()[\]]*[)\]]/gi;
/** The label without what hides a word: line breaks, double spaces, footnote digits and qualifiers, innermost first. */
function plainer(label: string): string {
  let text = label.replace(/\s+/g, " ").replace(/(?<=[a-z])\d+\b/gi, ""), before = "";
  while (text !== before) { before = text; text = text.replace(QUALIFIER, ""); }
  return text;
}
/** Either reading may find milk, so the plainer one only adds. */
const statesMilk = (label: string) => readsMilk(label) || readsMilk(plainer(label));
/** For the text of a label itself, from a photo or a barcode. A stored list that joins several rows is no label. */
export function labelEvidence(
  avoided: readonly string[], text: string | null | undefined, tags?: readonly string[] | null,
  opts: { verbatim?: boolean } = {},
): Record<string, StoredAllergenEvidence> {
  const labelComplete = looksLikeCompleteList(text, { verbatim: opts.verbatim ?? true });
  return Object.fromEntries([...new Set(avoided.map(allergenKey))].map((k) => {
    const found = deriveEvidence(k, { ingredientsText: text, labelComplete, tags });
    return [k, k === "dairy" && labelComplete && statesMilk(text ?? "") ? { ...found, level: "listed" as const } : found];
  }));
}

export function labelFindings(
  avoided: readonly string[], text: string | null | undefined,
  revisionEvidence?: Readonly<Record<string, StoredAllergenEvidence>>,
  checkedAllergens?: readonly string[], tags?: readonly string[] | null,
): AllergenFinding[] {
  const live = labelEvidence(withCrustaceanAllowance(avoided), text, tags);
  const evidence = revisionEvidence ? mergeStoredEvidence(live, revisionEvidence) : live;
  const checked = new Set((checkedAllergens ?? []).map(allergenKey));
  return Object.entries(evidence).map(([k, stored]) =>
    allergenFinding(k, { stored, tags, ingredientsText: text, userChecked: checked.has(k) }));
}
