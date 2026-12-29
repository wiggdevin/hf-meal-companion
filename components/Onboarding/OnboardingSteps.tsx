"use client";

import { useId, type ReactNode } from "react";
import { BodyProfileFieldsView } from "@/components/BodyProfileFields";
import { CommitWhileTyping } from "@/components/HeightField";
import KcalText from "@/components/ui/KcalText";
import { ageOn, ageOnBirthDate, type TargetEligibility } from "@/lib/profile/rate-eligibility";
import DietaryProfilePicker from "@/components/Onboarding/DietaryProfilePicker";
import { Pill } from "@/components/Sheet";
import Button from "@/components/ui/Button";
import WeightField from "@/components/WeightField";
import { Kit } from "@/components/jados/Kit";
import Stepper from "@/components/Stepper";
import BodyFatSourceField from "@/components/BodyFatSourceField";
import GoalRateField from "@/components/GoalRateField";
import { PACE_HELD_NOTE, rateClampCopy, rateSentence } from "@/components/goal-rate-copy";
import { deriveTargets, energyProfileFrom } from "@/lib/profile/energy";
import { enforcedFlags, missingProfileFields, parsedWeightKg, previewCompletedSettings, type OnboardingAction, type OnboardingState,
  type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { todayIso } from "@/lib/settings/date";
import { needsBirthDate } from "@/components/Onboarding/legacy-eligibility";
import type { CookingEffort } from "@/lib/sync/user-settings";
import type { ActivityLevel, Goal, Macros, Settings } from "@/lib/types";
import { kgToLb } from "@/lib/health/units";
import { mealCountFor } from "@/lib/plan";
import Thinking from "@/components/ui/Thinking";
import DietaryTextHint, { type DietaryTextOffer } from "@/components/ui/DietaryTextHint";
import { SavedRuleNotice } from "@/components/DietRuleNotices";
import HalalKosherNote from "@/components/HalalKosherNote";

const CAPTION = "text-tiny font-normal leading-body-sm text-muted";
const LABEL = "text-caption font-normal"; const FIELD_LABEL = "text-caption font-medium text-charcoal"; const FIELD = "text-body font-medium text-charcoal";
const optionClass = (chosen: boolean, height: string) =>
  `tap flex flex-col justify-center rounded-[16px] px-4 py-2 text-left ${height} ${chosen ? "bg-selected-soft shadow-[inset_0_0_0_2px_var(--color-primary)]" : "bg-fog shadow-[inset_0_0_0_1px_rgb(var(--ink-rgb)/0.06)]"}`;
type StepProps = { state: OnboardingState; dispatch: (action: OnboardingAction) => void };
type OptionItem<T extends string> = { value: T; title: string; detail: string };
const OptionList = <T extends string>({ items, selected, height, onPick }: { items: OptionItem<T>[]; selected: T | null; height: string; onPick: (v: T) => void }) => (
  <div className="flex flex-col gap-2">{items.map((item) => (
    <button key={item.value} type="button" aria-pressed={selected === item.value} onClick={() => onPick(item.value)} className={optionClass(selected === item.value, height)}>
      <span className={LABEL}>{item.title}</span><span className={CAPTION}>{item.detail}</span>
    </button>
  ))}</div>
);

export function ageCopy(birthYearDraft: string, birthDate: string | null, today: string): string | null {
  const year = Number(birthYearDraft.trim());
  const thisYear = Number(today.slice(0, 4));
  if (!birthYearDraft.trim() || !Number.isInteger(year) || year < 1900 || year > thisYear) return null;
  const exact = birthDate && birthDate.slice(0, 4) === String(year) ? ageOnBirthDate(birthDate, today) : null;
  if (exact !== null && exact >= 0) return `Age today: ${exact}`;
  const count = ageOn(year, today);
  return count === 18 ? "Age today: 17 or 18" : `Age today: ${count}`;
}

export function BodyStep({ state, dispatch }: StepProps) {
  const age = ageCopy(state.body.birthYear, state.birthDate ?? null, todayIso());
  return <CommitWhileTyping.Provider value={true}>
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <BodyProfileFieldsView drafts={state.body} heightUnit={state.heightUnit} error={null}
          intro={<p className={`m-0 ${CAPTION}`}>Used to calculate your starting plan.</p>}
          onEdit={(key, value) => dispatch({ type: "edit_body", key, value })}
          onHeightChange={(value) => dispatch({ type: "edit_body", key: "heightCm", value: value === null ? "" : String(value) })}
          onHeightUnitChange={(value) => dispatch({ type: "set_height_unit", value })}
          onCommit={() => {}} onRetry={() => {}}
          onSex={(v) => { if (v === "" || v === "female" || v === "male" || v === "unspecified") dispatch({ type: "set_sex", value: v }); }} />
        {age !== null && <p className={`m-0 ${CAPTION}`}>{age}</p>}
      </div>
      <BirthDateField state={state} dispatch={dispatch} />
      {state.body.bodyFatPct.trim() !== "" && <BodyFatSourceField source={state.bodyFatSource} measuredOn={state.bodyFatMeasuredOn}
        onChange={(p) => dispatch({ type: "set_body_fat_source", source: p.bodyFatSource, measuredOn: p.bodyFatMeasuredOn })}
        fieldClass="well min-h-11 w-full bg-transparent px-3 text-body text-charcoal outline-none"
        labelClassName={FIELD_LABEL} captionClassName={CAPTION} />}
      <div className="flex flex-col gap-1.5">
        <WeightField valueKg={parsedWeightKg(state)} unit={state.weightUnit}
          onChange={(v) => dispatch({ type: "edit_weight", value: v === null ? "" : state.weightUnit === "lb" ? String(Math.round(kgToLb(v) * 10) / 10) : String(v) })}
          onUnitChange={(value) => dispatch({ type: "set_weight_unit", value })} />
      </div>
    </div>
  </CommitWhileTyping.Provider>;
}

/** Full DOB is asked only in the calendar year a birth year turns 18 (A092). */
function BirthDateField({ state, dispatch }: StepProps) {
  const helpId = useId();
  const today = todayIso();
  const year = state.body.birthYear.trim();
  if (!needsBirthDate(state, today) && !(state.birthDate && state.birthDate.slice(0, 4) === year)) return null;
  return <div className="flex flex-col gap-1.5">
    <label className="flex flex-col gap-1.5">
      <span className={FIELD_LABEL}>Date of birth</span>
      <input type="date" value={state.birthDate ?? ""} min={`${year}-01-01`} max={today < `${year}-12-31` ? today : `${year}-12-31`}
        aria-describedby={helpId} onChange={(e) => dispatch({ type: "set_birth_date", value: e.target.value || null })}
        className={`well min-h-11 w-full bg-transparent px-3 outline-none ${FIELD}`} />
    </label>
    <span id={helpId} className={CAPTION}>Plans start at 18, so we check the day you turn 18 this year.</span>
  </div>;
}

const ACTIVITIES: OptionItem<ActivityLevel>[] = [
  { value: "sedentary", title: "Sedentary", detail: "Mostly seated; little purposeful movement." },
  { value: "light", title: "Light", detail: "Mostly seated, but you walk regularly or train 1–3 times a week." },
  { value: "moderate", title: "Moderate", detail: "Mixed sitting and walking; you train about 3–5 times a week." },
  { value: "active", title: "Active", detail: "On your feet much of the day, or you train hard most days." },
  { value: "very_active", title: "Very active", detail: "A physical job, high-volume endurance work, or training twice a day." },
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function ActivityStep({ state, dispatch }: StepProps) {
  const next = [1, 3, 5, 0, 2, 4, 6].find((d) => !state.trainingWeekdays.includes(d));
  const last = state.trainingWeekdays.at(-1);
  return <div className="flex flex-col gap-5">
    <OptionList items={ACTIVITIES} selected={state.activityLevel} height="min-h-14"
      onPick={(value) => dispatch({ type: "set_activity", value })} />
    <Kit className="training-setup">
      <h2>How often do you want to train?</h2>
      <div className="stepNumber">
        <button type="button" aria-label="One less training day" disabled={last === undefined}
          onClick={() => last !== undefined && dispatch({ type: "toggle_weekday", value: last })}>−</button>
        <div aria-live="polite"><b>{state.trainingWeekdays.length}</b><small>DAYS / WEEK</small></div>
        <button type="button" aria-label="One more training day" disabled={next === undefined}
          onClick={() => next !== undefined && dispatch({ type: "toggle_weekday", value: next })}>+</button>
      </div>
      <div className="goalGraph" role="group" aria-label="Training days">
        {WEEKDAYS.map((day, value) => (
          <button key={day} type="button" aria-pressed={state.trainingWeekdays.includes(value)}
            onClick={() => dispatch({ type: "toggle_weekday", value })}>{day}</button>
        ))}
      </div>
    </Kit>
  </div>;
}

const GOALS: OptionItem<Goal>[] = [
  { value: "lose_fat", title: "Lose fat", detail: "A steady calorie deficit while keeping protein high." },
  { value: "recomp", title: "Recomp", detail: "Keep your weight; trade fat for strength and muscle." },
  { value: "maintain", title: "Maintain", detail: "Hold body weight while supporting training." },
  { value: "gain_muscle", title: "Gain muscle", detail: "A small surplus to support muscle growth." },
];

export function GoalStep({ state, dispatch, paceHeld = false }: StepProps & { paceHeld?: boolean }) {
  return <div className="flex flex-col gap-2">
    <OptionList items={GOALS} selected={state.goal} height="min-h-16" onPick={(value) => dispatch({ type: "set_goal", value })} />
    {state.goal !== null && paceHeld && state.goal !== "maintain" && state.goal !== "recomp" &&
      <p role="status" className={`m-0 pt-2 ${CAPTION}`}>{PACE_HELD_NOTE}</p>}
    {state.goal !== null && !paceHeld && <div className="pt-2">
      <GoalRateField goal={state.goal} value={state.goalRateBpWeek} required
        onChange={(value) => dispatch({ type: "set_goal_rate", value })}
        fieldClass="well min-h-11 w-full bg-transparent px-3 outline-none"
        fieldClassName={FIELD} labelClassName={FIELD_LABEL} captionClassName={CAPTION} />
    </div>}
  </div>;
}

const FLAG_LABELS: Record<PreferenceFlag, string> = {
  vegetarian: "Vegetarian", vegan: "Vegan", pescatarian: "Pescatarian", no_pork: "No pork", no_beef: "No beef",
  no_shellfish: "No shellfish", no_eggs: "No eggs", no_soy: "No soy", no_peanuts: "No peanuts",
  low_fodmap: "Low FODMAP", halal: "Halal", kosher: "Kosher",
};
const COOKING_LABELS: Record<CookingEffort, string> = { none: "No cooking", minimal: "Minimal cooking", full: "Full cooking" };
export const PREFERENCE_POLICY_COPY =
  "Confirmed preferences filter recipes and meal ideas when the food is verified. Foods we cannot verify are marked Not verified. You can always log what you ate.";
export const toggleCookingEffort = (cur: CookingEffort | null, sel: CookingEffort): CookingEffort | null => (cur === sel ? null : sel);

export function PreferencesStep({
  state, dispatch, onBlur, classifying, cookingEffort = null, cookingEffortSuggestion = null,
  onCookingEffortChange = () => {}, dietaryHintOffer = null, onAddRule, onRulesChanged,
}: StepProps & {
  onBlur: () => void; classifying: boolean; cookingEffort?: CookingEffort | null;
  cookingEffortSuggestion?: CookingEffort | null; onCookingEffortChange?: (effort: CookingEffort | null) => void;
  dietaryHintOffer?: DietaryTextOffer | null; onAddRule?: () => void; onRulesChanged?: () => void;
}) {
  return <div className="flex flex-col gap-4">
    <label className="flex flex-col gap-2">
      <span className={LABEL}>Anything you don&rsquo;t eat, or want more of</span>
      <textarea value={state.prefsText} onChange={(e) => dispatch({ type: "set_prefs_text", value: e.target.value })}
        onBlur={onBlur} rows={5} className="well resize-none px-3 py-3 outline-none min-h-11 text-caption font-normal text-charcoal" />
    </label>
    <DietaryTextHint offer={dietaryHintOffer} onAddRule={onAddRule} />
    {classifying ? <Thinking label="Reading your preferences…" /> : <p className={`m-0 ${CAPTION}`}>Confirm anything that applies.</p>}
    <p className={`m-0 ${CAPTION}`}>{PREFERENCE_POLICY_COPY}</p>
    <SavedRuleNotice />
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-1"><h2 className={`m-0 ${LABEL}`}>Foods to block</h2><p className={`m-0 ${CAPTION}`}>These become rules that block matching foods.</p></div>
      <div className="flex flex-wrap gap-2">{enforcedFlags().map((flag) => (
        <Pill key={flag} active={state.flags.includes(flag)} onClick={() => dispatch({ type: "toggle_flag", flag })}>{FLAG_LABELS[flag]}</Pill>
      ))}</div>
    </section>
    <HalalKosherNote flags={state.flags} ask={false} />
    <DietaryProfilePicker onRulesChanged={onRulesChanged} />
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-1"><h2 className={`m-0 ${LABEL}`}>Cooking effort</h2><p className={`m-0 ${CAPTION}`}>Choose one only if it fits.</p></div>
      <div className="flex flex-wrap gap-2">{(Object.keys(COOKING_LABELS) as CookingEffort[]).map((effort) => (
        <Pill key={effort} active={cookingEffort === effort} onClick={() => onCookingEffortChange(toggleCookingEffort(cookingEffort, effort))}>
          {COOKING_LABELS[effort]}{cookingEffort !== effort && cookingEffortSuggestion === effort ? " · Suggested" : ""}
        </Pill>
      ))}</div>
    </section>
  </div>;
}

function MacroPanel({ title, macros }: { title: string; macros: Macros }) {
  return <section className="olive-panel flex flex-col gap-2 p-4">
    <span className="text-tiny font-normal leading-body-sm text-muted">{title}</span>
    <strong className="numeral text-numeral-md"><KcalText text={`${macros.kcal.toLocaleString()} kcal`} /></strong>
    <span className="text-tiny font-normal">{macros.protein} g protein · {macros.carbs} g carbs · {macros.fat} g fat</span>
  </section>;
}

const MissingProfileCard = ({ missing }: { missing: string[] }) => (
  <div className="well flex flex-col gap-2 p-4">
    <p className={`m-0 ${LABEL}`}>{missing.length > 0 ? `Your profile needs ${missing.join(", ")}.` : "Your profile needs a few more details."}</p>
    <p className={`m-0 ${CAPTION}`}>Go back to fill them in, or skip for now.</p>
  </div>
);

export function PlanStep({ state, base, dispatch, proteinAvailability, starterSelectionReady,
  optionalFoods = false, eligibility, weighInKg = null, paceNote = null }: StepProps & {
  base: Settings; proteinAvailability?: { selected: number; eligible: number; required: number; ready: boolean } | null;
  starterSelectionReady?: boolean; optionalFoods?: boolean; eligibility?: TargetEligibility; weighInKg?: number | null; paceNote?: ReactNode;
}) {
  const missing = missingProfileFields(state, eligibility);
  if (missing.length > 0) return <MissingProfileCard missing={missing} />;
  const settings = previewCompletedSettings(base, state, new Date(), eligibility, weighInKg);
  const targets = settings?.activeTargetProfile;
  if (!settings || !targets) return <MissingProfileCard missing={missing} />;
  const derivedOn = targets.inputs?.effectiveDate ?? new Date().toISOString().slice(0, 10);
  const { rate } = deriveTargets(energyProfileFrom({ ...settings, weightKg: weighInKg ?? settings.weightKg }), new Date(`${derivedOn}T12:00:00Z`), settings.trainingWeekdays?.length ?? 0);
  const clamp = settings.goalRateBpWeek ? rateClampCopy(rate, settings.goalRateBpWeek) : null;
  const steppers = [
    ["trainingKcal", "Training day calories", state.planEdits.trainingKcal ?? targets.training.kcal, 50, "kcal"],
    ["restKcal", "Rest day calories", state.planEdits.restKcal ?? targets.rest.kcal, 50, "kcal"],
    ["proteinG", "Protein", state.planEdits.proteinG ?? targets.training.protein, 5, "g"],
  ] as const;
  return <div className="flex flex-col gap-3">
    {paceNote}<MacroPanel title="Training day" macros={targets.training} /><MacroPanel title="Rest day" macros={targets.rest} />
    <div className="well flex flex-col gap-3 p-4">
      <Stepper label="Meals per day" value={mealCountFor(settings)} step={1}
        onChange={(v) => dispatch({ type: "set_meals_per_day", value: Math.max(2, Math.min(6, v)) })}
        helperText={optionalFoods ? "Choose 2–6 meals. You can discover recipes after setup." : "Choose 2–6 meals. Each suggested meal uses a different protein you selected."} />
      {steppers.map(([field, label, value, step, unit]) => (
        <Stepper key={field} label={label} value={value} step={step} unit={unit} onChange={(v) => dispatch({ type: "edit_plan", field, value: v })} />
      ))}
      <Button variant="ghost" size="sm" className="self-start" onClick={() => dispatch({ type: "reset_plan" })}>Reset to suggested</Button>
    </div>
    {proteinAvailability && !proteinAvailability.ready && <p role="status" className="well m-0 p-4 text-caption text-graphite">
      {proteinAvailability.selected} of {proteinAvailability.required} distinct proteins selected for this plan.
      {proteinAvailability.selected >= 2 ? " Choose fewer meals here, or go Back to Foods and select more proteins."
        : proteinAvailability.eligible < 2 ? " Your current food rules leave fewer than two starter proteins. Go Back to Dietary preferences to review your rules, or Skip for now and add safe foods later."
          : " Go Back to Foods and choose at least two proteins, or Skip for now."}
    </p>}
    {proteinAvailability === null && <p role="status" className="well m-0 p-4 text-caption text-graphite">
      Checking your food rules. If this takes too long, go Back to Foods and retry.
    </p>}
    {starterSelectionReady === false && proteinAvailability?.ready && <p role="status" className="well m-0 p-4 text-caption text-graphite">
      Go Back to Foods and choose at least two proteins, two carbs and two fats before using this plan.
    </p>}
    <p className={`m-0 px-1 ${CAPTION}`}>
      Estimated from your body and activity: about {rate.tdeeKcal.toLocaleString()} kcal a day,{" "}
      {rateSentence(settings.goal!, settings.goalRateBpWeek ?? null)}.{clamp ? ` ${clamp}` : ""} It updates as you log and weigh in.
    </p>
  </div>;
}
