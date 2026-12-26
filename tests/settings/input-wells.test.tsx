// @vitest-environment jsdom
/** Settings input wells: schedule time inputs, the shift stepper, and meal count confirmation. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ScheduleSection from "@/components/settings/ScheduleSection";

afterEach(cleanup);
describe("Settings input wells", () => {
  const schedule = (extra: Partial<Parameters<typeof ScheduleSection>[0]> = {}) =>
    <ScheduleSection shiftMinutes={0} slotTimes={{}} onShiftChange={() => {}} onSlotTimeChange={() => {}} {...extra} />;
  it("keeps every schedule time input visible and tied to its visible label", () => {
    const inputs = [...render(schedule()).container.querySelectorAll<HTMLInputElement>('input[type="time"]')];
    expect(inputs).toHaveLength(3);
    for (const input of inputs) {
      expect(input.className).toContain("well");
      expect(input.labels).toHaveLength(1);
      expect(input.labels?.[0]?.textContent?.trim()).not.toBe("");
    }
  });
  it("puts the day-shift stepper in a labeled inset well", () => {
    render(schedule());
    expect(screen.getByRole("group", { name: "Shift the whole day" }).className).toContain("well");
  });
  it("passes a chosen meal count from the labeled stepper after confirmation", () => {
    const onMealsPerDayChange = vi.fn();
    render(schedule({ mealsPerDay: 4, onMealsPerDayChange }));
    fireEvent.click(screen.getByRole("button", { name: "More meals" })); expect(onMealsPerDayChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Change to 5 meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Fewer meals" }));
    fireEvent.click(screen.getByRole("button", { name: "Change to 3 meals" }));
    expect(onMealsPerDayChange.mock.calls).toEqual([[5], [3]]);
  });
});
