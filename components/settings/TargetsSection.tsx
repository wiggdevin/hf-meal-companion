"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ActivityLevel, Settings } from "@/lib/types";
import ActivityMismatchPrompt from "@/components/ActivityMismatchPrompt";
import GlassSelect from "@/components/ui/GlassSelect";
import ActionFeedbackToast from "@/components/ui/ActionFeedback";
import Card from "./Card";
import SettingsSection from "./Section";
import { goalSummary } from "./goal-copy";
import { CAPTION, FIELD_LABEL } from "./settings-styles";
import { useSettingsWrite } from "./use-settings-write";

type GoalProfilePatch = Partial<Pick<Settings, "activityLevel" | "trainingWeekdays">>;
const ACTIVITIES: Array<{ value: ActivityLevel; label: string }> = [
  { value: "sedentary", label: "Sedentary" }, { value: "light", label: "Light" }, { value: "moderate", label: "Moderate" },
  { value: "active", label: "Active" }, { value: "very_active", label: "Very active" }];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], FIELD = "well min-h-11 w-full px-3 text-body outline-none";
const toggleDay = (cur: number[], d: number) => cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort((a, b) => a - b);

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
      <Link href="/settings/agent#goal" className="tap flex min-h-11 items-center justify-between gap-3 no-underline">
        <span className={FIELD_LABEL}>Goal</span>
        <span className="flex items-center gap-1 text-body text-charcoal">{goalSummary(settings)}<ChevronRight size={18} className="text-muted" aria-hidden="true" /></span></Link>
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
