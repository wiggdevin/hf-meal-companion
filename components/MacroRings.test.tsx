// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_CUPS, PX_PER_CUP } from "@/lib/today/water-gesture";
import type { Macros } from "@/lib/types";
import { btn, tap } from "@/tests/helpers/coloc/components/_helpers-a";
import MacroRings, { LEFT_DIALS, RIGHT_DIALS } from "./MacroRings";

const TARGETS: Macros = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
const CONSUMED: Macros = { kcal: 1200, protein: 90, carbs: 80, fat: 30 };
const html = (consumed = CONSUMED, targets: Macros | null = TARGETS, water?: { cups: number; goal: number }) =>
  renderToStaticMarkup(<MacroRings targets={targets} consumed={consumed} water={water} />);
const renderWater = (cups: number, unit?: "cups" | "oz", onSetCups = vi.fn()) => {
  const utils = render(<MacroRings targets={TARGETS} consumed={CONSUMED}
    water={{ cups, goal: 10, ...(unit ? { unit } : {}) }} onAddCup={vi.fn()} onSetCups={onSetCups} />);
  return { ...utils, onSetCups };
};
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("MacroRings static markup", () => {
  it("handles needs profile state, drawing gauges, remaining/done copy, excess lap, order, and water dial", () => {
    const setup = html({ kcal: 500, protein: 20, carbs: 70, fat: 10 }, null);
    for (const s of ["Finish your profile", "Add your details to get daily targets."]) expect(setup).toContain(s);
    expect(setup).not.toContain('aria-label="Calories:');

    const base = html();
    for (const s of ['aria-label="Calories: 1,200 of 2,000 kcal"', 'aria-label="Protein: 90 of 150 g"',
      'aria-label="Carbs: 80 of 200 g"', 'aria-label="Fat: 30 of 70 g"',
      '<span aria-hidden="true" class="font-semibold kcal">800</span>', "800 calories", "60 grams protein"]) expect(base).toContain(s);
    for (const s of ["Calories and protein done for today.", "<line ", 'stroke-dasharray="3 6"']) expect(base).not.toContain(s);
    expect([LEFT_DIALS.map((s) => s.key), RIGHT_DIALS.map((s) => s.key)]).toEqual([["carbs", "water"], ["protein", "fat"]]);
    const order = ["Carbs", "Water", "Calories", "Protein", "Fat"].map((l) => base.indexOf(`aria-label="${l}:`));
    for (let i = 1; i < order.length; i += 1) expect(order[i - 1]).toBeLessThan(order[i]);

    expect(html({ kcal: 2000, protein: 150, carbs: 150, fat: 60 })).toContain("Calories and protein done for today.");
    const over = html({ kcal: 2500, protein: 150, carbs: 200, fat: 120 });
    for (const s of ['aria-label="Calories: 2,500 of 2,000 kcal, 500 kcal over"', 'aria-label="Fat: 120 of 70 g, 50 g over"',
      "Fat 50 g over", 'data-excess-arc="fat"', 'data-excess-dot="fat"', 'stroke="var(--color-alert)"']) expect(over).toContain(s);

    const wGoal = html(CONSUMED, TARGETS, { cups: 3, goal: 10 });
    expect(wGoal).toContain('aria-label="Water: 3 of 10 cups"');
    expect([wGoal.match(/Water/g)?.length, wGoal.match(/role="status"/g)?.length]).toEqual([2, 1]);
    for (const s of ["Water 3 of 10 cups", "progressbar", "Add a cup"]) expect(wGoal).not.toContain(s);
    expect(html(CONSUMED, TARGETS, { cups: 0, goal: 10 })).toContain('aria-label="Water: 0 of 10 cups"');
    expect(base).toContain('aria-label="Water: 0 cups"'); expect(base).not.toContain("of 0");
  });
});

describe("MacroRings interactions", () => {
  it.each<[string, number, number, string, number, boolean]>([
    ["max bound", MAX_CUPS - 1, PX_PER_CUP * 5, "One more cup of water", MAX_CUPS, true],
    ["zero floor", 1, -PX_PER_CUP * 4, "One less cup of water", 0, false],
  ])("drag and stepper both stop at %s", (_n, start, delta, btnName, expected, disableAtMax) => {
    vi.useFakeTimers();
    const dragged = renderWater(start); const dial = btn(/^Water: /);
    fireEvent.pointerDown(dial, { pointerType: "mouse", button: 0, clientX: 200 });
    act(() => { vi.advanceTimersByTime(450); });
    fireEvent.pointerMove(dial, { pointerType: "mouse", clientX: 200 + delta });
    fireEvent.pointerUp(dial, { pointerType: "mouse", clientX: 200 + delta });
    expect(dragged.onSetCups).toHaveBeenLastCalledWith(expected); dragged.unmount();

    const stepped = renderWater(start); tap(btnName);
    expect(stepped.onSetCups).toHaveBeenLastCalledWith(expected);
    if (disableAtMax) {
      stepped.rerender(<MacroRings targets={TARGETS} consumed={CONSUMED}
        water={{ cups: MAX_CUPS, goal: 10 }} onAddCup={vi.fn()} onSetCups={stepped.onSetCups} />);
      expect((btn(btnName) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("toggles detail via button and long hold (not short press), updating chevrons and keeping divider", () => {
    const DIVIDER = "mt-3 border-t border-hairline pt-3";
    vi.useFakeTimers();
    const { container } = render(<MacroRings targets={TARGETS} consumed={CONSUMED} />);
    const toggle = btn("Macro detail"); const chev = () => container.querySelector("[data-chevrons]") as HTMLElement;
    expect([toggle.getAttribute("aria-expanded"), chev().querySelectorAll("[data-chevron]").length,
      chev().getAttribute("data-chevrons")]).toEqual(["true", 3, "up"]);
    expect(screen.getByRole("img", { name: /^Protein: / })).toBeTruthy(); expect(container.innerHTML).toContain(DIVIDER);

    tap("Macro detail");
    expect([toggle.getAttribute("aria-expanded"), screen.queryByRole("img", { name: /^Protein: / }),
      chev().getAttribute("data-chevrons")]).toEqual(["false", null, "down"]);
    expect(screen.getByRole("status").textContent).toContain("800 calories"); expect(container.innerHTML).toContain(DIVIDER);

    tap("Macro detail");
    const region = container.querySelector("[data-macro-summary]") as HTMLElement;
    fireEvent.pointerDown(region, { pointerType: "touch", clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(200); }); fireEvent.pointerUp(region, { pointerType: "touch" });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("img", { name: /^Protein: / })).toBeTruthy();
    fireEvent.pointerDown(region, { pointerType: "touch", clientX: 10, clientY: 10 });
    act(() => { vi.advanceTimersByTime(450); }); fireEvent.pointerUp(region, { pointerType: "touch" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false"); expect(container.innerHTML).toContain(DIVIDER);
  });

  it.each<[undefined | "oz", string, string, string]>([
    [undefined, "3 of 10 cups", "One more cup of water", "One less cup of water"],
    ["oz", "24 of 80 oz", "8 oz more water", "8 oz less water"],
  ])("keeps water logging reachable while collapsed (unit=%s)", (unit, reading, moreBtn, lessBtn) => {
    const { onSetCups } = renderWater(3, unit);
    if (unit === "oz") {
      expect(screen.getByRole("img", { name: "Water: 24 of 80 oz" })).toBeTruthy();
      expect(btn(/^Water: 24 of 80 oz\. Tap adds 8 oz/)).toBeTruthy();
    }
    tap("Macro detail"); expect(screen.queryByRole("img", { name: /^Calories: / })).toBeNull();
    expect(screen.getByRole("group", { name: "Water" }).textContent).toContain(reading);
    if (unit === "oz") expect(screen.queryByText(/cups/)).toBeNull();
    tap(moreBtn); expect(onSetCups).toHaveBeenLastCalledWith(4);
    tap(lessBtn); expect(onSetCups).toHaveBeenLastCalledWith(2);
  });
});
