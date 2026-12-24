import { isDeadline } from "@/lib/fetch-with-deadline";
import { candidateKey, type BuildCandidate } from "@/lib/shopping/build-candidates";
import type { PlaceStore, ShoppingDraft, ShoppingPreviewInput } from "@/lib/shopping/contracts";
import { DAY_MS, plural } from "@/lib/shopping/shared";
import type { PriceMode } from "@/lib/shopping/types";
import type { Provenance } from "@/lib/types";

export type BuildStep = "budget" | "ingredients" | "meals" | "stores" | "save";
export const BUILD_STEPS: readonly BuildStep[] = ["budget", "ingredients", "meals", "stores", "save"];
export const STEP_LABEL: Record<BuildStep, string> = { budget: "Budget", ingredients: "Foods", meals: "Meals", stores: "Stores", save: "Save" };
export type Answer = "yes" | "no";
export const MAX_MEAL_ROUNDS = 2;
export const MAX_STORES = 5;
export const DEFAULT_TITLE = "Weekly shop";
export const TITLE_MAX = 60;
export const MAX_PREVIEW_SPAN_DAYS = 30;
export const SAVE_TARGET_CHANGED = "Your list may have saved on the last try. Close this and check your lists before saving again.";

export type MealCard = { key: string; recipeId: string; name: string; date: string; slotId: string; kcal: number | null; proteinG: number | null };
type Deck<T> = { cards: T[]; index: number; answers: Record<string, Answer> };
export type BuildState = {
  step: BuildStep; draft: ShoppingDraft;
  ingredients: Deck<BuildCandidate> & { status: "loading" | "ready"; leftOutByRules: number; total: number; unnamed: number; provenance: Provenance };
  meals: Deck<MealCard> & { status: "idle" | "loading" | "ready" | "error"; error: string | null; previewId: string | null; excluded: string[]; rounds: number; kept: boolean; skipped: boolean; request: number };
  stores: PlaceStore[]; title: string;
};
export type BuildAction =
  | { type: "budget"; amount: number | null; currency: string | null; priceMode?: PriceMode }
  | { type: "next" | "skip" | "back" | "yes-to-rest" | "retry-preview" | "swap-no-meals" | "keep-these" | "foods-only" }
  | { type: "deck-loaded"; cards: BuildCandidate[]; leftOutByRules: number; total: number; unnamed?: number; provenance: Provenance }
  | { type: "answer"; answer: Answer } | { type: "preview-loaded"; request: number; previewId: string; cards: MealCard[] }
  | { type: "preview-failed"; request: number; message: string } | { type: "toggle-store"; store: PlaceStore }
  | { type: "title"; title: string } | { type: "edit-plan"; draft: ShoppingDraft };

const idleMeals = (request: number): BuildState["meals"] =>
  ({ status: "idle", error: null, previewId: null, cards: [], index: 0, answers: {}, excluded: [], rounds: 0, kept: false, skipped: false, request });
export const initialBuildState = (draft: ShoppingDraft): BuildState => ({
  step: "budget", draft, meals: idleMeals(0), stores: [], title: DEFAULT_TITLE,
  ingredients: { status: "loading", cards: [], index: 0, answers: {}, leftOutByRules: 0, total: 0, unnamed: 0, provenance: { ai: false, source: "app" } },
});

export const deckDone = <T,>(d: Deck<T>) => d.index >= d.cards.length;
export const deckCounter = <T,>(d: Deck<T>) => `${Math.min(d.index + 1, d.cards.length)} of ${d.cards.length}`;
export const yesIngredients = (s: BuildState) => s.ingredients.cards.filter((c) => s.ingredients.answers[c.id] === "yes");
export const noMeals = (s: BuildState) => s.meals.cards.filter((c) => s.meals.answers[c.key] === "no");
export const swappableRecipeIds = (s: BuildState) => {
  const kept = new Set(s.meals.cards.filter((c) => s.meals.answers[c.key] === "yes").map((c) => c.recipeId));
  return [...new Set(noMeals(s).map((c) => c.recipeId))].filter((id) => !kept.has(id));
};
export const canSwapMeals = (s: BuildState) =>
  s.meals.status === "ready" && deckDone(s.meals) && swappableRecipeIds(s).length > 0 && s.meals.rounds < MAX_MEAL_ROUNDS;
export const mealsSettled = (s: BuildState) =>
  s.meals.skipped || (s.meals.status === "ready" && deckDone(s.meals) && (!noMeals(s).length || s.meals.kept));
export const planDraftProblem = (draft: ShoppingDraft) => {
  const span = (Date.parse(`${draft.endDate}T00:00:00Z`) - Date.parse(`${draft.startDate}T00:00:00Z`)) / DAY_MS;
  return Number.isFinite(span) && span > MAX_PREVIEW_SPAN_DAYS ? `Pick ${MAX_PREVIEW_SPAN_DAYS + 1} days or fewer.` : null;
};
export const previewInput = (s: BuildState): ShoppingPreviewInput => ({
  draft: s.draft, basket: [], ...(s.meals.excluded.length ? { excludeRecipeIds: [...s.meals.excluded] } : {}),
});
export const cleanTitle = (t: string) => t.trim().replace(/\s+/g, " ").slice(0, TITLE_MAX).trim() || null;
export const saveSummary = (s: BuildState) => [
  plural(yesIngredients(s).length, "item"), s.meals.skipped ? "no meals" : plural(s.meals.cards.length, "meal"),
  ...(s.stores.length ? [plural(s.stores.length, "store")] : []),
].join(" · ");

const pick = (s: BuildState) => s.step;
const stepBack = (s: BuildState): BuildState => ({ ...s, step: BUILD_STEPS[Math.max(0, BUILD_STEPS.indexOf(pick(s)) - 1)] });
const keyOf = (card: BuildCandidate | MealCard) => "sources" in card ? card.id : card.key;
const withDeck = (state: BuildState, fn: <T extends BuildCandidate | MealCard>(d: Deck<T>) => Deck<T>, resetKept = false): BuildState =>
  state.step === "ingredients" ? { ...state, ingredients: { ...state.ingredients, ...fn(state.ingredients) } }
    : state.step === "meals" && state.meals.status === "ready" ? { ...state, meals: { ...state.meals, ...fn(state.meals), ...(resetKept ? { kept: false } : {}) } }
      : state;
const startPreview = (state: BuildState, patch: Partial<BuildState["meals"]> = {}): BuildState =>
  ({ ...state, meals: { ...state.meals, skipped: false, ...patch, status: "loading", error: null, request: state.meals.request + 1 } });
const budgeted = (state: BuildState, amount: number | null, currency: string | null, priceMode?: PriceMode): BuildState => {
  const nextMode = priceMode ?? state.draft.priceMode;
  const draft: ShoppingDraft = { ...state.draft, budgetAmount: amount, currency, ...(nextMode !== undefined ? { priceMode: nextMode } : {}) };
  const same = state.draft.budgetAmount === amount && state.draft.currency === currency && state.draft.priceMode === nextMode;
  return same || state.meals.status === "idle" ? { ...state, draft } : { ...state, draft, meals: idleMeals(state.meals.request + 1) };
};

export function buildReducer(state: BuildState, action: BuildAction): BuildState {
  switch (action.type) {
    case "budget": return budgeted(state, action.amount, action.currency, action.priceMode);
    case "next":
      if (state.step === "budget") return { ...state, step: "ingredients" };
      if (state.step === "ingredients") {
        if (!deckDone(state.ingredients) || state.ingredients.status !== "ready") return state;
        return state.meals.status === "idle" ? startPreview({ ...state, step: "meals" }) : { ...state, step: "meals" };
      }
      return state.step === "meals" ? (mealsSettled(state) ? { ...state, step: "stores" } : state)
        : state.step === "stores" ? { ...state, step: "save" } : state;
    case "skip":
      return state.step === "budget" ? { ...budgeted(state, null, null), step: "ingredients" }
        : state.step === "stores" ? { ...state, step: "save", stores: [] } : state;
    case "back":
      if ((state.step === "ingredients" && state.ingredients.index > 0)
        || (state.step === "meals" && state.meals.status === "ready" && state.meals.index > 0)) {
        return withDeck(state, (d) => { const index = d.index - 1; const answers = { ...d.answers }; delete answers[keyOf(d.cards[index])]; return { ...d, index, answers }; }, true);
      }
      return stepBack(state);
    case "deck-loaded":
      return { ...state, ingredients: { status: "ready", cards: action.cards.slice(0, 30), index: 0, answers: {},
        leftOutByRules: action.leftOutByRules, total: action.total, unnamed: action.unnamed ?? 0, provenance: action.provenance } };
    case "answer":
      return withDeck(state, (d) => d.cards[d.index] ? { ...d, answers: { ...d.answers, [keyOf(d.cards[d.index])]: action.answer }, index: d.index + 1 } : d);
    case "yes-to-rest":
      return withDeck(state, (d) => ({ ...d, answers: { ...d.answers, ...Object.fromEntries(d.cards.slice(d.index).map((c) => [keyOf(c), "yes" as const])) }, index: d.cards.length }));
    case "preview-loaded": {
      if (action.request !== state.meals.request) return state;
      const carried = action.cards.filter((c) => state.meals.answers[c.key] === "yes");
      const fresh = action.cards.filter((c) => state.meals.answers[c.key] !== "yes");
      return { ...state, meals: { ...state.meals, status: "ready", error: null, previewId: action.previewId,
        cards: [...carried, ...fresh], index: carried.length, answers: Object.fromEntries(carried.map((c) => [c.key, "yes" as const])), kept: false } };
    }
    case "preview-failed":
      return action.request !== state.meals.request ? state : { ...state, meals: { ...state.meals, status: "error", error: action.message } };
    case "retry-preview": return state.meals.status === "error" ? startPreview(state) : state;
    case "swap-no-meals":
      return !canSwapMeals(state) ? state : startPreview(state, { excluded: [...new Set([...state.meals.excluded, ...swappableRecipeIds(state)])], rounds: state.meals.rounds + 1 });
    case "keep-these":
      return state.meals.status === "ready" && deckDone(state.meals) ? { ...state, step: "stores", meals: { ...state.meals, kept: true } } : state;
    case "foods-only":
      return state.step === "meals" && state.meals.status === "error"
        ? { ...state, step: "stores", meals: { ...idleMeals(state.meals.request), status: "error", error: state.meals.error, skipped: true } } : state;
    case "toggle-store":
      return state.stores.some((s) => s.id === action.store.id)
        ? { ...state, stores: state.stores.filter((s) => s.id !== action.store.id) }
        : state.stores.length >= MAX_STORES ? state : { ...state, stores: [...state.stores, action.store] };
    case "title": return { ...state, title: action.title.slice(0, TITLE_MAX) };
    case "edit-plan":
      return startPreview({ ...state, step: "meals", draft: action.draft }, { previewId: null, cards: [], index: 0, answers: {}, excluded: [], rounds: 0, kept: false, skipped: false });
  }
}

export type SavedPeriod = { id: string; revision: number };
export type SaveDeps = {
  accept: (previewId: string, requestId: string) => Promise<{ period: SavedPeriod | null; lines: { name: string }[] }>;
  create: (draft: ShoppingDraft, requestId: string) => Promise<SavedPeriod>;
  rename: (id: string, title: string | null, expectedRevision: number, requestId: string) => Promise<SavedPeriod>;
  addLine: (periodId: string, name: string, requestId: string) => Promise<unknown>;
  newId: () => string;
};
export type SaveProgress = { acceptRequestId: string; renameRequestId: string; lineRequestIds: Record<string, string>; period: SavedPeriod | null; titled: boolean; added: string[]; sentFor?: string };
export type SavePlan = { title: string | null; items: { key: string; name: string }[] } & ({ previewId: string; draft?: undefined } | { previewId?: undefined; draft: ShoppingDraft });
export type SaveResult = { status: "done"; progress: SaveProgress } | { status: "partial"; progress: SaveProgress; failed: string[] };

export function savePlan(s: BuildState): SavePlan | null {
  const items = yesIngredients(s).map((c) => ({ key: c.key, name: c.name }));
  const title = cleanTitle(s.title);
  if (s.meals.skipped) return { draft: { ...s.draft, title }, title, items };
  return s.meals.previewId ? { previewId: s.meals.previewId, title, items } : null;
}
export const saveTarget = (p: SavePlan) => p.draft ? "draft" : `preview:${p.previewId}`;
export const newSaveProgress = (newId: () => string): SaveProgress =>
  ({ acceptRequestId: newId(), renameRequestId: newId(), lineRequestIds: {}, period: null, titled: false, added: [] });

export async function runSave(plan: SavePlan, start: SaveProgress, deps: SaveDeps): Promise<SaveResult> {
  const progress: SaveProgress = { ...start, lineRequestIds: { ...start.lineRequestIds }, added: [...start.added] };
  if (!progress.period && progress.sentFor && progress.sentFor !== saveTarget(plan)) throw new Error(SAVE_TARGET_CHANGED);
  progress.sentFor ??= saveTarget(plan);
  if (!progress.period && plan.draft) {
    const c = await deps.create(plan.draft, progress.acceptRequestId);
    progress.period = { id: c.id, revision: c.revision }; progress.titled = true;
  }
  if (!progress.period && plan.previewId) {
    const acc = await deps.accept(plan.previewId, progress.acceptRequestId);
    if (!acc.period) throw new Error("The list did not save. Try again.");
    progress.period = { id: acc.period.id, revision: acc.period.revision };
    const onList = new Set(acc.lines.map((l) => candidateKey(l.name)));
    progress.added.push(...plan.items.filter((i) => onList.has(i.key)).map((i) => i.key));
  }
  const period = progress.period;
  if (!period) throw new Error("The list did not save. Try again.");
  const failed: string[] = [];
  if (!progress.titled) {
    if (!plan.title) progress.titled = true;
    else try { progress.period = { id: period.id, revision: (await deps.rename(period.id, plan.title, period.revision, progress.renameRequestId)).revision }; progress.titled = true; }
    catch { failed.push("title"); }
  }
  let hung = false;
  for (const item of plan.items) {
    if (progress.added.includes(item.key)) continue;
    // Two tries without an answer: leave the rest for "Finish saving", so the sheet is not held for minutes.
    if (hung) { failed.push(item.name); continue; }
    const reqId = (progress.lineRequestIds[item.key] ??= deps.newId());
    let saved = false;
    for (let i = 0; i < 2 && !saved; i += 1) { try { await deps.addLine(period.id, item.name, reqId); saved = true; } catch (c) { hung = i === 1 && isDeadline(c); /* retry once */ } }
    if (saved) progress.added.push(item.key); else failed.push(item.name);
  }
  return failed.length ? { status: "partial", progress, failed } : { status: "done", progress };
}
