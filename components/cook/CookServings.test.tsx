// @vitest-environment jsdom
/** F-166: cook for more than one. Synthetic recipe only. */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ONE_SERVING_NOTE, PLANNED_NOTE, RecipeCookButton, TodayCookButton, servingsNote } from "@/components/cook/CookButtons";
import { MAX_SERVINGS, MIN_SERVINGS, scaleLines } from "@/components/cook/ServingsStepper";
import { servingLines } from "@/lib/recipes/adapt";
import { btn, dlg, fDlg, qBtn, qTxt, tap, txt } from "@/tests/recipes/_dom";
import { acceptedSel, snapLine } from "@/tests/recipes/_support";
import { ingredient, recipe } from "@/tests/recipes/fixture";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const DATE = "2026-12-11";
const stew = recipe({ servings: 4, ingredients: [ingredient({ seq: 1, name: "beans", quantity: 400, grams: 400 }),
  ingredient({ seq: 2, name: "bay leaf", quantity: 1.3, unit: "leaf", grams: null })] });
const planned = acceptedSel({ id: "a", localDate: DATE, recipeId: stew.recipeId, recipeRevisionId: stew.revisionId,
  recipeName: stew.name, ingredientSnapshot: [snapLine(1, "beans", 150)] });
const LENTIL = [{ seq: 1, foodRefId: "r", name: "Lentils",
  perGram: { protein: 0, carbs: 0, fat: 0, kcal: 0 }, token: { rulesVersion: 1, evidenceVersion: 1 } }];
const none = async () => [];
const amounts = () => screen.getAllByRole("listitem").map((li) => li.textContent);
const less = () => btn("Fewer servings"), more = () => btn("More servings");
const off = (el: HTMLElement) => el.hasAttribute("disabled");
const openCook = async () => { tap("Cook"); await fDlg(); };

it("scales every line from the base lines, exactly, with null grams left null", () => {
  const base = servingLines(stew, 1), before = structuredClone(base);
  for (let n = MIN_SERVINGS; n <= MAX_SERVINGS; n++) {
    expect(scaleLines(base, n).map((l) => [l.quantity, l.grams]))
      .toEqual(base.map((l) => [l.quantity * n, l.grams === null ? null : l.grams * n]));
  }
  expect([scaleLines(base, 1), base]).toEqual([before, before]);
  expect(scaleLines([], 3)).toEqual([]);
});

it("steps from 1 to 6, restates the note, restores 1 without drift, stores nothing and reopens at 1", async () => {
  const fetch = vi.fn(), setItem = vi.spyOn(Storage.prototype, "setItem"), before = structuredClone(stew);
  vi.stubGlobal("fetch", fetch);
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={none} />);
  await openCook();
  const one = amounts();
  expect([one, off(less()), off(more()), Boolean(txt(ONE_SERVING_NOTE))])
    .toEqual([["beans100 g", "bay leaf0.33 leaf"], true, false, true]);
  for (const b of [less(), more()]) expect(b.className).toMatch(/\bh-11\b.*\bw-11\b/);
  more().focus(); tap("More servings"); tap("More servings");
  expect([amounts()[0], Boolean(txt(servingsNote(3))), qTxt(ONE_SERVING_NOTE)]).toEqual(["beans300 g", true, null]);
  expect(servingsNote(3)).toBe(
    "Amounts for 3 servings. Step text and cooking times are for one serving or the whole recipe and do not change.");
  for (let i = 0; i < 6; i++) fireEvent.click(more());
  expect([amounts()[0], off(more()), off(less())]).toEqual(["beans600 g", true, false]);
  for (let i = 0; i < 6; i++) fireEvent.click(less());
  expect([amounts(), off(less()), Boolean(txt(ONE_SERVING_NOTE))]).toEqual([one, true, true]);
  tap("More servings"); tap("Close"); await openCook();
  expect([amounts(), off(less())]).toEqual([one, true]);
  expect([fetch.mock.calls.length, setItem.mock.calls.length, stew]).toEqual([0, 0, before]);
  setItem.mockRestore();
});

it("moves focus off a button that reaches a limit, and the focus trap still wraps", async () => {
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={none} />);
  await openCook();
  for (const [press, other, times] of [["More servings", less, 5], ["Fewer servings", more, 5]] as const) {
    btn(press).focus();
    for (let i = 0; i < times; i++) tap(press);
    expect(document.activeElement).toBe(other());
    const start = btn("Start cooking"), close = btn("Close");
    start.focus(); fireEvent.keyDown(start, { key: "Tab" }); expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true }); expect(document.activeElement).toBe(start);
  }
  tap("Start cooking"); expect(qBtn("More servings")).toBeNull();
  fireEvent.keyDown(dlg(), { key: "Escape" });
});

it("scales before swapping and keeps the swaps-cleared note", async () => {
  const kept = vi.fn(async () => ({ version: 1, cleared: false }));
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={none}
    swaps={{ swaps: LENTIL, version: 1, recheck: kept }} />);
  await openCook(); tap("More servings"); tap("More servings");
  expect(amounts()[0]).toBe("LentilsSwapped for beans300 g");
  cleanup();
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={none}
    swaps={{ swaps: LENTIL, version: 1, recheck: async () => ({ version: -1, cleared: true }) }} />);
  await openCook(); tap("More servings");
  expect(txt(`${servingsNote(2)} Your swaps were cleared: they could not be checked against your current food rules.`))
    .toBeTruthy();
  expect([qTxt("Lentils"), amounts()[0]]).toEqual([null, "beans200 g"]);
});

it("offers the control when the plan cannot be read (offline or a server error)", async () => {
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={async () => { throw new Error("offline"); }} />);
  await openCook(); tap("More servings");
  expect(amounts()[0]).toBe("beans200 g");
});

it("shows no control for a planned serving, on Today, or with no ingredients", async () => {
  render(<RecipeCookButton recipe={stew} date={DATE} loadSelections={async () => [planned]} />);
  await openCook();
  expect([Boolean(txt(PLANNED_NOTE)), qBtn("More servings"), amounts()]).toEqual([true, null, ["beans150 g"]]);
  cleanup();
  render(<TodayCookButton rows={[planned]} selection={planned} />);
  tap(`Cook ${stew.name}`);
  expect([Boolean(txt(new RegExp(PLANNED_NOTE))), qBtn("More servings"), amounts()]).toEqual([true, null, ["beans150 g"]]);
  cleanup();
  render(<RecipeCookButton recipe={recipe({ ingredients: [] })} date={DATE} loadSelections={none} />);
  await openCook();
  expect(qBtn("More servings")).toBeNull();
});
