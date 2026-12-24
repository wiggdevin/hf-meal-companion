"use client";
import { useRef, useState } from "react";
import type { ActivityLevel, Goal, Settings } from "@/lib/types";
import GoalRateField, { goalChangePatch } from "@/components/GoalRateField";
import { TARGET_FORMULA_NAME } from "@/lib/profile/derive";
import { deriveTargets, energyProfileFrom, isProfileComplete, type RateOutcome } from "@/lib/profile/energy";
import ActivityMismatchPrompt from "@/components/ActivityMismatchPrompt";
import GlassSelect from "@/components/ui/GlassSelect";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Card from "./Card";
import SettingsSection from "./Section";
import { CAPTION, FIELD_LABEL } from "./settings-styles";
import { useSettingsWrite } from "./use-settings-write";

type GoalProfilePatch = Partial<Pick<Settings, "goal" | "goalRateBpWeek" | "activityLevel" | "trainingWeekdays">>;
const ACTIVITIES: Array<{ value: ActivityLevel; label: string }> = [
  { value: "sedentary", label: "Sedentary" }, { value: "light", label: "Light" }, { value: "moderate", label: "Moderate" },
  { value: "active", label: "Active" }, { value: "very_active", label: "Very active" }];
const GOALS: Array<{ value: Goal; label: string }> = [
  { value: "lose_fat", label: "Lose fat" }, { value: "recomp", label: "Recomp" },
  { value: "maintain", label: "Maintain" }, { value: "gain_muscle", label: "Gain muscle" }];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], FIELD = "well min-h-11 w-full px-3 text-body outline-none";
const toggleDay = (cur: number[], d: number) => cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b);
function rateOutcome(settings: Settings): RateOutcome | undefined {
  // The plan in force knows the weight it was made from. With calories the person set, an approved proposal
  // or a pace held at 0, this formula's deficit is not in force.
  const inputs = settings.activeTargetProfile?.inputs, pins = settings.activeTargetProfile?.pins;
  if (inputs?.formulaName && inputs.formulaName !== TARGET_FORMULA_NAME || pins?.trainingKcal != null || pins?.restKcal != null) return undefined;
  if (inputs?.goal === settings.goal && inputs?.goalRateBpWeek === 0 && settings.goalRateBpWeek) return undefined;
  const basis = { ...settings, weightKg: inputs?.weightKg ?? settings.weightKg };
  if (!isProfileComplete(basis)) return undefined;
  const noon = new Date(); noon.setUTCHours(12, 0, 0, 0);
  try { return deriveTargets(energyProfileFrom(basis), noon, settings.trainingWeekdays?.length ?? 0).rate; } catch { return undefined; }
}

export default function TargetsSection({ settings, onProfileChange, children }: {
  settings: Settings; onProfileChange: (patch: GoalProfilePatch) => void | Promise<unknown>; children: React.ReactNode;
}) {
  // Each tap adds to the days already tapped, saved or not. Once every tap has settled, the saved days show again.
  const [tapped, setTapped] = useState<number[] | null>(null), daysInFlight = useRef(0);
  const days = tapped ?? settings.trainingWeekdays ?? [];
  const { feedback, write } = useSettingsWrite(async (patch: GoalProfilePatch) => {
    try { await onProfileChange(patch); } finally {
      if (patch.trainingWeekdays && (daysInFlight.current -= 1) === 0) setTapped(null);
    }
  });
  const tapDay = (day: number) => {
    const next = toggleDay(days, day);
    daysInFlight.current += 1; setTapped(next); write({ trainingWeekdays: next });
  };
  return <SettingsSection anchor="goals" title="Goals & targets">
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    <Card feedback={feedback.phase}>
      <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>Goal</span>
        <GlassSelect aria-label="Goal" value={settings.goal ?? ""} onChange={(n) => write(goalChangePatch(n))}
          className={FIELD} options={[{ value: "", label: "Not set" }, ...GOALS]} /></label>
      {settings.goal && <GoalRateField goal={settings.goal} value={settings.goalRateBpWeek ?? null}
        onChange={(goalRateBpWeek) => write({ goalRateBpWeek })} outcome={rateOutcome(settings)}
        fieldClass={FIELD} labelClassName={FIELD_LABEL} captionClassName={CAPTION} />}
      <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>Activity level</span>
        <GlassSelect aria-label="Activity level" value={settings.activityLevel ?? ""}
          onChange={(n) => write({ activityLevel: n === "" ? null : n as ActivityLevel })}
          className={FIELD} options={[{ value: "", label: "Not set" }, ...ACTIVITIES]} /></label>
      <ActivityMismatchPrompt />
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className={`mb-2.5 ${FIELD_LABEL}`}>Training days</legend>
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((day, v) => {
            const active = days.includes(v);
            return <button key={day} type="button" aria-label={`Training day ${day}`} aria-pressed={active}
              onClick={() => tapDay(v)}
              className={`tap day-pill min-h-11 min-w-0 rounded-full px-0 text-caption font-medium ${active ? "chip-on" : "chip-idle"}`}>
              {SHORT[v]}</button>;
          })}
        </div>
        <span className={CAPTION}>Choose every day you normally train.</span>
      </fieldset>
      <div className="border-t border-hairline" />{children}
    </Card>
  </SettingsSection>;
}
