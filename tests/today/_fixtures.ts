import { fireEvent, screen, within } from "@testing-library/react";
import type { CachedRevision } from "@/lib/db/catalog-cache";
import type { Food } from "@/lib/foods";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { LoggedFood, Macros, ResolvedSlot, SlotId, Store, StoredDay } from "@/lib/types";
import { defaultSettings } from "@/lib/store";

export const ZERO_MACROS: Macros = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
export const OTHER_ACCOUNT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
export const CATALOG_REF = "cccccccc-3333-4333-8333-333333333333";
export const MINTED_REF = "dddddddd-0000-4000-8000-000000000001";
export const PORTION_ID = "aaaaaaaa-1111-4111-8111-111111111111";
export const PORTION_ITEM_ID = "bbbbbbbb-2222-4222-8222-222222222222";
export const PLAN_TARGET: Macros = { kcal: 620, protein: 45, carbs: 70, fat: 18 };
export const PLAN_SLOT: ResolvedSlot = {
  slot: "meal-2", label: "Meal 2", time: "12:30", meal: null, components: [], macros: ZERO_MACROS, eaten: false,
};

type Name = string | RegExp;
const scope = (root?: HTMLElement) => (root ? within(root) : screen);
export const btn = (name: Name, root?: HTMLElement) => scope(root).getByRole("button", { name }) as HTMLButtonElement;
export const btns = (name: Name, root?: HTMLElement) => scope(root).getAllByRole("button", { name }) as HTMLButtonElement[];
export const fbtn = (name: Name, root?: HTMLElement) => scope(root).findByRole("button", { name }) as Promise<HTMLButtonElement>;
export const fbtns = (name: Name, root?: HTMLElement) => scope(root).findAllByRole("button", { name }) as Promise<HTMLButtonElement[]>;
export const qbtn = (name: Name, root?: HTMLElement) => scope(root).queryByRole("button", { name });
export const click = (name: Name, root?: HTMLElement) => fireEvent.click(btn(name, root));
export const fclick = async (name: Name, root?: HTMLElement) => fireEvent.click(await fbtn(name, root));
export const box = (name: Name, root?: HTMLElement) => scope(root).getByRole("textbox", { name }) as HTMLInputElement;
export const txt = (t: Name, root?: HTMLElement) => scope(root).getByText(t);
export const ftxt = (t: Name, root?: HTMLElement) => scope(root).findByText(t);
export const qtxt = (t: Name, root?: HTMLElement) => scope(root).queryByText(t);
export const alertEl = () => screen.findByRole("alert");
export const list = (name: Name, root?: HTMLElement) => scope(root).getByRole("list", { name });
export const dlg = (name: Name) => screen.getByRole("dialog", { name });
export const typeAndClick = (label: Name, value: string, action: Name) => {
  fireEvent.change(box(label), { target: { value } });
  click(action);
};
export const fireFile = (selector: string, file: File) => {
  fireEvent.change(document.querySelector(selector) as HTMLInputElement, { target: { files: [file] } });
};

export const makeComposedMeal = (wish = "Egg and rice bowl", extra: Partial<ComposedMeal> = {}, foodKey?: string): ComposedMeal => ({
  wish, slot: "meal-2", flagged: [], fitsTarget: true, target: PLAN_TARGET,
  totals: { kcal: 615, protein: 46, carbs: 68, fat: 17 },
  items: [{
    name: "Eggs", grams: 150, foodRefId: "food-1", catalogFoodRevisionId: 12,
    kcalPer100g: 140, proteinPer100g: 12, carbsPer100g: 1, fatPer100g: 9,
    macros: { kcal: 210, protein: 18, carbs: 1.5, fat: 13.5 }, verdict: "allowed", ...(foodKey ? { foodKey } : {}),
  } as ComposedMeal["items"][number]],
  ...extra,
});
export const coachReply = (composed: ComposedMeal[] = [], content = "Here are some options.", threadId = "thread-1") => ({
  threadId, messages: content ? [{ id: "assistant-1", role: "assistant", content }] : [],
  composed, suggestions: [], actions: [], draft: null,
});
export const BREAD_REVISION = {
  revision_id: 910, catalog_food_id: 7, description: "Bread", brand: null, source: "fdc_branded", version_label: "v1",
  per_100g: { energy_kcal: 265, protein: 9, carbohydrate: 49, fat_total: 3.2 }, portions: [],
  cached_at: "2026-11-02T17:00:00.000Z",
} as unknown as CachedRevision;
export const makeFood = (id: string, role: Food["role"], perUnit: Food["perUnit"], extra: Partial<Food> = {}): Food => (
  { id, name: id, role, perUnit, unit: "oz", status: "eats", updatedAt: "2026-09-26", ...extra }
);
export const makeReadyStore = (
  foods: Food[], day?: [string, Partial<StoredDay>], macros: Macros = { kcal: 1800, protein: 120, carbs: 190, fat: 60 },
): Store => ({
  version: 1, firstOpenedAt: "2026-08-01T12:00:00.000Z",
  settings: {
    ...defaultSettings(), onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [], ruleReviewReady: true, mealsPerDay: 3,
    activeTargetProfile: { revision: 1, training: macros, rest: macros, pins: { trainingKcal: null, restKcal: null, proteinG: null } },
  } as Store["settings"],
  days: day ? { [day[0]]: { date: day[0], ...day[1] } } : {},
  foods: Object.fromEntries(foods.map((food) => [food.id, { ...food }])),
});

export const portionValue = (amount: number, unit: string) => (
  { amount, unit, basis: "per_100g", source: "fdc", source_version: "v1", revision_id: 71 }
);
export const portionSnapshot = (grams: number) => ({
  energy_kcal: portionValue(2 * grams, "kcal"), protein: portionValue(0.1 * grams, "g"),
  carbohydrate: portionValue(0.4 * grams, "g"), fat_total: portionValue(0.02 * grams, "g"),
});
export const portionItem = (grams: number, extra: object = {}) => ({
  id: PORTION_ITEM_ID, entry_id: PORTION_ID, seq: 1, food_ref_id: CATALOG_REF, grams, qty: 2, unit: "slice",
  portion_id: 5, food_revision_id: 71, was_edited: true, confidence: null, nutrition_partial: null,
  snapshot: portionSnapshot(grams), ...extra,
});
export const makePortionRow = (rev: number, grams: number, date: string, eatenAt: string, extra: object = {}) => ({
  id: PORTION_ID, rev, deleted_at: null, eaten_at: eatenAt, tz: "UTC", local_date: date, slot: "meal-2" as SlotId,
  method: "search", title: "My toast", note: "felt fine", media_ref: null, items: [portionItem(grams)], ...extra,
});
export const makePortionCard = (date: string, eatenAt: string, extra: object = {}): LoggedFood => ({
  id: PORTION_ID, foodId: "catalog:7", name: "My toast", slot: "meal-2", portionLabel: "2 × slice", qty: 2,
  grams: 100, macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 }, note: "felt fine", rev: 4, at: eatenAt,
  items: [{
    id: PORTION_ITEM_ID, seq: 1, food_ref_id: CATALOG_REF, grams: 100, qty: 2, unit: "slice",
    snapshot: portionSnapshot(100), foodId: "catalog:7", name: "Bread", portionLabel: "2 × slice",
    macros: { kcal: 200, protein: 10, carbs: 40, fat: 2 },
  }],
  ...extra,
} as unknown as LoggedFood);
export const todayIsoLocal = () => new Date().toLocaleDateString("en-CA");
export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  return { promise: new Promise<T>((res, rej) => { resolve = res; reject = rej; }), resolve, reject };
}
