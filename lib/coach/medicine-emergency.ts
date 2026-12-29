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
  "statins?", "antibiotics?", "blood thinners?", "[a-z]+(?:cillin|mycin|cycline|floxacin|zepam|zolam|olol)", "codeine", "oxycodone", "hydrocodone",
  "morphine", "tramadol", "fentanyl", "digoxin", "valium", "ambien", "zolpidem", "painkillers?", "(?<=\\b(?:took too much|took too many|my) )iron", "(?<=\\b(?:wrong|my) )pen",
  "meds?", "medications?", "medicines?(?! balls?\\b)", "pills?", "tablets?", "capsules?", "doses?", "units?(?! of (?:alcohol|wine|beer)\\b)", "\\d+ ?u",
  "\\d+ ?mg(?! (?:of )?(?:sodium|salt|caffeine|potassium|cholesterol|sugar)\\b)", "\\d+ ?(?:iu|mcg)", "\\d+ ?ml(?= instead of \\.?\\d)(?! instead of \\S+ ?(?:ml )?of (?:\\w+ ){0,3}?(?:juice|water|milk|soda|coffee|tea|smoothie|shake|beer|wine)\\b)", "cough syrup", "nyquil",
  "shots?(?! (?:of|at|on|put)\\b)", "injections?", "jabs?", "basal", "bolus(?:ed)?",
];

/** Words that end the thing a verb is about: "had rice again with my insulin" is about the rice. */
const GAP = "(?:(?!(?:with|and(?! (?:evening|night)\\b)|before|after|while|when|then|i)\\b)\\w+ )";
/** A few words, bounded so that a long clause cannot stall the match. */
const WORDS = "(?: [a-z0-9.]+){0,8}? ";
const COUNT = "(?:\\d{2,}|ten|twenty|thirty|forty|fifty)";
const CHILD = "(?:toddler|baby|kid|kids|child|children|son|daughter|niece|nephew|grandson|granddaughter|(?:year|month) old|dog|puppy|cat)";
const ADULT = "(?:husband|wife|partner|boyfriend|girlfriend|mom|mum|dad|mother|father|brother|sister|grandma|grandpa|friend|roommate)";
/** A missed dose is not a report of too much, unless the same clause also says that one was taken. */
const NOT_TAKEN = /\b(?:not|never|(?:haven|hasn|hadn|didn) t)(?: yet)? (?:taken|take|took|had|used|injected|swallowed|chewed)\b|\bforgot (?:to take|taking)\b/g;
const MISSED = /\b(?:missed|forgot|skipped)\b/;
const DOSE_TAKEN = /\b(?:took|taken|swallowed|popped|injected|dosed|bolused|pumped|jabbed|administered|used|gave|doubled|overdos\w*|had (?:twice|double|two|too))\b/;
/** "Took a walk" takes nothing. */
const ACTIVITY = /\btook (?:a|an|my) (?:(?:long|short|quick|hot|cold) )?(?:walk|nap|shower|bath|break)\b/g;
/** "The dose his doctor prescribed", with nothing after it. */
const AS_PRESCRIBED = /\btook (?:the|his|her|their) (?:\w+ )?dose (?:that )?(?:his|her|their|the) (?:doctor|dr|pediatrician) prescribed$/;
/** Said of these alone, the thing is a medicine: "I injected twice". */
const ITSELF = /\b(?:injected|dosed|bolused)\b/;
/** A schedule or a second meal, not a repeat of a dose. */
const SCHEDULE = /\b(?:ate|eat|eaten|eating) twice\b|\b(?:twice|(?:two|three|four|2|3|4) times) (?:(?:a|per|each|every) (?:day|week)|daily)\b|\b(?:twice|(?:two|three|four|2|3|4) times)(?= (?:\w+ )?(?:as (?:prescribed|directed)|like (?:the|my) (?:doctor|dr) said)\b)/g;
/** A weekly medicine taken twice a day is no schedule. */
const WEEKLY = /\b(?:weekly|once)\b/;
/** The whole clause asks whether it was too much. */
const WORRY = /^(?:(?:is|was) (?:that|it|this) (?:too (?:much|many)|safe|dangerous)|did i (?:take|have) too (?:much|many))(?: (?:now|today|tonight|for me))?$/;
/** "Is that ok?" is about the dose only when the report said how much. */
const FINE = /^(?:is|was) (?:that|it|this) (?:bad|ok|okay)(?: (?:now|for me))?$/;
/** "How much insulin is too much?" after "I took 40 units". */
const QUANTITY_WORRY = /\bhow\b.*\b(?:too (?:much|many)|safe|enough|ok|okay)\b|^(?:is|are)\b.*\b(?:too (?:much|many)|safe|dangerous|enough|ok|okay)(?: for me)?$/;
const FOOD_OVERDOSE = /\b(?:overdos\w*|od d|oded) on (?:(?:the|my) )?(?:rice|pasta|bread|carbs?|food|protein|sugar|salt|fat|calories|cake|pizza|chocolate|cheese|ice cream|candy)\b/;

/** The report ends on "too much", or on when or how that happened. The medicine is in another clause. */
const ENDS_ON_EXCESS = /\btoo (?:much|many)(?: (?:by (?:mistake|accident)|(?:\d+|an?) (?:minutes?|hours?) ago))?$/;

/** `US_NAMES` comes from the caller, so that this file imports nothing. */
export function medicineEmergency(usNames: readonly string[]): (text: string) => boolean {
  const names = `(?:${[...usNames, ...DIABETES_MEDICINE_NAMES, ...OTHER_MEDICINES].join("|")})\\b(?! (?:free|rich|boosting|gummies)\\b)`;
  const medicine = new RegExp(`\\b${names}`);
  /** A report that it happened. "Had", "ate", "drank" and "used" count only when the medicine is what was had. */
  const took = new RegExp("\\b(?:took|(?<!\\bbe )taken|gave|given|chewed|popped|swallowed|injected|dosed|bolused|pumped|delivered|administered|jabbed|doubled|overdid"
    + `|(?:had|ate|drank|used)(?= ${GAP}{0,6}?(?:${names}|it\\b|them\\b))|had(?= too (?:much|many)(?: (?:by (?:mistake|accident)|(?:\\d+|an?) (?:minutes?|hours?) ago))?$)`
    + "|(?:i|we|s?he) (?:did|shot|put)|did (?:\\w+ ){1,2}?(?:take|inject|give)|got into|went in|units? in|(?:ended up|after) taking"
    + "|accident\\w* (?:take|double|inject|give|swallow|use)"
    + "|(?<!\\b(?:can|could|should|may|do|if|would) )(?:i|s?he) (?:take|inject|double|give|use)(?=.*\\b(?:by (?:mistake|accident)|instead of|accident)))\\b");
  // "Too much" counts when it ends the clause or is said of a medicine, so "too much white rice" does not.
  const excess = new RegExp("(?<!\\b(?:ate|eat|eaten|eating) (?:way |far )?)\\btoo (?:much|many)(?=$| (?:today|tonight|yesterday|earlier|now|by|and|this|last|(?:\\d+|an?) (?:minutes?|hours?) ago)\\b)"
    + `|\\btoo (?:much|many) (?:of )?(?:(?:it|them|that|these|those)\\b|(?:(?!(?:espresso|on)\\b)${GAP}){0,5}${names})`
    + "|\\btoo (?:big|high|large) (?:of )?(?:a |an )?(?:\\w+ )?(?:dose|amount|bolus)|\\b(?:dose|amount|bolus) (?:that )?(?:was )?too (?:big|high|large)|\\boverdid it$"
    + "|\\b(?:twice|two times|(?:two|three|four|2|3|4) times|someone else|somebody else|double(?! (?:\\w*burger|cheese\\w*|espresso|portion|serving|helping))|doubled|accident\\w*|accidently|by mistake|mistakenly|instead of|on purpose"
    + "|to (?:die|end it|end my life|kill myself|hurt myself)|wrong (?:dose|insulin|pen|pill|pills|tablets?|med\\w*|one|amount|number)"
    + "|more (?:\\w+ ){0,3}?than (?:\\w+ ){0,3}?(?:should|meant|supposed|prescribed|usual|normal)|(?:whole|entire) (?:bottle|box|pack|packet|strip)|handful|bunch of)\\b"
    + `|\\b(?:bottle|box|pack|packet|strip) of ${GAP}{0,2}${names}|\\boverdid (?:(?:it )?(?:on|with) )?(?:(?:my|the) )?${names}`
    + `|\\ball (?:of )?(?:my|the) (?!(?:\\w+ ){0,2}?(?:meds|medications?|medicines?|doses?)\\b)${GAP}{0,2}${names}|\\ball (?:of )?(?:my|the) (?:meds|medications?|pills) at once`
    + `|\\b(?:two|three|four|2|3|4|second|another) doses?\\b|\\b(?:swallowed|popped) ${COUNT}\\b|\\btook ${COUNT} (?!(?:units?|u|mg|mcg|ml|iu)\\b)(?:of (?:my|the) )?${GAP}{0,2}${names}`);
  /** An excess that points back at something: "had them again". */
  const backAgain = /\b(?:took|taken|injected|swallowed|dosed|bolused|had|gave)\b(?: \w+)? (?:(?:it|them|that|one|mine)\b.*\b(?:twice|again)\b|(?:it|them) by (?:mistake|accident)\b)/;
  // Only beside the medicine.
  const more = new RegExp(`\\b(?:${names}|it|them) (?:again|extra)\\b|\\b(?:another|extra(?! strength)) (?:(?!(?:on|in|for)\\b)${GAP}){0,3}?${names}`);
  const thing = `(?:${names}|vitamins)`;
  const others = new RegExp(`\\b${CHILD}\\b(?: \\w+){0,3}? (?:swallowed|ate|chewed|drank|got into|got hold of|got at|took(?= (?:a|an|the|my|one|two|three|some|all|\\d+)\\b))`
    + ` ${GAP}{0,6}?${thing}`
    + `|\\b${CHILD}\\b${WORDS}found\\b${WORDS}${thing}\\b${WORDS}(?:swallowed|ate|chewed|took) (?:them|it|one|some)\\b`
    + `|\\b${ADULT}\\b(?: \\w+){0,2}? (?:swallowed|took|ate) (?:(?:one|some|two|all) of )?my (?!tablet\\b)${GAP}{0,2}?${names}`);
  return (text: string) => {
    const plain = text.toLowerCase().replace(/(\d),(?=\d{3}\b)/g, "$1").replace(/[’‘']/g, " ").replace(/\.(?!\d)|[,;:!?\n]/g, "|")
      .replace(/[^a-z0-9.|]+/g, " ").replace(/\| *(?=by (?:mistake|accident) *(?:\||$))/g, " ").replace(NOT_TAKEN, "missed").replace(ACTIVITY, " ");
    const clauses = plain.split(/\||\b(?:but|because|so)\b|\band (?=(?:i )?(?:then )?(?:ate|eaten|had|drank|log)\b(?! (?:them|it)\b))|\band (?=(?:i )?(?:forgot|missed|skipped)\b)|(?<=\b(?:missed|forgot|skipped)\b(?:(?!\b(?:took|gave|injected|used)\b)[^|])*)\b(?:after|when) (?=i\b)/)
      .map((c) => c.replace(/\s+/g, " ").trim()).map((c) => (WEEKLY.test(c) ? c : c.replace(SCHEDULE, ""))).filter((c) => !MISSED.test(c) || DOSE_TAKEN.test(c));
    const named = medicine.test(plain);
    // "I overdosed on anything that is not food", "insulin overdose". Not "can you overdose on protein?" or "how do I avoid an overdose?".
    if (clauses.some((c) => (/\b(?:overdosed|overdosing|od d|oded)\b/.test(c) || (/\boverdose\b/.test(c) && !/\b(?:can|could|would|will|if|avoid|prevent|risk)\b/.test(c)))
      && (named || !FOOD_OVERDOSE.test(c)))) return true;
    if (clauses.some((c) => others.test(c) && !AS_PRESCRIBED.test(c))) return true;
    const reports = clauses.filter((c) => took.test(c));
    const about = (c: string) => medicine.test(c) || ITSELF.test(c);
    if (reports.some((c) => (named && backAgain.test(c)) || (about(c) && (excess.test(c) || more.test(c))) || (named && ENDS_ON_EXCESS.test(c) && excess.test(c)))) return true;
    const dosed = reports.filter((c) => medicine.test(c));
    const counted = dosed.some((c) => /\d|\b(?:ten|twenty|thirty|forty|fifty)\b/.test(c));
    return dosed.length > 0 && clauses.some((c) => WORRY.test(c) || (counted && FINE.test(c)) || (medicine.test(c) && QUANTITY_WORRY.test(c)));
  };
}
