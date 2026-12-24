/** AppProfileCard and TargetsSection low-tap edit paths. */
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AppProfileCard from "@/components/settings/AppProfileCard";
import TargetsSection from "@/components/settings/TargetsSection";
import { defaultSettings } from "@/lib/store";
import type { Settings, TargetInputs } from "@/lib/types";

describe("Settings low-tap edit paths", () => {
  it("renders profile details, unspecified sex, direct target controls, and conditional rate picker", () => {
    const profile = { ...defaultSettings(), heightCm: 165, heightUnit: "ft_in" as const, weightKg: 60, weightUnit: "lb" as const,
      birthYear: 1996, sex: "female" as const, bodyFatPct: 20, activityLevel: "moderate" as const,
      goal: "recomp" as const, trainingWeekdays: [1, 3, 4, 5] };
    expect(html(<AppProfileCard settings={{ ...profile, sex: "unspecified" as const }} setup={false}
      training={null} rest={null} />)).toContain("Prefer not to say");
    const full = html(<AppProfileCard settings={profile} setup={false} training={null} rest={null} />);
    for (const v of ["Height", "5 ft 5 in", "Weight", "132.3 lb", "Age", "Female", "Body fat", "20%", "Edit profile"]) {
      expect(full).toContain(v);
    }
    expect(full).not.toContain("Redo setup");
    const recomp = html(<TargetsSection settings={profile} onProfileChange={vi.fn()}>{null}</TargetsSection>);
    for (const t of ['aria-label="Goal"', 'aria-label="Activity level"', 'aria-label="Training day Monday"', 'aria-pressed="true"']) {
      expect(recomp).toContain(t);
    }
    expect(recomp).not.toContain('aria-label="Goal rate"');
    const losing = html(<TargetsSection settings={{ ...profile, goal: "lose_fat", goalRateBpWeek: -50 }}
      onProfileChange={vi.fn()}>{null}</TargetsSection>);
    expect(losing).toContain('aria-label="Goal rate"');
    expect(losing).toMatch(
      /role="combobox" aria-label="Goal rate"[^>]*>\s*<span[^>]*>Steady · −0\.5% of body weight a week \(recommended\)/);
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
    const caption = (settings: Settings) => html(<TargetsSection settings={settings} onProfileChange={vi.fn()}>{null}</TargetsSection>)
      .match(/exceeds the plan limit[^<]*/)?.[0];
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
