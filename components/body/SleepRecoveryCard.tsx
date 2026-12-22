"use client";
import { useState } from "react";
import { Button, CardFrame, Chip } from "@/components/ui";
import Tag from "@/components/ui/Tag";
import { SLEEP_QUALITIES, type SleepNight } from "@/lib/health/workouts";
import { dayLabel } from "@/lib/coach/actions/copy";
import { lastNight, nightMinutes } from "@/lib/health/night";
import type { RecoveryState } from "@/lib/nutrition/liquid-dynamic-types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

const MUTED = "text-tiny font-normal text-muted", HOUR_PRESETS = [5, 6, 7, 8, 9] as const;
const QUALITY_LABELS: Record<number, string> = { 1: "Poor", 2: "Light", 3: "OK", 4: "Good", 5: "Great" };
const BADGE: Record<RecoveryState, { label: string; tone: "sage" | "neutral" | "yellow" }> = {
  primed: { label: "Primed", tone: "sage" }, steady: { label: "Steady", tone: "neutral" },
  recovering: { label: "Recovering", tone: "yellow" }, unknown: { label: "No read yet", tone: "neutral" },
};
export const hoursText = (m: number | null) => (m === null ? "—" : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")} m`);
const sourceText = (n: SleepNight) => n.source === "oura" ? "Oura" : n.source === "apple_healthkit" ? "Apple Health"
  : n.source === "manual" || (n.source === null && n.manual) ? "Logged here" : n.source ? "Device" : "No source";

export type SleepRecoveryCardProps = {
  nights: SleepNight[] | null; today: string; recovery: RecoveryState | null; offline: boolean; loading: boolean;
  onLog: (hours: number, quality: number | null) => Promise<boolean>;
};

export default function SleepRecoveryCard({ nights, today, recovery, offline, loading, onLog }: SleepRecoveryCardProps) {
  const [hours, setHours] = useState(7), [quality, setQuality] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
  const last = nights && (lastNight(nights, today) ?? nights.find((n) => nightMinutes(n) !== null) ?? null);
  const badge = BADGE[recovery ?? "unknown"];
  const stats = last ? [
    ["Asleep", hoursText(nightMinutes(last))],
    ["Readiness", last.readiness === null ? "—" : String(Math.round(last.readiness))],
    ["HRV", last.hrv === null ? "—" : `${Math.round(last.hrv)} ms`],
    ["Resting heart rate", last.rhr === null ? "—" : `${Math.round(last.rhr)} bpm`],
  ] : null;
  const meta = offline ? "Offline — last synced copy"
    : last ? `${last.date === addDays(today, -1) ? "Last night" : last.date === today ? "Tonight so far" : `Night of ${dayLabel(last.date)}`} · ${sourceText(last)}` : undefined;
  const log = async () => { setStatus("pending"); setStatus((await onLog(hours, quality)) ? "success" : "error"); };

  return <CardFrame as="section" className="jados-sleep" size="md" title="Sleep & recovery"
    aside={<Tag tone={badge.tone}>{badge.label}</Tag>} meta={meta}>
    {loading && nights === null && <p role="status" className={`m-0 ${MUTED}`}>Loading your nights…</p>}
    {!loading && nights === null && <p role="status" className={`m-0 ${MUTED}`}>Your nights can’t be read right now.</p>}
    {nights !== null && last === null && <p className={`m-0 ${MUTED}`}>
      No sleep recorded this week. Sync a ring or the Health app, or log a night below.</p>}
    {stats && <div className="grid grid-cols-2 gap-3">{stats.map(([l, v]) => <div key={l} className="flex flex-col">
      <span className={MUTED}>{l}</span><span className="numeral text-body text-charcoal">{v}</span></div>)}</div>}
    <p className={`m-0 ${MUTED}`}>Sleep shapes how the day is read. It never lowers what you eat.</p>
    {!offline && <CardFrame as="div" size="sm" title="Log last night" titleAs="h3">
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Hours slept">
        {HOUR_PRESETS.map((h) => <Chip key={h} selected={hours === h} onClick={() => setHours(h)}>{h} h</Chip>)}
      </div>
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="How it felt (optional)">
        {SLEEP_QUALITIES.map((q) => <Chip key={q} selected={quality === q}
          onClick={() => setQuality(quality === q ? null : q)}>{QUALITY_LABELS[q]}</Chip>)}
      </div>
      <Button variant="secondary" status={status} onClick={() => { void log(); }}>Save {hours} h of sleep</Button>
      {status === "error" && <p role="alert" className="m-0 text-tiny text-alert">Couldn&apos;t save. Try again.</p>}
    </CardFrame>}
  </CardFrame>;
}
