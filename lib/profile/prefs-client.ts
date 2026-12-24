"use client";
/** Preference flag classification (local keyword fallback for kept text) and taste-chip suggestions. */
import { accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { PREFERENCE_FLAGS, type PreferenceFlag } from "./onboarding-state";
import { localOffer, type TasteSuggestion } from "./taste-chips";
import { mentionsSymptom, normalizeTasteText, tasteTextRoute } from "./taste-safety";

export type CookingEffortChoice = "none" | "minimal" | "full";
export type LocalDietSuggestion = { flags: Partial<Record<PreferenceFlag, number>>; cookingEffort: CookingEffortChoice | null };
const MEDICAL = /disease|disorder|syndrome|\bibs\b|\bibd\b|crohn|colitis|celiac|coeliac|diabet|\bdoctors?\b|\bdr\b|physician|dietit|nutritionist|medic|\bmeds\b|\bpills?\b|insulin|warfarin|statin|pregnan|cancer|chemo|kidney|renal|\bgout\b|cholesterol|blood|hypertens|surger|eating disorder|anorexi|bulimi|epilep|thyroid|diagnos|condition|prescri|hospital|therap|nause|vomit|sick|reaction|react|rash|hives|swell|cramp|bloat|pain|ache|stomach|tummy|gut|reflux|heartburn|diarrh|constipat/;
const FOODS: readonly [PreferenceFlag, string][] = [
  ["no_pork", "pork|bacon|ham|prosciutto|pig"], ["no_beef", "beef|steak|veal"],
  ["no_shellfish", "shellfish|shrimps?|prawns?|crabs?|lobsters?|scallops?|clams?|mussels?|oysters?"],
  ["no_eggs", "eggs?"], ["no_soy", "soya?|tofu|edamame|tempeh"], ["no_peanuts", "peanuts?"],
];
const BEFORE = "(?:no|without|avoid|avoiding|avoids|skip|skipping|exclude|excluding|allergic to|allergy to|intolerant to|"
  + "can'?t (?:eat|have|do|touch)|cannot (?:eat|have)|can not (?:eat|have)|don'?t (?:eat|have)|do not (?:eat|have)|"
  + "won'?t (?:eat|have)|never (?:eat|have)|not eating|stay away from|staying away from|cut out|cutting out)";
const PRACTICES: readonly [PreferenceFlag, RegExp][] = [
  ["vegan", /\bvegan\b|plant-? ?based|no animal products/],
  ["vegetarian", /\bvegetarian\b|\bveggie\b(?! burgers?)|\b(no|without) meat\b|\bdon'?t eat meat\b|\bmeat-? ?free\b|\bmeatless\b/],
  ["pescatarian", /\bpesc[ae]tarian\b|\bonly (eat )?fish\b|\bfish but no (other )?meat\b|\bno meat (except|but) fish\b/],
  ["low_fodmap", /\blow[- ]?fodmap\b/], ["halal", /\bhalal\b/], ["kosher", /\bkosher\b/],
];
const CLAUSE_BREAK = /[;,.!?]|\b(?:but|and|though|however|except|although|while)\b/;
const ALLERGY = "(?:allerg(?:y|ies)|intoleran(?:ce|t))";
const ITEM = `(?:${FOODS.map(([, foods]) => foods).join("|")}|meat|poultry|chicken|turkey|lamb|fish|seafood|salmon|tuna|milk|dairy|cheese|`
  + "gluten|wheat|corn|rice|bread|beans?|sesame|mustard|celery|nuts?|almonds?|cashews?|walnuts?|mushrooms?|onions?|garlic|tomato(?:es)?|"
  + "bananas?|kiwis?|avocados?|strawberr(?:y|ies))";
const JOIN = "(?:(?:\\s*[,&/]\\s*(?:(?:and|or) )?| (?:and|or) )(?:(?:any|the|also) )?)";
const LIST_END = `(?:$|\\s*[;.!?(]|(?:\\s*,(?! ?(?:(?:and|or) )?${ITEM}\\b)| (?:and|or) (?!${ITEM}\\b))(?![^.;!?]* are (?:all )?(?:fine|ok|okay|good|great)\\b)`
  + `| (?:but|however|except|although|while|so|because|since|please|too|as well|at all|either|no|${ALLERGY})\\b)`;
const LIST_JOIN = new RegExp(`(?<=\\b${ITEM})(?:${JOIN}(?=${ITEM}(?:${JOIN}${ITEM})*${LIST_END})(?!${ITEM} ${ALLERGY})`
  + `|(?:,? and |\\s*[&/]\\s*|\\s*,\\s*(?=${ITEM} allergies))(?=${ITEM} ${ALLERGY}))`, "g");
/**
 * "eggs, soy and peanuts" becomes "eggs or soy or peanuts", so one avoiding word covers the whole list.
 * Only a list of bare foods joins: "no beef, eggs and tofu are fine" stays as it is.
 */
const joinLists = (text: string) => text.replace(/\btree nuts?\b/g, "nuts").replace(LIST_JOIN, " or ");
const ENJOYS = /\b(love|loves|like|likes|enjoy|enjoys|prefer|prefers|adore)\b/;
const governed = (clause: string, foods: string) => {
  const food = `(?:${foods})`;
  const list = `(?:(?:any|the|a|an) )?(?:[a-z'-]+ or )*${food}\\b`;
  return new RegExp(`\\b${BEFORE} ${list}`).test(clause)
    || (!ENJOYS.test(clause) && new RegExp(`\\b${food} ?-?free(?:$| (?:diet|lifestyle|please|only|for me|household)\\b)`).test(clause))
    || new RegExp(`\\b${food} ${ALLERGY}\\b`).test(clause)
    || new RegExp(`(?:^|\\b(?:have|has|got|an?|my) )(?:[a-z'-]+ or )*${food}(?: or [a-z'-]+)+ ${ALLERGY}\\b`).test(clause);
};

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
  if (/\bno meat (except|but) fish\b/.test(text)) flags.pescatarian = 1;
  // Read as written and with lists joined: joining can only add a rule.
  for (const clause of `${text}; ${joinLists(text)}`.split(CLAUSE_BREAK).map((p) => (p ?? "").trim()).filter(Boolean)) {
    for (const [flag, pattern] of PRACTICES) if (pattern.test(clause) && !ENJOYS.test(clause)) flags[flag] = 1;
    for (const [flag, foods] of FOODS) if (governed(clause, foods)) flags[flag] = 1;
  }
  return { flags, cookingEffort: cookingEffort(text) };
}
export type PrefsResponse = {
  flags: Partial<Record<PreferenceFlag | "no_nuts", number>>; mentionsFoods: number; jev: boolean;
  cookingEffortSuggestion?: "none" | "minimal" | "full" | null;
  source?: "jev" | "local"; route?: "local" | "send";
  reason?: "rules" | "symptom" | "unsure"; offer?: "rule_editor" | "plain_prefs";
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
  apply: (flags: PreferenceFlag[]) => void, setBusy: (busy: boolean) => void,
  classify: (text: string) => Promise<PrefsResponse | null> = classifyDietaryPreferences,
): PreferenceClassifier {
  let latestSequence = 0;
  return {
    async run(text: string): Promise<void> {
      const seq = ++latestSequence;
      setBusy(true);
      try {
        const result = await classify(text);
        if (seq === latestSequence && result?.jev) apply(suggestedPreferenceFlags(result.flags));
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
