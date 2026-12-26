/** TargetsSection low-tap edit paths. */
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { rateClampCopy } from "@/components/goal-rate-copy";
import { rateOutcome } from "@/components/settings/goal-copy";
import { detailsLine } from "@/components/settings/row-copy";
import TargetsSection from "@/components/settings/TargetsSection";
import { defaultSettings } from "@/lib/store";
import type { Settings, TargetInputs } from "@/lib/types";

describe("Settings low-tap edit paths", () => {
  it("says the details in one line, leaves out what is not known, and has direct target controls and one link to the goal", () => {
    const profile = { ...defaultSettings(), heightCm: 165, heightUnit: "ft_in" as const, weightKg: 60, weightUnit: "lb" as const,
      birthYear: 1996, sex: "female" as const, bodyFatPct: 20, activityLevel: "moderate" as const,
      goal: "recomp" as const, trainingWeekdays: [1, 3, 4, 5] };
    const age = `${new Date().getFullYear() - 1996} years`;
    expect(detailsLine(profile)).toBe(`Female, ${age}, 5 ft 5 in, 132.3 lb, 20% body fat`);
    expect(detailsLine({ ...profile, sex: "unspecified", heightCm: null, weightUnit: "kg", bodyFatPct: null })).toBe(`${age}, 60 kg`);
    expect(detailsLine(defaultSettings())).toBe("Not set yet");
    // The weight that the targets were made from: a weigh-in counts, and the weight from setup is left behind.
    expect(detailsLine({ ...profile, weightUnit: "kg", activeTargetProfile: { inputs: { weightKg: 57.4 } } as Settings["activeTargetProfile"] })).toContain("57.4 kg");
    const recomp = html(<TargetsSection settings={profile} onProfileChange={vi.fn()} onEditDetails={vi.fn()} />);
    for (const t of ["Your details", "132.3 lb", 'href="/settings/agent#goal"', "Recomp", 'aria-label="Activity level"', 'aria-label="Training day Monday"', 'aria-pressed="true"']) {
      expect(recomp).toContain(t);
    }
  });

  it("explains a capped pace with the weight of the plan in force, and quotes no deficit that is not in force", () => {
    const fast: Settings = { ...defaultSettings(), heightCm: 165, weightKg: 70, birthYear: 1996, sex: "female", activityLevel: "active",
      goal: "lose_fat", goalRateBpWeek: -75, trainingWeekdays: [1, 3, 5] };
    const plan = (over: Partial<TargetInputs>, restKcal: number | null = null): Settings["activeTargetProfile"] => {
      const day = { kcal: 1700, protein: 124, carbs: 170, fat: 58 };
      return { revision: 2, source: "derived", effectiveFrom: "2026-09-19", training: day, rest: day,
        pins: { trainingKcal: null, restKcal, proteinG: null },
        inputs: { effectiveDate: "2026-09-19", weightKg: 70, weightSource: "weigh-in", trainingWeekdays: [1, 3, 5], activity: "active",
          goal: "lose_fat", goalRateBpWeek: -75, formulaName: "profile-energy-v1", ...over } };
    };
    const caption = (settings: Settings) => {
      const outcome = rateOutcome(settings);
      return outcome && rateClampCopy(outcome, settings.goalRateBpWeek!)?.match(/exceeds the plan limit.*/)?.[0];
    };
    const at62 = caption({ ...fast, weightKg: 62 });
    expect(at62).toBeTruthy(); expect(caption(fast)).not.toBe(at62);
    expect(caption({ ...fast, activeTargetProfile: plan({ weightKg: 62 }) })).toBe(at62);
    expect(caption({ ...fast, activeTargetProfile: plan({ goalRateBpWeek: 0 }) })).toBeUndefined();
    expect(caption({ ...fast, activeTargetProfile: plan({}, 2300) })).toBeUndefined();
    expect(caption({ ...fast, activeTargetProfile: plan({ formulaName: "adaptive-expenditure-v1" }) })).toBeUndefined();
    // A goal that has just been changed is not a held one.
    expect(caption({ ...fast, activeTargetProfile: plan({ goal: "recomp", goalRateBpWeek: 0 }) })).toBe(caption(fast));
  });
});
