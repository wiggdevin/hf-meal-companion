import { describe, expect, it, vi } from "vitest";
import { m } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { defaultSettings } from "./store";
import { applyDerivedProfile, resolveTargets } from "./targets";

describe("target revision authority", () => {
  it("returns no targets when revision cache is missing", () => expect(resolveTargets("rest", defaultSettings())).toBeNull());
  it("uses effective revision without applying local pins", () => {
    const profile = { revision: 4, training: m(2100, 130, 220, 78), rest: m(1800, 130, 150, 76),
      pins: { trainingKcal: null, restKcal: null, proteinG: null } };
    expect(resolveTargets("training-10", { ...defaultSettings(), activeTargetProfile: profile }))
      .toEqual({ macros: profile.training, pinned: false });
  });
  it("derives preview only when called with a complete profile", () => {
    const next = applyDerivedProfile({ ...defaultSettings(), sex: "female", birthYear: 1990, heightCm: 168,
      weightKg: 62, activityLevel: "moderate", goal: "recomp", trainingWeekdays: [] }, new Date("2026-09-20T12:00:00Z"));
    expect([next.activeTargetProfile?.inputs?.trainingWeekdays, next.activeTargetProfile?.revision,
      resolveTargets("training-10", next)]).toEqual([[], undefined, null]);
  });
  it.each(["Asia/Tokyo", "America/Los_Angeles"])("dates a preview by the phone's own day (%s)", (zone) => {
    vi.stubEnv("TZ", zone);
    try {
      const at = zone === "Asia/Tokyo" ? new Date(2026, 8, 20, 7) : new Date(2026, 8, 20, 21);
      expect(at.toISOString().slice(0, 10)).not.toBe("2026-09-20");
      expect(applyDerivedProfile({ ...defaultSettings(), sex: "female", birthYear: 1990, heightCm: 168, weightKg: 62,
        activityLevel: "moderate", goal: "recomp", trainingWeekdays: [] }, at).activeTargetProfile?.inputs?.effectiveDate).toBe("2026-09-20");
    } finally { vi.unstubAllEnvs(); }
  });
});
