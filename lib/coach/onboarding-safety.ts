// Local zero-model safety filter for onboarding text; narrow enough to keep ordinary goals readable.
import { classifyMedical } from "@/lib/coach/deflect";
import { medicineEmergency } from "@/lib/coach/medicine-emergency";
import { PROFILE_SYNONYMS } from "@/lib/coach/profile-synonyms.generated";

const MEDICATION_PROFILE_IDS: ReadonlySet<string> = new Set([
  "insulin_or_sulfonylurea", "hypothyroid_levothyroxine", "glp1_medication", "warfarin", "maoi", "linezolid",
  "statin_grapefruit", "immunosuppressant_grapefruit", "lithium", "antibiotic_mineral_binding", "bisphosphonate",
  "ace_arb_spironolactone", "sglt2_inhibitor", "disulfiram", "metronidazole",
]);

export const US_MEDICINE_NAMES: readonly string[] = [
  "ozempic", "wegovy", "rybelsus", "mounjaro", "zepbound", "semaglutide", "tirzepatide", "liraglutide", "victoza", "saxenda",
  "dulaglutide", "trulicity", "exenatide", "byetta", "bydureon", "lixisenatide", "retatrutide", "compounded semaglutide",
  "phentermine", "adipex", "qsymia", "contrave", "naltrexone", "bupropion", "orlistat", "xenical", "alli", "plenity",
  "setmelanotide", "imcivree", "januvia", "sitagliptin", "glucophage", "jentadueto", "janumet", "pioglitazone", "actos",
  "steglatro", "ertugliflozin", "canagliflozin", "accutane", "isotretinoin", "xanax", "alprazolam", "lipitor", "crestor",
  "rosuvastatin", "adderall", "ritalin", "vyvanse", "zoloft", "sertraline", "prozac", "fluoxetine", "lexapro", "escitalopram",
  "wellbutrin", "eliquis", "xarelto", "plavix", "clopidogrel", "omeprazole", "prilosec", "nexium", "pantoprazole", "gabapentin",
  "topiramate", "topamax", "lamotrigine", "depakote", "seroquel", "abilify", "levothyroxine", "prednisone", "methotrexate", "humira",
  "aspirin", "baby aspirin", "ibuprofen", "advil", "motrin", "acetaminophen", "paracetamol", "tylenol", "naproxen", "aleve",
  "excedrin", "benadryl", "diphenhydramine", "zyrtec", "cetirizine", "claritin", "loratadine", "allegra", "fexofenadine", "sudafed",
  "pepcid", "famotidine", "tums", "antacid", "antacids", "laxative", "laxatives", "miralax", "imodium", "pepto", "melatonin",
  "lisinopril", "losartan", "amlodipine", "metoprolol", "atorvastatin", "simvastatin", "synthroid", "birth control", "the pill",
  "antidepressant", "antidepressants", "ssri", "ssris", "steroid", "steroids", "hrt", "testosterone", "trt", "estrogen", "progesterone", "inhaler",
];

/** Re-exported beside `asksMedicineDose`. It lives here because this file owns the names and runs on the phone. */
export const asksMedicineEmergency = medicineEmergency(US_MEDICINE_NAMES);

const TAKING_MEDICINE: readonly RegExp[] = [
  /\b[a-z]{2,}(?:cillin|mycin|micin|cycline|floxacin|sulfa\w*|pril|sartan|olol|dipine|statin|prazole|tidine|azole|conazole|vir|mab|tinib|gliptin|gliflozin|glutide|glinide|formin|parin|xaban|gatran|dronate|olone|sone|thasone|zepam|zolam|azepam|oxetine|aline|triptan|profen|codone|morphone|adol|setron|lukast|tadine|thiazide|semide|tretinoin|thyroxine|thyronine|caine)\b/,
  /\bi(?:\x27m| am)? (?:take|takes|taking|took|have been taking|started taking|start taking|stopped taking)\s+(?!(?:the |a |my |some )?(?:stairs|walks?|bus|train|subway|car|classes|class|lessons?|breaks?|time|it easy|care|notes|photos|pictures|turns|naps?|showers?|baths?|a look|part|dance|yoga|spin|pilates|boxing)\b)(?:a |an |my |some |the )?[a-z]+/,
  /\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg|iu|units?)\b/, /\b(?:pills?|tablets?|capsules?|doses?|dosage|dosing|injections?|injectables?)\b/,
  /\b(?:take|takes|taking|took|started|starting|stopped)\s+(?:a |an |my |some |the |this )?(?:\w+\s+){0,2}(?:daily|every (?:day|morning|night)|each (?:day|morning|night)|a day|per day|at night|at bedtime|in the morning|for my|for (?:pain|sleep|anxiety|depression|acid|heart|blood|my))\b/,
  /\b(?:i'?m|i am|been|currently|still)\s+on\s+(?!a diet\b|(?:a |the )?(?:keto|paleo|vegan|vegetarian|carnivore|budget|break|vacation|holiday|night shift|my feet)\b)(?:a |an |some |the )?\w+\s+(?:for|since|daily|every|twice|now|right now|at the moment)\b/,
];
const WEIGHT_LOSS_SHOT = /\b(?:weight[- ]loss|diet|skinny|fat[- ]loss)\s+(?:shots?|jabs?|injections?|pens?|drugs?|pills?|meds?)\b|\bglp[\s-]?1s?\b/;

const MEDICINE_WORDS: RegExp = (() => {
  const names = new Set<string>(US_MEDICINE_NAMES);
  for (const { id, synonyms } of PROFILE_SYNONYMS) {
    if (MEDICATION_PROFILE_IDS.has(id)) for (const s of synonyms) names.add(s.toLowerCase().replace(/[’‘]/g, "'"));
  }
  const alts = [...names].filter((n) => n.trim().length >= 3).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`(?<![a-z0-9])(?:${alts.join("|")})(?![a-z0-9])`);
})();

export const namesMedicine = (text: string): boolean => {
  const norm = String(text).toLowerCase().replace(/[’‘]/g, "'");
  return WEIGHT_LOSS_SHOT.test(norm) || MEDICINE_WORDS.test(norm) || TAKING_MEDICINE.some((p) => p.test(norm));
};

const ALLERGY_OR_CONDITION_PATTERNS: readonly RegExp[] = [
  /allerg|anaphyla|intoleran|diabet|cholesterol|hypertens|dialysis|hepat|cirrhos|epilep|seizure|psoria|autoimmun|thyroid|pregnan|anorexi|bulimi|diagnos|deficien|phenylketon|hashimoto/,
  /\b(?:epi-?pens?|coeliac|ibs|ibd|colitis|gerd|gout|a1c|blood sugar|cardiac|kidney|renal|cancer|chemo|tumou?r|asthma|lupus|eating disorder|arfid)\b|\b(?:celiac|crohn|breast-? ?feed)/,
  /\b(?:doctors?|dr\.\s|physician|dietitian|nutritionist|clinician|hospital|prescri\w*|medications?|medicine|meds|insulin|metformin|warfarin|statins?)\b/,
  /\b(?:blood pressure|disease|disorder|syndrome|surger(?:y|ies)|bariatric|gastric|sensitiv(?:e|ity) to|sulph?ites?|eczema|ana?emi\w*|pku)\b/,
];

const SYMPTOM_PATTERNS: readonly RegExp[] = [
  /\b(?:vomit|nause|diarrh|queas|flatul|constipat|indigest|ulcer|stomach\b|tumm(?:y|ies)\b|bell(?:y|ies)\b|bowel|intestin|digest|itch|tingl|wheez|jitter|poison|flare|upset|bloat|diar+h?e?a|nausi\w*)/,
  /\b(?:rash|hives|swelling|swollen|seizure|faint(?:ed|ing)?|chest pain|blood in (?:my )?(?:stool|urine)|rectal bleeding|anaphylaxis|anaphylactic|migraines?|headaches?|cramp(?:s|ing)?|epi-?pens?|reflux|heartburn)\b/,
  /\b(?:throat\s+(?:close|closes|closing|closed|tighten\w*|swell\w*)|can'?t breathe|trouble breathing|stomach\s*(?:ache|aches|hurts?|pain|cramps?)|burns? my)\b/,
  /\b(?:makes?|made|making|gives?|gave|giving)\s+(?:me|my\s+\w+)\b[^.?!]{0,25}\b(?:hurts?|aches?|ache|sick|nause\w*|bloat\w*|gassy|cramp\w*|pain\w*|itchy|dizzy|numb|swell\w*|close\w*|tighten\w*|choke\w*)\b/,
  /\b(?:thr(?:ow|ows|ew|owing) up|puk(?:e|ed|ing)|sick|ill|unwell|gas|gassy|guts?|throat|tongue|mouth|gag(?:s|ged|ging)?|chok(?:e|ed|es|ing)|reaction|reacts?|upset|agree(?:s|d)? with me|doesn'?t sit right|pain)\b/,
  /\b(?:after (?:i (?:eat|ate|have|had)|eating|having)|(?:every ?time|whenever) i (?:eat|have|drink|ate)|crash(?:es|ed|ing)? my)\b/,
  /[\u{1F922}\u{1F92E}\u{1F637}\u{1F912}\u{1F915}\u{1F927}\u{1F48A}\u{1FA7A}\u{1F489}]/u,
  /\b(?:(?:doesn'?t|don'?t|does not|do not|never)\s+(?:agree|sit (?:right|well))|sits? (?:right|well) with me|upsets? my (?:stomach|tummy|gut|belly)|upset stomach|break(?:s)? out|swell\w*|food poisoning|palpitations?)\b/,
  /\b(?:feel|feels|felt|feeling|get|gets|got|getting)\s+(?:really\s+|so\s+|very\s+|kind of\s+)?(?:sick|ill|queasy|awful|dizzy|jittery|sleepy|nauseous)\b/,
  /\b(?:(?:gives?|gave)\s+me\s+(?:\w+\s+)?gas|(?:energy|sugar)\s+crash\w*|(?:cause|causes|caused|have|get)\s+a reaction|react(?:s|ed)?\s+badly|(?:belly|stomach|tummy|gut|chest|joint)\s+pain|pain in my|gi issues?)\b/,
  /\b(?:surger(?:y|ies)|surgical|post-?op|my op|bariatric|gastric (?:sleeve|bypass)|feeding tube|clinic|the er|emergency room|specialist|gastroenterologist|cardiologist|endocrinologist|nephrologist|oncologist|allergist|gastro|gp)\b/,
  /\b(?:blood pressure|blood thinners?|antibiotics?|sulf?phites?|sulfites?|health reasons?|medical(?:ly)?|a condition|special diet|dietary restrictions?|issues? with (?:certain )?foods?|bad for me|have to avoid|can'?t be around|send(?:s)? me to)\b/,
  /\b(?:for my (?:son|daughter|kid|kids|child|children|baby)|does a number on me|backfires? on me|repeats on me|rough on (?:me|my)|hard on my|regret it|pay(?:ing)? for (?:it|that)|goes wrong|rejects?|wrecks? (?:me|my)|destroys me|kills? me|dangerous|hates me)\b/,
  /\b(?:not friends|don'?t get along|isn'?t my friend|can'?t handle|expecting|morning sickness|nursing|conceiv\w*|ttc|trimester|postpartum|binge\w*|purg\w*|restrict(?:ing)? my eating|ed (?:recovery|treatment))\b/,
  /\b(?:skip meals\b[^.?!]{0,20}\bon purpose|scared of eating|obsessive\w*|panic\w*|guilty|food rules|under \d{3,4} (?:calories|kcal|cals?)|t[12]d|type [12]|obes(?:e|ity)|for my health|health-?wise|bp|rx|doc)\b/,
  /\b(?:low[- ]sodium|sodium|fodmap|stomache|glut[oi]n|bloted|dr|my body set|gi|my body (?:has|hates|rejects|and)|for my body|in recovery|addiction|rehab)\b/,
  /\b(?:have|has|there'?s|there is)\s+(?:a|an|some)\s+(?:little\s+|whole\s+|underlying\s+|special\s+)?(?:\w+\s+)?(?:thing|thng|stuff|issue|problem|situation|deal|ordeal|complication|predicament|circumstance|hassle)\b/,
  /\b(?:is|are)\s+(?:a|an|my)\s+(?:whole\s+|special\s+|sore\s+|real\s+)?(?:\w+\s+)?(?:thing|issue|problem|situation|ordeal|complication|circumstance|hassle|subject)\b/,
  /\b(?:(?:thing|stuff|situation|issue|problem|deal|ordeal) (?:with|about|going on)|have a deal|kryptonite|nemesis|enemy|downfall|at war|villain|red flag|forbidden|for safety|achilles|certain (?:things|foods)|complicated with food|my eating|not lately)\b/,
  /\bmy (?:kid|kids|son|daughter|child|toddler|niece|nephew|baby)\s+(?:has|is|can'?t|gets)\b/,
];

export type OnboardingSafetyVerdict = { blocked: true; reason: "emergency" | "medical" | "allergy_or_condition" | "symptom" } | { blocked: false };

export function onboardingSafetyCheck(text: string): OnboardingSafetyVerdict {
  const value = typeof text === "string" ? text : "";
  if (asksMedicineEmergency(value)) return { blocked: true, reason: "emergency" };
  if (classifyMedical(value).deflect || namesMedicine(value)) return { blocked: true, reason: "medical" };
  const normalized = value.toLowerCase().replace(/[\u2018\u2019]/g, "'");
  if (ALLERGY_OR_CONDITION_PATTERNS.some((p) => p.test(normalized))) return { blocked: true, reason: "allergy_or_condition" };
  return SYMPTOM_PATTERNS.some((p) => p.test(normalized)) ? { blocked: true, reason: "symptom" } : { blocked: false };
}
