/**
 * The foods of an allergy or a reaction that somebody tells of themselves, as names that the food rules can hold:
 * "I'm allergic to kiwi and mango" gives kiwi and mango. Pure. Each part of the sentence has to be the name of an
 * ingredient on the lists here and nothing else. For "avocado toast" there is no name, and the reply says where rules belong.
 */
import { factWords } from "@/lib/coach/fact-rules";
import { PEOPLE } from "@/lib/coach/learn-words";
import { foodRulesTold, tellsIllness } from "@/lib/coach/rule-told";
import { allergenKey, EVIDENCE_KEYS } from "@/lib/policy/allergens";
import { normalizeRuleText } from "@/lib/policy/custom-rules";
import { FOOD_GROUPS, provenDifferentFood } from "@/lib/policy/food-identity";
import { AROUND, rulesHold, type Held } from "@/lib/server/coach-turn/rules-held";

/** Ingredients that people react to and that have no food group of their own. */
const OTHERS = "mustard|lupin|cilantro|coriander|parsley|basil|oregano|thyme|rosemary|dill|cumin|cinnamon|paprika|ginger|vanilla|turmeric|saffron|nutmeg|cardamom|black pepper|pepper|chili|eggplant|aubergine|beet|beetroot|radish|leek|artichoke|okra|papaya|guava|lychee|persimmon|passion fruit|dragon fruit|jackfruit|melon|citrus|nightshade|legume|honey|yeast|cocoa|chocolate|gelatin|malt|sorghum|msg|sulfite|sulphite|poppy seed";
/** One word for two rules: a nut allergy can be about both, and each has its own Confirm. */
const SPECIAL: Readonly<Record<string, readonly string[]>> = {
  nut: ["tree-nut", "peanut"], "tree nut": ["tree-nut"], seafood: ["fish", "shellfish"], celiac: ["gluten"], coeliac: ["gluten"], "cherry tomato": ["tomato"],
  "goat cheese": ["cheese"], "goat milk": ["dairy"], casein: ["dairy"], whey: ["dairy"], tahini: ["sesame"], chilli: ["chili"], lupine: ["lupin"], gelatine: ["gelatin"], kiwifruit: ["kiwi"], mollusc: ["mollusk"], "pea nut": ["peanut"],
};
const NAMES = new Map<string, readonly string[]>([
  ...[...FOOD_GROUPS, OTHERS].join("|").split("|").filter((name) => name !== "water").map((name) => [normalizeRuleText(name), [allergenKey(name)]] as const),
  ...EVIDENCE_KEYS.map((key) => [normalizeRuleText(key), [key]] as const), ...Object.entries(SPECIAL),
]);
/** What a food is sold as: garlic powder is garlic, and peanut butter is peanut. "Raw" and "red" name no other food. */
const FORM = /^(?:butter|oil|milk|flour|powder|white|yolk|seed|protein|paste|juice|starch|syrup|meal|nut|fruit)$/, LOOKS = /^(?:raw|fresh|whole|cow|ripe|cooked|roasted|boiled|fried|grilled|baked|dried|snow|king|red|green|yellow|white)$/;
/** Words of a name that also stand around one, so they end no name: "pine nuts", "raw apples". */
const IN_NAMES = new Set(["tree", "pine", "brazil", "cow", "cows", "raw", "fresh", "whole"]);
const TALK = new Set("every each time times sometimes often usually always lately recently childhood kid child birth life though although unfortunately sadly lol haha sorry kind kinds type types all certain some most many lots much bit well one ones thing things other another anything everything containing contains contain called deadly dangerous huge major minor strong slight ~ namely including include includes included following follows trigger triggers triggered like especially e g eg ie etc".split(" "));
/** "Eggs are fine but shrimp gives me hives", "dairy bloats me so I drink oat milk": each half speaks for itself. */
const HALVES = / (?:(?:but|though|although|while|whereas|because|so|then)(?= )|(?:and|or)(?= (?:i|we|my|it|love|like|dont like|hate|dislike|want|need|eat|prefer|now|then) )) ?/;
/** "Nuts apart from cashews", "kiwi, not mango": what stands behind is no allergy, unless its own half says so. */
const EXCEPT = / (?:except|besides|apart from|aside from|other than|excluding|minus|not)(?: (?:for|to))?(?= )/g, EXCEPTED = /^~/;
/** "No food allergies", "allergies: none", "my kiwi allergy is gone", "undo the kiwi allergy", "a recipe for a kiwi allergy", "if I was allergic to kiwi". */
const NONE = /\b(?:no|zero|without|never had) (?:\w+ )?all?erg|\ball?erg\w* (?:(?:are|is) )?(?:none|nothing|nope|no|na|gone|cured|over|better)\b|\b(?:undo|cancel|clear|drop|off my|off the)\b.*\ball?erg|\bif (?:i|we) (?:was|were|had)\b|\b(?:recipes?|meals?|ideas?) for (?!my|our)/;
/** They had too much of it, or it was one bad plate: "too much chocolate makes me sick", "the chicken last night made me ill". */
const ONE_TIME = /\b(?:too (?:much|many)|last night|yesterday|today|tonight|this (?:morning|week)|undercooked|expired|spoiled)\b/, SURE = /\b(?:always|every time|whenever|all?erg\w*|intoleran\w*|hives|rash\w*|swell\w*|swollen|throat|itch\w*|breath\w*|breathe|anaph\w*)\b/;
/** A taste, a wish or a habit, and no reaction: "I want eggs", "loves salmon". */
const LIKES = /\b(?:(?:dis)?lik(?:es?|ed)|lov(?:es?|ing)|prefers?|enjoys?|wants?|needs?|crav\w+|favou?rites?|foods|goals?|diet|fine|ok|okay)\b/;

function named(part: readonly string[]): readonly string[] {
  for (let words = part; words.length; words = words.slice(1)) {
    for (let end = words.length; end > 0 && words.slice(end).every((word) => FORM.test(word)); end -= 1) {
      const found = NAMES.get(words.slice(0, end).join(" "));
      if (found) return found;
    }
    if (!LOOKS.test(words[0])) return [];
  }
  return [];
}
function namesIn(clause: string): string[] {
  const parts: string[][] = [[]];
  for (const word of clause.split(" ")) {
    if (TALK.has(word) || (AROUND.has(word) && !IN_NAMES.has(word))) parts.push([]); else parts.at(-1)!.push(normalizeRuleText(word));
  }
  return parts.flatMap(named);
}
/** Does it tell of a reaction? "I react badly to kiwi" does too. */
const ill = (words: string): boolean => tellsIllness(words) || /\b(?:react(?:s|ed)?|upsets?(?: my|$))\b/.test(words);
const JOINS = /^(?:and|or|also|plus|too|as|well|to)$/;
/** Of "I'm allergic to eggs, kiwi and nuts" the parts after the first comma are only foods. "I have kiwi, mango and nut allergies" starts with one. "Loves salmon" is no food. */
function onlyFoods(rule: string): boolean {
  const words = rule.replace(/^i have (?:an? )?/, "").split(" ").filter((word) => !JOINS.test(word));
  return words.every((word) => !AROUND.has(word) || IN_NAMES.has(word)) && !LIKES.test(rule) && !(words.length > 1 && /(?:s|ing)$/.test(words[0]) && !namesIn(rule).length);
}
/** The names in a rule that tells of a reaction. "I can't eat kiwi because I'm allergic" has the food in its other half. */
function namesOf(rule: string): string[] {
  if (ONE_TIME.test(rule) && !SURE.test(rule)) return [];
  const halves = halvesOf(rule).filter((half) => !NONE.test(half)), told = halves.filter(ill), names = told.flatMap(namesIn);
  // "I love kiwi but it gives me hives", "I like kiwi but I'm allergic": the food they like is the one.
  const meant = told.some((half) => !/\b(?:not|never|no longer)\b/.test(half) && /^(?:it|they|those|these)\b|^(?:i|we)\b.*\b(?:it|them|those|these)\b|\b(?:all?ergic|intolerant)$/.test(half));
  if (names.length || !(meant || told.some(noFood))) return names;
  return halves.filter((half) => !told.includes(half) && !EXCEPTED.test(half) && (meant || !LIKES.test(half))).flatMap((half) => namesIn(half.replace(LIKES, "i")));
}
const halvesOf = (rule: string): string[] => ` ${rule}`.replace(EXCEPT, " but ~").trim().split(HALVES);
const noFood = (words: string): boolean => words.split(" ").every((word) => AROUND.has(word) || word === "latex" || tellsIllness(word));

/** "Mia's allergic to kiwi", "they're intolerant", "my wife's allergies: shrimp", up to the end of that sentence or to where they speak of themselves. */
const ILL = "(?:all?erg\\w*|intoleran\\w*|c(?:o)?eliac)", SELF = "(?:i['’]?(?:m|ve|d)?|me|we|us|my|mine)", UP_TO = `(?:(?!\\b${SELF}\\b)[^.!?\\n])*?`, TO_END = `[^.!?\\n]*?(?=$|[.!?\\n]|\\b(?:i['’]?(?:m|ve)?|we|mine)\\b)`;
const STARTS = "(?<=^|[.!?,;:\\n(]\\s*|\\b(?:and|but|while|because|since|as|so|for)\\s+)", ONE = `(?:\\w+ )?(?:patients?|guests?|${PEOPLE.source})\\b`, VERB = "(?:\\s+(?:is|are|was|were|has|have|had|can(?:['’]?t|not)|gets?|got)\\b|['’]?s?\\s+all?erg)";
const THEIRS: readonly (readonly [RegExp, (told: string, name?: string) => string])[] = [
  [new RegExp(`${STARTS}(?:s?he|they|(?:my|our|the|h(?:is|er)|their|(?<!\\bas )an?) ${ONE}(?! and (?:i|me)\\b)|${ONE}(?=${VERB}))(?:['’]?s)?\\b(?! (?:found|diagnosed))${UP_TO}\\b${ILL}${TO_END}`, "gim"), () => " "],
  // "What if I'm allergic to kiwi?", "forget that I'm allergic", "I thought I was allergic": nobody's.
  [new RegExp(`(?:\\bwhat if (?:i|we)|(?<=^|[.!?,\\n]\\s*|\\bplease |\\bnow )(?:imagine|pretend|suppose|forget)(?: that| about)? (?:i|we|my|the)|\\b(?:i|we) thought(?: that)? (?:i|we) (?:was|were|had))\\b(?:(?!\\bbut\\b)[^,.!?\\n])*?\\b${ILL}[^.!?\\n]*`, "gim"), () => " "],
  // "Mia's allergic to kiwi", "Tom has a nut allergy". "Kiwi is my worst allergy" is no person.
  [new RegExp(`${STARTS}(?!It|That|This|There|What|Who|My|Our|Every|No|Some|Any)(\\p{Lu}\\p{Ll}+)(?:(?:['’]s| is)(?: \\p{Ll}+)? (?:all?ergic|intolerant|c(?:o)?eliac)| has (?!given|caused|made|always|my)(?:\\p{Ll}+ ){0,3}${ILL}|['’]s (?!my |an? |the )(?:\\p{Ll}+ )?all?erg)${TO_END}`, "gmu"), (told, name = "") => NAMES.has(normalizeRuleText(name)) ? told : " "],
];
/** What they tell of themselves. An allergy of somebody else is no rule for their food. */
export const ownWords = (message: string): string => THEIRS.reduce((text, [re, to]) => text.replace(re, to as never), message.slice(0, 4_000)
  .replace(/\b(?:me and my \w+|my \w+ and (?:i|me))\b/gi, "we").replace(/(?<=^|[.!?,;\n]\s*)(?:just )?(?:same as|like) my \w+,? (?=all?ergic\b)/gi, "I am ").replace(/\b(?:my|our) \w+ is (all?ergic to [^.!?\n]{2,80}?),? (?:and )?(?:so am i|as am i|(?:just )?like me|me too)\b/gi, (all, theirs: string) => theirs.split(/,|\band\b|\bor\b/).every((part) => namesIn(factWords(part)).length > 0) ? `we are ${theirs}` : all));

/** "Allergies: 1. kiwi 2. mango", "Allergies: kiwi / mango" on one line as one list. A heading behind it starts something new: "likes: eggs". */
const HEAD = /(\ball?erg(?:y|ies)\s*[:–—-])([^\n]*)/gi, HEAD_ABOVE = /\ball?erg(?:y|ies|ic(?: to)?)\s*[:–—-]?\s*$/im;
const BUT_FOR = /\bno (?:\w+ )?all?erg(?:y|ies),? (?:except|apart from|aside from|other than|besides)(?: for| to)?(?= )/gi;
/** "No kiwi please, I'm allergic", "drop the shrimp, I'm allergic to it", "I love kiwi but I'm allergic". */
const NO_THANKS = /\b(?:(?:no|drop|skip|remove|leave out|take out)(?: the| all)?|(?:i|s?he|they|my \w+) (?:really )?(?:loves?|likes?|wants?|misse?s?|enjoys?)) (\p{L}[\p{L} ]{2,30}?)(?: please| for me)?,? (?:but |because |since |as |cause )?(?:i['’]?m|i am) (?:(?!not\b|never\b)\p{L}+ )?all?ergic\b(?: to (?:it|them|those|that)\b)?(?! to\b)/giu;
const headingAt = (rest: string): number => { for (const one of rest.matchAll(/[,;.]?\s*\b(\p{L}+(?: \p{L}+)?)\s*:/gu)) if (!NAMES.has(normalizeRuleText(one[1])) && !/^foods?$/i.test(one[1])) return one.index; return -1; };
const asList = (message: string): string => message.replace(/^\s*\d{1,2}[.)]\s+/gm, "").replace(/[,;]\s*(?=(?:\w+ )?all?erg(?:y|ies)\s*:)/gi, ". ").replace(BUT_FOR, "I'm allergic to").replace(NO_THANKS, "I'm allergic to $1").replace(HEAD, (_, head: string, rest: string) => {
  const end = headingAt(rest), own = end < 0 ? rest : rest.slice(0, end);
  return `${head}${own.replace(/\s*[,;/]\s*(?=\S)|(?:^|\s)\d{1,2}[.)]\s+/g, " and ")}${end < 0 ? "" : `. ${rest.slice(end).replace(/^[,;.]?\s*/, "")}`}`;
});
const HOW_BAD = /^(?:severely|severe|mildly|mild|seriously|serious|badly|bad|deadly|anaphyla\w+)$/;
const plain = (words: string): string => words.split(" ").filter((word) => !JOINS.test(word) && !HOW_BAD.test(word)).join(" ");

/** The allergies that they tell of themselves, by name. */
export function allergyNames(message: string): string[] {
  const text = asList(ownWords(message)), rules = foodRulesTold(text).slice(0, 200), above = HEAD_ABOVE.test(text), all = plain(factWords(text));
  /** Does one stand right behind the other? In "allergic to peanuts, I want eggs, chicken" the chicken is on no list. */
  const next = (at: number): boolean => all.includes(`${plain(rules[at]).split(" ").at(-1)} ${plain(rules[at + 1]).split(" ")[0]}`);
  const joined = (from: number, to: number): boolean => rules.slice(from, to).every((one, i) => (ill(one) || onlyFoods(one)) && (from + i + 1 >= to || next(from + i)));
  const found = rules.flatMap((rule, at) => {
    if (ill(rule)) {
      const names = namesOf(rule);
      if (names.length || !noFood(rule) || NONE.test(rule)) return names;
      // "I can't eat kiwi or mango, I'm allergic": the foods stand before it.
      let from = at;
      while (from > 0 && !ill(rules[from - 1]) && next(from - 1) && (from === at || onlyFoods(rules[from]))) from -= 1;
      return rules.slice(from, at).filter((one) => !LIKES.test(one)).flatMap(namesIn);
    }
    // The rest of a list, before or after the word: "Kiwi, mango and garlic allergy", "allergic to eggs, kiwi and nuts".
    const back = rules.slice(0, at).findLastIndex(ill), ahead = rules.findIndex((one, i) => i > at && ill(one));
    return (back >= 0 && !NONE.test(rules[back]) && joined(back, at + 1)) || (ahead >= 0 && !AROUND.has(rules[ahead].split(" ")[0]) && joined(at, ahead + 1)) || (above && joined(0, at + 1)) ? namesIn(rule) : [];
  });
  // "Nuts, not peanuts": one word gave both.
  const spared = rules.flatMap(halvesOf).filter((half) => EXCEPTED.test(half) && !ill(half)).flatMap(namesIn);
  return [...new Set(found)].filter((name) => !spared.includes(name)).slice(0, 20);
}
/** The names that no rule of theirs holds yet. */
export const newAllergies = (message: string, held: Held): string[] => allergyNames(message).filter((name) => !rulesHold([`allergic to ${name.replace("-", " ")}`], held));
/** Can the food rules prove that chicken is free of this one? If not, nearly every food starts as "Not verified". */
export const provesOthers = (name: string): boolean => EVIDENCE_KEYS.includes(name) || provenDifferentFood(name, "Water");
