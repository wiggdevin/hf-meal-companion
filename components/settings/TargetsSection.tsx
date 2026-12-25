"use client";
import { useRef, useState } from "react";
import type { ActivityLevel, Settings } from "@/lib/types";
import ActivityMismatchPrompt from "@/components/ActivityMismatchPrompt";
import GlassSelect from "@/components/ui/GlassSelect";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import ActionRow from "./ActionRow";
import Card from "./Card";
import NoticeTurn from "./NoticeTurn";
import SettingsSection from "./Section";
import { goalSummary } from "./goal-copy";
import { detailsLine } from "./row-copy";
import { FIELD_LABEL } from "./settings-styles";
import { useSettingsWrite } from "./use-settings-write";

type GoalProfilePatch = Partial<Pick<Settings, "activityLevel" | "trainingWeekdays">>;
type GoalProfileEdit = GoalProfilePatch | ((saved: Settings) => GoalProfilePatch);
const ACTIVITIES: Array<{ value: ActivityLevel; label: string }> = [
  { value: "sedentary", label: "Sedentary" }, { value: "light", label: "Light" }, { value: "moderate", label: "Moderate" },
  { value: "active", label: "Active" }, { value: "very_active", label: "Very active" }];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], FIELD = "well min-h-11 w-full px-3 text-body outline-none";
const withDay = (days: number[] | null | undefined, day: number, on: boolean) =>
  [...(days ?? []).filter((d) => d !== day), ...(on ? [day] : [])].sort((a, b) => a - b);

/** What the daily targets are worked out from. */
export default function TargetsSection({ settings, onProfileChange, onEditDetails }: {
  settings: Settings; onProfileChange: (edit: GoalProfileEdit) => void | Promise<unknown>; onEditDetails: () => void;
}) {
  // Each tap adds to the days already tapped, saved or not. Once every tap has settled, the saved days show again.
  const [tapped, setTapped] = useState<number[] | null>(null), daysInFlight = useRef(0);
  const days = tapped ?? settings.trainingWeekdays ?? [];
  const { feedback, write } = useSettingsWrite(async (edit: GoalProfileEdit) => {
    try { await onProfileChange(edit); } finally {
      if (typeof edit === "function" && (daysInFlight.current -= 1) === 0) setTapped(null);
    }
  }, { queue: false });
  const tapDay = (day: number) => {
    const on = !days.includes(day);
    daysInFlight.current += 1; setTapped(withDay(days, day, on));
    write((saved) => ({ trainingWeekdays: withDay(saved.trainingWeekdays, day, on) }));
  };
  return <SettingsSection title="What sets your targets">
    <NoticeTurn message={feedback.notice?.message}><ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} /></NoticeTurn>
    <Card feedback={feedback.phase}>
      <div className="flex flex-col">
        <ActionRow label="Goal" value={goalSummary(settings)} href="/settings/agent#goal" />
        <ActionRow label="Your details" detail={detailsLine(settings)} aria-haspopup="dialog" onClick={onEditDetails} />
      </div>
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
      </fieldset>
      <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>Activity level</span>
        <GlassSelect aria-label="Activity level" value={settings.activityLevel ?? ""}
          onChange={(n) => write({ activityLevel: n === "" ? null : n as ActivityLevel })}
          className={FIELD} options={[{ value: "", label: "Not set" }, ...ACTIVITIES]} /></label>
      <ActivityMismatchPrompt framed={false} />
    </Card>
  </SettingsSection>;
}
