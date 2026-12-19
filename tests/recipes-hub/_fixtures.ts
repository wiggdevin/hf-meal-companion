import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, vi } from "vitest";
import type { Food } from "@/lib/foods";
import type { HubDay } from "@/components/recipes-hub/useHubDay";
import { currentAccountOrNull } from "@/lib/device/account";
import type { RecipeCandidate, RecipeIngredient } from "@/lib/recipe-catalog/types";
import type { SlotChoice } from "@/lib/recipes-hub/put-in-meal";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { RuleMark } from "@/lib/types";

export const ACCOUNT = "11111111-1111-4111-8111-111111111111";
export const ACCOUNT_2 = "22222222-2222-4222-8222-222222222222";
export const ENABLED = { enabled: true, loading: false };
export const BLOCKED: RuleMark = { verdict: "blocked", reason: "Peanut sauce has peanut, which your rules exclude." };
export const UNKNOWN: RuleMark = { verdict: "unknown", reason: "This recipe could not be checked against your current food rules." };
export const HUB_DAY: HubDay = { date: "2026-10-12", remaining: { kcal: 600, protein: 40, carbs: 60, fat: 20 },
  slot: "meal-2", time: "12:00", label: "Meal 2" };
export const HUB_SLOTS = [1, 2, 3].map((n) => ({
  slot: `meal-${n}`, label: `Meal ${n}`, time: ["08:00", "12:00", "18:00"][n - 1], meal: null, eaten: false }));
export const ONE_SLOT: SlotChoice[] = [{ slotId: "meal-3", label: "Meal 3", time: "18:00", planned: null, eaten: false }];
export const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
export const macros = (kcal: number, protein = 0, carbs = 0, fat = 0) => ({ kcal, protein, carbs, fat });
export const has = (s: string) => expect.stringContaining(s);
export const re = (p: RegExp) => expect.stringMatching(p);
export const makeIngredient = (seq: number, name: string, over: Partial<RecipeIngredient> = {}): RecipeIngredient => ({
  seq, name, foodRefId: `f${seq}`, catalogFoodRevisionId: seq, quantity: 200, unit: "g", grams: 200, state: "raw",
  required: true, purchaseGrams: 200, purchaseConversionStatus: "known", allergenEvidence: {},
  nutrition: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) }, ...over,
});
export const makeRecipe = (name: string, over: Partial<RecipeCandidate> = {}): RecipeCandidate => ({
  sourceKind: "shared", recipeId: `id-${name}`, revisionId: `rev-${name}`, publicationState: "published", withdrawalReason: null,
  name, cuisine: "Thai", dishTags: [], activeMinutes: 20, totalMinutes: 30, effort: "standard", servings: 2, yieldGrams: null,
  yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2, ingredients: [makeIngredient(1, "Noodles")],
  steps: [{ seq: 1, text: "Boil the noodles." }],
  nutritionPerServing: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) },
  source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "o", sourceRevision: "1",
    kitchenTested: false }, eligibility: { status: "eligible", reasons: [] }, ...over,
});
export const makeList = (...recipes: RecipeCandidate[]) => ({ count: recipes.length, limitations: [] as string[], recipes });
export const makePreview = (recipe: RecipeCandidate, over: Record<string, unknown> = {}) => ({
  previewId: "p", recipe, servingFraction: 1, ingredientSnapshot: [],
  nutritionSnapshot: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) },
  gap: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, mealTarget: null, exactFitAvailable: true, approximateFitAvailable: true,
  evidenceIssues: [], authority: {}, ruleMark: null, ruleFlags: [], ...over,
});
export const makeAcceptedSelection = (date: string, slotId: string, recipeName: string): AcceptedRecipeSelection => ({
  id: `sel-${date}-${slotId}`, localDate: date, slotId, recipeId: `rec-${slotId}`, recipeRevisionId: `rev-${slotId}`,
  recipeName, servingFraction: 1, ingredientSnapshot: [], exactFitAvailable: true, approximateFitAvailable: true,
  nutritionSnapshot: { kcal: known(420), protein: known(28), carbs: known(52), fat: known(10) },
  evidenceIssues: [], planRevision: 1, ruleMark: null,
});
export const makeTurnAnswer = (content: string, extra: Record<string, unknown> = {}) => ({
  threadId: "3f1b1a2c-0000-4000-8000-0000000000aa", suggestions: [], actions: [], draft: null, composed: [],
  deflected: false, toolsUsed: [], model: { provider: "gemini", modelId: "m" },
  messages: [{ id: "a", role: "assistant", content }], ...extra,
});
export const makeHubAsk = (over: Record<string, unknown> = {}) => ({
  response: null, catalog: null, asked: { label: "a bowl", text: "a bowl" }, loading: false, reading: false, error: null,
  confirm: null, logged: null, busy: false, photoRead: null, photo: { logging: null, shown: null },
  account: currentAccountOrNull, ...over,
});
export function makeDeferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  return { promise: new Promise<T>((done, fail) => { resolve = done; reject = fail; }), resolve, reject };
}
export const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
export const btnIn = (root: HTMLElement, name: string | RegExp, opts?: { expanded?: boolean; description?: string }) =>
  within(root).getByRole("button", { name, ...opts }) as HTMLButtonElement;
export const qBtn = (name: string | RegExp) => screen.queryByRole("button", { name });
export const region = (name: string | RegExp) => screen.getByRole("region", { name });
export const qRegion = (name: string | RegExp) => screen.queryByRole("region", { name });
export const group = (name: string | RegExp) => screen.getByRole("group", { name });
export const click = (target: string | RegExp | HTMLElement) =>
  fireEvent.click(target instanceof HTMLElement ? target : btn(target));
export const tap = (target: string | RegExp | HTMLElement) => act(async () => { click(target); });
export const emit = (name: string) => act(() => { window.dispatchEvent(new Event(name)); });
export const avoidEvt = (detail: string) => act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail })); });
export const statusText = () => screen.getByRole("status").textContent;
export const alertText = () => screen.getByRole("alert").textContent;
export const marks = (root: ParentNode = document) =>
  [...root.querySelectorAll("[data-rule-mark]")].map((node) => node.getAttribute("data-rule-mark"));
export const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
export const flush = (fn: () => void) => act(async () => { fn(); await vi.advanceTimersByTimeAsync(0); });
export const avoidFoodMap = (name: string): Record<string, Food> => ({ x: { id: "x", name, role: "carb", unit: "g",
  perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-05T00:00:00Z" } as Food });
export const setLocalAvoidRef = (account: string, name: string) => localStorage.setItem("meal-companion:food-pref-refs",
  JSON.stringify({ [account]: { [`membership:${name}`]: { status: "avoid", note: null, rev: 1 } } }));
