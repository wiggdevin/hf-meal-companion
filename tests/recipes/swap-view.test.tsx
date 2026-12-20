// @vitest-environment jsdom
/** Phase 20 2a R6 (D11): token-gated swaps, re-check clearing, estimated macros, no cost line, Reset. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import RecipeDetails from "@/components/RecipeDetails";
import RecipeResultCard from "@/components/RecipeResultCard";
import { NO_SWAP, SWAPS_CLEARED } from "@/components/recipes-hub/IngredientSwap";
import { resetFlightsForTests } from "@/components/single-flight";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { noteRulesToken, recipeVerdictEpoch, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { currentSwapCandidates, currentSwapOffer, parseSwapAnswer, recheckSwaps } from "@/lib/recipes/swap-client";
import { swappedServing } from "@/lib/recipes/swap-contract";
import { btn, fBtn, fDlg, fTxt, ing, qBtn, qTxt, tap, txt } from "./_dom";
import { cand, jsonRes, known, macroLine, unknownN } from "./_support";

const [USER, RID] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const [TOKEN, OLD, MOVED, HOUR] = [{ rulesVersion: 3, evidenceVersion: 5 }, { rulesVersion: 2, evidenceVersion: 5 },
  { rulesVersion: 4, evidenceVersion: 5 }, 3_600_000];
const LENTILS = { foodRefId: "ref-lentils", name: "Lentils", perGram: { protein: 0.25, carbs: 0.2, fat: 0.01, kcal: 1.89 } };
const TOFU = { foodRefId: "ref-tofu", name: "Tofu", perGram: { protein: 0.16, carbs: 0.04, fat: 0.09, kcal: 1.61 } };
const c = (food: typeof LENTILS, token = TOKEN) => ({ ...food, token });
const nut = (k: number, p: number, cb: number, f: number) => ({ kcal: known(k), protein: known(p), carbs: known(cb), fat: known(f) });
const dish = () => cand({ recipeId: RID, revisionId: "rev-1", name: "Bean bowl", cuisine: "Mexican", dishTags: [],
  activeMinutes: 10, totalMinutes: 20, yieldGrams: null, yieldStatus: "unknown", steps: [{ seq: 1, text: "Warm beans 5 minutes." }],
  ingredients: [
    macroLine(1, "Black beans", 200, [18, 46, 1], { foodRefId: "ref-beans", catalogFoodRevisionId: 1, state: "cooked",
      nutrition: nut(260, 18, 46, 1) }),
    macroLine(2, "Rice", 200, [6, 56, 1], { foodRefId: "ref-rice", catalogFoodRevisionId: 2, state: "cooked",
      nutrition: nut(260, 6, 56, 1) }),
  ], nutritionPerServing: nut(260, 12, 51, 1) });
let srv: { token: typeof TOKEN | null; boundary?: string | null; swapCalls: number;
  answers: (b: { seq: number; applied: unknown[] }) => unknown; afterSwap?: () => void };
const resetSrv = () => {
  resetFlightsForTests(); resetFoodRulesMemoryForTests(); unbindAccount(); bindAccount(USER);
  srv = { token: TOKEN, boundary: null, swapCalls: 0, answers: () => ({ token: TOKEN, candidates: [c(LENTILS), c(TOFU)] }) };
};
beforeEach(() => {
  resetSrv();
  vi.stubGlobal("fetch", vi.fn(async (i: RequestInfo | URL, init?: RequestInit) => {
    const u = String(i);
    if (u.includes("/api/foods/rules-version")) {
      return srv.token ? jsonRes({ ...srv.token, world: "open",
        ...(srv.boundary === undefined ? {} : { ruleBoundaryAt: srv.boundary }) }) : jsonRes({}, 503);
    }
    if (u.includes(`/api/recipes/${RID}/swaps`)) {
      srv.swapCalls += 1; const a = srv.answers(JSON.parse(String(init?.body))); srv.afterSwap?.(); return jsonRes(a);
    }
    return jsonRes({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const boundaryOut = () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"], shouldAdvanceTime: true });
  srv.boundary = new Date(Date.now() + HOUR).toISOString();
  return () => act(async () => { await vi.advanceTimersByTimeAsync(HOUR + 1_000); });
};
const nutr = () => screen.getByRole("region", { name: "Nutrition" }).textContent ?? "";
const openSwap = async (name = "Black beans") => { tap(`More for ${name}`); fireEvent.click(await fBtn(`Swap ${name}`)); };
const keepLentils = async () => {
  await openSwap(); fireEvent.click(await fBtn("Use Lentils"));
  const list = ing(); await fTxt("Swapped for Black beans", list); return list;
};

describe("swap token gating, display changes, and lifetime", () => {
  it("drops stale/bad answers, clears failed re-checks, and re-checks the full set", async () => {
    srv.answers = () => ({ token: OLD, candidates: [c(LENTILS, OLD)] });
    render(<RecipeDetails recipe={dish()} />); await openSwap();
    expect([Boolean(await fTxt(NO_SWAP)), qBtn("Use Lentils")]).toEqual([true, null]); cleanup();
    srv.answers = () => ({ token: TOKEN, candidates: [c(LENTILS, OLD), c(TOFU)] });
    render(<RecipeDetails recipe={dish()} />); await openSwap();
    expect([Boolean(await fBtn("Use Tofu")), qBtn("Use Lentils")]).toEqual([true, null]);
    const account = bindAccount(USER);
    const deps = (b: unknown, st = 200) => ({ readToken: async () => TOKEN, fetchImpl: (async () => jsonRes(b, st)) as typeof fetch });
    expect(await currentSwapCandidates(account, dish(), 1, [], { readToken: async () => null })).toEqual([]);
    for (const [b, st] of [[{ error: "rule_review_required" }, 409], [{ error: "admission_unavailable" }, 503],
      [{ nope: true }, 200]] as const) expect(await currentSwapCandidates(account, dish(), 1, [], deps(b, st))).toEqual([]);
    expect([parseSwapAnswer({ token: TOKEN, candidates: [{ foodRefId: "x", name: "X", perGram: { protein: "1" }, token: TOKEN }] }),
      parseSwapAnswer({ token: TOKEN, candidates: [null, 7, c(TOFU)] }),
      await currentSwapCandidates(account, dish(), 1, [], deps({ token: TOKEN, candidates: [c(TOFU)] })),
      await currentSwapCandidates(account, dish(), 1, [], { readToken: async () => TOKEN,
        fetchImpl: (async () => { unbindAccount(); return jsonRes({ token: TOKEN, candidates: [c(TOFU)] }); }) as typeof fetch })])
      .toEqual([{ token: TOKEN, candidates: [] }, { token: TOKEN, candidates: [c(TOFU)] }, [c(TOFU)], []]);

    for (const mutate of [() => { srv.answers = () => ({ token: TOKEN, candidates: [c(TOFU)] }); },
      () => { srv.token = MOVED; }]) {
      cleanup(); resetSrv(); render(<RecipeDetails recipe={dish()} />);
      const before = nutr(); await openSwap(); const use = await fBtn("Use Lentils");
      mutate(); fireEvent.click(use);
      expect([Boolean(await fTxt(SWAPS_CLEARED)), qTxt("Lentils", ing()), qTxt(/Swapped for/, ing()), nutr()])
        .toEqual([true, null, null, before]);
    }
    cleanup(); resetSrv(); render(<RecipeDetails recipe={dish()} />); const list = await keepLentils();
    act(() => { noteRulesToken({ rulesVersion: 6, evidenceVersion: 5 }, USER); });
    expect([Boolean(txt(SWAPS_CLEARED)), qTxt("Lentils", list)]).toEqual([true, null]);
    const later = { rulesVersion: 7, evidenceVersion: 5 };
    srv.token = later; srv.answers = () => ({ token: later, candidates: [c(TOFU, later)] });
    tap("Swap Black beans"); expect(await fBtn("Use Tofu")).toBeTruthy();
    const sent: unknown[] = []; let call = 0; let tok = TOKEN;
    const answers = [c(LENTILS), c(TOFU, { rulesVersion: 9, evidenceVersion: 9 })];
    const fi = (async (_: unknown, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body)).applied);
      const a = answers[call++]; return jsonRes({ token: a.token, candidates: [a] }); }) as typeof fetch;
    const readToken = async () => { const now = tok; if (call === 1) tok = { rulesVersion: 9, evidenceVersion: 9 }; return now; };
    expect([await recheckSwaps(bindAccount(USER), dish(), [{ seq: 1, ...c(LENTILS) }, { seq: 2, ...c(TOFU) }],
      { fetchImpl: fi, readToken }), sent[0]]).toEqual([null, [{ seq: 1, foodRefId: "ref-lentils" },
      { seq: 2, foodRefId: "ref-tofu" }]]);
  });

  it("recomputes macros, hides diet/cost, uses grams in details/Cook, emits callback, and Reset restores", async () => {
    const base = dish();
    const priced = { ...base, nutritionPerServing: { ...base.nutritionPerServing, protein: known(40) },
      cost: { status: "priced" as const, perServing: 2.5, wholePackages: 12,
        pricedIngredients: 2, requiredIngredients: 2, currency: "USD" } };
    render(<RecipeResultCard recipe={priced} expanded onExpandedChange={() => {}} />);
    expect([Boolean(screen.getByRole("list", { name: "Diet" })),
      screen.getByTestId("recipe-cost").textContent?.includes("$2.50 per serving")]).toEqual([true, true]);
    const before = nutr(); await keepLentils();
    expect([Boolean(txt("1 swapped. Macros are estimated. Nothing is saved.")),
      swappedServing({ kcal: 260, protein: 12, carbs: 51, fat: 1 }, base.ingredients, 2, [{ seq: 1, ...c(LENTILS) }]),
      nutr() !== before, nutr().includes("56"), screen.queryByRole("list", { name: "Diet" })])
      .toEqual([true, { kcal: 319, protein: 28, carbs: 48, fat: 1.5 }, true, true, null]);
    await waitFor(() => expect(screen.queryByTestId("recipe-cost")).toBeNull());
    tap("Reset swaps"); await waitFor(() => expect(qTxt("Lentils", ing())).toBeNull());
    expect([Boolean(txt("Black beans", ing())), qTxt(/swapped\. Macros/), nutr(),
      Boolean(await screen.findByRole("list", { name: "Diet" })), Boolean(await screen.findByTestId("recipe-cost"))])
      .toEqual([true, null, before, true, true]); cleanup();

    render(<RecipeDetails recipe={{ ...base, ingredients: [{ ...base.ingredients[0], grams: null }, base.ingredients[1]] }} />);
    tap("More for Black beans"); await fBtn("Avoid Black beans");
    expect([qBtn("Swap Black beans"), swappedServing({ kcal: 260, protein: 12, carbs: 51, fat: 1 },
      [{ ...base.ingredients[0], nutrition: { ...base.ingredients[0].nutrition, fat: undefined as never } }],
      2, [{ seq: 1, ...c(LENTILS) }]).fat]).toEqual([null, null]); cleanup();

    render(<RecipeDetails recipe={{ ...base, ingredients: [{ ...base.ingredients[0], quantity: 1, unit: "tbsp", grams: 14 },
      base.ingredients[1]] }} />);
    expect(txt("1 tbsp", ing())).toBeTruthy(); await keepLentils();
    expect([Boolean(txt("14 g", ing())), qTxt("1 tbsp", ing()), document.body.textContent]).toEqual([
      true, null, expect.not.stringMatching(/\$|cost|price/i)]);
    tap("Cook"); const d = within(await fDlg("Cook mode"));
    expect([Boolean(txt("Lentils", d)), Boolean(txt("7 g", d)), qTxt(/tbsp/, d)]).toEqual([true, true, null]); cleanup();

    const told = vi.fn(); render(<RecipeDetails recipe={base} onSwapsActive={told} />); await keepLentils();
    await waitFor(() => expect(told).toHaveBeenLastCalledWith(true, expect.objectContaining({ kcal: 319 })));
    expect(told.mock.lastCall![1].protein).toBeCloseTo(12 + (0.25 * 200 - 18) / 2);
    tap("Reset swaps");
    await waitFor(() => expect(told).toHaveBeenLastCalledWith(false, { kcal: 260, protein: 12, carbs: 51, fat: 1 })); cleanup();

    render(<RecipeResultCard recipe={base} expanded onExpandedChange={() => {}} />);
    expect(txt("260 calories per serving")).toBeTruthy(); await keepLentils();
    await waitFor(() => expect(txt("319 calories per serving")).toBeTruthy());
    expect(qTxt("260 calories per serving")).toBeNull();
    tap("Reset swaps"); expect(await fTxt("260 calories per serving")).toBeTruthy(); cleanup();
    render(<RecipeResultCard recipe={{ ...base, ingredients: base.ingredients.map((l) => l.seq === 1
      ? { ...l, nutrition: { ...l.nutrition, kcal: unknownN(1) } } : l) }} expanded onExpandedChange={() => {}} />);
    expect(txt("260 calories per serving")).toBeTruthy(); await keepLentils();
    await waitFor(() => expect(qTxt(/calories per serving/)).toBeNull());
  });

  it("enforces token/boundary/epoch lifetime and survives Cook and token-move races", async () => {
    const account = bindAccount(USER);
    const same = (async () => jsonRes({ token: TOKEN, candidates: [c(LENTILS)] })) as typeof fetch;
    let tok = TOKEN;
    const moving = (async () => { tok = MOVED; return jsonRes({ token: TOKEN, candidates: [c(TOFU)] }); }) as typeof fetch;
    const st = (b?: number | null) => async () => ({ token: TOKEN, world: "open" as const,
      ...(b === undefined ? {} : { ruleBoundaryAt: b }) });
    expect([await recheckSwaps(account, dish(), [{ seq: 1, ...c(LENTILS, OLD) }], { fetchImpl: same, readToken: async () => TOKEN }),
      await recheckSwaps(account, dish(), [{ seq: 1, ...c(LENTILS) }], { fetchImpl: same, readToken: async () => TOKEN }),
      await currentSwapOffer(account, dish(), 1, [], { fetchImpl: moving, readToken: async () => tok }),
      await currentSwapOffer(account, dish(), 1, [], { fetchImpl: same, readState: st(undefined) }),
      await currentSwapOffer(account, dish(), 1, [], { fetchImpl: same, readState: st(1000), now: () => 1000 }),
      await currentSwapOffer(account, dish(), 1, [], { fetchImpl: same, readState: st(2000), now: () => 1000 })])
      .toEqual([null, { swaps: [{ seq: 1, ...c(LENTILS) }], validUntil: null }, null, null, null,
        { token: TOKEN, validUntil: 2000, candidates: [c(LENTILS)] }]);
    resetFoodRulesMemoryForTests(); noteRulesToken(TOKEN, USER); const before = recipeVerdictEpoch();
    srv.answers = () => ({ token: MOVED, candidates: [c(LENTILS, MOVED)] }); srv.afterSwap = () => { srv.token = null; };
    expect([await currentSwapOffer(account, dish(), 1, []), recipeVerdictEpoch()]).toEqual([null, before + 1]);

    resetSrv(); render(<RecipeDetails recipe={dish()} />); const list = await keepLentils();
    srv.answers = () => ({ error: "admission_unavailable" }); tap("More for Rice"); fireEvent.click(await fBtn("Swap Rice"));
    expect([Boolean(await fTxt(SWAPS_CLEARED)), qTxt("Lentils", list)]).toEqual([true, null]); cleanup(); resetSrv();
    const pass = boundaryOut(); render(<RecipeDetails recipe={dish()} />); const list2 = await keepLentils();
    expect(qTxt(SWAPS_CLEARED)).toBeNull(); vi.setSystemTime(Date.now() - 50); await pass();
    expect([Boolean(await fTxt(SWAPS_CLEARED)), qTxt("Lentils", list2)]).toEqual([true, null]); cleanup(); vi.useRealTimers();

    let rel!: () => void; const held = new Promise<void>((r) => { rel = r; });
    render(<RecipeDetails recipe={dish()} />); const list3 = await keepLentils();
    srv.answers = (b) => ({ token: TOKEN, candidates: b.seq === 1 ? [c(LENTILS)] : [] });
    const fm = vi.mocked(fetch); const orig = fm.getMockImplementation()!; let wait = false;
    fm.mockImplementation(async (i, init) => { if (String(i).includes("/swaps")) { wait = true; await held; } return orig(i, init); });
    tap("Cook"); await waitFor(() => expect(wait).toBe(true)); tap("Reset swaps");
    await waitFor(() => expect(qTxt("Lentils", list3)).toBeNull()); rel();
    const d1 = within(await fDlg("Cook mode"));
    expect([qTxt("Lentils", d1), Boolean(txt("Black beans", d1))]).toEqual([null, true]); cleanup(); fm.mockImplementation(orig);
    for (const openFirst of [true, false]) {
      const step = boundaryOut(); render(<RecipeDetails recipe={dish()} />); await keepLentils(); tap("Cook");
      const d = openFirst ? within(await fDlg("Cook mode")) : null;
      if (d) expect(txt("Lentils", d)).toBeTruthy();
      await step(); const target = d ?? within(await fDlg("Cook mode"));
      await waitFor(() => expect(qTxt("Lentils", target)).toBeNull());
      expect(txt("Black beans", target)).toBeTruthy(); cleanup(); vi.useRealTimers();
    }

    render(<RecipeDetails recipe={dish()} />); await openSwap(); const use = await fBtn("Use Lentils");
    let r1!: () => void; let h1 = false; let reads = 0;
    const real = globalThis.fetch as (i: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", vi.fn((i: RequestInfo | URL, init?: RequestInit) => {
      if (String(i).includes("/api/foods/rules-version") && ++reads === 2) {
        const late = real(i, init); h1 = true; return new Promise<Response>((r) => { r1 = () => r(late); });
      }
      return real(i, init);
    }));
    fireEvent.click(use); await waitFor(() => expect(h1).toBe(true));
    act(() => { noteRulesToken(MOVED, USER); });
    await act(async () => { r1(); await new Promise((r) => setTimeout(r, 0)); });
    expect([Boolean(await fTxt(SWAPS_CLEARED)), qBtn("Reset swaps")]).toEqual([true, null]); cleanup();
    srv.token = MOVED; srv.answers = () => ({ token: MOVED, candidates: [c(LENTILS, MOVED), c(TOFU, MOVED)] });
    vi.stubGlobal("fetch", real); render(<RecipeDetails recipe={dish()} />); await openSwap();
    const use2 = await fBtn("Use Lentils"); let r2!: () => void; const gate = new Promise<void>((r) => { r2 = r; });
    vi.stubGlobal("fetch", vi.fn(async (i: RequestInfo | URL, init?: RequestInit) => { await gate; return real(i, init); }));
    fireEvent.click(use2); act(() => { noteRulesToken({ rulesVersion: 5, evidenceVersion: 5 }, USER); });
    expect([qBtn("Use Tofu"), qBtn("Use Lentils")]).toEqual([null, null]);
    await act(async () => { r2(); await new Promise((r) => setTimeout(r, 0)); });
    expect([Boolean(await fTxt(SWAPS_CLEARED)), btn("Swap Black beans").disabled]).toEqual([true, false]);
  });
});
