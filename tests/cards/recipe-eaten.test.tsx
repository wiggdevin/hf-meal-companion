// @vitest-environment jsdom
/** Recipe eaten confirmation, rule-mark handling, and preview display rounding/evidence details. */
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import RecipeEatenConfirm from "@/components/RecipeEatenConfirm";
import RecipePlanFlow from "@/components/RecipePlanFlow";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { noteRulesToken, resetFoodRulesMemoryForTests } from "@/lib/foods/rules-epoch";
import { RECIPE_RECHECK, RECIPE_UNCHECKED } from "@/lib/foods/rule-marks";
import { pilotRecipes } from "@/lib/recipe-catalog/pilot";
import { distinctEvidenceIssues } from "@/lib/recipes/preview-display";
import { phoneRulesKey } from "@/lib/recipes/recipe-freshness";
import type { AcceptedRecipeSelection, RecipePreviewResult } from "@/lib/shopping/preview-contract";
import type { RuleMark } from "@/lib/types";
import { btn, clickBtn, findBtn, noop, remount } from "./_kit";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), accept: vi.fn(), saveEaten: vi.fn(), read: vi.fn(), recipe: vi.fn() }));
vi.mock("@/lib/recipe-plan-client", () => ({ previewRecipePlan: mocks.preview, acceptRecipePlan: mocks.accept }));
vi.mock("@/lib/plan-day-client", () => ({ saveRecipeEatenSlot: mocks.saveEaten }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: mocks.read }));
vi.mock("@/lib/recipe-catalog-client", async (orig) => ({ ...(await orig<typeof import("@/lib/recipe-catalog-client")>()), getCatalogRecipe: mocks.recipe }));

const ACCT = "11111111-1111-4111-8111-111111111111";
const ACCT_2 = "22222222-2222-4222-8222-222222222222";
const snap = (kcal: number, protein: number, carbs: number, fat: number) =>
  Object.fromEntries(Object.entries({ kcal, protein, carbs, fat }).map(([k, value]) => [k, { value, status: "estimated" as const, sourceRevisionId: null }]));
const makeSel = (over: Partial<AcceptedRecipeSelection> = {}) => ({
  id: "accepted", localDate: "2026-09-27", slotId: "meal-3", recipeId: "recipe", recipeRevisionId: "recipe-v1",
  recipeName: "Stew", servingFraction: 1, nutritionSnapshot: snap(300, 20, 40, 8), ingredientSnapshot: [],
  exactFitAvailable: false, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ...over,
}) as AcceptedRecipeSelection;
const published = (ruleMark: RuleMark | null, revisionId = "recipe-v1") => ({
  revisionId, ruleMark, ruleMarkRulesKey: phoneRulesKey(),
  ingredients: [{ seq: 1, name: "Beans", foodRefId: "beans", foodDbId: null, catalogFoodRevisionId: 1 }],
});
const BLOCKED: RuleMark = { verdict: "blocked", reason: "Peanut sauce has peanut, which your rules exclude." };
const UNCHECKED: RuleMark = { verdict: "unknown", reason: "This recipe could not be checked against your current food rules." };
const CONFIRM = "Confirm eaten amount";
const ruleStatus = () => document.querySelector("[data-recipe-rule-status]")?.textContent;
const setServings = (v: string) => fireEvent.change(screen.getByRole("spinbutton", { name: "Servings eaten" }), { target: { value: v } });

beforeEach(() => {
  unbindAccount(); markAccountReady(bindAccount(ACCT));
  mocks.preview.mockReset(); mocks.accept.mockReset();
  mocks.saveEaten.mockReset().mockResolvedValue({});
  mocks.read.mockReset().mockResolvedValue([makeSel()]);
  mocks.recipe.mockReset().mockReturnValue(new Promise(() => undefined));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); unbindAccount(); localStorage.clear(); });

describe("RecipeEatenConfirm", () => {
  const sel = makeSel();
  it("confirms under StrictMode, saves one portion, and scales a quarter serving immutably", async () => {
    const onLogged = vi.fn();
    render(<StrictMode><RecipeEatenConfirm selection={sel} currentSelection={sel} date={sel.localDate} slotId="meal-3" onClose={noop} onLogged={onLogged} /></StrictMode>);
    expect(screen.getByRole("spinbutton", { name: "Servings eaten" })).toHaveProperty("value", "1");
    clickBtn(CONFIRM);
    await waitFor(() => expect(onLogged).toHaveBeenCalledOnce());
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.read).toHaveBeenCalledWith("2026-09-27", "2026-09-27");
    expect(mocks.saveEaten).toHaveBeenCalledWith("2026-09-27", "meal-3", sel, 1, expect.any(String));
    const accepted = makeSel({ servingFraction: 1.7847,
      nutritionSnapshot: Object.fromEntries(Object.entries(sel.nutritionSnapshot).map(([k, v]) => [k, { ...v, value: v.value! * 1.7847 }])) });
    const original = structuredClone(accepted);
    mocks.saveEaten.mockClear(); mocks.read.mockResolvedValue([accepted]);
    remount(<RecipeEatenConfirm selection={accepted} date={accepted.localDate} slotId="meal-3" onClose={noop} onLogged={noop} />);
    setServings("0.25");
    expect(screen.getByText(/Nutrition scaled from your accepted portion/).textContent).toContain("75 calories");
    clickBtn(CONFIRM); await waitFor(() => expect(mocks.saveEaten).toHaveBeenCalledOnce());
    expect(mocks.preview).not.toHaveBeenCalled(); expect(mocks.accept).not.toHaveBeenCalled();
    expect(mocks.saveEaten.mock.calls[0][3]).toBe(0.25); expect(accepted).toEqual(original);
  });
  it("closes without writing when a replacement selection lands before, on refresh, or during validation", async () => {
    const onClose = vi.fn();
    mocks.read.mockResolvedValueOnce([makeSel({ id: "new-accepted", servingFraction: 1.5 })]);
    render(<RecipeEatenConfirm selection={sel} currentSelection={sel} date={sel.localDate} slotId="meal-3" onClose={onClose} onLogged={noop} />);
    clickBtn(CONFIRM); await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(mocks.saveEaten).not.toHaveBeenCalled();
    const v2 = remount(<RecipeEatenConfirm selection={sel} currentSelection={sel} date={sel.localDate} slotId="meal-3" onClose={onClose} onLogged={noop} />);
    v2.rerender(<RecipeEatenConfirm selection={sel} currentSelection={makeSel({ id: "new-accepted" })} date={sel.localDate} slotId="meal-3" onClose={onClose} onLogged={noop} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
    let finish!: (rows: AcceptedRecipeSelection[]) => void;
    mocks.read.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const v3 = remount(<RecipeEatenConfirm selection={sel} currentSelection={sel} date={sel.localDate} slotId="meal-3" onClose={onClose} onLogged={noop} />);
    clickBtn(CONFIRM); await waitFor(() => expect(mocks.read).toHaveBeenCalledTimes(2));
    v3.rerender(<RecipeEatenConfirm selection={sel} currentSelection={makeSel({ id: "replacement" })} date={sel.localDate} slotId="meal-3" onClose={onClose} onLogged={noop} />);
    finish([sel]); await waitFor(() => expect(onClose).toHaveBeenCalledTimes(3));
    expect(mocks.saveEaten).not.toHaveBeenCalled();
  });
  it("retries with the same idempotency key, rejects missing nutrition, and drops stale account writes", async () => {
    mocks.saveEaten.mockRejectedValueOnce(new Error("Offline"));
    const onLogged = vi.fn();
    render(<RecipeEatenConfirm selection={sel} date={sel.localDate} slotId="meal-3" onClose={noop} onLogged={onLogged} />);
    setServings("0.25"); clickBtn(CONFIRM); await screen.findByRole("alert");
    expect(onLogged).not.toHaveBeenCalled();
    clickBtn(CONFIRM); await waitFor(() => expect(onLogged).toHaveBeenCalledOnce());
    expect(mocks.saveEaten).toHaveBeenCalledTimes(2);
    expect(mocks.saveEaten.mock.calls[1][4]).toBe(mocks.saveEaten.mock.calls[0][4]);
    expect(mocks.preview).not.toHaveBeenCalled(); expect(mocks.accept).not.toHaveBeenCalled();
    const bad = makeSel({ nutritionSnapshot: { ...sel.nutritionSnapshot, carbs: { value: null, status: "unknown", sourceRevisionId: null } } });
    remount(<RecipeEatenConfirm selection={bad} date={sel.localDate} slotId="meal-3" onClose={noop} onLogged={noop} />);
    clickBtn(CONFIRM);
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "This accepted portion has missing nutrition. Log the foods you ate instead.");
    expect(mocks.saveEaten).toHaveBeenCalledTimes(2);
    let finish!: (value: object) => void;
    mocks.saveEaten.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const onOther = vi.fn();
    remount(<RecipeEatenConfirm selection={sel} date={sel.localDate} slotId="meal-3" onClose={noop} onLogged={onOther} />);
    clickBtn(CONFIRM); await waitFor(() => expect(mocks.saveEaten).toHaveBeenCalledTimes(3));
    unbindAccount(); markAccountReady(bindAccount(ACCT_2)); finish({});
    await waitFor(() => expect(btn(CONFIRM)).toHaveProperty("disabled", false));
    expect(onOther).not.toHaveBeenCalled();
  });
});

describe("RecipeEatenConfirm rule marks", () => {
  const held = makeSel({ localDate: "2026-10-05", slotId: "meal-2", recipeName: "Satay bowl", nutritionSnapshot: snap(500, 30, 50, 18),
    ingredientSnapshot: [{ seq: 1, name: "Beans", foodRefId: "beans", foodDbId: null, foodRevisionId: 1 }] } as Partial<AcceptedRecipeSelection>);
  const sheet = (ruleMark?: RuleMark | null, override: AcceptedRecipeSelection = held) => {
    const [onLogged, onClose] = [vi.fn(), vi.fn()];
    mocks.read.mockResolvedValue([override]);
    remount(<RecipeEatenConfirm selection={override} date={override.localDate} slotId="meal-2" ruleMark={ruleMark} onClose={onClose} onLogged={onLogged} />);
    return { onLogged, onClose };
  };
  it("shows slot mark before logging, stays open on blocked/unknown, and closes on clear", async () => {
    mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: null });
    const pre = sheet(BLOCKED);
    expect(document.querySelector("[data-recipe-rule-mark]")?.textContent).toContain(BLOCKED.reason);
    expect(ruleStatus()).toBe(""); expect(btn(CONFIRM)).toHaveProperty("disabled", false);
    clickBtn(CONFIRM); await waitFor(() => expect(pre.onLogged).toHaveBeenCalledOnce());
    mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: BLOCKED });
    const blocked = sheet(null);
    const ann = document.querySelector("[data-recipe-rule-status]") as HTMLElement;
    expect(ann.getAttribute("role")).toBe("status");
    const primary = btn(CONFIRM); clickBtn(CONFIRM);
    await waitFor(() => expect(btn("Done")).toBe(primary));
    expect(primary.getAttribute("data-status")).toBe("success");
    expect(screen.getAllByRole("status").map((r) => r.textContent)).toEqual(expect.arrayContaining(["Logged", `Off your rules: ${BLOCKED.reason}`]));
    expect(document.querySelector("[data-recipe-rule-status]")).toBe(ann);
    expect(document.querySelector("[data-recipe-rule-mark]")?.getAttribute("data-recipe-rule-mark")).toBe("blocked");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(blocked.onLogged).not.toHaveBeenCalled();
    fireEvent.click(primary); expect(blocked.onLogged).toHaveBeenCalledOnce(); expect(blocked.onClose).not.toHaveBeenCalled();
    mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: UNCHECKED });
    const unk = sheet(undefined); clickBtn(CONFIRM); await findBtn("Done");
    expect(ruleStatus()).toBe(`Check: ${UNCHECKED.reason}`);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(unk.onLogged).toHaveBeenCalledOnce()); expect(unk.onClose).not.toHaveBeenCalled();
    mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: null });
    const clean = sheet(null); clickBtn(CONFIRM); await waitFor(() => expect(clean.onLogged).toHaveBeenCalledOnce());
    expect(document.querySelector("[data-recipe-rule-mark]")).toBeNull();
  });
  it.each([false, true])("flags clear answer invalidated by rule token change (first=%s)", async (first) => {
    if (first) resetFoodRulesMemoryForTests();
    else noteRulesToken({ rulesVersion: 7, evidenceVersion: 3 }, ACCT);
    mocks.saveEaten.mockImplementation(async () => { noteRulesToken({ rulesVersion: 8, evidenceVersion: 3 }, ACCT); return { day: {}, ruleMark: null }; });
    const { onLogged } = sheet(null); clickBtn(CONFIRM); await findBtn("Done");
    expect(ruleStatus()).toBe(`Check: ${RECIPE_RECHECK}`); expect(onLogged).not.toHaveBeenCalled();
  });
  it.each([
    ["clear", null, "", "recipe-v1"], ["blocked", BLOCKED, `Off your rules: ${BLOCKED.reason}`, "recipe-v1"],
    ["another revision", null, `Check: ${RECIPE_UNCHECKED}`, "recipe-v2"],
  ] as const)("re-reads the recipe after a rule change (%s) with one write", async (_l, mark, says, rev) => {
    mocks.saveEaten.mockImplementation(async () => {
      noteRulesToken({ rulesVersion: 900 + says.length + rev.length, evidenceVersion: 3 }, ACCT);
      return { day: {}, ruleMark: null };
    });
    mocks.recipe.mockImplementation(async () => published(mark, rev));
    const { onLogged } = sheet(null); clickBtn(CONFIRM); await findBtn("Done");
    await waitFor(() => expect(ruleStatus()).toBe(says));
    expect(mocks.recipe.mock.calls[0][0]).toBe("recipe"); expect(mocks.saveEaten).toHaveBeenCalledOnce();
    clickBtn("Done"); expect(onLogged).toHaveBeenCalledOnce();
  });
  it.each([["clear", null, `Check: ${RECIPE_UNCHECKED}`], ["blocked", BLOCKED, `Off your rules: ${BLOCKED.reason}`]] as const)(
    "a %s recipe does not clear a substitute that was eaten", async (_l, mark, says) => {
      const sub = makeSel({
        ...held,
        ingredientSnapshot: [{ seq: 1, name: "Peanuts", foodRefId: "peanuts", foodDbId: null, foodRevisionId: 2 }],
      } as Partial<AcceptedRecipeSelection>);
      mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: UNCHECKED });
      mocks.recipe.mockImplementation(async () => published(mark));
      sheet(undefined, sub); clickBtn(CONFIRM); await findBtn("Done");
      act(() => noteRulesToken({ rulesVersion: mark ? 3002 : 3001, evidenceVersion: 3 }, ACCT));
      await waitFor(() => expect(mocks.recipe).toHaveBeenCalled());
      await waitFor(() => expect(ruleStatus()).toBe(says));
    });
  it("never passes a clear answer over an Avoid made on this phone (B4b)", async () => {
    localStorage.setItem("meal-companion:food-pref-refs", JSON.stringify({ [ACCT]: { "membership:noodles": { status: "avoid", note: null, rev: 1 } } }));
    mocks.saveEaten.mockResolvedValue({ day: {}, ruleMark: null });
    sheet(null, makeSel({ ...held, ingredientSnapshot: [{ seq: 1, name: "Noodles" }] } as Partial<AcceptedRecipeSelection>));
    clickBtn(CONFIRM); await findBtn("Done");
    expect(ruleStatus()).toBe("Off your rules: Noodles is on your Avoid list.");
  });
});

it("rounds visible preview nutrition, labels gap direction and deduplicates evidence details", async () => {
  const recipe = { ...pilotRecipes()[0], eligibility: { status: "eligible" as const, reasons: [] } };
  const issues = ["kcal", "protein", "carbs", "fat"].map(() => ({ code: "retention_unknown", message: "Retained amount for onion is unknown.", ingredientSeq: 1 }));
  mocks.preview.mockResolvedValue({
    previewId: "proof", recipe, servingFraction: 1.7847,
    ingredientSnapshot: [{
      seq: 1, name: "Onion", foodRefId: null, foodDbId: "onion", foodRevisionId: null,
      quantity: 8.9235, unit: "g", grams: 8.9235, purchaseGrams: null, state: "raw",
    }],
    nutritionSnapshot: snap(593.9928, 40.6666666667, 52.3333, 11.1234), gap: { kcal: 93.9928, protein: -4.3333, carbs: 0, fat: null },
    mealTarget: { kcal: 500.6666666667, protein: 45, carbs: 52.3333, fat: 12 }, exactFitAvailable: false, approximateFitAvailable: true, evidenceIssues: issues,
    authority: { targetRevisionId: "target", targetRevision: 1, rulesFingerprint: "rules", planRevision: 1, stateRevision: 1 },
  } as RecipePreviewResult);
  render(<RecipePlanFlow recipe={recipe} onClose={noop} />);
  clickBtn("Preview portion"); await screen.findByLabelText("Portion preview");
  const copy = [
    /Suggested amount: 1.78 servings/, /8.92 g/,
    /594 kcal · estimated · 94 kcal above target/,
    /40.7 g · estimated · 4.3 g below target/,
    /Cooked nutrient retention is not measured/,
  ];
  for (const re of copy) expect(screen.getByText(re)).toBeTruthy();
  fireEvent.click(screen.getByText("Evidence details"));
  expect(screen.getAllByText("Retained amount for onion is unknown.")).toHaveLength(1);
  expect(distinctEvidenceIssues(issues)).toHaveLength(1);
});
