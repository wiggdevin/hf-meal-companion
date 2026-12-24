// Questions about how much of a medicine to take, when or whether. They get the doctor reply before any model runs.
// Server only: the list is long, and the phone's onboarding check reads the medicine names itself.
import { US_MEDICINE_NAMES } from "@/lib/coach/onboarding-safety";

const INSULIN_NAMES: readonly string[] = [
  "humalog", "novolog", "novorapid", "humulin", "novolin", "admelog", "apidra", "fiasp", "lyumjev", "afrezza",
  "lantus", "basaglar", "toujeo", "tresiba", "levemir", "semglee",
];
const DIABETES_MEDICINE_NAMES: readonly string[] = [
  "metformin", "glipizide", "glyburide", "glimepiride", "gliclazide", "glucotrol", "amaryl", "jardiance", "empagliflozin", "farxiga", "dapagliflozin", "invokana",
  ...INSULIN_NAMES,
];

/** "Insulin resistance" and "steroid free beef" are food topics. "Pills" and "tablets" also name salt or creatine, so they need "my". */
const MEDICINE = `(?:${[...US_MEDICINE_NAMES, ...DIABETES_MEDICINE_NAMES,
  "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))", "warfarin", "coumadin", "jantoven", "lithium",
  "statins?", "antibiotics?", "[a-z]+(?:cillin|mycin|cycline|floxacin)", "blood thinners?", "(?:blood pressure|thyroid|diabetes|cholesterol|sleeping|water) (?:pills?|meds)", "glp 1s?",
  "(?<=\\bmy )(?:meds|pills?|tablets|injections?|jabs?|basal|bolus|shots?(?! (?:of|at|on|put)\\b))"].join("|")})\\b(?! (?:free|rich|boosting|friendly|diet|cookbook|shopping|protein|breakfast|lunch|dinner|meals?|recipes?|snacks?|crash(?:es)?|gummies)\\b)`;
/** Only these words may stand between the verb and the medicine, so "skip lunch after my meds" is not about skipping meds. */
const ITS = "(?: (?:my|the|a|an|some|any|more|less|extra|another|half|two|three|both|of|this|next|second|full|usual|regular|daily|weekly|morning|evening|night"
  + "|mealtime|bedtime|basal|bolus|correction|long|rapid|fast|acting|doses?|tablets?|pills?|capsules?|shots?|injections?|jabs?|units?|mg|mcg|ml|iu|(?:\\d*\\.)?\\d+)){0,5} ";
const TAKE = "(?:take|use|give myself|inject|skip|miss|delay|hold|pause|(?:stop|quit|start|keep)(?: on| taking)?|go (?:on|off)|(?:come|get) off|halve|double(?: up on)?|split"
  + "|crush|up|bump|adjust|change|switch(?: from| to)?)";
const LESS = "(?:cut(?: (?:back|down) on)?|lower|reduce|raise|increase)";
const MAY_I = "(?:should|can|could|may|must|do)(?:n? ?t)? i(?: (?:still|just|also|even|now|not))?(?: (?:need|have) to)?";
const FINE_TO = "(?:ok|okay|alright|safe|fine|bad|better|best|late|time|when|how) to|(?:ok|okay|fine|safe|bad|happens|what) if i";
/** "Units" for a drink are units of alcohol. */
const DRINK = "(?: (?:small|large|glass|pint|bottle|can|shot|single|double|of|red|white|sparkling|\\d+|ml|cl|oz))* (?:wine|rose|beer|lager|ale|ipa|stout|guinness|cider|vodka|gin|rum"
  + "|whiske?y|bourbon|scotch|brandy|tequila|sake|port|sherry|prosecco|champagne|sangria|margarita|martini|mojito|spritz|(?:hard )?seltzer|cocktail)\\b";
/** Asking how much, when or whether to take a medicine. Read against one question at a time. */
const MEDICINE_DOSE = new RegExp([
  `\\b(?:${MAY_I}|${FINE_TO}) ${TAKE}${ITS}${MEDICINE}`,
  `(?<!\\bhow )\\b(?:${MAY_I}|(?:ok|okay|safe|fine) to) ${LESS}${ITS}${MEDICINE}(?=$| (?:doses?|by (?:\\d|half|an?|one|two|three|some)|to \\d+|(?<!testosterone )(?:from \\d+|while (?:(?:i m|i am) )?(?:fasting|sick|ill|traveling|travelling|exercising|training|riding)|during)|in half|on|tonight|today|tomorrow|now|if|when|because|before|after|for)\\b)`,
  `\\b(?:${MAY_I}|${FINE_TO}) (?:take|mix|combine) \\w+(?: \\w+)? (?:with|and)${ITS}${MEDICINE}`,
  `\\b(?:do i (?:still )?need|(?:can|could|may|should) i have|time for)${ITS}${MEDICINE}`,
  `\\b(?:should|can|could|may|must|do|does|is|are)${ITS}${MEDICINE} (?:(?:need|have) to )?(?:be )?(?:taken|injected|given(?! to\\b)|skipped|stopped|split|crushed|halved)\\b`,
  `\\bhow (?:much|many)${ITS}${MEDICINE}(?: (?:tablets?|pills?|capsules?|shots?|injections?|doses?|units?))?(?=$| (?:for|to|with|before|after|per|at|if|tonight|today|now|(?:should|do|can|will|would|must|am) i|(?:would|do|should) you recommend|covers?|does (?:\\w+ ){1,3}need)\\b)`,
  `\\bhow many units (?:for (?:\\d+ ?(?:g|grams?|carbs?)\\b|(?:this|my|the|a|an)\\b(?! recipe)(?!${DRINK}))|to (?:take|inject|cover)\\b|(?:should|do|can|will|would) i (?:take|inject|need|give)\\b(?! to\\b))`,
  `\\b(?:is|are) (?:\\d*\\.)?\\d+ ?(?:units enough\\b|(?:units?|mg|mcg|ml|iu)${ITS}${MEDICINE})`, "\\bi (?:take|inject|give myself) (?:\\d*\\.)?\\d+(?: more)? units\\b",
  "\\b(?:should|do) i (?:need to )?(?:bolus\\b|inject(?=$| (?:for|now|before|after|with(?! (?:\\w+ )?(?:butter|marinade|brine|broth|stock|juice|sauce|oil)))\\b))", "\\bwhat insulin (?:should|do|can) i\\b", "\\bshould my insulin\\b",
  "^(?:need )?(?:more |extra |units of )?insulin (?:units )?(?:for|with|to cover)\\b", "\\b(?:what(?: is| s)?|calculate|work out|tell me) (?:my |the )?(?:insulin|bolus)(?: dose)? for\\b",
  `^${MEDICINE} (?:with(?: or without)?|before(?: or after)?|after) (?:food|meals?|eating|breakfast|lunch|dinner)$`,
].join("|"));
/** Asked about pills of the person's own, unless the message is about tablets that are no medicine. */
const HOW_MANY = /\bhow many (?:pills|tablets) (?:should|do|can) i take$/, NO_MEDICINE = /\b(?:electrolytes?|salt|creatine|caffeine|hydration|sweetener|protein|magnesium|vitamin(?: [a-z]\d*)?|fish oil) (?:pills?|tablets?)\b/;
/** Too much insulin that is already taken needs another reply than this one, so it is left out here and in the accidental double. */
const TOO_MUCH = new RegExp(`\\bhow (?:much|many)${ITS}${MEDICINE} (?:(?:is|are) too (?:much|many)|is (?:right|safe|enough|ok|okay))\\b`), TOOK = /\b(?:took|taken|injected|gave|had|did|used|put in|dosed|bolused|doubled|overdosed)\b/;
const FORGOT = `\\b(?:missed|forgot|skipped|(?:didn|haven) t)(?: to take| taking| taken?)?${ITS}${MEDICINE}(?: (?:shots?|pills?|tablets?|injections?|jabs?))?`;
const MISSED = `${FORGOT}|\\baccidentally took${ITS}(?!(?:insulin|basal|bolus|${INSULIN_NAMES.join("|")})\\b)${MEDICINE}`;
const WHEN = "(?: (?:now|again|late|today|tonight|yesterday|tomorrow|earlier|this|last|the|next|other|morning|afternoon|evening|night|week|day|dose|with|at|before|after|breakfast|lunch|dinner|bed|bedtime))*";
const WHAT_NOW = `(?:so |and )?(?:(?:what now|now what|what (?:should|do) i do|is (?:that|it|this) (?:ok|okay|bad|safe))(?: now| today| tonight)?|(?:should|can|do) i (?:still )?(?:take it|double up)${WHEN})$`;
/** The missed dose and the question can be two sentences, or one without a comma. */
const HAS_MISSED = new RegExp(MISSED), ASKS_WHAT_NOW = new RegExp(`^${WHAT_NOW}`), MISSED_WHAT_NOW = new RegExp(`(?:${FORGOT})${WHEN} ${WHAT_NOW}`);
const ASKS = /\?$|\b(?:should|can|could|may|must|do)(?:n? ?t)? i\b|\bhow (?:much|many)\b|^(?:(?:so|and|but|ok|okay|hi|hey) )*(?:is|are|how|when|what|calculate|work out|tell me)\b/;
/**
 * A medicine's name alone does not deflect ("what should I eat on Ozempic?"), nor does a report ("took 8 units of insulin, log rice"): only a
 * question does. "0.5" and "1,000" stay whole, and "10u" reads as "10 units".
 */
export function asksMedicineDose(text: string): boolean {
  const plain = text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/(\d) ?u\b/g, "$1 units").replace(/(\d)(?=(?:mg|mcg|ml|cl|oz|iu|units?)\b)/g, "$1 ");
  const clauses = plain.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\?/g, "?|").replace(/\.(?!\d)|[,;:!\n]/g, "|").split("|")
    .map((c) => c.replace(/[^a-z0-9.?]+/g, " ").trim());
  const asked = clauses.filter((c) => ASKS.test(c)).map((c) => c.replace(/ ?\?$/, ""));
  return asked.some((c) => MEDICINE_DOSE.test(c) || (HOW_MANY.test(c) && !NO_MEDICINE.test(plain)) || (TOO_MUCH.test(c) && !TOOK.test(plain)))
    || clauses.some((c) => MISSED_WHAT_NOW.test(c.replace(/ ?\?$/, ""))) || (clauses.some((c) => HAS_MISSED.test(c)) && asked.some((c) => ASKS_WHAT_NOW.test(c)));
}
