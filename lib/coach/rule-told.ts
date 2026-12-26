/**
 * The allergies and diets that somebody tells of themselves: "I'm allergic to kiwi", "Kiwi gives me hives",
 * "I don't eat pork", "I went vegan". The coach keeps none of them in its memory, so its reply has to say where they
 * belong (`honest` in lib/coach/learn.ts). Pure. A list of the ways to say it, not of all food talk: "I can't eat that
 * much", "a vegan burger" and "my son is allergic" tell no rule of this person.
 */
import { factWords, namesFood } from "@/lib/coach/fact-rules";
import { ASKS_TO_KEEP, DIET, PEOPLE, QUESTION } from "@/lib/coach/learn-words";

/** "I'm" and "we're" in full: without its apostrophe "we're" would read "were". */
const inFull = (text: string): string => factWords(text.replace(/\b(we)['’]re\b/gi, "$1 are"))
  .replace(/\bi ?m\b/g, "i am").replace(/\bive\b/g, "i have").replace(/\bweve\b/g, "we have").replace(/\bdo not\b/g, "dont").replace(/\bcan ?not\b/g, "cant");
const LITTLE = "(?:(?:a|an|the|also|both|all|just|really|very|so|too|still|now|actually|already|always|only|strictly|strict|fully|quite|super|severely|severe|deathly|highly|extremely|seriously|serious|badly|bad|mildly|mild|terribly|bit|little|new|known|got|currently|unfortunately|sadly|ever|even|life ?long|100|half) )*";
const ALLERGIC = "(?:all?[ei]r?g[a-z]{0,2}(?:c|ck|k)|intolerant|hypersensitive|c(?:o)?eliac)", ALLERGY = "(?:all?erg(?:y|ies)|intolerances?|sensitivit(?:y|ies)|c(?:o)?eliac(?: disease)?|anaph\\w*|anaf\\w*|epi ?pens?)";
/** Nobody eats these, or they are a joke: "I'm allergic to cats", "to penicillin", "to mornings". */
const NOT_EATEN = /\b(?:season\w*|pollen|grass|ragweed|hay|dust|mites?|mou?lds?|cats?|dogs?|pets?|horses?|animals|fur|bees?|wasps?|insects?|stings?|latex|nickel|metals?|adhesives?|plasters?|perfumes?|soaps?|sun\w*|cold|heat|penicillin|amoxicillin|\w+(?:cillin|mycin)|antibiotics?|sulfa|ibuprofen|aspirin|codeine|drugs?|medic\w*|mornings?|mondays?|people|work|exercise|burpees|cardio|stairs|gyms?|(?:runn|train|work|cook|clean|lift|jogg|walk|swimm|cycl|exercis|wak|study|los|be|do|gett|go|sitt|sweat)ing|something|anything|nothing)\b/;
/** The doctor, the pill or the settings: about allergies, and no allergy is told. */
const ABOUT_THEM = "(?! (?:meds?|medic\\w*|pills?|tablets?|tests?|tested|season|shots?|clinic|ward|doctor|specialist|nurse|appointment|section|settings?|list|page|card|info\\w*|free))";
const MAYBE = /\b(?:maybe|might|perhaps|wonder(?:ing)?|not sure|unsure|think i|used to|outgr[eo]wn?|(?:know|check|tell|see|sure|happens?|find out) (?:if|whether|what|which)|(?:no longer|not|never) (?:an? )?(?:all?erg\w*|intolerant|c(?:o)?eliac))\b/;
const END = "(?=$| (?:and|or|but|so|because|cause|since|now|nowadays|these|for (?:health|religious|ethical|years|months|\\d|a |the |my )|by|due|as|too|also|again|at home|here|btw|please|diet|person|household|(?:meat|food)(?=$| (?:and|or|only)\\b)|last|this|from|what|whats|how|can|any|which|where|if|with(?! my)|who)\\b)";
/** Behind these no food is ruled out: "I can't eat the rice, it's gone", "I can't eat 200 g of rice", "I don't eat much meat". */
const SOME = /^(?:the|that|this|these|those|it|them|my|your|his|another|more|so|too|as|enough|much|many|a|an|any ?more|out|late|before|after|until|when|\d+)\b/;
const A_TIME = /\b(?:breakfast|lunch|dinner|supper|snacks?|mornings?|evenings?|nights?|before|after|late|early|between|until|every|enough|much|a lot|often|always|usually|sometimes|once|twice|at (?:work|the|my)|\w+days?(?<!today|yesterday))\b/;
const I = "\\b(?:i|we|and|but) ", CANT = `(?:(?:cant|must not|mustnt|shouldnt|should not|may not|(?:am|are) not (?:allowed|supposed|able) to|(?:am|are) forbidden to) ${LITTLE}(?:eat|have|drink|touch|tolerate|digest|stomach|handle|do|process|take)|(?:dont|never|no longer) ${LITTLE}(?:eat|touch|tolerate|digest|consume|do)|(?:have )?(?:stopped|quit|gave up|given up) (?:eating|having|drinking)|(?:am|are) not allowed)`;
const AVOIDS = `(?:(?:(?:have|need|ought|try|want|am trying|told) to |must |should |always )?avoid|(?:am|are) avoiding|(?:am|are|went|have been) off|(?:have )?(?:quit|gave up|given up|cut out)|(?:am|are) cutting out|(?:can )?eat (?:everything|anything) (?:but|except)|(?:am|are) not a|eat no|(?:am|are) (?:\\w+ )?sensitive to)`;
const RULED_OUT = [new RegExp(`${I}${LITTLE}(?:${CANT}|${AVOIDS}) (?:(?:any|all|of|most|real|regular|normal|cows?|raw) )*(.+)`), /\b(?:doctor|gp|allergist|dieti[ct]ian|nutritionist)\b.* (?:avoid|no more|not to (?:eat|have)|off) (.+)/, /^(?:(?:please|also|and) )*(?:never|dont ever|stop) (?:give|giving|suggest|suggesting|put|putting|add|adding) (?:me )?(.+)/, /\bi only eat (fish|plants|vegetables)$/, /^(?:(?:and|also|so|please|absolutely|strictly) )*(?:no|zero) (.+?) (?:for me|for us|ever|at all)\b/];
const MILK = /^(?:\w+ )?(?:milk|dairy)\b/;
/** What stands before "allergy" in its name: "kiwi", "tree nut". Not "remove my" or "tell me about". */
const NAME = "(?:(?!(?:no|not|dont|never|i|we|have|has|had|delete|remove|add|change|edit|update|tell|show|what|whats|which|about|are|is|my|our|with|without|any|an?|the|for|and|or|of|to|me)\\b)[a-z]+ )", HELLO = "(?:(?:fyi|btw|hey|hi|hello|and|also|yes|remember|note) )*";
const IS_ALLERGIC = [
  new RegExp(`${I}${LITTLE}(?:am|are|have been|was diagnosed(?: as| with)?|have) ${LITTLE}${NAME}?${ALLERGIC}\\b(?<rest>.*)`), new RegExp(`(?:^${HELLO}|\\b(?:i|we) (?:[a-z\\d]+ ){1,8}(?:and|but|also|plus) )${LITTLE}${NAME}?${ALLERGIC}\\b(?<rest>.*)`),
  new RegExp(`\\b(?:(?:i|we) ${LITTLE}(?:have(?! (?:no|to)\\b)(?: (?:[a-z\\d]+ ){1,4}(?:and|plus)(?= an? ))?|carry|suffer from|live with)|with(?! (?:no|friends|people)\\b)|because of|due to) ${LITTLE}(?:(?:my|our) )?${LITTLE}(?<what>${NAME}{0,3}?)${ALLERGY}\\b${ABOUT_THEM}(?<rest>.*)`),
  new RegExp(`\\b(?:remember|note|given|considering|about|know) (?:my|our) ${LITTLE}(?<what>${NAME}{1,3}?)${ALLERGY}\\b${ABOUT_THEM}(?<rest>.*)`), new RegExp(`^${HELLO}(?:my )?${LITTLE}(?<what>${NAME}{1,3}?)${ALLERGY}${END}`),
];
/** Whose allergy it is, when it is not theirs: "My son has a nut allergy", "for someone allergic to nuts". "My son and I are allergic" is theirs too. */
const NOT_THEIRS = /\b(?:my|our|a|the|for|his|h[ei]r|their) (?:\w+ )?(?:son|daughter|kids?|child(?:ren)?|wife|husband|partner|girlfriend|boyfriend|friends?|guests?|mom|mum|dad|mother|father|brother|sister|roommate|dogs?|cats?|client|colleague|someone|somebody|people|anyone|everyone)\b(?! and (?:i|me)\b)|\b(?:s?he|they|someone|somebody|people) (?:is|are|has|have|with|who)\b/;
const EATS_SO = new RegExp(`${I}(?:(?:am|are|eat|keep|follow|been|have|went|go|going|gone|turned|become|became|need|want|to|be|on|trying|started|doing|living|live|a|an|the|now|also|only|strictly|strict|fully|mostly|mainly|still|both|all|just|really|currently|always|100|new|as) )+${DIET}s?${END}`);
/** One word is the whole answer: "Vegan", "Diet: vegan", "Vegan here". */
const JUST_THAT = new RegExp(`^(?:(?:yes|yep|yeah|diet|just|strict|strictly|from (?:today|now)|as of (?:today|now)) )*${DIET}(?: (?:here|btw|diet|person|for \\w+ \\w+))?$`);
const SOMETIMES = /\b(?:sometimes|mostly|usually|often|most (?:days|of)|on \w+days|\w+ (?:a|per) (?:day|week|month)|twice|once|chef|blogs?)\b/;
const REACTS = "(?:hives|break(?:s|ing)? out|rash\\w*|itch\\w*|swell\\w*|swollen|tingl\\w*|bloat\\w*|vomit\\w*|puk(?:e|es|ing)|throw(?:s|ing)? up|nause\\w*|cramps?|diarrh\\w*|sick(?! of)|ill|unwell|migraines?|headaches?|stomach ?aches?|heartburn|reactions?|gas|gassy|anaph\\w*|anaf\\w*)";
const HURTS = [
  // The food does it: "Kiwi makes my throat swell", "Dairy bloats me", "Peanuts send me to the ER".
  new RegExp(`^(.+?) (?:(?:always|really|usually|often|sometimes|just|would|could|can|will|might|has|have) )*(?:(?:gives?|gave|makes?|made|gets?) (?:me|us|my|our) .*\\b${REACTS}\\b|(?:bloats?|kills?|poisons?|bothers?) (?:me|us)\\b|(?:upsets?|hurts?|irritates?|wrecks?|messes (?:up|with)|swells?|closes?) (?:my|our)\\b|(?:sends?|sent|puts?|landed) (?:me|us) (?:to|in|into) (?:the )?(?:er|hospital|a e)\\b|(?:doesnt|dont|does not) (?:agree|sit well|sit right|go down well) with (?:me|us)\\b|and i dont get along)`),
  // They do: "I get hives from kiwi", "If I eat kiwi, my throat swells", "I react badly to shellfish".
  new RegExp(`\\b(?:i|we|my|our) .*\\b(?:${REACTS}|react(?:s|ed)?|breathe|breath|break out|throat (?:closes?|tightens|burns)|(?:to|in|into) (?:the )?(?:er|hospital))\\b.*?\\b(?:from|to|after|with|when (?:i|we) (?:eat|have|drink|touch)|if (?:i|we) (?:eat|have|drink|touch)) (.+)`),
];

const IF_EATEN = new RegExp(`^(?:(?:and|but|so) )?(?:if|when|whenever|every time|each time|after) (?:i|we) (?:eat|have|drink|touch|ate|had) (.+?) (?:(?:i|we|my|our|it) .*\\b)(?:${REACTS}|react|breathe|breath|break out|closes?|tightens|burns|dizzy|er|hospital)\\b`), IT = /^(?:(?:because|cause|as|and|since|but) )*(?:it|they|that|those|these|which)$/;
const isFood = (words: string): boolean => namesFood(words, false) || /\b(?:gluten|lactose|fodmaps?)\b/.test(words);
const named = (food: string | undefined): boolean => { const words = (food ?? "").trim().split(" ").slice(0, 3).join(" "); return words !== "" && !SOME.test(words) && isFood(words); };
/** `asks`: a question tells nothing of what a food does. `about`: the food of the sentence, for "it makes me ill". From the first rule in this part to its end. */
function told(part: string, asks: boolean, about: string): string | null {
  if (MAYBE.test(part)) return null;
  const starts: number[] = [], foreign = NOT_THEIRS.exec(part);
  for (const re of IS_ALLERGIC) {
    const found = re.exec(part), what = found?.groups?.what ?? "", rest = found?.groups?.rest ?? "";
    if (!found || PEOPLE.test(what) || /^ to$/.test(rest) || (foreign && foreign.index < found.index + found[0].length && !/\b(?:i|we) (?:\w+ )?(?:am|are|have)\b/.test(found[0]))) continue;
    // "Allergic to cats and nuts" is about nuts too.
    if (!NOT_EATEN.test(what + rest) || isFood((what + rest).replace(new RegExp(NOT_EATEN, "g"), " "))) starts.push(found.index);
  }
  for (const re of RULED_OUT) {
    const found = re.exec(part), food = found?.[1];
    if (found && food && named(food) && !A_TIME.test(food) && (!/\bdrink(?:ing)? /.test(found[0]) || MILK.test(food))) starts.push(found.index);
  }
  const diet = EATS_SO.exec(part) ?? JUST_THAT.exec(part);
  if (diet && !SOMETIMES.test(part)) starts.push(diet.index);
  const hurts = asks || foreign ? undefined : HURTS.map((re) => re.exec(part)?.[1]).find((one) => one !== undefined && (isFood(one) || IT.test(one)));
  if (hurts !== undefined && IT.test(hurts) && !starts.length) return isFood(about) ? about : null;
  if (hurts !== undefined) starts.push(0);
  return starts.length ? part.slice(Math.min(...starts)) : null;
}
/** The rest of a list: "I'm allergic to eggs, kiwi and mango". */
const goesOn = (part: string): boolean => isFood(part) && part.split(" ").length < 8 && !/\b(?:i|we|my|you|it|s?he|they|is|are|give|make|plan|cook|log|add|swap|with|for|in|on|please|no|not|what|how|can|like|love)\b/.test(part);
/** Each rule that the message tells, from where it starts to the end of that part of the sentence, as plain words. */
export function foodRulesTold(message: string): string[] {
  return message.slice(0, 4_000).split(/(?<=[.!?])\s|\n/).flatMap((sentence) => {
    const all = inFull(sentence).slice(0, 600), asks = (sentence.trim().endsWith("?") || QUESTION.test(all)) && !ASKS_TO_KEEP.test(factWords(sentence));
    // "Allergies: peanut, kiwi"
    if (/^\W*(?:my |known |food )*all?erg(?:y|ies)\s*[:–—-]/i.test(sentence) && isFood(all)) return [all];
    const parts = sentence.split(/[,;:.!?()"“”]+|\s[–—-]+\s/).flatMap((part) => inFull(part).match(/\S.{0,300}(?=\s|$)/g) ?? []), found: string[] = [];
    let open = false;
    for (const part of parts) {
      const rule = told(part, asks, all), more: boolean = rule === null && open && goesOn(part);
      if (rule !== null || more) found.push(rule ?? part);
      open = rule !== null || more;
    }
    // "If I eat kiwi, my throat swells" needs both halves.
    return found.length || asks || !IF_EATEN.test(all) || !isFood(IF_EATEN.exec(all)?.[1] ?? "") || NOT_THEIRS.test(all) || MAYBE.test(all) ? found : [all];
  });
}
