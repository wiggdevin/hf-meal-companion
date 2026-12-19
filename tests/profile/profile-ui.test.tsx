// @vitest-environment jsdom
/** Profile UI component tests: GoalRateField, peanut normalization, and cooking effort round-trip. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GoalRateField, { goalChangePatch, rateClampCopy, rateLabel, rateSentence } from "@/components/GoalRateField";
import { PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import { persistCompletedOnboarding } from "@/lib/profile/onboarding-client";
import { advisoryFlags, createOnboardingState, enforcedFlags } from "@/lib/profile/onboarding-state";
import { suggestedPreferenceFlags } from "@/lib/profile/prefs-client";
import { defaultSettings } from "@/lib/store";
import {
  cookingEffortFromDietPrefs, settingsProfileFromRow, settingsProfileToRow, settingsWithCookingEffort,
} from "@/lib/sync/user-settings";
import type { Settings } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const styles = { fieldClass: "well", labelClassName: "", captionClassName: "" };
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
afterEach(cleanup);

describe("GoalRateField", () => {
  it("handles presets, selection, hidden goals, prompts, clamp copy, labels, sentences, and patches", () => {
    const onChange = vi.fn();
    render(<GoalRateField goal="lose_fat" value={-50} onChange={onChange} {...styles} />);
    const trigger = screen.getByRole("combobox", { name: "Goal rate" });
    expect(trigger.textContent).toContain(rateLabel("lose_fat", -50));
    fireEvent.click(trigger);
    for (const bp of [-25, -50, -75]) expect(screen.getByRole("option", { name: rateLabel("lose_fat", bp) })).toBeTruthy();
    expect(screen.queryByRole("option", { name: rateLabel("gain_muscle", 10) })).toBeNull();
    fireEvent.click(screen.getByRole("option", { name: rateLabel("lose_fat", -25) }));
    expect(onChange).toHaveBeenCalledWith(-25);
    expect(document.body.textContent).not.toMatch(/medical|safety limit/i);

    for (const goal of ["maintain", "recomp"] as const) {
      expect(html(<GoalRateField goal={goal} value={0} onChange={vi.fn()} {...styles} />)).not.toContain('aria-label="Goal rate"');
    }
    const optional = html(<GoalRateField goal="lose_fat" value={null} onChange={vi.fn()} {...styles} />);
    const required = html(<GoalRateField goal="lose_fat" value={null} onChange={vi.fn()} required {...styles} />);
    expect([optional.includes("Choose a rate"), optional.includes("at maintenance until you choose"),
      required.includes("Choose a rate to continue"), required.includes("at maintenance until you choose")])
      .toEqual([true, true, true, false]);

    const capped = { tdeeKcal: 1873, kcalMin: 1430, targetKcal: 1498, bound: "rate_cap" as const, effectiveRatePctWeek: -0.4697 };
    expect(rateClampCopy(capped, -75))
      .toBe("−0.75%/week exceeds the plan limit. Using 20% below your current TDEE: 1,498 kcal/day, about −0.47%/week.");
    expect(rateClampCopy({ ...capped, targetKcal: 2060, effectiveRatePctWeek: 0.2382 }, 25))
      .toBe("+0.25%/week exceeds the plan limit. Using 10% above your current TDEE: 2,060 kcal/day, about +0.24%/week.");
    expect(rateClampCopy({ ...capped, targetKcal: 1430, bound: "kcal_min" }, -75))
      .toBe("Your selected rate would fall below your 1,430 kcal/day nutrition minimum. "
        + "Using 1,430 kcal/day; progress may be slower.");
    expect(rateClampCopy({ ...capped, targetKcal: 1673, bound: null }, -25)).toBeNull();
    expect(html(<GoalRateField goal="lose_fat" value={-75} onChange={vi.fn()} outcome={capped} {...styles} />))
      .toContain("exceeds the plan limit");
    expect([rateLabel("gain_muscle", 25), rateLabel("gain_muscle", 10), rateLabel("gain_muscle", 20),
      rateLabel("lose_fat", -25), rateLabel("lose_fat", -75)]).toEqual([
      expect.stringMatching(/^Fast/), expect.stringMatching(/^Slow/), expect.stringMatching(/^Steady .*recommended/),
      expect.stringMatching(/^Slow/), expect.stringMatching(/^Fast/),
    ]);
    expect([rateSentence("lose_fat", -50), rateSentence("gain_muscle", 10), rateSentence("recomp", 0),
      rateSentence("lose_fat", null), goalChangePatch("gain_muscle"), goalChangePatch("recomp"), goalChangePatch("")]).toEqual([
      "losing 0.5% of body weight a week", "gaining 0.1% of body weight a week", "at maintenance",
      "at maintenance until you choose a rate", { goal: "gain_muscle", goalRateBpWeek: 20 },
      { goal: "recomp", goalRateBpWeek: 0 }, { goal: null, goalRateBpWeek: null },
    ]);
  });
});

describe("peanut preference normalization and cooking effort lifestyle", () => {
  beforeEach(async () => { await resetTestAccount(); });

  it("normalizes legacy no_nuts to no_peanuts and round-trips cooking effort", async () => {
    const legacy = () => createOnboardingState({ ...defaultSettings(), sex: "female", birthYear: 1996, heightCm: 165, weightKg: 60,
      activityLevel: "moderate", goal: "recomp", trainingWeekdays: [1, 3, 4, 5], dietPrefs: { text: "No nuts", flags: ["no_nuts"] } });
    const savedLocal: Settings[] = [];
    const savedSynced: Settings[] = [];
    await persistCompletedOnboarding(defaultSettings(), legacy(), new Date("2026-09-20T12:00:00.000Z"), {
      saveLocal: vi.fn((s: Settings) => { savedLocal.push(s); }),
      saveSynced: vi.fn(async (s: Settings) => { savedSynced.push(s); return undefined; }),
      saveWeighIn: vi.fn(async () => null), loadConstraints: vi.fn(async () => null), saveConstraints: vi.fn(),
      localDate: () => "2026-09-20", hasWeighIn: () => true, openFoodWorld: async () => {},
    });
    const markup = html(createElement(PreferencesStep, { state: legacy(), dispatch: () => {}, onBlur: () => {}, classifying: false }));
    expect([savedSynced[0]?.dietPrefs?.flags, savedLocal[0]?.dietPrefs?.flags,
      markup.includes("No peanuts"), markup.includes(">No nuts</button>"),
      suggestedPreferenceFlags({ no_nuts: 0.99 }), enforcedFlags().includes("no_peanuts"),
      enforcedFlags().includes("no_nuts" as never), advisoryFlags().includes("no_nuts" as never)])
      .toEqual([["no_peanuts"], ["no_peanuts"], true, false, ["no_peanuts"], true, false, false]);

    const row = settingsProfileToRow(settingsWithCookingEffort(defaultSettings(), "minimal"));
    const unknown = settingsProfileFromRow({ diet_prefs: { flags: [], lifestyle: { cookingEffort: "sometimes" } } as never });
    expect([row.diet_prefs, settingsProfileFromRow(row).dietPrefs, cookingEffortFromDietPrefs(row.diet_prefs),
      unknown.dietPrefs, cookingEffortFromDietPrefs(unknown.dietPrefs)])
      .toEqual([{ flags: [], lifestyle: { cookingEffort: "minimal" } }, row.diet_prefs, "minimal", { flags: [] }, null]);
  });
});
