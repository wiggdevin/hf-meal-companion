/**
 * The allergies and diets that somebody tells of themselves: "I'm allergic to kiwi", "Kiwi gives me hives",
 * "I don't eat pork", "I went vegan". The coach keeps none of them in its memory, so its reply has to say where they
 * belong (`honest` in lib/coach/learn.ts). Pure. A list of the ways to say it, not of all food talk: "I can't eat that
 * much", "a vegan burger" and "my son is allergic" tell no rule of this person. No list has every way, so the model
 * points at one too (`Learned.rules`).
 */
import { factWords, namesFood } from "@/lib/coach/fact-rules";
import { ASKS_TO_KEEP, DIET, ORDERS, PEOPLE, QUESTION } from "@/lib/coach/learn-words";

/** "I'm" and "we're" in full: without its apostrophe "we're" would read "were". "Since I was a kid" is about no child of theirs. */
const inFull = (text: string): string => factWords(text.replace(/\b(we)['’]re\b/gi, "$1 are"))
  .replace(/\bi ?m\b/g, "i am").replace(/\bive\b/g, "i have").replace(/\bweve\b/g, "we have").replace(/\bdo not\b/g, "dont").replace(/\bcan ?not\b/g, "cant")
  .replace(/ (?:ever )?since (?:i was |we were )?(?:(?:a|an|just|very|little|small|young) )*(?:kids?|child|children|baby|babies|toddlers?|infants?)\b(?! (?:is|are|was|has|have|got|had|cant|gets?)\b)/g, "");
const LITTLE = "(?:(?:a|an|the|also|both|all|just|really|very|so|too|still|now|actually|already|always|only|strictly|strict|fully|quite|super|severely|severe|deathly|highly|extremely|seriously|serious|badly|bad|mildly|mild|terribly|bit|little|new|known|got|currently|unfortunately|sadly|ever|even|literally|physically|simply|basically|honestly|absolutely|legally|usually|generally|normally|like|kind of|kinda|sort of|somewhat|life ?long|100|half) )*";
const ALLERGIC = "(?:all?[ei]r?g[a-z]{0,2}(?:c|ck|k)|intolerant|hypersensitive|c(?:o)?eliac)", ALLERGY = "(?:all?erg(?:y|ies)|intolerances?|sensitivit(?:y|ies)|c(?:o)?eliac(?: disease)?|anaph\\w*|anaf\\w*|epi ?pens?)";
/** Nobody eats these, or they are a joke: "I'm allergic to cats", "to penicillin", "to mornings". */
const NOT_EATEN = /\b(?:season\w*|pollen|grass|ragweed|hay|dust|mites?|mou?lds?|cats?|dogs?|pets?|horses?|animals|fur|bees?|wasps?|insects?|stings?|latex|nickel|metals?|adhesives?|plasters?|perfumes?|soaps?|sun\w*|cold|heat|penicillin|amoxicillin|\w+(?:cillin|mycin)|antibiotics?|sulfa|ibuprofen|aspirin|codeine|drugs?|medic\w*|mornings?|mondays?|people|work|exercise|burpees|cardio|stairs|gyms?|(?:runn|train|work|cook|clean|lift|jogg|walk|swimm|cycl|exercis|wak|study|los|be|do|gett|go|sitt|sweat)ing|something|anything|nothing)\b/;
/** The doctor, the pill or the settings: about allergies, and no allergy is told. */
const ABOUT_THEM = "(?! (?:meds?|medic\\w*|pills?|tablets?|tests?|tested|season|shots?|clinic|ward|doctor|specialist|nurse|appointment|section|settings?|list|page|card|info\\w*|free))";
const MAYBE = /\b(?:you (?:said|say|told me|think|thought) i|maybe|might|perhaps|wonder(?:ing)?|not sure|unsure|think i|used to|outgr[eo]wn?|(?:know|check|tell|see|sure|happens?|find out) (?:if|whether|what|which)|(?:no longer|not|never) (?:an? )?(?:all?erg\w*|intolerant|c(?:o)?eliac))\b/;
const END = "(?=$| (?:and|or|but|so|because|cause|since|now|nowadays|these|for (?:health|religious|ethical|years|months|\\d|a |the |my )|by|due|as|too|also|again|at home|here|btw|please|diet|person|household|house|home|family|right now|at the moment|next|except|besides|(?:meat|food)(?=$| (?:and|or|only)\\b)|last|this|from|what|whats|how|can|any|which|where|if|with(?! my)|who)\\b)";
/** Behind these no food is ruled out: "I can't eat the rice, it's gone", "I can't eat 200 g of rice", "I don't eat much meat". */
const SOME = /^(?:(?:just|only) (?:one|two|three|half)(?! (?:foods?|things?|ingredients?|nuts?|fruits?|fish|meats?|vegetables?|dairy|kinds?|types?)\b)|the|that|this|these|those|it|them|my|your|his|another|more|so|too|as|enough|much|many|a|an|any ?more|out|late|before|after|until|when|\d+)\b/;
const A_TIME = /\b(?:breakfast|lunch|dinner|supper|snacks?|mornings?|evenings?|nights?|before|after|late|early|between|until|every|enough|much|a lot|often|always|usually|sometimes|once|twice|at (?:work|the|my)|\w+days?(?<!today|yesterday))\b/;
/** "I can never have peanuts". Not "I should never have eaten that pizza" or "I can never have eggs ready on time". */
const NEVER = `(?:can|must|should) never ${LITTLE}(?:eat|have(?! (?:to|been|had|eaten|bought|made|cooked|ordered|tried|touched|started|given|gone|let|put|added|taken|done|left|got|drunk|used|asked|mentioned|skipped|mixed(?! nuts))\\b)|drink|touch|tolerate|digest|stomach|handle|do)(?!.* (?:right|ready|properly|perfectly|on time)$)`;
const I = "\\b(?:i|we|and|but) ", CANT = `(?:${NEVER}|(?:cant|couldnt|must not|mustnt|shouldnt|should not|may not|(?:am|are) not (?:allowed|supposed|able) to|(?:am|are) forbidden to) ${LITTLE}(?:eat|have|drink|touch|tolerate|digest|stomach|handle|do|process|take)|(?:dont|never|no longer) ${LITTLE}(?:eat|touch|tolerate|digest|consume|do)|(?:am|are) (?:not|no longer) eating|(?:shouldnt|should not) be eating|(?:am|are) unable to (?:eat|have|digest|tolerate)|(?:have )?(?:stopped|quit|gave up|given up) (?:eating|having|drinking)|(?:am|are) not allowed)`;
const AVOIDS = `(?:(?:(?:have|need|ought|try|want|am trying|told) to |must |should |always )?avoid|(?:am|are) avoiding|(?:am|are|went|have been) off|(?:have )?(?:quit|gave up|given up|cut out|stopped|dropped)|(?:am|are) cutting out|(?:have |am |are )?cut(?:ting)?(?= (?:dairy|gluten|lactose|meat|red meat|pork|milk|wheat|sugar)\\b)|(?:can )?eat (?:everything|anything) (?:but|except)|(?:am|are) not a(?! (?:fan|big|huge|great|massive))|eat no|(?:(?:have|need|ought|try|want|am trying) to |must |should )?(?:stay|steer|keep) (?:away|clear|off) ?(?:from|of)?|struggle with|have (?:an? )?(?:issues?|problems?|trouble)(?: with| digesting)|(?:am|are) (?:\\w+ )?sensitive to)`;
const ANY = "(?:(?:any|all|of|most|real|regular|normal|cows?|raw|anything with) )*";
const RULED_OUT = [new RegExp(`${I}${LITTLE}(?:${CANT}|${AVOIDS}) ${ANY}(.+)`), new RegExp(`^(?:(?:please|also|so|sorry) )*${LITTLE}(?:${CANT}|avoid|avoiding|trying to avoid|(?:staying|trying to stay) (?:away|clear|off) ?(?:from|of)?) ${ANY}(.+)`),
  new RegExp(`\\bmy (?:stomach|body|gut|tummy|belly) (?:${CANT}|(?:hates|doesnt (?:like|tolerate|handle))) ${ANY}(.+)`),
  // "Eggs are off limits for me", "I don't handle dairy well", "Leave out dairy from now on".
  /^(.+?) (?:is|are) (?:a |an )?(?:(?:big |hard )?no(?: go)?|off limits|out|bad|poison|not (?:allowed|good|safe))(?: (?:for|to) (?:me|us|my \w+))$/, /^(.+?) (?:is|are) (?:a )?(?:no go|(?:big |hard )?no|off limits)$/, /\b(?:i|we) dont (?:handle|digest|tolerate|do) (.+?) (?:very |so |that )?well\b/, /^(?:please )?leave out (?:all )?(.+?) (?:from now on|always|for me)$/,
  /\b(?:doctor|gp|allergist|dieti[ct]ian|nutritionist)\b.* (?:avoid|no more|no|cut(?: out)?|not to (?:eat|have)|off) (.+)/, /^(?:(?:please|also|and) )*(?:never|dont|dont ever|stop) (?:give|giving|suggest|suggesting|put|putting|add|adding) (?:me )?(?:anything with )?(.+)/, /\bi only eat (fish|plants|vegetables)$/, /^(?:(?:and|also|so|please|absolutely|strictly) )*(?:no|zero) (.+?) (?:for me|for us|ever|at all)\b/];
const MILK = /^(?:\w+ )?(?:milk|dairy)\b/;
/** What stands before "allergy" in its name: "kiwi", "tree nut". Not "remove my" or "tell me about". */
const NAME = "(?:(?!(?:do|does|did|can|causes?|no|not|dont|never|i|we|have|has|had|delete|remove|add|change|edit|update|tell|show|what|whats|which|about|are|is|my|our|with|without|any|an?|the|for|and|or|of|to|me)\\b)[a-z]+ )", NAMES = `(?:${NAME}{1,3}(?:and|or) (?:an? )?)?`, HELLO = "(?:(?:fyi|btw|hey|hi|hello|and|also|yes|remember|note) )*";
const IS_ALLERGIC = [
  new RegExp(`${I}${LITTLE}(?:am|are|have been|was diagnosed(?: as| with)?|have) ${LITTLE}${NAME}?${ALLERGIC}\\b(?<rest>.*)`), new RegExp(`(?:^${HELLO}|\\b(?:i|we) (?:[a-z\\d]+ ){1,8}(?:and|but|also|plus) )${LITTLE}${NAME}?${ALLERGIC}\\b(?<rest>.*)`),
  new RegExp(`\\b(?:(?:i|we) ${LITTLE}(?:have(?! (?:no|to)\\b)(?: (?:[a-z\\d]+ ){1,4}(?:and|plus)(?= an? ))?|carry|suffer from|live with)|with(?! (?:no|friends|people)\\b)|because of|due to) ${LITTLE}(?:(?:my|our) )?${LITTLE}(?<what>${NAMES}${NAME}{0,3}?)${ALLERGY}\\b${ABOUT_THEM}(?<rest>.*)`),
  new RegExp(`\\b(?:remember|note|given|considering|about|know) (?:my|our) ${LITTLE}(?<what>${NAMES}${NAME}{1,3}?)${ALLERGY}\\b${ABOUT_THEM}(?<rest>.*)`), new RegExp(`^${HELLO}(?:my )?${LITTLE}(?<what>${NAMES}${NAME}{1,3}?)${ALLERGY}${END}`),
];
/** Whose allergy it is, when it is not theirs: "My son has a nut allergy", "for someone allergic to nuts". "My son and I are allergic" is theirs too. */
const NOT_THEIRS = /\b(?:my|our|a|the|for|his|h[ei]r|their) (?:\w+ )?(?:son|daughter|kids?|child(?:ren)?|wife|husband|partner|girlfriend|boyfriend|friends?|guests?|mom|mum|dad|mother|father|brother|sister|roommate|dogs?|cats?|client|colleague|someone|somebody|people|anyone|everyone)\b(?! and (?:i|me)\b)|\b(?:s?he|they|someone|somebody|people) (?:is|are|has|have|with|who)\b/;
const DIETS = `(?:${DIET}|pesco|(?:lacto |ovo )+vegetarian|flexitarian|carnivore)`;
const EATS_SO = new RegExp(`(?:${I}|^(?=(?:on|do|doing|eating|going|following) ))(?:(?:am|are|eat|keep|follow|been|have|went|go|going|gone|turned|become|became|need|want|to|be|do|decided|stay|on|trying|started|doing|living|live|a|an|the|now|also|only|strictly|strict|fully|mostly|mainly|still|both|all|just|really|currently|always|100|new|as) )+(?:(?:gluten|dairy|lactose|nut|soy|egg|sugar|vegan|halal|kosher|keto) (?:and|or) )?${DIETS}s?${END}`);
/** "I need nut free meals", "I'm dairy, soy and gluten free". */
const FREE = "(?:gluten|dairy|lactose|nuts?|peanuts?|soy|eggs?|wheat|shellfish|fish|milk|sesame) free", EATS_FREE = new RegExp(`${I}${LITTLE}(?:(?:have|need|got) to|need|must|can only) (?!(?:to )?(?:buy|get|find|a|an|some)\\b)(?:[a-z]+ ){0,3}?${FREE}\\b`), ENDS_FREE = new RegExp(`^(?:and )?(?:[a-z]+ ){1,3}(?:and|or) ${FREE}$`), OF_ME = /^(?:(?:and|so|hi|hey|fyi) )*(?:i|we) (?:am|are|eat|need)\b/;
/** One word is the whole answer: "Vegan", "Diet: vegan", "Vegan here". */
const JUST_THAT = new RegExp(`^(?:(?:yes|yep|yeah|diet|just|strict|strictly|from (?:today|now)|as of (?:today|now)) )*${DIETS}(?: (?:here|btw|please|diet|person|for \\w+ \\w+))?$`);
/** "As a celiac, what can I eat?", "My diet is vegan", "Everything has to be halal", "Only halal meat", "My family is vegan and so am I". */
const AS_ONE = [new RegExp(`\\b(?:as an?|being(?: an?)?) (?:strict )?(?:${DIETS}|c(?:o)?eliac)\\b`), new RegExp(`^(?:(?:and|also) )*(?:my (?:diet|food|meals?) (?:is|are)|(?:(?:my (?:diet|food|meals?)|everything|it|they|all my \\w+) )?(?:has to be|have to be|needs? to be|must be)|only) ${DIETS}\\b`), new RegExp(`\\b(?:put|has|have) me on (?:an? )?(?:strict )?(?:low )?${DIET}\\b`), new RegExp(`\\b(?:${DIETS}|c(?:o)?eliac|all?ergic)\\b.*\\b(?:so am i|so are we|as am i|me too|same here)\\b`), new RegExp(`\\bpositive for (?:[a-z]+ ){1,3}${ALLERGY}`)];
/** "I'm Muslim, so no pork". */
const BY_FAITH = /\b(?:muslim|hindu|jain|jewish|sikh|buddhist|adventist)\b/;
const SOMETIMES = /\b(?:sometimes|mostly|usually|often|most (?:days|of)|on \w+days|\w+ (?:a|per) (?:day|week|month)|twice|once|chef|blogs?)\b/;
/** The worst ones: "my throat closes", "it's hard to breathe", "I pass out". Not "a faint taste" or "I pass out on the couch". */
const SEVERE = "(?:throat|airways?|windpipe|chest) (?:\\w+ ){0,2}(?:clos(?:e|es|ed|ing)|tight\\w*|shut\\w*|narrow\\w*)|wheez\\w*|faint(?:s|ed|ing)?(?! (?:taste|smell|hint|flavou?r))|pass(?:es|ed|ing)? out(?! (?:on|in|at|early|asleep|of)\\b)|chok(?:e|es|ed|ing)|dizz\\w*|welts?|blisters?|(?:(?:hard|unable|difficult) to|trouble|difficulty|problems|stop(?:s|ped)?|short(?:ness)? of) breath\\w*|in(?:to)? (?:\\w+ )?shock";
const REACTS = `(?:${SEVERE}|hives|break(?:s|ing)? out|rash\\w*|itch\\w*|(?:throat|lips?|tongue|mouth|face) (?:\\w+ ){0,3}(?:scratchy|numb|puffy)|swell\\w*|swollen|tingl\\w*|bloat\\w*|vomit\\w*|puk(?:e|es|ing)|throw(?:s|ing)? up|nause\\w*|cramps?|diarrh\\w*|sick(?! of)|ill(?! (?:have|eat|take|do|be|go|make|get|try|need|just|also|probably|never|log|cook|buy|want|skip)\\b)|unwell|migraines?|headaches?|stomach ?aches?|heartburn|hurts?|aches?|reactions?|gas|gassy|anaph\\w*|anaf\\w*)`;
/** What a food "means" or "equals". Not "a rash decision" or "hospital food". */
const HARM = "(?:(?:an?|the|instant|me|in|to|big|bad|trip) )*(?:er|a e|hospital|death|hives|rash|swelling|swollen|anaph\\w*|(?:allergic )?reactions?|epi ?pens?)\\b(?! (?:food|decisions?)\\b)", EQUALS = new RegExp(`(?:[=-]{1,3}>|[=→])(?=\\s*${HARM})`, "gi");
/** No food does it: "I get dizzy from not eating carbs", "from low sugar", "after sugar crashes". "Low sugar yogurt", "no bake cookies" and "not fresh fish" are foods. */
const LOW_IN = "(?:no \\w+|low (?:carbs?|sugar|calories?|energy|fat|salt))", GOING_WITHOUT = `(?:not (?:enough|\\w+ing)|${LOW_IN}(?: (?:and|or) ${LOW_IN})*(?! (?:and|or) ${LOW_IN})(?:${END}|(?= (?:all|today|yesterday|before|after|during|when|until|in|on|at)\\b))|low blood|without|skipping|missing|lack|too (?:little|few)|sugar (?:crash\\w*|lows?|rush))\\b`;
const HURTS = [
  // The food does it: "Kiwi makes my throat swell", "Dairy bloats me", "Peanuts send me to the ER".
  new RegExp(`^(.+?) (?:(?:always|really|usually|often|sometimes|just|would|could|can|will|might|has|have) )*(?:(?:gives?|gave|makes?|made|gets?) (?:me|us|my|our) .*\\b${REACTS}\\b|(?:bloats?|kills?|poisons?|bothers?|wrecks?|destroys?|mess(?:es)?) (?:me|us)\\b|(?:gives?|gave) (?:me|us) (?:the runs|acne|spots|pain\\w*|gas)\\b|(?:goes|go|runs?) (?:right|straight) through (?:me|us)\\b|(?:upsets?|hurts?|irritates?|wrecks?|destroys?|kills?|mess(?:es)? (?:up|with)|swells?|closes?) (?:my|our) (?:\\w+ )?(?:stomach|tummy|belly|guts?|body|skin|throat|mouth|tongue|lips|face|head|digestion|system|insides|ibs|intestines?|bowels?|sinuses|joints|heart|reflux)\\b|(?:causes?|triggers?) (?:me|us|my|hives|a rash|migraines|reactions?|an? (?:allergic )?reaction)\\b|(?:sends?|sent|puts?|landed) (?:me|us) (?:to|in|into) (?:the )?(?:er|hospital|a e|(?:\\w+ )?shock)\\b|(?:makes?|made) it (?:\\w+ )?(?:hard\\w*|difficult|impossible) (?:for me )?to (?:breathe|swallow)\\b|(?:doesnt|dont|does not) (?:agree|sit well|sit right|go down well) with (?:me|us)\\b|and i dont get along)`),
  // "Peanuts = hospital", "kiwi means hives".
  new RegExp(`^(.+?) (?:equals?|means?) ${HARM}`),
  // They do: "I get hives from kiwi", "If I eat kiwi, my throat swells", "I react badly to shellfish". Not "I get dizzy from not eating carbs".
  new RegExp(`(?:\\b(?:i|we|my|our) .*|^)\\b(?:${REACTS}|(?:stomach|tummy|belly) (?:hurts|aches)|upset|feel (?:awful|bad|terrible|horrible|rough|off)|react(?:s|ed)?|breathe|breath|break out|throat (?:closes?|tightens|burns)|(?:to|in|into) (?:the )?(?:er|hospital))\\b.*?\\b(?:from|to|after(?: eating| having| drinking)?|with|(?:when|whenever|every time|each time) (?:i|we) (?:eat|have|drink|touch)|if (?:i|we) (?:eat|have|drink|touch)) (?!${GOING_WITHOUT})(.+)`),
  /\b(?:i|we|id|could|would) .*\b(?:die|died|dead)\b.*? (?:from|if (?:i|we) (?:eat|ate|have|had|touch)|by) (?:an? |the )?(.+)/,
  // It happened: "I had shrimp and broke out in hives".
  /\b(?:i|we) (?:had|ate|tried|drank) (.+?) (?:and|then) .*\b(?:hives|rash|broke out|itch\w*|swell\w*|swollen|throat|couldnt breathe|passed out|fainted|dizzy|chok\w+|wheez\w*|welts|shock|er|hospital)\b/,
];

const IF_EATEN = new RegExp(`^(?:(?:and|but|so) )?(?:if|when|whenever|every time|each time|(?:the )?last time|once|after) (?:i|we) (?:eat|have|drink|touch|ate|had) (.+?) (?:(?:i|ill|id|im|we|my|our|it) .*\\b)(?:${REACTS}|react|breathe|breath|break out|closes?|tightens|burns|dizzy|die|dead|choke|toilet|bathroom|er|hospital)\\b`), IT = /^(?:(?:because|cause|as|and|since|but) )*(?:it|they|that|those|these|which)$/;
const isFood = (words: string): boolean => namesFood(words, false) || /\b(?:gluten|lactose|fodmaps?)\b/.test(words);
const named = (food: string | undefined): boolean => { const words = (food ?? "").trim().split(" ").slice(0, 3).join(" "); return words !== "" && !SOME.test(words) && isFood(words); };
/** "Kiwi doesn't give me hives". */
const NOT_SO = /\b(?:not|never|no longer|hardly|nothing|(?:does|do|did|wo|would|ca|is)nt)$|^neither\b/;
/** Before a question only a plain word counts: "Soy gives me a rash, what can I have?". A denial, hearsay, a "what if", or somebody else can stand there in too many ways: "I read that soy causes migraines, what should I eat?". */
const OF_BODY = "(?:(?:whole|entire|left|right|upper|lower|poor|sensitive) )?(?:stomach|tummy|belly|guts?|body|skin|throat|mouth|tongue|lips?|face|cheeks|head|eyes?|ears?|nose|chest|heart|arms?|hands?|fingers|legs?|feet|neck|back|joints|digestion|system|insides|ibs|intestines?|bowels?|sinuses|reflux|asthma|eczema|migraines?|allerg(?:y|ies))\\b";
const SUPPOSES = /\b(?:if|when|whenever|whether|unless|suppose|supposing|say|imagine|assume|assuming|in case|for example|hypothetically|pretend)\b(?! (?:i|we) )/;
const NOT_PLAIN = new RegExp(`\\b(?:no|not|never|none|nothing|neither|hardly|rarely|seldom|barely|stopped|(?:does|do|did|wo|would|is|are|was|has|have|had)nt|says?|said|saying|read|told|hear[ds]?|saw|think|thought|believe|claims?|apparently|supposedly|according|rumou?r|myth)\\b|\\b(?:my|our) (?!${OF_BODY}|\\w+ and (?:i|me)\\b)`), DISAGREES = /\b(?:doesnt|dont|does not) (?:agree|sit|go down|react) /g;
const plainly = (words: string): boolean => !NOT_PLAIN.test(words.replace(DISAGREES, " ")) && !SUPPOSES.test(words);
/** "Eggs never bother me but shrimp gives me hives": behind these the other half may tell one. */
const TURNS = / (?:but|though|although|yet|unless|until|except|while|whereas|and|now|always|just|only)\b/;
function harmful(part: string): string | undefined {
  return HURTS.map((re) => re.exec(part)?.[1]).find((food) => food !== undefined && (isFood(food) || IT.test(food)) && (!NOT_SO.test(food) || TURNS.test(part)));
}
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
  for (const re of [EATS_FREE, ...AS_ONE]) { const at = re.exec(part)?.index; if (at !== undefined && !SOMETIMES.test(part)) starts.push(re === AS_ONE[3] ? 0 : at); }
  const hurts = asks || foreign ? undefined : harmful(part);
  if (hurts !== undefined && IT.test(hurts) && !starts.length) return isFood(about) ? about : null;
  if (hurts !== undefined) starts.push(0);
  return starts.length ? part.slice(Math.min(...starts)) : null;
}
/** Does it tell of an allergy or a reaction, and not only of how they eat? */
export const tellsIllness = (told: string): boolean => new RegExp(`\\b(?:all?erg\\w*|intoleran\\w*|${REACTS}|epi ?pens?|throat|er|hospital|breathe|die|dead|kills?)\\b`).test(told);
/** An allergy next to a food, in a way that no list above has: "My allergies are peanuts and shellfish". */
const ILL = /\b(?:all?erg(?:y|ies|ic)|intoleran\w+|c(?:o)?eliac)\b/, NOT_TOLD = /\b(?:no|not|dont|never|without|used|added|adding|remov\w*|delet\w*|chang\w*|edit\w*|sav\w*|updat\w*|already|common|explain|mean\w*|read\w*|writ\w+|tests?|tested|pills?|meds?|medic\w*|clinic|ward|season|doctor|section|settings?|list|page|card|free|hosting|(?:someone|somebody|anyone|people|guests?|friends?) all?ergic)\b/;
const besideFood = (words: string): boolean => ILL.test(words) && isFood(words) && !NOT_TOLD.test(words.replace(/\b(?:dont|never) forget\b/, "")) && !NOT_EATEN.test(words) && !NOT_THEIRS.test(words) && !PEOPLE.test(words) && !MAYBE.test(words);
/** From here on they talk on: "so what can I have", "and I want more protein", "is this ok". */
const TALKS_ON = / (?:(?:so|and|but|now|then|please|because|also) )*(?:what|whats|how|hows|can|could|should|would|will|is (?:this|that|it)|any (?:ideas?|tips|suggestions?|recipes?)|(?:i|we) (?:am|are|want|need|would|train|work|have|love|hate|like|will)|my|want|need|trying|give|make|suggest|plan|help|please|with)\b/g;
/** In what is cut off nothing may stand that is a rule. A word that nobody here knows as a food can be one behind these. */
const A_RULE_CAN_BE = new RegExp(`\\b(?:${DIET}|${REACTS}|avoid\\w*|cant|dont|no|not|never|without|free|too|either|same|other)\\b`), safeToCut = (words: string): boolean => !isFood(words) && !ILL.test(words) && !A_RULE_CAN_BE.test(words);
/** The rule without the talk behind it. */
function ruleOnly(rule: string): string {
  for (const { index } of rule.matchAll(TALKS_ON)) if (index > 0 && safeToCut(rule.slice(index))) return rule.slice(0, index);
  return rule;
}
/** The words of a rule that the model points at, as the words of `foodRulesTold`. */
export const ruleWords = (quote: string): string => ruleOnly(inFull(quote));
/** Behind a rule each food counts to it, "Sesame too" and "kiwi and mango", unless the words ask, order or tell of what they like or ate. */
const LIKES = /\b(?:love|like|enjoy|ate|had|made|cooked|bought|want|fine|ok|okay|great|good|today|tonight|yesterday|tomorrow)\b/, IS_NO = /\b(?:no|not|nor|dont|cant|never|either|neither|too|also|same|avoid|hate)\b/;
const goesOn = (part: string): boolean => isFood(ruleOnly(part)) && !QUESTION.test(part) && !ORDERS.test(part) && !NOT_THEIRS.test(part) && (IS_NO.test(part) || !LIKES.test(part));
/** The next sentence goes on too: "Also shrimp.", "No dairy either.", "Nuts." */
const ADDS = /^(?:and|also|or|nor|oh|plus|no|please no|same|so does|so do)\b|\b(?:too|either|neither|as well)$|^\S+(?: \S+)?$/;
/** Its foods stand in the next lines: "My allergies:". */
const A_HEAD = /\b(?:all?erg(?:y|ies|ic(?: to)?)|intoleran(?:ces?|t(?: to)?)|(?:cant|dont) (?:eat|have)|avoid|off limits)$/;
const ONLY_NO = /^(?:(?:please|sorry) )*(?:no|zero) ([a-z]+(?: (?!(?:left|today|tonight|yet|more|here|again|now|there)\b)[a-z]+)?)$/;
/** Each rule that the message tells, from where it starts to the end of that part of the sentence, as plain words. */
export function foodRulesTold(message: string): string[] {
  // "Allergic to: eggs, nuts" is one sentence.
  const lines = message.slice(0, 4_000).replace(/\b(to|eat|have|avoid|are|is|following)\s?:\s/gi, "$1 ").replace(/\s*[+&]\s*|(?<=[a-z])\/(?=[a-z])/gi, " and ").replace(/\bw\/\s?/gi, "with ").replace(EQUALS, " equals ").split(/(?<=[.!?])\s|\n/).filter((one) => /[\p{L}\p{N}]/u.test(one));
  let before = false;
  return lines.flatMap((sentence) => {
    const all = inFull(sentence).slice(0, 600), found = inOne(sentence, all, before && (ADDS.test(all) || all.split(" ").length < 4));
    before = found.length > 0 || (A_HEAD.test(all) && !NOT_THEIRS.test(all) && !QUESTION.test(all) && !MAYBE.test(all));
    const alone = lines.length === 1 && !sentence.trim().endsWith("?") ? ONLY_NO.exec(all.replace(/ (?:please|thanks)$/, ""))?.[1] : undefined;
    return !found.length && alone && isFood(alone) ? [all] : found;
  });
}
/** What somebody asks behind a rule: "what can I have?", "any ideas?", "is tofu ok?". Not "right?", "is that a myth?" or "or does it?": these ask if it is so. */
const ASKS_NEXT = /^(?:(?:so|and|but|then|now|ok) )*(?:what(?! (?:if|then)\b)|whats|which|how(?! come\b)|where|any|(?:can|could|should|may) (?:i|we|you)|(?:are|is) there|do you have)\b/, IS_IT = /^(?:is|are) (?!(?:it|that|this|they)\b)/, IF_SO = /\b(?:true|truth|possible|normal|common|real|really|proof|(?:can|could|would) (?:that|this|it))\b/;
const ASKS_THEN = /\s(?=(?:(?:so|and|but|then) )?(?:what|what['’]?s|how|which|where|(?:can|could|should) (?:i|we|you))\b)/i;
/** "My son: kiwi = hives". */
const A_PERSON = /^(?:for )?(?:my|our) (?:\w+ )?\w+$/;
function inOne(sentence: string, all: string, goingOn: boolean): string[] {
  const asks = (sentence.trim().endsWith("?") || QUESTION.test(all)) && !ASKS_TO_KEEP.test(factWords(sentence));
  // "Allergies: peanut, kiwi"
  if (/^\W*(?:my |known |food |i have |the |following |these )*all?erg(?:y|ies)\s*[:–—-]/i.test(sentence) && isFood(all)) return [all];
  // "Dairy bloats me so what can I have?" has no comma.
  const parts = (asks && !QUESTION.test(all) ? sentence.replace(ASKS_THEN, ", ") : sentence).split(/[,;:.!?()"“”]+|\s[–—-]+\s/).flatMap((part) => inFull(part).match(/\S.{0,300}(?=\s|$)/g) ?? []), found: string[] = [];
  // "Soy gives me a rash, what can I have for lunch?" tells first and asks then. "Kiwi gives me hives, right?" only asks, and so does "If kiwi gives me hives, what then?".
  const first = parts.findIndex((one) => QUESTION.test(one)), next = first < 0 ? parts.length - 1 : first, asked = !asks ? parts.length : !IF_SO.test(parts[next]) && (ASKS_NEXT.test(parts[next]) || (IS_IT.test(parts[next]) && isFood(parts[next]))) && plainly(parts.slice(0, next).join(" ")) ? next : 0;
  const stated = asks ? parts.slice(0, asked).join(" ").slice(0, 600) : all;
  let open = goingOn, from = 0;
  parts.forEach((part, at) => {
    const listed = OF_ME.test(parts[0]) && ENDS_FREE.test(part), rule = told(part, at >= asked || (at > 0 && / equals /.test(part) && A_PERSON.test(parts[at - 1]) && PEOPLE.test(parts[at - 1])), all) ?? (listed || (besideFood(part) && !QUESTION.test(part)) ? part : null);
    if (rule === null) { if (open && goesOn(part)) { found.push(ruleOnly(part)); from = at + 1; } return; }
    // "Nut, egg and dairy allergies": the first ones stand before it.
    const ahead = part.search(ILL);
    if (listed || (ahead > 0 && isFood(part.slice(0, ahead)))) found.push(...parts.slice(from, at).filter((one) => one.split(" ").length < 7 && goesOn(one)));
    found.push(ruleOnly(rule)); open = true; from = at + 1;
  });
  if (found.length) return found;
  if (BY_FAITH.test(all) && !asks && !NOT_THEIRS.test(all) && isFood(/\bno (.+)/.exec(all)?.[1] ?? "")) return [all];
  // "No eggs, allergy" and "If I eat kiwi, my throat swells" need both halves.
  if (!asks && parts.length > 1 && besideFood(all.replace(/\bno /g, ""))) return [all];
  return !isFood(IF_EATEN.exec(stated)?.[1] ?? "") || NOT_THEIRS.test(all) || MAYBE.test(all) ? found : [stated];
}
