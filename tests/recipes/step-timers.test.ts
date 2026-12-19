/** Phase 20 2a R5 (D10): step timers come only from a time the step names. */
import { expect, it } from "vitest";
import { stepTimers, timeLeft, timerLabel } from "@/lib/recipes/step-timers";

it("parses valid times/ranges/hours, formats labels/countdowns, and rejects non-whole/missing times", () => {
  for (const s of ["Simmer the beans with salt.", "Cook until golden.", "Season to taste and serve.", "Add 2 cups of stock.",
    "Bake at 200 degrees.", "Cut into 4 pieces, then rest.", "0 minutes", "for 7 to 5 minutes", "Braise 1.5 hours.",
    "Rest 1/2 hour.", "Rest 1 1/2 hours.", "Cool to -5 minutes before.", "Bake 12-15 minutes.", "Bake 12–15 minutes.",
    "Bake 5 to 7.5 minutes.", "Steep 2,5 minutes."]) expect(stepTimers(s)).toEqual([]);
  expect([stepTimers("Simmer for 8 minutes."), stepTimers("Rest 1 minute."), stepTimers("Fry for 5 to 6 minutes."),
    stepTimers("8 minutes, then stir."), stepTimers("Braise for 1 hour."), stepTimers("Chill 2 to 3 hours.")]).toEqual([
    [{ minutes: 8, phrase: "8 minutes", range: false }], [{ minutes: 1, phrase: "1 minute", range: false }],
    [{ minutes: 5, phrase: "5 to 6 minutes", range: true }], [{ minutes: 8, phrase: "8 minutes", range: false }],
    [{ minutes: 60, phrase: "1 hour", range: false }], [{ minutes: 120, phrase: "2 to 3 hours", range: true }]]);
  expect(stepTimers("Sear 5 to 7 minutes per side.")[0]).toMatchObject({ minutes: 5, phrase: "5 to 7 minutes" });
  expect(stepTimers("Stir (5 minutes).")[0]).toMatchObject({ minutes: 5 });
  expect(stepTimers("Roast for 20 minutes. Rest it for 5 minutes.").map((t) => t.minutes)).toEqual([20, 5]);
  expect([timerLabel({ minutes: 5, phrase: "5 to 7 minutes", range: true }),
    timeLeft(65_000), timeLeft(3_600_000), timeLeft(-5)]).toEqual(["Start 5 min timer", "1:05", "1:00:00", "0:00"]);
});
