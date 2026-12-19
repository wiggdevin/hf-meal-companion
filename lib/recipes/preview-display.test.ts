import { expect, it } from "vitest";
import { displayMinutes } from "./preview-display";

it("formats short times in minutes and long ones in hours", () => {
  expect([25, 60, 75, 488].map(displayMinutes)).toEqual(["25 min", "1 hr", "1 hr 15 min", "8 hr 8 min"]);
});
