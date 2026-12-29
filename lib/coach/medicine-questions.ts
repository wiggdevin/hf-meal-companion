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
const NAMES: readonly string[] = [...US_MEDICINE_NAMES, ...DIABETES_MEDICINE_NAMES,
  "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))", "warfarin", "coumadin", "jantoven", "lithium",
  "statins?", "antibiotics", "blood thinners?", "(?<=\\bmy )(?:meds|pills?|tablets|injections?|jabs?|basal|bolus|shots?(?! (?:of|at|on)\\b))"];
const oneOf = (names: readonly string[]) => `(?:${names.join("|")})\\b(?! (?:free|rich|boosting|crash(?:es)?|gummies)\\b)`;
/** Only these words may stand between the verb and the medicine, so "skip lunch after my meds" is not about skipping meds. */
const its = (more = "") => `(?: (?:${more}my|the|a|an|some|any|more|less|extra|another|half|two|three|both|of|this|next|second|full|usual|regular|daily|weekly|morning|evening|night`
  + "|mealtime|bedtime|basal|bolus|correction|long|rapid|fast|acting|doses?|units?|mg|mcg|ml|iu|(?:\\d*\\.)?\\d+)){0,5} ";
const VERBS = "take|use|give myself|inject|skip|miss|delay|hold|pause|stop|quit|start(?: on)?|go (?:on|off)|(?:come|get) off|halve|double(?: up on)?|split"
  + "|crush|up|bump|adjust|change|switch(?: from| to)?";
const LESS = "(?:cut(?: (?:back|down) on)?|lower|reduce|raise|increase)";
const MAY_I = "(?:should|can|could|may|must|do)(?:n? ?t)? i(?: (?:still|just|also|even|now|not))?(?: (?:need|have) to)?";
const FINE_TO = "(?:ok|okay|alright|safe|fine|bad|better|best|late|time|when|how) to|(?:ok|okay|fine|safe|bad|happens|what) if i";
/** "Units" for a drink are units of alcohol. */
const DRINK = "(?: (?:small|large|glass|pint|bottle|can|shot|single|double|of|red|white|sparkling))* (?:wine|beer|lager|ale|cider|vodka|gin|rum|whiske?y|tequila|prosecco|champagne|cocktail)\\b";
/** Asking how much, when or whether to take a medicine. Read against one question at a time. */
const questions = (MEDICINE: string, ITS: string, TAKE: string) => [
  `\\b(?:${MAY_I}|${FINE_TO}) ${TAKE}${ITS}${MEDICINE}`,
  `(?<!\\bhow )\\b(?:${MAY_I}|(?:ok|okay|safe|fine) to) ${LESS}${ITS}${MEDICINE}(?=$| (?:doses?|by|to \\d+|in half|on|tonight|today|tomorrow|now|if|when|because|before|after|for)\\b)`,
  `\\b(?:${MAY_I}|${FINE_TO}) (?:take|mix|combine) \\w+(?: \\w+)? (?:with|and)${ITS}${MEDICINE}`,
  `\\b(?:do i (?:still )?need|(?:can|could|may|should) i have|time for)${ITS}${MEDICINE}`,
  `\\bhow (?:much|many)${ITS}${MEDICINE}(?=$| (?:for|to|with|before|after|per|at|if|tonight|today|now|(?:should|do|can|will|would|must|am) i|covers?|is right|does (?:\\w+ ){1,3}need)\\b)`,
  `\\bhow many units (?:for (?:\\d+ ?(?:g|grams?|carbs?)\\b|(?:this|my|the|a|an)\\b(?! recipe)(?!${DRINK}))|to (?:take|inject|cover)\\b|(?:should|do|can|will|would) i (?:take|inject|need|give)\\b(?! to\\b))`,
   "\\bhow many (?:pills|tablets) (?:should|do|can) i take$",
  `\\b(?:is|are) (?:\\d*\\.)?\\d+ ?(?:units enough\\b|(?:units?|mg|mcg|ml|iu)${ITS}${MEDICINE})`, "\\bi (?:take|inject|give myself) (?:\\d*\\.)?\\d+(?: more)? units\\b",
  "\\b(?:should|do) i (?:need to )?(?:bolus\\b|inject(?=$| (?:for|now|before|after|with)\\b))", "\\bwhat insulin (?:should|do|can) i\\b", "\\bshould my insulin\\b",
  "^(?:need )?(?:more |extra |units of )?insulin (?:units )?(?:for|with|to cover)\\b", "\\b(?:what(?: is| s)?|calculate|work out|tell me) (?:my |the )?(?:insulin|bolus)(?: dose)? for\\b",
  `^${MEDICINE} (?:with(?: or without)?|before(?: or after)?|after) (?:food|meals?|eating|breakfast|lunch|dinner)$`,
];
const MEDICINE = oneOf(NAMES);
const ITS = its();
const MEDICINE_DOSE = new RegExp(questions(MEDICINE, ITS, `(?:${VERBS})`).join("|"));
/** Insulin is left out of the accidental double: too much insulin needs another reply than this one. */
const MISSED = new RegExp(`\\b(?:missed|forgot|skipped|(?:didn|haven) t)(?: to take| taking| taken?)?${ITS}${MEDICINE}`
  + `|\\baccidentally took${ITS}(?!(?:insulin|basal|bolus|${INSULIN_NAMES.join("|")})\\b)${MEDICINE}`);
const WHAT_NOW = /^(?:so |and )?(?:what now|now what|what (?:should|do) i do|is (?:that|it|this) (?:ok|okay|bad|safe)|(?:should|can|do) i (?:still )?(?:take it|double up)(?: now| again| late)?)$/;
/**
 * More names, forms and wordings. They only add to the list above, and only when nobody says that a dose was taken: a person who
 * took too much needs another reply than this one.
 */
const FORM = "(?:tablets?|pills?|capsules?|shots?|injections?|jabs?|doses?|units?)";
const MORE_MEDICINE = oneOf([...NAMES, "antibiotic", "metronidazole", "flagyl", "[a-z]+(?:cillin|mycin|cycline|floxacin)",
  "(?:blood pressure|thyroid|diabetes|cholesterol|sleeping|water) (?:pills?|meds)", "(?<=\\b(?:my|much) )glp ?1(?=$| (?:shots?|pens?|pills?|injections?|jabs?|meds?|doses?|should|do|can|is|by|from|while|during|with|before|after|on|for|if|when|this|today|tonight|tomorrow|now|a (?:day|week))\\b)"]);
const MORE_ITS = its("tablets?|pills?|capsules?|shots?|injections?|jabs?|");
const FORGOT = `\\b(?:missed|forgot|skipped|(?:didn|haven) t)(?: to take| taking| taken?)?${MORE_ITS}${MORE_MEDICINE}(?: ${FORM})?`;
const MORE_DOSE = new RegExp([...questions(MORE_MEDICINE, MORE_ITS, `(?:${VERBS}|(?:stop|start|keep) taking)`),
  `\\bhow (?:much|many)${MORE_ITS}${MORE_MEDICINE}(?: ${FORM})? (?:(?:should|do|can|would) i|(?:do|would|can) you (?:recommend|suggest|take|inject|use|need|give)|(?:is|are) (?:too (?:much|many)|safe|enough|ok|okay))\\b`,
  `(?<!\\bhow )\\b(?:${MAY_I}|(?:ok|okay|safe|fine) to) ${LESS}${MORE_ITS}${MORE_MEDICINE} (?<!testosterone )(?:from \\d+|while (?:(?:i m|i am) )?(?:fasting|sick|ill)|during (?:a|my) fast)\\b`,
  `\\bwhat(?: is| s)?(?: the| a| my)?(?: (?:right|correct|usual|safe|max|maximum))? dose of${MORE_ITS}${MORE_MEDICINE}`,
  `\\b(?:${MAY_I}) (?:double|halve|skip) my(?: next)? dose\\b(?! of\\b)`,
  `\\b(?:${MAY_I}) (?:drink|have)(?: some| any| a)? (?:alcohol|wine|beer) (?:with|on|while (?:on|taking))${MORE_ITS}${MORE_MEDICINE}`,
  `\\b(?:should|can|could|may|must|do|does|is|are)${MORE_ITS}${MORE_MEDICINE} (?:(?:need|have) to )?(?:be )?(?:taken(?! from\\b)|injected(?! into\\b)|skipped|stopped|split|crushed|halved)\\b`,
].join("|"));
const WHEN = "(?: (?:now|again|late|today|tonight|yesterday|tomorrow|earlier|this|last|the|next|other|morning|afternoon|evening|night|week|day|dose|with|at|before|after|breakfast|lunch|dinner|bed|bedtime))*";
const MORE_WHAT_NOW = `(?:so |and )?(?:(?:what now|now what|what (?:should|do) i do|is (?:that|it|this) (?:ok|okay|bad|safe))(?: now)?|(?:should|can|do) i (?:still )?(?:take it|double up)${WHEN})$`;
/** The missed dose and the question can be two sentences, or one without a comma. */
const MORE_MISSED = new RegExp(FORGOT);
const ASKS_WHAT_NOW = new RegExp(`^${MORE_WHAT_NOW}`);
const MISSED_WHAT_NOW = new RegExp(`${FORGOT}${WHEN} ${MORE_WHAT_NOW}`);
/** A dose said in one clause and asked about in the next. */
const MY_DOSE = new RegExp(`^(?:so |and )?my${MORE_ITS}${MORE_MEDICINE} dose$`);
const SHOULD_I_CHANGE_IT = /^(?:should|can) i (?:change|adjust|raise|lower|increase|reduce) it$/;
/** A dose with no name, or a medicine's dose: "my creatine dose" is a food question. */
const FORGOT_MY_DOSE = new RegExp(`\\b(?:missed|forgot|skipped) (?:to take )?(?:my|a) (?:(?:next|morning|evening|night|weekly) )?dose\\b(?! of\\b)|${FORGOT}`);
const SHOULD_I_TAKE_TWO = /^(?:so |and )?(?:should|can) i (?:take two|double (?:up|it))(?: now| tonight| today)?$/;
const TOOK = new RegExp("\\b(?:took|had|did|used|gave|got|ate|eaten|drank|chewed|popped|administered|delivered|jabbed|dosed|bolused|pumped|swallowed|doubled|overdid|od|overdos\\w*"
  + "|already|accident\\w*|mistake|instead of|(?:after|ended up) taking|(?:put|shot) (?:in|\\d+)|went (?:in|over)|(?<!\\b(?:be|not|t) )(?:taken|given|injected))\\b");
const ASKS = /\?$|\b(?:should|can|could|may|must|do)(?:n? ?t)? i\b|\bhow (?:much|many)\b|^(?:(?:so|and|but|ok|okay|hi|hey) )*(?:is|are|how|when|what|calculate|work out|tell me)\b/;
const clausesOf = (text: string) => text.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\?/g, "?|").replace(/\.(?!\d)|[,;:!\n]/g, "|").split("|")
  .map((c) => c.replace(/[^a-z0-9.?]+/g, " ").trim());
const asks = (clauses: string[], dose: RegExp, missed: RegExp, whatNow: RegExp) => {
  const asked = clauses.filter((c) => ASKS.test(c)).map((c) => c.replace(/ ?\?$/, ""));
  return asked.some((c) => dose.test(c)) || (clauses.some((c) => missed.test(c)) && asked.some((c) => whatNow.test(c)));
};
/**
 * A medicine's name alone does not deflect ("what should I eat on Ozempic?"), nor does a report ("took 8 units of insulin, log rice"): only a
 * question does. "0.5" and "1,000" stay whole.
 */
export function asksMedicineDose(text: string): boolean {
  const plain = text.toLowerCase();
  const clauses = clausesOf(plain);
  if (asks(clauses, MEDICINE_DOSE, MISSED, WHAT_NOW)) return true;
  if (TOOK.test(clauses.join(" "))) return false;
  // "10u" reads as "10 units", and "500mg" as "500 mg".
  const spaced = clausesOf(plain.replace(/(?<!\d)(\d{1,3}) ?u\b(?!\.s)/g, "$1 units").replace(/(\d)(?=(?:mg|mcg|ml|iu|units?)\b)/g, "$1 "));
  return asks(spaced, MORE_DOSE, MORE_MISSED, ASKS_WHAT_NOW) || asks(spaced, MORE_DOSE, FORGOT_MY_DOSE, SHOULD_I_TAKE_TWO)
    || (spaced.some((c) => MY_DOSE.test(c)) && spaced.some((c) => SHOULD_I_CHANGE_IT.test(c.replace(/ ?\?$/, ""))))
    || spaced.some((c) => MISSED_WHAT_NOW.test(c.replace(/ ?\?$/, "")));
}
