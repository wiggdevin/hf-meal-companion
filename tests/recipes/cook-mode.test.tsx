// @vitest-environment jsdom
/**
 * Phase 20 2a R5 (D10): Cook mode. Amounts come from the accepted snapshot chosen by selection id;
 * a recipe view uses it only when exactly one selection of the revision is on the date, else one
 * serving. Timers only where a step names a time. The wake-lock fallback line shows. Negatives first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CookMode from "@/components/cook/CookMode";
import { NEWER_STEPS_NOTE, ONE_SERVING_NOTE, PLANNED_NOTE, RecipeCookButton, TodayCookButton } from "@/components/cook/CookButtons";
import { adaptRecipeServing, servingLines, type AdaptedLine } from "@/lib/recipes/adapt";
import { recipeViewAmounts, selectionAmounts, withSwaps } from "@/lib/recipes/cook-amounts";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { ingredient, recipe } from "./fixture";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const DATE = "2026-12-11";
const stew = recipe({ servings: 4, ingredients: [ingredient({ seq: 2, name: "salt", quantity: 8, grams: 8 }),
  ingredient({ seq: 1, name: "beans", quantity: 400, grams: 400 })],
steps: [{ seq: 1, text: "Warm the pot." }, { seq: 2, text: "Simmer for 8 minutes." }, { seq: 3, text: "Fry 5 to 7 minutes per side." }] });
const snapshotLine = (seq: number, name: string, quantity: number): AdaptedLine => ({ seq, name, foodRefId: null,
  foodDbId: null, foodRevisionId: null, quantity, unit: "g", grams: quantity, purchaseGrams: quantity, state: "raw" });
const selection = (id: string, over: Partial<AcceptedRecipeSelection> = {}): AcceptedRecipeSelection => ({
  id, localDate: DATE, slotId: "meal-2", recipeId: stew.recipeId, recipeRevisionId: stew.revisionId,
  recipeName: stew.name, servingFraction: 1.5, ingredientSnapshot: [snapshotLine(1, "beans", 150), snapshotLine(2, "salt", 3)],
  nutritionSnapshot: {}, exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1, ...over,
});
const amounts = (lines: { name: string; quantity: number }[]) => lines.map((line) => `${line.name} ${line.quantity}`);

describe("recipe view amounts fall back to one serving", () => {
  it("two selections of one revision on the date give one serving, never either snapshot", () => {
    const two = [selection("a"), selection("b", { slotId: "meal-3", ingredientSnapshot: [snapshotLine(1, "beans", 300)] })];
    expect(recipeViewAmounts(stew, two, DATE)).toEqual({ basis: "one_serving", lines: servingLines(stew, 1) });
    expect(amounts(recipeViewAmounts(stew, two, DATE).lines)).toEqual(["beans 100", "salt 2"]);
  });

  it("no selection, another date, another revision or a failed read give one serving", () => {
    for (const rows of [[], [selection("a", { localDate: "2026-12-12" })], [selection("a", { recipeRevisionId: "other" })], null]) {
      expect(recipeViewAmounts(stew, rows, DATE).basis).toBe("one_serving");
    }
  });

  it("exactly one selection of the revision on the date gives its snapshot", () => {
    const view = recipeViewAmounts(stew, [selection("a"), selection("x", { recipeRevisionId: "other" })], DATE);
    expect(view.basis).toBe("selection");
    expect(amounts(view.lines)).toEqual(["beans 150", "salt 3"]);
  });

  it("one serving uses adaptRecipeServing's formula (quantity × fraction ÷ servings)", () => {
    const adapted = adaptRecipeServing(stew, 1, { retainedFractionBySeq: { 1: 1, 2: 1 } });
    expect(servingLines(stew, 1).map(({ seq, quantity, grams }) => ({ seq, quantity, grams })))
      .toEqual([...adapted.lines].sort((a, b) => a.seq - b.seq).map(({ seq, quantity, grams }) => ({ seq, quantity, grams })));
    expect(servingLines(stew, 1.5).map((line) => line.quantity)).toEqual([150, 3]);
  });
});

describe("an accepted meal's amounts are chosen by selection id", () => {
  it("an unknown id gives none; each id gives its own snapshot", () => {
    const rows = [selection("a"), selection("b", { ingredientSnapshot: [snapshotLine(1, "beans", 300)] })];
    expect(selectionAmounts(rows, "missing")).toBeNull();
    expect(amounts(selectionAmounts(rows, "a")!.lines)).toEqual(["beans 150", "salt 3"]);
    expect(amounts(selectionAmounts(rows, "b")!.lines)).toEqual(["beans 300"]);
  });

  it("a swapped line keeps its amount and names its swap", () => {
    const lines = withSwaps(servingLines(stew, 1), [{ seq: 1, foodRefId: "r", name: "Lentils",
      perGram: { protein: 0, carbs: 0, fat: 0, kcal: 0 }, token: { rulesVersion: 1, evidenceVersion: 1 } }]);
    expect(lines[0]).toMatchObject({ name: "Lentils", swappedFrom: "beans", quantity: 100 });
    expect(lines[1]).toMatchObject({ name: "salt" });
  });
});

describe("Cook mode dialog", () => {
  const open = (onExit = vi.fn()) => {
    render(<CookMode title="Bean stew" lines={servingLines(stew, 1)} steps={stew.steps} note={ONE_SERVING_NOTE} onExit={onExit} />);
    return onExit;
  };

  it("a step with no time has no timer", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Start cooking" }));
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /timer/ })).toBeNull();
  });

  it("shows the ingredients first, then one step per page with Back and Next", () => {
    open();
    expect(screen.getByRole("dialog", { name: "Cook mode" })).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    expect(screen.getByText(ONE_SERVING_NOTE)).toBeTruthy();
    expect(screen.getByText("beans")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Start cooking" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Step 2 of 3")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByText("Step 1 of 3")).toBeTruthy();
  });

  it("a timer counts down, keeps running across pages and shows done", () => {
    vi.useFakeTimers();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Start cooking" }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(screen.getByRole("button", { name: "Start 8 min timer" }));
    expect(screen.getByRole("status").textContent).toBe("8:00 left");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByRole("status").textContent).toBe("7:00 left");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Start 5 min timer" })).toBeTruthy();
    expect(screen.getByText("The step says 5 to 7 minutes.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    act(() => { vi.advanceTimersByTime(7 * 60_000); });
    expect(screen.getByRole("status").textContent).toBe("Timer done: 8 minutes");
  });

  it("Escape and Close leave, and the page scrolls again", () => {
    const onExit = open();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onExit).toHaveBeenCalledTimes(2);
    cleanup();
    expect(document.body.style.overflow).toBe("");
  });

  it("says the screen may lock when the browser has no wake lock", () => {
    open();
    expect(screen.getByText("Your screen may lock while you cook.")).toBeTruthy();
  });

  it("keeps the screen on, with no fallback line, where the browser has a wake lock", async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release, addEventListener: vi.fn() }));
    Object.defineProperty(navigator, "wakeLock", { value: { request }, configurable: true });
    try {
      open();
      await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
      expect(screen.queryByText(/screen may lock/)).toBeNull();
      cleanup();
      expect(release).toHaveBeenCalled();
    } finally {
      delete (navigator as unknown as { wakeLock?: unknown }).wakeLock;
    }
  });
});

describe("entry points", () => {
  it("Today: no Cook without an accepted recipe meal in the slot", () => {
    const { container } = render(<TodayCookButton rows={[selection("a")]} date={DATE} slotId="meal-1"
      mealId={`recipe:${stew.revisionId}`} />);
    expect(container.textContent).toBe("");
    cleanup();
    const off = render(<TodayCookButton rows={null} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    expect(off.container.textContent).toBe("");
  });

  it("Today: opens that selection's snapshot, by id, and notes newer steps", async () => {
    const rows = [selection("a", { slotId: "meal-1", ingredientSnapshot: [snapshotLine(1, "beans", 999)] }), selection("b")];
    const readRecipe = vi.fn(async () => ({ revisionId: "stew-v2", steps: stew.steps }));
    render(<TodayCookButton rows={rows} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} readRecipe={readRecipe} />);
    fireEvent.click(screen.getByRole("button", { name: `Cook ${stew.name}` }));
    expect(await screen.findByRole("dialog", { name: "Cook mode" })).toBeTruthy();
    expect(readRecipe).toHaveBeenCalledWith(stew.recipeId);
    expect(screen.getByText(`${PLANNED_NOTE} ${NEWER_STEPS_NOTE}`)).toBeTruthy();
    expect(screen.getByText("150 g")).toBeTruthy();
    expect(screen.queryByText("999 g")).toBeNull();
  });

  it("recipe view: two selections of the revision on the date open one serving", async () => {
    const loadSelections = vi.fn(async () => [selection("a"), selection("b", { slotId: "meal-3" })]);
    render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={loadSelections} />);
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    expect(await screen.findByText(ONE_SERVING_NOTE)).toBeTruthy();
    expect(loadSelections).toHaveBeenCalledWith(DATE, DATE);
    expect(screen.getByText("100 g")).toBeTruthy();
  });

  it("recipe view: exactly one selection opens its snapshot", async () => {
    render(<RecipeCookButton recipe={stew} date={DATE}
      loadSelections={async () => [selection("a")]} />);
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    expect(await screen.findByText(PLANNED_NOTE)).toBeTruthy();
    expect(screen.getByText("150 g")).toBeTruthy();
  });

  it("recipe view: swaps whose re-check fails are cleared, never carried into Cook", async () => {
    const lentils = { seq: 1, foodRefId: "r", name: "Lentils", perGram: { protein: 0, carbs: 0, fat: 0, kcal: 0 },
      token: { rulesVersion: 1, evidenceVersion: 1 } };
    const recheck = vi.fn(async () => ({ version: -1, cleared: true }));
    render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={async () => []}
      swaps={{ swaps: [lentils], version: 1, recheck }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cook" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(recheck).toHaveBeenCalled();
    expect(screen.queryByText("Lentils")).toBeNull();
    expect(screen.getByText("beans")).toBeTruthy();
  });
});
