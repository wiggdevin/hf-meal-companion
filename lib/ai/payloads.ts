/** Provenance-tagged payload builders for TypeSafe System One (Jev); client-safe, no node: imports. */
import type { Part } from "@google/genai";
import type { PurposeOf } from "@/lib/ai/call-registry";
import { deepFreeze } from "@/lib/ai/freeze";
import { score, type NoulQuestion, type ScoreQuestion } from "@/lib/ai/jev-types";
import { intentQuestions } from "@/lib/coach/intent-questions";
import { ROLE_QUESTION, type NutrientBucket } from "@/lib/coach/role-advice";
import { questionsFor } from "@/lib/coach/suggest-questions";
import { VERIFY_QUESTIONS } from "@/lib/coach/verify-question";
import { facetEvalQuestions, facetEvalState, type FacetEvalItem, type FacetEvalKind } from "@/lib/foods/facet-eval-questions";
import type { FacetFoodInput } from "@/lib/foods/facet-keys";
import { facetQuestions } from "@/lib/foods/facet-questions";
import { OCCASION_FACETS, type Facet } from "@/lib/foods/facet-vocabulary";
import { DAY_INCOMPLETE_QUESTION, type DayCompletenessState } from "@/lib/day-completeness";
import { pairItemQuestion, pairItemState, type PairItem } from "@/lib/foods/pairing/questions";
import { NOT_HUMAN_FOOD_QUESTION, PORTION_LEVEL_QUESTION } from "@/lib/log/sanity-questions";
import { PREF_QUESTIONS } from "@/lib/profile/pref-questions";
import { chipFamily, tasteQuestions } from "@/lib/profile/taste-chips";
import { tasteTextRoute } from "@/lib/profile/taste-safety";
import { jevHealthGateOn, jevTextCleared } from "@/lib/ai/jev-health";

declare const JEV_BRAND: unique symbol;
declare const GEMINI_BRAND: unique symbol;
export type JevPurpose = PurposeOf<"typesafe">;
export type GeminiPurpose = PurposeOf<"google">;
export type JevPayload<P extends JevPurpose = JevPurpose, Q = unknown> = {
  readonly [JEV_BRAND]: P; readonly purpose: P;
  readonly state: Readonly<Record<string, unknown>>; readonly questions: Q;
};
export type Media = { bytes: Uint8Array; mimeType: string };
export type GeminiPayload<P extends GeminiPurpose = GeminiPurpose> = {
  readonly [GEMINI_BRAND]: P; readonly purpose: P;
  readonly parts: readonly Part[]; readonly media?: Readonly<Media>;
};
const provenance = new WeakMap<object, JevPurpose>();
const healthBearing = new WeakSet<object>();
function jev<P extends JevPurpose, Q>(purpose: P, state: Record<string, unknown>, questions: Q, carriesHealth = false): JevPayload<P, Q> {
  const payload = deepFreeze({ purpose, state, questions: structuredClone(questions) });
  provenance.set(payload, purpose);
  if (carriesHealth) healthBearing.add(payload);
  return payload as unknown as JevPayload<P, Q>;
}
export const jevProvenance = (value: unknown): JevPurpose | null =>
  typeof value === "object" && value !== null ? provenance.get(value) ?? null : null;
/** Unminted payloads count as health-bearing (fail closed). */
export const jevCarriesHealth = (value: unknown): boolean =>
  typeof value !== "object" || value === null || !provenance.has(value) ? true : healthBearing.has(value);
const optional = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : { [key]: value } as Record<K, V>;
function foodFields(food: FacetFoodInput): FacetFoodInput {
  const text = (v: string | null | undefined) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
  return {
    name: food.name, ...optional("brand", text(food.brand)), ...optional("description", text(food.description)),
    ...optional("preparation", text(food.preparation)), ...optional("ingredientsText", text(food.ingredientsText)),
  };
}
export type IntentNumber = { value: number; unit: string | null; raw: string };
export type IntentState = { message: string; now: string; foodsMentioned?: readonly string[]; numbers: readonly IntentNumber[] };

export function intentPayload(input: IntentState) {
  const numbers = input.numbers.map((n) => ({ value: n.value, unit: n.unit, raw: n.raw }));
  return jev("coach-intent", {
    message: input.message, now: input.now, ...optional("foodsMentioned", input.foodsMentioned ? [...input.foodsMentioned] : undefined), numbers,
  }, intentQuestions(numbers), !jevTextCleared(input.message));
}
export const prefsPayload = (input: { text: string }) =>
  jev("profile-prefs", { text: input.text }, PREF_QUESTIONS, !jevTextCleared(input.text));
export function tastePayload(input: { text: string; families: readonly string[] }) {
  if (tasteTextRoute(input.text).route !== "send") throw new Error("taste text the local check keeps is never sent to Jev or any model");
  const families = input.families.map((family) => {
    const canonical = chipFamily(family);
    if (canonical === null) throw new Error("taste families must be canonical family names");
    return canonical;
  });
  return jev("profile-taste", { text: input.text, foods: families }, tasteQuestions(families));
}
export type VerifyState = { reply: string; actions: readonly { kind: string; summary: string }[]; toolNames: readonly string[] };
export const verifyPayload = (input: VerifyState) => jev("coach-verify", {
  reply: input.reply, actions: input.actions.map((a) => ({ kind: a.kind, summary: a.summary })),
  tools_ran: { access: "read_only", names: [...input.toolNames] },
}, VERIFY_QUESTIONS, true);
export type SuggestState = {
  slot: { id: string | null; label: string | null }; wish: string | null;
  candidates: readonly { index: number; foods: readonly { name: string; grams: number }[]; macros: { kcal: number; protein: number; carbs: number; fat: number } }[];
};

export function suggestPayload(input: SuggestState, kind: "meal" | "snack" | "recipe") {
  const candidates = input.candidates.map((c) => ({
    index: c.index, foods: c.foods.map((f) => ({ name: f.name, grams: f.grams })),
    macros: { kcal: c.macros.kcal, protein: c.macros.protein, carbs: c.macros.carbs, fat: c.macros.fat },
  }));
  const wishHealth = input.wish !== null && !jevTextCleared(input.wish);
  const wish = wishHealth && jevHealthGateOn() ? null : input.wish;
  return jev("suggest-options", { slot: { id: input.slot.id, label: input.slot.label }, wish, candidates },
    questionsFor(kind, candidates.length), wish !== null && wishHealth);
}
export type RoleState = {
  food: { name: string; description: string | null; prepState: string | null };
  nutrientBuckets: { protein: NutrientBucket; carb: NutrientBucket; fat: NutrientBucket };
};
export const rolePayload = (input: RoleState) => jev("meal-component-role", {
  food: { name: input.food.name, description: input.food.description, prepState: input.food.prepState },
  nutrientBuckets: { protein: input.nutrientBuckets.protein, carb: input.nutrientBuckets.carb, fat: input.nutrientBuckets.fat },
}, { meal_component_role: ROLE_QUESTION });
export const dayCompletenessPayload = (input: DayCompletenessState) => jev("day_completeness", {
  day: { isToday: input.isToday, localHour: input.localHour, mealsEaten: input.mealsEaten, entryCount: input.entryCount, lastEntryHour: input.lastEntryHour },
}, { day_incomplete: DAY_INCOMPLETE_QUESTION });
export type SanityQuestions = { not_human_food?: NoulQuestion; portion_level?: ScoreQuestion };
export const sanityPayload = (
  input: { food: FacetFoodInput; amounts: { gramsPerServing: number | null; kcalPerServing: number | null } },
  ask: { notHumanFood: boolean; portion: boolean },
) => jev("log_sanity", {
  food: foodFields(input.food), amounts: { gramsPerServing: input.amounts.gramsPerServing, kcalPerServing: input.amounts.kcalPerServing },
}, { ...(ask.notHumanFood ? { not_human_food: NOT_HUMAN_FOOD_QUESTION } : {}), ...(ask.portion ? { portion_level: PORTION_LEVEL_QUESTION } : {}) } as SanityQuestions);
export function facetPayload(input: { foods: readonly { food: FacetFoodInput; facets: readonly Facet[] }[] }) {
  const questions: Record<string, NoulQuestion> = {};
  input.foods.forEach((item, index) => {
    for (const [facet, q] of Object.entries(facetQuestions(item.food, [...item.facets]))) {
      questions[`food_${index}__${facet}`] = { ...q, instructions: `Evaluate only state.foods[${index}]. ${q.instructions}` };
    }
  });
  return jev("food_facets", { foods: input.foods.map((i) => foodFields(i.food)) }, questions);
}

export function occasionEvalPayload(input: { items: readonly { id: string; food: FacetFoodInput }[] }) {
  const questions: Record<string, NoulQuestion> = {};
  const cases: Record<string, unknown> = {};
  for (const item of input.items) {
    if (!/^[a-z0-9-]{1,64}$/.test(item.id)) throw new Error("occasion eval case id must be a short slug");
    cases[item.id] = foodFields(item.food);
    for (const [facet, q] of Object.entries(facetQuestions(item.food, OCCASION_FACETS))) {
      questions[`${item.id}::${facet}`] = { ...q, instructions: `Evaluate only state.cases[${JSON.stringify(item.id)}]. ${q.instructions}` };
    }
  }
  return jev("jev_occasion_eval", { cases }, questions);
}
export const facetEvalPayload = (input: { kind: FacetEvalKind; items: readonly FacetEvalItem[] }) =>
  jev("jev_facets_eval", {
    cases: Object.fromEntries(input.items.map((item) => [item.id, facetEvalState(item, input.kind)])),
  }, facetEvalQuestions(input.items, input.kind));
export function pairPlausibilityPayload(input: { items: readonly PairItem[] }) {
  const items: Record<string, unknown> = {};
  const questions: Record<string, NoulQuestion> = {};
  for (const item of input.items) {
    items[item.id] = pairItemState(item);
    questions[item.id] = pairItemQuestion(item.id);
  }
  return jev("pair_plausibility", { items }, questions);
}
export const SHOPPING_RANK_MAX = 30;
const shoppingRankQuestion = (index: number): ScoreQuestion => score(
  `Rate state.foods[${index}].name as an item for this week's grocery list. Judge only `
  + "the food itself: how much of a staple it is that people buy every week, compared with something bought now and then.",
  ["rarely bought: a once-in-a-while or specialty item", "bought now and then", "a weekly staple most people who eat it buy every week"],
);
export function shoppingRankPayload(input: { names: readonly string[] }) {
  if (input.names.length < 1 || input.names.length > SHOPPING_RANK_MAX) {
    throw new Error(`shopping-build-rank takes 1 to ${SHOPPING_RANK_MAX} food names`);
  }
  const gate = jevHealthGateOn();
  let uncleared = false;
  const foods = input.names.map((raw, index) => {
    const name = String(raw).trim().slice(0, 160);
    const cleared = name !== "" && jevTextCleared(name);
    if (!cleared && name !== "") uncleared = true;
    return { id: `f${index}`, name: cleared || !gate ? (name || "a food") : "a food" };
  });
  const questions: Record<string, ScoreQuestion> = Object.fromEntries(foods.map((_, i) => [`buy_${i}`, shoppingRankQuestion(i)]));
  return jev("shopping-build-rank", { foods }, questions, uncleared && !gate);
}
