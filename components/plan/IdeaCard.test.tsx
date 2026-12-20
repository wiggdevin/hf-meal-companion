// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import IdeaCard from "@/components/plan/IdeaCard";
import type { ComposedMeal } from "@/lib/coach/compose";

afterEach(cleanup);
describe("IdeaCard", () => {
  const meal = { wish: "Salmon and rice", totals: { kcal: 520, protein: 38, carbs: 50, fat: 16 },
    items: [{ name: "Salmon", grams: 140 }, { name: "Rice", grams: 180 }] } as unknown as ComposedMeal;
  it("places when idle and holds actions while placing", () => {
    const onPlace = vi.fn();
    render(<IdeaCard meal={meal} label="Meal 2" busy={false} placing={false} onPlace={onPlace} onSkip={() => {}} />);
    expect([screen.getByText("Salmon and rice"), screen.getByText("Salmon 140 g · Rice 180 g")]).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /Put it in Meal 2/ })); expect(onPlace).toHaveBeenCalledTimes(1); cleanup();
    render(<IdeaCard meal={meal} label="Meal 2" busy placing onPlace={() => {}} onSkip={() => {}} />);
    expect(screen.getByRole("button", { name: /Put it in Meal 2/ }).getAttribute("data-status")).toBe("pending");
    expect((screen.getByRole("button", { name: "Not this: Salmon and rice" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
