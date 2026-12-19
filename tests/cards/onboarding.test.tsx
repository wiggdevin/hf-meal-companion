/** Render spec for OnboardingSteps: body, activity, goal, preferences, classifying, plan incomplete, plan complete. */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup as html } from "react-dom/server";
import { ActivityStep, BodyStep, GoalStep, PlanStep, PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import { createOnboardingState, missingProfileFields, onboardingReducer, type OnboardingAction, type OnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import { has, noop } from "./_kit";

const BASE = defaultSettings();
const EMPTY = createOnboardingState(BASE);
const stateAfter = (...actions: OnboardingAction[]) => actions.reduce(onboardingReducer, EMPTY);
const COMPLETE = stateAfter(
  { type: "set_sex", value: "female" }, { type: "edit_body", key: "birthYear", value: "1994" },
  { type: "edit_body", key: "heightCm", value: "168" }, { type: "edit_weight", value: "62" },
  { type: "set_activity", value: "moderate" }, { type: "set_goal", value: "recomp" },
);

describe("OnboardingSteps", () => {
  it("renders body, activity, goal, preferences (idle and classifying), plan incomplete, and plan complete", () => {
    has(
      html(<BodyStep state={EMPTY} dispatch={noop} />),
      ["Used to calculate your starting plan.", 'aria-label="Height"', 'aria-label="Birth year"'],
      [/Stored in kilograms\.|Age today:/],
    );
    has(html(<BodyStep state={COMPLETE} dispatch={noop} />), ["Age today:"]);
    has(html(<ActivityStep state={EMPTY} dispatch={noop} />), ["Sedentary", "Light", "Moderate", "Active", "Very active", "Training days"], ['aria-pressed="true"']);
    const chosenHtml = html(<ActivityStep state={COMPLETE} dispatch={noop} />);
    has(chosenHtml, ['aria-pressed="true"']);
    const chosen = (/<button[^>]*aria-pressed="true"[^>]*class="([^"]*)"[^>]*><span[^>]*>Moderate</.exec(chosenHtml)?.[1] ?? "").split(/\s+/);
    expect(chosen).toEqual(expect.arrayContaining(["bg-selected-soft", "rounded-[16px]"])); expect(chosen).not.toContain("well");
    const btnClass = /<button[^>]*aria-pressed="false"[^>]*class="([^"]*)"[^>]*><span[^>]*>Sedentary</.exec(chosenHtml)?.[1] ?? "";
    expect(btnClass.split(/\s+/)).toEqual(expect.arrayContaining(["bg-fog"]));
    has(html(<GoalStep state={EMPTY} dispatch={noop} />), ["Lose fat", "Recomp", "Maintain", "Gain muscle"], ['aria-pressed="true"']);
    const prefs = (classifying: boolean) => html(<PreferencesStep state={EMPTY} dispatch={noop} onBlur={noop} classifying={classifying} />);
    has(prefs(false), ["Confirm anything that applies.", "Vegetarian"], ['aria-pressed="true"']);
    has(prefs(true), ["Reading your preferences…"], ["Confirm anything that applies.", /<p[^>]*>(?:(?!<\/p>)[\s\S])*data-thinking/]);
    const plan = (state: OnboardingState) => html(<PlanStep state={state} base={BASE} dispatch={noop} />);
    expect(missingProfileFields(EMPTY).length).toBeGreaterThan(0);
    has(plan(EMPTY), ["Your profile needs", "Go back to fill them in, or skip for now."], ["Training day"]);
    const half = stateAfter({ type: "set_sex", value: "female" }, { type: "edit_body", key: "birthYear", value: "1994" });
    expect(() => plan(half)).not.toThrow(); has(plan(half), ["Your profile needs"]);
    expect(missingProfileFields(COMPLETE)).toEqual([]);
    has(
      plan(COMPLETE),
      ["Training day", "Rest day", "Reset to suggested", "Estimated from your body and activity: about"],
      [/Mifflin-St Jeor|Katch-McArdle|BMR|Your profile needs/],
    );
  });
});
