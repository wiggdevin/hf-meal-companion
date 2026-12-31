/** Do the food rules of this person hold already what the message tells: "I'm vegan, what can I eat?", "I'm allergic to eggs"? Then the reply needs no word about the food rules. A card or a list mark of the same turn counts for what it is about. */
import { factWords } from "@/lib/coach/fact-rules";
import { detectProfileCandidates } from "@/lib/coach/profile-detect";
import { tellsIllness } from "@/lib/coach/rule-told";
import { allergenKey, namedAllergenHints } from "@/lib/policy/allergens";
import { INGREDIENT_FACET, NAMED_ALLERGEN_FACET, NAMED_ALLERGY_PROFILE_ID } from "@/lib/policy/profiles/confirm-item";
import { foodNamedFacet } from "@/lib/policy/profiles/food-preference-rule";
import type { UiBlock } from "@/lib/coach/ui-blocks";

/** `profiles`: the ids of their diets and allergies. `foods`: allergies by name, and foods on the Avoid list. */
export type Held = { profiles: readonly string[]; foods: readonly string[] };
/** The words around a rule. A word that is not here, and that no rule holds, is something new: one line too many does no harm. */
export const AROUND: ReadonlySet<string> = new Set(("a an the and or but so because cause since as to of from for with by in on at if when whenever after then now nowadays again also too either any all both just really very super quite severely severe deathly highly badly bad mildly mild seriously serious known new still always "
  + "i we me us my our am are is be been have has had was it they that this these those which no not never dont cant cannot wont longer more anymore only ever even please thanks btw fyi hi hey yes "
  + "allergic allergy allergies intolerant intolerance intolerances sensitive sensitivity anaphylaxis anaphylactic reaction reactions react reacts epipen diagnosed diagnosis disease found out "
  + "eat eating ate drink drinking touch tolerate digest stomach handle do process take avoid avoiding quit stopped gave given up off cut cutting allowed supposed must should need want go going went gone turned become became started doing keep follow living live eater diet food foods products free tree pine brazil cow cows raw fresh whole plus "
  + "give gives gave make makes made get gets send sends put puts hives rash rashes itch itchy itches swell swells swollen throat mouth tongue skin face lips stomach tummy sick ill unwell bloat bloats bloated bloating vomit puke cramps gas er hospital kill kills hurt hurts upset upsets break breathe breath badly today yesterday last this week month year years ago fully strict strictly mostly here person").split(" "));
/** What a diet leaves out by its name. A food that is not here asks for the line. */
const MEAT = /^(?:(?:red |white )?meat|pork|bacon|ham|beef|steak|veal|lamb|poultry|chicken|turkey|duck|sausages?)$/, SEA = /^(?:fish|seafood|shellfish|shrimps?|prawns?|salmon|tuna|cod|crab|lobster|mussels?)$/, ANIMAL = /^(?:dairy|milk|cheese|butter|cream|yogh?urt|eggs?|honey|gelatine?|animal|animals)$/;
const LEFT_OUT: readonly [diet: RegExp, words: readonly RegExp[]][] = [[/^vegan$/, [MEAT, SEA, ANIMAL, /^(?:vegetarian|plant based)$/]], [/vegetarian/, [MEAT, SEA]], [/^pescatarian$/, [MEAT]], [/^(?:halal|kosher|legacy_no_pork)$/, [/^(?:pork|bacon|ham)$/]], [/^(?:hindu|legacy)_no_beef$/, [/^(?:beef|steak|veal)$/]], [/^celiac$/, [/^(?:gluten|wheat|rye|barley)$/]], [/^lactose_intolerance$/, [/^lactose$/]]];
/** These two are no choice. */
const ILLNESS = /^(?:celiac|lactose_intolerance)$/;
/** This one holds an allergy without its name, so it answers for none. */
const NAMELESS = NAMED_ALLERGY_PROFILE_ID;
const KINDS: readonly [group: string, kind: RegExp][] = [[allergenKey("shellfish"), /^(?:crustacean|mollus[ck])/], [allergenKey("gluten"), /^wheat$/]];
/** Each word is looked up. A message with more rules than this gets the line at once. */
const TOLD_MAX = 600;

export function rulesHold(told: readonly string[], { profiles, foods }: Held): boolean {
  const ids = profiles.filter((id) => id !== NAMELESS), names = [...foods, ...ids.filter((id) => id.startsWith("allergy_")).map((id) => id.slice(8))].map((one) => factWords(one.replace(/[_-]/g, " "))).filter(Boolean);
  const keys = new Set([...foods, ...ids.filter((id) => id.startsWith("allergy_")).map((id) => id.slice(8).replaceAll("_", "-"))].map(allergenKey).concat(ids.includes("celiac") ? [allergenKey("gluten")] : [], [/^crustacean/, /^mollus[ck]/].every((re) => names.some((one) => re.test(one))) ? [allergenKey("shellfish")] : []));
  // "Vegan" holds "I don't eat eggs". It says nothing of an allergy to eggs, and bread without gluten can have wheat starch.
  const ill = told.some(tellsIllness), holdsWheat = !ill || foods.some((one) => ["wheat", "gluten"].includes(allergenKey(one))) || ids.some((id) => /^allergy_(?:gluten|wheat)/.test(id));
  /** Shrimp is shellfish and a crustacean, and seitan is wheat and gluten: a rule for either holds it. */
  const kept = (found: readonly string[]) => found.every((key) => keys.has(key) || KINDS.some(([group, kind]) => (key === group || kind.test(key)) && (keys.has(group) || found.some((one) => kind.test(one) && keys.has(one))) && found.some((one) => kind.test(one))));
  const singular = (words: string) => words.replace(/(?<=\w{3})(?:ies|y|es|s)$/, ""), hints = (words: string) => namedAllergenHints(words, foods);
  const holds = (said: readonly string[]): boolean => {
    const words = said.join(" "), found = hints(words), diets = detectProfileCandidates(words), whole = (has: (part: string) => boolean) => said.length === 1 || !(has(said.slice(1).join(" ")) || has(said.slice(0, -1).join(" ")));
    if (/\bwheat\b/.test(words) && !holdsWheat) return false;
    if (names.some((one) => singular(one) === singular(words)) || LEFT_OUT.some(([diet, out]) => ids.some((id) => diet.test(id) && (!ill || ILLNESS.test(id))) && out.some((re) => re.test(words)))) return true;
    if (words === "shellfish") return keys.has(allergenKey("shellfish"));
    if (words === "seafood") return keys.has(allergenKey("fish")) && keys.has(allergenKey("shellfish"));
    // "Peanut butter" is one food, and in "kiwi eggs" nothing holds the kiwi.
    if (found.length) return kept(found) && (whole((part) => hints(part).length > 0) || said.every((one) => hints(one).length > 0));
    return diets.length > 0 && whole((part) => detectProfileCandidates(part).length > 0) && diets.every((id) => ids.includes(id) || (id === "celiac" && keys.has(allergenKey("gluten"))) || (id === "vegetarian_lacto_ovo" && ids.includes("vegan")));
  };
  return told.length > 0 && told.join(" ").length <= TOLD_MAX && told.every((rule) => {
    const words = rule.split(" "); let any = false;
    for (let at = 0; at < words.length;) {
      const size = [4, 3, 2, 1].find((n) => at + n <= words.length && !(n === 1 && AROUND.has(words[at])) && holds(words.slice(at, at + n)));
      if (size) { any = true; at += size; } else if (AROUND.has(words[at])) at += 1; else return false;
    }
    return any;
  });
}

const NAMED = foodNamedFacet("");
const heldName = (item: { facet: string; strength: string }): string[] => item.facet.startsWith(NAMED_ALLERGEN_FACET) ? [item.facet.slice(NAMED_ALLERGEN_FACET.length)]
  : item.facet.startsWith(INGREDIENT_FACET) ? [item.facet.slice(INGREDIENT_FACET.length)]
  : item.facet.startsWith(NAMED) && item.strength !== "prefer" ? [item.facet.slice(NAMED.length)] : [];
/** What the cards of this turn ask to save. One with an empty place ("contains_allergen:<name>") says less than the person did, so it takes nothing. */
export function heldByCards(blocks: readonly UiBlock[]): Held {
  const cards = blocks.flatMap((b) => b.kind === "dietary_profile_proposal" && !b.items.some((i) => i.facet.includes("<")) ? [b] : []);
  return { profiles: cards.map((b) => b.profileId), foods: cards.flatMap((b) => b.items.flatMap(heldName)) };
}
