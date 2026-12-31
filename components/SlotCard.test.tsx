// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { MotionConfig } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SlotCard, { SlotCardEnter, type SlotVariant } from "./SlotCard";
import Sheet from "./Sheet";
import { LoggedExtraCard } from "./LoggedExtras";
import { lineRuleMarks, slotRuleMark } from "./SlotRuleMarks";
import { draggedMealTime, leftSwipeOutcome } from "./useMealReschedule";
import { timelineWave } from "./MealTimeline";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { feedbackStateProps } from "@/components/ui/ActionFeedback";
import { attr, btn, hasAll, lacksAll, qbtn, qrole, qs, qsa, role, tap } from "@/tests/helpers/coloc/components/_helpers-b";
import type { FoodComponent, Macros, ResolvedSlot, RuleMark } from "@/lib/types";

const m = (kcal: number, protein: number, carbs: number, fat: number): Macros => ({ kcal, protein, carbs, fat });
const ZERO = m(0, 0, 0, 0);
const comp = (name: string, qty: number, unit: FoodComponent["unit"], r: FoodComponent["role"], macros: Macros): FoodComponent =>
  ({ name, qty, unit, role: r, macros });
const makeSlot = (over: Partial<ResolvedSlot> = {}, name = "Chicken and rice", id = "m"): ResolvedSlot => {
  const slot = over.slot ?? "meal-1", macros = over.macros ?? ZERO;
  return { slot, label: "Meal 1", time: "12:30", components: [], eaten: false, macros,
    meal: over.meal === null ? null : { id, slot, name, components: [], macros, prepMinutes: 10, tags: [] }, ...over };
};
const emptySlot = (over: Partial<ResolvedSlot> = {}) => makeSlot({ meal: null, components: [], macros: ZERO, ...over });
const baseSlot = makeSlot({ label: "Lunch", time: "12:00", macros: m(500, 40, 50, 10) }, "Chicken and rice", "test-meal");
const lunch = makeSlot({ slot: "meal-2", label: "Meal 2", macros: m(541, 52, 56, 13) });
const riceSlot = makeSlot({}, "Rice bowl", "mine");
const detailed = makeSlot({ macros: m(610, 53, 79, 6), components: [
  comp("Chicken breast", 150, "g", "protein", m(248, 46, 0, 5)), comp("Rice", 1.5, "cup", "carb", m(362, 7, 79, 1)),
] }, "Rice bowl", "mine");
type CardProps = Partial<React.ComponentProps<typeof SlotCard>>;
const cardEl = (slot: ResolvedSlot, props: CardProps = {}, reduced = false) => {
  const el = <SlotCard slot={slot} variant="standard" canSwap onToggleEaten={vi.fn()} onOpenSwap={vi.fn()} {...props} />;
  return reduced ? <MotionConfig reducedMotion="always">{el}</MotionConfig> : el;
};
const renderCard = (slot: ResolvedSlot, props: CardProps = {}, reduced = false) => render(cardEl(slot, props, reduced));
const fresh = (slot: ResolvedSlot, props: CardProps = {}, reduced = false) => { cleanup(); return renderCard(slot, props, reduced); };
const ssr = (slot: ResolvedSlot, props: CardProps = {}) => renderToStaticMarkup(cardEl(slot, props));
const chip = () => qs("[data-meal-time]")!, zones = () => qsa("[data-strip-zone]");
const swipe = (card: HTMLElement, fromX: number, toX: number) => {
  Object.defineProperty(card, "getBoundingClientRect", { configurable: true, value: () => ({ width: 300 }) });
  fireEvent.pointerDown(card, { pointerType: "mouse", button: 0, clientX: fromX, clientY: 80 });
  fireEvent.pointerMove(document, { pointerType: "mouse", clientX: toX, clientY: 80 });
  fireEvent.pointerUp(document, { pointerType: "mouse" });
};
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("SlotCard static layout and pure helpers", () => {
  it("renders empty standard and focus slots with the right actions only", () => {
    const extra = { onPlanWithCoach: () => {}, onLogWhatYouAte: () => {} };
    const std = ssr(emptySlot({ label: "Lunch", time: "12:00" }), extra);
    expect(std).toContain(">Plan<"); lacksAll(std, ["Nothing planned yet.", "Log what you ate", "Expand Lunch"]);
    const foc = ssr(emptySlot({ label: "Lunch", time: "12:00" }), { ...extra, variant: "focus" });
    hasAll(foc, ["Nothing planned yet.", "Plan with JADOS", "Log what you ate"]);
    lacksAll(foc, ["Mark eaten, Lunch", "Swap Lunch"]);
  });

  it("orders hero, pill, calories, nutrition, and tick cleanly across variants", () => {
    const std = ssr(baseSlot, { onOpenNote: () => {} });
    hasAll(std, ["Chicken and rice", "12:00", "PM", 'aria-label="Lunch, scheduled for 12:00 pm"', 'data-meal-time="true"',
      'data-meal-calories="true"', 'data-consume-control="tick"', 'data-meal-status="later"', 'data-after-dark-meal="true"']);
    lacksAll(std, ["border-l border-hairline", "data-meal-position", "data-macro-composition",
      "data-compact-bar", 'data-macro-legend="true"']);
    expect([std.indexOf("Chicken and rice") < std.indexOf("12:00"),
      std.indexOf("Chicken and rice") < std.indexOf('data-meal-calories="true"'),
      std.indexOf('aria-hidden="true">Lunch</span>') > -1,
      std.indexOf('aria-hidden="true">Lunch</span>') < std.indexOf(">12:00</span>"),
      std.indexOf('data-after-dark-hero="true"') < std.indexOf('data-after-dark-nutrition="true"')])
      .toEqual([true, true, true, true, true]);
    const figs = std.indexOf("data-meal-figures");
    expect(figs).toBeGreaterThan(std.indexOf('data-after-dark-hero="true"'));
    expect(std.slice(figs, figs + 400)).toContain('aria-label="500 calories: 40 grams protein, 50 grams carbs, 10 grams fat"');
    const foc = ssr(baseSlot, { variant: "focus", onOpenNote: () => {} });
    const pos = ['data-after-dark-hero="true"', 'data-meal-calories="true"', 'data-after-dark-nutrition="true"',
      'data-macro-legend="true"', 'aria-label="Expand Lunch"'].map((t) => foc.indexOf(t));
    expect(pos[0]).toBeGreaterThan(-1);
    for (let i = 1; i < pos.length; i++) expect(pos[i]).toBeGreaterThan(pos[i - 1]);
  });

  it.each(["focus", "standard"] as const)("styles %s calorie numerals and uneaten surface", (variant) => {
    const html = ssr(baseSlot, { variant });
    expect(html).toMatch(/<strong class="kcal numeral text-numeral-md[^"]*">500<\/strong>/);
    expect(html).not.toMatch(/class="matte [^"]*"|class="[^"]* matte /);
    lacksAll(html, ["macro-kcal", "meal-card-in"]); expect(html).toContain("surface flex");
  });

  it("picks food art from remaining ingredients, keeps eaten at full strength, and has no entrance filter", () => {
    const foc = ssr(baseSlot, { variant: "focus" });
    expect(foc).toContain("url=%2Fmeal-art%2Fchicken.webp"); lacksAll(foc, ["Illustrative photo", 'src="/ground-v1.jpg"']);
    const rice = { ...baseSlot, components: [comp("Jasmine rice", 100, "g", "carb", m(130, 2, 28, 0))] };
    expect(ssr(rice, { variant: "focus", canSwap: false })).not.toContain("/meal-art/chicken.webp");
    const eaten = ssr({ ...baseSlot, eaten: true });
    hasAll(eaten, ["meal-card-in", "meal-card-complete"]); lacksAll(eaten, ["opacity-70", 'aria-label="Swap Lunch"']);
    expect(eaten).not.toMatch(/class="[^"]*\bts\b/);
    expect(renderToStaticMarkup(<SlotCardEnter index={0}><div>Meal</div></SlotCardEnter>)).not.toMatch(/style="[^"]*filter:/);
  });

  it.each(["focus", "standard", "compact"] as const)("exposes keyboard editing for %s cards", (variant) => {
    const html = ssr(baseSlot, { variant, onOpenEdit: () => {}, onTimeChange: () => {} });
    hasAll(html, ['aria-label="Expand Lunch"', 'aria-label="Swap Lunch"', 'aria-label="Lunch, scheduled for 12:00 pm"']);
    lacksAll(html, ['aria-label="Edit Lunch"', "Add note", ">Change<"]);
  });

  it.each([["focus", false], ["standard", false], ["compact", false], ["standard", true]] as const)(
    "renders rounded macro gauge labels and expander (%s, eaten=%s)", (variant, eaten) => {
      const slot = { ...baseSlot, macros: m(512.4, 40.4, 49.6, 10.2), eaten,
        ...(eaten ? { eatenAt: "2026-09-15T22:34:00.000Z" } : {}) };
      const html = ssr(slot, { variant, onOpenEdit: () => {} });
      hasAll(html, ["Chicken and rice", 'aria-label="512 calories: 40 grams protein, 50 grams carbs, 10 grams fat"',
        eaten ? 'aria-label="Lunch, eaten, scheduled for 12:00 pm"' : 'aria-label="Lunch, scheduled for 12:00 pm"']);
      lacksAll(html, ["data-macro-composition", "<table"]);
      expect(html).toMatch(/aria-label="Expand Lunch"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-label="Expand Lunch"/);
      if (eaten) expect(html).toContain('aria-label="Eaten, Lunch. Undo"');
    },
  );

  it("handles swipe thresholds, reschedule snapping/clamping, and timelineWave", () => {
    expect([[39, 300], [64, 300], [150, 300], [240, 300], [262, 300], [300, 480]].map(([d, w]) => leftSwipeOutcome(d, w)))
      .toEqual(["none", "clear", "actions", "actions", "delete", "delete"]);
    expect([draggedMealTime("12:00", 88), draggedMealTime("12:00", -88), draggedMealTime("12:00", 5),
      draggedMealTime("00:15", -1000), draggedMealTime("23:30", 1000)]).toEqual(["12:30", "11:30", "12:00", "00:00", "23:45"]);
    expect([timelineWave(0), timelineWave(2).indent > timelineWave(5).indent, timelineWave(8).opacity < 1])
      .toEqual([{ indent: 28, opacity: 1, scale: 1 }, true, true]);
  });
});

describe("SlotCard swipe, keyboard actions, and feedback", () => {
  it("reveals Clear/Delete on swipe, deletes on full swipe, hides when eaten, and exposes focus-only More", async () => {
    const onClear = vi.fn(), onDelete = vi.fn();
    const { rerender } = renderCard(riceSlot, { canSwap: false, onClear, onDelete });
    expect([btn("More for Meal 1").className.includes("sr-only"),
      screen.getByRole("button", { name: "Clear Meal 1", hidden: true }).tabIndex]).toEqual([true, -1]);
    const card = qs("[data-meal-card]")!;
    swipe(card, 260, 100); expect([btn("Delete Meal 1").tabIndex, onDelete.mock.calls.length]).toEqual([0, 0]);
    tap("Clear Meal 1"); expect(onClear).toHaveBeenCalledOnce();
    swipe(card, 295, -5); expect(onDelete).toHaveBeenCalledOnce();
    onClear.mockClear(); onDelete.mockClear();
    const more = btn("More for Meal 1"); expect(attr(more, "aria-expanded")).toBe("false");
    fireEvent.click(more); expect(attr(more, "aria-expanded")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(btn("Clear Meal 1")));
    expect(btn("Delete Meal 1").tabIndex).toBe(0);
    tap("Delete Meal 1"); expect(onDelete).toHaveBeenCalledOnce();
    tap("More for Meal 1", 2); expect(attr(more, "aria-expanded")).toBe("false");
    tap("More for Meal 1"); tap("Clear Meal 1"); expect(onClear).toHaveBeenCalledOnce();
    onDelete.mockClear(); rerender(cardEl({ ...riceSlot, eaten: true }, { canSwap: false, onClear, onDelete }));
    expect(["More for Meal 1", "Clear Meal 1", "Delete Meal 1"].map(qbtn)).toEqual([null, null, null]);
    swipe(qs("[data-meal-card]")!, 295, -5); expect(onDelete).not.toHaveBeenCalled();
  });

  it("reflects eatenFeedback and mealFeedback across standard and focus cards", () => {
    const { rerender } = renderCard(riceSlot, { canSwap: false, eatenFeedback: "pending", mealFeedback: "changed" });
    const tick = btn("Mark eaten, Meal 1"), card = qs("[data-meal-card]")!;
    expect([attr(tick, "data-feedback-state"), attr(tick, "aria-busy"), attr(tick, "aria-disabled"),
      attr(card, "data-feedback-state"), card.classList.contains(feedbackStateProps(undefined).className)])
      .toEqual(["pending", "true", "true", "changed", true]);
    rerender(cardEl({ ...riceSlot, eaten: true }, { canSwap: false, eatenFeedback: "success" }));
    expect([attr(btn("Eaten, Meal 1. Undo"), "data-feedback-state"), attr(btn("Eaten, Meal 1. Undo"), "data-eaten")])
      .toEqual(["success", "true"]);
    rerender(cardEl(riceSlot, { canSwap: false, variant: "focus", eatenFeedback: "success" }));
    expect([attr(btn("Mark eaten, Meal 1"), "data-feedback-state"), qbtn("Eaten")]).toEqual(["success", null]);
    rerender(cardEl(riceSlot, { canSwap: false, variant: "focus" }));
    expect(btn("Mark eaten, Meal 1").hasAttribute("data-feedback-state")).toBe(false);
  });
});

describe("SlotCard compact detail, tray flows, and inline ingredient edits", () => {
  const det = (extra: CardProps = {}, reduced = false) => {
    const cbs = { onToggleEaten: vi.fn(), onOpenSwap: vi.fn(), onOpenEdit: vi.fn(),
      onTimeChange: vi.fn(), onClear: vi.fn(), onDelete: vi.fn() };
    return { ...fresh(detailed, { ...cbs, ...extra }, reduced), cbs };
  };
  const kcal = () => qs("[data-meal-calories]")!.textContent;

  it("shows the note of a meal in its details, also when it is eaten", () => {
    for (const eaten of [false, true]) { fresh({ ...detailed, eaten, note: "too salty\nless rice" }, {}, true); expect(screen.queryByText(/too salty/)).toBeNull(); tap("Expand Meal 1"); expect(screen.getByRole("region", { name: "Note" }).textContent).toBe("Notetoo salty\nless rice"); }
    fresh(detailed, {}, true); tap("Expand Meal 1"); expect(screen.queryByText("Note")).toBeNull();
  });
  it("toggles detail from card tap or expander without firing edit or mutations", () => {
    vi.useFakeTimers(); const { cbs } = det(), surface = qs("[data-card-edit]")!;
    fireEvent.click(surface, { detail: 1 });
    expect([Boolean(role("region", "Meal 1 details")), Boolean(btn(/^Ask .* about Meal 1$/))]).toEqual([true, true]);
    fireEvent.click(surface, { detail: 1 });
    expect([qrole("region", "Meal 1 details"), qbtn(/^Ask .* about Meal 1$/)]).toEqual([null, null]);
    fireEvent.click(btn("Expand Meal 1"), { detail: 1 });
    const detail = role("region", "Meal 1 details");
    expect([screen.queryByText("2 ingredients"), attr(within(detail).getByRole("button", { name: /Preparation/ }), "aria-expanded"),
      attr(qs("[data-after-dark-meal]"), "data-card-density")]).toEqual([null, "false", "compact"]);
    act(() => { vi.advanceTimersByTime(1000); });
    Object.values(cbs).forEach((fn) => expect(fn).not.toHaveBeenCalled());
    tap("Collapse Meal 1"); expect(qrole("region", "Meal 1 details")).toBeNull();
  });

  it("renders flows inside the card tray, honors reduced motion, and restores focus to the footer", async () => {
    const onClose = vi.fn();
    det({ attachment: <Sheet title="Plan Meal 1" onClose={onClose} header={<p>PLAN · MEAL 1 Breakfast 12:30 pm</p>}
      inset={{ label: "Plan with JADOS" }}><p>Ideas</p></Sheet> });
    const panel = role("region", "Plan Meal 1");
    expect([qrole("dialog"), Boolean(panel.closest("[data-meal-card]")), Boolean(panel.closest('[data-card-tray="flow"]')),
      qs("[data-attached-sheet]"), qbtn("Expand Meal 1"), screen.queryByText(/PLAN · MEAL 1/),
      qs(".overflow-y-auto, .overscroll-contain", panel), attr(qs("[data-after-dark-meal]"), "data-card-density")])
      .toEqual([null, true, true, null, null, null, null, "compact"]);
    expect(within(panel).getByRole("heading", { name: "Plan with JADOS" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Close" }));
    fireEvent.keyDown(panel, { key: "Escape" }); expect(onClose).toHaveBeenCalledTimes(2);
    const reduced = fresh(detailed, {}, true);
    reduced.rerender(cardEl(detailed, { attachment: <Sheet title="Swap Meal 1" onClose={vi.fn()}><p>Other</p></Sheet> }, true));
    const swapPanel = await screen.findByRole("region", { name: "Swap Meal 1" }, { timeout: 100 });
    expect([Boolean(swapPanel.closest('[data-card-tray="flow"]')), swapPanel.closest("[style*='blur(6px)']")]).toEqual([true, null]);
    const r = fresh(detailed, { onClear: vi.fn(), onDelete: vi.fn(), onPlanWithCoach: vi.fn() });
    tap("Expand Meal 1");
    r.rerender(cardEl(detailed, { attachment: <Sheet key="swap" title="Swap Meal 1" onClose={vi.fn()}><p>Other</p></Sheet> }));
    const open = await screen.findByRole("region", { name: "Swap Meal 1" });
    await waitFor(() => expect(qrole("region", "Meal 1 details")).toBeNull());
    expect(document.activeElement).toBe(open); r.rerender(cardEl(detailed));
    const collapse = await screen.findByRole("button", { name: "Collapse Meal 1" });
    await waitFor(() => expect(document.activeElement).toBe(collapse));
    expect(qrole("region", "Swap Meal 1")).toBeNull();
  });

  it("orders Ingredients, Preparation, Daily share rings, and omits targets when null", () => {
    const { rerender } = det({ dayTotals: { consumed: m(900, 60, 100, 30), targets: m(2000, 150, 220, 70) } });
    tap("Expand Meal 1"); const detail = role("region", "Meal 1 details"), text = detail.textContent ?? "";
    expect([text.indexOf("Ingredients") < text.indexOf("Preparation"), text.indexOf("Preparation") < text.indexOf("Daily share"),
      qsa("button[aria-controls]", detail).map((r) => attr(r, "aria-expanded"))]).toEqual([true, true, ["false", "false"]]);
    fireEvent.click(within(detail).getByRole("button", { name: /Daily share/ }));
    expect(within(detail).getByRole("button", { name: "Calories 610 / 2,000 kcal 31%" })).toBeTruthy();
    const protein = within(detail).getByRole("button", { name: "Protein 53 / 150 g 35%" });
    fireEvent.click(protein);
    expect([attr(protein, "aria-pressed"), qs(".gen-dial strong", detail)?.textContent]).toEqual(["true", "35%"]);
    rerender(cardEl(detailed, { dayTotals: { consumed: ZERO, targets: null } }));
    const noT = role("region", "Meal 1 details");
    expect([within(noT).queryByText("Daily share"), within(noT).queryByRole("meter")]).toEqual([null, null]);
  });

  it("previews scaling, saves exact components, discards on collapse, clamps minus, and supports Undo remove", async () => {
    const onSaveComponents = vi.fn(async (_c: FoodComponent[]) => {});
    det({ onSaveComponents, foods: {} }); tap("Expand Meal 1");
    expect([Boolean(role("searchbox", "Search foods")), qbtn("Search foods for Meal 1")]).toEqual([true, null]);
    tap("Increase Rice"); expect(kcal()).toContain("670"); expect(onSaveComponents).not.toHaveBeenCalled();
    tap("Collapse Meal 1"); expect(kcal()).toContain("610");
    det({ onSaveComponents, foods: {} }); tap("Expand Meal 1"); tap("Increase Rice"); tap("Save ingredients");
    await waitFor(() => expect(onSaveComponents).toHaveBeenCalledOnce());
    expect(onSaveComponents.mock.calls[0]?.[0]).toEqual([detailed.components[0],
      comp("Rice", 1.75, "cup", "carb", m(422, 8.2, 92.2, 1.2))]);
    vi.useFakeTimers(); det({ onSaveComponents: vi.fn(async () => {}), foods: {} });
    tap("Expand Meal 1"); tap("Decrease Rice", 9);
    expect([Boolean(screen.getByText("Rice")), Boolean(screen.getByText("¼ cup"))]).toEqual([true, true]);
    det({ onSaveComponents: vi.fn(async () => {}), foods: {} }); tap("Expand Meal 1");
    tap("Remove Chicken breast"); expect([kcal()?.includes("362"), screen.queryByText("Chicken breast")]).toEqual([true, null]);
    tap("Undo remove Chicken breast");
    expect([Boolean(screen.getByText("Chicken breast")), kcal()?.includes("362")]).toEqual([true, false]);
    tap("Remove Chicken breast"); act(() => { vi.advanceTimersByTime(5000); });
    expect([qbtn("Undo remove Chicken breast"), screen.queryByText("Chicken breast")]).toEqual([null, null]);
  });
});

describe("reschedule failure alerts", () => {
  it("shows a red alert for failed SlotCard and LoggedExtraCard reschedules", async () => {
    const dragFail = async (card: HTMLElement) => {
      vi.useFakeTimers(); fireEvent.pointerDown(card, { pointerType: "mouse", button: 0, clientX: 150, clientY: 300 });
      act(() => { vi.advanceTimersByTime(460); });
      fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 150, clientY: 420 });
      fireEvent.pointerUp(document, { pointerType: "mouse" }); await act(async () => { await vi.runAllTimersAsync(); });
    };
    const onMealTime = vi.fn(async () => { throw new Error("offline"); });
    const s = renderCard(riceSlot, { canSwap: false, onTimeChange: onMealTime });
    await dragFail(qs("[data-meal-card]")!);
    expect([onMealTime.mock.calls.length, role("alert").textContent, role("alert").className.includes("bg-alert")])
      .toEqual([1, "Time could not be saved. Try again.", true]);
    s.unmount(); vi.useRealTimers(); unbindAccount(); bindAccount(TEST_USER);
    const onEntryTime = vi.fn(async () => { throw new Error("offline"); });
    const entry = { id: "e1", foodId: "f", name: "Toast", portionLabel: "slice", qty: 1, grams: 30,
      macros: m(80, 3, 15, 1), at: "2026-09-20T12:00:00" };
    render(<LoggedExtraCard entry={entry} pending={false} onOpen={() => {}} onTimeChange={onEntryTime} />);
    await dragFail(qs(".meal-card")!);
    expect([onEntryTime.mock.calls.length, role("alert").textContent, role("alert").className.includes("bg-alert")])
      .toEqual([1, "Time could not be saved. Try again.", true]);
  });
});

describe("SlotCard v2/v3 status chip, action strip, figures, and favorite heart", () => {
  const v2 = (props: CardProps = {}) => fresh(lunch, { onPlanWithCoach: () => {}, onLogWhatYouAte: () => {}, ...props }, true);

  it("shows Next/Now/Meal 2/Eaten chips and figures without ornaments or macro bars", () => {
    v2({ variant: "focus", focusLabel: "Next" });
    expect(chip().textContent).toMatch(/^Next\s*·?\s*12:30 PM$/);
    expect([attr(chip(), "aria-label"), qs("[data-meal-ornament]"), qs("[data-macro-composition], [data-compact-bar]"),
      qs('[data-macro-legend="true"]')?.textContent?.includes("52g"), qs("[data-meal-calories]")?.textContent?.includes("541"),
      qs("[data-meal-calories]")?.closest("button")]).toEqual(["Meal 2, next, scheduled for 12:30 pm", null, null, true, true, null]);
    v2({ variant: "focus", focusLabel: "Now" }); expect(chip().textContent).toMatch(/^Now/);
    v2(); expect(chip().textContent).toMatch(/^Meal 2\s*·?\s*12:30 PM$/);
    expect([qs("[data-compact-protein]")?.textContent, qs("[data-compact-macros]"),
      qs("[data-macro-composition], [data-compact-bar]")]).toEqual(["52 g protein", null, null]);
    v2({ slot: { ...lunch, eaten: true }, variant: "focus", focusLabel: "Now" });
    expect(chip().textContent).toMatch(/^Eaten/);
    expect([attr(chip(), "aria-label"), qs(".opacity-70")]).toEqual(["Meal 2, eaten, scheduled for 12:30 pm", null]);
  });

  it.each(["focus", "standard"] as const)("splits %s strip into eaten, swap, details", (variant) => {
    const onToggleEaten = vi.fn(), onOpenSwap = vi.fn(); v2({ variant, onToggleEaten, onOpenSwap });
    expect(zones().map((z) => z.dataset.stripZone)).toEqual(["eaten", "swap", "details"]);
    const controls = [btn("Mark eaten, Meal 2"), btn("Swap Meal 2"), btn("Expand Meal 2")];
    expect(controls.map((b) => b.textContent?.trim())).toEqual(["Log", "Swap", "Details"]);
    controls.forEach((b) => expect([Boolean(b.querySelector("svg")), Boolean(b.closest("[data-strip-zone]"))]).toEqual([true, true]));
    expect(controls[1].className).not.toContain("sr-only");
    fireEvent.click(controls[0]); fireEvent.click(controls[1]);
    expect([onToggleEaten.mock.calls.length, onOpenSwap.mock.calls.length]).toEqual([1, 1]);
  });

  it("handles eaten tick, hidden swap, pending lock, and absent status live region", () => {
    const onToggleEaten = vi.fn(), { rerender } = v2({ onToggleEaten });
    const tick = btn("Mark eaten, Meal 2");
    expect([attr(tick, "data-eaten"), qs("[data-tick]", tick)]).toEqual(["false", null]);
    fireEvent.click(tick); expect(onToggleEaten).toHaveBeenCalledTimes(1);
    rerender(cardEl({ ...lunch, eaten: true }, { onToggleEaten, eatenFeedback: "success" }, true));
    const done = btn("Eaten, Meal 2. Undo");
    expect([attr(done, "data-eaten"), Boolean(qs("[data-tick]", done)), qbtn("Swap Meal 2"), qrole("status"),
      zones().map((z) => z.dataset.stripZone)]).toEqual(["true", true, null, null, ["eaten", "details"]]);
    rerender(cardEl(lunch, { canSwap: false, eatenFeedback: "pending", onToggleEaten }, true));
    const p = btn("Mark eaten, Meal 2") as HTMLButtonElement;
    expect([qbtn("Swap Meal 2"), attr(p, "aria-busy"), attr(p, "aria-disabled"), p.disabled]).toEqual([null, "true", "true", false]);
    p.focus(); onToggleEaten.mockClear(); fireEvent.click(p);
    expect([onToggleEaten.mock.calls.length, document.activeElement]).toEqual([0, p]);
  });

  it("returns focus to Swap, folds focus card compact on open, and manages favorite heart", async () => {
    const { rerender } = v2(); expect(qs("[data-meal-favorite]")).toBeNull(); tap("Swap Meal 2");
    rerender(cardEl(lunch, { attachment: <button key="swap" type="button">Inside the flow</button> }, true));
    (await screen.findByRole("button", { name: "Inside the flow" })).focus();
    rerender(cardEl(lunch, {}, true)); await waitFor(() => expect(document.activeElement).toBe(btn("Swap Meal 2")));
    const onFav = vi.fn();
    rerender(cardEl(lunch, { favorite: { on: false, onToggle: onFav } }, true));
    const save = btn("Save Chicken and rice as a favorite meal"); expect(attr(save, "data-meal-favorite")).toBe("off");
    fireEvent.click(save); expect(onFav).toHaveBeenCalledTimes(1);
    rerender(cardEl(lunch, { favorite: { on: true, onToggle: onFav } }, true));
    expect(attr(btn("Remove Chicken and rice from favorite meals"), "data-meal-favorite")).toBe("on");
    rerender(cardEl(lunch, { favorite: { on: false, pending: true, onToggle: onFav } }, true));
    const heart = btn("Save Chicken and rice as a favorite meal"); onFav.mockClear(); fireEvent.click(heart);
    expect([attr(heart, "aria-disabled"), onFav.mock.calls.length]).toEqual(["true", 0]);
    const onPlan = vi.fn();
    v2({ variant: "focus", onPlanWithCoach: onPlan, dayTotals: { consumed: ZERO, targets: m(1900, 150, 190, 60) } });
    expect(qs("[data-meal-card]")!.dataset.cardDensity).toBe("featured"); tap("Expand Meal 2");
    expect([qs("[data-meal-card]")!.dataset.cardDensity, qs("[data-compact-macros]")?.textContent])
      .toEqual(["compact", "P 52g C 56g F 13g"]);
    await waitFor(() => expect(qs('[data-macro-legend="true"]')).toBeNull());
    tap(/Preparation/); tap("Ask JADOS how to make it");
    expect([onPlan.mock.calls.length, Boolean(btn(/Daily share/))]).toEqual([1, true]);
  });
});

describe("SlotCard rule marks, empty reasons, plan misses, and empty focus handback", () => {
  const row = (name: string, kcal: number) => comp(name, 1, "whole", "free", m(kcal, 10, 10, 5));
  const PEANUT: RuleMark = { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." };
  const CHECKING: RuleMark = { verdict: "unknown", reason: "Checking against your updated food rules." };
  const pb = makeSlot({ time: "08:00", components: [row("Toast", 200), row("Peanut butter", 200)],
    macros: m(400, 20, 40, 15) }, "Toast and peanut butter", "saved");
  const REASON = "No breakfast starch or fruit fits yet — try another food";
  const MISS = "These foods can’t reach this meal’s protein in usual portions";
  const empty = emptySlot({ slot: "meal-2" });
  const ep = (variant: SlotVariant, flow = false, extra: CardProps = {}) => ({
    variant, canSwap: false, onPlanWithCoach: () => {}, onLogWhatYouAte: () => {}, ...extra,
    attachment: flow ? <button type="button">Inside the flow</button> : undefined,
  });

  it("places blocked/unknown marks on tray or open lines, skips clear/eaten slots, and exports helpers", () => {
    renderCard({ ...pb, ruleMark: PEANUT, componentRuleMarks: [null, PEANUT] }, { canSwap: false });
    const mkEl = qs("[data-slot-rule-mark]")!;
    expect([attr(mkEl, "data-slot-rule-mark"), mkEl.textContent?.includes(PEANUT.reason), Boolean(mkEl.closest(".matte-reset")),
      qs("[data-meal-header]")?.contains(mkEl), within(mkEl).getByText("Off your rules").className.includes("text-red-ink")])
      .toEqual(["blocked", true, true, false, true]);
    tap("Expand Meal 1"); const lines = qsa("[data-ingredient-line]");
    expect([lines.map((r) => qs("[data-ingredient-name]", r)?.textContent), qs("[data-rule-mark]", lines[0]),
      attr(qs("[data-rule-mark]", lines[1]), "data-rule-mark"), lines[1].textContent?.includes(PEANUT.reason)])
      .toEqual([["Toast", "Peanut butter"], null, "blocked", true]);
    fresh({ ...pb, ruleMark: CHECKING, componentRuleMarks: [CHECKING, null] }, { canSwap: false });
    const uMk = qs("[data-slot-rule-mark]")!;
    expect([attr(uMk, "data-slot-rule-mark"), uMk.textContent?.includes(CHECKING.reason),
      within(uMk).getByText("Check").className.includes("text-yellow-ink")]).toEqual(["unknown", true, true]);
    for (const s of [{ ...pb, ruleMark: null, componentRuleMarks: [null, null] }, pb,
      { ...pb, eaten: true, eatenAt: "2026-10-05T08:10:00Z", ruleMark: PEANUT, componentRuleMarks: [null, PEANUT] }]) {
      fresh(s, { canSwap: false }); expect(qs("[data-rule-mark]")).toBeNull();
      if (s.eaten) { tap("Expand Meal 1"); expect(qs("[data-rule-mark]")).toBeNull(); }
    }
    const mk = { ...pb, ruleMark: PEANUT, componentRuleMarks: [null, PEANUT] };
    expect([lineRuleMarks(mk, mk.components), lineRuleMarks(mk, [row("Peanut butter", 100), row("Banana", 90)]),
      lineRuleMarks({ ...mk, componentRuleMarks: undefined }, mk.components), lineRuleMarks({ ...mk, eaten: true }, mk.components)])
      .toEqual([[null, PEANUT], [PEANUT, null], [null, null], [null, null]]);
    expect([slotRuleMark(mk, false), slotRuleMark(mk, true), slotRuleMark({ ...mk, components: [], componentRuleMarks: [] }, true),
      slotRuleMark({ ...mk, ruleMark: undefined }, false), slotRuleMark({ ...mk, eaten: true }, false)])
      .toEqual([PEANUT, null, PEANUT, null, null]);
  });

  it.each(["standard", "focus"] as const)("draws emptyReason on %s cards and hides it during flows", (variant) => {
    const extra = variant === "focus" ? { emptyReason: REASON, focusLabel: "Next" as const } : { emptyReason: REASON };
    renderCard(empty, ep(variant, false, extra), true);
    const line = screen.getByText(REASON); hasAll(line.className, ["text-caption", "text-muted"]);
    expect([Boolean(line.closest("[data-fold]")), Boolean(btn(variant === "focus" ? "Plan with JADOS" : "Plan"))]).toEqual([true, true]);
    if (variant === "focus") expect(document.body.textContent).toContain("Next");
    fresh(empty, ep(variant, true, extra), true); expect(screen.queryByText(REASON)).toBeNull();
    fresh(empty, ep(variant, false), true); expect(qs("[data-slot-empty-reason]")).toBeNull();
  });

  it("draws planMiss in the matte-reset tray and hides it when eaten or flow opens", () => {
    const planned = makeSlot({ time: "07:30", macros: m(140, 12, 1, 10) }, "Eggs and toast", "plate:eggs");
    renderCard(planned, ep("standard", false, { planMiss: MISS }), true);
    const line = screen.getByText(MISS).closest("[data-slot-plan-miss]") as HTMLElement;
    expect([Boolean(qs('[data-tone="attention"]', line)), line.closest("[data-card-tray]")?.className.includes("matte-reset"),
      Boolean(line.closest("[data-fold]"))]).toEqual([true, true, true]);
    fresh({ ...planned, eaten: true }, ep("standard", false, { planMiss: MISS }), true); expect(screen.queryByText(MISS)).toBeNull();
    fresh(planned, ep("standard", true, { planMiss: MISS }), true); expect(screen.queryByText(MISS)).toBeNull();
  });

  it.each([["standard", "Plan"], ["focus", "Log what you ate"]] as const)(
    "returns focus to %s card's %s opener when its flow closes", (variant, opener) => {
      const { rerender } = renderCard(empty, ep(variant), true); tap(opener);
      rerender(cardEl(empty, ep(variant, true), true)); btn("Inside the flow").focus();
      rerender(cardEl(empty, ep(variant), true)); expect(document.activeElement).toBe(btn(opener));
    },
  );

  it("leaves focus alone when it moved elsewhere before closing an empty card's flow", () => {
    const tree = (flow: boolean) => <><input aria-label="Elsewhere" />{cardEl(empty, ep("focus", flow), true)}</>;
    const { rerender } = render(tree(false)); tap("Plan with JADOS"); rerender(tree(true));
    const elsewhere = role("textbox", "Elsewhere"); elsewhere.focus();
    rerender(tree(false)); expect(document.activeElement).toBe(elsewhere);
  });
});
