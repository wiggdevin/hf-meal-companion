// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterChoices } from "@/lib/foods/starter";
import { FallingFoodsStep } from "./FoodsStep";
import FoodsTopPickChips, { topPickChoices } from "./FoodsTopPickChips";
import FoodsSafetyGate from "./FoodsSafetyGate";
import { EMPTY_RULES, btn, qBtn, qTid, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

vi.mock("motion/react", async (o) => ({ ...(await o<typeof import("motion/react")>()), useReducedMotion: () => true }));
afterEach(cleanup);

const dairy = starterChoices([], { ...EMPTY_RULES, avoid_allergens: ["dairy"] });
const clear = starterChoices([], EMPTY_RULES);
const gate = (confirmed: boolean, child: React.ReactNode, onConfirmNone = vi.fn(), onRulesConfirmed = vi.fn()) => (
  <FoodsSafetyGate confirmed={confirmed} answer={confirmed ? "none" : null}
    onConfirmNone={onConfirmNone} onAddRule={vi.fn()} onRulesConfirmed={onRulesConfirmed}>{child}</FoodsSafetyGate>
);

describe("seeded allergy exclusion, balanced top picks, reduced motion, and safety gate", () => {
  it("excludes dairy from both surfaces while clear profiles show starters on both", () => {
    render(<FallingFoodsStep choices={dairy} marks={{}} onMark={vi.fn()} />); tap("No, nothing");
    expect([qBtn(/Whey protein/i), qBtn(/Greek yogurt/i)]).toEqual([null, null]); cleanup();
    render(<FoodsTopPickChips choices={dairy} marks={{}} onMark={vi.fn()} />);
    expect([qBtn(/Whey protein/i), qBtn(/Greek yogurt/i)]).toEqual([null, null]); cleanup();
    render(<FallingFoodsStep choices={clear} marks={{}} onMark={vi.fn()} />); tap("No, nothing");
    btn(/Love Chicken breast, roasted/i); cleanup();
    render(<FoodsTopPickChips choices={clear} marks={{}} onMark={vi.fn()} />);
    btn(/Love Chicken breast, roasted/i);
  });

  it("balances top picks across roles and renders static 4-col grid under reduced motion", () => {
    const picks = topPickChoices(clear);
    for (const role of ["protein", "carb", "fat"]) expect(picks.some((i) => i.role === role)).toBe(true);
    render(<FallingFoodsStep choices={clear} marks={{}} onMark={vi.fn()} />); tap("No, nothing");
    const grid = tid("food-grid");
    expect([grid.className.includes("grid-cols-4"), grid.firstElementChild?.tagName]).toEqual([true, "BUTTON"]);
    expect(clear.length).toBeGreaterThan(14);
    expect(grid.querySelectorAll("button").length).toBe(clear.length);
  });

  it("holds safety gate before both surfaces until confirmed or 'I’m done'", () => {
    const onNone = vi.fn(); const onDone = vi.fn();
    const { rerender } = render(gate(false, <div data-testid="food-ui" />, onNone, onDone));
    expect([Boolean(tid("allergy-condition-gate")), qTid("food-ui")]).toEqual([true, null]);
    tap("No, nothing"); expect(onNone).toHaveBeenCalledTimes(1);
    rerender(gate(true, <div data-testid="food-ui" />, onNone, onDone));
    expect([qTid("allergy-condition-gate"), Boolean(tid("food-ui"))]).toEqual([null, true]); cleanup();
    render(gate(false, <div data-testid="food-ui" />, onNone, onDone));
    tap("Allergy or rule"); expect([qTid("food-ui"), onDone.mock.calls.length]).toEqual([null, 0]);
    tap("I’m done — continue"); expect(onDone).toHaveBeenCalledTimes(1); cleanup();
    const chipGate = render(gate(false, <FoodsTopPickChips choices={clear} marks={{}} onMark={vi.fn()} />));
    expect([Boolean(tid("allergy-condition-gate")), qTid("foods-top-pick-chips")]).toEqual([true, null]);
    chipGate.rerender(gate(true, <FoodsTopPickChips choices={clear} marks={{}} onMark={vi.fn()} />));
    expect(tid("foods-top-pick-chips")).toBeTruthy();
  });
});
