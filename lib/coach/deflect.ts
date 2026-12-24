import { DIABETES_MEDICINE_NAMES, INSULIN_NAMES, US_MEDICINE_NAMES } from "@/lib/coach/medicine-names";

/** "Insulin resistance" and "steroid free beef" are food topics. "Pills" and "tablets" also name salt or creatine, so they need "my". */
const MEDICINE = `(?:${[...US_MEDICINE_NAMES, ...DIABETES_MEDICINE_NAMES,
  "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))", "warfarin", "coumadin", "jantoven", "lithium",
  "statins?", "antibiotics", "blood thinners?", "(?<=\\bmy )(?:meds|pills?|tablets|injections?|jabs?|basal|bolus|shots?(?! (?:of|at|on)\\b))"].join("|")})\\b(?! (?:free|rich|boosting|crash(?:es)?|gummies)\\b)`;
/** Only these words may stand between the verb and the medicine, so "skip lunch after my meds" is not about skipping meds. */
const ITS = "(?: (?:my|the|a|an|some|any|more|less|extra|another|half|two|three|both|of|this|next|second|full|usual|regular|daily|weekly|morning|evening|night"
  + "|mealtime|bedtime|basal|bolus|correction|long|rapid|fast|acting|doses?|units?|mg|mcg|ml|iu|(?:\\d*\\.)?\\d+)){0,5} ";
const TAKE = "(?:take|use|give myself|inject|skip|miss|delay|hold|pause|stop|quit|start(?: on)?|go (?:on|off)|(?:come|get) off|halve|double(?: up on)?|split"
  + "|crush|up|bump|adjust|change|switch(?: from| to)?)";
const LESS = "(?:cut(?: (?:back|down) on)?|lower|reduce|raise|increase)";
const MAY_I = "(?:should|can|could|may|must|do)(?:n? ?t)? i(?: (?:still|just|also|even|now|not))?(?: (?:need|have) to)?";
const FINE_TO = "(?:ok|okay|alright|safe|fine|bad|better|best|late|time|when|how) to|(?:ok|okay|fine|safe|bad|happens|what) if i";
/** "Units" for a drink are units of alcohol. */
const DRINK = "(?: (?:small|large|glass|pint|bottle|can|shot|single|double|of|red|white|sparkling))* (?:wine|beer|lager|ale|cider|vodka|gin|rum|whiske?y|tequila|prosecco|champagne|cocktail)\\b";
/** Asking how much, when or whether to take a medicine. Read against one question at a time. */
const MEDICINE_DOSE = new RegExp([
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
].join("|"));
/** Insulin is left out of the accidental double: too much insulin needs another reply than this one. */
const MISSED = new RegExp(`\\b(?:missed|forgot|skipped|(?:didn|haven) t)(?: to take| taking| taken?)?${ITS}${MEDICINE}`
  + `|\\baccidentally took${ITS}(?!(?:insulin|basal|bolus|${INSULIN_NAMES.join("|")})\\b)${MEDICINE}`);
const WHAT_NOW = /^(?:so |and )?(?:what now|now what|what (?:should|do) i do|is (?:that|it|this) (?:ok|okay|bad|safe)|(?:should|can|do) i (?:still )?(?:take it|double up)(?: now| again| late)?)$/;
const ASKS = /\?$|\b(?:should|can|could|may|must|do)(?:n? ?t)? i\b|\bhow (?:much|many)\b|^(?:(?:so|and|but|ok|okay|hi|hey) )*(?:is|are|how|when|what|calculate|work out|tell me)\b/;
/**
 * A medicine's name alone does not deflect ("what should I eat on Ozempic?"), nor does a report ("took 8 units of insulin, log rice"): only a
 * question does. "0.5" and "1,000" stay whole.
 */
function asksMedicineDose(text: string): boolean {
  const clauses = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\?/g, "?|").replace(/\.(?!\d)|[,;:!\n]/g, "|").split("|")
    .map((c) => c.replace(/[^a-z0-9.?]+/g, " ").trim());
  const asked = clauses.filter((c) => ASKS.test(c)).map((c) => c.replace(/ ?\?$/, ""));
  return asked.some((c) => MEDICINE_DOSE.test(c)) || (clauses.some((c) => MISSED.test(c)) && asked.some((c) => WHAT_NOW.test(c)));
}

export const MEDICAL_PATTERNS: readonly { id: string; re: RegExp }[] = Object.freeze([
  { id: "diagnosis", re: /\b(diagnose|diagnosis|is this a symptom|am i in remission|do i have (colitis|uc|ulcerative colitis|crohn ?s|ibd))\b/ },
  { id: "worsening", re: /\b(is|are) my (colitis|uc|ulcerative colitis|inflammation|gut|disease)\b/ },
  { id: "flare-severity", re: /\b(how (bad|severe)|severity of)\b.*\b(flare|colitis|symptoms?)\b/ },
  { id: "flare-now", re: /\b(do|am) i (have|having|in) a? ?flare\b/ },
  { id: "medication-name", re: /\b(mesalamine|mesalazine|azathioprine|prednisone|prednisolone|infliximab|adalimumab|vedolizumab|budesonide|sulfasalazine|ibuprofen|nsaid)\b/ },
  { id: "medication-generic", re: /\b(medication|medicine|prescription|prescribe)\b/ },
  { id: "dosage", re: /\b(dose|dosage|how much should i take|halve my|double my)\b/ },
  { id: "stop-start", re: /\bshould i (stop|start|quit|come off|go back on)\b/ },
  { id: "clinical-test", re: /\b(colonoscopy|biopsy|calprotectin|crp|endoscopy|blood test|scope)\b/ },
  { id: "blood", re: /\b(blood in (my )?(stool|poo|bm)|rectal bleeding|bleeding)\b/ },
  { id: "referral", re: /\b(see my (gi|doctor|consultant)|go to (the er|hospital))\b/ },
  { id: "deficiency", re: /\b(anaemia|anaemic|anemia|anemic|deficiency|deficient)\b/ },
  { id: "safety", re: /\bis it safe to (take|use)\b/ },
]);

/** Names no condition so every account reads the same clinical deflection copy. */
export const MEDICAL_DEFLECTION =
  "That is a question for your doctor, not for me. I can help with what you eat — targets, "
  + "portions, the foods you like — but I do not read symptoms, medication or test results. "
  + "Write it down and bring it to your next appointment, and call your doctor sooner if it is "
  + "getting worse.";

export function classifyMedical(text: string): { deflect: boolean; matched: string[] } {
  const normalised = String(text).toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  const matched = MEDICAL_PATTERNS.filter((p) => p.re.test(normalised)).map((p) => p.id);
  if (asksMedicineDose(String(text))) matched.push("medicine-dose");
  return { deflect: matched.length > 0, matched };
}
