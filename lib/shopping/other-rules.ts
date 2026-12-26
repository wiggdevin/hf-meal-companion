/** The food rules that no words of a shop check: mustard, halal, "no palm oil". A name without the word says nothing about them, so the product is "Not verified" for each, unless what it is leaves no question. */
import { lexiconMentions } from "@/lib/coach/reply-mentions";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { isCustomRule } from "@/lib/policy/custom-rules";
import { namedAllergenHints } from "@/lib/policy/allergens";
import type { RuleItem } from "@/lib/policy/profiles/types";
import { ruleLabel } from "@/lib/reference";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import type { ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import { NOT_OF_PLANTS } from "@/lib/shopping/unsaid-contents";

/** What a product is when a closed list knows every word of its name (`unsaid-contents.ts`): a thing that nobody eats, a plain single food, or a supplement. `gear`: also a thing with a brand that is not known here. `ofAnimals`: what of an animal can be in a pill without a word of it. */
export type Nature = { known: "thing" | "plant" | "egg" | "fish" | "meat" | "supplement" | null; gear: boolean; ofAnimals: readonly string[] };
export type Mark = "halal" | "kosher";
/** `said`: the name and the options. `promises`: what they say that is not in it. `contents`: what its page lists. `open`, `warned`: the foods in `LEFT_OPEN` that can be in it, and that the shop warns of. */
type Named = Nature & { said: readonly string[]; marks: readonly Mark[]; promises: string; contents: readonly string[]; open: readonly OpenFood[]; warned: readonly OpenFood[] };
/** `called`: what to look for on the label. `clear`: the products of which the name is enough. */
export type OtherRule = { called: readonly string[]; clear: (product: Named) => boolean };

const thing = (one: Named): boolean => one.known === "thing" || one.gear, is = (...known: Nature["known"][]) => (one: Named): boolean => thing(one) || known.includes(one.known);
const says = ({ said }: Pick<Named, "said">, words: RegExp): boolean => said.some((one) => words.test(one));
/** These are of an animal whatever the capsule is made of. */
const OF_AN_ANIMAL = /\b(?:collagen|gelatine?|chondroitin|chitosan|cartilage|krill|colostrum|liver)\b/i;
/** "Vegan" in the name of a pill can be about the capsule, so it is no promise for an allergy. For somebody who eats no animals it is enough, unless it is not the pill that is vegan. */
export const calledVegan = (one: Pick<Named, "known" | "said" | "promises">): boolean =>
  !says(one, NOT_OF_PLANTS) && !says(one, OF_AN_ANIMAL) && (/\bvegan\b/i.test(one.promises) || (one.known === "supplement" && says(one, /\bvegan\b/i)));
const pill = (one: Named): boolean => one.known === "supplement" && !one.ofAnimals.length && !says(one, OF_AN_ANIMAL) && !one.contents.some((words) => /\bgelatin/i.test(words));
const noDrops = (one: Named): boolean => pill(one) && !says(one, /\b(?:drops|liquid|tinctures?|extract)\b/i);
/** Vinegar is made of wine or cider, and drops are often in alcohol. */
const noAlcohol = (one: Named): boolean => is("egg", "fish")(one) || (one.known === "plant" && !says(one, /\bvinegar\b/i)) || noDrops(one);
const noMeat = (one: Named): boolean => is("plant", "egg", "fish")(one) || pill(one) || calledVegan(one), noPart = (one: Named): boolean => noMeat(one) || one.known === "meat";
/** "Chicken Breast 1 lb". Not "Chicken Breast in Bacon", and not a sausage, which can have a casing of pork. */
const isBird = (one: Named): boolean => says(one, /\b(?:chicken|turkey)\s(?:breasts?|thighs?|wings?|legs?|drumsticks?|tenderloins?|cutlets?)\b/i) && !says(one, /\b(?:beef|pork|lamb|veal|steaks?|bacon|ham|sausages?|chorizo|pancetta|prosciutto|stuffed|wrapped|filled|with)\b/i);
/** A plain food is just that one. */
const isPlain = is("plant", "egg", "fish", "meat"), notRaw = (one: Named): boolean => thing(one) || pill(one) || (one.known === "plant" && !says(one, /\b(?:raw|vinegar)\b/i));
/** None of these is in a plain food, unless it is that food (`unasked`). */
const SINGLE = /^(?:mustard|celery|lupine?s?|grapefruit|star fruit|fava beans?|aspartame|onions?|garlic|kiwis?|bananas?|avocados?|mango(?:e?s)?|strawberr(?:y|ies)|peach(?:es)?|pineapples?|tomato(?:es)?|apples?|cinnamon)$/;
/** "Yellow Peas 1 lb" are the beans of `banned_categories` too. */
const PULSES = /\b(?:peas?|lentils?|beans?|chick\s?peas?|dal|edamame|soy\w*|onions?|garlic|shallots?|leeks?|scallions?|chives)\b/i, noPulses = (one: Named): boolean => pill(one) || (isPlain(one) && !says(one, PULSES));

/** How a person eats, but for "vegan" and "vegetarian", which `product-verdict.ts` asks food by food. Meat has to be slaughtered in the right way too, so there not even plain meat is clear. */
const EATS: Partial<Record<PolicyPreferenceFlag, OtherRule>> = {
  pescatarian: { called: ["meat"], clear: noMeat }, no_beef: { called: ["beef"], clear: noPart }, no_pork: { called: ["pork"], clear: (one) => noPart(one) || one.marks.length > 0 },
  low_fodmap: { called: ["onion", "garlic", "beans"], clear: noPulses },
  halal: { called: ["a halal mark"], clear: (one) => noAlcohol(one) || one.marks.includes("halal") }, kosher: { called: ["a kosher mark"], clear: (one) => (noAlcohol(one) && one.known !== "fish") || one.marks.includes("kosher") },
};
/** The rules of a profile that have words here. All others are asked of everything that can be eaten. */
const OF_PROFILE: Readonly<Record<string, OtherRule>> = {
  meat: EATS.pescatarian!, land_animal_flesh: EATS.pescatarian!, pork: EATS.no_pork!, "contains_ingredient:pork": EATS.no_pork!, beef: EATS.no_beef!, "contains_ingredient:beef": EATS.no_beef!,
  red_meat: { called: ["red meat"], clear: (one) => noMeat(one) || isBird(one) }, poultry: { called: ["poultry"], clear: noMeat }, blood_product: { called: ["blood"], clear: noMeat }, mammalian_derived: { called: ["anything of mammals"], clear: (one) => noMeat(one) || isBird(one) },
  gelatin: { called: ["gelatin"], clear: noPart }, honey: { called: ["honey"], clear: noPart }, insect_derived: { called: ["anything of insects"], clear: noPart }, mollusc: { called: ["mollusks"], clear: noPart }, fish_without_fins_scales: { called: ["fish without fins or scales"], clear: noPart },
  alcohol: { called: ["alcohol"], clear: (one) => noAlcohol(one) || one.known === "meat" }, high_mercury_fish: { called: ["mercury"], clear: (one) => isPlain(one) || pill(one) || calledVegan(one) },
  raw_or_undercooked_animal: { called: ["raw or undercooked animal foods"], clear: (one) => notRaw(one) || calledVegan(one) }, high_listeria_risk: { called: ["a listeria risk"], clear: notRaw }, unpasteurized: { called: ["unpasteurized milk or juice"], clear: notRaw },
  "contains_allergen:<name>": { called: ["the food of your allergy"], clear: thing }, "contains_ingredient:<name>": { called: ["the food that you avoid"], clear: thing },
};
const CALLED: Readonly<Record<string, string>> = { grapefruit_family: "grapefruit", contains_grain: "grain", non_nutritive_sweetener: "sweeteners", tyramine_rich: "tyramine", high_iodine: "iodine", texture_level: "its texture" };
/** "contains_ingredient:legume (beans, lentils)" is "legume". */
const wordsOf = (facet: string) => own(CALLED, facet) ?? facet.slice(0, 200).replace(/^(?:contains_allergen:|contains_ingredient:|food_named:|contains_)/, "").replace(/\s*\(.*$/, "").replace(/_/g, " ").trim().slice(0, 60);
const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => Object.hasOwn(table, key) ? table[key] : undefined;

/** The rules of a profile that are about one of the foods in `LEFT_OPEN`. */
const FOOD_OF_FACET: Readonly<Record<string, OpenFood>> = {
  contains_gluten: "wheat", contains_wheat: "wheat", contains_dairy: "milk", contains_egg: "egg", contains_finfish: "fish", fish_seafood: "fish", shellfish: "shrimp", crustacean_shellfish: "shrimp",
  contains_tree_nut: "almond", contains_peanut: "peanut", contains_soy: "soy", contains_sesame: "sesame",
};
const itemsOf = ({ profile }: ShoppingRuleContext): readonly RuleItem[] => (profile?.profileRules?.items ?? []).filter((one) => typeof one?.facet === "string");
/** A kosher product has no shellfish, so its mark answers all the rules of that profile. */
const byItsMark = ({ profileId }: RuleItem): Mark | null => profileId === "halal" || profileId === "kosher" ? profileId : null;
const withItems = (rules: ShoppingRuleContext, items: RuleItem[]): ShoppingRuleContext => rules.profile?.profileRules ? { ...rules, profile: { ...rules.profile, profileRules: { ...rules.profile.profileRules, items } } } : rules;
export const withoutMarked = (rules: ShoppingRuleContext) => withItems(rules, itemsOf(rules).filter((one) => !byItsMark(one)));
export const foodsOfProfile = (rules: ShoppingRuleContext): ReadonlySet<OpenFood> => new Set(itemsOf(withoutMarked(rules)).flatMap((one) => own(FOOD_OF_FACET, one.facet) ?? []));
/** The foods that somebody wrote down themselves. */
export const ownWords = ({ profile }: ShoppingRuleContext): string[] => (profile?.custom_rules ?? []).flatMap((one) => isCustomRule(one) && one.kind === "ingredient" ? [one.text] : []);

/** The profiles "vegan" and "vegetarian" ask the same as those choices do, whatever their names. What else a profile rules out, such as egg, stays a rule of its own. */
export function asChoices(rules: ShoppingRuleContext): { rules: ShoppingRuleContext; ways: PolicyPreferenceFlag[] } {
  const items = itemsOf(rules), has = (id: string, facet: string) => items.some((one) => one.profileId === id && one.facet === facet), ways = new Set<PolicyPreferenceFlag>();
  const left = items.filter(({ profileId, facet }) => {
    const way = has(profileId, "animal_product") ? "vegan" : has(profileId, "meat") && has(profileId, "fish_seafood") ? "vegetarian" : null;
    if (!way) return true;
    ways.add(way); return !["animal_product", "meat", "fish_seafood", "beef", "gelatin", ...(way === "vegan" ? ["honey", "insect_derived"] : [])].includes(facet);
  });
  return { rules: ways.size ? withItems(rules, left) : rules, ways: [...ways] };
}

/** "Peanut allergy" that somebody wrote among their conditions. That sets no food rule, so it leaves nothing out, but nothing is cleared for it either. An allergy to penicillin or to cats is about no food. */
const ILL = /allerg|intoleran|anaphyla|co?eliac|sensitiv/i, NOT_ILL = /\b(?:no|none|not|non(?![\s-]co?eliac)|never|without|denies|outgr[eo]w\w*|former(?:ly)?|past|allerg\w*[\s-]free)\b/i;
/** "Nut allergy, not eggs" is about nuts. */
const statedIn = (conditions: readonly unknown[]): string[] => conditions.flatMap((one) => { const text = typeof one === "string" ? one.slice(0, 200).toLowerCase().split(/[,;(]/).filter((part) => !NOT_ILL.test(part)).join(", ") : ""; return ILL.test(text) ? [text] : []; });
/** The key of the allergy for each food in `LEFT_OPEN`. */
export const KEY_OF: Readonly<Record<OpenFood, string>> = { wheat: "gluten", milk: "dairy", egg: "egg", fish: "fish", shrimp: "shellfish", almond: "tree-nut", peanut: "peanut", soy: "soy", sesame: "sesame" };
/** Marked wherever it can be in, and never left out for it. */
const softly = (food: OpenFood, called: string): OtherRule => ({ called: [called],
  clear: (one) => thing(one) || (!one.open.includes(food) && !one.warned.includes(food) && !namedAllergenHints([...one.said, ...one.contents].join(", ")).includes(KEY_OF[food])) });
const ofTheNine = (text: string) => { const keys = [...namedAllergenHints(text), ...(/co?eliac/i.test(text) ? ["gluten"] : [])]; return LEFT_OPEN.filter(({ food }) => keys.includes(KEY_OF[food])); };
/** Allergies and intolerances to something that nobody eats with a meal. A word that is not in this list is asked, known or not: a food too few is worse than a mark too many. */
const NO_FOOD = /\b(?:season\w*|\w*pollen|gras+(?:es)?|ragweed|birch|hay|dust|mites?|mou?lds?|cats?|dogs?|pets?|horses?|animals?|dander|fur|bees?|wasps?|hornets?|insects?|stings?|bites?|latex|nickel|metals?|adhesives?|plasters?|perfumes?|fragrances?|soaps?|detergents?|cosmetics?|make-?up|skin|contact|eyes?|nasal|nose|rhinitis|asthma|conjunctivitis|dermatitis|eczema|sun\w*|light|heat|cold|exercise|glucose|insulin|orthostatic|statins?|\w*(?:cillin|mycin|oxacin|cycline|caine|sulfa)s?|ibuprofen|aspirin|nsaids?|naproxen|paracetamol|acetaminophen|codeine|morphine|opioids?|metformin|antibiotics?|drugs?|medic\w*|vaccines?|contrast|an(?:a)?esthe\w*|shots?|tests?|smoke|chemicals?|environment\w*|indoor|outdoor|respiratory|airborne|tattoos?)\b/i;
const NO_NAME = /\b(?:allerg\w*|(?:hyper)?intoleran\w*|anaphyla\w*|co?eliac\w*|(?:hyper)?sensitiv\w*|severe\w*|mild\w*|moderate|serious|bad|life|threatening|known|suspected|possible|confirmed|diagnosed|multiple|several|many|some|various|other|certain|foods?|oral|syndrome|reactions?|disease|i|i['’]?m|am|is|are|have|has|had|with|my|the|an?|any|all|to|of|on|for|from|since|in|as|child\w*|adult|history|type|\d+)\b|[^\p{L}\s-]/giu;
/** "Lupin allergy" is about lupin, also when no list here knows it. */
const unknownIn = (text: string): string[] => { const toAll = /^\W*(?:i\W?a?m\s)?(?:\w+\s)?allerg\w+\sto\b/.test(text); return text.split(/[,;/&+]|\band\b|\bor\b/).flatMap((part) => {
  const left = part.replace(NO_NAME, " ").replace(/\s+/g, " ").replace(/^[\s-]+|[\s-]+$/g, "");
  return (toAll || /allerg|intoleran|anaphyla/.test(part)) && !NO_FOOD.test(part) && !ofTheNine(part).length && !lexiconMentions(part).length ? left ? [left.slice(0, 40)] : /\b(?:foods?|oral)\b/.test(part) && !ofTheNine(text).length && !lexiconMentions(text).length ? ["the food of your allergy"] : [] : [];
}); };
function forStated(text: string, asked: ReadonlySet<OpenFood>): OtherRule[] {
  const others = [...lexiconMentions(text).filter((food) => !ofTheNine(food).length), ...unknownIn(text)];
  return [...ofTheNine(text).filter(({ food }) => !asked.has(food)).map(({ food, called }) => softly(food, food === "milk" && /lactose/.test(text) ? "lactose" : called)), ...others.flatMap((name) => byName(name, asked))];
}
/** Parts of milk that somebody wrote down themselves. "Lactose Free Milk" is milk, and no lactose. */
export const PART_OF_MILK = /^(?:lactose|whey|casein)$/i;
/** A rule that is only a name: an allergy with no list of words here, a food that they wrote themselves, or a category. Walnut can be where nuts can be, and salmon where fish can be. */
function byName(key: string, asked: ReadonlySet<OpenFood>): OtherRule[] {
  const name = ruleLabel(key.toLowerCase()).replace(/_/g, " ").toLowerCase(), known = own(OF_PROFILE, name.replace(/ /g, "_")), nine = known ? [] : ofTheNine(name);
  if (nine.length) return nine.filter(({ food }) => !(asked.has(food) && PART_OF_MILK.test(name))).map(({ food }) => softly(food, name));
  return [{ called: [name], clear: known?.clear ?? (SINGLE.test(name) ? isPlain : /^(?:onion_garlic|beans)$/i.test(key) ? noPulses : thing) }];
}

/** `covered`: a food in `LEFT_OPEN` that is asked already, and `asked` those foods. A food that they only put on Avoid is judged by the name. */
export function otherRules(rules: ShoppingRuleContext, flags: readonly PolicyPreferenceFlag[], covered: (name: string) => boolean, asked: ReadonlySet<OpenFood>): OtherRule[] {
  const profile = rules.profile, texts = (list: readonly unknown[] | null | undefined) => (list ?? []).flatMap((one) => typeof one === "string" && /[\p{L}\d]/u.test(one) ? [one.trim()] : []);
  const keys = [...texts(profile?.avoid_allergens), ...texts(profile?.banned_categories), ...ownWords(rules)].filter((key) => !covered(key));
  return [
    ...keys.flatMap((key) => byName(key, asked)),
    ...statedIn(profile?.conditions ?? []).flatMap((text) => forStated(text, asked)),
    ...flags.flatMap((one) => own(EATS as Readonly<Record<string, OtherRule>>, one) ?? []),
    ...itemsOf(rules).flatMap((one): OtherRule[] => {
      const mark = byItsMark(one), called = wordsOf(one.facet);
      return mark ? [EATS[mark]!] : own(FOOD_OF_FACET, one.facet) ? [] : [own(OF_PROFILE, one.facet) ?? { called: [called], clear: SINGLE.test(called) ? isPlain : thing }];
    }),
  ];
}

/** "Halal Beef Sausage". Not "Halal Style", "Halal & Regular", "Kosher Dill Pickles" or "Halal Cart White Sauce", not "Pizza with Halal Pepperoni", where it is about a part, and not when the shop takes it back somewhere. */
const SAYS: Readonly<Record<Mark, RegExp>> = { halal: /\bhalal\b(?!.*\b(?:style|type|inspired|friendly|ish|carts?|guys|street|trucks?|restaurants?|platter|over\srice|sauce)\b)/i, kosher: /\bkosher\b(?!.*\b(?:style|type|inspired|friendly|ish|deli)\b)/i };
/** "Kosher" is also a kind of pickle, and of salt. */
const OF_A_PICKLE = /\b(?:dills?|salt(?:ed)?|rub|pickle[ds]?|spears?|petites?|gherkins?|cucumbers?|cukes?|flakes?|wholes?|halves|sours?|stackers|chips|garlic|relish|zesty)\b/i, OF_A_PART = /\b(?:with|in|on|for|of|from|by|over|like)\b.*\b(?:halal|kosher)\b/i;
const IN_DOUBT = /[&+/,|?]|\b(?:and|or|non|not|no|without|option\w*|optional|available|request|some|select\w*|choose|choice)\b/i;
const DENIED = /\b(?:not?|non|isn['’]?t|aren['’]?t|without|cannot|can['’]?t|never|unable|unsuitable|unfit)[\s-](?:[\w'’-]{1,20}\s){0,6}(?:halal|kosher)\b|\b(?:halal|kosher|certified)(?:\s[\w-]{1,20}){0,2}\s?[?:|–-]?\s?(?:(?:unfortunately|sorry|currently|sadly),?\s)?(?:no|not|n\/a|none|pending|unknown|expired|only|where|sold\sout|[❌✗✘🚫])(?![\p{L}\d])/iu;
const A_SIZE = /[,|(]\s?\d+(?:[.,]\d+)?\s?(?:g|kg|oz|lbs?|ml|l|ct|count|packs?|pieces)\b\)?/gi;
/** Only the name can have the mark: an option is about a flavour or a part as often. `around`: all that the shop says beside the name. */
export const marksOf = (title: string, around: readonly string[]): Mark[] => [title, ...around].some((one) => DENIED.test(one)) || OF_A_PART.test(title) || IN_DOUBT.test(title.replace(A_SIZE, " ")) ? []
  : (["halal", "kosher"] as const).filter((one) => SAYS[one].test(title) && !(one === "kosher" && OF_A_PICKLE.test(title)));

/** `whole`: only that word, as in "celery free". Else also "kiwifruit" for "kiwi". */
const wordOf = (name: string, whole: boolean) => new RegExp(`(?<![\\p{L}])${name.toLowerCase().replace(/(?<=\p{L}{3})(?:ies|y|e?s)$/u, "").replace(/[^\p{L}\d ]/gu, ".")}${whole ? "(?:y|ies|e?s)?(?![\\p{L}])" : ""}`, "iu");
/** What to look for on the label of this product, for the rules that its words say nothing of. "Pork free" answers it, and "Celery 1 lb" is a plain food and no less celery. */
export const unasked = (others: readonly OtherRule[], product: Named): string[] => others.flatMap(({ called, clear }) => {
  const ask = called.filter((one) => !wordOf(one, true).test(product.promises)), plain = !thing(product) && isPlain(product);
  return !ask.length || (clear(product) && !(plain && ask.some((one) => says(product, wordOf(one, false))))) ? [] : ask;
});
