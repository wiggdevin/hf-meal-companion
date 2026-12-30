/** Banned-category marks for evaluatePolicy (fail closed when category evidence is absent). */
import { POLICY_CATEGORY_KEYS, policyCategoriesFor } from "@/lib/catalog/category-map";
import type { PolicyEvidence, PolicyMark } from "@/lib/policy/constraints";
import { classifyWholeFood, clearanceNameOf, nameCategories } from "@/lib/policy/whole-foods";

const normalize = (v: string) => v.toLowerCase().trim();
/** The oils that a list names behind "oil" are not the bean: "vegetable oil (soybean, canola)", "soybean and/or canola oil". */
const OIL_OF = "soya?(?:\\s?bean)?|canola|corn|cottonseed|sunflower|safflower|rapeseed|palm";
const OIL_SOURCES = new RegExp(`\\boils?\\s*[([](?:\\s|,|/|and\\b|or\\b|${OIL_OF})+[)\\]]|\\bsoya?\\s?bean\\s+(?=(?:and/or|and|or)\\s+(?:${OIL_OF})\\s+oils?\\b)`, "g");
/** Each thing of a list is judged on its own, also apart from what it is in or with: "black beans in soybean oil".
 *  A word that the category leaves out still hides the thing that it describes: "refried beans", "garlic pickles". */
const listedThings = (text: string | null | undefined): string[] => {
  const list = (text ?? "").toLowerCase().replace(OIL_SOURCES, " ");
  // A line break ends a thing on one label and wraps a name on another ("split\npeas"), so both readings count.
  return [list, list.replace(/\n/g, " ")].flatMap((read) => read.split(/[,;:.()[\]\n/&]|\b(?:and|or|in|with)\b/));
};
type Listed = "onion_garlic" | "beans";
/** A second reading for the words that the catalog's category leaves out: "refried beans", "chick peas", "garlic dill pickles". */
const plainThing = (thing: string): string =>
  thing.replace(/\b(?:refried|pickles|chowchow|relish)\b/g, " ").replace(/\bchick[\s\p{Pd}]+peas?\b/gu, "chickpeas");
const thingIn = (key: Listed, things: readonly string[]) => things.some((thing) =>
  [thing, plainThing(thing)].some((description) => policyCategoriesFor({ description, category: null }).includes(key)));
/** The two categories that an ingredient list shows. It can only add one, never clear it. */
export const listedInCategory = (key: Listed, ingredientsText: string | null | undefined): boolean =>
  thingIn(key, listedThings(ingredientsText));
/** A ban on onion and garlic, and low FODMAP, hold the powder, granule, salt and flavour forms too, which the category
 *  leaves out. A food's name counts when it names one. */
const POWDER_WORDS = /\b(?:powder(?:s|ed)?|granulated|granules|salt)\b/g;
// No word boundary in front: "GarlicPowder" and "nonflavored" name the form too.
const ALLIUM_FORMS = /(?:powder(?:s|ed)?|granulated|granulates?|granules?|salts?|flavou?r\w*)\b/g;
const NAMES_POWDER = /\b(?:onion|garlic|shallot|leek|scallion|chive)s?[\s-]*(?:powders?|granules|salt)\b|\b(?:powdered|granulated)\s+(?:onion|garlic)/i;
export function listedForLowFodmap(key: Listed, e: { foodName?: string | null; ingredientsText?: string | null }): boolean {
  const [words, named] = key === "onion_garlic"
    ? [ALLIUM_FORMS, new RegExp(ALLIUM_FORMS.source, "i")] : [POWDER_WORDS, NAMES_POWDER];
  const name = e.foodName && named.test(e.foodName) ? e.foodName : null;
  return [e.ingredientsText, name].some((text) => thingIn(key, listedThings(text).map((thing) => thing.replace(words, " "))));
}
export function categoryMarks(
  bannedCategories: readonly string[], e: PolicyEvidence,
): { present: PolicyMark[]; open: PolicyMark[] } {
  const configured = new Set(bannedCategories.map(normalize).filter(Boolean));
  const present: PolicyMark[] = [];
  for (const raw of e.category ?? nameCategories(e.foodName)?.map(normalize) ?? []) {
    if (configured.has(normalize(raw))) present.push({ facet: raw, source: "category", outcome: "present" });
  }
  const known: ReadonlySet<string> = new Set(POLICY_CATEGORY_KEYS);
  const found = new Set(present.map((m) => normalize(m.facet)));
  for (const key of ["onion_garlic", "beans"] as const) {
    if (!configured.has(key) || found.has(key)) continue;
    if (!listedInCategory(key, e.ingredientsText) && !(key === "onion_garlic" && listedForLowFodmap(key, e))) continue;
    present.push({ facet: key, source: "category", outcome: "present" });
    found.add(key);
  }
  const banned = [...configured].filter((k) => known.has(k));
  const unjudgeable: PolicyMark[] = [...configured].filter((k) => !known.has(k) && !found.has(k))
    .map((k) => ({ facet: k, source: "category", outcome: "unknown" }));
  const plain = classifyWholeFood({
    foodName: clearanceNameOf(e), brand: e.foodBrand, ingredientsText: e.ingredientsText, packaged: e.packaged,
  });
  const open: PolicyMark[] = e.category === null && banned.length > 0 && present.length === 0 && !plain
    ? [{ facet: "banned_categories", source: "category", outcome: "unknown" }] : [];
  return { present, open: [...unjudgeable, ...open] };
}
