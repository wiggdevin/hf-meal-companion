/** W047 (d): earliest instant a confirmed hard rule changes verdict without a token move. */
import { describe, expect, it } from "vitest";
import { nextRuleBoundary } from "@/lib/policy/profiles/rule-boundary";
import { makeInstance, makeRule } from "./profiles/_helpers";

const NOW = new Date("2026-10-17T12:00:00Z");
const rule = (over = {}) => makeRule("meat", "p", { hardBasis: "religious", evidenceStrength: null, ...over });

describe("nextRuleBoundary", () => {
  it("handles empty/inactive rules, earliest future edge/expiry, and invalid dates", () => {
    const at = { expiresAt: "2026-10-18T00:00:00Z" };
    expect(nextRuleBoundary([], NOW)).toBeNull();
    expect(nextRuleBoundary([makeInstance("p", [rule()])], NOW)).toBeNull();
    expect(nextRuleBoundary([makeInstance("p", [
      rule({ ...at, strength: "avoid" }), rule({ ...at, confirmation: "unconfirmed" }), rule({ ...at, hardBasis: null }),
    ])], NOW)).toBeNull();
    const fasting = rule({ window: "calendar", activeWindows: [
      { start: "2026-10-17T05:00:00Z", end: "2026-10-17T18:00:00Z" },
      { start: "2026-10-18T05:00:00Z", end: "2026-10-18T18:00:00Z" },
    ] });
    const course = rule({ expiresAt: "2026-10-20T00:00:00Z" });
    expect(nextRuleBoundary([makeInstance("p", [fasting, course])], NOW)?.toISOString()).toBe("2026-10-17T18:00:00.000Z");
    expect(nextRuleBoundary([makeInstance("p", [course])], NOW)?.toISOString()).toBe("2026-10-20T00:00:00.000Z");
    expect(nextRuleBoundary([makeInstance("p", [rule({ expiresAt: "not a date" })])], NOW)).toBeUndefined();
    expect(nextRuleBoundary([makeInstance("p", [rule({ expiresAt: "2026-10-18T00:00:00Z" }),
      rule({ expiresAt: "not a date" })])], NOW)).toBeUndefined();
  });
});
