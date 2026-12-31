/**
 * The foods that somebody leaves out with no illness behind it, "I don't eat pork", as names for one card. Pure. Only the food
 * groups here: a rule holds each of them in every dish, and "No pork" also holds bacon. Any other food goes on the Avoid list
 * (lib/profile/local-avoid-command.ts). It has to be a plain "never": "I don't eat eggs today" and "no pork, but bacon is fine" give none.
 */
import { foodRulesTold, tellsIllness } from "@/lib/coach/rule-told";
import { ownWords } from "@/lib/server/coach-turn/allergy-names";
import { rulesHold, type Held } from "@/lib/server/coach-turn/rules-held";

const GROUPS: Readonly<Record<string, readonly string[]>> = {
  pork: ["pork"], beef: ["beef"], egg: ["egg"], eggs: ["egg"], fish: ["fish"], shellfish: ["shellfish"], seafood: ["fish", "shellfish"], "sea food": ["fish", "shellfish"],
  dairy: ["dairy"], soy: ["soy"], soya: ["soy"], soybeans: ["soy"], peanut: ["peanut"], peanuts: ["peanut"], nuts: ["tree-nut", "peanut"], "tree nuts": ["tree-nut"],
  sesame: ["sesame"], "sesame seeds": ["sesame"], wheat: ["wheat"], gluten: ["gluten"],
};
/** What belongs to each: who still eats one of these leaves out no whole group. */
const PARTS: Readonly<Record<string, string>> = {
  pork: "pork|bacon|ham|prosciutto|pancetta|sausages?|salami|pepperoni|chorizo|ribs|lard|gelatine?|jerky|hot ?dogs?", beef: "beef|veal|steaks?|burgers?|broth|gelatine?|jerky|brisket|meatballs?|tallow",
  egg: "eggs?|(?:egg )?(?:whites?|yolks?)|baked|baking|mayo(?:nnaise)?", fish: "fish|salmon|tuna|cod|sardines?|trout|anchov(?:y|ies)|mackerel|herring|halibut|tilapia|sushi|omega 3|shrimps?|prawns?",
  shellfish: "shellfish|seafood|shrimps?|prawns?|crabs?|lobsters?|scallops?|mussels?|oysters?|clams?|squid|calamari|octopus", dairy: "dairy|cheese|butter|ghee|milk|yogh?urts?|whey|cream|kefir|casein|feta|mozzarella|parmesan|cheddar|ricotta|brie",
  soy: "soy|tofu|edamame|miso|tempeh|lecithin", peanut: "peanuts?|nuts|almonds?|cashews?|walnuts?|pistachios?|pecans?|hazelnuts?|macadamias?", "tree-nut": "(?<!pea)nuts|almonds?|cashews?|walnuts?|pistachios?|pecans?|hazelnuts?|macadamias?", sesame: "sesame|tahini|hummus",
  wheat: "wheat|bread|pasta|spelt|sourdough", gluten: "gluten|bread|pasta|spelt|sourdough|oats|beer|rye|barley",
};
/** From a word that takes back to the food, and nothing in between that rules it out: "but bacon is fine", "I love salmon", "likes: eggs". */
const UP_TO = "(?:(?!\\b(?:dont|doesnt|not|never|no|cant|cannot|wont|without|nor|or anything|if|avoid|avoiding|hate)\\b)[^.!?\\n]){0,60}?\\b", BACK = "\\b(?:but|though|although|however|only|just|except\\w*|besides|aside from|apart from|other than|excluding|minus|(?:i|we) (?:(?:do|can|still|will|also|really|sometimes|always) )*(?:eat|have|drink|love|like|enjoy|take)|(?<!dont |not |never )likes?|favou?rites?)\\b";
/** "Oat milk" is no milk and "turkey bacon" no pork: the first word says what it is. */
const SWAPS = /\b(oat|almond|coconut|soy|rice|cashew|hemp|pea|cocoa|peanut|nut|rye|corn|turkey|chicken|beef|lamb|vegan|vegetarian|plant(?: based)?) (?:milk|butter|cheese|cream|yogh?urt|bread|noodles|pasta|bacon|ham|sausages?|burgers?|jerky|ribs|broth|steaks?|meatballs?|hot ?dogs?|salami|pepperoni|tofu)\b/g, FREE = /\b(?:gluten|dairy|egg|soy|nut|wheat|lactose) free(?: \w+)?/g;
const eatsPart = (text: string, name: string): boolean => new RegExp(`${BACK}${UP_TO}(?:${PARTS[name]})\\b|(?<!\\b(?:is|are) )\\b(?:${PARTS[name]})\\b(?: (?!(?:and|but|though|or|dont|not|no)\\b)\\w+){0,3}? (?:fine|ok|okay|good|great|alright|allowed)\\b`).test(text);
const STARTS = new RegExp("^(?:(?:i|we) (?:(?:really|just|simply|also|still|personally) )*(?:(?:dont|never|no longer) (?:ever )?(?:eat|have|touch)|cant (?:eat|have)|avoid|quit(?: eating)?|stopped eating|gave up|cut out)"
  + "|(?:i|we) (?:am|are) (?:off|avoiding|not eating|no longer eating)|(?:i|we) have (?:given up|cut out|quit|stopped eating)|avoid|(?:(?:and|also) )?(?:dont|never) eat|(?:and|or|nor|neither|also)|no) ");
const WHY = / (?:because|since|so|but|and (?=(?:i|we|my)\b)|when i was|as an? (?=(?:muslim|jew|hindu|buddhist|christian|vegan|vegetarian)\b)|for the (?=(?:planet|climate|environment|animals)\b))\b.*$/;
const ENDS = / (?:for me|at all|guys|or (?:anything|stuff) like that|any ?more|any longer|ever|either|too|please|thanks|now|from now on|these days|in general|in my family|in (?:our|this) (?:family|house|home)|(?:last|this) (?:week|month|year)|(?:(?:a|an|one|two|three|four|five|ten|\d+|few|some|many|couple|of) )*(?:weeks|months|years?) ago|for (?:religious|ethical|health|medical|personal|moral) reasons)$/;
/** Not always, or not all of it. The food behind the exception would go too, so no card guesses. */
const AT_TIMES = /\b(?:today|tonight|yet|left|until|unless|except|besides|apart from|other than|sometimes|often|usually|mostly|together|but (?:i|we) do (?:at|on|in|when|if)|weekdays?|weekends?|r[au]n out)\b/, FOR_NOW = /\b(?:avoid(?:ing)?|cant|off) .*\b(?:this (?:week|month|year)|now$)/;
/** The same rule in other words, as the words that `foodRulesTold` and `STARTS` know. */
const SAME: readonly [RegExp, string][] = [
  [/\b(i|we)(?: won['’]?t| will (?:not|never)|['’]ll never| refuse to| must not| do(?: not|n['’]?t) (?:do|consume)(?= (?:pork|beef|eggs?|fish|seafood|shellfish|dairy|soy|nuts|gluten|wheat)\b)) ?(?:ever )?(?:eat )?/gi, "$1 don't eat "],
  [/\b(?:i['’]?m|i am) not allowed (?:to (?:eat|have) )?/gi, "I don't eat "], [/\b(i|we)(?:['’]ve| have)(?:n['’]?t| not| never) (?:ever )?(?:eaten|had|touched) (.{3,40}?)(?: (?:in|for) (?:\w+ ){0,3}years| since \d{4}| in my life)(?=\W*$|[.,!?;])/gi, "$1 don't eat $2"],
  [/\b(i|we)(?:['’]ve| have) never eaten /gi, "$1 don't eat "], [/\b(i|we) can eat (?=no )|\b(i|we) eat no /gi, "$1$2 don't eat "], [/\b(i|we)(?: can)? eat (?:everything|anything) (?:but|except(?: for)?|apart from|besides) /gi, "$1 don't eat "],
  [/\b(i|we) (?:(?:stay|keep|steer) (?:away|clear) (?:from|of)) /gi, "$1 avoid "], [/^\s*(?:please )?(?:don['’]?t|do not|never) eat /gi, "I don't eat "], [/^\W*(\w+(?: \w+)?) (?:is|are) (?:strictly )?(?:off[- ]limits|a no|not allowed)(?: for (?:me|us))?(?=\W*$|[.,!?;])/gi, "I don't eat $1"],
  [/\b(?:i['’]?m|i am) (pork|beef|dairy|egg|soy|nut|gluten)[- ]free\b/gi, "I don't eat $1"], [/\beither (?=\w+ or\b)/gi, ""], [/(?<!\beat) (?:and|or|nor) (?:(?:do(?:n['’]?t| not)|never) )?drink\b[^.,!?;\n]*/gi, ""], [/\b(i|we) eat neither (\w+) nor /gi, "$1 don't eat $2 or "],
  [/\beat (?:anything|food|things) (?:with|containing|that (?:has|have|contains?)) /gi, "eat "],
  // Each half of "I don't eat pork and I don't eat beef" is a rule.
  [/,? and (?=(?:i|we)(?:['’]m| am| are)? (?:do(?:n['’]?t| not)|never|avoid|can(?:['’]?t|not)|not eating|off)\b)/gi, ". "],
];
/** "No pork, no beef" is the whole message. "No eggs in the fridge" is none. */
const NAMED = `(?:any )?(?:${Object.keys(GROUPS).join("|")})`, ONLY_NO = new RegExp(`^\\W*(?:(?:oh|ok|and|also|plus|please|so),? )*(?:no|zero|neither) (${NAMED}(?:(?:,? (?:and|or|nor)|,)(?: no| zero)? ${NAMED})*)(?: (?:please|for me|for us|at all|thanks|though))*\\W*$`, "i");
/** They ask about it, somebody else says it, or they never said it. A rule of the doctor counts. */
const NO_RULE = [/\bwhat if (?:i|we)\b[^.!?\n]*/gi, /\b(?:should|shall|can|could|would|may|must|do) (?:i|we) (?:(?:just|really|also|ever) )*(?:avoid|quit|stop|cut out|give up)\b[^.!?\n]*/gi, /\bif (?:i|we) (?:(?:just|really|also|ever) )*(?:avoid\w*|quit|stop\w*|cut out|g[ai]ve up)\b[^.!?\n]*/gi,
  /\b(?:never|did ?n['’]?t|did not) (?:said|say|told you|tell you|mean)\b[^.!?\n]*/gi, /\bnot (?:true )?that (?=(?:i|we)\b)[^.!?\n]*/gi,
  /\b(?:my (?!doctor|dr|gp|allergist|diet|nutrition|physician|trainer|coach)\w+|s?he|they|(?:a |my )?friends?) (?:\w+ )?(?:says?|said|saying|told me|tells me)\b[^.!?\n]*/gi];
/** "I don't eat pork. Eggs and fish." goes on with something else, "Nor beef." with the same. */
const ON = /^\W*(?:and|or|nor|also|no|neither|plus|same|avoid|zero)\b|\b(?:i|we|i['’]?m|i['’]?ve|my)\b/i;
/** None of it is there, or only a kind of it: "eggs with yolk", "it is too expensive". */
const NOT_THE_RULE = new RegExp(`\\b(?:${Object.keys(GROUPS).join("|")}) (?:with|without|from(?! now on)|that|which)\\b|\\b(?:none left|sold out|out of stock|too expensive)\\b|\\bnow,? i\\b.*\\blater\\b`);

function namesOf(rule: string, open: boolean): string[] | null {
  if (AT_TIMES.test(rule) || FOR_NOW.test(rule)) return null;
  let words = rule.replace(WHY, "");
  while (ENDS.test(words)) words = words.replace(ENDS, "");
  const list = words.replace(STARTS, "");
  if (list === words && !open) return null;
  const foods = list.split(/ (?:and|or|nor) /).map((one) => one.replace(/^(?:(?:any|no|also) )+/, "").replace(/ products?$/, ""))
    // "Pork beef or fish" has no comma.
    .flatMap((one) => !GROUPS[one] && one.split(" ").every((word) => GROUPS[word]) ? one.split(" ") : [one]);
  // A longer part is talk and no food: "I eat chicken and fish".
  return foods.every((one) => GROUPS[one] || (one.split(" ").length < 3 && !/\b(?:i|we|eat|love|like|want|is|are)\b/.test(one))) ? foods.flatMap((one) => GROUPS[one] ?? []) : null;
}
/** The names on the card: "I don't eat eggs or fish" gives egg and fish. */
export function leavesOut(message: string): string[] {
  const own = SAME.reduce((text, [re, to]) => text.replace(re, to), NO_RULE.reduce((text, re) => text.replace(re, " "), ownWords(message).replace(ONLY_NO, (_, foods: string) => `I don't eat ${foods.replace(/\b(?:no|zero) /gi, "").replace(/ nor /gi, " or ")}`)));
  const text = own.split(/(?<=[.!?])\s+/).filter((one, i) => i === 0 || ON.test(one)).join(" "), all = own.toLowerCase().replace(/['’]/g, "").replace(/[^\w.,;!?\n]+/g, " ").replace(FREE, "").replace(SWAPS, "$1");
  if (NOT_THE_RULE.test(all)) return [];
  let open = false;
  return [...new Set(foodRulesTold(text).slice(0, 40).flatMap((rule) => {
    const names = tellsIllness(rule) ? null : namesOf(rule, open);
    open = names !== null;
    return names ?? [];
  }))].filter((name) => !eatsPart(all, name));
}
/** The ones that no rule of theirs holds yet: a vegan needs no card for eggs. */
export const newLeavesOut = (message: string, held: Held): string[] => leavesOut(message).filter((name) => !rulesHold([`i dont eat ${name.replace("-", " ")}`], held));
