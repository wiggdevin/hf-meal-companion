"use client";

/**
 * Sleep and recovery on `/body` (Lane 4). Props only. The newest night from the ring or the phone, its
 * HRV, resting heart rate and readiness, and a hand log for a night no device saw. The badge is
 * context for the day: a short or poor night never lowers what the plan says to eat.
 */
import { useState } from "react";
import { Button, CardFrame, Chip } from "@/components/ui";
import Tag from "@/components/ui/Tag";
import { SLEEP_QUALITIES, type SleepNight } from "@/lib/health/workouts";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { RecoveryState } from "@/lib/nutrition/liquid-dynamic-types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

const MUTED = "text-tiny font-normal text-muted";
export const SLEEP_HOUR_PRESETS = [5, 6, 7, 8, 9] as const;
const QUALITY_LABELS: Record<number, string> = { 1: "Poor", 2: "Light", 3: "OK", 4: "Good", 5: "Great" };

export const RECOVERY_BADGE: Record<RecoveryState, { label: string; tone: "sage" | "neutral" | "yellow" }> = {
  primed: { label: "Primed", tone: "sage" },
  steady: { label: "Steady", tone: "neutral" },
  recovering: { label: "Recovering", tone: "yellow" },
  unknown: { label: "No read yet", tone: "neutral" },
};

export function hoursText(minutes: number | null): string {
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, "0")} m`;
}

function sourceText(night: SleepNight): string {
  if (night.source === "oura") return "Oura";
  if (night.source === "apple_healthkit") return "Apple Health";
  if (night.source === "manual" || (night.source === null && night.manual)) return "Logged here";
  return night.source ? "Device" : "No source";
}

/** A night is filed under the date it began, so last night is yesterday's or today's. An older one gets its date. */
export function nightLabel(date: string, today: string): string {
  return date >= addDays(today, -1) ? "Last night" : `Night of ${dayLabel(date)}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <span className={MUTED}>{label}</span>
      <span className="numeral text-body text-charcoal">{value}</span>
    </div>
  );
}

function SleepLogger({ onLog }: { onLog: (hours: number, quality: number | null) => Promise<boolean> }) {
  const [hours, setHours] = useState<number>(7);
  const [quality, setQuality] = useState<number | null>(null);
  const [status, setStatus] = useState<"idle" | "pending" | "success" | "error">("idle");
  const log = async () => {
    setStatus("pending");
    setStatus((await onLog(hours, quality)) ? "success" : "error");
  };
  return (
    <CardFrame as="div" size="sm" title="Log last night" titleAs="h3">
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="Hours slept">
        {SLEEP_HOUR_PRESETS.map((h) => <Chip key={h} selected={hours === h} onClick={() => setHours(h)}>{h} h</Chip>)}
      </div>
      <div className="pill-in flex flex-wrap gap-2 rounded-[24px] p-1" role="group" aria-label="How it felt (optional)">
        {SLEEP_QUALITIES.map((q) => (
          <Chip key={q} selected={quality === q} onClick={() => setQuality(quality === q ? null : q)}>{QUALITY_LABELS[q]}</Chip>
        ))}
      </div>
      <Button variant="secondary" status={status} onClick={() => { void log(); }}>Save {hours} h of sleep</Button>
      {status === "error" && <p role="alert" className="m-0 text-tiny text-alert">Couldn&apos;t save. Try again.</p>}
    </CardFrame>
  );
}

export type SleepRecoveryCardProps = {
  nights: SleepNight[] | null; /** The phone's own date. */ today: string; recovery: RecoveryState | null; offline: boolean; loading: boolean;
  onLog: (hours: number, quality: number | null) => Promise<boolean>;
};

export default function SleepRecoveryCard({ nights, today, recovery, offline, loading, onLog }: SleepRecoveryCardProps) {
  // Newest first from the server; a night is filed under the date it began.
  const last = nights?.find((n) => n.minutes !== null || n.manual !== null) ?? null;
  const badge = RECOVERY_BADGE[recovery ?? "unknown"];
  const minutes = last ? last.minutes ?? last.manual?.minutes ?? null : null;
  return (
    <CardFrame as="section" className="jados-sleep" size="md" title="Sleep & recovery" aside={<Tag tone={badge.tone}>{badge.label}</Tag>}
      meta={offline ? "Offline — last synced copy" : last ? `${nightLabel(last.date, today)} · ${sourceText(last)}` : undefined}>
      {loading && nights === null && <p role="status" className={`m-0 ${MUTED}`}>Loading your nights…</p>}
      {nights !== null && last === null && (
        <p className={`m-0 ${MUTED}`}>No sleep recorded this week. Sync a ring or the Health app, or log a night below.</p>
      )}
      {last && (
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Asleep" value={hoursText(minutes)} />
          <Stat label="Readiness" value={last.readiness === null ? "—" : String(Math.round(last.readiness))} />
          <Stat label="HRV" value={last.hrv === null ? "—" : `${Math.round(last.hrv)} ms`} />
          <Stat label="Resting heart rate" value={last.rhr === null ? "—" : `${Math.round(last.rhr)} bpm`} />
        </div>
      )}
      <p className={`m-0 ${MUTED}`}>Sleep shapes how the day is read. It never lowers what you eat.</p>
      {!offline && <SleepLogger onLog={onLog} />}
    </CardFrame>
  );
}
