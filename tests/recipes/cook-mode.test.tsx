// @vitest-environment jsdom
/**
 * Phase 20 2a R5 (D10): Cook mode. Amounts come from the accepted snapshot chosen by selection id;
 * a recipe view uses it only when exactly one selection of the revision is on the date, else one
 * serving. Timers only where a step names a time. The wake-lock fallback line shows. Negatives first.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Sheet from "@/components/Sheet";
import CookMode, { SCREEN_MAY_LOCK, STEP_AMOUNTS_NOTE } from "@/components/cook/CookMode";
import { ONE_SERVING_NOTE, PLANNED_NOTE, RecipeCookButton, STEPS_UNAVAILABLE_NOTE, pinnedSteps } from "@/components/cook/CookButtons";
import SlotCook from "@/components/today/SlotCook";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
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

  it("only shares a deadline on request and remembers it across steps", () => {
    vi.useFakeTimers();
    const showCookTimer = vi.fn();
    const hideCookTimer = vi.fn();
    vi.stubGlobal("jadasNative", { showCookTimer, hideCookTimer });
    open();
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    click("Start cooking");
    click("Next");
    click("Start 8 min timer");
    expect(showCookTimer).not.toHaveBeenCalled();
    const end = Date.now() + 8 * 60_000;
    click("Show timer on Lock Screen");
    expect(showCookTimer).toHaveBeenCalledWith(end, 2, 3);
    act(() => { window.dispatchEvent(new CustomEvent("jados:cook-timer", { detail: { ok: true, end } })); });
    click("Next");
    click("Back");
    click("Hide from Lock Screen");
    expect(hideCookTimer).toHaveBeenCalledOnce();
    click("Show timer on Lock Screen");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText(/Live Activity unavailable/)).toBeTruthy();
    expect(screen.getByText("7:55 left")).toBeTruthy();
    click("Show timer on Lock Screen");
    expect(showCookTimer).toHaveBeenCalledTimes(3);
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
    expect(screen.getByText(SCREEN_MAY_LOCK)).toBeTruthy();
  });

  const withWakeLock = async (request: () => Promise<unknown>, run: () => Promise<void>) => {
    Object.defineProperty(navigator, "wakeLock", { value: { request: vi.fn(request) }, configurable: true });
    try { await run(); } finally { delete (navigator as unknown as { wakeLock?: unknown }).wakeLock; }
  };

  it("says the screen may lock when the wake lock is refused, and not while it is still asked (Sol WARN 12)", async () => {
    let refuse: (error: Error) => void = () => undefined;
    await withWakeLock(() => new Promise((_, reject) => { refuse = reject; }), async () => {
      open();
      expect(screen.queryByText(SCREEN_MAY_LOCK)).toBeNull();
      await act(async () => { refuse(new Error("NotAllowedError")); });
      expect(screen.getByText(SCREEN_MAY_LOCK)).toBeTruthy();
    });
  });

  it("says the screen may lock when a held lock is lost (Sol WARN 12)", async () => {
    let lose: () => void = () => undefined;
    const sentinel = { released: false, release: vi.fn(async () => undefined),
      addEventListener: (_: string, listener: () => void) => { lose = () => { sentinel.released = true; listener(); }; } };
    await withWakeLock(async () => sentinel, async () => {
      open();
      await waitFor(() => expect(navigator.wakeLock.request).toHaveBeenCalledWith("screen"));
      expect(screen.queryByText(SCREEN_MAY_LOCK)).toBeNull();
      act(() => { lose(); });
      expect(screen.getByText(SCREEN_MAY_LOCK)).toBeTruthy();
    });
  });

  it("keeps the screen on, with no fallback line, where the browser has a wake lock; one request at a time", async () => {
    const release = vi.fn(async () => undefined);
    let grant: (value: unknown) => void = () => undefined;
    await withWakeLock(() => new Promise((resolve) => { grant = resolve; }), async () => {
      open();
      // A return to view while the first request is out asks nothing more (one lock at most).
      act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(navigator.wakeLock.request).toHaveBeenCalledTimes(1);
      await act(async () => { grant({ released: false, release, addEventListener: vi.fn() }); });
      expect(screen.queryByText(SCREEN_MAY_LOCK)).toBeNull();
      cleanup();
      expect(release).toHaveBeenCalled();
    });
  });

  it("each step page repeats the swaps and that the amounts are the Ingredients page's (Sol WARN 8)", () => {
    const lines = withSwaps(servingLines(stew, 1), [{ seq: 1, foodRefId: "r", name: "Lentils",
      perGram: { protein: 0, carbs: 0, fat: 0, kcal: 0 }, token: { rulesVersion: 1, evidenceVersion: 1 } }]);
    render(<CookMode title="Bean stew" lines={lines} steps={stew.steps} onExit={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Start cooking" }));
    expect(screen.getByText("Use Lentils where a step says beans.")).toBeTruthy();
    expect(screen.getByText(STEP_AMOUNTS_NOTE)).toBeTruthy();
  });
});

describe("Cook mode keeps focus inside (Sol WARN 11)", () => {
  const added: HTMLElement[] = [];
  const openFrom = () => {
    const opener = document.createElement("button");
    opener.textContent = "Open Cook";
    const outside = document.createElement("button");
    outside.textContent = "Outside";
    document.body.append(opener, outside);
    added.push(opener, outside);
    opener.focus();
    const onExit = vi.fn();
    const view = render(<CookMode title="Bean stew" lines={servingLines(stew, 1)} steps={stew.steps} onExit={onExit} />);
    return { opener, outside, onExit, view };
  };
  afterEach(() => { cleanup(); for (const node of added.splice(0)) node.remove(); });

  it("Tab from the last control wraps to the first, Shift+Tab from the first to the last", () => {
    openFrom();
    const dialog = screen.getByRole("dialog");
    expect(document.activeElement).toBe(dialog);
    const close = screen.getByRole("button", { name: "Close" });
    const start = screen.getByRole("button", { name: "Start cooking" });
    start.focus();
    fireEvent.keyDown(start, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(start);
  });

  it("focus that escaped to the page is brought back in, and Escape there still leaves", () => {
    const { outside, onExit } = openFrom();
    outside.focus();
    fireEvent.keyDown(outside, { key: "Tab" });
    expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("an Escape inside a dialog opened over Cook is that dialog's", () => {
    const { onExit } = openFrom();
    const nested = document.createElement("div");
    nested.setAttribute("role", "dialog");
    const field = document.createElement("input");
    nested.append(field);
    document.body.append(nested);
    added.push(nested);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onExit).not.toHaveBeenCalled();
  });

  it("over an open Sheet, one Escape closes Cook only and Tab stays in Cook", () => {
    const onSheetClose = vi.fn();
    const onExit = vi.fn();
    render(<Sheet title="Plan" onClose={onSheetClose}><button type="button">Sheet action</button></Sheet>);
    render(<CookMode title="Bean stew" lines={servingLines(stew, 1)} steps={stew.steps} onExit={onExit} />);
    const cook = within(screen.getByRole("dialog", { name: "Cook mode" }));
    const close = cook.getByRole("button", { name: "Close" });
    const start = cook.getByRole("button", { name: "Start cooking" });
    start.focus();
    fireEvent.keyDown(start, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(start);
    fireEvent.keyDown(start, { key: "Escape" });
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onSheetClose).not.toHaveBeenCalled();
  });

  it("closing returns focus to what opened Cook", () => {
    const { opener, view } = openFrom();
    screen.getByRole("button", { name: "Close" }).focus();
    view.unmount();
    expect(document.activeElement).toBe(opener);
  });
});

describe("entry points", () => {
  const live = (rows: AcceptedRecipeSelection[] | null, date = DATE) =>
    ({ accepted: rows ? { date, rows } : null, recipeAccessEnabled: true });

  it("Today: no Cook without an accepted recipe meal in the slot, or with recipe access off", () => {
    const { container } = render(<SlotCook live={live([selection("a")])} date={DATE} slotId="meal-1"
      mealId={`recipe:${stew.revisionId}`} />);
    expect(container.textContent).toBe("");
    cleanup();
    const off = render(<SlotCook live={live(null)} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    expect(off.container.textContent).toBe("");
    cleanup();
    const disabled = render(<SlotCook live={{ ...live([selection("a")]), recipeAccessEnabled: false }} date={DATE}
      slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    expect(disabled.container.textContent).toBe("");
    cleanup();
    const otherDay = render(<SlotCook live={live([selection("a")], "2026-12-10")} date={DATE} slotId="meal-2"
      mealId={`recipe:${stew.revisionId}`} />);
    expect(otherDay.container.textContent).toBe("");
  });

  it("Today: opens that selection's snapshot, by id, with its pinned revision's steps (Sol WARN 8)", () => {
    const pinned = [{ seq: 1, text: "Warm the pinned pot." }, { seq: 2, text: "Simmer the pinned stew." }];
    const rows = [selection("a", { slotId: "meal-1", ingredientSnapshot: [snapshotLine(1, "beans", 999)] }),
      selection("b", { steps: pinned })];
    render(<SlotCook live={live(rows)} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    fireEvent.click(screen.getByRole("button", { name: `Cook ${stew.name}` }));
    expect(screen.getByRole("dialog", { name: "Cook mode" })).toBeTruthy();
    expect(screen.getByText(PLANNED_NOTE)).toBeTruthy();
    expect(screen.getByText("150 g")).toBeTruthy();
    expect(screen.queryByText("999 g")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start cooking" }));
    expect(screen.getByText("Warm the pinned pot.")).toBeTruthy();
    expect(screen.queryByText("Warm the pot.")).toBeNull();
  });

  it("Today: the phone's only reader of accepted rows keeps each row's pinned steps", async () => {
    bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    try {
      const pinned = [{ seq: 1, text: "Warm the pinned pot." }];
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ selections: [selection("b", { steps: pinned })] })));
      const [read] = await loadAcceptedRecipeSelections(DATE, DATE);
      expect(read.steps).toEqual(pinned);
      expect(pinnedSteps(read)).toEqual(pinned);
    } finally { unbindAccount(); }
  });

  it("Today: without pinned steps Cook shows the amounts and says the steps could not load, never another method", () => {
    render(<SlotCook live={live([selection("b")])} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    fireEvent.click(screen.getByRole("button", { name: `Cook ${stew.name}` }));
    expect(screen.getByText(`${PLANNED_NOTE} ${STEPS_UNAVAILABLE_NOTE}`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start cooking" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toBeTruthy();
    expect(pinnedSteps({ steps: [{ seq: 1, text: 2 }] as never })).toBeNull();
    expect(pinnedSteps({ steps: [] })).toBeNull();
  });

  it("Today: an open Cook closes when the day or the slot's selection changes (Sol WARN 9)", () => {
    const steps = [{ seq: 1, text: "Warm the pot." }];
    const first = selection("a", { steps });
    const view = render(<SlotCook live={live([first])} date={DATE} slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    fireEvent.click(screen.getByRole("button", { name: `Cook ${stew.name}` }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    // Another day with an accepted meal of the same recipe in the same slot: the old Cook never shows there.
    const next = selection("n", { localDate: "2026-12-12", steps, ingredientSnapshot: [snapshotLine(1, "beans", 222)] });
    view.rerender(<SlotCook live={live([next], "2026-12-12")} date="2026-12-12" slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: `Cook ${stew.name}` }));
    expect(screen.getByText("222 g")).toBeTruthy();
    // A replaced selection on the same day closes it too.
    const replaced = selection("r", { localDate: "2026-12-12", steps });
    view.rerender(<SlotCook live={live([replaced], "2026-12-12")} date="2026-12-12" slotId="meal-2" mealId={`recipe:${stew.revisionId}`} />);
    expect(screen.queryByRole("dialog")).toBeNull();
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
