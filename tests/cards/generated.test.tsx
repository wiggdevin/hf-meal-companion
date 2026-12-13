// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import GeneratedMeal from "@/components/jados/MealPanel";
import DayRings from "@/components/jados/DayRings";
import type { UiMealNode } from "@/lib/coach/ui-blocks";

afterEach(cleanup);
const meal: UiMealNode = { type: "meal", name: "Salmon rice bowl", items: ["150 g Salmon", "1 cup rice"],
  kcal: 541, protein: 52, carbs: 56, fat: 13 };

describe("MealPanel", () => {
  it("shows the plate by default and skips the toggle without ingredients", () => {
    const { container, rerender } = render(<GeneratedMeal node={meal} />);
    expect(container.querySelector("details")?.open).toBe(false);
    expect(screen.getByRole("heading").textContent).toBe(meal.name);
    rerender(<GeneratedMeal node={{ ...meal, items: [] }} />);
    expect(container.querySelector("details")).toBeNull();
  });

  it("opens prep, checks off individual portions and clears them on a changed meal", () => {
    const { container, rerender } = render(<GeneratedMeal node={{ ...meal, view: "prep" }} />);
    expect(container.querySelector("details")?.open).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "150 g Salmon" }));
    expect(screen.getByText("1 / 2")).toBeTruthy();
    rerender(<GeneratedMeal node={{ ...meal, view: "prep", items: ["100 g Salmon"] }} />);
    expect(screen.getByText("0 / 1")).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });
});

describe("DayRings", () => {
  it("changes the selected ring and retains exact totals over target", () => {
    render(<DayRings type="progress" items={[
      { nutrient: "protein", value: 55, target: 100 }, { nutrient: "carbs", value: 125, target: 100 },
    ]} />);
    expect(screen.getByText("55%")).toBeTruthy();
    const select = screen.getByRole("button", { name: /Carbs/ });
    fireEvent.click(select);
    expect(select.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("125%")).toBeTruthy();
    const value = screen.getByRole("progressbar", { name: "Carbs" });
    expect(value.getAttribute("aria-valuenow")).toBe("100");
    expect(value.getAttribute("aria-valuetext")).toBe("125 of 100 grams");
  });
});
