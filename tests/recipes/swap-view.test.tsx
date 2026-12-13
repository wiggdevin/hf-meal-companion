// @vitest-environment jsdom
/**
 * Phase 20 2a R6 (D11): the swap in the recipe view. Candidates show only under the server's current
 * rules token; a pick whose re-check fails is not kept; macros recompute as estimates; no cost line
 * (pricing off); Reset restores the published recipe. Negatives first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RecipeDetails from "@/components/RecipeDetails";
import RecipeResultCard from "@/components/RecipeResultCard";
import { NO_SWAP, SWAPS_CLEARED } from "@/components/recipes-hub/IngredientSwap";
import { resetFlightsForTests } from "@/components/single-flight";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { noteRulesToken, recipeVerdictEpoch, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { currentSwapCandidates, currentSwapOffer, parseSwapAnswer, recheckSwaps } from "@/lib/recipes/swap-client";
import { swappedServing } from "@/lib/recipes/swap-contract";

const USER = "11111111-1111-4111-8111-111111111111";
const RECIPE_ID = "22222222-2222-4222-8222-222222222222";
const known = (value: number): RecipeNutrient => ({ value, status: "known", sourceRevisionId: 1 });
const TOKEN = { rulesVersion: 3, evidenceVersion: 5 };
const OLD = { rulesVersion: 2, evidenceVersion: 5 };
const LENTILS = { foodRefId: "ref-lentils", name: "Lentils", perGram: { protein: 0.25, carbs: 0.2, fat: 0.01, kcal: 1.89 } };
const TOFU = { foodRefId: "ref-tofu", name: "Tofu", perGram: { protein: 0.16, carbs: 0.04, fat: 0.09, kcal: 1.61 } };

function recipe(): RecipeCandidate {
  return {
    sourceKind: "shared", recipeId: RECIPE_ID, revisionId: "rev-1", publicationState: "published",
    withdrawalReason: null, name: "Bean bowl", cuisine: "Mexican", dishTags: [], activeMinutes: 10, totalMinutes: 20,
    effort: "standard", servings: 2, yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
    ingredients: [
      { seq: 1, name: "Black beans", foodRefId: "ref-beans", catalogFoodRevisionId: 1, quantity: 200, unit: "g", grams: 200,
        state: "cooked", required: true, purchaseGrams: 200, purchaseConversionStatus: "known", allergenEvidence: {},
        nutrition: { kcal: known(260), protein: known(18), carbs: known(46), fat: known(1) } },
      { seq: 2, name: "Rice", foodRefId: "ref-rice", catalogFoodRevisionId: 2, quantity: 200, unit: "g", grams: 200,
        state: "cooked", required: true, purchaseGrams: 200, purchaseConversionStatus: "known", allergenEvidence: {},
        nutrition: { kcal: known(260), protein: known(6), carbs: known(56), fat: known(1) } },
    ],
    steps: [{ seq: 1, text: "Warm the beans for 5 minutes." }],
    nutritionPerServing: { kcal: known(260), protein: known(12), carbs: known(51), fat: known(1) },
    source: { author: "HF kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "o", sourceRevision: "1", kitchenTested: false },
    eligibility: { status: "eligible", reasons: [] },
  };
}

type Server = { token: typeof TOKEN | null; boundary?: string | null; answers: (body: { seq: number; applied: unknown[] }) => unknown;
  swapCalls: number; afterSwap?: () => void };
let server: Server;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const candidate = (food: typeof LENTILS, token = TOKEN) => ({ ...food, token });

beforeEach(() => {
  resetFlightsForTests(); resetFoodRulesMemoryForTests();
  unbindAccount(); bindAccount(USER);
  server = { token: TOKEN, boundary: null, answers: () => ({ token: TOKEN, candidates: [candidate(LENTILS), candidate(TOFU)] }), swapCalls: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/foods/rules-version")) {
      return server.token ? json({ ...server.token, world: "open",
        ...(server.boundary === undefined ? {} : { ruleBoundaryAt: server.boundary }) }) : json({}, 503);
    }
    if (url.includes(`/api/recipes/${RECIPE_ID}/swaps`)) {
      server.swapCalls += 1;
      const answer = server.answers(JSON.parse(String(init?.body)));
      server.afterSwap?.();
      return json(answer);
    }
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });

/** A rule boundary an hour out on a faked clock that still moves with real time (so findBy polls):
 *  setup under any load cannot reach it, and `pass()` jumps the clock past it when the test says. */
const HOUR = 3_600_000;
function boundaryAnHourOut() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
  server.boundary = new Date(Date.now() + HOUR).toISOString();
  return () => act(async () => { await vi.advanceTimersByTimeAsync(HOUR + 1_000); });
}

const nutrition = () => screen.getByRole("region", { name: "Nutrition" }).textContent ?? "";
async function openSwap(name = "Black beans") {
  fireEvent.click(screen.getByRole("button", { name: `More for ${name}` }));
  fireEvent.click(await screen.findByRole("button", { name: `Swap ${name}` }));
}

describe("candidates show only under a current token", () => {
  it("a stale answer token shows none", async () => {
    server.answers = () => ({ token: OLD, candidates: [candidate(LENTILS, OLD)] });
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    expect(await screen.findByText(NO_SWAP)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Lentils" })).toBeNull();
  });

  it("a candidate under another token than the answer is dropped", async () => {
    server.answers = () => ({ token: TOKEN, candidates: [candidate(LENTILS, OLD), candidate(TOFU)] });
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    expect(await screen.findByRole("button", { name: "Use Tofu" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use Lentils" })).toBeNull();
  });

  it("no rules token, a failed route or a malformed answer offers none", async () => {
    const account = bindAccount(USER);
    const deps = (body: unknown, status = 200) => ({ readToken: async () => TOKEN,
      fetchImpl: (async () => json(body, status)) as typeof fetch });
    expect(await currentSwapCandidates(account, recipe(), 1, [], { readToken: async () => null })).toEqual([]);
    expect(await currentSwapCandidates(account, recipe(), 1, [], deps({ error: "rule_review_required" }, 409))).toEqual([]);
    expect(await currentSwapCandidates(account, recipe(), 1, [], deps({ error: "admission_unavailable" }, 503))).toEqual([]);
    expect(await currentSwapCandidates(account, recipe(), 1, [], deps({ nope: true }))).toEqual([]);
    expect(parseSwapAnswer({ token: TOKEN, candidates: [{ foodRefId: "x", name: "X", perGram: { protein: "1" }, token: TOKEN }] }))
      .toEqual({ token: TOKEN, candidates: [] });
    // A null or scalar row is dropped, never a TypeError that loses the whole answer (Sol NIT 19).
    expect(parseSwapAnswer({ token: TOKEN, candidates: [null, 7, candidate(TOFU)] }))
      .toEqual({ token: TOKEN, candidates: [candidate(TOFU)] });
    expect(await currentSwapCandidates(account, recipe(), 1, [], deps({ token: TOKEN, candidates: [candidate(TOFU)] })))
      .toEqual([candidate(TOFU)]);
  });

  it("a route answer for an account that left is not used", async () => {
    const account = bindAccount(USER);
    const fetchImpl = (async () => { unbindAccount(); return json({ token: TOKEN, candidates: [candidate(TOFU)] }); }) as typeof fetch;
    expect(await currentSwapCandidates(account, recipe(), 1, [], { readToken: async () => TOKEN, fetchImpl })).toEqual([]);
  });
});

describe("a pick is kept only when the re-check passes", () => {
  it("a re-check that no longer returns the food clears every swap", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    const before = nutrition();
    await openSwap();
    const use = await screen.findByRole("button", { name: "Use Lentils" });
    server.answers = () => ({ token: TOKEN, candidates: [candidate(TOFU)] });
    fireEvent.click(use);
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    const list = screen.getByRole("region", { name: "Ingredients" });
    expect(within(list).queryByText("Lentils")).toBeNull();
    expect(within(list).queryByText(/Swapped for/)).toBeNull();
    expect(nutrition()).toBe(before);
  });

  it("a re-check under a token that moved clears every swap", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    const use = await screen.findByRole("button", { name: "Use Lentils" });
    server.token = { rulesVersion: 4, evidenceVersion: 5 };
    fireEvent.click(use);
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Ingredients" })).queryByText("Lentils")).toBeNull();
  });

  it("a kept swap goes when the token moves elsewhere, and an ask that sees the move itself still answers", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    fireEvent.click(await screen.findByRole("button", { name: "Use Lentils" }));
    const list = screen.getByRole("region", { name: "Ingredients" });
    expect(await within(list).findByText("Swapped for Black beans")).toBeTruthy();
    const moved = { rulesVersion: 6, evidenceVersion: 5 };
    act(() => { noteRulesToken(moved, USER); });
    expect(screen.getByText(SWAPS_CLEARED)).toBeTruthy();
    expect(within(list).queryByText("Lentils")).toBeNull();

    const later = { rulesVersion: 7, evidenceVersion: 5 };
    server.token = later;
    server.answers = () => ({ token: later, candidates: [candidate(TOFU, later)] });
    fireEvent.click(screen.getByRole("button", { name: "Swap Black beans" }));
    expect(await screen.findByRole("button", { name: "Use Tofu" })).toBeTruthy();
  });

  it("the re-check sends the whole set and needs every food back under one token", async () => {
    const account = bindAccount(USER);
    const sent: unknown[] = [];
    const set = [{ seq: 1, ...candidate(LENTILS) }, { seq: 2, ...candidate(TOFU) }];
    const answers = [candidate(LENTILS), candidate(TOFU, { rulesVersion: 9, evidenceVersion: 9 })];
    let call = 0;
    const fetchImpl = (async (_: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)).applied);
      const answer = answers[call++];
      return json({ token: answer.token, candidates: [answer] });
    }) as typeof fetch;
    let token = TOKEN;
    const readToken = async () => { const now = token; if (call === 1) token = { rulesVersion: 9, evidenceVersion: 9 }; return now; };
    expect(await recheckSwaps(account, recipe(), set, { fetchImpl, readToken })).toBeNull();
    expect(sent[0]).toEqual([{ seq: 1, foodRefId: "ref-lentils" }, { seq: 2, foodRefId: "ref-tofu" }]);
  });
});

describe("a kept swap", () => {
  it("recomputes the macros as estimates, shows no cost, and Reset restores the recipe", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    const before = nutrition();
    await openSwap();
    fireEvent.click(await screen.findByRole("button", { name: "Use Lentils" }));
    const list = screen.getByRole("region", { name: "Ingredients" });
    expect(await within(list).findByText("Swapped for Black beans")).toBeTruthy();
    expect(within(list).getByText("Lentils")).toBeTruthy();
    expect(screen.getByText("1 swapped. Macros are estimated. Nothing is saved.")).toBeTruthy();
    // 200 g of lentils: protein 50 for 18, so one of two servings gains 16 g: 12 → 28.
    expect(swappedServing({ kcal: 260, protein: 12, carbs: 51, fat: 1 }, recipe().ingredients, 2,
      [{ seq: 1, ...candidate(LENTILS) }])).toEqual({ kcal: 319, protein: 28, carbs: 48, fat: 1.5 });
    expect(nutrition()).not.toBe(before);
    expect(nutrition()).toContain("28");
    expect(document.body.textContent).not.toMatch(/\$|cost|price/i);

    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    await waitFor(() => expect(within(list).queryByText("Lentils")).toBeNull());
    expect(within(list).getByText("Black beans")).toBeTruthy();
    expect(screen.queryByText(/swapped\. Macros/)).toBeNull();
    expect(nutrition()).toBe(before);
  });

  it("a line with no grams offers no swap", async () => {
    const base = recipe();
    const noGrams = { ...base, ingredients: [{ ...base.ingredients[0], grams: null }, base.ingredients[1]] };
    render(<RecipeDetails recipe={noGrams} />);
    fireEvent.click(screen.getByRole("button", { name: "More for Black beans" }));
    await screen.findByRole("button", { name: "Avoid Black beans" });
    expect(screen.queryByRole("button", { name: "Swap Black beans" })).toBeNull();
  });

  it("an unknown value leaves the swapped serving unknown, never a guess", () => {
    const base = recipe();
    const ingredients = [{ ...base.ingredients[0], nutrition: { ...base.ingredients[0].nutrition, fat: undefined as never } }];
    expect(swappedServing({ kcal: 260, protein: 12, carbs: 51, fat: 1 }, ingredients, 2,
      [{ seq: 1, ...candidate(LENTILS) }]).fat).toBeNull();
  });
});

describe("the swap set lives only under the account, token and boundary that made it (Sol BLOCK 2)", () => {
  async function keepLentils() {
    await openSwap();
    fireEvent.click(await screen.findByRole("button", { name: "Use Lentils" }));
    const list = screen.getByRole("region", { name: "Ingredients" });
    await within(list).findByText("Swapped for Black beans");
    return list;
  }

  it("a re-check whose foods return under a newer token is not kept", async () => {
    const account = bindAccount(USER);
    const set = [{ seq: 1, ...candidate(LENTILS, OLD) }];
    const fetchImpl = (async () => json({ token: TOKEN, candidates: [candidate(LENTILS)] })) as typeof fetch;
    expect(await recheckSwaps(account, recipe(), set, { fetchImpl, readToken: async () => TOKEN })).toBeNull();
    // Under its own token the same set is kept.
    expect(await recheckSwaps(account, recipe(), [{ seq: 1, ...candidate(LENTILS) }],
      { fetchImpl, readToken: async () => TOKEN })).toEqual({ swaps: [{ seq: 1, ...candidate(LENTILS) }], validUntil: null });
  });

  it("an answer whose token moved after the request offers none", async () => {
    const account = bindAccount(USER);
    let token = TOKEN;
    const fetchImpl = (async () => { token = { rulesVersion: 4, evidenceVersion: 5 };
      return json({ token: TOKEN, candidates: [candidate(TOFU)] }); }) as typeof fetch;
    expect(await currentSwapOffer(account, recipe(), 1, [], { fetchImpl, readToken: async () => token })).toBeNull();
  });

  it("a server that names no rule boundary offers none; a passed boundary offers none", async () => {
    const account = bindAccount(USER);
    const fetchImpl = (async () => json({ token: TOKEN, candidates: [candidate(TOFU)] })) as typeof fetch;
    const state = (ruleBoundaryAt?: number | null) => async () => ({ token: TOKEN, world: "open" as const,
      ...(ruleBoundaryAt === undefined ? {} : { ruleBoundaryAt }) });
    expect(await currentSwapOffer(account, recipe(), 1, [], { fetchImpl, readState: state(undefined) })).toBeNull();
    expect(await currentSwapOffer(account, recipe(), 1, [], { fetchImpl, readState: state(1000), now: () => 1000 })).toBeNull();
    expect(await currentSwapOffer(account, recipe(), 1, [], { fetchImpl, readState: state(2000), now: () => 1000 }))
      .toEqual({ token: TOKEN, validUntil: 2000, candidates: [candidate(TOFU)] });
  });

  it("a new offer that fails clears the swaps already applied", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    const list = await keepLentils();
    server.answers = () => ({ error: "admission_unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "More for Rice" }));
    fireEvent.click(await screen.findByRole("button", { name: "Swap Rice" }));
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    expect(within(list).queryByText("Lentils")).toBeNull();
  });

  it("the set clears at the server's next rule boundary, with no token change", async () => {
    const pass = boundaryAnHourOut();
    render(<RecipeDetails recipe={recipe()} />);
    const list = await keepLentils();
    expect(screen.queryByText(SWAPS_CLEARED)).toBeNull();
    await pass();
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    expect(within(list).queryByText("Lentils")).toBeNull();
  });

  it("Reset while Cook is opening never brings the swaps back into Cook", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    render(<RecipeDetails recipe={recipe()} />);
    const list = await keepLentils();
    // Cook's re-check waits on the route; Reset lands before it answers.
    server.answers = (body) => ({ token: TOKEN, candidates: body.seq === 1 ? [candidate(LENTILS)] : [] });
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    let waiting = false;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes("/swaps")) { waiting = true; await held; }
      return original(input, init);
    });
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    await waitFor(() => expect(waiting).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    await waitFor(() => expect(within(list).queryByText("Lentils")).toBeNull());
    release();
    const dialog = await screen.findByRole("dialog", { name: "Cook mode" });
    expect(within(dialog).queryByText("Lentils")).toBeNull();
    expect(within(dialog).getByText("Black beans")).toBeTruthy();
  });

  it("a clear while Cook is open drops the swaps from Cook", async () => {
    const pass = boundaryAnHourOut();
    render(<RecipeDetails recipe={recipe()} />);
    await keepLentils();
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    const dialog = await screen.findByRole("dialog", { name: "Cook mode" });
    expect(within(dialog).getByText("Lentils")).toBeTruthy();
    await pass();
    await waitFor(() => expect(within(dialog).queryByText("Lentils")).toBeNull());
    expect(within(dialog).getByText("Black beans")).toBeTruthy();
  });

  it("a boundary that passes while Cook is opening never shows the swaps in Cook", async () => {
    const pass = boundaryAnHourOut();
    render(<RecipeDetails recipe={recipe()} />);
    await keepLentils();
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    await pass();
    const dialog = await screen.findByRole("dialog", { name: "Cook mode" });
    await waitFor(() => expect(within(dialog).queryByText("Lentils")).toBeNull());
    expect(within(dialog).getByText("Black beans")).toBeTruthy();
  });

  it("a boundary timer that fires a little early waits out the rest, and still clears the set", async () => {
    boundaryAnHourOut();
    render(<RecipeDetails recipe={recipe()} />);
    const list = await keepLentils();
    // The wall clock runs 50 ms behind the timer queue, as a timer that fires early would see it.
    vi.setSystemTime(Date.now() - 50);
    await act(async () => { await vi.advanceTimersByTimeAsync(HOUR + 1_000); });
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    expect(within(list).queryByText("Lentils")).toBeNull();
  });
});

describe("what a swap changes on screen (Sol BLOCK 3, WARN 7, WARN 13)", () => {
  async function useLentils() {
    await openSwap();
    fireEvent.click(await screen.findByRole("button", { name: "Use Lentils" }));
    await within(screen.getByRole("region", { name: "Ingredients" })).findByText("Swapped for Black beans");
  }

  it("hides the published diet badges while a swap applies and restores them on Reset", async () => {
    const base = recipe();
    render(<RecipeDetails recipe={{ ...base, nutritionPerServing: { ...base.nutritionPerServing, protein: known(40) } }} />);
    expect(screen.getByRole("list", { name: "Diet" })).toBeTruthy();
    await useLentils();
    expect(screen.queryByRole("list", { name: "Diet" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    expect(await screen.findByRole("list", { name: "Diet" })).toBeTruthy();
  });

  it("shows a swapped line in its grams, never the old food's household unit", async () => {
    const base = recipe();
    const tbsp = { ...base, ingredients: [{ ...base.ingredients[0], quantity: 1, unit: "tbsp", grams: 14 }, base.ingredients[1]] };
    render(<RecipeDetails recipe={tbsp} />);
    const list = screen.getByRole("region", { name: "Ingredients" });
    expect(within(list).getByText("1 tbsp")).toBeTruthy();
    await useLentils();
    expect(within(list).getByText("14 g")).toBeTruthy();
    expect(within(list).queryByText("1 tbsp")).toBeNull();
    // Cook lists the same grams, from the scaled amounts it opened with.
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    const dialog = await screen.findByRole("dialog", { name: "Cook mode" });
    expect(within(dialog).getByText("Lentils")).toBeTruthy();
    expect(within(dialog).getByText("7 g")).toBeTruthy();
    expect(within(dialog).queryByText(/tbsp/)).toBeNull();
  });

  it("hides the published cost while a swap applies (pricing on) and shows it again on Reset", async () => {
    const priced = { ...recipe(), cost: { status: "priced" as const, perServing: 2.5, wholePackages: 12,
      pricedIngredients: 2, requiredIngredients: 2, currency: "USD" } };
    render(<RecipeResultCard recipe={priced} expanded onExpandedChange={() => {}} />);
    expect(screen.getByTestId("recipe-cost").textContent).toContain("$2.50 per serving");
    await useLentils();
    await waitFor(() => expect(screen.queryByTestId("recipe-cost")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    expect(await screen.findByTestId("recipe-cost")).toBeTruthy();
  });

  it("tells its card when swaps start and stop applying, with the swapped serving estimate", async () => {
    const told = vi.fn();
    render(<RecipeDetails recipe={recipe()} onSwapsActive={told} />);
    await useLentils();
    await waitFor(() => expect(told).toHaveBeenLastCalledWith(true, expect.objectContaining({ kcal: 319 })));
    const [, swappedServing] = told.mock.lastCall!;
    expect(swappedServing.protein).toBeCloseTo(12 + (0.25 * 200 - 18) / 2);
    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    await waitFor(() => expect(told).toHaveBeenLastCalledWith(false, { kcal: 260, protein: 12, carbs: 51, fat: 1 }));
  });

  it("the open result card's calories show the swapped estimate, never the published figure, and Reset restores it", async () => {
    render(<RecipeResultCard recipe={recipe()} expanded onExpandedChange={() => {}} />);
    expect(screen.getByText("260 calories per serving")).toBeTruthy();
    await useLentils();
    // Black beans 200 g (260 kcal) become lentils 200 g × 1.89 = 378 kcal: (520 − 260 + 378) ÷ 2 = 319.
    await waitFor(() => expect(screen.getByText("319 calories per serving")).toBeTruthy());
    expect(screen.queryByText("260 calories per serving")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset swaps" }));
    expect(await screen.findByText("260 calories per serving")).toBeTruthy();
  });

  it("the open result card shows no calories while a swap applies with an unknown estimate", async () => {
    const unknownKcal = { ...recipe(), ingredients: recipe().ingredients.map((line) => line.seq === 1
      ? { ...line, nutrition: { ...line.nutrition, kcal: { status: "unknown" as const, value: null, sourceRevisionId: 1 } } } : line) };
    render(<RecipeResultCard recipe={unknownKcal} expanded onExpandedChange={() => {}} />);
    expect(screen.getByText("260 calories per serving")).toBeTruthy();
    await useLentils();
    await waitFor(() => expect(screen.queryByText(/calories per serving/)).toBeNull());
  });
});

describe("the newest token seen decides, at the moment a swap is applied (JA-014, second review)", () => {
  const MOVED = { rulesVersion: 4, evidenceVersion: 5 };

  it("B2: a pick whose last answer is overtaken by a newer token is refused", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    const use = await screen.findByRole("button", { name: "Use Lentils" });
    // The pick's last token read is held back, still saying v3.
    let release!: () => void;
    let held = false;
    const real = globalThis.fetch as (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("/api/foods/rules-version") && ++reads === 2) {
        const late = real(input, init);
        held = true;
        return new Promise<Response>((resolve) => { release = () => resolve(late); });
      }
      return real(input, init);
    }));
    fireEvent.click(use);
    await waitFor(() => expect(held).toBe(true));
    act(() => { noteRulesToken(MOVED, USER); });
    await act(async () => { release(); await new Promise((done) => setTimeout(done, 0)); });
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset swaps" })).toBeNull();
  });

  it("B3: a newer token in the swap answer is noted even when the next read fails", async () => {
    const account = bindAccount(USER);
    noteRulesToken(TOKEN, USER);
    const before = recipeVerdictEpoch();
    server.answers = () => ({ token: MOVED, candidates: [candidate(LENTILS, MOVED)] });
    server.afterSwap = () => { server.token = null; };
    expect(await currentSwapOffer(account, recipe(), 1, [])).toBeNull();
    // Every recipe verdict read under v3 is revoked.
    expect(recipeVerdictEpoch()).toBe(before + 1);
  });

  it("the other offers go as soon as a newer token is seen, while a pick is still being checked", async () => {
    render(<RecipeDetails recipe={recipe()} />);
    await openSwap();
    const use = await screen.findByRole("button", { name: "Use Lentils" });
    const real = globalThis.fetch;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => { await held; return real(input, init); }));
    fireEvent.click(use);
    act(() => { noteRulesToken(MOVED, USER); });
    expect(screen.queryByRole("button", { name: "Use Tofu" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Use Lentils" })).toBeNull();
    await act(async () => { release(); await new Promise((done) => setTimeout(done, 0)); });
    expect(await screen.findByText(SWAPS_CLEARED)).toBeTruthy();
    // The pick ended, so a new offer can be asked for.
    expect(screen.getByRole("button", { name: "Swap Black beans" })).toHaveProperty("disabled", false);
  });
});
