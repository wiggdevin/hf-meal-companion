/** Deterministic evidence for diet, religious, and profile hard-rule facets (no Jev input). */
import type { Facet } from "@/lib/foods/facet-vocabulary";
import { allergenFinding, allergenKey, looksLikeCompleteList, textNames, type StoredAllergenEvidence } from "@/lib/policy/allergens";
import { listedForLowFodmap } from "@/lib/policy/category-marks";
import { dietLabelClearanceEnabled, dietLabelRulesOut } from "@/lib/policy/diet-label";
import type { FacetOutcome } from "@/lib/policy/facet-rules";
import { absentAnimalFacets, classifyWholeFood, clearanceNameOf } from "@/lib/policy/whole-foods";

export type DietEvidence = {
  foodName?: string | null; wholeFoodName?: string | null; foodBrand?: string | null; packaged?: boolean;
  ingredientsText?: string | null; ingredientsTextIsLabel?: boolean;
  allergenTags?: readonly string[] | null;
  allergenEvidence?: Readonly<Record<string, StoredAllergenEvidence>>;
  checkedAllergens?: readonly string[];
  category?: readonly string[] | null;
  attestedFacets?: Readonly<Partial<Record<string, FacetOutcome>>>;
};
const ALLERGEN_FACETS: Partial<Record<Facet, string>> = {
  contains_dairy: "dairy", contains_egg: "egg", contains_peanut: "peanut",
  contains_tree_nut: "tree-nut", contains_soy: "soy", contains_sesame: "sesame", contains_gluten: "gluten",
};
const split = (s: string) => s.split("|");
const MEAT_WORDS = split("meat|meats|beef|veal|pork|ham|bacon|lamb|mutton|goat|venison|bison|chicken|turkey|duck|goose|quail|sausage|sausages|salami|pepperoni|prosciutto|pancetta|chorizo|jerky|brisket|sirloin|ribeye|rib eye|meatball|meatballs|hot dog|hotdog|bologna|pastrami|lard|tallow|suet|oxtail|hamburger|hamburgers|cheeseburger|cheeseburgers|poultry|rabbit|boar|elk|pheasant|frankfurter|frankfurters|bratwurst|kielbasa|mortadella|liverwurst|gelatin|gelatine");
const MEAT_EXCLUSIONS = split("coconut meat|crab meat|lobster meat|nut meat|meatless|plant-based meat|plant based meat|vegan meat|meat substitute|meat alternative|goat cheese|goat milk|goat's milk|goats milk|duck sauce|beef tomato|beef tomatoes|vegan bacon|veggie bacon|imitation bacon|vegan sausage|veggie sausage|chicken of the woods|meat-free|meat free|hot dog bun|hot dog buns|hamburger bun|hamburger buns|fish gelatin|fish gelatine");
const PORK_WORDS = split("pork|ham|bacon|lard|prosciutto|pancetta|guanciale|pork rind|pork rinds|chicharron|chicharrones|boar|swine|hog|hogs|pig|pigs|porcine|carnitas");
const PORK_EXCLUSIONS = split("turkey bacon|turkey ham|beef bacon|vegan bacon|veggie bacon|imitation bacon|bacon flavor|bacon flavour|bacon flavored|bacon flavoured");
const BEEF_WORDS = split("beef|veal|brisket|sirloin|ribeye|rib eye|oxtail|corned beef");
const BEEF_EXCLUSIONS = split("beef tomato|beef tomatoes|plant-based beef|vegan beef");
const SEAFOOD_WORDS = split("seafood|seafoods|caviar|roe|eel|fish sauce");
const ANIMAL_EXTRA_WORDS = split("honey|gelatin|gelatine|lard|tallow|suet|carmine|cochineal|collagen|isinglass|shellac|lanolin|beeswax|royal jelly|bone broth|bone char");
const ALCOHOL_WORDS = split("alcohol|ethanol|wine|wines|beer|beers|ale|lager|rum|vodka|whiskey|whisky|bourbon|brandy|cognac|gin|tequila|mezcal|sake|mirin|liqueur|liquor|sherry|vermouth|champagne|prosecco|hard cider|soju|shochu|baijiu");
const ALCOHOL_EXCLUSIONS = split("wine vinegar|sugar alcohol|sugar alcohols|alcohol-free|alcohol free|ginger ale|root beer|ginger beer|birch beer|sherry vinegar|champagne vinegar");
const ALCOHOL_UNCERTAIN = split("natural|artificial|flavor|flavour|flavors|flavours|flavoring|flavorings|flavouring|flavourings|extract|extracts|fermented|cider|kombucha|kefir|sauce|sauces|miso|tamari|shoyu");
/** Brewed foods: the alcohol forms in the making, so the label never lists it. A plural and a hyphen count too. */
const BREWED_NAMES = split("cider|kombucha|kefir|kvass|mead|ales|lager|stout|porter|pilsner|pilsener|pils|hefeweizen|weissbier|witbier|altbier|schwarzbier|kellerbier|ipa|neipa|bock|doppelbock|maibock|weizenbock|eisbock|tripel|dubbel|gose|kolsch|lambic|barleywine|malt beverage|radler|shandy|shandie|hard seltzer|hard lemonade|makgeolli|pulque|tepache|soy sauce|soya sauce|soy-sauce|tamari|shoyu|miso|fermented|vanilla extract")
  .flatMap((word) => [word, `${word}s`]);
/** "Hard seltzer", "Hard black cherry lemonade", "Spiked tea", "Spiked coffee"; not "Hard soda bread", "Hard root beer candy" or "Hard boiled eggs, iced tea". */
const FLAVOR = "(?:(?!boiled|cooked|chees|cand|pretzel|roll)[a-z]+ ){0,2}";
const HARD_DRINK = new RegExp(`(?<![a-z])(?:(?:hard|spiked) ${FLAVOR}(?:seltzer|lemonade|limeade|iced? tea|soda|cola|root beer|ginger beer|ginger ale|sparkling water|punch|egg ?nog)`
  + `|spiked ${FLAVOR}(?:tea|cocoa|coffee|latte|mocha|chai|cold brew))s?(?![a-z]| (?:bread|biscuit|cracker|cand|barrel|drop))`);
const SEAFOOD_NAME_EXCLUSIONS = split("oyster mushrooms|oyster mushroom|crab apples|crab apple|crabapples|crabapple");
type TextFacet = "meat" | "pork" | "beef" | "shellfish" | "fish_seafood" | "animal_product" | "alcohol";
const RELATED_ALLERGENS: Record<TextFacet, readonly string[]> = {
  meat: [], pork: [], beef: [], alcohol: [], shellfish: ["shellfish", "crustacean"],
  fish_seafood: ["fish", "shellfish", "crustacean"],
  animal_product: ["dairy", "egg", "fish", "shellfish", "crustacean"],
};
const BEEF_SPECIES = /\b(?:beef|veal|ribeye|rib eye|porterhouse|t-bone|flat iron|new york strip|(?:sirloin|strip|flank|skirt) steak)\b/;
const BEEF_CUTS = /\b(?:beef|veal|sirloin|ribeye|rib eye|strip|flank|skirt|flat iron|t-bone|porterhouse|brisket)\b/;
const OTHER_RED_SPECIES = /\b(?:lamb|mutton|goat|venison|bison)\b/;
const NOT_BEEF_SPECIES = /\b(?:lamb|mutton|goat|venison)\b/;
const PORK_SPECIES = /\b(?:pork|ham|boar|pig|hog)\b/;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * The name and the label, read as one text and, when both are there, read apart too. Read as one, "red wine" and
 * "Vinegar, beef" hide the wine; read apart, "Cheddar, raw" and "Milk, salt" hide the raw milk.
 */
export const nameAndLabel = (e: Pick<DietEvidence, "foodName" | "ingredientsText">): string[] =>
  [...new Set([" ", " | "].map((between) => [e.foodName, e.ingredientsText].filter(Boolean).join(between)))];
const names = (text: string, words: readonly string[], exclusions: readonly string[] = []) => {
  const stripped = exclusions.reduce((cur, p) => cur.replaceAll(p, " "), text);
  return words.some((w) => new RegExp(`(^|[^a-z])${escape(w)}([^a-z]|$)`).test(stripped));
};
const tagged = (e: DietEvidence, keys: readonly string[]) => (e.allergenTags ?? []).some((t) => keys.includes(allergenKey(t)));
const storedListed = (e: DietEvidence, keys: readonly string[]) =>
  keys.some((k) => { const r = e.allergenEvidence?.[k]; return r?.level === "listed" && r.held !== true; });
const held = (e: DietEvidence, keys: readonly string[]) => keys.some((k) => e.allergenEvidence?.[k]?.held === true);
const wholeFoodOf = (e: DietEvidence) => classifyWholeFood({
  foodName: clearanceNameOf(e), brand: e.foodBrand, ingredientsText: e.ingredientsText, packaged: e.packaged,
});
function namesFacet(facet: TextFacet, raw: string): boolean {
  const text = SEAFOOD_NAME_EXCLUSIONS.reduce((cur, p) => cur.replaceAll(p, " "), raw);
  switch (facet) {
    case "meat": return names(text, MEAT_WORDS, MEAT_EXCLUSIONS);
    case "pork": return names(text, PORK_WORDS, PORK_EXCLUSIONS);
    case "beef": return names(text, BEEF_WORDS, BEEF_EXCLUSIONS);
    case "alcohol": return names(text, ALCOHOL_WORDS, ALCOHOL_EXCLUSIONS);
    case "shellfish": return textNames("shellfish", text);
    case "fish_seafood": return textNames("fish", text) || textNames("shellfish", text) || names(text, SEAFOOD_WORDS);
    case "animal_product":
      return namesFacet("meat", text) || namesFacet("fish_seafood", text)
        || textNames("dairy", text) || textNames("egg", text) || names(text, ANIMAL_EXTRA_WORDS);
  }
}

function classRulesOut(facet: TextFacet, e: DietEvidence): boolean {
  const match = wholeFoodOf(e);
  if (!match) return false;
  const lower = (clearanceNameOf(e) ?? "").toLowerCase();
  if (facet === "alcohol") return !/\bkefir\b/.test(lower);
  if (absentAnimalFacets(match).includes(facet)) return true;
  if (facet === "meat") return match.label === "fish" || match.label === "shellfish";
  if (match.label !== "red meat") return false;
  if (facet === "pork") return (BEEF_SPECIES.test(lower) || OTHER_RED_SPECIES.test(lower)) && !PORK_SPECIES.test(lower);
  if (facet === "beef") return (PORK_SPECIES.test(lower) || NOT_BEEF_SPECIES.test(lower)) && !BEEF_CUTS.test(lower) && !/\bbison\b/.test(lower);
  return false;
}
/** Read as written and once more in plain letters: "Kölsch", "Kéfir", "Hard cherry & lime seltzer". */
const brewed = (name: string): boolean => {
  const plain = name.normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ß", "ss").replace(/[^a-z]+/g, " ").replaceAll("cider vinegar", " ");
  return names(name, BREWED_NAMES, ["cider vinegar"]) || names(plain, BREWED_NAMES) || HARD_DRINK.test(plain);
};
const alcoholLabelRulesOut = (e: DietEvidence): boolean =>
  e.ingredientsTextIsLabel !== false && looksLikeCompleteList(e.ingredientsText, { verbatim: true })
  && !names((e.ingredientsText ?? "").toLowerCase(), ALCOHOL_UNCERTAIN)
  && !brewed((e.foodName ?? "").toLowerCase());
function classNames(facet: TextFacet, e: DietEvidence): boolean {
  const label = wholeFoodOf(e)?.label;
  if (facet === "meat") return label === "poultry" || label === "red meat";
  if (facet === "fish_seafood") return label === "fish" || label === "shellfish";
  if (facet === "shellfish") return label === "shellfish";
  return facet === "animal_product" && label !== undefined
    && ["poultry", "red meat", "fish", "shellfish", "egg", "dairy"].includes(label);
}

function textFacetOutcome(facet: TextFacet, e: DietEvidence): FacetOutcome {
  const related = RELATED_ALLERGENS[facet];
  if (nameAndLabel(e).some((text) => namesFacet(facet, text.toLowerCase())) || tagged(e, related) || storedListed(e, related) || classNames(facet, e)) return "present";
  if (held(e, related)) return "unknown";
  if (classRulesOut(facet, e)) return "absent";
  if (facet === "alcohol") return alcoholLabelRulesOut(e) ? "absent" : "unknown";
  return dietLabelClearanceEnabled() && dietLabelRulesOut(facet, e) ? "absent" : "unknown";
}

function categoryFacetOutcome(facet: "onion_garlic" | "beans", e: DietEvidence): FacetOutcome {
  const stored = e.category?.map((k) => k.toLowerCase().trim()) ?? null;
  if (stored?.includes(facet) || listedForLowFodmap(facet, e)) return "present";
  return stored === null ? "unknown" : "absent";
}

export function dietFacetOutcome(facet: Facet, e: DietEvidence): FacetOutcome {
  const own = ownFacetOutcome(facet, e);
  const attested = e.attestedFacets?.[facet];
  if (own === "present" || attested === "present") return "present";
  if (facetHeld(facet, e)) return "unknown";
  return own === "absent" || attested === "absent" ? "absent" : "unknown";
}

export function facetHeld(facet: string, e: DietEvidence): boolean {
  const allergen = (ALLERGEN_FACETS as Partial<Record<string, string>>)[facet];
  const backing = allergen !== undefined ? [allergen] : (RELATED_ALLERGENS as Partial<Record<string, readonly string[]>>)[facet] ?? [];
  return held(e, backing);
}

function ownFacetOutcome(facet: Facet, e: DietEvidence): FacetOutcome {
  const allergen = ALLERGEN_FACETS[facet];
  if (allergen !== undefined) {
    return allergenFinding(allergen, {
      stored: e.allergenEvidence?.[allergen], tags: e.allergenTags, ingredientsText: e.ingredientsText,
      userChecked: (e.checkedAllergens ?? []).some((k) => allergenKey(k) === allergen),
      isLabelText: e.ingredientsTextIsLabel, foodName: e.foodName, brand: e.foodBrand,
      packaged: e.packaged, wholeFoodName: e.wholeFoodName,
    }).outcome;
  }
  switch (facet) {
    case "meat": case "pork": case "beef": case "shellfish": case "fish_seafood":
    case "animal_product": case "alcohol": return textFacetOutcome(facet, e);
    case "onion_garlic": case "beans": return categoryFacetOutcome(facet, e);
    default: return "unknown";
  }
}
