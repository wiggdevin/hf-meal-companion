/** Food that a description names beside the product. "Great on croissants" is a suggestion: no croissant is in it. "Served with a bagel" is not. */
import { BAKED, DISH, MILKY } from "@/lib/shopping/dishes";
import { only } from "@/lib/shopping/known-words";
import { isMeal, isStaple, OF_IT } from "@/lib/shopping/what-it-is";

const FILL = "it|them|this|an?|the|your|alone|warm|cold|hot|chilled|when|straight|just|well|nicely|beautifully|perfectly|generously|great|perfect|or|as|dip|marinade|topping|swap|substitute|snack|spread|addition|companion|some|lots|(?:one|cup)[\\s-](?:to|for)[\\s-](?:one|cup)|1:1", ONTO = `\\s(?:(?:${FILL}),?\\s){0,7}?(?:for|on|onto|in|into|with|over|to|as):?\\s`;
const NICE = "great|perfect|ideal|best|good|delicious|lovely|excellent|wonderful|amazing|fantastic|tasty|yummy", ROLE = "swap|substitute|alternative|replacement|replacer|stand-in|dip|marinade|topping|filling|base|companion|partner|match|addition|slice";
const DO = "spoon|shake|whisk|simmer|fold|used?|try|enjoy|sprinkle|spread|schmear|smear|slather|drizzle|pour|toss|dip|dunk|stir|mix|blend|add|serve|scoop|crumble|grate|shred|slice|splash|pile|brush|melt|cook|swap|bake";
const LIKE = "\\b(?:cooks?\\sand\\stastes?|tastes?|soft|light|fluffy|feels?|looks?|smells?|crunchy|chewy|holds?(?:\\s\\w+)?|melts?|bakes?|just|much|exactly)\\slike\\s";
/** "Great on", "a swap for", and what to do at the start of a sentence. Not "a base of", "a drizzle of" and "our patty goes on": there it is in it. */
const CUE = `(?<![\\p{L}\\d])(?:${NICE})${ONTO}|(?:\\bas\\s(?:an?|your|the)\\s|(?:${NICE})\\s|^\\W*(?:(?:an?|the)\\s)?)(?:(?:${NICE})\\s)?(?:${ROLE})\\s(?:for|to)\\s|^\\W*(?:(?:then|or|just|simply)\\s)?(?:${DO}|goes|pairs?|works?|melts?)(?<!\\b(?:stir|mix|blend|add)(?=\\sin\\s))${ONTO}|\\b(?:then|or|just|simply|can|to)\\s(?:${DO})(?<!\\b(?:stir|mix|blend|add)(?=\\sin\\s))${ONTO}|\\badds\\s(?:[\\p{L}-]+\\s){1,4}?to\\s|^\\W*(?:for|bakes?|makes?)\\s|${LIKE}`;
/** The words that such a suggestion can name. Sushi is fish for the rules, and here a word to say what to eat it with. Flour is never beside it. */
const NAMED = `cookies\\s(?:and|&|n['’]?)\\scream|${DISH}|${BAKED}|${MILKY}|sushi|soy\\ssauce|tahini|paella|pad\\sthai|satay|pretzels?|pitas?|udon|scampi|katsu|sandwich(?:es)?`, BESIDE = only(`(?!(?:[\\p{L}-]+\\s){1,3}flour)(?:${NAMED})`);
/** What it is eaten with, word by word: "a toasted", then "bagel", "rice bowls". Read in code and not in one pattern: with these lists three times in it, the first use of the pattern held a server for seconds. */
const HOW = /(?:overnight|next|basmati|jasmine|raw|quick|nut|smoothie|all[\s-]purpose|an?|your|some|any|all|more|fresh(?:ly)?|hot|warm|cold|crispy|crunchy|flaky|soft|fluffy|creamy|grilled|toasted|baked|roasted|fried|regular|favou?rite|homemade|the\s(?:best|perfect)|great|perfect|delicious|real|plain|wheat|dairy|scrambled|sweet|savou?ry|dipping|baking|making|\d+|one|two|three|four|six|large|small|thin|vegan|veggie|(?:gluten|dairy|egg)[\s-]free)\s/iuy, WHAT = new RegExp(`(?:cookie\\sdoughs?|(?:pizza|pie)\\scrusts?|sushi\\srolls?|${NAMED}|tacos?|wings|burgers?|ribs|salads?|rice|fries|stir[\\s-]?fr(?:y|ies)|soups?|stews?|wraps?|bowls?|smoothies?|shakes?|oatmeal|porridge|oats|yogh?urt|granola|desserts?|fruits?|berries|vegetables?|veggies|carrots|celery|apples?|avocado|chips|s['’]mores|gravies|doughs?|turkey|nachos|quesadillas?|burritos?|fajitas?|enchiladas?|curr(?:y|ies)|meats?|chicken|steaks?|tofu|eggs?|potato(?:es)?|cheeses?|ice\\screams?|brownies?|cocktails?|drinks?|tea|milk|water|juice|wine|sauces?|dips?|dressings?|marinades?|casseroles?|popcorn|broccoli|cauliflower|kale|spinach|mushrooms|tomato(?:es)?|beans|corn|quinoa|meatballs|meatloaf|olives|pickles|jam|cereals?|treats|snacks?|baking|cooking|grilling|hot\\sdogs?|pies?|tarts?|scones?|puddings?|(?:cheese\\s)?boards?|trifles?|mash|roasts?|flour|yorkshire|fish|sundaes?|slices|butter|mayo(?:nnaise)?|bacon|beef|cream|pb&j)(?![\\p{L}\\d])`, "iuy");
const NEXT = /(?:,\s(?:and\s|or\s)?|\s(?:and|or|&)\s)(?:(?:in|on|over)\s)?/iuy, END = /\s*(?:$|[–-]|(?<=\s)(?:for|or|to|as|when|before|after|with|too|and\s(?:more|beyond|other|others|so|much|even|also|is|it|makes?|melts?|tastes?|bakes?|as|in|on|with|for|straight|top|toast)|in\s(?:any|your|all|every|most|baking|cooking|recipes)|if|because|but|without)\b)/iuy, COMMA = /\s*,(\s(?:and\s|or\s)?)?/iuy;
/** Where the pattern ends when it starts at `at`, or -1. */
const behind = (pattern: RegExp, text: string, at: number): number => { pattern.lastIndex = at; return pattern.test(text) ? pattern.lastIndex : -1; };
function itemEnd(text: string, from: number): number {
  const starts = [from];
  for (let at = behind(HOW, text, from); at > 0 && starts.length < 4; at = behind(HOW, text, at)) starts.push(at);
  // "Hot dogs" is one word here, though "hot" can stand before another.
  for (const start of starts.reverse()) {
    let end = behind(WHAT, text, start);
    if (end < 0) continue;
    for (let more = 1; more < 3 && /\s/.test(text[end] ?? ""); more++) { const next = behind(WHAT, text, end + 1); if (next < 0) break; end = next; }
    return end;
  }
  return -1;
}
/** Only what comes right behind it, and only when each word is known: in "perfect for lunch: turkey on sourdough" the bread is in it. */
function foodsEnd(text: string, from: number): number {
  const ends: number[] = [];
  for (let at = from; at >= 0 && ends.length < 9;) { const end = itemEnd(text, at); if (end < 0) break; ends.push(end); at = behind(NEXT, text, end); }
  return ends.reverse().find((end) => { COMMA.lastIndex = end; const comma = COMMA.exec(text); return comma ? !comma[1] || itemEnd(text, COMMA.lastIndex) < 0 : behind(END, text, end) >= 0; }) ?? -1;
}
/** `cue` has to end where the food starts, so for each word that starts one it is looked for in what stands before. */
function withoutTips(text: string, cue: RegExp, instead: (cue: string, foods: string) => string): string {
  let out = "", done = 0;
  for (const { index } of text.matchAll(/(?<=\s)\S/gu)) {
    const end = index < done ? -1 : foodsEnd(text, index);
    if (end < 0) continue;
    cue.lastIndex = done; const found = cue.exec(text.slice(0, index));
    if (found) { out += text.slice(done, found.index) + instead(found[0], text.slice(index, end)); done = end; }
  }
  return out + text.slice(done);
}
const SUGGESTED = new RegExp(`(?:${CUE})$`, "giu"), LIKENED = new RegExp(`${LIKE}$`, "giu");
/** "Tastes just like butter", "swap 1:1 for butter": all of it is what it is compared with. "Use it wherever you would use regular mayo." */
const PUT_ON = /\b(?:on|onto|over|into)\s$/i, COMPARED = /\b(?:like|swaps?|substitute|replacement|replacer|alternative)\b/i, WHEREVER = /\b(?:wherever|anywhere|everywhere|any\s(?:way|time|place)|just\sas|(?:exactly\s)?(?:how|as|like))\s(?:you\s?(?:['’]d|would|normally|usually)\s)(?:\w+\s){0,2}?(?:use|eat|cook|bake|enjoy)\s(?:(?:regular|normal|real|any|your|the|traditional|dairy|wheat)\s){0,2}[\p{L}]+(?:\s(?:cheese|cream|pasta|milk|bread|flour))?/giu;
/** With one of these it does come with it: "Enjoy it with the crackers in the box". */
const COMES = /\b(?:comes?|includ\w+|inside|enclosed|provided|supplied|packed|separate\w*|box|bag|kit|both|pack(?:et|age)?s?|pouch|sachet|side|choice|already|we|because|in\severy\s(?:bite|spoon\w*|cup|tray|jar)|whole\spieces)\b/i;
/** A description without what it only suggests. "Perfect for lunch with croutons" still has croutons. A sentence without an end is none. */
export function withoutSuggestions(text: string, title: string): string {
  if (isMeal(title)) return text;
  const tips = isStaple(title) ? SUGGESTED : LIKENED;
  return text.replace(/[^.!?;•|\n]+/g, (said) => said.length > 600 || COMES.test(said) ? said : withoutTips(said, tips, (cue, foods) => cue + (COMPARED.test(cue) || PUT_ON.test(cue) ? "meal" : foods.replace(BESIDE, "meal"))).replace(WHEREVER, " "));
}

/** "Served with a bagel", "on a toasted bun". Not "with gluten free toast". "Comes with free crackers" costs nothing, and is still of wheat. */
const comesWith = (words: string, but: string) => new RegExp(`\\b(?:(?:comes?|served|topped|finished|garnished|stuffed|filled|layered|sandwiched|wrapped|packed|loaded|includes?|including|rolled|dipped|crusted|coated|paired|accompanied|tucked|nestled|stacked|piled|plated)\\s(?:(?!${but}\\b)[\\p{L}\\d'’-]+,?\\s){0,6}?|(?:on|between)\\s(?:(?:a|an|our|two|toasted|fresh(?:ly)?|baked|soft|warm|crusty|thick|white|brown|rye|slices?|of|whole)\\s){1,5}|(?:in|inside)\\s(?:a|an|our|two)\\s(?:[\\p{L}-]+\\s){0,2}?(?=(?:buns?|bagels?|tortillas?)(?![\\p{L}\\d])))(?:${words})(?![\\p{L}\\d])`, "giu");
const WITH_BREAD = comesWith(BAKED, "(?:(?:gluten|wheat)[\\s-]free|gf)"), WITH_SWEETS = comesWith(MILKY, "(?:(?:dairy|milk)[\\s-]free|vegan)"), WITH_POKE = comesWith("poke", "vegan");
export const cameWith = (text: string): string => text.replace(WITH_BREAD, "$& wheat").replace(WITH_SWEETS, "$& milk").replace(WITH_POKE, "$& fish");

/** "Six gluten free cookies and six classic cookies" in one box. */
const A_REGULAR_ONE = /(?:\d|\b(?:one|two|three|four|six|half|and|plus))\s(?:regular|classic|traditional|ordinary|normal|standard|original|wheat)\s$/i;
/** On a name that says "gluten free" every bread that is not said to be so is of wheat: "Meatballs over spaghetti", "Bread roll included". `own`: what the product itself is. */
const ANY_BREAD = new RegExp(`((?:(?:gluten|wheat)[\\s-]free|\\bgf)\\s(?:(?!(?:with|and|plus|over|on|in|or|of|to|for|from|a|an|the|your|our)\\s)[\\p{L}&'’-]+\\s){0,3}?|\\b(?<!\\b(?:not|never|complete|enough)\\s)(?:no|without|instead\\sof|than|replaces?|skip|zero|miss(?:ed|ing)?|like|swap)\\s(?:(?:any|the|more|all|your|usual|real|actual|regular|normal|ordinary|traditional|classic|wheat|white|soggy|boring|store-?bought)\\s){0,2}?)?(?<![\\p{L}\\d])(?:${BAKED}|cones?|(?<=\\bon\\s)(?:white|rye|wheat)|(?<=\\b(?:with|and|add)\\s(?:(?:an?|two|\\d+)\\s)?(?:[\\p{L}-]+\\s)?)(?<!\\b(?:sushi|maki|summer|paper|swiss|cabbage|tuna|salmon)\\s)rolls?|(?<=\\b(?:kaiser|hawaiian|crusty|sub|hoagie|potato|pretzel|slider|sandwich|warm|soft|yeast)\\s)rolls?|(?<=\\b(?:with|and|half|includes)\\s(?:an?\\s)?(?:[\\p{L}]+\\s)?)sandwich(?:es)?)(?![\\p{L}\\d]|\\s(?:machines?|makers?|stones?|ovens?|cutters?|irons?|pans?|tins?|jars?|knife|racks?|moulds?|molds?|stands?)(?![\\p{L}-])|${OF_IT.replace("|toppings?", "")})`, "giu");
export const withWheat = (words: string, own?: ReadonlySet<string>): string => words.replace(ANY_BREAD, (said: string, free: string | undefined, at: number, all: string) => free || (own?.has(said.toLowerCase().replace(/s$/, "")) && !A_REGULAR_ONE.test(all.slice(Math.max(0, at - 40), at))) ? said : `${said} wheat`);
