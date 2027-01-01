import Link from "next/link";
import Disclosure from "@/components/ui/Disclosure";
import type { DailyHealthRow } from "@/lib/health/contract";
import { recoveryWeek } from "@/lib/health/recovery-week";

type Result = ReturnType<typeof recoveryWeek>;
const source = (s: string | null) => {
  if (s === "oura") return "Oura";
  if (s === "oura_csv") return "Oura import";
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
    {extra.length > 0 && <Disclosure variant="row" title="Saved ring details" aside={today} divider>
      <dl className="m-0">{extra.map(([label, value, unit]) => <div key={label} className="flex flex-wrap justify-between gap-2 py-1">
        <dt>{label}</dt><dd className="m-0 tabular-nums">{value} {unit}</dd>
      </div>)}</dl>
      <p className="text-caption text-muted">These estimates come from saved readings. They don’t change your training. Temperature shows a difference from baseline.</p>
    </Disclosure>}
    {stats.length > 0 && <>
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
          conflicting sleep records or readiness under 70 also pause increases. These are training guidelines. Go by how you feel.</p>
      </Disclosure>
    </>}
    <Link className="inline-flex min-h-11 items-center self-start underline underline-offset-4" href="/settings#health">Connect or manage Oura and Apple Health</Link>
  </section>;
}
