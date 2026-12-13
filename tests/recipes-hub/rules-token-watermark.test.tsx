// @vitest-environment jsdom
/**
 * The newest rules token and the recipe surfaces (JA-014, second review). A verdict read before the
 * server's newest token, the first one a page sees included, is never shown as clear: the list, the
 * staged basket and the saved or placed confirmation read again, and go on when the recipe is clear
 * under the newest rules. An Avoid made on this phone holds whatever the server answers. Nothing is
 * written twice, and no button stays disabled.
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { RuleMark } from "@/lib/types";

const search = vi.hoisted(() => vi.fn());
const detail = vi.hoisted(() => vi.fn());
const plan = vi.hoisted(() => ({ preview: vi.fn(), accept: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ children, onNavigate, href }: {
    children: ReactNode; onNavigate?: (event: { preventDefault: () => void }) => void; href: string;
  }) => <a href={href} onClick={(e) => { e.preventDefault(); onNavigate?.(e); }}>{children}</a>,
}));
vi.mock("@/lib/recipe-catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-catalog-client")>()), searchCatalogRecipes: search,
  getCatalogRecipe: detail, getCatalogFavorite: vi.fn(async () => ({ favorite: false, revision: 0 })),
}));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: plan.preview, acceptRecipePlan: plan.accept }));
vi.mock("@/lib/recipe-access-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-access-client")>()),
  useRecipeAccess: () => ({ enabled: true, loading: false }),
}));
const seeded = vi.hoisted(() => ({ foods: {} as Record<string, Food> }));
vi.mock("@/lib/store", async (original) => {
  const actual = await original<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => ({ ...actual.defaultStore(), foods: seeded.foods }) };
});

import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";
import RecipePlanFlow from "@/components/RecipePlanFlow";
import { PutInMealPicker } from "@/components/recipes-hub/PutInMeal";
import Basket, { BasketLink } from "@/components/jados/Basket";
import { resetFlightsForTests } from "@/components/single-flight";
import { RECIPE_SELECTIONS_EVENT, noteRulesToken, resetFoodRulesMemoryForTests, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { MAX_RECIPE_RETRIES, phoneRulesKey, RECIPE_RETRY_MS, RULE_SIGNAL_DEBOUNCE_MS } from "@/lib/recipes/recipe-freshness";
import { RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";

const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const BLOCKED: RuleMark = { verdict: "blocked", reason: "Peanut sauce has peanut, which your rules exclude." };
const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
function recipe(name: string, ruleMark: RuleMark | null): RecipeCandidate {
  const line = (seq: number, food: string, required: boolean) => ({ seq, name: food, foodRefId: `ref-${seq}`,
    catalogFoodRevisionId: 1, quantity: 200, unit: "g", grams: 200, state: "raw" as const, required, purchaseGrams: 200,
    purchaseConversionStatus: "known" as const, allergenEvidence: {},
    nutrition: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) } });
  return {
    sourceKind: "shared", recipeId: `id-${name}`, revisionId: `rev-${name}`, publicationState: "published",
    withdrawalReason: null, name, cuisine: "Thai", dishTags: [], activeMinutes: 20, totalMinutes: 30,
    effort: "standard", servings: 2, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5,
    maxServingFraction: 2, ingredients: [line(1, "Noodles", true), line(2, "Basil", false)],
    steps: [{ seq: 1, text: "Boil the noodles." }],
    nutritionPerServing: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) },
    source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "o",
      sourceRevision: "1", kitchenTested: false },
    eligibility: { status: "eligible", reasons: [] }, ruleMark, ruleMarkRulesKey: phoneRulesKey(),
  } as RecipeCandidate;
}
const list = (...recipes: RecipeCandidate[]) => ({ count: recipes.length, limitations: [], recipes });
const marks = (root: ParentNode = document) => [...root.querySelectorAll("[data-rule-mark]")]
  .map((node) => node.getAttribute("data-rule-mark"));
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const token = (rulesVersion: number) => act(() => { noteRulesToken({ rulesVersion, evidenceVersion: 3 }, ACCOUNT); });
const carousel = () => screen.getByRole("region", { name: "Recipe catalog" });
const avoid = (name: string): Record<string, Food> => ({ x: { id: "x", name, role: "carb", unit: "g",
  perUnit: { protein: 0, carbs: 0, fat: 0 }, status: "avoid", updatedAt: "2026-10-05T00:00:00Z" } as Food });
const SLOTS = [{ slotId: "meal-3", label: "Meal 3", time: "18:00", planned: null, eaten: false }];

/** GET /api/recipes/plan: the saved selections as the server judges them now. */
const planRead = vi.fn<() => Promise<Response>>();
const saved = (row: Record<string, unknown>) => Response.json({ selections: [{ id: "s", ingredientSnapshot: [], ...row }],
  ruleFlags: [] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(Math, "random").mockReturnValue(1);
  unbindAccount(); markAccountReady(bindAccount(ACCOUNT));
  resetFoodRulesMemoryForTests();
  seeded.foods = {};
  search.mockReset(); detail.mockReset(); plan.preview.mockReset(); plan.accept.mockReset(); planRead.mockReset();
  planRead.mockImplementation(async () => saved({ ruleMark: null }));
  vi.stubGlobal("fetch", vi.fn((url: string) => (String(url).startsWith("/api/recipes/plan?") ? planRead()
    : Promise.resolve(new Response("", { status: 404 })))));
  resetFlightsForTests();
});
afterEach(() => {
  cleanup(); localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); unbindAccount();
});

describe("B1: the first token a page sees revokes what was read before it", () => {
  it("the recipe list goes to Checking and reads once more", async () => {
    search.mockResolvedValue(list(recipe("Satay", null)));
    render(<RecipeCarousel remaining={null} date="2026-10-05" />);
    await tick();
    expect(marks(carousel())).toEqual([]);
    search.mockResolvedValue(list(recipe("Satay", BLOCKED)));
    token(8);
    expect(marks(carousel())).toEqual(["unknown"]);
    expect(carousel().textContent).toContain(RECIPE_RECHECK);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    expect(search).toHaveBeenCalledTimes(2);
    expect(marks(carousel())).toEqual(["blocked"]);
  });

  async function basket() {
    const add = vi.fn(async () => {});
    render(<><BasketLink recipe={recipe("Satay", null)} /><Basket lines={[]} pantry={[]} add={add} /></>);
    fireEvent.click(screen.getByRole("link", { name: "Review basket" }));
    fireEvent.click(screen.getByRole("button", { name: "More servings" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Basil/ }));
    await tick();
    return add;
  }

  it("a staged basket reads its recipe again and keeps the servings and ticks when it is clear", async () => {
    const add = await basket();
    detail.mockImplementation(async () => recipe("Satay", null));
    token(8);
    // Nothing can be added while the recipe is checked again.
    expect(screen.queryByRole("button", { name: "Add 2 to list" })).toBeNull();
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    expect(detail).toHaveBeenCalledTimes(1);
    expect(detail.mock.calls[0][0]).toBe("id-Satay");
    expect(screen.getByText("2 servings")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add 2 to list" }));
    await tick();
    expect(add).toHaveBeenCalledWith(["Noodles · 200 g", "Basil · 200 g"]);
  });

  it("a staged basket whose recipe is blocked now says so and adds nothing", async () => {
    const add = await basket();
    detail.mockImplementation(async () => recipe("Satay", BLOCKED));
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    expect(screen.getByRole("alert").textContent).toContain("Your rules changed");
    expect(screen.queryByRole("button", { name: /to list/ })).toBeNull();
    expect(add).not.toHaveBeenCalled();
  });
});

describe("a staged basket while its list is saved or its recipe cannot be read", () => {
  async function staged(add: () => Promise<void>) {
    token(7);
    render(<><BasketLink recipe={recipe("Satay", null)} /><Basket lines={[]} pantry={[]} add={add} /></>);
    fireEvent.click(screen.getByRole("link", { name: "Review basket" }));
    await tick();
  }

  it("closes once the save lands, though the rules moved meanwhile: a second tap cannot add it twice", async () => {
    let land = () => {};
    const add = vi.fn(() => new Promise<void>((done) => { land = done; }));
    await staged(add);
    detail.mockImplementation(async () => recipe("Satay", null));
    fireEvent.click(screen.getByRole("button", { name: "Add 1 to list" }));
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    await act(async () => { land(); });
    expect(screen.queryByRole("button", { name: /to list/ })).toBeNull();
    expect(screen.queryByText("1 serving")).toBeNull();
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("a late block judged under an older token never stops a basket the newest answer clears", async () => {
    await staged(vi.fn(async () => {}));
    let land!: () => void;
    detail.mockImplementationOnce(() => new Promise((resolve) => { land = () => resolve(recipe("Satay", BLOCKED)); }))
      .mockImplementation(async () => recipe("Satay", null));
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    token(9);
    land();
    await tick(RULE_SIGNAL_DEBOUNCE_MS); await tick();
    expect(detail).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Add 1 to list" })).toBeTruthy();
  });

  it("a block goes when the rules move again and the newest answer is clear", async () => {
    await staged(vi.fn(async () => {}));
    detail.mockImplementation(async () => recipe("Satay", BLOCKED));
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    expect(screen.getByRole("alert").textContent).toContain("Your rules changed");
    detail.mockImplementation(async () => recipe("Satay", null));
    token(9);
    await tick(RULE_SIGNAL_DEBOUNCE_MS); await tick();
    expect(screen.getByRole("button", { name: "Add 1 to list" })).toBeTruthy();
  });

  it("says it is checking while the read fails, and comes back when one answers", async () => {
    await staged(vi.fn(async () => {}));
    detail.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    expect(screen.getByText(RECIPE_RECHECK)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /to list/ })).toBeNull();
    detail.mockImplementation(async () => recipe("Satay", null));
    await tick(RECIPE_RETRY_MS[0]);
    expect(screen.getByRole("button", { name: "Add 1 to list" })).toBeTruthy();
  });
});

describe("B4b: an Avoid made on this phone holds before it has synced", () => {
  it.each([
    ["in the Foods list", () => { seeded.foods = avoid("Noodles"); }],
    ["from an open recipe, with no Foods row", () => {
      localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: {
        "membership:noodles": { status: "avoid", note: null, rev: 1 } } }));
    }],
  ])("a clear catalog answer never shows over a mark %s", async (_, mark) => {
    search.mockImplementation(async () => list(recipe("Satay", null)));
    render(<RecipeCarousel remaining={null} date="2026-10-05" />);
    await tick();
    expect(marks(carousel())).toEqual([]);
    mark();
    act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: "Noodles" })); });
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    await tick();
    expect(search).toHaveBeenCalledTimes(2);
    // The server had not seen the mark: its clear is not shown.
    expect(marks(carousel())).toEqual(["blocked"]);
    expect(carousel().textContent).toContain("Noodles is on your Avoid list.");
  });

  it("a mark with no Foods row holds every database food its name means to the server", () => {
    localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: {
      "membership:salmon": { status: "avoid", note: null, rev: 1 } } }));
    const line = { name: "Pink fillet", foodDbId: "canned-salmon-pink" };
    expect(avoidedLine([line], localAvoids({}))).toBe("Pink fillet");
  });
});

const previewed = () => ({ previewId: "p", recipe: recipe("Satay", null), servingFraction: 1,
  ingredientSnapshot: [], nutritionSnapshot: { kcal: known(350), protein: known(12), carbs: known(70), fat: known(3) },
  gap: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, mealTarget: null, exactFitAvailable: true,
  approximateFitAvailable: true, evidenceIssues: [], authority: {}, ruleMark: null, ruleFlags: [] });

describe("W3: a saved or placed meal comes back from Checking with a read, never a second write", () => {

  async function savePlan() {
    render(<RecipePlanFlow recipe={recipe("Satay", null)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview portion" }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Add to plan" }));
    await tick();
  }
  async function place() {
    render(<PutInMealPicker recipe={recipe("Satay", null)} readSlots={() => SLOTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Put in Meal 3, today" }));
    await tick();
  }

  it.each([["the saved plan", savePlan], ["the placed meal", place]])("%s is read again", async (_, write) => {
    token(7);
    plan.preview.mockImplementation(async () => previewed());
    plan.accept.mockResolvedValue({ id: "s", ruleMark: null });
    await write();
    expect(marks()).toEqual([]);
    // The read answers blocked, then clear: each is what the person sees.
    planRead.mockImplementation(async () => saved({ ruleMark: BLOCKED }));
    token(8);
    expect(marks()).toEqual(["unknown"]);
    await tick(RULE_SIGNAL_DEBOUNCE_MS); await tick();
    expect(marks()).toEqual(["blocked"]);
    planRead.mockImplementation(async () => { throw new TypeError("Failed to fetch"); });
    token(9);
    await tick(RULE_SIGNAL_DEBOUNCE_MS); await tick();
    expect(marks()).toEqual(["unknown"]);
    planRead.mockImplementation(async () => saved({ ruleMark: null }));
    await tick(RECIPE_RETRY_MS[1]); await tick();
    expect(marks()).toEqual([]);
    expect(plan.accept).toHaveBeenCalledTimes(1);
  });
});

describe("an Avoid made from another recipe while Put in Meal sizes the portion", () => {
  const store = (name: string) => localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCOUNT]: {
    [`membership:${name}`]: { status: "avoid", note: null, rev: 1 } } }));
  const announce = (name: string) => act(() => { window.dispatchEvent(new CustomEvent("recipe-avoid-changed", { detail: name })); });

  it.each<[string, () => void]>([
    ["a near name of a line", () => { store("noodles"); announce("Noodles, cooked"); }],
    ["a near name whose mark could not be stored", () => announce("Noodles, cooked")],
    ["a mark this picker was not told about", () => store("noodles")],
  ])("%s stops the placing", async (_, mark) => {
    let finish!: () => void;
    plan.preview.mockImplementation(() => new Promise((resolve) => { finish = () => resolve(previewed()); }));
    plan.accept.mockResolvedValue({ id: "s", ruleMark: null });
    render(<PutInMealPicker recipe={recipe("Satay", null)} readSlots={() => SLOTS} />);
    fireEvent.click(screen.getByRole("button", { name: "Put in Meal 3, today" }));
    await tick();
    mark();
    finish();
    await tick();
    expect(plan.accept).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Your Avoid list changed.");
  });

  it("an Avoid on another food does not", async () => {
    plan.preview.mockImplementation(async () => previewed());
    plan.accept.mockResolvedValue({ id: "s", ruleMark: null });
    render(<PutInMealPicker recipe={recipe("Satay", null)} readSlots={() => SLOTS} />);
    store("noodle soup"); announce("Noodle soup");
    fireEvent.click(screen.getByRole("button", { name: "Put in Meal 3, today" }));
    await tick();
    expect(plan.accept).toHaveBeenCalledOnce();
  });
});

describe("a saved plan whose offline retries are used up", () => {
  const offline = async () => { throw new TypeError("Failed to fetch"); };
  const back = () => act(() => { window.dispatchEvent(new Event("online")); });
  const synced = () => act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
  beforeEach(async () => {
    token(7);
    plan.preview.mockImplementation(async () => previewed());
    plan.accept.mockResolvedValue({ id: "s", ruleMark: null });
    render(<RecipePlanFlow recipe={recipe("Satay", null)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview portion" }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Add to plan" }));
    await tick();
    planRead.mockClear();
    planRead.mockImplementation(offline);
    token(8);
    await tick(RULE_SIGNAL_DEBOUNCE_MS);
    for (let i = 0; i < 10; i += 1) await tick(RECIPE_RETRY_MS[1]);
    expect(planRead).toHaveBeenCalledTimes(1 + MAX_RECIPE_RETRIES);
  });

  it("stays on Checking and reads no more on a sync pass, then comes back once online", async () => {
    synced(); synced();
    await tick(RECIPE_RETRY_MS[1]);
    expect(planRead).toHaveBeenCalledTimes(1 + MAX_RECIPE_RETRIES);
    expect(marks()).toEqual(["unknown"]);
    planRead.mockImplementation(async () => saved({ ruleMark: null }));
    back();
    await tick();
    expect(marks()).toEqual([]);
    // Answered: the next reconnect asks nothing, and the plan was written once.
    back();
    await tick(RECIPE_RETRY_MS[1]);
    expect(planRead).toHaveBeenCalledTimes(2 + MAX_RECIPE_RETRIES);
    expect(plan.accept).toHaveBeenCalledOnce();
  });

  it("a reconnect whose reads still fail is bounded again", async () => {
    back();
    for (let i = 0; i < 10; i += 1) await tick(RECIPE_RETRY_MS[1]);
    expect(planRead).toHaveBeenCalledTimes(2 * (1 + MAX_RECIPE_RETRIES));
  });

  it("a reconnect while a retry is on the wire is not lost when that retry fails", async () => {
    let fail!: () => void;
    planRead.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new TypeError("Failed to fetch")); }));
    back();
    await tick();
    back();
    planRead.mockImplementation(async () => saved({ ruleMark: null }));
    fail();
    await tick(); await tick();
    expect(marks()).toEqual([]);
  });
});

describe("W5: changing the amount while a preview loads", () => {
  it("leaves the button usable, and the next preview is the one shown", async () => {
    plan.preview.mockImplementation(() => new Promise(() => {}));
    render(<RecipePlanFlow recipe={recipe("Satay", null)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview portion" }));
    await tick();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } });
    await tick();
    const button = screen.getByRole("button", { name: "Preview portion" });
    expect(button).toHaveProperty("disabled", false);
    fireEvent.click(button);
    await tick();
    expect(plan.preview).toHaveBeenCalledTimes(2);
  });
  it("does not unlock a plan that is being written: one write, and the amount stays", async () => {
    plan.preview.mockImplementation(async () => previewed());
    plan.accept.mockImplementation(() => new Promise(() => {}));
    render(<RecipePlanFlow recipe={recipe("Satay", null)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Preview portion" }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Add to plan" }));
    await tick();
    expect(screen.getByRole("spinbutton")).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } });
    for (const button of screen.getAllByRole("button", { name: /Preview portion|Add to plan|Saving/ })) {
      expect(button).toHaveProperty("disabled", true);
      fireEvent.click(button);
    }
    await tick();
    expect(plan.accept).toHaveBeenCalledOnce();
    expect(plan.preview).toHaveBeenCalledOnce();
  });
});

it("a saved plan elsewhere moves nothing on the list", async () => {
  token(7);
  search.mockResolvedValue(list(recipe("Satay", null)));
  render(<RecipeCarousel remaining={null} date="2026-10-05" />);
  await tick();
  act(() => { window.dispatchEvent(new Event(RECIPE_SELECTIONS_EVENT)); });
  token(7); token(6);
  await tick(RULE_SIGNAL_DEBOUNCE_MS);
  expect(search).toHaveBeenCalledTimes(1);
  expect(marks(carousel())).toEqual([]);
});
