"use client";
/** Preference flag classification (local keyword fallback for kept text) and taste-chip suggestions. */
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { PREFERENCE_FLAGS, type PreferenceFlag } from "./onboarding-state";
import { localOffer, type TasteSuggestion } from "./taste-chips";
import { mentionsSymptom, normalizeTasteText, tasteTextRoute } from "./taste-safety";

export type CookingEffortChoice = "none" | "minimal" | "full";
export type LocalDietSuggestion = {
  flags: Partial<Record<PreferenceFlag, number>>; cookingEffort: CookingEffortChoice | null;
  /** The diets that the text says "not" to, when the whole text was read. An empty answer then takes those suggested ticks off. */
  denied?: PreferenceFlag[];
};
const MEDICAL = /disease|disorder|syndrome|\bibs\b|\bibd\b|crohn|colitis|celiac|coeliac|diabet|\bdoctors?\b|\bdr\b|physician|dietit|nutritionist|medic|\bmeds\b|\bpills?\b|insulin|warfarin|statin|pregnan|cancer|chemo|kidney|renal|\bgout\b|cholesterol|blood|hypertens|surger|eating disorder|anorexi|bulimi|epilep|thyroid|diagnos|condition|prescri|hospital|therap|nause|vomit|sick|reaction|react|rash|hives|swell|cramp|bloat|pain|ache|stomach|tummy|gut|reflux|heartburn|diarrh|constipat/;
const FOODS: readonly [PreferenceFlag, string][] = [
  ["no_pork", "pork|bacon|ham|prosciutto|pig"], ["no_beef", "beef|steak|veal"],
  ["no_shellfish", "shellfish|shrimps?|prawns?|crabs?|lobsters?|scallops?|clams?|mussels?|oysters?"],
  ["no_eggs", "eggs?"], ["no_soy", "soya? ?beans?|soya?|tofu|edamame|tempeh"], ["no_peanuts", "peanuts?"],
];
const BEFORE = "(?:no|without|avoid|avoiding|avoids|skip|skipping|exclude|excluding|allergic to|allergy to|(?<!(?:\\bno |n'?t have |\\bnot have )(?:known |food |any )*)allergies to|intolerant to|"
  + "can'?t (?:eat|have|do|touch)|cannot (?:eat|have)|can not (?:eat|have)|don'?t (?:eat|have)|do not (?:eat|have)|"
  + "won'?t (?:eat|have)|never (?:eat|have)|not eating|stay away from|staying away from|cut out|cutting out)";
const PRACTICES: readonly [PreferenceFlag, RegExp][] = [
  ["vegan", /\bvegan\b|plant-? ?based|no animal products/],
  ["vegetarian", /\bvegetarian\b|\bveggie\b(?! burgers?)|\b(no|without) meat\b|\b(don'?t|do not) eat meat\b|\bmeat-? ?free\b|\bmeatless\b/],
  ["pescatarian", /\bpesc[ae]tarian\b|\bonly (eat )?fish\b|\bfish but no (other )?meat\b|\b(?:no meat|do not eat meat) (except|but) fish\b/],
  ["low_fodmap", /\blow[- ]?fodmap\b/], ["halal", /\bhalal\b/], ["kosher", /\bkosher\b/],
];
const DIET = "(?:vegan|vegetarian|veggie|plant[- ]?based|pesc[ae]tarian|halal|kosher)";
/** A whole clause that says "I'm not vegan" or "used to be vegan". Nothing looser: "non-halal meat? no" is a rule. */
const NO_DIET = new RegExp(`^(?:(?:i'?m|i am|we're|we are) (?:(?:definitely|certainly|absolutely|really|actually) )?(?:not|no longer|a?\\s*non[- ]?(?=veg))|(?:i )?(?:no longer|used to be)|(?:i|we) (?:don'?t|do not) (?:need|keep))`
  + `(?: an?)? ?${DIET}(?: n?or (?:an? )?${DIET})*(?: any ?more)?$`);
const CLAUSE_BREAK = /[;,.!?]|\b(?:but|and|though|however|except|although|while)\b/;
const ENJOYS = /\b(love|loves|like|likes|enjoy|enjoys|prefer|prefers|adore)\b/;
const governed = (clause: string, foods: string) => {
  const food = `(?:${foods})`;
  const list = `(?:(?:any|the|a|an) )?(?:[a-z'-]+ or )*${food}\\b`;
  return new RegExp(`\\b${BEFORE} ${list}`).test(clause)
    || (!ENJOYS.test(clause) && new RegExp(`\\b${food} ?-?free(?:$| (?:diet|lifestyle|please|only|for me|household)\\b)`).test(clause))
    || new RegExp(`\\b${food} (?:allerg(?:y|ies)|intoleran(?:ce|t))\\b`).test(clause);
};

const ITEM = `(?:${FOODS.map(([, foods]) => foods).join("|")}|meat|poultry|chicken|turkey|lamb|fish|seafood|salmon|tuna|milk|dairy|cheese|`
  + "gluten|wheat|corn|rice|bread|beans?|sesame|mustard|celery|(?:tree )?nuts?|almonds?|cashews?|walnuts?|mushrooms?|onions?|garlic|"
  + "tomato(?:es)?|bananas?|kiwis?|avocados?|strawberr(?:y|ies))";
const JOIN = "(?:\\s*[,&/]\\s*(?:(?:and|or) )?| (?:and|or) )(?:(?:any|the|also) )?";
const LIST = `${ITEM}(?:${JOIN}${ITEM})*`;
const ALLERGY = "(?:allerg(?:y|ies)|intolerances?)\\b";
const DENY = "\\b(?:not?|never|none|nobody|without|(?:do|does|is|are|was|have|has|need)n'?t) (?:(?!(?:and|but|because|so|other) )[a-z'-]+ ){0,5}?";
/** A denial ("not allergic to", "can't live without"), then the avoiding word and its list; or a list that ends in "and Y allergy". */
const LISTS = new RegExp(`(${DENY}(?=avoid|skip|exclud|allerg|intoler)|(?:n'?t|not|never) (?:[a-z]+ )?(?=without|cut|stay))?\\b${BEFORE} (?:(?:any|the|an?) )?(${LIST})`
  + `(?=$|\\s*[;.!?(]|\\s*,(?! ?(?:(?:and|or) )?${ITEM}\\b)| (?:and|or) (?!${ITEM}\\b)| (?:but|however|except|although|while|so|because|since|please|too|as well|at all|either|no)\\b)`
  + `|(?:^|[;,.!?] |\\b(?:have|has|got|an?|my) )((?:${ITEM}${JOIN})+${ITEM} allergies|(?:${ITEM}${JOIN})*${ITEM}(?:,? and |\\s*[&/]\\s*)${ITEM} ${ALLERGY})`, "g");
const DENIED = new RegExp(`${DENY}(?:${ITEM}${JOIN})*$`);
const NO_ALLERGIES = new RegExp(`${DENY}${ALLERGY}(?! to\\b)`);
const FINE = " (?:(?!not |never )[a-z]+ )?(?:fine|ok|okay|good|great)\\b";
/** The foods of whole lists such as "allergic to eggs, soy and peanuts". With "I have no allergies" a listed allergy is someone else's. */
const listedFoods = (text: string) => [...text.matchAll(LISTS)].filter((m) => {
  const end = m.index + m[0].length;
  if (m[3]) return !DENIED.test(text.slice(0, end - m[3].length)) && !NO_ALLERGIES.test(text);
  // "No meat, eggs and yogurt instead": the last words start something new.
  return !m[1] && (/allerg|intoler/.test(m[0]) ? !NO_ALLERGIES.test(text)
    : !/^ (?:and|or) [^.;!?]*\b(?:are|is|only|instead|please|every|for)\b/.test(text.slice(end)));
}).map((m) => m[2] ?? m[3]).join(" ");
/** "soy is fine", "eggs and tofu are both ok", "I eat soy". */
const isFine = (food: string, text: string, clauses: string[]) =>
  new RegExp(`${food}(?: is|(?:(?! (?:but|however|though|although|while|except|other|rest) )[^.;!?])* are)${FINE}`).test(text)
  || clauses.some((c) => new RegExp(food).test(c) && /\b(?:eats?|can have|love|like|enjoy)\b/.test(c) && !/\b(?:no|not|never|cannot)\b|n'?t /.test(c));

const PLAIN = new RegExp(`^(?:(?:i|we) (?:eat|love|like|enjoy) (?:everything|anything|${LIST})|(?:i have )?no (?:other |food |dietary )?(?:restrictions|rules|preferences|allergies))$`);
/** A clause that is read in full. With any other beside it, "I'm not vegetarian" may not be the whole story: "… I just avoid meat", "… starting again". */
const isPlain = (clause: string) => PLAIN.test(clause) || cookingEffort(clause) !== null
  || PRACTICES.some(([, pattern]) => pattern.test(clause)) || FOODS.some(([, foods]) => governed(clause, foods));

function cookingEffort(text: string): CookingEffortChoice | null {
  if (/\b(no|zero) cook(ing)?\b|\b(don'?t|can'?t|won'?t|never|do not) cook\b|\bno time to cook\b|\bwithout cooking\b/.test(text)) return "none";
  if (/\b(quick|easy|simple|fast|minimal|little|light)\b.{0,20}\bcook|\b(quick|easy|simple|fast)( and (quick|easy|simple|fast))? (meals?|food|recipes?)\b|\b(10|15|20)[- ]?min(ute)?s?\b/.test(text)) return "minimal";
  if (/\b(love|like|enjoy|happy|willing|glad) to cook\b|\bcook (from scratch|full meals)\b|\bcook every (day|night)\b/.test(text)) return "full";
  return null;
}

export function localDietSuggestion(raw: string, kept: "rules" | "symptom" | "unsure"): LocalDietSuggestion {
  const text = normalizeTasteText(raw);
  if (kept === "symptom" || mentionsSymptom(text) || MEDICAL.test(text)) return { flags: {}, cookingEffort: null };
  const flags: Partial<Record<PreferenceFlag, number>> = {};
  if (/\b(?:no meat|do not eat meat) (except|but) fish\b/.test(text)) flags.pescatarian = 1;
  const clauses = text.split(CLAUSE_BREAK).map((p) => (p ?? "").trim()).filter(Boolean);
  const lines = normalizeTasteText(raw.replace(/\n/g, "; ")), listed = listedFoods(lines);
  const denialStands = clauses.every((c) => NO_DIET.test(c) || isPlain(c));
  for (const clause of clauses) {
    for (const [flag, pattern] of PRACTICES) if (pattern.test(clause) && !(denialStands && NO_DIET.test(clause)) && !ENJOYS.test(clause)) flags[flag] = 1;
    for (const [flag, foods] of FOODS) if (governed(clause, foods)) flags[flag] = 1;
  }
  // The vegetarian rule from "no meat" would block the fish this person eats.
  if (/\b(?:no|do not eat) meat except fish\s*(?:$|[;,.!?])/.test(text) && text.match(/\b(?:meat|fish|vegetarian|veggie)\b/g)?.length === 2) delete flags.vegetarian;
  // A list can only add a rule, and never one for a food the text calls fine.
  for (const [flag, foods] of FOODS) {
    const food = `\\b(?:${foods})\\b`;
    if (new RegExp(food).test(listed) && !isFine(food, lines, clauses)) flags[flag] = 1;
  }
  return { flags, cookingEffort: cookingEffort(text), denied: denialStands
    ? PRACTICES.filter(([, pattern]) => clauses.some((c) => NO_DIET.test(c) && pattern.test(c))).map(([flag]) => flag) : [] };
}
export type PrefsResponse = {
  flags: Partial<Record<PreferenceFlag | "no_nuts", number>>; mentionsFoods: number; jev: boolean;
  cookingEffortSuggestion?: "none" | "minimal" | "full" | null;
  source?: "jev" | "local"; route?: "local" | "send";
  reason?: "rules" | "symptom" | "unsure"; offer?: "rule_editor" | "plain_prefs"; denied?: PreferenceFlag[];
};
export const suggestedPreferenceFlags = (flags: Partial<Record<PreferenceFlag | "no_nuts", number>>): PreferenceFlag[] =>
  PREFERENCE_FLAGS.filter((f) => (f === "no_peanuts" ? Math.max(flags.no_peanuts ?? 0, flags.no_nuts ?? 0) : flags[f] ?? 0) >= 0.8);
export async function classifyDietaryPreferences(
  text: string, opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<PrefsResponse | null> {
  if (!text.trim()) return { flags: {}, mentionsFoods: 0, jev: false };
  const route = tasteTextRoute(text);
  if (route.route === "local") {
    const local = localDietSuggestion(text, route.reason);
    return {
      flags: local.flags, mentionsFoods: 0, jev: Object.keys(local.flags).length > 0 || local.cookingEffort !== null,
      ...(local.denied?.length ? { denied: local.denied } : {}),
      cookingEffortSuggestion: local.cookingEffort, source: "local", route: "local", reason: route.reason, offer: localOffer(route.reason),
    };
  }
  const h = opts.account ?? accountHandle();
  try {
    const response = await accountFetch(h, "/api/profile/prefs", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }),
    }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    return response.ok ? await accountJson<PrefsResponse>(h, response) : null;
  } catch (e) {
    rethrowAccountChanged(e);
    return null;
  }
}
export type PreferenceClassifier = { run: (text: string) => Promise<void> };

export function createPreferenceClassifier(
  apply: (flags: PreferenceFlag[], drop?: PreferenceFlag[]) => void, setBusy: (busy: boolean) => void,
  classify: (text: string) => Promise<PrefsResponse | null> = classifyDietaryPreferences,
): PreferenceClassifier {
  let latestSequence = 0;
  return {
    async run(text: string): Promise<void> {
      const seq = ++latestSequence;
      setBusy(true);
      try {
        const result = await classify(text);
        if (seq !== latestSequence) return;
        if (result?.jev) apply(suggestedPreferenceFlags(result.flags));
        else if (result?.denied) apply([], result.denied);
      } finally {
        if (seq === latestSequence) setBusy(false);
      }
    },
  };
}
export type TasteChipsAnswer =
  | { ok: true; suggestion: TasteSuggestion }
  | { ok: false; reason: "disabled" }
  | { ok: false; reason: "failed"; status?: number };
const isChipList = (value: unknown) => Array.isArray(value) && value.every((chip: unknown) => {
  if (typeof chip !== "object" || chip === null) return false;
  const c = chip as Record<string, unknown>;
  return typeof c.key === "string" && typeof c.label === "string"
    && typeof c.p === "number" && Number.isFinite(c.p) && c.p >= 0 && c.p <= 1;
});
function isTasteSuggestion(value: unknown): value is TasteSuggestion {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.route === "local") return ["rules", "symptom", "unsure"].includes(v.reason as string) && ["rule_editor", "plain_prefs"].includes(v.offer as string);
  return v.route === "send" && typeof v.jev === "boolean" && isChipList(v.likes) && isChipList(v.dislikes) && isChipList(v.cuisines);
}

export async function requestTasteChips(
  text: string, opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<TasteChipsAnswer> {
  const route = tasteTextRoute(text);
  if (route.route === "local") {
    return { ok: true, suggestion: { route: "local", reason: route.reason, offer: localOffer(route.reason) } };
  }
  const h = opts.account ?? accountHandle();
  let response: Response;
  try {
    response = await accountFetch(h, "/api/profile/prefs", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ taste: text }),
    }, { budget: "prefs", fetchImpl: opts.fetchImpl });
  } catch (e) {
    rethrowAccountChanged(e);
    return { ok: false, reason: "failed" };
  }
  let body: unknown;
  try { body = await accountJson<unknown>(h, response); }
  catch (e) { rethrowAccountChanged(e); return { ok: false, reason: "failed", status: response.status }; }
  if (!response.ok) {
    const code = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
    return response.status === 404 && code === "not_enabled"
      ? { ok: false, reason: "disabled" } : { ok: false, reason: "failed", status: response.status };
  }
  return isTasteSuggestion(body) ? { ok: true, suggestion: body } : { ok: false, reason: "failed", status: response.status };
}

export async function suggestTasteChips(
  text: string, opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<TasteSuggestion | null> {
  const answer = await requestTasteChips(text, opts);
  return answer.ok ? answer.suggestion : null;
}
