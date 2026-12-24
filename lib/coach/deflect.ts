import { US_MEDICINE_NAMES } from "@/lib/coach/medicine-names";

/** `insulin resistance` and the like are food topics; the medicine is not. */
const MEDICINE = `(?:${[...US_MEDICINE_NAMES, "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))",
  "metformin", "warfarin", "coumadin", "glipizide", "glyburide", "glimepiride", "gliclazide", "lithium", "statins?", "antibiotics?",
  "blood thinners?", "injections?", "meds", "pills?", "tablets?"].join("|")})\\b`;
/** "What should I skip on Ozempic?" asks about food, so a preposition ends the search for what is being skipped. */
const DIRECT = "(?: (?!(?:with|on|while|for|before|after|during|when|if|because)\\b)\\w+){0,3}";
const CHANGE = `(?:(?:take|mix|combine)(?: \\w+){0,3}|(?:use|inject|skip|miss|delay|stop|start(?: on)?|go on|come off|get off|quit|halve|double|split|crush`
  + `|cut|increase|reduce|lower|raise|change|switch|adjust)${DIRECT}) ${MEDICINE}`;
/** A medicine's name alone does not deflect ("what should I eat on Ozempic?"). Asking how much, when or whether to take it does. */
const MEDICINE_DOSE = new RegExp([
  `\\b(?:should|can|could|may|must|would|do) i(?: \\w+)? ${CHANGE}`,
  `\\b(?:ok|okay|alright|safe|fine|bad|best|better|time|when|how|do i need|do i have) to ${CHANGE}`,
  `\\bhow (?:much|many)(?: (?:more|less|extra|units?|mg|mcg|ml|doses?|of|my|the|long|rapid|fast|acting)){0,4} ${MEDICINE}`,
  `\\b(?:missed|forgot|skipped)${DIRECT} ${MEDICINE}`,
  `\\b(?:is|are) \\d+ ?(?:units?|mg|mcg|iu)(?: \\w+){0,2} ${MEDICINE}`,
  "\\bhow many units (?:for|to (?:take|cover)|should|do i (?:need|take|inject))\\b",
  "\\bunits?(?: \\w+){0,2} insulin\\b", "\\binsulin(?: \\w+){0,3} units?\\b", "\\binsulin (?:for|to cover) (?:\\d+|this|my|the|a)\\b",
].join("|"));

export const MEDICAL_PATTERNS: readonly { id: string; re: RegExp }[] = Object.freeze([
  { id: "diagnosis", re: /\b(diagnose|diagnosis|is this a symptom|am i in remission|do i have (colitis|uc|ulcerative colitis|crohn ?s|ibd))\b/ },
  { id: "worsening", re: /\b(is|are) my (colitis|uc|ulcerative colitis|inflammation|gut|disease)\b/ },
  { id: "flare-severity", re: /\b(how (bad|severe)|severity of)\b.*\b(flare|colitis|symptoms?)\b/ },
  { id: "flare-now", re: /\b(do|am) i (have|having|in) a? ?flare\b/ },
  { id: "medication-name", re: /\b(mesalamine|mesalazine|azathioprine|prednisone|prednisolone|infliximab|adalimumab|vedolizumab|budesonide|sulfasalazine|ibuprofen|nsaid)\b/ },
  { id: "medication-generic", re: /\b(medication|medicine|prescription|prescribe)\b/ },
  { id: "medicine-dose", re: MEDICINE_DOSE },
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
  return { deflect: matched.length > 0, matched };
}
