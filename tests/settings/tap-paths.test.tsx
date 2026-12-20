/** AppProfileCard and TargetsSection low-tap edit paths. */
import { renderToStaticMarkup as html } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import AppProfileCard from "@/components/settings/AppProfileCard";
import TargetsSection from "@/components/settings/TargetsSection";
import { defaultSettings } from "@/lib/store";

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
});
