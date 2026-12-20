// @vitest-environment jsdom
/** Settings input wells: schedule time inputs, target/shift steppers, and meal count confirmation. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CaloriesCard from "@/components/settings/CaloriesCard";
import ProteinLockCard from "@/components/settings/ProteinLockCard";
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
  it("puts target and day-shift steppers in labeled inset wells", () => {
    render(<>
      <CaloriesCard trainingKcal={2200} restKcal={1750} trainingCaption={null} restCaption={null}
        trainingAlert={null} restAlert={null} onTrainingChange={() => {}} onRestChange={() => {}} />
      <ProteinLockCard proteinLocked={false} proteinG={135} proteinCaption={null} onToggleLock={() => {}} onProteinChange={() => {}} />
      {schedule()}
    </>);
    for (const label of ["Training day", "Rest day", "Protein"]) {
      expect(screen.getByRole("button", { name: `Increase ${label}` }).closest(".well")?.textContent).toContain(label);
    }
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
