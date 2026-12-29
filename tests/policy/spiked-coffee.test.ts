/** A spiked hot or cold coffee drink is not read as free of alcohol. */
import { expect, it } from "vitest";
import { dietFacetOutcome } from "@/lib/policy/diet-evidence";

const outcome = (foodName: string) =>
  dietFacetOutcome("alcohol", { foodName, ingredientsText: "Water, cane sugar, cream, salt.", ingredientsTextIsLabel: true });

it.each(["Spiked coffee", "Spiked latte", "Spiked mocha", "Spiked chai", "Spiked vanilla cold brew", "Spiked tea"])(
  "%s is unknown", (name) => expect(outcome(name)).toBe("unknown"));
it("coffee alone is still clear", () => expect(outcome("Coffee")).toBe("absent"));
