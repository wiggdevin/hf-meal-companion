// @vitest-environment jsdom
/** Phase 20 2a R5 (D10): Cook mode amounts, timers, wake-lock fallback, focus trap, and entry points. */
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import Sheet from "@/components/Sheet";
import CookMode, { SCREEN_MAY_LOCK, STEP_AMOUNTS_NOTE } from "@/components/cook/CookMode";
import { ONE_SERVING_NOTE, PLANNED_NOTE, RecipeCookButton, STEPS_UNAVAILABLE_NOTE, pinnedSteps } from "@/components/cook/CookButtons";
import SlotCook from "@/components/today/SlotCook";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { adaptRecipeServing, servingLines } from "@/lib/recipes/adapt";
import { recipeViewAmounts, selectionAmounts, withSwaps } from "@/lib/recipes/cook-amounts";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { btn, dlg, fDlg, fTxt, qBtn, qDlg, qTxt, tap, txt } from "./_dom";
import { acceptedSel, snapLine } from "./_support";
import { ingredient, recipe } from "./fixture";

const added: HTMLElement[] = [];
afterEach(() => { cleanup(); for (const n of added.splice(0)) n.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const DATE = "2026-12-11";
const stew = recipe({ servings: 4, ingredients: [ingredient({ seq: 2, name: "salt", quantity: 8, grams: 8 }),
  ingredient({ seq: 1, name: "beans", quantity: 400, grams: 400 })],
steps: [{ seq: 1, text: "Warm the pot." }, { seq: 2, text: "Simmer for 8 minutes." }, { seq: 3, text: "Fry 5 to 7 minutes per side." }] });
const mealId = `recipe:${stew.revisionId}`;
const sel = (id: string, over: Partial<AcceptedRecipeSelection> = {}) => acceptedSel({ id, localDate: DATE, slotId: "meal-2",
  recipeId: stew.recipeId, recipeRevisionId: stew.revisionId, recipeName: stew.name, servingFraction: 1.5,
  ingredientSnapshot: [snapLine(1, "beans", 150), snapLine(2, "salt", 3)], ...over });
const amts = (lines: { name: string; quantity: number }[]) => lines.map((l) => `${l.name} ${l.quantity}`);
const LENTIL = [{ seq: 1, foodRefId: "r", name: "Lentils",
  perGram: { protein: 0, carbs: 0, fat: 0, kcal: 0 }, token: { rulesVersion: 1, evidenceVersion: 1 } }];
const open = (onExit = vi.fn(), lines = servingLines(stew, 1), note?: string) => {
  render(<CookMode title="Bean stew" lines={lines} steps={stew.steps} note={note} onExit={onExit} />); return onExit;
};
const withWake = async (request: () => Promise<unknown>, run: () => Promise<void>) => {
  Object.defineProperty(navigator, "wakeLock", { value: { request: vi.fn(request) }, configurable: true });
  try { await run(); } finally { delete (navigator as { wakeLock?: unknown }).wakeLock; }
};
const live = (rows: AcceptedRecipeSelection[] | null, date = DATE, enabled = true) =>
  ({ accepted: rows ? { date, rows } : null, recipeAccessEnabled: enabled });

it("resolves recipe/selection amounts, swaps, pages, exits, and runs timers with Lock Screen opt-in", () => {
  const two = [sel("a"), sel("b", { slotId: "meal-3", ingredientSnapshot: [snapLine(1, "beans", 300)] })];
  const view = recipeViewAmounts(stew, [sel("a"), sel("x", { recipeRevisionId: "other" })], DATE);
  const adapted = adaptRecipeServing(stew, 1, { retainedFractionBySeq: { 1: 1, 2: 1 } });
  expect([recipeViewAmounts(stew, two, DATE), amts(recipeViewAmounts(stew, two, DATE).lines),
    [[], [sel("a", { localDate: "2026-12-12" })], [sel("a", { recipeRevisionId: "other" })], null]
      .map((r) => recipeViewAmounts(stew, r, DATE).basis), [view.basis, amts(view.lines)],
    servingLines(stew, 1).map(({ seq, quantity, grams }) => ({ seq, quantity, grams })),
    servingLines(stew, 1.5).map((l) => l.quantity), selectionAmounts(two, "missing"),
    amts(selectionAmounts(two, "a")!.lines), amts(selectionAmounts(two, "b")!.lines)]).toEqual([
    { basis: "one_serving", lines: servingLines(stew, 1) }, ["beans 100", "salt 2"],
    ["one_serving", "one_serving", "one_serving", "one_serving"], ["selection", ["beans 150", "salt 3"]],
    [...adapted.lines].sort((a, b) => a.seq - b.seq).map(({ seq, quantity, grams }) => ({ seq, quantity, grams })),
    [150, 3], null, ["beans 150", "salt 3"], ["beans 300"]]);
  const swapped = withSwaps(servingLines(stew, 1), LENTIL);
  expect([swapped[0], swapped[1]]).toEqual([expect.objectContaining({ name: "Lentils", swappedFrom: "beans", quantity: 100 }),
    expect.objectContaining({ name: "salt" })]);

  const onExit = open(vi.fn(), servingLines(stew, 1), ONE_SERVING_NOTE);
  expect([Boolean(dlg("Cook mode")), document.body.style.overflow, Boolean(txt(ONE_SERVING_NOTE)), Boolean(txt("beans")),
    btn("Back").hasAttribute("disabled")]).toEqual([true, "hidden", true, true, true]);
  tap("Start cooking"); expect([Boolean(txt("Step 1 of 3")), qBtn(/timer/)]).toEqual([true, null]);
  tap("Next"); expect(txt("Step 2 of 3")).toBeTruthy(); tap("Back"); expect(txt("Step 1 of 3")).toBeTruthy();
  fireEvent.keyDown(dlg(), { key: "Escape" }); tap("Close"); expect(onExit).toHaveBeenCalledTimes(2);
  cleanup(); expect(document.body.style.overflow).toBe("");
  open(vi.fn(), swapped); tap("Start cooking");
  expect([Boolean(txt("Use Lentils where a step says beans.")), Boolean(txt(STEP_AMOUNTS_NOTE))]).toEqual([true, true]);
  cleanup();

  vi.useFakeTimers(); const [showCookTimer, hideCookTimer] = [vi.fn(), vi.fn()];
  vi.stubGlobal("jadasNative", { showCookTimer, hideCookTimer }); open();
  tap("Start cooking"); tap("Next"); tap("Start 8 min timer");
  expect([showCookTimer.mock.calls.length, screen.getByRole("status").textContent]).toEqual([0, "8:00 left"]);
  const end = Date.now() + 8 * 60_000; tap("Show timer on Lock Screen");
  expect(showCookTimer).toHaveBeenCalledWith(end, 2, 3);
  act(() => { window.dispatchEvent(new CustomEvent("jados:cook-timer", { detail: { ok: true, end } })); });
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.getByRole("status").textContent).toBe("7:00 left"); tap("Next");
  expect([Boolean(btn("Start 5 min timer")), Boolean(txt("The step says 5 to 7 minutes."))]).toEqual([true, true]);
  tap("Back"); tap("Hide from Lock Screen"); expect(hideCookTimer).toHaveBeenCalledOnce();
  tap("Show timer on Lock Screen"); act(() => { vi.advanceTimersByTime(5_000); });
  expect([Boolean(txt(/Live Activity unavailable/)), Boolean(txt("6:55 left"))]).toEqual([true, true]);
  tap("Show timer on Lock Screen"); expect(showCookTimer).toHaveBeenCalledTimes(3);
  act(() => { vi.advanceTimersByTime(7 * 60_000); });
  expect(screen.getByRole("status").textContent).toBe("Timer done: 8 minutes");
});

it("handles wake lock states, focus trap/nested dialogs, SlotCook, and RecipeCookButton", async () => {
  open(); expect(txt(SCREEN_MAY_LOCK)).toBeTruthy(); cleanup();
  let refuse!: (e: Error) => void; let lose!: () => void; let grant!: (v: unknown) => void;
  await withWake(() => new Promise((_, rej) => { refuse = rej; }), async () => {
    open(); expect(qTxt(SCREEN_MAY_LOCK)).toBeNull();
    await act(async () => { refuse(new Error("NotAllowedError")); }); expect(txt(SCREEN_MAY_LOCK)).toBeTruthy();
  }); cleanup();
  const sentinel = { released: false, release: vi.fn(async () => undefined),
    addEventListener: (_: string, fn: () => void) => { lose = () => { sentinel.released = true; fn(); }; } };
  await withWake(async () => sentinel, async () => {
    open(); await waitFor(() => expect(navigator.wakeLock.request).toHaveBeenCalledWith("screen"));
    expect(qTxt(SCREEN_MAY_LOCK)).toBeNull(); act(() => { lose(); }); expect(txt(SCREEN_MAY_LOCK)).toBeTruthy();
  }); cleanup();
  const release = vi.fn(async () => undefined);
  await withWake(() => new Promise((res) => { grant = res; }), async () => {
    open(); act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(navigator.wakeLock.request).toHaveBeenCalledTimes(1);
    await act(async () => { grant({ released: false, release, addEventListener: vi.fn() }); });
    expect(qTxt(SCREEN_MAY_LOCK)).toBeNull(); cleanup(); expect(release).toHaveBeenCalled();
  });

  const mk = (t: string) => Object.assign(document.createElement("button"), { textContent: t });
  const [opener, outside] = [mk("Open Cook"), mk("Outside")];
  document.body.append(opener, outside); added.push(opener, outside); opener.focus();
  const [onExit, view] = [vi.fn(), render(<CookMode title="Bean stew" lines={servingLines(stew, 1)}
    steps={stew.steps} onExit={vi.fn()} />)];
  view.rerender(<CookMode title="Bean stew" lines={servingLines(stew, 1)} steps={stew.steps} onExit={onExit} />);
  const [close, start] = [btn("Close"), btn("Start cooking")];
  expect(document.activeElement).toBe(dlg()); start.focus();
  fireEvent.keyDown(start, { key: "Tab" }); expect(document.activeElement).toBe(close);
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(start);
  outside.focus(); fireEvent.keyDown(outside, { key: "Tab" }); expect(dlg().contains(document.activeElement)).toBe(true);
  const nested = document.createElement("div"); nested.setAttribute("role", "dialog");
  const field = document.createElement("input"); nested.append(field); document.body.append(nested); added.push(nested);
  fireEvent.keyDown(field, { key: "Escape" }); expect(onExit).not.toHaveBeenCalled();
  fireEvent.keyDown(document.body, { key: "Escape" }); expect(onExit).toHaveBeenCalledTimes(1);
  close.focus(); view.unmount(); expect(document.activeElement).toBe(opener);
  for (const n of added.splice(0)) n.remove();

  const [onSheetClose, onCookExit] = [vi.fn(), vi.fn()];
  render(<Sheet title="Plan" onClose={onSheetClose}><button type="button">Sheet action</button></Sheet>);
  open(onCookExit); const cook = within(dlg("Cook mode"));
  const [c2, s2] = [btn("Close", cook), btn("Start cooking", cook)];
  s2.focus(); fireEvent.keyDown(s2, { key: "Tab" }); expect(document.activeElement).toBe(c2);
  fireEvent.keyDown(c2, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(s2);
  fireEvent.keyDown(s2, { key: "Escape" }); expect([onCookExit.mock.calls.length, onSheetClose.mock.calls.length]).toEqual([1, 0]);
  cleanup();

  for (const [s, slotId] of [[live([sel("a")]), "meal-1"], [live(null), "meal-2"], [live([sel("a")], DATE, false), "meal-2"],
    [live([sel("a")], "2026-12-10"), "meal-2"]] as const) {
    expect(render(<SlotCook live={s} date={DATE} slotId={slotId} mealId={mealId} />).container.textContent).toBe(""); cleanup();
  }
  const pinned = [{ seq: 1, text: "Warm the pinned pot." }, { seq: 2, text: "Simmer the pinned stew." }];
  const v1 = render(<SlotCook live={live([sel("a", { slotId: "meal-1", ingredientSnapshot: [snapLine(1, "beans", 999)] }),
    sel("b", { steps: pinned })])} date={DATE} slotId="meal-2" mealId={mealId} />);
  tap(`Cook ${stew.name}`); expect([Boolean(txt(PLANNED_NOTE)), Boolean(txt("150 g")), qTxt("999 g")]).toEqual([true, true, null]);
  tap("Start cooking"); expect([Boolean(txt("Warm the pinned pot.")), qTxt("Warm the pot.")]).toEqual([true, null]);
  v1.rerender(<SlotCook live={live([sel("n", { localDate: "2026-12-12", steps: [pinned[0]],
    ingredientSnapshot: [snapLine(1, "beans", 222)] })], "2026-12-12")} date="2026-12-12" slotId="meal-2" mealId={mealId} />);
  expect(qDlg()).toBeNull(); tap(`Cook ${stew.name}`); expect(txt("222 g")).toBeTruthy();
  v1.rerender(<SlotCook live={live([sel("r", { localDate: "2026-12-12", steps: [pinned[0]] })], "2026-12-12")}
    date="2026-12-12" slotId="meal-2" mealId={mealId} />);
  expect(qDlg()).toBeNull(); cleanup();
  bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
  try {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ selections: [sel("b", { steps: [pinned[0]] })] })));
    const [read] = await loadAcceptedRecipeSelections(DATE, DATE);
    expect([read.steps, pinnedSteps(read)]).toEqual([[pinned[0]], [pinned[0]]]);
  } finally { unbindAccount(); }
  render(<SlotCook live={live([sel("b")])} date={DATE} slotId="meal-2" mealId={mealId} />); tap(`Cook ${stew.name}`);
  expect([Boolean(txt(`${PLANNED_NOTE} ${STEPS_UNAVAILABLE_NOTE}`)), qBtn("Start cooking"), Boolean(btn("Done")),
    pinnedSteps({ steps: [{ seq: 1, text: 2 }] as never }), pinnedSteps({ steps: [] })]).toEqual([true, null, true, null, null]);
  cleanup();

  const loadTwo = vi.fn(async () => [sel("a"), sel("b", { slotId: "meal-3" })]);
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={loadTwo} />);
  tap("Cook"); expect([Boolean(await fTxt(ONE_SERVING_NOTE)), loadTwo.mock.calls[0], Boolean(txt("100 g"))])
    .toEqual([true, [DATE, DATE], true]); cleanup();
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={async () => [sel("a")]} />);
  tap("Cook"); expect([Boolean(await fTxt(PLANNED_NOTE)), Boolean(txt("150 g"))]).toEqual([true, true]); cleanup();
  const recheck = vi.fn(async () => ({ version: -1, cleared: true }));
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={async () => []}
    swaps={{ swaps: LENTIL, version: 1, recheck }} />);
  tap("Cook"); expect([Boolean(await fDlg()), recheck.mock.calls.length > 0, qTxt("Lentils"), Boolean(txt("beans"))])
    .toEqual([true, true, null, true]);
});
