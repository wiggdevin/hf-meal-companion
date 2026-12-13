// @vitest-environment jsdom
/**
 * Lane 2 (onboarding bug fixes, A3): the falling-food step inside the legacy form.
 * - The form's own health round (`SafetyRound`) already asked about allergies and conditions, so
 *   `safetyAnswered` opens the pile without asking a second time.
 * - A rule confirmed from the gate re-reads the account's choices first; the pile opens only after
 *   that re-read, and a failed re-read keeps the gate shut (fail-closed).
 * - The plan's meal count reaches the pile (`plannedMeals`).
 */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { starterChoices } from "@/lib/foods/starter";

const pile = vi.hoisted(() => ({ props: null as null | { plannedMeals?: number } }));
vi.mock("./FallingFoodPile", () => ({
  default: (props: { plannedMeals?: number }) => {
    pile.props = props;
    return <div data-testid="falling-food-pile" />;
  },
}));
vi.mock("./DietaryProfilePicker", () => ({ default: () => <div data-testid="rule-editor" /> }));

import { FallingFoodsStep } from "./FoodsStep";

afterEach(() => { cleanup(); pile.props = null; });

const profile = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
const choices = starterChoices([], profile);

describe("FallingFoodsStep: no second safety question", () => {
  it("opens the pile at once when the health round already ran", () => {
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} safetyAnswered />);
    expect(screen.queryByTestId("allergy-condition-gate")).toBeNull();
    expect(screen.getByTestId("falling-food-pile")).toBeTruthy();
  });

  it("still asks first when no health round ran", () => {
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} />);
    expect(screen.getByTestId("allergy-condition-gate")).toBeTruthy();
    expect(screen.queryByTestId("falling-food-pile")).toBeNull();
  });

  it("passes the plan's meal count to the pile", () => {
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} safetyAnswered plannedMeals={4} />);
    expect(pile.props?.plannedMeals).toBe(4);
  });
});

describe("FallingFoodsStep: a rule confirmed from the gate re-reads before the pile opens", () => {
  it("waits for the re-read, then opens", async () => {
    let finish: () => void = () => undefined;
    const onRulesConfirmed = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} onRulesConfirmed={onRulesConfirmed} />);
    fireEvent.click(screen.getByRole("button", { name: "Allergy or rule" }));
    fireEvent.click(screen.getByRole("button", { name: /I’m done/ }));
    expect(onRulesConfirmed).toHaveBeenCalledTimes(1);
    // Still the gate while the re-read runs: no food UI on a stale, pre-edit list.
    expect(screen.queryByTestId("falling-food-pile")).toBeNull();
    await act(async () => { finish(); });
    expect(screen.getByTestId("falling-food-pile")).toBeTruthy();
  });

  it("keeps the gate shut when the re-read fails", async () => {
    const onRulesConfirmed = vi.fn(async () => { throw new Error("offline"); });
    render(<FallingFoodsStep choices={choices} marks={{}} onMark={vi.fn()} onRulesConfirmed={onRulesConfirmed} />);
    fireEvent.click(screen.getByRole("button", { name: "Allergy or rule" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /I’m done/ })); });
    expect(screen.getByTestId("allergy-condition-gate")).toBeTruthy();
    expect(screen.queryByTestId("falling-food-pile")).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/Couldn’t check your food rules/);
  });
});
