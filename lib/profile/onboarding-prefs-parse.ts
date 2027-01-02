/** Local keyword parsers for onboarding practices, stay-away foods, and favored cuisines (no model call). */
import { baseFoodName } from "@/lib/foods/base-name";
import { CUISINES_MAX, type CuisineKey } from "@/lib/profile/cuisines";
import { TASTE_DISLIKES_MAX, tasteDislike, type TasteDislike } from "@/lib/profile/taste";
import type { PreferenceFlag } from "@/lib/profile/onboarding-state";
import type { ProfileDietPrefs } from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";

const normalize = (text: string) =>
  text.toLowerCase().replace(/[’‘`´]/g, "'").replace(/[^a-z0-9' -]+/g, " ").replace(/\s+/g, " ").trim();
const negatedAt = (text: string, index: number) =>
  /\b(?:not|never|no longer|used to be|n't|nt)\s+(?:a\s+|an\s+|really\s+|strictly\s+)?$/.test(text.slice(Math.max(0, index - 24), index));
function hits(text: string, pattern: RegExp): boolean {
  for (const m of text.matchAll(new RegExp(pattern.source, "g"))) {
    if (!negatedAt(text, m.index ?? 0)) return true;
  }
  return false;
}
export const PRACTICE_IDS = ["vegetarian", "vegan", "pescatarian", "halal", "kosher", "no_pork", "no_beef"] as const satisfies readonly PreferenceFlag[];
export type PracticeId = (typeof PRACTICE_IDS)[number];
export const PRACTICE_LABELS: Readonly<Record<PracticeId, string>> = {
  vegetarian: "Vegetarian", vegan: "Vegan", pescatarian: "Pescatarian", halal: "Halal",
  kosher: "Kosher", no_pork: "No pork", no_beef: "No beef",
};
// A meat said in a list, as in "no pork or beef" or "nothing with beef". "No beef, pork is fine" names beef only.
const MEAT = "(?:pork|beef|chicken|turkey|lamb|fish|shellfish)";
const AVOIDING = `\\b(?:no|nothing with|without|avoid|(?:don'?t|do not|never) eat)\\s+(?:any\\s+)?(?:${MEAT}\\s+(?:(?:or|and|nor)\\s+)?){0,4}`;
/** A list stops at a sentence end, and a comma carries it on only into another item: never "no pork, beef works for me". */
const LIST_END = new RegExp(`[.!?;\\n]+|,(?!\\s*(?:(?:or|and|nor)\\b|${MEAT}\\s*(?:$|[,.!?;]|(?:or|and|nor)\\b)))`, "i");
const listed = (meat: string) => new RegExp(`${AVOIDING}${meat}\\b(?!\\s+(?:is|are)\\b)`);
const PRACTICE_WORDS: readonly [RegExp, readonly PracticeId[]][] = [
  [/\bvegans?\b|\bplant[ -]based\b|\bno animal products?\b/, ["vegan"]],
  [/\bvegetarians?\b|\bveggie\b|\bmeatless\b|\bno meat\b|\bdon'?t eat meat\b/, ["vegetarian"]],
  [/\bpesc[ae]tarians?\b|\bfish but no meat\b|\bonly fish\b/, ["pescatarian"]],
  [/\bhalal\b|\bzabiha\b/, ["halal"]],
  [/\bkosher\b/, ["kosher"]],
  [/\bno pork\b|\bpork[ -]free\b|\bdon'?t eat pork\b|\bdon'?t eat beef (?:or|and|nor) pork\b|\bnot pork\b|\bno bacon\b|\bno ham\b/, ["no_pork"]],
  [/\bno beef\b|\bbeef[ -]free\b|\bdon'?t eat beef\b|\bdon'?t eat pork (?:or|and|nor) beef\b|\bnot beef\b/, ["no_beef"]],
  [/\bno red meat\b|\bdon'?t eat red meat\b/, ["no_beef", "no_pork"]],
];
const LISTED_MEATS: readonly [RegExp, PracticeId][] = [[listed("pork"), "no_pork"], [listed("beef"), "no_beef"]];
const NONE_TAIL = "(?:\\s+(?:thanks|thank you|thx|ty|really|please|right now|for now|at the moment|at all|currently|today|i'?m good|im good|i'?m ok|i'?m fine|that i can think of))*";
const NONE_ANSWER = new RegExp(
  `^(?:(?:no|nope|nah|naw|none|nothing|nada|not really|not at the moment|not right now|not now|not currently|not really no)${NONE_TAIL}`
  + "|n a|na|no rules|none of these|no restrictions|no preference|no preferences|i eat everything|everything|anything"
  + "|skip|skip it|skip this|skip that|skip this one|pass|i'?m good|im good|i'?m all good|im all good|all good|i'?m ok|i'?m fine|i'?m okay|nothing for now|none for now)"
  + "(?:\\s+(?:thanks|thank you|thx|ty|please|right now|for now|at the moment))*$",
);
const FILLER = new Set("thanks|thank you|thx|ty|really|please|ok|okay|sure|yes|yeah|yep|nah|nope|no|none|nothing|hmm|um|uh|idk|good|fine|skip|pass|this|that|it|right now|for now|at the moment|not really|at all|i'm good|im good".split("|"));
export function parsePractices(text: string): { practices: PracticeId[]; none: boolean } {
  const norm = normalize(text);
  if (NONE_ANSWER.test(norm)) return { practices: [], none: true };
  const found = new Set<PracticeId>();
  for (const [pattern, ids] of PRACTICE_WORDS) if (hits(norm, pattern)) ids.forEach((id) => found.add(id));
  const lists = text.split(LIST_END).map(normalize);
  for (const [pattern, id] of LISTED_MEATS) if (lists.some((list) => hits(list, pattern))) found.add(id);
  return { practices: PRACTICE_IDS.filter((id) => found.has(id)), none: false };
}
export const DISLIKE_FAMILIES = ["mushrooms", "olives", "cilantro", "onion", "tomato", "eggplant", "brussels sprouts", "cauliflower", "bell pepper", "beets", "celery", "avocado", "tofu", "cottage cheese", "blue cheese", "sardines"] as const;
const DISLIKE_ALIASES: Readonly<Record<string, string>> = {
  mushroom: "mushrooms", olive: "olives", coriander: "cilantro", onions: "onion", tomatoes: "tomato",
  eggplants: "eggplant", aubergine: "eggplant", "brussel sprouts": "brussels sprouts",
  "brussels sprout": "brussels sprouts", sprouts: "brussels sprouts", peppers: "bell pepper",
  "bell peppers": "bell pepper", beet: "beets", avocados: "avocado", sardine: "sardines",
};
const DISLIKE_LEAD = /^(?:i\s+)?(?:really\s+)?(?:hate|dislike|can'?t stand|don'?t like|do not like|not a fan of|nothing with|never|no|not|avoid|skip|without)\s+/;
// "mushrooms olives": known foods typed with nothing between them.
const KNOWN_FOOD = [...DISLIKE_FAMILIES, ...Object.keys(DISLIKE_ALIASES)].sort((a, b) => b.length - a.length).join("|");
const FOOD_RUN = new RegExp(`^(?:(?:${KNOWN_FOOD})(?: |$)){2,}$`);
const FOODS_IN_RUN = new RegExp(`(?:${KNOWN_FOOD})(?= |$)`, "g");
function dislikesFor(item: string): TasteDislike[] {
  const word = normalize(item).replace(DISLIKE_LEAD, "").replace(/^(?:the|any|all)\s+/, "").replace(/\s+(?:please|thanks|thank you|thx)$/, "").trim();
  if (FILLER.has(word) || NONE_ANSWER.test(word)) return [];
  return ((FOOD_RUN.test(word) && word.match(FOODS_IN_RUN)) || [word]).flatMap((one) => {
    const food = DISLIKE_ALIASES[one] ?? one;
    const key = /^[a-z][a-z '-]{1,39}$/.test(food) ? tasteDislike(`f:${baseFoodName(food)}`) : null;
    return key ? [key] : [];
  });
}
/** Where one thought ends: a sentence, a contrast, or a new like or dislike ("no fish but sardines" stays whole). ", like shrimp" gives an example. */
const CLAUSE_BREAK = /[.!?;\n]+|\b(?:however|though|although)\b|(?:,|&|\band\b|\bor\b|\bbut\b)\s*(?=(?:(?:really|also|just|actually|absolutely|totally|do)\s+)*(?:i|no|not|never|nothing|hate|dislike|avoid|skip|without|don'?t|can'?t|cannot|love|enjoy|everything else|anything else|(?:the )?rest)\b)|(?<!\b(?:everything|anything)\s)\bbut\b(?=[^,.!?;]*\b(?:is|are)\b)|\band\s+(?=like\b)/i;
/** A clause about foods the member likes, so nothing in it is one to skip. */
const LIKED = /^(?:(?:and|also)\s+)?(?:i\s+)?(?:(?:really|do|also|actually|absolutely|just|totally)\s+)*(?:(?:love|like|enjoy|adore)\b(?!\s+(?:to (?:skip|avoid|not)|no|not|less|fewer)\b)|(?:don'?t|do not) mind\b)/;
/** "olives and mushrooms are fine", "all good except olives". After a comma those words may cover only the last food, so that clause is read whole. */
const FINE = /^[^,/]*\b(?:(?:is|are)\s+(?:fine|ok|okay|good|great|my favou?rites?)|all good)(?=[^a-z,]*$|\s+(?:but|except)\b)/i;

/** A liked clause that also says this is read whole, so no skipped food is lost with it. */
const AGAINST = /\b(?:hate|dislike|can'?t|cannot|(?:don'?t|do not)(?! mind)|never|not|nothing|avoid|skip|leave out|gross|yuck)\b/;

export function parseDislikes(text: string): { dislikes: TasteDislike[]; none: boolean } {
  const norm = normalize(text);
  if (NONE_ANSWER.test(norm)) return { dislikes: [], none: true };
  const keys = text.replace(/[’‘`´]/g, "'").split(CLAUSE_BREAK)
    // "I like it with no onions", "I love all veg except olives": a liked clause still keeps what it rules out.
    .map((clause) => {
      const said = normalize(clause);
      return (LIKED.test(said) || FINE.test(clause)) && !AGAINST.test(said) ? (/\b(?:no|without)\b.*|(?<=\b(?:but|except) ).*/i.exec(clause)?.[0] ?? "") : clause;
    })
    .flatMap((clause) => clause.split(/[,/]+|\band\b|\bor\b|&/i)).map((i) => i.trim()).filter(Boolean).flatMap(dislikesFor);
  return { dislikes: [...new Set(keys)], none: false };
}
export const dislikeLabel = (key: TasteDislike): string => key.slice(2).charAt(0).toUpperCase() + key.slice(3);
export const CUISINE_TILE_LABELS: Readonly<Record<CuisineKey, string>> = {
  american: "American", latin_american: "Mexican & Latin", italian: "Italian", mediterranean: "Mediterranean",
  south_asian: "Indian", chinese: "Chinese", japanese: "Japanese", korean: "Korean",
  southeast_asian: "Thai & SE Asian", caribbean: "Caribbean", african: "African", european_other: "European",
};
const CUISINE_WORDS: readonly [RegExp, CuisineKey][] = [
  [/\bamerican\b|\bbbq\b|\bbarbecue\b|\bsouthern\b|\bsoul food\b|\bcajun\b|\bburgers?\b|\bdiner\b/, "american"],
  [/\bmexican\b|\blatin\b|\blatino\b|\btex[ -]?mex\b|\btacos?\b|\bperuvian\b|\bcolombian\b|\bbrazilian\b|\bsalvadoran\b|\bargentin\w*/, "latin_american"],
  [/\bitalian\b|\bpasta\b|\bpizza\b/, "italian"],
  [/\bmediterranean\b|\bgreek\b|\bmiddle eastern\b|\blebanese\b|\bturkish\b|\bpersian\b|\bisraeli\b/, "mediterranean"],
  [/\bindian\b|\bsouth asian\b|\bpakistani\b|\bbangladeshi\b|\bsri lankan\b|\bnepali\b|\bcurry\b/, "south_asian"],
  [/\bchinese\b|\bcantonese\b|\bszechuan\b|\bsichuan\b|\bdim sum\b|\btaiwanese\b/, "chinese"],
  [/\bjapanese\b|\bsushi\b|\bramen\b/, "japanese"],
  [/\bkorean\b/, "korean"],
  [/\bthai\b|\bvietnamese\b|\bfilipino\b|\bmalaysian\b|\bindonesian\b|\bsoutheast asian\b|\bpho\b/, "southeast_asian"],
  [/\bcaribbean\b|\bjamaican\b|\bcuban\b|\bpuerto rican\b|\bdominican\b|\bhaitian\b/, "caribbean"],
  [/\bafrican\b|\bethiopian\b|\bnigerian\b|\bmoroccan\b|\bwest african\b|\bsenegalese\b/, "african"],
  [/\beuropean\b|\bfrench\b|\bgerman\b|\bspanish\b|\bpolish\b|\bbritish\b|\birish\b|\beastern european\b/, "european_other"],
];
export function parseAllCuisinesText(text: string): { cuisines: CuisineKey[]; none: boolean } {
  const norm = normalize(text);
  if (NONE_ANSWER.test(norm)) return { cuisines: [], none: true };
  const found: { key: CuisineKey; at: number }[] = [];
  for (const [pattern, key] of CUISINE_WORDS) {
    const match = new RegExp(pattern.source, "g").exec(norm);
    if (match && !negatedAt(norm, match.index)) found.push({ key, at: match.index });
  }
  return { cuisines: found.sort((a, b) => a.at - b.at).map((i) => i.key), none: false };
}
export const parseCuisinesText = (text: string): { cuisines: CuisineKey[]; none: boolean } => {
  const read = parseAllCuisinesText(text);
  return { ...read, cuisines: read.cuisines.slice(0, CUISINES_MAX) };
};

export function settingsWithPrefsAnswers(
  settings: Settings, answers: { additionalFlags?: readonly string[]; cuisines: readonly CuisineKey[] | null; dislikes: readonly TasteDislike[] | null },
): Settings {
  let next = settings;
  if (answers.additionalFlags?.length) {
    const prefs = settings.dietPrefs;
    const flags = [...new Set([...(prefs?.flags ?? []), ...answers.additionalFlags])];
    next = { ...settings, dietPrefs: { ...prefs, flags } };
  }
  if (answers.cuisines) next = { ...next, cuisines: answers.cuisines.slice(0, CUISINES_MAX) };
  if (answers.dislikes && answers.dislikes.length > 0) {
    const prefs = (next.dietPrefs ?? { flags: [] }) as ProfileDietPrefs;
    const held = prefs.taste?.dislikes ?? [];
    const dislikes = [...held, ...answers.dislikes.filter((k) => !held.includes(k))].slice(0, TASTE_DISLIKES_MAX);
    next = { ...next, dietPrefs: { ...prefs, taste: { ...prefs.taste, dislikes } } as Settings["dietPrefs"] };
  }
  return next;
}
