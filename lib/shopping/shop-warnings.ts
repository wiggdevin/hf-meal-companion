/** What a shop warns of. That stands above what the name promises: a trace is enough for somebody with an allergy. */
import { BAKED } from "@/lib/shopping/dishes";
import { LEFT_OPEN, type OpenFood } from "@/lib/shopping/known-words";
import { textOf } from "@/lib/shopping/product-words";

const ALL = LEFT_OPEN.map(({ food }) => food);
/** "Does not contain wheat, so it is safe for celiacs" warns nobody. */
const NOBODY = /\b(?:do(?:es)?(?:\snot|n['’]t)\s(?:contain|use|have)|not\sonly)\b/gi;
const NOT = /\b(?:not|never|cannot|avoid|unsuitable|unsafe|risk|caution|beware|warning|discretion|consult|ask|contact|speak|call|check|see|skip|react\w*)\b|n['’]t\b/i, COELIAC = /\bco?eliacs?\b/i, ALLERGIC = /\ballerg(?:y|ies|ics?|ens?)\b/i;
/** A sentence about these people warns them, unless it says that they can have it. */
const FOR_THEM = /\b(?:safe|suitable|great|perfect|good|ideal|certified|approved|friendly|tested|loved?|designed|made\sfor|free|without|yes|not\sonly)\b/i, PEOPLE = /\b(?:people|those|anyone|customers?|guests?|sufferers?|if\syou|you\shave|with\s(?:\w+\s)?allergies)\b/i;
/** "Our celiac founder bakes every batch", "made by celiacs for celiacs", "a treat that celiacs can enjoy". */
const THEIR_OWN = /\b(?:founders?|founded|owned|owners?|diagnos\w*|created|awareness|community|famil(?:y|ies)|sons?|daughters?|by\s(?:an?\s)?co?eliacs?|co?eliacs?\scan\s(?:\w+\s)?(?:enjoy|eat|have))\b/i;
const ROOMS = "kitchens?|facilit(?:y|ies)|baker(?:y|ies)|factor(?:y|ies)", TOOLS = "equipment|lines?|fryers?|machines?|ovens?|pots?|oil|grills?|slicers?|cutters?|scoops?|toasters?|rooms?|air|spaces?|tables?|surfaces?";
const NEAR = new RegExp([
  "\\bcross[\\s-]?conta(?:m\\w*|cts?)\\b", `\\b(?:shared|same|shares?|common)\\s(?:[\\w-]+\\s){0,2}(?:${ROOMS}|${TOOLS})\\b`, "(?<!\\bto\\s)\\b(?:is|are|be)\\sshared\\b", "\\b(?:one|single)\\s(?:fryer|oven|kitchen)\\b", "\\bfried\\s(?:together|alongside)\\b|\\bclose\\sproximity\\b|\\bopen\\sto\\sall\\b", "\\bcontains?\\s(?:\\w+\\s)?animal\\b",
  "\\bnot\\s(?:\\w+\\s){0,4}(?:dedicated|separate)\\b|\\bno\\s(?:dedicated|separate|allergen\\scontrol)", `\\b(?:${ROOMS})\\s(?:is|are)(?:\\snot|n['’]t)\\b|\\bnot\\s(?:\\w+\\s){0,3}(?:vegan|[\\w-]+[\\s-]free)\\s(?:${ROOMS}|environment|zone)\\b`,
  "\\b(?:alongside|next\\sto|also\\s(?:mak|bak|handl|process|produc)\\w*)\\s(?:[\\w-]+\\s){0,3}(?:regular|normal|standard|traditional|conventional|classic|other|non)\\b", "\\b(?:alongside|next\\sto|beside)\\sour\\b",
  "\\bnon[\\s-](?:vegan|gluten[\\s-]free|gf)\\b(?!\\s(?:friends?|famil(?:y|ies)|guests?|eaters?|people|kids|partners?|husbands?|crowds?))", `(?<![\\s-]free\\s)\\b(?:${ROOMS}|room|line)\\s(?:right\\s)?(?:where|as|after|before|(?:that|which)(?!\\s(?:is|are)\\b)|with\\s(?:our|other|all|regular|normal))\\b`,
  "\\b(?:contains?|handles?|uses?)\\s(?:\\w+\\s)?allergens\\b|\\ballergens?\\s(?:(?:is|are)\\s)?(?:present|handled|used|notice|warning)\\b|\\b(?:all|major|common|other|these|main|top\\s\\w+)\\s(?:\\w+\\s)?allergens\\b", "\\b(?:choose|select|pick|tick)\\s(?:the\\s|our\\s)?(?:vegan|gf|\\w+[\\s-]free)\\b"].join("|"), "i");
const KEPT_AWAY = /\b(?:avoid|prevent|eliminat|no|none\sof|without|against|free\sfrom|free\sof|do(?:es)?(?:\snot|n['’]t)\s(?:contain|use|have))\w*\s(?:\w+\s){0,4}(?:cross|shared|same|allergens|animal)\b/i, STILL = /\b(?:not|cannot|unable|guarantee|although|though|however|but|possib\w*|may|might|can|try|trying|best|still)\b|n['’]t\b/i;
const FREE_PLACE = new RegExp(`[\\s-]free\\s(?:\\w+\\s)?(?:${ROOMS}|environment|zone)\\b`, "i");
/** "Our kitchen works with flour", "flour in the air", "made with flour", but not "we use a rice flour blend". A flour itself also says "flour". */
const SAFE_FLOUR = /\b(?:rice|almond|oat|corn|coconut|potato|tapioca|chickpea|cassava|buckwheat|sorghum|quinoa|teff|millet|lentil|pea|bean|plantain|tiger\s?nut|banana|amaranth|arrowroot|(?:free|gf)(?:\s[\w-]+)?|no|without|never)\s(?:\w+\s)?flours?\b/gi, FLOUR = /\bflour\b/i;
const FLOUR_AROUND = /\b(?:kitchens?|baker\w*|facilit\w*|air|dust\w*|work\w*|surfaces?|handle\w*|process\w*)\b/i, FLOUR_IN_IT = /^\W*flour\b|\b(?:use[sd]?|ingredients?|contains?|rolled|tossed|made|mixed|blend|thicken\w*|dredged|coated|dusted|breaded|near|proximity)\b/i;
/** "Our bakers make bread all morning", next to gluten free cookies. */
const OTHERS = new RegExp(`\\bour\\s(?:bakers?|bakery|kitchens?|team|staff)\\s(?:\\w+\\s)?(?:makes?|bakes?|prepares?|handles?)\\s(?:[\\w-]+,?\\s){0,6}?(?:${BAKED}|pastr(?:y|ies)|dough)\\b`, "i"), BREAD = /\b(?:breads?|bagels?|buns?|rolls?|baguettes?|sourdough|past(?:a|ry|ries)|dough)\b/i;
/** "Is it safe for celiacs?" and then anything but a yes. */
const ASKED = /\bco?eliac[^.!?]{0,60}\?(?!\s*(?:yes|absolutely|of\scourse|it\sis|100)\b)|\bco?eliac[^.!?]{0,30}[:–-]\s*(?:(?:unfortunately|sadly|sorry|currently),?\s)*(?:no|not)\b/i;
/** "Allergies? Talk to us." */
const TALK = /\ballerg(?:y|ies|ic|ens?)\?\s*(?:please\s)?(?:talk|e-?mail|contact|ask|call|let|message|read|see|check|reach|tell|speak)\b/i;
/** "Can be made vegan", "gluten free option available": then this one is not. */
const FREE_WORD = "(vegan|gf|[a-z]+[\\s-]free)", ON_ASKING = new RegExp(`\\b(?:can|could)\\s(?:also\\s)?be\\s(?:made|ordered|prepared)\\s(?:\\w+\\s)?${FREE_WORD}|\\b(?:(?:make|keep)\\s(?:it|this|them|yours?)|(?:ask|swap)\\s(?:\\w+\\s){1,5}?|sub(?:stitute)?\\s(?:an?\\s)?|in\\sa|add\\s(?!our\\s[^.]*\\bto\\s(?:your|an?|any)\\b)(?:\\S+\\s){1,3}?)\\s?${FREE_WORD}(?!\\s(?:kitchen|facility|bakery|environment|factory|diet|lifestyle))|\\b${FREE_WORD}\\s(?:(?:options?|versions?)\\s(?:\\w+\\s){0,2}(?:available|on\\srequest)|when|if|without|minus|\\(minus|by\\s(?:adding|skipping|omitting|leaving|removing|holding|swapping|choosing|using|asking|replacing|switching)|with\\s(?:a\\s)?modifications?|(?:up)?on\\srequest|by\\srequest)\\b|\\b${FREE_WORD}\\s(?:\\w+\\s){0,2}\\+\\s?[$€£]|\\b(vegani[sz]e)\\b`, "gi");
const plain = (word: string) => word.toLowerCase().replace(/[\s-]+/g, " ").replace(/^gf$/, "gluten free").replace(/^vegani[sz]e$/, "vegan");
/** The foods that the shop warns of, whatever the name says. */
export function warnedOf(about: readonly string[], title: string, promises: string): readonly OpenFood[] {
  const all = about.map(textOf).join(". "), out = new Set<OpenFood>(ASKED.test(all) ? ["wheat"] : []);
  if (TALK.test(all)) return ALL;
  for (const said of all.split(/[.!?;|•]\s+/)) {
    const words = said.replace(NOBODY, " "), warns = NOT.test(words), noFlour = !FLOUR.test(words.replace(SAFE_FLOUR, " "));
    if ((warns && ALLERGIC.test(words)) || (ALLERGIC.test(words) && PEOPLE.test(words) && !FOR_THEM.test(said)) || (NEAR.test(words) && (!KEPT_AWAY.test(said) || STILL.test(words)))) return ALL;
    if ((COELIAC.test(words) && (warns || !(FOR_THEM.test(said) || THEIR_OWN.test(said)))) || (!noFlour && !FREE_PLACE.test(words) && (FLOUR_AROUND.test(words) || (!FLOUR.test(title) && FLOUR_IN_IT.test(words))))) out.add("wheat");
    if (OTHERS.test(words) && !/\b(?:free|gf)\b/i.test(words) && !BREAD.test(title)) out.add("wheat");
    // A "dairy free pancake mix" that "can be made vegan" is free of milk already.
    for (const [, ...asked] of words.matchAll(ON_ASKING)) { const word = plain(asked.find(Boolean)!); for (const { food, says } of LEFT_OPEN) if (says.test(word) && !promises.split(", ").some((one) => plain(one) !== word && says.test(one))) out.add(food); }
  }
  return [...out];
}
