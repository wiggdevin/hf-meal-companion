import Link from "next/link";
import Disclosure from "@/components/ui/Disclosure";
import type { DailyHealthRow } from "@/lib/health/contract";
import { recoveryWeek } from "@/lib/health/recovery-week";

type Result = ReturnType<typeof recoveryWeek>;
const source = (s: string | null) => {
  if (s === "oura") return "Oura";
  if (s === "oura_csv" || s === "oura_json") return "Oura import";
  if (s === "manual") return "Your log";
  if (s === "apple_healthkit") return "Apple Health";
  return s ? "Health import" : "";
};
const duration = (m: number) => `${Math.floor(Math.round(m) / 60)}h ${Math.round(m) % 60}m`;
const amount = (n: number) => Math.round(n).toLocaleString("en-US");
const typical = (p: Result["priorSleep"], format = amount) =>
  p.median === null ? "" : `Median ${format(p.median)} · ${p.count} of 7 days`;
const comparison = (p: Result["hrv"]) => p.value === null ? ""
  : `${source(p.source)} · ${p.baseline === null ? `${p.count}/7 readings to compare` : `median ${amount(p.baseline)} over ${p.count} days`}`;

export default function Signals({ days, today, guidance }: { days: DailyHealthRow[]; today: string; guidance?: string }) {
  const r = recoveryWeek(days, today);
  const d = r.detail;
  const extra = [
    ["Sleep score", d.sleepScore, "/ 100"], ["Activity score", d.activityScore, "/ 100"],
    ["Deep sleep", d.deep, "min"], ["Light sleep", d.light, "min"], ["REM sleep", d.rem, "min"],
    ["Awake", d.awake, "min"], ["Sleep efficiency", d.efficiency, "%"],
    ["Temperature deviation", d.tempDelta, "°C"], ["Average oxygen saturation", d.spo2, "%"],
    ["Respiratory rate", d.respiratoryRate, "breaths per minute"],
    ["Daytime stress", d.stressSummary, ""], ["Yesterday’s stress", r.previousStress, ""],
    ["High stress", d.stressHigh, "min"], ["Restorative time", d.recoveryHigh, "min"],
    ["Resilience", d.resilience, ""], ["Workouts", d.workoutCount, ""],
    ["Workout time", d.workoutMinutes, "min"], ["Workout energy", d.workoutCalories, "kcal"],
  ].filter(([, value]) => value != null);
  const stats = [
    ["Sleep", r.sleep === null ? null : duration(r.sleep), [source(r.sleepSource), typical(r.priorSleep, duration)].filter(Boolean).join(" · ")],
    ["Time in bed", r.inBed === null ? null : duration(r.inBed), ""],
    ["Readiness", r.readiness === null ? null : `${amount(r.readiness)} / 100`, ""],
    ["Heart rate variability", r.hrv.value === null ? null : `${amount(r.hrv.value)} ms`, comparison(r.hrv)],
    [r.rhr.source === "oura" ? "Lowest sleeping pulse" : "Resting pulse", r.rhr.value === null ? null : `${amount(r.rhr.value)} bpm`, comparison(r.rhr)],
    ["Steps so far", r.steps === null ? null : amount(r.steps), typical(r.priorSteps)],
    ["Active energy so far", r.active === null ? null : `${amount(r.active)} kcal`, typical(r.priorActive)],
  ].filter(([, value]) => value !== null);

  return <section aria-label="Recovery today" className="flex flex-col gap-2">
    <h2 className="m-0 text-title text-charcoal">Recovery today</h2>
    <p className="m-0 text-body text-charcoal">{guidance??r.summary}</p>
    {r.fatigueReview.level !== "steady" && (
      <div className="rounded-xl border border-hairline bg-fog px-3 py-2" role="region" aria-label="Multi-week fatigue review">
        <p className="m-0 text-caption font-semibold text-charcoal">
          {r.fatigueReview.level === "lighter_week" ? "Multi-week fatigue review · Consider a lighter week" : "Multi-week recovery watch"}
        </p>
        {r.fatigueReview.reasons.length > 0 && (
          <p className="m-0 mt-0.5 text-caption text-graphite">
            Past {r.fatigueReview.windowDays} days: {r.fatigueReview.reasons.join(", ")}.
          </p>
        )}
        {r.fatigueReview.reassessmentPrompt && (
          <p className="m-0 mt-0.5 text-caption text-muted">{r.fatigueReview.reassessmentPrompt}</p>
        )}
      </div>
    )}
    {extra.length > 0 && <Disclosure variant="row" title="Ring details" aside={today} divider>
      <dl className="m-0">{extra.map(([label, value, unit]) => <div key={label} className="flex flex-wrap justify-between gap-2 py-1">
        <dt>{label}</dt><dd className="m-0 tabular-nums">{value} {unit}</dd>
      </div>)}</dl>
      {r.stages.share != null && <p className="text-caption text-muted">Deep and REM sleep made up {amount(r.stages.share * 100)}% of your night.{" "}
        {r.stages.baseline != null ? "Your usual share is " + amount(r.stages.baseline * 100) + "% across " + r.stages.count + " nights." : "Seven earlier nights with complete stages are needed for comparison."}</p>}
      <p className="text-caption text-muted">Temperature is the change from your usual skin temperature. Oxygen and breathing are estimates. Workout energy is shown separately and never added to active energy.</p>
    </Disclosure>}
    {(stats.length > 0 || extra.length > 0) && <>
      <dl className="m-0">{stats.map(([label, value, note]) =>
        <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 border-t border-hairline py-2">
          <dt className="text-body text-charcoal">{label}</dt>
          <dd className="m-0 font-medium tabular-nums">{value}</dd>
          {note && <dd className="m-0 w-full text-caption text-muted">{note}</dd>}
        </div>)}</dl>
      <Disclosure variant="row" title="How today’s suggestion works" size="sm" divider>
        <p className="m-0 text-caption text-muted">Sleep follows the morning you woke up. Activity compares today so far with prior full days.
          Heart readings need at least seven earlier days from the same source within four weeks. The median is the middle reading.</p>
        <p className="mb-0 text-caption text-muted">An HRV drop over 20% or pulse rise over 7 bpm suggests holding steady.
          Both together, under six hours of sleep or readiness below 60 suggest an easier day. Shorter than seven hours,
          conflicting sleep records or readiness under 70 also pause increases.</p>
        <p className="mb-0 text-caption text-muted">The app also suggests holding steady for a sleep score below 70, skin temperature at least 0.5 °C above baseline,
          or a stressful day today or yesterday if today’s summary is missing. It pauses increases if your share of deep and REM sleep drops by more than 30% from
          your median across at least seven comparable nights in four weeks. These are training guidelines. Go by how you feel.</p>
      </Disclosure>
    </>}
    <Link className="inline-flex min-h-11 items-center self-start underline underline-offset-4" href="/settings#health">Connect or manage Oura and Apple Health</Link>
  </section>;
}
