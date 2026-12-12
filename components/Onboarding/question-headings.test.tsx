// @vitest-environment jsdom
/** Lane 2 (A4): every onboarding question is a level-2 heading, so the arriving beat's focus
 *  lands on it and a screen reader can jump between questions. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BeatQuestion } from "@/components/Onboarding/beats/BeatQuestion";
import { FactQuestion } from "@/components/Onboarding/facts/FactQuestion";
import { GoalPillRow } from "@/components/Onboarding/facts/GoalPillRow";
import { SexChipRow } from "@/components/Onboarding/facts/SexChipRow";
import { emptyFacts } from "@/components/Onboarding/facts/types";

afterEach(cleanup);

describe("onboarding questions are h2 headings", () => {
  it("BeatQuestion", () => {
    render(<BeatQuestion>Any food practices?</BeatQuestion>);
    expect(screen.getByRole("heading", { level: 2, name: "Any food practices?" })).toBeTruthy();
  });

  it("FactQuestion", () => {
    render(<FactQuestion field="birthYear" facts={emptyFacts()} onAnswer={() => {}} />);
    expect(screen.getByRole("heading", { level: 2, name: "How old are you?" })).toBeTruthy();
  });

  it("GoalPillRow, with and without its own question", () => {
    render(<GoalPillRow onSelect={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/main goal/);
    cleanup();
    render(<GoalPillRow onSelect={() => {}} question="What is your goal?" />);
    expect(screen.getByRole("heading", { level: 2, name: "What is your goal?" })).toBeTruthy();
  });

  it("SexChipRow, with and without its own question", () => {
    render(<SexChipRow onSelect={() => {}} />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toMatch(/male or female/);
    cleanup();
    render(<SexChipRow onSelect={() => {}} question="Sex, for the math?" />);
    expect(screen.getByRole("heading", { level: 2, name: "Sex, for the math?" })).toBeTruthy();
  });
});
