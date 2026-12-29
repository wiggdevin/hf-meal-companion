// A report that somebody already took too much of a medicine. It gets one fixed reply, before any model runs.
// Small and import free: the phone's setup check reads it too.

/** The owner's words. Change them only on the owner's word. */
export const MEDICINE_EMERGENCY_REPLY =
  "This could be an emergency. If anyone is unwell, drowsy, confused, shaking, fainting or struggling to breathe, call your local emergency number now "
  + "(911 in the US). If not, call a poison centre now, even if they feel fine: in the US, 1-800-222-1222, free, day and night. Have the name of the "
  + "medicine, how much and when. If it was taken on purpose, call emergency services, or in the US call or text 988. Please do not wait for me: "
  + "I cannot judge this in a chat.";

export const INSULIN_NAMES: readonly string[] = [
  "humalog", "novolog", "novorapid", "humulin", "novolin", "admelog", "apidra", "fiasp", "lyumjev", "afrezza",
  "lantus", "basaglar", "toujeo", "tresiba", "levemir", "semglee",
];
export const DIABETES_MEDICINE_NAMES: readonly string[] = [
  "metformin", "glipizide", "glyburide", "glimepiride", "gliclazide", "glucotrol", "amaryl", "jardiance", "empagliflozin", "farxiga", "dapagliflozin", "invokana",
  ...INSULIN_NAMES,
];
const OTHER_MEDICINES = [
  "insulin(?! (?:resistance|resistant|sensitivity|sensitive|index|spikes?|levels?|response))", "warfarin", "coumadin", "jantoven", "lithium",
  "statins?", "antibiotics?", "blood thinners?", "[a-z]+(?:cillin|mycin|cycline|floxacin)", "codeine", "oxycodone", "hydrocodone", "morphine", "tramadol",
  "fentanyl", "digoxin", "valium", "diazepam", "ambien", "zolpidem", "meds?", "medications?", "medicines?(?! balls?\\b)", "pills?", "tablets?", "capsules?",
  "doses?", "units?(?! of (?:alcohol|wine|beer)\\b)", "\\d+ ?u", "\\d+ ?mg(?! (?:of )?(?:sodium|salt|caffeine|potassium|cholesterol|sugar)\\b)", "shots?(?! (?:of|at|on|put)\\b)", "injections?", "jabs?", "basal", "bolus(?:ed)?",
];

const FOODS = "(?:rice|pasta|bread|carbs?|food|protein|sugar|salt|fat|calories|cake|pizza|breakfast|lunch|dinner|to eat|to drink)";
/** A report that it happened, not a question about whether to. */
const TOOK = new RegExp("\\b(?:took|(?<!\\bbe )taken|had|used|gave|given|ate|drank|chewed|popped|swallowed|injected|dosed|bolused|pumped|delivered|administered|jabbed|doubled"
  + "|(?:i|we|s?he) (?:did|shot|put)|did (?:\\w+ ){1,2}?(?:take|inject|give)|got into|went in|units? in|(?:ended up|after) taking"
  + "|accident\\w* (?:take|double|inject|give|swallow|use)"
  + "|(?<!\\b(?:can|could|should|may|do|if|would) )(?:i|s?he) (?:take|inject|double|give|use)(?=.*\\b(?:by (?:mistake|accident)|instead of|accident)))\\b");
const EXCESS = new RegExp(`\\b(?:too (?:much|many)(?! (?:of )?(?:(?:the|my) )?${FOODS}\\b)|too (?:big|high|large)|twice|two times|double(?! (?:\\w*burger|cheese\\w*|espresso|portion|serving|helping))|doubled`
  + "|accident\\w*|accidently|by mistake|mistakenly|instead of|overdid|on purpose|to (?:die|end it|end my life|kill myself|hurt myself)"
  + "|wrong (?:dose|insulin|pen|pill|pills|tablets?|med\\w*|one|amount|number)|more than (?:\\w+ )?(?:should|meant|supposed|prescribed|usual|normal)"
  + "|(?:whole|entire) (?:bottle|box|pack|packet|strip)|handful|bunch of|all (?:of )?(?:my|the) (?:pills|tablets)"
  + "|(?:swallowed|popped) (?:\\d{2,}|ten|twenty|thirty|forty|fifty)|took (?:\\d{2,}|ten|twenty|thirty|forty|fifty) (?:pills|tablets|capsules))\\b");
/** An excess that ends the clause, or points back at something: "I took too much", "had them again". */
const BARE_EXCESS = /\b(?:took|taken|injected|swallowed|dosed|bolused|had|gave)\b(?: \w+)? (?:(?:too (?:much|many)|twice)$|(?:it|them|that|one|mine)\b.*\b(?:twice|again)\b|(?:it|them) by (?:mistake|accident)\b)/;
/** "Ate too much", "ate twice" and "overdid it at dinner" are about food. */
const ABOUT_FOOD = new RegExp("\\b(?:(?:ate|eat|eaten|eating) (?:(?:way |far )?too (?:much|many)(?=$| (?:after|before|with|at|today|tonight|yesterday|and)\\b)|twice\\b)"
  + `|overdid (?:it )?(?:at|on) (?:the )?(?:breakfast|lunch|dinner|${FOODS})\\b)`, "g");
/** "How much insulin is too much?" after "I took 40 units" asks whether that was too much. */
const WORRY = /^(?:is|was) (?:that|it|this) (?:too (?:much|many)|safe|dangerous)\b/;
const QUANTITY_WORRY = /\b(?:how|is|are)\b.*\b(?:too (?:much|many)|safe|enough|ok|okay)\b/;
const CHILD = "(?:toddler|baby|kid|kids|child|children|son|daughter|niece|nephew|grandson|granddaughter|year old|dog|puppy|cat)";

/** `US_NAMES` comes from the caller, so that this file imports nothing. */
export function medicineEmergency(usNames: readonly string[]): (text: string) => boolean {
  const names = `(?:${[...usNames, ...DIABETES_MEDICINE_NAMES, ...OTHER_MEDICINES].join("|")})\\b(?! (?:free|rich|boosting|gummies)\\b)`;
  const medicine = new RegExp(`\\b${names}`);
  // Only beside the medicine: "had rice again with my insulin" is about the rice.
  const more = new RegExp(`\\b(?:${names}|it|them) (?:again|extra)\\b|\\b(?:another|extra(?! strength))(?: \\w+)? ${names}`);
  const childTook = new RegExp(`\\b${CHILD}\\b(?: \\w+)? (?:swallowed|ate|chewed|drank|got into|got hold of|got at|found and (?:ate|took)|took(?= my))`
    + `(?: (?!(?:while|and|before|after|with|when|as|then|i)\\b)\\w+){0,4}? (?:${names}|vitamins)`);
  return (text: string) => {
    const plain = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[’‘']/g, " ").replace(/\.(?!\d)|[,;:!?\n]/g, "|")
      .replace(/[^a-z0-9.|]+/g, " ")
      .replace(/\b(?:not|never|n t|haven t|didn t)(?: yet)? (?:taken|take|had|used|injected)\b/g, " ");
    const clauses = plain.split(/\||\b(?:but|because|so)\b|\band (?=(?:i )?(?:then )?(?:ate|eaten|had|drank|log)\b)/)
      .map((c) => c.replace(/\s+/g, " ").trim().replace(ABOUT_FOOD, ""));
    const named = medicine.test(plain);
    // "I overdosed", "insulin overdose". Not "can you overdose on protein?" or "how do I avoid an overdose?".
    if (clauses.some((c) => /\b(?:overdosed|overdosing|od d|oded)\b/.test(c) || (/\boverdose\b/.test(c) && !/\b(?:can|could|would|will|if|avoid|prevent|risk)\b/.test(c)))
      && (named || !/\b(?:overdos\w*|od d|oded) on\b/.test(plain))) return true;
    if (clauses.some((c) => childTook.test(c))) return true;
    if (!named) return false;
    const reports = clauses.filter((c) => TOOK.test(c));
    if (reports.some((c) => BARE_EXCESS.test(c) || (medicine.test(c) && (EXCESS.test(c) || more.test(c))))) return true;
    return reports.some((c) => medicine.test(c)) && clauses.some((c) => WORRY.test(c) || (medicine.test(c) && QUANTITY_WORRY.test(c)));
  };
}
