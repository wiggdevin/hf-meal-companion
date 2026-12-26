/**
 * One phone for the jados-*.test.ts(x) files: the real dispatcher, appliers, store and IndexedDB
 * (fake), with stand-ins for the server's answers only. Import "fake-indexeddb/auto" first.
 *
 * The account is in a CLOSED food world, where only its own Favored foods have a verdict, until
 * `openWorld()`: then every food of the server's universe the rules admit has one too.
 */
import { IDBFactory } from "fake-indexeddb";
import { vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { needsConfirmation } from "@/lib/coach/actions/confirm";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";
import type { ApplyActionContext, UndoToken } from "@/lib/coach/apply-shared";
import type { AccountHandle } from "@/lib/device/account";
import { loadEligibleLocalFoodIds, resetEligibleCache } from "@/lib/foods/eligible-client";
import { FOOD_PREF_REFS_KEY } from "@/lib/foods/prefs-client";
import { noteRulesToken, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { saveItemOverride } from "@/lib/plan-day-client";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { defaultStore, loadStore, saveStore, __resetStoreCache } from "@/lib/store";
import { serializePlanDay } from "@/lib/sync/plan-day-queue";
import type { FoodComponent, SlotId, SlotOverride, Store } from "@/lib/types";
import type { MealSnapshotV3 } from "@/lib/meals/snapshot-v3";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { openSnapshot, type OpenOptions } from "@/tests/helpers/open-snapshot";

export const DATE = "2026-10-12";
export const NEXT = "2026-10-13";
export const SLOT = "meal-1" as SlotId;
export const CHICKEN = "Chicken breast, cooked";
const DAY = { kcal: 2000, protein: 150, carbs: 200, fat: 66 };

type Verdict = "allowed" | "blocked" | "unknown";
/** The server's answers now. `onRules` and `onEligible` run before each of the two answers. */
export const server = {
  rulesVersion: 4, boundary: null as string | null, flags: [] as string[], verdicts: {} as Record<string, Verdict>,
  onRules: null as null | (() => void), onEligible: null as null | (() => void),
  open: null as MealSnapshotV3 | null,
  /** The recipes accepted for a meal; null: recipes are off for the account; "down": the read fails;
   *  "stalled": the answer starts and its body never comes. */
  recipes: null as AcceptedRecipeSelection[] | "down" | "stalled" | null,
};
export const openWorld = (options: OpenOptions = {}): void => {
  server.open = openSnapshot({ accountId: TEST_USER, rulesVersion: 4, evidenceVersion: 9, ...options });
};

export const line = (name: string, qty = 50): FoodComponent => ({ name, qty, unit: "g", role: "free",
  macros: { kcal: qty, protein: 5, carbs: 5, fat: 1 } });
export const chicken: GroundedActionItem = { name: CHICKEN, grams: 150, verdict: "allowed",
  foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 7,
  kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4 };

let n = 0;
export const act = (kind: string, rest: object = {}): CoachAction =>
  ({ kind, actionId: `jados-${n += 1}`, date: DATE, slot: SLOT, flagged: [], ...rest }) as unknown as CoachAction;

/** No server record of the action: the Undo runs on this phone. */
export const noRecord = (async () => Response.json({ error: "not_found" }, { status: 404 })) as typeof fetch;

export const held = (date = DATE, slot: SlotId = SLOT): SlotOverride | undefined =>
  loadStore().days[date]?.itemOverrides?.[slot];
/** The lines a date's own override shows; nothing when it is skipped or follows the plan. */
export const shown = (date = DATE, slot: SlotId = SLOT): string[] => {
  const now = held(date, slot);
  return !now || now.cleared || now.removed || now.followPlan ? [] : now.components.map((row) => `${row.name} ${row.qty}`);
};
export const meal = (date: string, ...components: FoodComponent[]) =>
  saveItemOverride(date, SLOT, { baseMealId: null, components });

/** Someone who taps Confirm on a card that asks for it. */
export const apply = (action: CoachAction, rules: ApplyActionContext["rules"], today = DATE) =>
  applyCoachAction(action, { owner: TEST_USER, rules, tz: "UTC", now: new Date(`${today}T08:00:00Z`), fetchImpl: noRecord, ...(needsConfirmation(action) ? { confirmed: true } : {}) });
export async function applied(action: CoachAction, rules: ApplyActionContext["rules"]): Promise<UndoToken> {
  const result = await apply(action, rules);
  if (result.status !== "applied" || !result.token) throw new Error(`not applied: ${JSON.stringify(result)}`);
  return result.token;
}
export const undo = (action: CoachAction, token: UndoToken, today = DATE) =>
  undoCoachAction(action.actionId, token, { owner: TEST_USER, now: new Date(`${today}T08:00:00Z`), fetchImpl: noRecord });
/** "undone", or the words the person reads when the Undo refuses. */
export const undoSays = (action: CoachAction, token: UndoToken) =>
  undo(action, token).then(() => "undone", (error: unknown) => (error as Error).message);

type Status = "eats" | "avoid";
/** The account's own foods, each with its list and the verdict the server gives it. */
export function own(verdicts: Record<string, Verdict>, status: Status = "eats"): void {
  server.verdicts = { ...server.verdicts, ...verdicts };
  const store = loadStore();
  const foods = Object.fromEntries(Object.keys(verdicts).map((name) => [`own-${name}`, { id: `own-${name}`, name,
    role: "carb", unit: "g", perUnit: { protein: 0, carbs: 0, fat: 0 }, status, updatedAt: "2026-10-12T00:00:00Z" }]));
  saveStore({ ...store, foods: { ...store.foods, ...foods } as Store["foods"] });
  localStorage.setItem(FOOD_PREF_REFS_KEY, JSON.stringify({ [TEST_USER]: Object.fromEntries(
    Object.keys(loadStore().foods).map((id) => [id, { userRefId: `ref-${id.slice("own-".length)}` }])) }));
}
export function setFlags(flags: string[]): void {
  server.flags = flags;
  const store = loadStore();
  saveStore({ ...store, settings: { ...store.settings, dietPrefs: { flags } } as unknown as Store["settings"] });
}
/** Foods the planner can build a day from, all on Favored and cleared by the server. */
export function stockedKitchen(): void {
  const foods: [string, "protein" | "carb" | "fat", number, number, number][] = [
    ["Chicken breast, cooked", "protein", 0.31, 0, 0.04], ["Egg, boiled", "protein", 0.13, 0.01, 0.1],
    ["White rice, cooked", "carb", 0.03, 0.28, 0], ["Oats, dry", "carb", 0.13, 0.68, 0.07],
    ["Olive oil", "fat", 0, 0, 1], ["Avocado, raw", "fat", 0.02, 0.09, 0.15]];
  own(Object.fromEntries(foods.map(([name]) => [name, "allowed" as const])));
  const store = loadStore();
  saveStore({ ...store, foods: { ...store.foods, ...Object.fromEntries(foods.map(([name, role, protein, carbs, fat]) =>
    [`own-${name}`, { ...store.foods[`own-${name}`], role, perUnit: { protein, carbs, fat } }])) } as Store["foods"] });
}
/** The meal's lines as Today shows them: the plan built from the server's answer, accepted recipes on top. */
export async function plateToday(h: AccountHandle, recipes: AcceptedRecipeSelection[] = [], date = DATE): Promise<FoodComponent[]> {
  const set = await loadEligibleLocalFoodIds(h, loadStore().foods);
  return resolveDay(withAcceptedRecipeSelections(loadStore(), recipes), date, 0, set).slots
    .find((row) => row.slot === SLOT)?.components ?? [];
}
/** Their names. */
export const onToday = async (...args: Parameters<typeof plateToday>): Promise<string[]> =>
  (await plateToday(...args)).map((row) => row.name);
/** A recipe the person accepted for the meal. It lives in its own server row; the phone lays it over the day. */
export const acceptedRecipe = (name: string, ...ingredients: string[]): AcceptedRecipeSelection => {
  const amount = (value: number) => ({ value, status: "estimated", sourceRevisionId: null });
  return { id: "3f1b1a2c-0000-4000-8000-0000000000ab", localDate: DATE, slotId: SLOT,
    recipeId: "3f1b1a2c-0000-4000-8000-0000000000ac", recipeRevisionId: "3f1b1a2c-0000-4000-8000-0000000000aa",
    recipeName: name, servingFraction: 1, ingredientSnapshot: ingredients.map((food) => ({ name: food })),
    nutritionSnapshot: { kcal: amount(500), protein: amount(30), carbs: amount(50), fat: amount(18) },
    exactFitAvailable: false, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
    ruleMark: null } as unknown as AcceptedRecipeSelection;
};
/** Holds the date's write queue until released. */
export function ahead(date = DATE): () => Promise<unknown> {
  let release!: () => void;
  const done = serializePlanDay(date, () => new Promise<void>((resolve) => { release = resolve; }));
  return () => { release(); return done; };
}

async function answer(input: unknown): Promise<Response> {
  const url = String(input);
  if (url.startsWith("/api/foods/rules-version")) {
    server.onRules?.();
    return Response.json({ rulesVersion: server.rulesVersion, evidenceVersion: 9, world: server.open ? "open" : "closed",
      ruleBoundaryAt: server.boundary });
  }
  if (url.startsWith("/api/foods/eligible")) {
    if (server.open) return Response.json(server.open);
    const names = Object.entries(server.verdicts);
    const body = { eligibleRefIds: names.filter(([, v]) => v === "allowed").map(([name]) => `ref-${name}`),
      eligibleCatalogFoodIds: [], eligibleFoodIds: [], rulesRevision: 1, preferenceFlags: server.flags,
      excluded: names.filter(([, v]) => v !== "allowed").map(([name, verdict]) => ({ refId: `ref-${name}`, name,
        verdict, reason: "holds an allergen" })) };
    server.onEligible?.(); // after the body is made: what changes here is newer than this answer
    return Response.json(body);
  }
  if (url.startsWith("/api/recipes/plan") && server.recipes === "stalled") {
    // Frozen, so no earlier layer can put a deadline on the body reader.
    return Object.freeze({ ok: true, status: 200, json: () => new Promise(() => {}) }) as unknown as Response;
  }
  if (url.startsWith("/api/recipes/plan") && server.recipes !== null) {
    return server.recipes === "down" ? Response.json({}, { status: 503 }) : Response.json({ selections: server.recipes });
  }
  return Response.json({ error: "not_found" }, { status: 404 });
}

/** A clean phone, signed in, with a target and no foods, days or diet flags. */
export async function freshPhone(): Promise<AccountHandle> {
  const h = await resetTestAccount();
  resetApplyState();
  resetEligibleCache();
  // This phone has seen the server's current rules, and none an earlier test moved to.
  resetFoodRulesMemoryForTests();
  noteRulesToken({ rulesVersion: 4, evidenceVersion: 9 }, TEST_USER);
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  __resetStoreCache();
  const store = defaultStore();
  saveStore({ ...store, foods: {}, days: {}, settings: { ...store.settings, trainingWeekdays: [],
    dietPrefs: { flags: [] }, ruleReviewReady: true, activeTargetProfile: { revision: 1, training: DAY, rest: DAY,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as unknown as Store["settings"] });
  Object.assign(server, { rulesVersion: 4, boundary: null, flags: [], verdicts: {}, onRules: null, onEligible: null, open: null, recipes: null });
  vi.stubGlobal("fetch", vi.fn(answer));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return h;
}
