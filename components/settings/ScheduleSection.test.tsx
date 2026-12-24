// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { defaultStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { attr, btn, hasAll, qbtn, qs, role, tap } from "@/tests/helpers/coloc/components/_helpers-b";

const loadAccepted = vi.hoisted(() => vi.fn<() => Promise<AcceptedRecipeSelection[]>>());
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: loadAccepted }));
const TODAY = "2026-10-05"; // Monday
vi.mock("@/lib/settings/date", async (orig) => ({
  ...(await orig<typeof import("@/lib/settings/date")>()), todayIso: () => TODAY,
}));
import ScheduleSection from "@/components/settings/ScheduleSection";

const known = (value: number) => ({ value, status: "known" as const, sourceRevisionId: 1 });
const accepted = (localDate: string, slotId: string, recipeName: string): AcceptedRecipeSelection => ({
  id: `sel-${localDate}-${slotId}`, recipeId: "recipe-1", recipeRevisionId: "rev-1", servingFraction: 1,
  ingredientSnapshot: [], exactFitAvailable: true, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1,
  nutritionSnapshot: { kcal: known(520), protein: known(38), carbs: known(50), fat: known(18) }, localDate, slotId, recipeName,
});
const makeStore = (n: number, mutate?: (s: Store) => void): Store => {
  const s = defaultStore(); s.settings.mealsPerDay = n; mutate?.(s); return s;
};
const cardText = () => role("region", "Meals per day").textContent ?? "";
function renderSchedule(opts: { mealsPerDay?: number; store?: Store; onChange?: (n: number) => void } = {}) {
  const n = opts.mealsPerDay ?? 3, store = opts.store ?? makeStore(n), onChange = opts.onChange ?? vi.fn();
  const ui = (count: number, s: Store) => <MotionConfig reducedMotion="always">
    <ScheduleSection shiftMinutes={0} slotTimes={{}} mealsPerDay={count} activeTargetProfile={s.settings.activeTargetProfile}
      store={s} onMealsPerDayChange={onChange} onShiftChange={() => {}} onSlotTimeChange={() => {}} />
  </MotionConfig>;
  return { ...render(ui(n, store)), ui, onChange };
}
beforeEach(() => { unbindAccount(); bindAccount("user-test"); loadAccepted.mockReset().mockResolvedValue([]); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("ScheduleSection meals-per-day confirmation preview (JA-004)", () => {
  it("stages a draft, commits once with live-region update, and discards on Keep or return", () => {
    const onChange = vi.fn();
    renderSchedule({ onChange }); tap("More meals", 2);
    expect([onChange.mock.calls.length, screen.queryByLabelText("Meal 4 time")]).toEqual([0, null]);
    expect([Boolean(btn("Change to 5 meals")), Boolean(btn("Keep 3 meals"))]).toEqual([true, true]);
    tap("Keep 3 meals"); expect(qbtn("Change to 5 meals")).toBeNull();
    tap("More meals"); expect(btn("Change to 4 meals")).toBeTruthy();
    tap("Fewer meals"); expect([qbtn("Change to 4 meals"), onChange.mock.calls.length]).toEqual([null, 0]);
    cleanup();
    const onCommit = vi.fn();
    function Harness() {
      const [meals, setMeals] = useState(3);
      return <MotionConfig reducedMotion="always">
        <ScheduleSection shiftMinutes={0} slotTimes={{}} mealsPerDay={meals} store={makeStore(meals)}
          onMealsPerDayChange={(next) => { onCommit(next); setMeals(next); }} onShiftChange={() => {}} onSlotTimeChange={() => {}} />
      </MotionConfig>;
    }
    render(<Harness />);
    const out = qs("output", role("group", "Meals per day"));
    expect(attr(out, "aria-live")).toBe("polite");
    tap("More meals", 2); const draft = out?.textContent ?? ""; expect(draft).toContain("5");
    tap("Change to 5 meals");
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(5);
    expect([qbtn("Change to 5 meals"), out?.textContent?.includes("5"), out?.textContent !== draft]).toEqual([null, true, true]);
  });

  it("reads out the day shift and keeps focus when Reset or Clear leaves the screen", () => {
    function Harness() {
      const [shift, setShift] = useState(0), [times, setTimes] = useState<Record<string, string>>({ "meal-1": "08:00" });
      return <ScheduleSection shiftMinutes={shift} slotTimes={times} mealsPerDay={3} store={makeStore(3)} onShiftChange={setShift}
        onSlotTimeChange={(id) => setTimes(({ [id]: _gone, ...rest }) => rest)} />;
    }
    render(<Harness />);
    const label = screen.getByText("On schedule"); expect(attr(label, "aria-live")).toBe("polite");
    tap("Shift the day later", 2); expect(label.textContent).toBe("30 minutes later");
    btn("Reset to on schedule").focus(); tap("Reset to on schedule");
    expect([label.textContent, qbtn("Reset to on schedule")]).toEqual(["On schedule", null]);
    expect(document.activeElement).toBe(btn("Shift the day later"));
    btn("Clear Meal 1 override").focus(); tap("Clear Meal 1 override");
    expect([qbtn("Clear Meal 1 override"), document.activeElement]).toEqual([null, screen.getByText("Meal 1", { selector: "label" })]);
  });

  it("previews added meals (3->5) and removed meals (5->3) with times and no macro claims", async () => {
    const macroRe = /\b(kcal|calori\w*|protein|carbs?|fat|macros?)\b/i;
    renderSchedule({ mealsPerDay: 3 }); tap("More meals", 2);
    hasAll(cardText(), ["Meal 4", "4:30 pm", "Meal 5", "7:30 pm"]);
    expect([/today/i, /eaten|logged/i, /stay/i].every((r) => r.test(cardText()))).toBe(true);
    expect(cardText()).not.toMatch(macroRe);
    cleanup(); renderSchedule({ mealsPerDay: 5 }); tap("Fewer meals", 2);
    await waitFor(() => expect(cardText()).toMatch(/no placed dishes or edits/i));
    hasAll(cardText(), ["Meal 4", "4:30 pm", "Meal 5", "7:30 pm"]);
    expect(cardText()).not.toMatch(macroRe);
  });

  it("names a server placed dish by day name and confirms an eaten meal today stays", async () => {
    loadAccepted.mockResolvedValue([accepted("2026-10-08", "meal-4", "Teriyaki salmon bowl")]);
    renderSchedule({ mealsPerDay: 5 }); tap("Fewer meals", 2);
    await waitFor(() => expect(cardText()).toContain("Teriyaki salmon bowl"));
    hasAll(cardText(), ["Thursday", "Meal 4"]);
    expect(cardText()).not.toMatch(/no placed dishes or edits/i);
    cleanup(); loadAccepted.mockResolvedValue([]);
    const store = makeStore(5, (s) => {
      s.days[TODAY] = { date: TODAY, eaten: { "meal-4": "2026-10-05T16:35:00.000Z" },
        itemOverrides: { "meal-4": { baseMealId: null, title: "Greek yogurt bowl", components: [
          { name: "Roast chicken bowl", qty: 1, unit: "whole", role: "protein",
            macros: { kcal: 420, protein: 42, carbs: 30, fat: 12 } },
        ] } } };
    });
    renderSchedule({ mealsPerDay: 5, store }); tap("Fewer meals", 2);
    await waitFor(() => expect(loadAccepted).toHaveBeenCalled());
    hasAll(cardText(), ["Today", "Greek yogurt bowl"]); expect(cardText()).toMatch(/stay/i);
  });

  it.each([
    ["pending", "read is pending"],
    ["offline", "read fails"],
  ] as const)("$1: handles %s accepted-recipes read safely and allows confirm", async (mode, _label) => {
    let resolvePending!: (rows: AcceptedRecipeSelection[]) => void;
    if (mode === "pending") loadAccepted.mockImplementation(() => new Promise((r) => { resolvePending = r; }));
    else loadAccepted.mockRejectedValue(new Error("offline"));
    const onChange = vi.fn();
    renderSchedule({ mealsPerDay: 5, onChange }); tap("Fewer meals", 2);
    await waitFor(() => expect(cardText()).toMatch(mode === "pending" ? /could not be checked yet/i : /could not be checked/i));
    expect(cardText()).not.toMatch(/no placed dishes or edits|nothing is affected/i);
    const confirm = btn("Change to 3 meals") as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm); expect(onChange).toHaveBeenCalledExactlyOnceWith(3);
    if (mode === "pending") await act(async () => { resolvePending([]); });
  });

  it("resets drafts on sync/account changes, enforces 2..6 bounds, and preserves focus and tap targets", () => {
    const onChange = vi.fn();
    const { rerender, ui } = renderSchedule({ mealsPerDay: 3, onChange });
    tap("More meals", 2); expect(btn("Change to 5 meals")).toBeTruthy();
    rerender(ui(4, makeStore(4)));
    expect([qbtn(/Change to/), Boolean(within(role("group", "Meals per day")).getByText("4"))]).toEqual([null, true]);
    tap("More meals"); expect(btn("Change to 5 meals")).toBeTruthy();
    act(() => { bindAccount("user-other"); }); expect(qbtn(/Change to/)).toBeNull();
    cleanup(); renderSchedule({ mealsPerDay: 3, onChange });
    const less = btn("Fewer meals") as HTMLButtonElement, more = btn("More meals") as HTMLButtonElement;
    more.focus(); fireEvent.click(more);
    expect([document.activeElement, more.className.includes("min-h-11"), less.className.includes("min-h-11"),
      btn("Change to 4 meals").className.includes("btn-md"), btn("Keep 3 meals").className.includes("btn-md")])
      .toEqual([more, true, true, true, true]);
    tap("Fewer meals", 2); expect([less.disabled, Boolean(btn("Change to 2 meals"))]).toEqual([true, true]);
    tap("More meals", 4); expect([more.disabled, Boolean(btn("Change to 6 meals"))]).toEqual([true, true]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([{ saved: 5, name: "More meals", taps: 1 }, { saved: 6, name: "Fewer meals", taps: 4 }])(
    "keeps focus on a working control on Keep at limit (saved $saved)", ({ saved, name, taps }) => {
      renderSchedule({ mealsPerDay: saved }); tap(name, taps);
      const keep = btn(`Keep ${saved} meals`); keep.focus(); fireEvent.click(keep);
      const target = btn(name) as HTMLButtonElement;
      expect([document.activeElement, target.disabled]).toEqual([target, false]);
    },
  );
});
