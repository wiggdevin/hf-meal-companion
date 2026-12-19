// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterChoices } from "@/lib/foods/starter";
import { EMPTY_RULES, qTid, tap, tid } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const pile = vi.hoisted(() => ({ props: null as null | { plannedMeals?: number } }));
vi.mock("./FallingFoodPile", () => ({
  default: (props: { plannedMeals?: number }) => { pile.props = props; return <div data-testid="falling-food-pile" />; },
}));
vi.mock("./DietaryProfilePicker", () => ({ default: () => <div data-testid="rule-editor" /> }));
import { FallingFoodsStep } from "./FoodsStep";

afterEach(() => { cleanup(); pile.props = null; });
const choices = starterChoices([], EMPTY_RULES);

describe("FallingFoodsStep safety gate and plannedMeals", () => {
  it("skips second gate after health round, asks otherwise, and forwards plannedMeals", () => {
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} safetyAnswered plannedMeals={4} />);
    expect([qTid("allergy-condition-gate"), Boolean(tid("falling-food-pile")), pile.props?.plannedMeals]).toEqual([null, true, 4]);
    cleanup();
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} />);
    expect([Boolean(tid("allergy-condition-gate")), qTid("falling-food-pile")]).toEqual([true, null]);
  });

  it("waits for re-read before opening the pile, and stays shut on failure", async () => {
    let finish: () => void = () => undefined;
    const ok = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} onRulesConfirmed={ok} />);
    tap("Allergy or rule"); tap(/I’m done/);
    expect([ok.mock.calls.length, qTid("falling-food-pile")]).toEqual([1, null]);
    await act(async () => { finish(); }); expect(tid("falling-food-pile")).toBeTruthy();
    cleanup();
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()}
      onRulesConfirmed={vi.fn(async () => { throw new Error("offline"); })} />);
    tap("Allergy or rule"); await act(async () => { tap(/I’m done/); });
    expect([Boolean(tid("allergy-condition-gate")), qTid("falling-food-pile")]).toEqual([true, null]);
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn’t check your food rules/);
  });
});
