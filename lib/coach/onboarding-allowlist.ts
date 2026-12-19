// Allowlist gate in front of the onboarding extraction model; deny-list checks still run first.
const WORDS = [
  "a an the i i'm im i've ive i'd id me my we we're our us you your it it's its this that is am are was were be been being do does did doing have has had having and or but so as at by for from in into of on to with about than then too very really quite pretty just also still mostly usually always often sometimes generally typically normally currently right now these days around roughly approximately approx about maybe probably like ish what how much many more less most least some any all each every both other another few lot lots little bit kind sort not no don't dont do never yes yeah yep ok okay sure hi hello hey thanks thank please would will could should want wants wanted wanting need needs needed hope hoping hoped trying try tried tries looking aim aiming plan planning planned goal goals target targets get gets got getting go goes going went able here there up down out over under between least start started starting begin again already well know think say said tell rather prefer prefers one ones who which good better great",
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred half quarter once twice thrice couple",
  "lose losing lost drop dropping dropped cut cutting shed shedding gain gaining gained build building built add adding pack packing put weight weights fat body muscle muscles muscular lean leaner leaning tone toned toning bulk bulking recomp recomposition maintain maintaining maintenance keep keeping stay staying same where steady stronger strong strength fitter fitness composition shape healthy healthier slim slimmer trim smaller bigger size progress slowly slow quick gradual gradually steadily pace rate per",
  "pounds pound lb lbs kg kgs kilo kilos kilogram kilograms ft foot feet in inch inches cm cms centimeter centimeters centimetre centimetres m meter meters metre metres tall height weigh weighs weighed weighing currently",
  "age aged old years year yrs yr yo born birthday turning turned turn male female man woman guy girl boy lady gal dude men women",
  "active activity inactive sedentary lightly light moderate moderately very exercise exercises exercising workout workouts work works working out train trains training trained gym lift lifts lifting lifted weightlifting powerlifting bodybuilding strength cardio run runs running ran runner jog jogs jogging walk walks walking walked hike hikes hiking swim swims swimming bike bikes biking cycling ride riding yoga pilates crossfit hiit boxing climbing climb dance dancing sport sports play plays playing basketball soccer football tennis volleyball baseball softball golf hockey rowing row martial arts class classes session sessions steps step desk job office sit sits sitting seated stand stands standing feet all day days week weeks weekly month months daily everyday hour hours minute minutes mins min times time job jobs shift shifts physical busy home school student retired",
  "monday mondays tuesday tuesdays wednesday wednesdays thursday thursdays friday fridays saturday saturdays sunday sundays mon tue tues wed thu thur thurs fri sat sun weekday weekdays weekend weekends today tomorrow",
  "meal meals breakfast breakfasts lunch lunches dinner dinners supper snack snacks snacking eat eats eating ate first last morning mornings noon midday afternoon afternoons evening evenings night nights late early am pm o'clock oclock clock usually around before after",
  "cook cooks cooking cooked cook's chef kitchen prep prepping prepped meal-prep simple easy minimal scratch effort fancy recipes recipe quick microwave time much enjoy enjoys love loves hate hates mind",
].join(" ");

export const ONBOARDING_WORDS: ReadonlySet<string> = new Set(WORDS.split(/\s+/).filter(Boolean));
export const ONBOARDING_ALLOWLIST_MAX_CHARS = 300;
const MAX_TOKENS = 60;
const PLAIN_CHARS = /^[a-z0-9' .,!?;:&()/"%-]*$/;
const NUMBER = /^\d{1,4}(?:\.\d{1,2})?$/;
const SHAPE_PATTERNS: readonly RegExp[] = [
  /\?/, /\b(?:makes?|made|gives?|gave)\s+me\b/, /\b(?:after|before|when|whenever|every ?time)\s+(?:i\s+)?(?:eat|eating|ate)\b/,
  /\b(?:don'?t|do not|never|not|no|only|stop|stopped|can'?t|cannot|won'?t)\s+(?:\w+\s+)?(?:eat|eats|eating|ate)\b/,
  /\b(?:eat|eats|eating|ate)\b[^.!;]{0,20}\b(?:under|below|less than|no more than|at most)\s+\d/,
  /\b(?:i'?m|i am|im)\s+(?:about\s+|around\s+|almost\s+|nearly\s+)?\d{1,2}\s+(?:weeks?|months?)\b/,
  /\b\d{1,2}\s+(?:weeks?|months?)\s+(?:along|in|pregnant|postpartum)\b/, /\brun down\b|\bworn out\b/,
  /\b(?:one|1|a single|single)\s+meals?\s+(?:a|per|each)\s+day\b|\b(?:eat|eats|eating|ate)\s+once\b|\bonce\s+(?:a|per)\s+day\b[^.!;]{0,20}\beat/,
];
const HAVE_NOUNS = new Set("desk job goal goals target gym office busy plan physical active very pretty kitchen shift shifts lot little few couple trainer class session home".split(" "));
const HAVE_A = new Set(["have", "has", "had", "having", "got", "get", "gets", "getting"]);
const FIT_PHRASE = /\b(get|getting|got|stay|staying|keep|keeping|be|more|very|super)\s+fit\b/g;

function bodyWordsInPlace(words: readonly string[]): boolean {
  return words.every((word, i) => {
    if (word === "foot" || word === "feet" || word === "ft") return NUMBER.test(words[i - 1] ?? "") || (words[i - 2] === "on" && (words[i - 1] === "my" || words[i - 1] === "your"));
    if (word === "body") return ["fat", "weight", "composition", "recomp", "recomposition"].includes(words[i + 1] ?? "");
    if ((word === "a" || word === "an") && HAVE_A.has(words[i - 1] ?? "")) return HAVE_NOUNS.has(words[i + 1] ?? "");
    if (word === "cut" || word === "cutting" || word === "cuts") return ["fat", "weight", "body", "some", "down", "back"].includes(words[i + 1] ?? "") || NUMBER.test(words[i + 1] ?? "") || (words[i - 1] === "a" && words[i - 2] === "on");
    return true;
  });
}

export const normalizeOnboardingText = (text: string): string =>
  String(text).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[‘’′`´]/g, "'").replace(/[“”″]/g, "\"").replace(/[‐-―]/g, "-")
    .replace(/(\d)([a-z])/g, "$1 $2").replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/\by\.\s?o\.?/g, "yo").replace(/(\d)\s*('{1,2}|")/g, "$1 $2 ").replace(/\s+/g, " ").trim();

const knownToken = (t: string): boolean => NUMBER.test(t) || ONBOARDING_WORDS.has(t) || (t.includes("-") && t.split("-").every((p) => !p || NUMBER.test(p) || ONBOARDING_WORDS.has(p)));

export type OnboardingAllowlistVerdict = { send: true } | { send: false; reason: "empty" | "too_long" | "characters" | "shape" | "unknown_word" };
export function onboardingAllowlistVerdict(text: string): OnboardingAllowlistVerdict {
  const raw = typeof text === "string" ? text : "";
  if (raw.length > ONBOARDING_ALLOWLIST_MAX_CHARS) return { send: false, reason: "too_long" };
  const norm = normalizeOnboardingText(raw).replace(FIT_PHRASE, "$1 fitness");
  if (!norm.length) return { send: false, reason: "empty" };
  if (!PLAIN_CHARS.test(norm)) return { send: false, reason: "characters" };
  if (SHAPE_PATTERNS.some((p) => p.test(norm))) return { send: false, reason: "shape" };
  const words = norm.split(/[\s.,!;:&()/"%]+/).map((t) => t.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);
  if (!words.length) return { send: false, reason: "empty" };
  if (words.length > MAX_TOKENS) return { send: false, reason: "too_long" };
  if (!words.every(knownToken)) return { send: false, reason: "unknown_word" };
  return bodyWordsInPlace(words) ? { send: true } : { send: false, reason: "shape" };
}
export const onboardingMayReachModel = (text: string): boolean => onboardingAllowlistVerdict(text).send;
