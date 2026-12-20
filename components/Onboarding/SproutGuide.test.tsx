// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MotionConfig } from "motion/react";
import SproutGuide from "./SproutGuide";
import DietaryProfilePicker from "./DietaryProfilePicker";
import { BeatQuestion } from "./beats/BeatQuestion";
import { FactQuestion } from "./facts/FactQuestion";
import { GoalPillRow } from "./facts/GoalPillRow";
import { SexChipRow } from "./facts/SexChipRow";
import { emptyFacts } from "./facts/types";

afterEach(cleanup);

describe("SproutGuide, DietaryProfilePicker unmount, and h2 question headings", () => {
  it("SproutGuide announces live lines, passes poses/size through, and keeps text under reduced motion", () => {
    const { container, rerender } = render(<SproutGuide pose="listening" line="Sprout is listening." size={168} />);
    expect(screen.getByText("Sprout is listening.").getAttribute("aria-live")).toBe("polite");
    expect(container.querySelector("[data-sprout-guide-size]")?.getAttribute("data-sprout-guide-size")).toBe("168");
    rerender(<SproutGuide pose="pointing" line="Still need your height." />);
    expect(screen.getByText("Still need your height.").getAttribute("aria-live")).toBe("polite");
    expect(screen.queryByText("Sprout is listening.")).toBeNull();
    for (const pose of ["listening", "thinking", "pointing", "wave", "joyful"] as const) {
      rerender(<SproutGuide pose={pose} line="…" />);
      expect(container.querySelector("[data-pose]")?.getAttribute("data-pose")).toBe(pose);
    }
    cleanup();
    render(<MotionConfig reducedMotion="always"><SproutGuide pose="sleepy" line="Resting, nothing is missing." /></MotionConfig>);
    expect(screen.getByText("Resting, nothing is missing.").getAttribute("aria-live")).toBe("polite");
  });

  it("DietaryProfilePicker reports settled on unmount and ignores callback identity rerenders", () => {
    const first = vi.fn(); const second = vi.fn();
    const { rerender, unmount } = render(<DietaryProfilePicker onWriteState={first} />);
    rerender(<DietaryProfilePicker onWriteState={second} />);
    expect(first).not.toHaveBeenLastCalledWith(expect.objectContaining({ pending: true }));
    const before = second.mock.calls.length;
    unmount();
    expect(second.mock.calls.length).toBe(before + 1);
    expect(second).toHaveBeenLastCalledWith({ pending: false, error: null });
  });

  it("renders every onboarding question component as an h2 heading", () => {
    render(<BeatQuestion>Any food practices?</BeatQuestion>);
    screen.getByRole("heading", { level: 2, name: "Any food practices?" }); cleanup();
    render(<FactQuestion field="birthYear" facts={emptyFacts()} onAnswer={() => {}} />);
    screen.getByRole("heading", { level: 2, name: "How old are you?" }); cleanup();
    render(<GoalPillRow onSelect={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/main goal/); cleanup();
    render(<GoalPillRow onSelect={() => {}} question="What is your goal?" />);
    screen.getByRole("heading", { level: 2, name: "What is your goal?" }); cleanup();
    render(<SexChipRow onSelect={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/male or female/); cleanup();
    render(<SexChipRow onSelect={() => {}} question="Sex, for the math?" />);
    screen.getByRole("heading", { level: 2, name: "Sex, for the math?" });
  });
});
