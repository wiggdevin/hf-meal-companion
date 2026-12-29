/** The food rules that no words of a shop check: mustard, halal, "no palm oil". A name without the word says nothing about them, so the product is "Not verified" for each, unless what it is leaves no question. */
import { lexiconMentions } from "@/lib/coach/reply-mentions";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { isCustomRule } from "@/lib/policy/custom-rules";
import { namedAllergenHints } from "@/lib/policy/allergens";
import type { RuleItem } from "@/lib/policy/profiles/types";
import { ruleLabel } from "@/lib/reference";
import { allKnown, COUNT, LEFT_OPEN, MASS, only, type OpenFood } from "@/lib/shopping/known-words";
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
/** `whole`: only that word, as in "celery free". Else also "kiwifruit" for "kiwi". */
const wordOf = (name: string, whole: boolean) => new RegExp(`(?<![\\p{L}])${name.toLowerCase().replace(/(?<=\p{L}{3})(?:ies|y|e?s)$/u, "").replace(/[^\p{L}\d ]/gu, ".")}${whole ? "(?:y|ies|e?s)?(?![\\p{L}])" : ""}`, "iu");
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
/** "Chicken Breast 1 lb", when every word is known here. "Chicken Breast Cordon Bleu" has ham in it, "Buttermilk Chicken" milk, and a sausage can have a casing of pork. */
const BIRD = "chicken|turkey|breasts?|thighs?|wings?|legs?|drumsticks?|tenderloins?|cutlets?", OF_BIRD = only(`${BIRD}|default\\stitle|title|premium|quality|natural|organic|all|raw|fresh|frozen|never|chilled|air|boneless|skinless|skin|bone|on|in|whole|halves|quarters|portions?|pieces?|lean|extra|large|small|medium|jumbo|thin|sliced|diced|trimmed|cut|hand|free|range|cage|pastures?|raised|antibiotics?|hormones?|no|added|usda|grade|a|and|or|the|of|size|weight|family|value|bulk|packs?|bags?|trays?|approx|per|each|halal|kosher|farms?|perdue|tyson|foster|sanderson|bell|evans|just\\sbare|butterball|jennie-?o|kirkland|signature|${MASS}|${COUNT}`);
/** "Ingredients: chicken breast, beef broth." */
const OF_A_MAMMAL = /\b(?:beef|steak|veal|pork|bacon|hams?|prosciutto|pancetta|lamb|mutton|goat|venison|bison|elk|lard|tallow|suet|gelatine?|milk|\w*butter\w*|cream\w*|cheese\w*|cheddar|parmesan|mozzarella|yogh?urt|whey|casein\w*|dairy|lactose|sausages?|broth|stock|seasoned|marinad\w*|marinat\w*|glazed?|sauce)\b/i;
const isBird = (one: Named): boolean => !one.contents.some((words) => OF_A_MAMMAL.test(words)) && !one.warned.includes("milk") && says(one, new RegExp(`\\b(?:chicken|turkey)\\s(?:${BIRD})\\b`, "i")) && one.said.every((words) => allKnown(words, OF_BIRD));
/** A plain food is just that one. */
const isPlain = is("plant", "egg", "fish", "meat"), notRaw = (one: Named): boolean => thing(one) || pill(one) || (one.known === "plant" && !says(one, /\b(?:raw|vinegar)\b/i));
/** None of these is in a plain food, unless it is that food (`unasked`). */
const SINGLE = /^(?:mustard|celery|lupine?s?|grapefruit|star fruit|fava beans?|aspartame|onions?|garlic|kiwis?|bananas?|avocados?|mango(?:e?s)?|strawberr(?:y|ies)|peach(?:es)?|pineapples?|tomato(?:es)?|apples?|cinnamon)$/;
/** "Yellow Peas 1 lb" are the beans of `banned_categories` too. */
const PULSES = /\b(?:peas?|lentils?|beans?|chick\s?peas?|dal|edamame|soy\w*|onions?|garlic|shallots?|leeks?|scallions?|chives)\b/i, noPulses = (one: Named): boolean => pill(one) || (isPlain(one) && !says(one, PULSES));

/** How a person eats, but for "vegan" and "vegetarian", which `product-verdict.ts` asks food by food. Meat has to be slaughtered in the right way too, so there not even plain meat is clear. */
const EATS: Partial<Record<PolicyPreferenceFlag, OtherRule>> = {
  pescatarian: { called: ["meat"], clear: noMeat }, no_beef: { called: ["beef"], clear: noPart }, no_pork: { called: ["pork"], clear: (one) => noPart(one) || one.marks.length > 0 },
  low_fodmap: { called: ["onion", "garlic", "beans", "high FODMAP fruit"], clear: noPulses },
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
const ILL = /allerg|intoleran|anaphyla|co?eliac|sensitiv|\bcan(?:['’]?t|\s?not)\s(?:eat|have|tolerate|digest)\b/i, IS_OVER = /\b(?:outgr[eo]w\w*|former(?:ly)?\s(?!smok)(?:\w+\s){0,2}?allerg\w*|allerg\w*[\s-]free|non[\s-]allerg\w*)\b|\b(?:allerg|intoleran)\w*\s*[:=–-]?\s*(?:none|nil|n\/a|no(?:ne)?\sknown|no$)/;
const aFood = (words: string): boolean => ofTheNine(words).length > 0 || lexiconMentions(words).length > 0;
/** "No nuts (allergy)" and "allergy: no nuts" are about nuts too. "Nut allergy, not eggs" is about nuts, and "peanut allergy without asthma" about peanuts: only what stands behind the "no" is not so. */
const DENIED_PART = /(?<!\bcan\s)\b(?:no|none|not|never|without|denie[sd])\b(?!\s(?:eats?|tolerat\w*|able|allowed|supposed|digest|drink|consume)\b).*?(?=\b(?:and|but|except|excluding|other than|apart from|aside from|save for|with (?:the |an )?exception|(?:(?<=\b(?:no|not|never|without|denie[sd])\b.*(?:allerg|intoleran|sensitiv)\w*\s(?:\w+\s){0,6})|(?=\w+\s(?:of\s)?(?:an?|my)\s(?:\w+\s){0,3}(?:allerg|intoleran|sensitiv)))(?:(?<!\b(?:snack|granola|protein|energy|candy|chocolate|cereal|muesli|fruit|nut|salad|juice|sushi|milk|wine|breakfast)\s)bar(?:ring)?|unless|beyond|outside)|only|besides|just|for|due to|because)\b|\ballergic\b(?! to\b)|$)|\bnon[\s-](?!co?eliac|dairy|gluten|wheat)\w+/g, EXCEPT = /^\W*(?:except|excluding|other than|apart from|aside from|save for|with (?:the |an )?exception|bar(?:ring)?|but|only|besides)\b/;
/** "No allergies unless peanuts count", "none beyond peanuts": only with a food that is known here. "Unless stressed", "beyond doubt" and, behind a comma, "bar owner" name none. "Peanut allergy, beyond that lupin" names a second one, so a part goes only behind a denial or right behind a food. */
const UNLESS = /^\W*(?:unless|beyond|outside)\b/, NAMES_NONE = (part: string, before: string, all: string): boolean => /^(?:\W*(?:unless|beyond|outside)|\s+bar)\b/.test(part) && (/\b(?:none|(?:no|not|never|without|denie[sd])\b.*\b(?:allerg\w*|known)|free)\W*$/.test(before) || (all.includes(before + part) && aFood(before))) && !aFood(part) && !ILL.test(part) && !part.includes(":");
const leavesOut = (words: string): boolean => /^\W*no\s/.test(words) && !ILL.test(words) && aFood(words);
/** "No allergies. Bar peanuts." is one sentence, and "bar none" takes nothing out. */
const asOne = (text: string): string => text.toLowerCase().replace(/\.\s+(?=(?:bar(?:ring)?|unless|beyond|outside)\b)/g, ", ").replace(/\bbar none\b/g, " ");
const statedIn = (conditions: readonly unknown[]): string[] => conditions.flatMap((one) => { const text = typeof one === "string" ? asOne(one.slice(0, 200)).split(/[,;(]|\s[–—-]+\s|(?=\b(?:and|but|except|excluding|other than|apart from|aside from|save for|with (?:the |an )?exception)\b)|(?<=\b(?:allergies|none|known|free)\s)(?=(?:bar(?:ring)?|unless|beyond|outside)\b)/).filter((part, at, parts) => !IS_OVER.test(part) && !NAMES_NONE(part, parts[at - 1] ?? "", asOne(one))).map((part) => leavesOut(part.split(":").at(-1)!) ? part.replace(/\bno\b/, " ") : part.replace(DENIED_PART, " ")).join(", ") : "", left = ILL.test(text);
  // "No allergies except peanuts": what they deny is gone, and what they take out of it stands.
  const rest = text.replace(/[\s,]+/g, " ").trim();
  return left || (typeof one === "string" && ILL.test(one) && (EXCEPT.test(rest) || (UNLESS.test(rest) && aFood(rest)))) ? [left ? text : `${text} allergy`] : []; });
/** The key of the allergy for each food in `LEFT_OPEN`. */
export const KEY_OF: Readonly<Record<OpenFood, string>> = { wheat: "gluten", milk: "dairy", egg: "egg", fish: "fish", shrimp: "shellfish", almond: "tree-nut", peanut: "peanut", soy: "soy", sesame: "sesame" };
/** Marked wherever it can be in, and never left out for it. */
const softly = (food: OpenFood, called: string): OtherRule => ({ called: [called],
  clear: (one) => thing(one) || (!one.open.includes(food) && !one.warned.includes(food) && !namedAllergenHints([...one.said, ...one.contents].join(", ")).includes(KEY_OF[food])) });
const ofTheNine = (text: string) => { const keys = [...namedAllergenHints(text), ...(/co?eliac/i.test(text) ? ["gluten"] : [])]; return LEFT_OPEN.filter(({ food }) => keys.includes(KEY_OF[food])); };
/** Allergies and intolerances to something that nobody eats with a meal. A word that is not in this list is asked, known or not: a food too few is worse than a mark too many. */
const NO_FOOD = /\b(?:seasons?|seasonal|(?<!bee\s)\w*pollen|gras+(?:es)?|ragweed|birch|hay|dust|mites?|mou?lds?|cats?|dogs?|pets?|horses?(?!\smeat)|animals?(?!\s(?:fats?|proteins?|products?|milk))|dander|fur|bees?(?!\s(?:pollen|propolis))|wasps?|hornets?|insects?|stings?|bites?|latex(?![\s-]fruit)|nickel|metals?|adhesives?|plasters?|perfumes?|fragrances?|soaps?|detergents?|cosmetics?|make-?up|skin|contact|eyes?|nasal|nose|rhinitis|asthma|conjunctivitis|dermatitis|eczema|sun(?:light|burn|shine)?|light|heat|cold(?!\s(?:cuts?|brew))|exercise|glucose|insulin|sensory|noise|sounds?|touch|temperature|pressure|teeth|tooth|dental|gluten-?\s?free\sdiet|orthostatic|statins?|\w*(?:cillin|mycin|oxacin|cycline|caine|sulfa)s?|ibuprofen|aspirin|nsaids?|naproxen|paracetamol|acetaminophen|codeine|morphine|opioids?|metformin|bactrim|advil|augmentin|tylenol|motrin|aleve|keflex|cipro|zyrtec|claritin|benadryl|allegra|\w+(?:pril|sartan)|ace\sinhibitors?|\w*codone|tramadol|prednisone|bandages?|tapes?|sinus\w*|spring|summer|autumn|winter|trees?(?!\s?nuts?)|weeds?|antibiotics?|drugs?|medic(?!ally)\w*|vaccines?|contrast|an(?:a)?esthe\w*|shots?|smok(?:e|ing|ers?)(?!\s(?:flavou?r|taste))|chemicals?|environment\w*|indoor|outdoor|respiratory|airborne|tattoos?)\b/i;
/** What else somebody writes in the same line: "hypertension, peanut allergy". */
const OTHER_ILL = /\b(?:(?:pre-?)?diabet\w*|hyper\w+|hypo\w+|thyroid|hashimoto\w*|blood|pressure|cholesterol|triglycerides|heart|cardi\w*|kidneys?|renal|liver|gout|pcos|ib[sd]|crohn\w*|divertic\w*|gerd|reflux|heartburn|ulcers?|gastr\w*|gall\w*|stomach|iron|anaemi\w*|weight|gut|bowel|digest\w*|constipat\w*|bloating|migraines?|headaches?|epilep\w*|depress\w*|anxiety|adhd|autis\w*|insomnia|sleep|cancer|copd|stroke|lupus|psoriasis|acne|menopaus\w*|fibr\w+|pregnan\w*|breast-?\s?feeding|lactating|nursing|obes\w*|overweight|underweight|pain|injur\w*|disorder|fatigue|deficien\w*|vegan|vegetarian|pescatarian|halal|kosher|keto|paleo|\w+(?:itis|osis|algia|pathy|emia|noea|pnea|ectomy))\b/i;
const NO_NAME = /\b(?:allerg\w*|(?:hyper)?intoleran\w*|anaphyla\w*|co?eliac\w*|(?:hyper)?sensitiv\w*|severe\w*|mild\w*|moderate|serious|bad|life|threatening|known|suspected|possible|confirmed|diagnosed|multiple|several|many|some|various|other|certain|foods?|oral|syndrome|reactions?|disease|years?|months?|last|past|ago|now|also|but|except(?:ion)?|excluding|than|that|you|apart|aside|save|(?<=^\W*)(?:bar(?:ring)?|beyond|outside)|unless|counts?|usual|only|besides|etc|epi-?\s?pens?|medically|tests?|tested|positive|results?|nothing|else|can|cannot|can['’]?t|does|do|doesn['’]?t|don['’]?t|not|never|eats?|eating|tolerates?|because|just|due|reacts?|takes?|taking|doctors?|allergists?|says?|said|want|lose|loss|i|i['’]?m|am|is|are|have|has|had|with|my|the|an?|any|all|to|of|on|for|from|since|in|as|child\w*|adult|history|type|\d+)\b|[^\p{L}\s-]/giu;
const SENSED = /\b(?:msg|sul(?:f|ph)ites?|caffeine|fructose|histamine|fodmaps?|yeast|corn|additives?|sorbitol|sweeteners?|tyramine|salicylates?|nightshades?)\b/, OF_A_FOOD = /\b(?:foods?|severe\w*|serious|anaphyla\w*|life|multiple|several|many|oral|intoleran\w*|dietary|allergic|not?\s\w+)\b/;
const AND = /[,;/&+]|\band\b|\bor\b|\bwith\b/;
/** "Lupin allergy" is about lupin, also when no list here knows it, and so is "allergies: peanuts, lupin". */
const unknownIn = (text: string): string[] => {
  if (!ILL.test(text)) return [];
  // Of "sensitive" people say much that is about no food: "highly sensitive person", "sensitive scalp".
  const strict = /allerg|intoleran|anaphyla/.test(text);
  const names = text.split(AND).flatMap((part) => {
    const left = part.replace(NO_NAME, " ").replace(/\s+/g, " ").replace(/^[\s-]+|[\s-]+$/g, "");
    return !left || NO_FOOD.test(part) || OTHER_ILL.test(part) || (!strict && !SENSED.test(part)) || aFood(part) ? [] : [left.slice(0, 40)];
  });
  // "Allergies" alone is mostly about the spring.
  return names.length || NO_FOOD.test(text) || aFood(text) || !OF_A_FOOD.test(text) ? names : ["the food of your allergy"];
};
function forStated(text: string, asked: ReadonlySet<OpenFood>, covered: (name: string) => boolean): OtherRule[] {
  const others = [...lexiconMentions(text).filter((food) => !ofTheNine(food).length), ...unknownIn(text)];
  return [...ofTheNine(text).filter(({ food }) => !asked.has(food)).map(({ food, called }) => softly(food, food === "milk" && /lactose/.test(text) ? "lactose" : called)), ...others.flatMap((name) => byName(name, asked, covered))];
}
/** Parts of milk that somebody wrote down themselves. "Lactose Free Milk" is milk, and no lactose. */
export const PART_OF_MILK = /^(?:lactose|whey|casein)$/i;
/** Beside one of the nine foods these name no other food: "smoked salmon", "fish sauce". The lettuce in "butter lettuce" is one. */
const KIND_OF_IT = only("and|or|any|all|raw|cooked|fresh|smoked|roasted|toasted|(?:un)?salted|ground|whole|skim(?:med)?|semi|low|full|fat|reduced|organic|tinned|canned|frozen|dried|wild|farmed|atlantic|pacific|cow(?:['’]?s)?|goat(?:['’]?s)?|sheep(?:['’]?s)?|buffalo|tree|pine|brazil|macadamia|king|tiger|jumbo|white|brown|black|blue|red|yellow|dark|light|oils?|sauces?|powders?|flours?|pastes?|seeds?|nuts?|whites?|yolks?|proteins?|products?|foods?|meat|fillets?|spreads?|starch|bran|germ|solids?|allerg(?:y|ies)|free|no|avoid|mixed|of|kinds?|types?|sticks?|bread|pasta|cream|fingers?|cakes?");
const OF_NINE = (word: string): boolean => ofTheNine(word).length > 0 || allKnown(word, KIND_OF_IT);
const onlyOfTheNine = (name: string): boolean => name.split(/[\s,;/&+]+/).filter(Boolean).every(OF_NINE);
/** A rule that is only a name: an allergy with no list of words here, a food that they wrote themselves, or a category. Walnut can be where nuts can be, and salmon where fish can be. */
function byName(key: string, asked: ReadonlySet<OpenFood>, covered: (name: string) => boolean): OtherRule[] {
  const name = ruleLabel(key.toLowerCase()).replace(/_/g, " ").toLowerCase(), known = own(OF_PROFILE, name.replace(/ /g, "_")), nine = known ? [] : ofTheNine(name);
  if (nine.length && !onlyOfTheNine(name)) {
    // "Nuts & garlic" is two rules. Without an "and" it is one food that only sounds like one of the nine: "oyster mushrooms".
    const parts = name.split(AND).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1) return parts.flatMap((part) => covered(part) ? [] : byName(part, asked, covered));
    // "Cottage cheese" is cheese: its last word says what it is. "Oyster mushrooms" are mushrooms, and none are in plain rice.
    const last = name.split(/\s+/).at(-1)!, others = lexiconMentions(name).filter((food) => food !== name && !ofTheNine(food).length);
    if (!OF_NINE(last)) return [{ called: [name], clear: (one) => thing(one) || (lexiconMentions(last).length > 0 && isPlain(one) && !says(one, wordOf(last, false))) }];
    if (others.length) return [...nine.filter(({ food }) => !asked.has(food)).map(({ food, called }) => softly(food, called)), ...others.flatMap((food) => byName(food, asked, covered))];
  }
  if (covered(key)) return [];
  if (nine.length) return nine.filter(({ food }) => !(asked.has(food) && PART_OF_MILK.test(name))).map(({ food }) => softly(food, name));
  return [{ called: [name], clear: known?.clear ?? (SINGLE.test(name) ? isPlain : /^(?:onion_garlic|beans)$/i.test(key) ? noPulses : thing) }];
}

/** `covered`: a food in `LEFT_OPEN` that is asked already, and `asked` those foods. A food that they only put on Avoid is judged by the name. */
export function otherRules(rules: ShoppingRuleContext, flags: readonly PolicyPreferenceFlag[], covered: (name: string) => boolean, asked: ReadonlySet<OpenFood>): OtherRule[] {
  const profile = rules.profile, texts = (list: readonly unknown[] | null | undefined) => (list ?? []).flatMap((one) => typeof one === "string" && /[\p{L}\d]/u.test(one) ? [one.trim()] : []);
  const keys = [...texts(profile?.avoid_allergens), ...texts(profile?.banned_categories), ...ownWords(rules)];
  return [
    ...keys.flatMap((key) => byName(key, asked, covered)),
    ...statedIn(profile?.conditions ?? []).flatMap((text) => forStated(text, asked, covered)),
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
const IN_DOUBT = /[&+/,|?]|\b(?:and|or|non|not|no|without|nearly|almost|previously|formerly|soon|option\w*|optional|available|request|some|select\w*|choose|choice)\b/i;
const DENIED = /\b(?:not?|non|isn['’]?t|aren['’]?t|without|cannot|can['’]?t|never|unable|unsuitable|unfit)[\s-](?:[\w'’-]{1,20}\s){0,6}(?:halal|kosher)\b|\b(?:halal|kosher|certified)(?:\s[\w-]{1,20}){0,2}\s?[?:|–-]?\s?(?:(?:unfortunately|sorry|currently|sadly),?\s)?(?:no|not|n\/a|none|pending|unknown|expired|only|where|sold\sout|[❌✗✘🚫])(?![\p{L}\d])/iu;
const A_SIZE = /[,|(]\s?\d+(?:[.,]\d+)?\s?(?:g|kg|oz|lbs?|ml|l|ct|count|packs?|pieces)\b\)?/gi;
/** Only the name can have the mark: an option is about a flavour or a part as often. `around`: all that the shop says beside the name. */
export const marksOf = (title: string, around: readonly string[]): Mark[] => [title, ...around].some((one) => DENIED.test(one)) || OF_A_PART.test(title) || IN_DOUBT.test(title.replace(A_SIZE, " ")) ? []
  : (["halal", "kosher"] as const).filter((one) => SAYS[one].test(title) && !(one === "kosher" && OF_A_PICKLE.test(title)));

/** What to look for on the label of this product, for the rules that its words say nothing of. "Pork free" answers it, and "Celery 1 lb" is a plain food and no less celery. */
export const unasked = (others: readonly OtherRule[], product: Named): string[] => others.flatMap(({ called, clear }) => {
  const ask = called.filter((one) => !wordOf(one, true).test(product.promises)), plain = !thing(product) && isPlain(product);
  return !ask.length || (clear(product) && !(plain && ask.some((one) => says(product, wordOf(one, false))))) ? [] : ask;
});
