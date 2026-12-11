// @vitest-environment jsdom
/**
 * Phase 20 2a R6 (D11): the swap in the recipe view. Candidates show only under the server's current
 * rules token; a pick whose re-check fails is not kept; macros recompute as estimates; no cost line
 * (pricing off); Reset restores the published recipe. Negatives first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RecipeDetails from "@/components/RecipeDetails";
import { NO_SWAP, SWAPS_CLEARED } from "@/components/recipes-hub/IngredientSwap";
import { resetFlightsForTests } from "@/components/single-flight";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate, RecipeNutrient } from "@/lib/recipe-catalog/types";
import { currentSwapCandidates, parseSwapAnswer, recheckSwaps } from "@/lib/recipes/swap-client";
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

type Server = { token: typeof TOKEN | null; answers: (body: { seq: number; applied: unknown[] }) => unknown; swapCalls: number };
let server: Server;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const candidate = (food: typeof LENTILS, token = TOKEN) => ({ ...food, token });

beforeEach(() => {
  resetFlightsForTests();
  unbindAccount(); bindAccount(USER);
  server = { token: TOKEN, answers: () => ({ token: TOKEN, candidates: [candidate(LENTILS), candidate(TOFU)] }), swapCalls: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/api/foods/rules-version")) return server.token ? json({ ...server.token, world: "open" }) : json({}, 503);
    if (url.includes(`/api/recipes/${RECIPE_ID}/swaps`)) {
      server.swapCalls += 1;
      return json(server.answers(JSON.parse(String(init?.body))));
    }
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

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
