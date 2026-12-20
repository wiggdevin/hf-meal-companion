import { describe, expect, it } from "vitest";
import { sectionFor } from "./section";

describe("sectionFor", () => {
  it.each([
    ["maps each tab", [["/", "today"], ["/body", "body"], ["/foods", "foods"], ["/coach", "coach"], ["/settings", "settings"]]],
    ["sub-routes", [["/foods/123", "foods"], ["/settings/targets", "settings"]]],
    ["folded routes", [["/recipes", "foods"], ["/scan", "foods"], ["/week", "today"], ["/onboarding", "settings"]]],
    ["fallback", [["/sign-in", "today"], ["/foodsy", "today"]]],
  ] as const)("%s", (_n, pairs) => pairs.forEach(([p, s]) => expect(sectionFor(p)).toBe(s)));
});
