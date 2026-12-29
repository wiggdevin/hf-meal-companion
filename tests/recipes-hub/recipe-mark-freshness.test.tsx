// @vitest-environment jsdom
/** Recipe cards/detail, rule marks UI, freshness after rule changes, JA-014 token watermarks, UI audit §12. */
import { Profiler, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { RuleMark } from "@/lib/types";
import type { SlotChoice } from "@/lib/recipes-hub/put-in-meal";
import { RecipeRulesUncheckedError } from "@/lib/recipes/rule-mark-wire";
import { ACCOUNT, ACCOUNT_2, alertText, avoidEvt, avoidFoodMap, BLOCKED, btn, btnIn, click, emit, flush, group,
  has, known, makeDeferred, makeIngredient, makeList, makePreview, makeRecipe, marks, ONE_SLOT, qBtn, re, region,
  setLocalAvoidRef, statusText, tap, tick, UNKNOWN } from "./_fixtures";

const m = vi.hoisted(() => ({ search: vi.fn(), detail: vi.fn(), preview: vi.fn(), accept: vi.fn(),
  setFoodMembership: vi.fn(), foods: {} as Record<string, Food>, slots: null as null | ((d: string) => SlotChoice[]),
  day: { eaten: { kcal: 600, protein: 40, carbs: 70, fat: 20 },
    targets: { kcal: 2000, protein: 150, carbs: 200, fat: 30 } as Record<string, number> | null } }));
vi.mock("next/link", () => ({ default: ({ children, onNavigate, href }: { children: ReactNode; href: string;
  onNavigate?: (e: { preventDefault: () => void }) => void }) =>
  <a href={href} onClick={(e) => { e.preventDefault(); onNavigate?.(e); }}>{children}</a> }));
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({ ...(await orig<typeof import("@/lib/recipe-catalog-client")>()),
  searchCatalogRecipes: m.search, getCatalogRecipe: m.detail, getCatalogFavorite: vi.fn(async () => ({ favorite: false, revision: 0 })) }));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: m.preview, acceptRecipePlan: m.accept }));
vi.mock("@/lib/foods/prefs-client", async (orig) => ({ ...(await orig<typeof import("@/lib/foods/prefs-client")>()),
  setFoodMembership: m.setFoodMembership }));
vi.mock("@/lib/recipes-hub/day-after", async (orig) => ({ ...(await orig<typeof import("@/lib/recipes-hub/day-after")>()),
  dayEaten: () => m.day }));
vi.mock("@/lib/recipe-access-client", async (orig) => ({ ...(await orig<typeof import("@/lib/recipe-access-client")>()),
  useRecipeAccess: () => ({ enabled: true, loading: false }) }));
vi.mock("@/lib/store", async (orig) => { const a = await orig<typeof import("@/lib/store")>();
  return { ...a, loadStore: () => ({ ...a.defaultStore(), foods: m.foods }) }; });
vi.mock("@/components/recipes-hub/PutInMeal", async (orig) => { const a = await orig<typeof import("@/components/recipes-hub/PutInMeal")>();
  return { ...a, readMealSlots: (d: string) => (m.slots ? m.slots(d) : a.readMealSlots(d)) }; });
import RecipeDetails from "@/components/RecipeDetails";
import RecipeResultCard from "@/components/RecipeResultCard";
import RecipeCarousel from "@/components/recipes-hub/RecipeCarousel";
import RecipeDiscovery from "@/components/RecipeDiscovery";
import RecipePlanFlow from "@/components/RecipePlanFlow";
import { PutInMealPicker } from "@/components/recipes-hub/PutInMeal";
import { readableDay } from "@/components/RecipeEatenConfirm";
import RecipeResultsBlock from "@/components/coach/blocks/recipe_results";
import Basket, { BasketLink } from "@/components/jados/Basket";
import { resetFlightsForTests } from "@/components/single-flight";
import { noteFoodRulesChanged, noteRulesToken, RECIPE_SELECTIONS_EVENT, resetFoodRulesMemoryForTests,
  SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { MAX_RECIPE_RETRIES, phoneRulesKey, RECIPE_RETRY_MS, RULE_SIGNAL_DEBOUNCE_MS,
  UNJUDGED_RECIPE_RULES, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { foodRulesKey, RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import { avoidedLine, localAvoids } from "@/lib/recipes/local-avoid";

const OLD = foodRulesKey({ dietPrefs: { flags: ["vegan"] } }), OFFLINE = () => { throw new TypeError("Failed to fetch"); };
const ROOM = { kcal: 600, protein: 50, carbs: 60, fat: 20 }, NO_ROOM = null;
const satay = (ruleMark?: RuleMark | null, key = phoneRulesKey(), name = "Satay") =>
  makeRecipe(name, { ...(ruleMark === undefined ? {} : { ruleMark }), ruleMarkRulesKey: key });
const basketSatay = (ruleMark: RuleMark | null) => makeRecipe("Satay", {
  ingredients: [makeIngredient(1, "Noodles", { foodRefId: "ref-1" }),
    makeIngredient(2, "Basil", { foodRefId: "ref-2", required: false })], ruleMark, ruleMarkRulesKey: phoneRulesKey() });
const lasagna = (name: string, kcal: number, over: Partial<RecipeCandidate> = {}) => makeRecipe(name, {
  cuisine: "Italian", totalMinutes: 35, servings: 4, steps: [{ seq: 2, text: "Layer and bake." }, { seq: 1, text: "Brown the beef." }],
  ingredients: [makeIngredient(2, "Basil", { quantity: 10, grams: 10, purchaseGrams: 10, required: false,
    nutrition: { kcal: known(2), protein: known(0), carbs: known(0), fat: known(0) } }),
  makeIngredient(1, "Beef", { quantity: 500, grams: 500, purchaseGrams: 500,
    nutrition: { kcal: known(1000), protein: known(100), carbs: known(0), fat: known(60) } })],
  nutritionPerServing: { kcal: known(kcal), protein: known(38), carbs: known(40), fat: known(20) },
  source: { author: "HF kitchen", sourceUrl: "https://example.org/r", rightsKind: "original", rightsRecord: "o",
    sourceRevision: "1", kitchenTested: false }, ...over });
const box = () => region("Recipe catalog");
const tok = (v: number) => act(() => { noteRulesToken({ rulesVersion: v, evidenceVersion: 3 }, ACCOUNT); });
const prevFlow = (mark: RuleMark | null = null) => makePreview(satay(null), { ruleMark: mark });
const placePrev = () => ({ previewId: "p", recipe: satay(null), servingFraction: 1, exactFitAvailable: true,
  approximateFitAvailable: true });
const planRead = vi.fn<() => Promise<Response>>();
const saved = (row: Record<string, unknown>) =>
  Response.json({ selections: [{ id: "s", ingredientSnapshot: [], ...row }], ruleFlags: [] });
const debounce = () => tick(RULE_SIGNAL_DEBOUNCE_MS);
const retry0 = () => tick(RECIPE_RETRY_MS[0]), retry1 = () => tick(RECIPE_RETRY_MS[1]);
const stubPlan = (prev: unknown, acc: unknown = { id: "s", ruleMark: null }) => {
  m.preview.mockImplementation(async () => prev); m.accept.mockResolvedValue(acc);
};
const mountBox = async (recipes = [satay(null)]) => {
  m.search.mockResolvedValue(makeList(...recipes)); render(<RecipeCarousel remaining={NO_ROOM} date="2026-10-05" />); await tick();
};
const previewPlan = async (add = false) => {
  render(<RecipePlanFlow recipe={satay(null)} onClose={vi.fn()} />); click("Preview portion"); await tick();
  if (add) { click("Add to plan"); await tick(); }
};
const placePicker = async () => {
  render(<PutInMealPicker recipe={satay(null)} readSlots={() => ONE_SLOT} />); click("Put in Meal 3, today"); await tick();
};
const submitSearch = (q: string) => {
  const f = screen.getByRole("searchbox", { name: "Recipe dish or ingredient" });
  fireEvent.change(f, { target: { value: q } }); fireEvent.submit(f.closest("form")!);
};
const resetMocks = () => {
  resetFlightsForTests(); unbindAccount(); bindAccount(ACCOUNT); resetFoodRulesMemoryForTests(); m.foods = {}; m.slots = null;
  m.search.mockReset(); m.detail.mockReset(); m.preview.mockReset(); m.accept.mockReset();
  m.setFoodMembership.mockReset().mockResolvedValue(undefined);
};
const fresh = (ready = false) => {
  cleanup(); resetMocks(); if (ready) markAccountReady(bindAccount(ACCOUNT));
};
const fakeTimers = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); vi.spyOn(Math, "random").mockReturnValue(1); resetMocks();
};

describe("recipe mark freshness (round 3)", () => {
  beforeEach(fakeTimers); afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
  it("keeps old-flag verdicts on Checking and retries at 30 s then 2 min", async () => {
    await mountBox([satay(null, OLD)]); expect([marks(box()), box().textContent]).toEqual([["unknown"], has(RECIPE_RECHECK)]);
    await tick(RECIPE_RETRY_MS[0] - 1); expect(m.search).toHaveBeenCalledTimes(1);
    await tick(1); expect([m.search.mock.calls.length, marks(box())]).toEqual([2, ["unknown"]]);
    m.search.mockResolvedValue(makeList(satay(BLOCKED))); await retry0(); expect(m.search).toHaveBeenCalledTimes(2);
    await tick(RECIPE_RETRY_MS[1] - RECIPE_RETRY_MS[0]); expect([m.search.mock.calls.length, marks(box())]).toEqual([3, ["blocked"]]);
    await tick(10 * RECIPE_RETRY_MS[1]); expect(m.search).toHaveBeenCalledTimes(3);
  });
  it("re-reads once after in-flight read settles, and drops older answers read before change", async () => {
    await mountBox(); expect(marks(box())).toEqual([]);
    const second = makeDeferred<ReturnType<typeof makeList>>(); m.search.mockImplementationOnce(() => second.promise);
    avoidEvt("Noodles"); expect(marks(box())).toEqual(["unknown"]); await debounce(); expect(m.search).toHaveBeenCalledTimes(2);
    avoidEvt("Lime"); await debounce(); expect(m.search).toHaveBeenCalledTimes(2);
    m.search.mockResolvedValueOnce(makeList(satay(BLOCKED))); await flush(() => second.resolve(makeList(satay(null))));
    expect(m.search).toHaveBeenCalledTimes(3); await tick(); expect(marks(box())).toEqual(["blocked"]);
    cleanup(); m.search.mockReset(); await mountBox();
    const inFlight = makeDeferred<ReturnType<typeof makeList>>(), last = makeDeferred<ReturnType<typeof makeList>>();
    m.search.mockImplementationOnce(() => inFlight.promise).mockImplementationOnce(() => last.promise);
    avoidEvt("Lime"); await debounce(); expect(m.search).toHaveBeenCalledTimes(2);
    act(() => { noteFoodRulesChanged(); }); await flush(() => inFlight.resolve(makeList(satay(null))));
    expect(marks(box())).toEqual(["unknown"]); await debounce(); expect(m.search).toHaveBeenCalledTimes(3);
    await flush(() => last.resolve(makeList(satay(null)))); expect(marks(box())).toEqual([]);
  });
  it("applies only newest overlapping search and lands newest re-read last regardless of order", async () => {
    const first = makeDeferred<ReturnType<typeof makeList>>(), second = makeDeferred<ReturnType<typeof makeList>>();
    const signals: AbortSignal[] = [];
    m.search.mockImplementationOnce((_q: unknown, s: AbortSignal) => { signals.push(s); return first.promise; })
      .mockImplementationOnce((_q: unknown, s: AbortSignal) => { signals.push(s); return second.promise; });
    render(<RecipeDiscovery />); submitSearch("satay"); submitSearch("rice"); expect(signals[0].aborted).toBe(true);
    await flush(() => second.resolve(makeList(satay(null, phoneRulesKey(), "Rice"))));
    await flush(() => first.resolve(makeList(satay(BLOCKED))));
    expect([Boolean(btn(/Rice/)), qBtn(/Satay/), marks()]).toEqual([true, null, []]);
    cleanup();
    const answers: { mark: RuleMark; done: ReturnType<typeof makeDeferred<ReturnType<typeof makeList>>>; settled: boolean }[] = [];
    m.search.mockReset().mockImplementation(() => {
      const entry = { mark: { verdict: "blocked" as const, reason: `Answer ${answers.length}.` },
        done: makeDeferred<ReturnType<typeof makeList>>(), settled: false };
      answers.push(entry); return entry.done.promise;
    });
    render(<RecipeDiscovery />); submitSearch("satay");
    await flush(() => { answers[0].settled = true; answers[0].done.resolve(makeList(satay(null))); });
    expect(marks()).toEqual([]); avoidEvt("Lime"); await tick(1_000); avoidEvt("Peanut"); await tick(1_000);
    for (let open = answers.filter((e) => !e.settled); open.length > 0; open = answers.filter((e) => !e.settled)) {
      for (const e of [...open].reverse()) await flush(() => { e.settled = true; e.done.resolve(makeList(satay(e.mark))); });
      await debounce();
    }
    expect([answers.length > 1, marks(), document.body.textContent]).toEqual([true, ["blocked"], has(answers.at(-1)!.mark.reason)]);
    for (const older of answers.slice(1, -1)) expect(document.body.textContent).not.toContain(older.mark.reason);
  });
  it("coalesces one Avoid edit into one read and says mark once on open carousel card", async () => {
    await mountBox(); expect(m.search).toHaveBeenCalledTimes(1); avoidEvt("Peanut"); await tick(200);
    act(() => { m.foods = avoidFoodMap("Peanut");
      window.dispatchEvent(new Event(SYNCED_EVENT)); window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await debounce(); await tick(); expect(m.search).toHaveBeenCalledTimes(2); emit(SYNCED_EVENT); await debounce();
    expect([m.search.mock.calls.length, marks(box())]).toEqual([2, []]);
    cleanup(); m.foods = {}; m.search.mockReset(); await mountBox([satay(BLOCKED)]);
    const closed = btnIn(box(), /Satay/, { expanded: false });
    expect(marks(closed.closest("[data-recipe-card]") as HTMLElement)).toEqual(["blocked"]);
    await act(async () => { click(closed); await vi.advanceTimersByTimeAsync(1000); });
    const open = box().querySelector("[data-recipe-card][data-open]") as HTMLElement;
    expect([marks(open), open.textContent?.split(BLOCKED.reason).length]).toEqual([["blocked"], 2]);
  });
  it("re-runs open preview once after rule change, marks saved/placed Checking without redoing", async () => {
    m.preview.mockResolvedValueOnce(prevFlow(BLOCKED)).mockResolvedValueOnce(prevFlow(null));
    m.accept.mockResolvedValue({ id: "s", ruleMark: BLOCKED });
    await previewPlan(); const portion = () => screen.getByLabelText("Portion preview"); expect(marks(portion())).toEqual(["blocked"]);
    act(() => { noteFoodRulesChanged(); noteFoodRulesChanged(); });
    expect([marks(portion()), portion().textContent]).toEqual([["unknown"], has(RECIPE_RECHECK)]);
    await debounce(); expect([m.preview.mock.calls.length, marks(portion())]).toEqual([2, []]);
    await flush(() => click("Add to plan")); expect(marks()).toEqual(["blocked"]);
    act(() => { noteFoodRulesChanged(); }); expect(marks()).toEqual(["unknown"]);
    await tick(10 * RECIPE_RETRY_MS[1]); expect([m.preview.mock.calls.length, m.accept.mock.calls.length]).toEqual([2, 1]);
    cleanup(); m.preview.mockReset(); m.accept.mockReset(); stubPlan(placePrev(), { id: "s", ruleMark: BLOCKED });
    await placePicker(); expect(marks()).toEqual(["blocked"]); avoidEvt("Lime"); expect(marks()).toEqual(["unknown"]);
    await tick(10 * RECIPE_RETRY_MS[1]); expect([m.preview.mock.calls.length, m.accept.mock.calls.length]).toEqual([1, 1]);
  });
  it("JA-014: token advances re-read list/preview and mark saved/placed Checking", async () => {
    await mountBox(); tok(7); tok(7); await debounce(); expect([marks(box()), m.search.mock.calls.length]).toEqual([[], 2]);
    tok(7); await debounce(); expect(m.search).toHaveBeenCalledTimes(2);
    m.search.mockResolvedValue(makeList(satay(BLOCKED))); tok(8); expect(marks(box())).toEqual(["unknown"]);
    await debounce(); expect([m.search.mock.calls.length, marks(box())]).toEqual([3, ["blocked"]]);
    cleanup(); resetFoodRulesMemoryForTests(); tok(7); stubPlan(prevFlow(null)); await previewPlan();
    const portion = () => screen.getByLabelText("Portion preview"); expect(marks(portion())).toEqual([]);
    tok(8); expect(marks(portion())).toEqual(["unknown"]); await debounce();
    expect([m.preview.mock.calls.length, marks(portion())]).toEqual([2, []]);
    await flush(() => click("Add to plan")); expect(marks()).toEqual([]); tok(9); expect(marks()).toEqual(["unknown"]);
    cleanup(); resetFoodRulesMemoryForTests(); m.preview.mockReset(); m.accept.mockReset(); tok(7); stubPlan(placePrev());
    await placePicker(); expect(marks()).toEqual([]); tok(8); expect(marks()).toEqual(["unknown"]);
    await debounce(); expect(m.accept).toHaveBeenCalledTimes(1);
  });
  it("coach recipe block retries transient/initial failures and stops timers on unbind", async () => {
    const stored = [satay(null), satay(null, phoneRulesKey(), "Rice")];
    const byId = (id: string) => stored.find((item) => item.recipeId === id)!;
    const cards = () => screen.queryAllByRole("button", { expanded: false }).filter((b) => /Satay|Rice/.test(b.textContent ?? ""));
    m.detail.mockImplementation(async (id: string) => byId(id));
    render(<RecipeResultsBlock blockId="b" recipes={stored} />); await tick(); await tick(); expect(cards()).toHaveLength(2);
    m.detail.mockImplementation(async (id: string) => { if (id === "id-Rice") OFFLINE(); return byId(id); });
    act(() => { noteFoodRulesChanged(); }); await debounce(); await tick();
    expect([cards().length, marks()]).toEqual([2, ["unknown", "unknown"]]);
    expect(document.body.textContent).not.toContain("could not be confirmed");
    m.detail.mockImplementation(async (id: string) => byId(id)); await retry0(); await tick();
    expect([cards().length, marks()]).toEqual([2, []]); cleanup();
    m.detail.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<RecipeResultsBlock blockId="b" recipes={stored} />); await tick(); await tick();
    expect(statusText()).toContain("Checking current recipe access");
    expect(document.body.textContent).not.toContain("Saved recipe details are unavailable");
    m.detail.mockImplementation(async (id: string) => byId(id)); await retry0(); await tick(); expect(cards()).toHaveLength(2);
    cleanup(); m.detail.mockImplementation(async (id: string) => ({ ...byId(id), ruleMarkRulesKey: OLD }));
    render(<RecipeResultsBlock blockId="b" recipes={stored} />); await tick(); await tick();
    const calls = m.detail.mock.calls.length; act(() => { unbindAccount(); }); await tick(10 * RECIPE_RETRY_MS[1]);
    expect(m.detail.mock.calls.length).toBe(calls);
  });
  it("prevents render/read/retry loops across reader identity, ready mount, and retries", async () => {
    const { result, rerender } = renderHook(() => useRecipeReader<number>({ apply: () => {}, judged: () => true }));
    const first = result.current.reader; rerender(); rerender();
    expect([result.current.reader, result.current.reader.read, result.current.reader.clear]).toEqual([first, first.read, first.clear]);
    markAccountReady(bindAccount(ACCOUNT)); m.search.mockResolvedValue(makeList(satay(null))); let commits = 0;
    render(<Profiler id="carousel" onRender={() => { commits += 1; if (commits > 100) throw new Error("render loop"); }}>
      <RecipeCarousel remaining={NO_ROOM} date="2026-10-05" /></Profiler>);
    await tick(); await tick(); expect([commits < 20, m.search.mock.calls.length, Boolean(box())]).toEqual([true, 1, true]);
    cleanup(); m.search.mockReset(); await mountBox([satay(null, OLD)]); for (let min = 0; min < 120; min += 1) await tick(60_000);
    expect([m.search.mock.calls.length, vi.getTimerCount(), marks(box())]).toEqual([1 + MAX_RECIPE_RETRIES, 0, ["unknown"]]);
    m.search.mockResolvedValue(makeList(satay(null))); avoidEvt("Lime"); await debounce();
    expect([m.search.mock.calls.length, marks(box())]).toEqual([2 + MAX_RECIPE_RETRIES, []]);
  });
});
describe("rules token watermark (JA-014, second review)", () => {
  beforeEach(() => {
    fakeTimers(); markAccountReady(bindAccount(ACCOUNT)); planRead.mockReset().mockImplementation(async () => saved({ ruleMark: null }));
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      String(url).startsWith("/api/recipes/plan?") ? planRead() : Promise.resolve(new Response("", { status: 404 }))));
  });
  afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); unbindAccount(); });
  const detailReturns = (mark: RuleMark | null) => m.detail.mockImplementation(async () => basketSatay(mark));
  const planReturns = (mark: RuleMark | null) => planRead.mockImplementation(async () => saved({ ruleMark: mark }));
  const openBasket = async (add: () => Promise<void> = vi.fn(async () => {}), withTicks = false, initialToken?: number) => {
    if (initialToken) tok(initialToken);
    render(<><BasketLink recipe={basketSatay(null)} /><Basket lines={[]} pantry={[]} add={add} /></>);
    fireEvent.click(screen.getByRole("link", { name: "Review basket" }));
    if (withTicks) { click("More servings"); fireEvent.click(screen.getByRole("checkbox", { name: /Basil/ })); }
    await tick(); return add;
  };
  it("B1: revokes list on first token and rechecks staged basket keeping servings/ticks or blocking", async () => {
    await mountBox(); expect(marks(box())).toEqual([]); m.search.mockResolvedValue(makeList(satay(BLOCKED))); tok(8);
    expect([marks(box()), box().textContent]).toEqual([["unknown"], has(RECIPE_RECHECK)]);
    await debounce(); expect([m.search.mock.calls.length, marks(box())]).toEqual([2, ["blocked"]]);
    fresh(true); const add = await openBasket(vi.fn(async () => {}), true); detailReturns(null); tok(8);
    expect(qBtn("Add 2 to list")).toBeNull(); await debounce();
    expect([m.detail.mock.calls.length, m.detail.mock.calls[0][0], Boolean(screen.getByText("2 servings"))])
      .toEqual([1, "id-Satay", true]);
    click("Add 2 to list"); await tick(); expect(add).toHaveBeenCalledWith(["Noodles · 200 g", "Basil · 200 g"]);
    fresh(true); const add2 = vi.fn(async () => {}); await openBasket(add2, true); detailReturns(BLOCKED); tok(8);
    await debounce(); expect([alertText(), qBtn(/to list/), add2.mock.calls.length]).toEqual([has("Your rules changed"), null, 0]);
  });
  it("staged basket closes on save despite token move, ignores late block, clears and retries", async () => {
    let land = () => {}; const add = vi.fn(() => new Promise<void>((done) => { land = done; }));
    await openBasket(add, false, 7); detailReturns(null); click("Add 1 to list"); tok(8);
    await debounce(); await act(async () => { land(); });
    expect([qBtn(/to list/), screen.queryByText("1 serving"), add.mock.calls.length]).toEqual([null, null, 1]);
    fresh(true); await openBasket(undefined, false, 7); let late!: () => void;
    m.detail.mockImplementationOnce(() => new Promise((r) => { late = () => r(basketSatay(BLOCKED)); }))
      .mockImplementation(async () => basketSatay(null));
    tok(8); await debounce(); tok(9); late(); await debounce(); await tick();
    expect([m.detail.mock.calls.length, Boolean(btn("Add 1 to list"))]).toEqual([2, true]);
    fresh(true); await openBasket(undefined, false, 7); detailReturns(BLOCKED); tok(8); await debounce();
    expect(alertText()).toContain("Your rules changed"); detailReturns(null); tok(9); await debounce(); await tick();
    expect(btn("Add 1 to list")).toBeTruthy();
    fresh(true); await openBasket(undefined, false, 7); m.detail.mockImplementation(async () => OFFLINE());
    tok(8); await debounce(); expect([Boolean(screen.getByText(RECIPE_RECHECK)), qBtn(/to list/)]).toEqual([true, null]);
    detailReturns(null); await retry0(); expect(btn("Add 1 to list")).toBeTruthy();
  });
  it.each<[string, () => void]>([["in Foods list", () => { m.foods = avoidFoodMap("Noodles"); }],
    ["from open recipe with no Foods row", () => setLocalAvoidRef(ACCOUNT, "noodles")]])(
    "B4b: clear catalog answer never overrides local avoid %s", async (_, mark) => {
      m.search.mockImplementation(async () => makeList(satay(null)));
      render(<RecipeCarousel remaining={NO_ROOM} date="2026-10-05" />); await tick(); expect(marks(box())).toEqual([]);
      mark(); avoidEvt("Noodles"); await debounce(); await tick();
      expect([m.search.mock.calls.length, marks(box()), box().textContent])
        .toEqual([2, ["blocked"], has("Noodles is on your Avoid list.")]);
    });
  it("B4b: ref-less avoid holds matching database foods; saved plan elsewhere leaves list alone", async () => {
    setLocalAvoidRef(ACCOUNT, "salmon");
    expect(avoidedLine([{ name: "Pink fillet", foodDbId: "canned-salmon-pink" }], localAvoids({}))).toBe("Pink fillet");
    tok(7); await mountBox(); emit(RECIPE_SELECTIONS_EVENT); tok(7); tok(6); await debounce();
    expect([m.search.mock.calls.length, marks(box())]).toEqual([1, []]);
  });
  it.each([["the saved plan", () => previewPlan(true)], ["the placed meal", placePicker]])(
    "%s shows a block read back without the diet flags", async (_, w) => {
      tok(7); stubPlan(prevFlow()); await w();
      planRead.mockImplementation(async () => Response.json({ selections: [{ id: "s", ingredientSnapshot: [], ruleMark: BLOCKED }] }));
      tok(8); await debounce(); await tick(); expect(marks()).toEqual(["blocked"]);
    });
  it("a staged basket refuses on a block the server sent without judging the diet choices", async () => {
    await openBasket(undefined, false, 7);
    m.detail.mockImplementation(async () => ({ ...basketSatay(BLOCKED), ruleMarkRulesKey: UNJUDGED_RECIPE_RULES }));
    tok(8); await debounce(); expect([alertText(), qBtn(/to list/)]).toEqual([has("Your rules changed"), null]);
  });
  it.each([["the saved plan", () => previewPlan(true)], ["the placed meal", placePicker]])("W3: %s is read again", async (_, w) => {
    tok(7); stubPlan(prevFlow()); await w(); expect(marks()).toEqual([]);
    planReturns(BLOCKED); tok(8); expect(marks()).toEqual(["unknown"]);
    await debounce(); await tick(); expect(marks()).toEqual(["blocked"]);
    planRead.mockImplementation(async () => OFFLINE()); tok(9); await debounce(); await tick(); expect(marks()).toEqual(["unknown"]);
    planReturns(null); await retry1(); await tick(); expect([marks(), m.accept.mock.calls.length]).toEqual([[], 1]);
  });
  it.each<[string, () => void]>([
    ["a near name of a line", () => { setLocalAvoidRef(ACCOUNT, "noodles"); avoidEvt("Noodles, cooked"); }],
    ["a near name whose mark could not be stored", () => avoidEvt("Noodles, cooked")],
    ["a mark this picker was not told about", () => setLocalAvoidRef(ACCOUNT, "noodles")],
  ])("Avoid while sizing: %s stops the placing", async (_, mark) => {
    let finish!: () => void; m.preview.mockImplementation(() => new Promise((r) => { finish = () => r(prevFlow()); }));
    m.accept.mockResolvedValue({ id: "s", ruleMark: null }); await placePicker(); mark(); finish(); await tick();
    expect([m.accept.mock.calls.length, document.body.textContent]).toEqual([0, has("Your Avoid list changed.")]);
  });
  it("Avoid while sizing ignores unrelated food; W5 keeps preview usable and write locked", async () => {
    stubPlan(prevFlow()); render(<PutInMealPicker recipe={satay(null)} readSlots={() => ONE_SLOT} />);
    setLocalAvoidRef(ACCOUNT, "noodle soup"); avoidEvt("Noodle soup"); click("Put in Meal 3, today"); await tick();
    expect(m.accept).toHaveBeenCalledOnce(); cleanup(); m.preview.mockReset(); m.accept.mockReset();
    m.preview.mockImplementation(() => new Promise(() => {})); await previewPlan();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } }); await tick();
    expect(btn("Preview portion").disabled).toBe(false); click("Preview portion"); await tick();
    expect(m.preview).toHaveBeenCalledTimes(2); cleanup(); m.preview.mockReset(); m.accept.mockReset();
    m.preview.mockImplementation(async () => prevFlow()); m.accept.mockImplementation(() => new Promise(() => {}));
    await previewPlan(true); expect(screen.getByRole("spinbutton")).toHaveProperty("disabled", true);
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "2" } });
    for (const button of screen.getAllByRole("button", { name: /Preview portion|Add to plan|Saving/ })) {
      expect(button).toHaveProperty("disabled", true); click(button);
    }
    await tick(); expect([m.accept.mock.calls.length, m.preview.mock.calls.length]).toEqual([1, 1]);
  });
  it("a saved plan whose offline retries are used up handles syncs, reconnects, and queued retries", async () => {
    const exhaust = async () => {
      fresh(true); tok(7); stubPlan(prevFlow()); await previewPlan(true);
      planRead.mockClear().mockImplementation(async () => OFFLINE()); tok(8); await debounce();
      for (let i = 0; i < 10; i += 1) await retry1(); expect(planRead).toHaveBeenCalledTimes(1 + MAX_RECIPE_RETRIES);
    };
    await exhaust(); emit(SYNCED_EVENT); emit(SYNCED_EVENT); await retry1();
    expect([planRead.mock.calls.length, marks()]).toEqual([1 + MAX_RECIPE_RETRIES, ["unknown"]]);
    planReturns(null); emit("online"); await tick(); expect(marks()).toEqual([]); emit("online"); await retry1();
    expect([planRead.mock.calls.length, m.accept.mock.calls.length]).toEqual([2 + MAX_RECIPE_RETRIES, 1]);
    await exhaust(); emit("online"); for (let i = 0; i < 10; i += 1) await retry1();
    expect(planRead).toHaveBeenCalledTimes(2 * (1 + MAX_RECIPE_RETRIES));
    await exhaust(); let fail!: () => void;
    planRead.mockImplementationOnce(() => new Promise((_, rej) => { fail = () => rej(new TypeError("Failed to fetch")); }));
    emit("online"); await tick(); emit("online"); planReturns(null); fail(); await tick(); await tick();
    expect(marks()).toEqual([]);
  });
});
describe("recipe cards, detail, rule marks UI, and UI audit §12", () => {
  beforeEach(() => { resetMocks(); m.search.mockResolvedValue(makeList(lasagna("Beef lasagna", 520), lasagna("Steak", 760))); });
  afterEach(() => { cleanup(); m.slots = null; });
  const openBox = async (rem: typeof ROOM | null = NO_ROOM) => {
    render(<RecipeCarousel remaining={rem} date="2026-10-03" />); return screen.findByRole("region", { name: "Recipe catalog" });
  };
  it("shows price only when sent, renders ivory cards with fit tags, expands and returns focus", async () => {
    m.search.mockResolvedValueOnce(makeList(lasagna("Beef lasagna", 520, { cost: { status: "priced", perServing: 2.5,
      wholePackages: 12, pricedIngredients: 2, requiredIngredients: 2, currency: "USD" } }), lasagna("Steak", 760)));
    const first = await openBox(ROOM), costs = within(first).getAllByTestId("recipe-cost");
    expect([costs.length, costs[0].textContent]).toEqual([1, has("$2.50 per serving")]);
    const [fits, over] = within(first).getAllByRole("button", { expanded: false })
      .map((b) => b.closest("[data-recipe-card]") as HTMLElement);
    const kcal = fits.querySelector(".kcal")!, fit = fits.querySelector('[data-fit="fits"]')!;
    const overTag = over.querySelector('[data-fit="over"]')!;
    expect([fits.closest(".meal-detail-tray"), fits.querySelector("[data-suggestion-photo]")?.getAttribute("style"),
      kcal.textContent, kcal.className, fits.querySelector(".macro-ink-protein")?.textContent])
      .toEqual([null, has("border-radius: 16px"), "520", re(/\bfont-semibold\b/), "38g"]);
    for (const cls of [/\bbg-surface\b/, /\bborder-hairline\b/, /\bshell\b/]) expect(fits.className).toMatch(cls);
    expect([fit.textContent, fit.className, overTag.textContent, overTag.className])
      .toEqual(["Fits today", re(/bg-sage-wash.*text-sage-ink/), "~160 kcal over", re(/bg-yellow-wash.*text-yellow-ink/)]);
    cleanup(); const c = await openBox(); click(within(c).getAllByRole("button", { expanded: false })[0]);
    const open = within(c).getByRole("group", { name: "Beef lasagna" });
    expect([open.closest("li")?.className, document.activeElement]).toEqual([re(/\bw-full\b/), open]);
    expect(await within(open).findByRole("button", { name: "Put it in a meal" })).toBeTruthy();
    expect([btnIn(open, "Adjust portion"), within(open).getByRole("region", { name: "Ingredients" })]).toHaveLength(2);
    click(btnIn(open, "Close Beef lasagna"));
    await waitFor(() => expect(within(c).queryByRole("group", { name: "Beef lasagna" })).toBeNull());
    const card = within(c).getAllByRole("button", { expanded: false })[0]; expect(document.activeElement).toBe(card);
    click(card); fireEvent.keyDown(await within(c).findByRole("button", { name: "Adjust portion" }), { key: "Escape" });
    await waitFor(() => expect(within(c).queryByRole("group", { name: "Beef lasagna" })).toBeNull());
    expect(document.activeElement).toBe(within(c).getAllByRole("button", { expanded: false })[0]);
  });
  it("lets the new account's carousel paint even though the old account's fetch resolves last", async () => {
    const pending = makeDeferred<ReturnType<typeof makeList>>(); m.search.mockReturnValueOnce(pending.promise);
    render(<RecipeCarousel remaining={NO_ROOM} date="2026-10-03" />);
    await waitFor(() => expect(m.search).toHaveBeenCalledTimes(1));
    m.search.mockResolvedValueOnce(makeList(lasagna("Chicken soup", 300))); markAccountReady(bindAccount(ACCOUNT_2));
    await screen.findByText("Chicken soup"); await waitFor(() => pending.resolve(makeList(lasagna("Old account's dish", 100))));
    expect([screen.getByText("Chicken soup"), screen.queryByText("Old account's dish"),
      screen.queryByText("Account changed. Close and reopen.")]).toEqual([expect.anything(), null, null]);
  });
  it("detail shows hero, serif title, facets, macro strip, day-after switch, and missing-targets share", async () => {
    const { container } = render(<RecipeDetails recipe={lasagna("Beef lasagna", 520)} date="2026-10-03" />);
    const hero = container.querySelector("header img")!, panel = region("Nutrition");
    const facets = within(screen.getByRole("list", { name: "At a glance" })).getAllByRole("listitem");
    const cell = (k: string) => panel.querySelector(`[data-macro="${k}"]`)!;
    expect([hero.getAttribute("src"), hero.className, screen.getByRole("heading", { name: "Beef lasagna" }).className,
      container.querySelector("header .kcal")?.textContent])
      .toEqual([has("pasta"), re(/\brounded-2xl\b/), re(/font-display.*text-heading\b/), "520"]);
    expect([facets.map((f) => f.querySelector('span[aria-hidden="true"]')?.textContent),
      facets.map((f) => f.getAttribute("data-facet"))]).toEqual([["Italian", "35 min", "Serves 4"], ["cuisine", "time", "servings"]]);
    expect([cell("kcal"), cell("protein").querySelector(".macro-ink-protein")?.textContent,
      cell("carbs").querySelector(".macro-ink-carbs")?.textContent, cell("fat").querySelector(".macro-ink-fat")?.textContent,
      Boolean(cell("protein").querySelector(".macro-protein.bg-current")), panel.textContent?.includes("≈")])
      .toEqual([null, "38g", "40g", "20g", true, false]);
    for (const s of ["25% of day", "Protein: 38 grams, 25% of your day"]) expect(cell("protein").textContent).toContain(s);
    click(within(panel).getByRole("tab", { name: "Your day" }));
    expect([Boolean(within(panel).getByRole("tab", { name: "Your day", selected: true })), panel.textContent])
      .toEqual([true, has("1,120 of 2,000 calories today after this serving")]);
    await waitFor(() => expect(cell("protein").textContent).toContain("72g left"));
    expect(cell("fat").textContent).toContain("10g over"); click(within(panel).getByRole("tab", { name: "Per serving" }));
    await waitFor(() => expect(cell("protein").textContent).toContain("25% of day"));
    cleanup(); const savedTargets = m.day.targets; m.day.targets = null;
    try {
      render(<RecipeDetails recipe={lasagna("Beef lasagna", 520)} />);
      expect([within(region("Nutrition")).queryByRole("tab"),
        region("Nutrition").querySelector('[data-macro="protein"]')?.textContent]).toEqual([null, has("31% of kcal")]);
    } finally { m.day.targets = savedTargets; }
  });
  it("result card orders sections, nests Adjust portion, shows ingredient Avoid overflow and step footer", async () => {
    const view = render(<RecipeResultCard recipe={lasagna("Beef lasagna", 520)} expanded onExpandedChange={() => {}}
      actions={{ onFit: vi.fn(), fitPanel: () => <section aria-label="Portion panel" /> }} />);
    expect(within(group("Beef lasagna actions")).getByRole("region", { name: "Portion panel" })).toBeTruthy();
    view.rerender(<RecipeResultCard recipe={lasagna("Beef lasagna", 520)} expanded onExpandedChange={() => {}}
      actions={{ onFavorite: vi.fn(), onFit: vi.fn() }} placement={{ initialDate: "2026-10-03" }} />);
    const order = [screen.getByRole("list", { name: "At a glance" }), region("Nutrition"), group("Beef lasagna actions"),
      region("Ingredients"), region("Method"), screen.getByRole("contentinfo", { name: "About this recipe" })];
    for (let i = 1; i < order.length; i += 1)
      expect(Boolean(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    for (const name of ["Put it in a meal", "Save recipe", "Adjust portion"]) expect(btnIn(group("Beef lasagna actions"), name));
    expect(screen.getByRole("button", { name: /Beef lasagna/, expanded: true })).toBeTruthy();
    cleanup(); const changed = vi.fn(); window.addEventListener("recipe-avoid-changed", changed);
    render(<RecipeDetails recipe={lasagna("Beef lasagna", 520, { nutritionPerServing: {
      kcal: { value: 520, status: "estimated", sourceRevisionId: null }, protein: known(38), carbs: known(40), fat: known(20) } })} />);
    const list = region("Ingredients"), boxes = within(list).getAllByRole("checkbox");
    expect([boxes.map((b) => b.closest("label")?.textContent), list.querySelector('[data-ingredient="Beef"]')?.textContent,
      qBtn("Avoid Beef")]).toEqual([["Beef", "Basiloptional"], has("500 g"), null]);
    click(boxes[0]); expect((boxes[0] as HTMLInputElement).checked).toBe(true);
    click("More for Beef"); expect(btn("More for Beef").getAttribute("aria-expanded")).toBe("true"); await tap("Avoid Beef");
    expect(m.setFoodMembership).toHaveBeenCalledWith("Beef", "avoid", expect.objectContaining({ acknowledge: true }));
    expect([statusText(), changed.mock.calls.length]).toEqual([has("Beef added to your Avoid rules."), 1]);
    window.removeEventListener("recipe-avoid-changed", changed);
    const steps = within(region("Method")).getAllByRole("listitem");
    const footer = screen.getByRole("contentinfo", { name: "About this recipe" });
    expect([steps.map((s) => s.textContent), steps.map((s) => s.getAttribute("data-step-tone")),
      steps.every((s) => s.classList.contains("step-card"))])
      .toEqual([["1Step 1. Brown the beef.", "2Step 2. Layer and bake."], ["0", "1"], true]);
    expect(footer.className).toMatch(/text-tiny.*text-muted|text-muted.*text-tiny/);
    for (const text of ["Nutrition is estimated.", "Kitchen test not recorded."]) expect(footer.textContent).toContain(text);
    expect(within(footer).getByRole("link", { name: "View source" })).toBeTruthy();
  });
  it("tags blocked/unknown/clear marks on cards, details, carousel and aria-describedby", async () => {
    const view = render(<RecipeResultCard recipe={satay(BLOCKED)} expanded={false}
      onExpandedChange={vi.fn()} actions={{ onFit: vi.fn(), onFavorite: vi.fn() }} />);
    const header = screen.getByRole("button", { expanded: false });
    expect([within(header).getByText("Off your rules").closest("[data-rule-mark]")?.getAttribute("data-rule-mark"),
      header.textContent]).toEqual(["blocked", has(BLOCKED.reason)]);
    view.rerender(<RecipeResultCard recipe={satay(BLOCKED)} expanded
      onExpandedChange={vi.fn()} actions={{ onFit: vi.fn(), onFavorite: vi.fn() }} />);
    expect([marks(), document.querySelector("[data-recipe-details] [data-rule-mark]")?.textContent, btn("Adjust portion").disabled])
      .toEqual([["blocked"], has(BLOCKED.reason), false]);
    cleanup(); render(<RecipeResultCard recipe={satay(UNKNOWN)} expanded={false} onExpandedChange={vi.fn()} />);
    expect(screen.getByText("Check").closest("[data-rule-mark]")?.getAttribute("data-rule-mark")).toBe("unknown");
    for (const mark of [null, undefined]) {
      cleanup(); render(<RecipeResultCard recipe={satay(mark)} expanded={false} onExpandedChange={vi.fn()} />);
      expect(marks()).toEqual([]);
    }
    cleanup(); render(<RecipeDetails recipe={satay(UNKNOWN)} />);
    const line = document.querySelector("[data-recipe-details] header [data-rule-mark]");
    expect([line?.getAttribute("data-rule-mark"), line?.textContent]).toEqual(["unknown", has("Check")]);
    expect(line?.textContent).toContain(UNKNOWN.reason);
    cleanup(); m.search.mockResolvedValue(makeList(satay(BLOCKED), satay(UNKNOWN, phoneRulesKey(), "Pad see ew"),
      satay(null, phoneRulesKey(), "Rice")));
    const c = await openBox(ROOM);
    const cards = within(c).getAllByRole("button", { expanded: false }).map((b) => b.closest("[data-recipe-card]") as HTMLElement);
    expect([cards.map((el) => marks(el)), Boolean(cards[0].querySelector("[data-fit]"))]).toEqual([[["blocked"], ["unknown"], []], true]);
    cleanup(); m.search.mockResolvedValue(makeList(satay(BLOCKED), satay(null, phoneRulesKey(), "Rice")));
    const c2 = await openBox(); const s = btnIn(c2, /Satay/, { expanded: false });
    expect(s.getAttribute("aria-describedby")).toBeTruthy();
    expect(btnIn(c2, /Satay/, { expanded: false, description: `Off your rules: ${BLOCKED.reason}` })).toBe(s);
    expect(btnIn(c2, /Rice/, { expanded: false }).getAttribute("aria-describedby")).not.toBe(s.getAttribute("aria-describedby"));
  });
  it.each<[string, RuleMark, { status: "blocked" | "unknown"; reasons: { code: string; message: string; ingredientSeq?: number }[] },
    string[], boolean]>([["once when eligibility alert already states it", BLOCKED,
    { status: "blocked", reasons: [{ code: "policy_block", message: BLOCKED.reason, ingredientSeq: 1 }] }, [], true],
  ["with mark line when alert says something else", UNKNOWN,
    { status: "unknown", reasons: [{ code: "incomplete_recipe", message: "A step is missing." }] }, ["unknown"], false]])(
    "says a reason %s", (_, mark, eligibility, expectedMarks, checkAlert) => {
      render(<RecipeResultCard recipe={{ ...satay(mark), eligibility }} expanded onExpandedChange={vi.fn()} />);
      expect([document.body.textContent?.split(mark.reason).length, marks()]).toEqual([2, expectedMarks]);
      if (checkAlert) expect(alertText()).toContain(mark.reason);
    },
  );
  it("shows preview/accepted marks and 422 unchecked quiet notices in Adjust portion and Put in Meal", async () => {
    for (const [pm, am, pms, ams] of [[BLOCKED, UNKNOWN, ["blocked"], ["unknown"]], [null, null, [], []]] as const) {
      cleanup(); stubPlan(prevFlow(pm), { id: "s", ruleMark: am });
      render(<RecipePlanFlow recipe={satay()} onClose={vi.fn()} />); await tap("Preview portion");
      const portion = screen.getByLabelText("Portion preview"), add = btnIn(portion, "Add to plan");
      expect([marks(portion), add.disabled]).toEqual([pms, false]); await tap(add);
      if (am) expect(screen.getByText("Added to the plan.")).toBeTruthy(); expect(marks()).toEqual(ams);
    }
    cleanup(); m.preview.mockRejectedValue(new RecipeRulesUncheckedError(UNKNOWN.reason, UNKNOWN));
    render(<RecipePlanFlow recipe={satay()} onClose={vi.fn()} />); await tap("Preview portion");
    const n1 = screen.getByRole("status", { name: "" });
    expect([n1.getAttribute("data-tone"), n1.textContent, screen.queryByRole("alert"),
      screen.queryByLabelText("Portion preview"), btn("Preview portion").disabled])
      .toEqual(["attention", has(UNKNOWN.reason), null, null, false]);
    for (const [rm, exp] of [[BLOCKED, ["blocked"]], [null, []]] as const) {
      fresh(); stubPlan(placePrev(), { id: "s", ruleMark: rm });
      render(<PutInMealPicker recipe={satay()} readSlots={() => ONE_SLOT} />); await tap("Put in Meal 3, today");
      expect([Boolean(screen.getByText(/In Meal 3, today/)), marks()]).toEqual([true, exp]);
    }
    fresh(); m.preview.mockRejectedValue(new RecipeRulesUncheckedError(UNKNOWN.reason, UNKNOWN));
    render(<PutInMealPicker recipe={satay()} readSlots={() => ONE_SLOT} />); await tap("Put in Meal 3, today");
    const n2 = document.querySelector(".notice[data-tone]") as HTMLElement;
    expect([n2.getAttribute("data-tone"), n2.getAttribute("role"), n2.textContent, m.accept.mock.calls.length])
      .toEqual(["attention", "status", has(UNKNOWN.reason), 0]);
  });
  it("UI audit: meals, fallback, clock default, labels, Shop link, retry, readableDay", async () => {
    const slot = (n: number, time: string, planned: string | null = null): SlotChoice =>
      ({ slotId: `meal-${n}`, label: `Meal ${n}`, time, planned, eaten: false });
    const checkMeal = (s: SlotChoice[], props: Record<string, unknown>, text: string) => {
      cleanup(); m.slots = vi.fn(() => s); render(<RecipePlanFlow recipe={satay()} onClose={vi.fn()} {...props} />);
      const box = screen.getByRole("combobox", { name: "Meal" }); expect(box.textContent).toBe(text); click(box);
      return screen.getAllByRole("option");
    };
    expect(checkMeal([slot(1, "08:00", "Oats"), slot(2, "13:00"), slot(3, "19:00")],
      { initialDate: "2030-01-01" }, "Meal 2 · 1:00 pm").map((o) => o.textContent))
      .toEqual(["Meal 1 · 8:00 am", "Meal 2 · 1:00 pm", "Meal 3 · 7:00 pm"]);
    expect(checkMeal([], { initialDate: "2026-10-18", initialSlotId: "meal-4" }, "Meal 4")).toHaveLength(6);
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2030, 0, 1, 18, 30));
    try { checkMeal([slot(1, "08:00", "Oats"), slot(2, "13:00", "Rice"), slot(3, "19:00", "Stew")],
      { initialDate: "2030-01-01" }, "Meal 3 · 7:00 pm"); } finally { vi.useRealTimers(); }
    cleanup(); stubPlan(makePreview(satay(), { gap: { kcal: 0, protein: 0, carbs: null, fat: 0 }, nutritionSnapshot: {
      kcal: known(350), protein: known(12), carbs: { value: null, status: "unknown" as const, sourceRevisionId: null },
      fat: known(3) } }));
    render(<RecipePlanFlow recipe={satay()} onClose={vi.fn()} />);
    expect(screen.getByText(/Servings \(leave blank to size it to this meal\)/)).toBeTruthy();
    await tap("Preview portion"); const portion = screen.getByLabelText("Portion preview");
    expect([[...portion.querySelectorAll("dt")].map((t) => t.textContent),
      within(portion).getByText(/Exact portion/), within(portion).getByText("Not known")])
      .toEqual([["Calories", "Protein", "Carbs", "Fat"], expect.anything(), expect.anything()]);
    expect(portion.textContent).not.toMatch(/Revision-backed|Missing evidence/);
    await tap("Add to plan"); expect(screen.getByRole("link", { name: "Plan groceries in Shop" }).getAttribute("href")).toBe("/shop");
    for (const byTap of [true, false]) {
      cleanup(); m.search.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(makeList(satay()));
      render(<RecipeCarousel remaining={NO_ROOM} date="2026-10-18" />);
      const again = await screen.findByRole("button", { name: "Try again" });
      if (byTap) { await tap(again); expect(await screen.findByRole("region", { name: "Recipe catalog" })).toBeTruthy(); }
      else await waitFor(() => { window.dispatchEvent(new Event("online")); expect(box()).toBeTruthy(); });
      expect(m.search).toHaveBeenCalledTimes(2);
    }
    expect(["2026-10-18", "2026-10-17", "2026-10-19", "2026-10-15", "2026-10-03"].map((d) => readableDay(d, "2026-10-18")))
      .toEqual(["Today", "Yesterday", "Tomorrow", "Thursday", "Sat, Oct 3"]);
  });
});
