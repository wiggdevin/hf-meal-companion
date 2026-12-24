import { DIABETES_MEDICINE_NAMES, US_MEDICINE_NAMES } from "@/lib/coach/medicine-names";

/** `insulin resistance` and the like are food topics. "Pills" and "tablets" also name salt or creatine, so they need "my". */
const MEDICINE = `(?:${[...US_MEDICINE_NAMES, ...DIABETES_MEDICINE_NAMES,
  "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))", "warfarin", "coumadin", "lithium", "statins?",
  "antibiotics?", "blood thinners?", "(?<=\\bmy )(?:meds|pills?|tablets?|injections?|shots?|jabs?)"].join("|")})\\b`;
/** Only these words may stand between the verb and the medicine, so "skip lunch after my meds" is not about skipping meds. */
const ITS = "(?: (?:my|the|a|an|some|any|more|less|extra|another|half|of|this|next|second|usual|daily|weekly|morning|evening|night|long|rapid|fast|acting"
  + "|doses?|units?|mg|mcg|ml|iu|\\d+(?:\\.\\d+)?)){0,5} ";
const TAKE = "(?:take|inject|skip|miss|delay|stop|quit|start(?: on)?|go (?:on|off)|(?:come|get) off|halve|double(?: up on)?|split|crush|up|adjust"
  + "|change|switch(?: from| to)?)";
const LESS = "(?:cut(?: (?:back|down) on)?|lower|reduce|raise|increase)";
const MAY_I = "\\b(?:(?:should|can|could|may|must|do) i(?: (?:still|just|also|even|now))?|(?:ok|okay|alright|safe|fine|bad|better|best|time|when|how|need|have) to"
  + "|(?:ok|okay|fine|safe|bad|happens) if i)";
/**
 * Asking how much, when or whether to take a medicine. A medicine's name alone does not deflect ("what should I eat on Ozempic?"), nor does
 * reporting one ("took 8 units of insulin, log rice"). Read against `clauses`, where "|" ends a clause, so no match runs into the next one.
 */
const MEDICINE_DOSE = new RegExp([
  `${MAY_I} ${TAKE}${ITS}${MEDICINE}`,
  `${MAY_I} ${LESS}${ITS}${MEDICINE}(?= \\|| (?:doses?|tonight|today|tomorrow|now|if|when|before|after|for)\\b)`,
  `${MAY_I} (?:take|mix|combine) \\w+(?: \\w+)? (?:with|and)${ITS}${MEDICINE}`,
  `\\b(?:do i (?:still )?need|(?:can|could|may|should) i have)${ITS}${MEDICINE}`,
  `\\bhow (?:much|many)${ITS}${MEDICINE}(?= \\|| (?:for|with|before|after|per|to (?:take|inject)|(?:should|do|can) i (?:take|need|inject|use))\\b)`,
  "\\bhow many (?:units|pills|tablets) (?:for|to (?:take|cover|inject)|(?:should|do|can) i (?:take|need|inject|use))\\b",
  "\\b(?:should|do) i (?:inject|bolus)\\b",
  `\\b(?:is|are) \\d+(?:\\.\\d+)? ?(?:units?|mg|mcg|iu)${ITS}${MEDICINE}`,
  `\\btime for${ITS}${MEDICINE}`,
  "(?:^|\\| )(?:more |extra )?insulin (?:for|to cover) ",
  `(?:^|\\| )${MEDICINE} (?:with(?: or without)?|before(?: or after)?|after) (?:food|meals?|eating|breakfast|lunch|dinner) \\|`,
  `\\b(?:missed|forgot|skipped)(?: to take| taking)?${ITS}${MEDICINE}[^|]*\\| (?:so |and )?(?:what now|now what|what (?:should|do) i do|is (?:that|it|this) (?:ok|okay|bad|safe))\\b`,
].join("|"));
/** Lower case, with "0.5" and "1,000" kept whole and "|" at the end of each clause. */
const clauses = (text: string): string => `${text.toLowerCase()} |`.replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/\.(?!\d)|[,;:!?\n]/g, " | ")
  .replace(/[^a-z0-9.|]+/g, " ").trim();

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
  if (MEDICINE_DOSE.test(clauses(String(text)))) matched.push("medicine-dose");
  return { deflect: matched.length > 0, matched };
}
