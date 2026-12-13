/** Typed text as figures, and figures as words: what nobody gave is never a number. */
import { describe, expect, it } from "vitest";
import { clockText, distanceText, fromMetres, lengthText, loadText, parseFigure, repsText, toMetres } from "@/lib/training/figures";

describe("typed text", () => {
  const load = (text: string) => parseFigure(text, { min: 0, max: 1000 });
  it.each([["62.5", 62.5], ["62,5", 62.5], [" 60 ", 60], ["0", 0], ["62.", 62]])("%s is %d", (text, value) =>
    expect(load(text)).toEqual({ value, valid: true }));
  it("an empty field is left out, not 0", () => expect(load("  ")).toEqual({ value: null, valid: true }));
  it.each(["1,000", "-5", "5e2", "abc", "1001", "."])("%s is refused", (text) =>
    expect(load(text)).toEqual({ value: null, valid: false }));
  it("steps hold", () => {
    expect(parseFigure("7.5", { min: 1, max: 10, step: 0.5 }).valid).toBe(true);
    expect(parseFigure("7.3", { min: 1, max: 10, step: 0.5 }).valid).toBe(false);
  });
});

describe("words", () => {
  it("an unknown figure is named as one", () => {
    expect([loadText({ load: null, unit: null, bodyweight: false }), repsText(null), distanceText(null, "km")])
      .toEqual(["load unknown", "reps unknown", "Unknown"]);
  });
  it("the body, added weight and help", () => {
    expect([null, 10, -20].map((load) => loadText({ load, unit: load === null ? null : "kg", bodyweight: true })))
      .toEqual(["bodyweight", "bodyweight + 10 kg", "bodyweight with 20 kg of help"]);
  });
  it("a distance reads back as it was typed", () => {
    for (const [value, unit] of [[3.1, "mi"], [26.2, "mi"], [5.25, "km"], [0.01, "mi"]] as const) {
      expect(fromMetres(toMetres(value, unit), unit)).toBe(String(value));
    }
  });
  it("clocks and lengths", () => {
    expect([clockText(65), clockText(3725), clockText(-3), lengthText(3_725_000), lengthText(0)])
      .toEqual(["1:05", "1:02:05", "0:00", "1 h 2 min 5 s", "0 s"]);
  });
});
