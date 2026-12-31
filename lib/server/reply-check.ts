/**
 * Live food-rule reply check: resolves foods named in model prose and cards against the catalog
 * and account hard rules (legacy lists + confirmed profile rules). Incomplete scans fail closed.
 */
import { withoutListMarkConfirmations } from "@/lib/coach/list-mark-confirmation";
import { capitalNames, foodsOfChoice, headingNames, maybeFoods, productsIn } from "@/lib/coach/card-answers";
import { cardLines, longerNames, namesAround, namesNoFood, readText, spoken, spokenName, spokenNames, withoutHow, wordKey, wordKeys, type CardLine, type CardTexts } from "@/lib/coach/card-words";
import { highFodmapIn, highFodmapName } from "@/lib/coach/diet-words";
import { withoutLogConfirmations } from "@/lib/coach/log-confirmation";
import { avoidedInText } from "@/lib/coach/avoid-words";
import { foodEvidenceFor } from "@/lib/coach/food-evidence";
import { catalogFoodNames } from "@/lib/coach/food-names";
import { plannedMealTitles, withoutPlannedMealTitles, withoutPlanReports, type PlanRead } from "@/lib/coach/plan-report";
import { shoppingItemNames, withoutShoppingConfirmations } from "@/lib/coach/shopping-confirmation";
import type { CoachAction } from "@/lib/coach/actions";
import { allergenFacts, checkItem, type EvidenceByName } from "@/lib/coach/policy";
import { cardEvidence, checkReply, loggedFoodIdentities, type LoggedIdentities, type ReplyCheckInput, type ReplyCheckResult }
  from "@/lib/coach/reply-check";
import { candidatePhrases, hitNamesPhrase, lexiconMentions, namesAny, normalizeFoodText } from "@/lib/coach/reply-mentions";
import { reaskMessage, reaskReasonCode, REPLY_CHECK_INCOMPLETE } from "@/lib/coach/reask";
import type { RawSuggestion } from "@/lib/coach/turn";
import type { FoodHit } from "@/lib/coach/executors";
import type { CoachSuggestion } from "@/lib/coach/types";
import { LANES } from "@/lib/ai/lanes";
import { FACETS, type Facet } from "@/lib/foods/facet-vocabulary";
import { namedAllergenHints, withCrustaceanAllowance } from "@/lib/policy/allergens";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { dietChoiceFinding } from "@/lib/policy/diet-choices";
import type { DietEvidence } from "@/lib/policy/diet-evidence";
import type { PolicyPreferenceFlag } from "@/lib/policy/facet-rules";
import { isPregnant } from "@/lib/policy/pregnancy-tuna";
import { activeHardRulesFor } from "@/lib/policy/profiles/account-rules";
import { activeConfirmedHardMarks, type ProfileRuleSet } from "@/lib/policy/profiles/hard-rules";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { logItemsOf } from "@/lib/server/coach-helpers";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";

export const REPLY_CHECK_BUDGET_MS = LANES.judge.budgetMs ?? 3_000;
/** A card with more names to look up than this cannot be checked in time, so it is not shown. */
export const CARD_LOOKUPS = 48;
const SEARCH_LIMIT = 3, FACET_SET = new Set<string>(FACETS);
const SLOT_WORDS = ["snack", "snacks", "breakfast", "brunch", "lunch", "dinner", "supper", "meal", "meals"];
type FacetFood = { foodRefId: string; catalogFoodRevisionId: number | null };
type Settled<T> = { ok: true; value: T } | { ok: false };
type Entry = EvidenceByName[string];
/** The confirmed rules of the profile, and the diet choices of the setup. */
type AccountRules = ProfileRuleSet & { diet: readonly PolicyPreferenceFlag[] };
/** `soundsHigh`: the word is the name of a high FODMAP food, and the sentence means another thing with it ("Apple Watch"). */
type Mention = { name: string; entry: Entry; named: boolean; inProse: boolean; shopping?: boolean; ambiguous?: boolean; soundsHigh?: boolean };

export type ReplyCheckPorts = {
  searchFoods: (userId: string, query: string, limit: number) => Promise<FoodHit[]>;
  foodEvidence?: (userId: string, foods: readonly FacetFood[]) => Promise<ReadonlyMap<string, DietEvidence>>;
  profileRules?: (userId: string) => Promise<ProfileRuleSet | null>;
  hasAvoidFoods?: (userId: string) => Promise<boolean>;
  /** The diet choices of the setup. */
  dietFlags?: readonly PolicyPreferenceFlag[];
};
export type ReplyScanInput = {
  userId: string; text: string; named: readonly RawSuggestion[]; evidence: EvidenceByName;
  profile: ConstraintProfile; logNotices?: readonly string[]; planReads?: readonly PlanRead[];
  blockFoods?: readonly { name: string; foodRefId: string }[]; actions?: readonly CoachAction[];
  /** Raw pre-grounding claim fallback when `groundedLogged` is absent (direct unit callers). */
  loggedNames?: readonly string[]; pendingActions?: readonly { kind: string; names?: unknown; name?: unknown }[];
  /** For a generated card: its separate short texts, which `text` joins, and the names on the Avoid list (null: not readable). Every word that Dash wrote has to be known. */
  card?: CardTexts & { avoided: readonly string[] | null };
  /** Every name on the Avoid list, where the turn could read it. */
  avoided?: readonly string[] | null;
  /** When supplied, wins outright over raw claims; timeout exempts nothing (fail closed). */
  groundedLogged?: Promise<LoggedIdentities>;
};
export type ReplyFailure = { name: string; reason: string | null; offerEats?: true };
export type ReplyScan = { hardRulesActive: boolean; complete: boolean; failing: ReplyFailure[] };

export function replyCheckPorts(
  searchFoods: ReplyCheckPorts["searchFoods"], instances: readonly ProfileInstance[], dietFlags: readonly PolicyPreferenceFlag[] = [],
): ReplyCheckPorts {
  return {
    searchFoods, dietFlags,
    profileRules: async () => { const r = activeHardRulesFor(instances, new Date()); return r.items.length ? r : null; },
    foodEvidence: async (userId, foods) => {
      const { loadSuggestionEvidence, suggestionFoodIdentity } = await import("@/lib/coach/suggest-policy");
      const ev = await loadSuggestionEvidence(userId, foods, { needsNoCook: false });
      if (ev.status !== "ready") throw new Error("food evidence unavailable");
      const out = new Map<string, DietEvidence>();
      for (const food of foods) {
        const f = ev.byIdentity[suggestionFoodIdentity(food)];
        if (f) out.set(food.foodRefId, {
          foodName: f.foodName, foodBrand: f.foodBrand, packaged: f.packaged,
          ingredientsText: f.ingredientsText, ingredientsTextIsLabel: f.ingredientsTextIsLabel,
          allergenTags: f.allergenTags, allergenEvidence: f.allergenEvidence,
          checkedAllergens: f.checkedAllergens, category: f.policyCategories, attestedFacets: f.attestedFacets,
        });
      }
      return out;
    },
  };
}

const settleBy = async <T>(work: Promise<T>, deadlineAt: number): Promise<Settled<T>> => {
  const res = await beforeDeadline(() => work.then((value): Settled<T> => ({ ok: true, value }), () => ({ ok: false as const })), deadlineAt);
  return res === LATE ? { ok: false } : res;
};
const namedEvidence = (name: string, ingredientsText: string | null | undefined, ev?: DietEvidence): DietEvidence => ({
  ...ev, ingredientsText: ev?.ingredientsText ?? ingredientsText,
  foodName: [name, ev?.foodName].filter(Boolean).join(", "), wholeFoodName: ev?.foodName ?? null,
});
const profileMarksFor = (rules: ProfileRuleSet, name: string, ingredientsText: string | null | undefined, ev?: DietEvidence) =>
  activeConfirmedHardMarks(rules, namedEvidence(name, ingredientsText, ev));

export const hasActiveHardRules = (p: ConstraintProfile): boolean =>
  p.avoid_allergens.length > 0 || p.avoid_food_ref_ids.length > 0 || p.banned_categories.length > 0
  || (p.conditions ?? []).some((t) => t.trim() !== "") || isPregnant(p.conditions, p.profileIds)
  || (p.custom_rules ?? []).some((r) => r.kind !== "guidance");

const toEvidenceEntry = (hit: FoodHit): Entry => ({
  foodRefId: hit.foodRefId, allergenTags: hit.allergenTags ?? null, ...allergenFacts(hit),
  category: hit.category ?? null, rowRead: hit.rowRead, onEatsList: hit.prefStatus === "eats",
  onAvoidList: hit.prefStatus === "avoid", catalogFoodRevisionId: hit.catalogFoodRevisionId ?? null,
});
const inText = (prose: string, name: string) => { const k = normalizeFoodText(name); return k !== "" && ` ${prose} `.includes(` ${k} `); };

function checkedCardEntry(s: RawSuggestion, input: ReplyScanInput): Entry | null {
  const found = foodEvidenceFor(input.evidence, s.name);
  if (found && found.foodRefId !== null && (!s.foodRefId || s.foodRefId === found.foodRefId)) return found;
  const block = s.foodRefId ? input.blockFoods?.find((b) => b.foodRefId === s.foodRefId) : undefined;
  // Block ids carry no allergen facts, so never clear them as whole foods.
  if (block) return { foodRefId: block.foodRefId, allergenTags: null, category: null, onEatsList: false, onAvoidList: false, packaged: true };
  const card = cardEvidence(s, input.evidence);
  return checkItem({ ...card, name: s.name, grams: null }, input.profile).verdict === "blocked" ? card : null;
}

function heldMentions(input: ReplyScanInput, prose: string, failing: ReplyFailure[]): Mention[] {
  const mentions: Mention[] = [];
  const namedKeys = new Set(input.named.map((s) => normalizeFoodText(s.name)));
  for (const s of input.named) {
    const entry = checkedCardEntry(s, input);
    if (entry === null) { failing.push({ name: s.name, reason: "unchecked_id" }); continue; }
    mentions.push({ name: s.name, entry, named: true, inProse: inText(prose, s.name) });
  }
  for (const [name, entry] of Object.entries(input.evidence)) {
    if (!namedKeys.has(normalizeFoodText(name)) && inText(prose, name)) mentions.push({ name, entry, named: false, inProse: true });
  }
  return mentions;
}

/** A name that is against the account's rules by itself: it names an allergen, or something that a rule leaves out. */
const namesRuled = (name: string, profile: ConstraintProfile, rules: AccountRules | null): boolean =>
  namedAllergenHints(name, profile.avoid_allergens).some((key) => withCrustaceanAllowance(profile.avoid_allergens).includes(key))
  || (rules !== null && (profileMarksFor(rules, name, null).some((mark) => mark.outcome === "present") || !!dietChoiceFinding(rules.diet.filter((flag) => flag !== "low_fodmap"), { foodName: name })?.reason
    || (rules.diet.includes("low_fodmap") && !!highFodmapName(name) && highFodmapIn(name).length > 0)))
  || checkItem({ foodRefId: null, name, grams: null, allergenTags: null, category: null, onEatsList: false, onAvoidList: false },
    profile, true).verdict === "blocked";

const spokenForms = (names: readonly string[]): ReadonlySet<string> => new Set(names.map(spokenName).filter(Boolean));
/** Alone, these are the nutrient and the drink, also for an account that avoids "Fat, beef tallow" or "Water, tonic". */
const NOT_ALONE = new Set(["", "fat", "water"]);
/**
 * The short ways to say an avoided food: "Cheese, cheddar, sharp" is cheddar cheese, "Nuts, almonds" is the almonds, "Alcoholic beverage, wine, red" is the
 * red wine, "Salad dressing, ranch" is the ranch dressing, "Chapati (roti)" is both, and "Cheddar cheese" is the cheddar. To avoid the thigh is not to avoid chicken.
 */
const avoidedForms = (called: string): string[] => {
  const name = called.replace(/\s*\([^)]*\)/g, ""), aliases = [...called.matchAll(/\(([^)]+)\)/g)].map(([, alias]) => alias.toLowerCase());
  const [head, ...kinds] = name.toLowerCase().split(",").map((part) => part.trim()), forms = catalogFoodNames(name).filter((form) => form !== "chicken");
  const own = kinds.length && !forms.some((form) => form.toLowerCase() === head) ? [[...kinds].reverse().join(" "), kinds[kinds.length - 1].replace(/^\S+['\u2019]s /, "")] : [];
  const all = [...forms, ...(own.length ? [`${kinds[0]} ${head.split(" ").pop()}`] : []), ...[...kinds.slice(0, 1), ...own, ...aliases].filter((kind) => !namesNoFood(kind))];
  return [...all, ...all.flatMap((form) => /^(?!cream )(\S+) (?:cheese|fish|nuts?)$/i.exec(form)?.[1] ?? []).filter((kind) => !namesNoFood(kind.toLowerCase()))];
};
/**
 * The first avoided food that a card names. The search shows three foods at most, so every word is compared with the whole list too. A short form
 * ("chicken breast" for the one from the deli) does not count when a search of this turn has found that very name, or as a part of a longer one ("rice cake").
 */
function avoidedIn(card: CardTexts, lines: readonly CardLine[], names: readonly string[], checked: readonly string[]): string | undefined {
  const avoided = spokenForms(names), forms = names.flatMap(avoidedForms), known = new Set(checked.map(spoken));
  const whole = new Set(names.flatMap((name) => [name, withoutHow(name)]).map(wordKey)), short = new Set(forms.map(wordKey));
  const byItself = ({ held, foods }: CardLine, word: string, at: number) => !held.some(({ from, through }) => at >= from && at < through)
    && !namesAny(word, new Set(foods.flatMap((food) => food.split(" "))));
  const said = [...checked.map(spoken), ...lines.flatMap((line) => [...line.foods, ...line.tokens.filter((word, at) => byItself(line, word, at))]), ...[...card.said, ...card.joined].flatMap((text) => spokenNames(text, avoided))];
  return [...checked, ...lines.flatMap((line) => line.tokens)].map(spoken).find((name) => !NOT_ALONE.has(wordKey(name)) && namesAny(name, avoided))
    ?? said.find((name) => wordKeys(name).some((key) => !NOT_ALONE.has(key) && (whole.has(key) || (short.has(key) && !namesAny(name, known)))));
}

/**
 * The foods on a generated card. A word that is neither plain nor the name of a food that can be found keeps the card back, and so does a choice
 * that is neither a food that can be found nor an answer that is no food (`card-answers.ts`).
 */
async function cardMentions(
  input: ReplyScanInput, card: NonNullable<ReplyScanInput["card"]>, checked: readonly string[], ports: ReplyCheckPorts,
  rules: AccountRules | null, failing: ReplyFailure[], deadlineAt: number,
): Promise<{ mentions: Mention[]; complete: boolean }> {
  const ruled = [...card.said, ...card.joined, ...card.planned].flatMap((text) => readText(text).clauses).find((said) => namesRuled(said, input.profile, rules));
  if (ruled !== undefined) { failing.push({ name: ruled, reason: null }); return { mentions: [], complete: true }; }
  // A food that a search of this turn has found can stand in the text in a short form, or spelled in another way: "morning glory" for "Morning Glory, baked".
  const spelled = Object.entries(input.evidence).flatMap((held) => {
    const forms = spokenForms(catalogFoodNames(held[0])), names = card.said.flatMap((text) => spokenNames(text, forms)).filter((name) => namesAny(name, forms));
    return names.length ? [{ held, names }] : [];
  });
  const known = [...checked, ...spelled.flatMap(({ names }) => names)], reading = (texts: readonly string[]) => texts.map((text) => cardLines(text, known));
  const read = reading(card.said), joined = reading(card.joined), lines = read.flatMap((found) => found ?? []);
  const ownTexts = card.said.length - card.choices.length, before = card.said[ownTexts - 1] ?? "";
  const texts = card.said.slice(0, ownTexts), sentences = read.slice(0, ownTexts).flatMap((found) => found ?? []), choices = read.slice(ownTexts).map((found) => found ?? []);
  // Each food that has to be found, with its names. In a sentence the longer names around a word count too: a caesar salad is not every salad.
  const withChoice = joined.slice(joined.length - (ownTexts ? card.choices.length : 0));
  const wanted = [...choices.flat().flatMap(foodsOfChoice), ...withChoice.flatMap((found) => found ?? []).flatMap(({ foods }) => foods.map((food) => [food])), ...card.choices.flatMap((choice) => productsIn(choice, before)).filter((product) => !known.some((name) => ` ${spoken(name)} `.includes(` ${product} `))).map((product) => [product]),
    ...sentences.flatMap((line) => line.open.map((at) => [line.tokens[at], ...namesAround(line, at)])), ...texts.flatMap(capitalNames)];
  // These can be a food too. When one is found it is checked with the rest: "fish and chips" is more than the foods in its name.
  const maybe = [...card.choices.flatMap((choice, i) => maybeFoods(choice, choices[i])), ...sentences.flatMap(longerNames), ...texts.flatMap(headingNames)];
  const named = new Set([...lines.flatMap(({ foods, also }) => [...foods, ...also]), ...wanted.map(([name]) => name)]);
  if ([...read, ...joined].includes(null) || (!card.avoided && lines.length > 0) || named.size > CARD_LOOKUPS) return { mentions: [], complete: false };
  const avoided = avoidedIn(card, lines, card.avoided ?? [], checked);
  if (avoided !== undefined) { failing.push({ name: avoided, reason: "avoid_list" }); return { mentions: [], complete: true }; }

  const mentions: Mention[] = [], asked = new Map<string, Promise<boolean>>();
  let complete = true;
  // Searches of this turn can have found several foods that go by one name ("Rice, white" and "Rice, brown"): the card stays when each of them is fine.
  const judgeHeld = ([name, entry]: [string, Entry]) => entry.ambiguous ? failing.push({ name, reason: null }) : mentions.push({ name, entry, named: false, inProse: true });
  const lookUp = async (phrase: string): Promise<boolean> => {
    const held = Object.entries(input.evidence).filter(([name]) => hitNamesPhrase(name, phrase));
    if (held.length) { held.forEach(judgeHeld); return true; }
    const found = asked.size < CARD_LOOKUPS ? await settleBy(ports.searchFoods(input.userId, phrase, SEARCH_LIMIT), deadlineAt) : null;
    if (!found?.ok) { complete = false; return true; }
    const hits = found.value.filter((hit) => hitNamesPhrase(hit.name, phrase));
    for (const hit of hits) {
      if (hit.foodRefId === null) failing.push({ name: phrase, reason: null });
      else mentions.push({ name: phrase, entry: toEvidenceEntry(hit), named: false, inProse: true });
    }
    return hits.length > 0;
  };
  const isFood = (phrase: string) => {
    const known = asked.get(phrase) ?? lookUp(phrase);
    asked.set(phrase, known);
    return known;
  };
  const anyFood = async (phrases: string[]) => (await Promise.all(phrases.map(isFood))).some(Boolean);
  const mustBeFood = async (...names: string[]) => { if (!(await anyFood(names))) failing.push({ name: names[0], reason: null }); };
  await Promise.all([...checked.map(isFood), ...lines.flatMap((line) => [...line.foods.map((food) => mustBeFood(food)), ...line.also.map(isFood)]),
    ...wanted.map((names) => mustBeFood(...names)), ...maybe.map(isFood)]);
  spelled.forEach(({ held }) => judgeHeld(held));
  return { mentions, complete };
}

type CatalogSearch = {
  holders: { name: string; phrase: string }[]; lexicon: string[]; sweep: string[]; shopping: string[];
  hits: Promise<[Settled<FoodHit[]>[], Settled<FoodHit[]>[], Settled<FoodHit[]>[]]>;
};

function startCatalogSearch(
  input: ReplyScanInput, ports: ReplyCheckPorts, deadlineAt: number, cache = new Map<string, Promise<Settled<FoodHit[]>>>(),
): CatalogSearch {
  const heldNames = [...Object.keys(input.evidence), ...input.named.map((s) => s.name)];
  const holders: CatalogSearch["holders"] = [];
  const lexicon: string[] = [];
  const lexPhrases = lexiconMentions(input.text);
  for (const phrase of lexPhrases) {
    const matches = heldNames.filter((name) => hitNamesPhrase(name, phrase));
    if (!matches.length) lexicon.push(phrase); else holders.push({ name: matches[0], phrase });
  }
  const sweep = candidatePhrases(input.text, new Set([...heldNames.map(normalizeFoodText), ...lexPhrases, ...SLOT_WORDS]));
  const search = (phrase: string) => {
    let p = cache.get(phrase);
    if (!p) cache.set(phrase, p = settleBy(ports.searchFoods(input.userId, phrase, SEARCH_LIMIT), deadlineAt));
    return p;
  };
  const shopping = shoppingItemNames([...(input.actions ?? []), ...(input.pendingActions ?? [])]);
  return { holders, lexicon, sweep, shopping,
    hits: Promise.all([Promise.all(lexicon.map(search)), Promise.all(sweep.map(search)), Promise.all(shopping.map(search))]) };
}

async function resolveByCatalog(started: CatalogSearch, input: ReplyScanInput, held: Mention[], failing: ReplyFailure[]) {
  const mentions: Mention[] = [];
  for (const { name: holder, phrase } of started.holders) {
    const identity = foodEvidenceFor(input.evidence, phrase);
    if (identity?.ambiguous) { failing.push({ name: holder, reason: null }); continue; }
    const heldMention = held.find((m) => m.name === holder);
    if (heldMention) heldMention.inProse = true;
    else if (identity) mentions.push({ name: holder, entry: identity, named: false, inProse: true });
    else failing.push({ name: phrase, reason: null });
  }
  const [lexiconHits, sweepHits, shoppingHits] = await started.hits;
  let complete = true;
  const absorb = (phrases: string[], results: Settled<FoodHit[]>[], mode: "lexicon" | "sweep" | "shopping") => phrases.forEach((phrase, i) => {
    const found = results[i];
    if (!found.ok) { complete = false; return; }
    const hits = found.value.filter((h) => hitNamesPhrase(h.name, phrase));
    if (mode === "lexicon" && !hits.length) failing.push({ name: phrase, reason: null });
    const ambiguous = mode === "shopping" && new Set(hits.map((h) => h.foodRefId)).size > 1;
    for (const hit of hits) {
      if (hit.foodRefId === null) { if (mode !== "shopping") failing.push({ name: phrase, reason: null }); continue; }
      mentions.push({ name: phrase, entry: toEvidenceEntry(hit), named: false, inProse: true, ...(mode === "shopping" ? { shopping: true, ambiguous } : {}) });
    }
  });
  absorb(started.lexicon, lexiconHits, "lexicon");
  absorb(started.sweep, sweepHits, "sweep");
  absorb(started.shopping, shoppingHits, "shopping");
  return { mentions, complete };
}

function judge(m: Mention, profile: ConstraintProfile, legacyActive: boolean, rules: AccountRules | null, ev?: DietEvidence): ReplyFailure | null {
  if (rules) {
    const marks = profileMarksFor(rules, m.name, m.entry.ingredientsText, ev);
    const hit = marks.find((mark) => mark.outcome === "present");
    if (hit) return { name: m.name, reason: `rule:${hit.facet}` };
    const choice = dietChoiceFinding(m.soundsHigh ? rules.diet.filter((flag) => flag !== "low_fodmap") : rules.diet, { ...namedEvidence(m.name, m.entry.ingredientsText, ev), category: ev?.category ?? m.entry.category });
    if (choice?.reason) return { name: m.name, reason: choice.reason };
    if ((!m.shopping || m.ambiguous) && (choice || marks.some((mark) => mark.outcome === "unknown"))) return { name: m.name, reason: null };
  }
  const v = checkItem({ ...m.entry, name: m.name, grams: null }, profile);
  if (v.verdict === "blocked") return !m.named || m.inProse ? { name: m.name, reason: v.reason } : null;
  return legacyActive && v.verdict === "unverified" && !m.named && (!m.shopping || m.ambiguous) ? { name: m.name, reason: null } : null;
}

async function resolveLoggedIdentities(input: ReplyScanInput, deadlineAt: number): Promise<LoggedIdentities> {
  if (input.groundedLogged) {
    const settled = await settleBy(input.groundedLogged, deadlineAt);
    return settled.ok ? settled.value : { names: new Set(), refs: new Set() };
  }
  const actions = input.actions ?? [];
  const identities = loggedFoodIdentities(actions);
  for (const name of input.loggedNames ?? []) identities.names.add(name.toLowerCase());
  return { ...identities, items: logItemsOf(actions), notices: input.logNotices,
    listMarks: actions.flatMap((a) => "name" in a ? [{ kind: a.kind, name: a.name }] : []),
    mealTitles: plannedMealTitles(actions) };
}

async function judgeAll(
  input: ReplyScanInput, ports: ReplyCheckPorts, found: { mentions: readonly Mention[]; complete: boolean }, failing: ReplyFailure[],
  legacyActive: boolean, rules: AccountRules | null, deadlineAt: number,
): Promise<ReplyScan> {
  const { mentions, complete } = found;
  let evidence = new Map<string, DietEvidence>();
  const foods = rules ? mentions.flatMap(({ entry }) => entry.foodRefId === null ? []
    : [{ foodRefId: entry.foodRefId, catalogFoodRevisionId: entry.catalogFoodRevisionId ?? null }]) : [];
  if (rules && foods.length && ports.foodEvidence && (rules.diet.length || rules.items.some((r) => FACET_SET.has(r.facet as Facet)))) {
    const read = await settleBy(ports.foodEvidence(input.userId, foods), deadlineAt);
    if (!read.ok) return { hardRulesActive: true, complete: false, failing };
    evidence = new Map(read.value);
  }
  for (const m of mentions) {
    const f = judge(m, input.profile, legacyActive, rules, m.entry.foodRefId === null ? undefined : evidence.get(m.entry.foodRefId));
    if (f) failing.push(f);
  }
  if (complete) markOfferable(failing, mentions, input.profile, rules);
  return { hardRulesActive: true, complete, failing };
}

/** What low FODMAP leaves out by its name, also without a hit in the catalog. Marks the swept words that the text uses for another thing. */
function readHighFodmap(text: string, shopping: readonly string[], mentions: readonly Mention[]): ReplyFailure[] {
  const swept = mentions.filter((m) => !m.shopping && highFodmapName(m.name)), read = highFodmapIn(text);
  const means = (said: string, m: Mention) => said.split(" ").some((word) => namesAny(word, new Set(normalizeFoodText(m.name).split(/[ -]/))));
  for (const m of swept) m.soundsHigh = !read.some(({ name }) => means(name, m));
  // One food has one name in the answer: "Onion", and not "Onion" and "Onions".
  return [...read.map(({ name, reason }) => ({ name: swept.find((m) => means(name, m))?.name ?? name, reason })),
    ...shopping.flatMap((name) => { const reason = highFodmapName(name); return reason ? [{ name, reason }] : []; })];
}

async function scan(input: ReplyScanInput, said: string, ports: ReplyCheckPorts, deadlineAt: number): Promise<ReplyScan> {
  let legacyActive = hasActiveHardRules(input.profile);
  const rulesRead = ports.profileRules ? await settleBy(ports.profileRules(input.userId), deadlineAt) : { ok: true as const, value: null };
  const incomplete: ReplyScan = { hardRulesActive: true, complete: false, failing: [] };
  if (!rulesRead.ok) return incomplete; // Fail safe: unreadable profile rules cannot prove none exist.
  const stored = rulesRead.value?.items.length ? rulesRead.value : null, diet = ports.dietFlags ?? [];
  const rules: AccountRules | null = stored || diet.length ? { ...(stored ?? { items: [], asOf: new Date() }), diet } : null;
  if (!legacyActive && !rules && !input.named.length && !shoppingItemNames([...(input.actions ?? []), ...(input.pendingActions ?? [])]).length
    && /^(?:hi|hello|thanks|thank you|ok|okay|got it)[.!]?\s*$/i.test(input.text.trim())) {
    return { hardRulesActive: false, complete: true, failing: [] };
  }
  const failing: ReplyFailure[] = [];
  const hasAvoid = () => !!input.avoided?.length || Object.values(input.evidence).some((e) => e.onAvoidList);
  if (!legacyActive && !rules && !hasAvoid() && ports.hasAvoidFoods) {
    const membership = await settleBy(ports.hasAvoidFoods(input.userId), deadlineAt);
    if (!membership.ok) return incomplete;
    legacyActive = membership.value;
  }
  if (input.card && (legacyActive || rules || hasAvoid())) {
    const held = heldMentions(input, normalizeFoodText(input.card.said.join("\n")), failing);
    const found = await cardMentions(input, input.card, held.map((m) => m.name), ports, rules, failing, deadlineAt);
    const mentions = [...held, ...found.mentions], { said, joined, planned } = input.card;
    if (rules?.diet.includes("low_fodmap")) failing.push(...readHighFodmap([...said, ...joined, ...planned].join("\n"), [], mentions));
    return judgeAll(input, ports, { ...found, mentions }, failing, legacyActive || hasAvoid(), rules, deadlineAt);
  }
  const cache = new Map<string, Promise<Settled<FoodHit[]>>>();
  let searching = legacyActive || rules || hasAvoid() ? startCatalogSearch(input, ports, deadlineAt, cache) : null;
  searching?.hits.catch(() => {});
  const logged = await resolveLoggedIdentities(input, deadlineAt);
  legacyActive ||= hasAvoid();
  if (!legacyActive && !rules) return { hardRulesActive: false, complete: true, failing: [] };
  // The amounts go into the whole reply, as for the person; only then may a shopping confirmation leave it.
  const shown = logged.amounts ? unshopped(logged.amounts(said), input) : input.text;
  const adviceText = withoutLogConfirmations(withoutListMarkConfirmations(withoutPlannedMealTitles(
    withoutPlanReports(shown, input.planReads ?? []), logged.mealTitles ?? []),
    logged.listMarks ?? []), logged.items ?? [], input.evidence, logged.notices ?? input.logNotices);
  if (!searching || adviceText !== input.text) { input = { ...input, text: adviceText }; searching = startCatalogSearch(input, ports, deadlineAt, cache); }
  const prose = normalizeFoodText(input.text);
  const mirrorsLog = (s: RawSuggestion) => logged.names.has(s.name.toLowerCase())
    && (!s.foodRefId || logged.refs.has(s.foodRefId)) && !inText(prose, s.name);
  const advised = { ...input, named: input.named.filter((s) => !mirrorsLog(s)) };
  const held = heldMentions(advised, prose, failing);
  failing.push(...avoidedInText(input.text, input.avoided ?? []).map((name) => ({ name, reason: "avoid_list" })));
  const live = await resolveByCatalog(searching, advised, held, failing);
  if (rules?.diet.includes("low_fodmap")) failing.push(...readHighFodmap(input.text, searching.shopping, live.mentions));
  return judgeAll(input, ports, { ...live, mentions: [...held, ...live.mentions] }, failing, legacyActive, rules, deadlineAt);
}

function markOfferable(failing: ReplyFailure[], mentions: readonly Mention[], profile: ConstraintProfile, rules: AccountRules | null) {
  const unchecked = (f: ReplyFailure) => f.reason === null || f.reason === "unchecked_id";
  const against = new Set([...failing.filter((f) => !unchecked(f)).map((f) => normalizeFoodText(f.name)),
    ...mentions.filter((m) => m.entry.onAvoidList).map((m) => normalizeFoodText(m.name))]);
  for (const f of failing) {
    if (!unchecked(f) || against.has(normalizeFoodText(f.name))) continue;
    if (!namesRuled(f.name, profile, rules)) f.offerEats = true;
  }
}

const unshopped = (text: string, input: ReplyScanInput) =>
  withoutShoppingConfirmations(text, [...(input.actions ?? []), ...(input.pendingActions ?? [])]);

export function startReplyScan(input: ReplyScanInput, ports: ReplyCheckPorts, deadlineAt: number): Promise<ReplyScan> {
  const said = input.text;
  input = { ...input, text: unshopped(said, input) };
  const fallback: ReplyScan = {
    hardRulesActive: hasActiveHardRules(input.profile) || ports.profileRules !== undefined
      || ports.hasAvoidFoods !== undefined || Object.values(input.evidence).some((e) => e.onAvoidList),
    complete: false, failing: [],
  };
  return settleBy(scan(input, said, ports, deadlineAt), deadlineAt).then((s) => s.ok ? s.value : fallback);
}

export async function checkReplyLive(input: ReplyCheckInput, scanned: Promise<ReplyScan> | null): Promise<ReplyCheckResult> {
  const base = checkReply(input);
  if (!scanned) return base;
  const result = await scanned;
  if (!result.hardRulesActive || (result.complete && !result.failing.length)) return base;
  const failures = result.complete ? result.failing : [...result.failing, { name: "reply", reason: REPLY_CHECK_INCOMPLETE }];
  const seen = new Set(base.textChecks.map((c) => c.name));
  const extra: CoachSuggestion[] = failures.filter((f) => !seen.has(f.name)).map((f) => ({
    foodRefId: null, name: f.name, grams: null, reason: f.reason, verdict: "blocked" as const }));
  const ruleHits = new Map(failures.flatMap((f) => f.reason && /^(?:rule|category|facet):/.test(f.reason) ? [[normalizeFoodText(f.name), f.reason] as const] : []));
  const suggestions = base.suggestions.flatMap((s): CoachSuggestion[] => {
    if (s.verdict === "blocked") return [s];
    const rule = ruleHits.get(normalizeFoodText(s.name));
    return rule ? [{ ...s, reason: rule, verdict: "blocked" }] : [];
  });
  const held = [...base.textChecks.map((c) => ({ name: c.name, reason: c.reason ?? null })), ...failures];
  return {
    content: reaskMessage(held), suggestions, draft: null, actions: [], draftChecks: base.draftChecks,
    textChecks: [...base.textChecks, ...extra],
    replaced: { by: "reply_scan", reasons: held.map((f) => reaskReasonCode(f.reason)),
      incomplete: failures.some((f) => f.reason === REPLY_CHECK_INCOMPLETE), held },
  };
}
