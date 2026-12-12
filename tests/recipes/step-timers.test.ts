/** Phase 20 2a R5 (D10): step timers come only from a time the step names. Negatives first. */
import { describe, expect, it } from "vitest";
import { stepTimers, timeLeft, timerLabel } from "@/lib/recipes/step-timers";

describe("no time named, no timer", () => {
  it.each([
    "Simmer the beans with salt.",
    "Cook until golden.",
    "Season to taste and serve.",
    "Add 2 cups of stock.",
    "Bake at 200 degrees.",
    "Cut into 4 pieces, then rest.",
    "0 minutes",
    "for 7 to 5 minutes",
    // A number that is part of a larger one names no whole-number time (Sol WARN 10).
    "Braise 1.5 hours.",
    "Rest 1/2 hour.",
    "Rest 1 1/2 hours.",
    "Cool to -5 minutes before.",
    "Bake 12-15 minutes.",
    "Bake 12–15 minutes.",
    "Bake 5 to 7.5 minutes.",
    "Steep 2,5 minutes.",
  ])("%s", (text) => {
    expect(stepTimers(text)).toEqual([]);
  });
});

describe("each phrase", () => {
  it("N minute(s)", () => {
    expect(stepTimers("Simmer for 8 minutes.")).toEqual([{ minutes: 8, phrase: "8 minutes", range: false }]);
    expect(stepTimers("Rest 1 minute.")).toEqual([{ minutes: 1, phrase: "1 minute", range: false }]);
  });

  it("N to M minutes uses the lower bound and keeps the range", () => {
    expect(stepTimers("Fry for 5 to 6 minutes.")).toEqual([{ minutes: 5, phrase: "5 to 6 minutes", range: true }]);
    expect(stepTimers("Sear 5 to 7 minutes per side.")[0]).toMatchObject({ minutes: 5, phrase: "5 to 7 minutes" });
    expect(stepTimers("8 minutes, then stir.")).toEqual([{ minutes: 8, phrase: "8 minutes", range: false }]);
    expect(stepTimers("Stir (5 minutes).")[0]).toMatchObject({ minutes: 5 });
  });

  it("N hour(s)", () => {
    expect(stepTimers("Braise for 1 hour.")).toEqual([{ minutes: 60, phrase: "1 hour", range: false }]);
    expect(stepTimers("Chill 2 to 3 hours.")).toEqual([{ minutes: 120, phrase: "2 to 3 hours", range: true }]);
  });

  it("a step with two times offers both, in order", () => {
    expect(stepTimers("Roast for 20 minutes. Rest it for 5 minutes.").map((timer) => timer.minutes)).toEqual([20, 5]);
  });

  it("labels and the countdown", () => {
    expect(timerLabel({ minutes: 5, phrase: "5 to 7 minutes", range: true })).toBe("Start 5 min timer");
    expect(timeLeft(65_000)).toBe("1:05");
    expect(timeLeft(3_600_000)).toBe("1:00:00");
    expect(timeLeft(-5)).toBe("0:00");
  });
});
