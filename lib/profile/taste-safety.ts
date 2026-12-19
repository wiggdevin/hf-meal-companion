/** Conservative local safety gate keeping rule, symptom, or unknown free text off Jev/models. */
import { isCoachCommand } from "@/lib/profile/coach-commands";
import { TASTE_WORDS } from "@/lib/profile/taste-words";

export type TasteLocalReason = "rules" | "symptom" | "unsure";
export type TasteRoute = { route: "send" } | { route: "local"; reason: TasteLocalReason };
export const TASTE_TEXT_MAX = 200;
const RULE_PATTERNS: readonly RegExp[] = [
  /allerg/, /anaphyla/, /epi-?pens?\b/, /intoleran/, /sensitiv/, /celiac|coeliac/, /gluten/, /lactose/, /casein/, /fodmap/, /histamine/, /tyramine/, /sulph?ite/, /oxalate/, /purine/, /potassium/, /phosph/, /sodium/,
  /\bkosher\b/, /\bhalal\b/, /\bharam\b/, /\btre[iy]f/, /\bvegan/, /vegetarian/, /pesc[ae]tarian/, /plant-? ?based/, /\bketo/, /\bpaleo\b/, /whole ?30/, /carnivore/, /\bdiet/, /religio/, /\bjewish\b/, /\bmuslim/, /\bislam/, /\bhindu/, /\bjain/, /buddhis/, /\bsikh/, /\bcatholic/, /\blent\b/, /ramadan/, /passover/, /\bfasting\b/, /\bfast(s|ed)?\b(?! food)/, /sabbath|shabbat/,
  /\bdoctors?\b/, /\bdr\b/, /physician/, /dietit|dietic/, /nutritionist/, /\bgastro/, /cardiolog/, /\bnurses?\b/, /clinic/, /hospital/, /prescri/, /medic/, /\bmeds\b/, /\bpills?\b/, /tablets?\b/, /\bdrugs?\b/, /insulin/, /metformin/, /warfarin|coumadin/, /statin/, /thinners?\b/, /\bmaois?\b/, /\bssris?\b/, /antibiotic/, /supplement/, /therap/, /treatment/, /surger/, /operation/, /bariatric/, /gastric/, /diagnos/,
  /condition/, /disease/, /disorder/, /syndrome/, /\bibs\b/, /\bibd\b/, /crohn/, /colitis/, /\bgerd\b/, /\bgout/, /\bkidneys?\b(?!\s+beans?)/, /\brenal\b/, /dialysis/, /hepat/, /cirrhos/, /diabet/, /\ba1c\b/, /glucose/, /blood/, /hypertens/, /cholesterol/, /triglycer/, /cardiac/, /pregnan/, /breast-? ?feed/, /lactat/, /cancer/, /chemo/, /tumou?r/, /\bpku\b/, /phenylketon/, /epilep/, /seizure/, /eczema/, /asthma/, /psoria/, /autoimmun/, /lupus/, /thyroid/, /hashimoto/, /an(a)?emi/, /deficien/, /anorexi/, /bulimi/, /\bbinge/, /\bpurg/, /\barfid\b/,
  /\bavoid/, /allowed/, /forbid/, /\bbann/, /restrict/, /\brules?\b/, /\bstrict/, /\bmust\b/, /\bhave to\b/, /\bhas to\b/, /supposed to/, /\bshould(n'?t)?\b/, /\b(can'?t|cannot|can not|won'?t|don'?t|do not|never) (eat|have|touch|digest|tolerate|process)\b/, /stay away/, /\bcut (out|back)/, /\bg(a|i)ve up\b/, /giving up/, /\bfree\b/, /\blow[- ](carb|fat|sodium|salt|sugar|fodmap|residue|fib(er|re)|protein|purine|oxalate|histamine)/, /\bweight\b/, /\balcohol/, /\bsober/, /recover/, /addict/,
  /\b(only|just|mostly|mainly|primarily|largely|usually|typically|never|always|must|mustn'?t|can'?t|cannot|can not|won'?t|wont|don'?t|dont|do not|doesn'?t|didn'?t|no longer|avoid(s|ing)?|stay(ing)? away|cut(ting)? out|give up|gave up|giving up|quit|stopp?(ed|ing)?|limit(ed|ing)?|exclusively|strictly|except)\b[\w\s',-]{0,30}?\b(eat|eats|eating|ate|drink|drinks|drinking|drank|have|has|having|had|touch|consume|consuming|take|taking|allow|allowed)\b/,
  /\b(only|exclusively|except|nothing but|solely|no|without|limit(s|ed|ing)?|cut(ting)? (down|back))\b/, /\bthe (one|single|lone|sole)\b/, /\bmakes? up (most|all|the bulk|nearly all|almost all)\b/, /\bmost (nights|days|meals|mornings|evenings|dinners|lunches|breakfasts|of the time|weeks)\b/, /\bskipp?(ing|ed|s)?\b/, /\bcarbs?\b/, /\bdry\b/,
  /\b(flexitarian|lacto|ovo|pollo|macrobiotic|atkins|dash|south beach|zone diet|raw food|raw vegan|fruitarian|aip|gaps|scd|elimination|detox|cleanse|juice fast|omad|intermittent|meatless|teetotal|abstain|abstinent|navratri|ekadashi|yom kippur|kashrut|treyf|jain)\b/,
  /\w-free\b/, /\blow[- ]?\w+/, /\bhigh[- ](protein|fib(er|re)|fat|calorie)/, /\b(calorie|calories|kcal|macros|carbs? count)/, /\b(bulk|bulking|cutting|shred|shredding)\b/,
];
const SYMPTOM_PATTERNS: readonly RegExp[] = [
  /vomit/, /\bthr(ow|ew|owing|ows) up\b/, /\bpuk/, /nause/, /queas/, /\bsick/, /\bill\b/, /unwell/, /cramp/, /bloat/, /\bgas\b|gassy/, /\bfart/, /flatul/, /\bburp/, /belch/, /\brash/, /\bhives?\b/, /itch/, /swell|swollen/, /inflam/, /\bpain/, /\b(ache|aches|aching|ached)\b/, /\bhurt/, /\bsore\b/,
  /reflux/, /heartburn/, /indigest/, /\bacid(ic|ity)?\b/, /ulcer/, /diarrh/, /constipat/, /\bstools?\b/, /\bpoop/, /bathroom/, /toilet/, /\bthe runs\b/, /stomach/, /tumm(y|ies)/, /bell(y|ies)/, /\bguts?\b/, /bowel/, /intestin/, /digest/, /\bdizz/, /\bfaint/, /lightheaded/, /tingl/, /\bnumb/, /throat/, /tongue/, /\blips?\b/, /mouth/, /breath/, /wheez/, /cough/, /sneez/, /congest/, /mucus|phlegm/,
  /react/, /flare/, /upset/, /agree(s|d)? with/, /\b(make|makes|made|making) me\b/, /\b(gives|gave|giving) me\b/, /\bcause/, /trigger/, /\b(i|i'?ve|we) (get|got|gets|feel|felt)\b.*\b(after|when|from|if)\b/, /\bafter (eating|i eat|having|i have|i ate)\b/, /\b(every ?time|whenever|when) i (eat|have|drink|ate)\b/, /\bfeel(s|ing)?\b/, /\bfelt\b/,
  /tired|fatigue|exhaust|sluggish|sleepy|drowsy/, /\benergy\b/, /jitter|shak(y|ing)/, /\bsweat/, /palpitat/, /\bheart\b/, /migraine/, /headache/, /\bacne\b/, /break(s)? me out/, /pimple/, /\bskin\b/, /swallow/, /\bchok(e|ed|es|ing)\b/, /\bgag/, /anxi/, /panic/, /trauma/, /\bptsd\b/, /symptom/, /side effect/, /\b(bad|good|better|worse) for me\b/, /health/,
  /\bbody\b/, /\bprobl[e]?ms?\b/, /\bissues?\b/, /trouble/, /hangover/, /\b(face|cheeks?|eyes?|ears?|nose|neck|chest|hands?|fingers?|feet|joints?|knees?|head)\b/, /\b(goes|go|went|turns?|turned|gets?|got) (red|blotchy|puffy|hot|flushed|pale|itchy|numb)\b/, /\bflush/,
  /[\u{1F922}\u{1F92E}\u{1F637}\u{1F912}\u{1F915}\u{1F927}\u{1F48A}\u{1FA7A}\u{1F489}]/u,
];
const PLAIN_NEGATIONS: readonly RegExp[] = [
  /\b(don'?t|do not|didn'?t|never) (really )?(like|love|enjoy|care for)\b/g,
  /\b(can'?t|cannot|can not) stand\b/g,
  /\bnot (a |the )?(big |huge )?fan of\b/g, /\bnot (really )?(into|big on|crazy about)\b/g,
  /\bnot (for me|my thing)\b/g, /\bnever been a fan of\b/g,
];
const NEGATION = /^(not|no|never|nor|none|nothing|without|cannot|neither)$|n't$|nt$/;
const UNSURE_PATTERNS: readonly RegExp[] = [
  /\bany ?more\b/, /\bno longer\b/, /\bthese days\b/, /\blately\b/, /\brecently\b/, /\bused to\b/, /\banymore\b/,
  /\bme\b(?<!\bfor me)/, /\bmy\b(?!\s+(favou?rite|fave|comfort|go-to|thing|weakness)\b)/, /\band i\b/, /\bus\b/,
];
const PLAIN_CHARS = /^[a-z' \-.,!?;:&()/]*$/;
export const normalizeTasteText = (text: string): string =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[‘’`´]/g, "'").replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();
function known(word: string): boolean {
  if (TASTE_WORDS.has(word)) return true;
  const stems = [
    word.replace(/'s$/, ""), word.replace(/s$/, ""), word.replace(/es$/, ""),
    word.replace(/ies$/, "y"), word.replace(/ed$/, ""), word.replace(/ed$/, "e"),
    word.replace(/ing$/, ""), word.replace(/ing$/, "e"), word.replace(/y$/, ""),
  ];
  return stems.some((s) => s !== word && s.length >= 4 && TASTE_WORDS.has(s));
}

function readable(norm: string): boolean {
  const rest = PLAIN_NEGATIONS.reduce((cur, p) => cur.replace(p, " dislike "), norm);
  const words = rest.split(/[^a-z'-]+/).map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);
  return words.length > 0 && words.every((w) =>
    !NEGATION.test(w) && (known(w) || (w.includes("-") && w.split("-").every((part) => !part || known(part)))));
}
export const mentionsSymptom = (text: string): boolean => {
  const norm = normalizeTasteText(typeof text === "string" ? text : "");
  return SYMPTOM_PATTERNS.some((p) => p.test(norm));
};

export function tasteTextRoute(text: string): TasteRoute {
  const norm = normalizeTasteText(typeof text === "string" ? text : "");
  if (RULE_PATTERNS.some((p) => p.test(norm))) return { route: "local", reason: "rules" };
  if (SYMPTOM_PATTERNS.some((p) => p.test(norm))) return { route: "local", reason: "symptom" };
  if (!norm || text.length > TASTE_TEXT_MAX || UNSURE_PATTERNS.some((p) => p.test(norm)) || !PLAIN_CHARS.test(norm)) {
    return { route: "local", reason: "unsure" };
  }
  return readable(norm) ? { route: "send" } : { route: "local", reason: "unsure" };
}
export const TASTE_WORD = /\b(like|likes|love|loves|hate|hates|dislike|dislikes|stand|enjoy|prefer|adore|fan|grew up|favou?rite|texture|textures|flavou?rs?|cuisine|food)\b/i;
export const mayReachJev = (text: string): boolean =>
  tasteTextRoute(text).route === "send" || isCoachCommand(normalizeTasteText(typeof text === "string" ? text : ""));
