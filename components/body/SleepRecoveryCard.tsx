"use client";
import { useState } from "react";
import type { SleepInput } from "@/components/body/useLiquidBody";
import Stepper from "@/components/Stepper";
import { Button, CardFrame, Chip } from "@/components/ui";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import AutoHeight from "@/components/ui/AutoHeight";
import Tag from "@/components/ui/Tag";
import { SLEEP_QUALITIES, type ManualSleep, type SleepNight } from "@/lib/health/workouts";
import { dayLabel } from "@/lib/coach/actions/copy";
import { lastNight, nightMinutes } from "@/lib/health/night";
import type { RecoveryState } from "@/lib/nutrition/liquid-dynamic-types";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

const MUTED = "text-tiny font-normal text-muted", GROUP = "pill-in flex flex-wrap gap-2 rounded-[24px] p-1", HOUR_PRESETS = [5, 6, 7, 8, 9] as const;
const QUALITY_LABELS: Record<number, string> = { 1: "Poor", 2: "Light", 3: "OK", 4: "Good", 5: "Great" };
const BADGE: Record<RecoveryState, { label: string; tone: "sage" | "neutral" | "yellow" }> = {
  primed: { label: "Primed", tone: "sage" }, steady: { label: "Steady", tone: "neutral" },
  recovering: { label: "Recovering", tone: "yellow" }, unknown: { label: "No read yet", tone: "neutral" },
};
export const hoursText = (m: number | null) => (m === null ? "—" : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")} m`);
const sourceText = (n: SleepNight) => n.source === "oura" ? "Oura" : n.source === "apple_healthkit" ? "Apple Health"
  : n.source === "manual" || (n.source === null && n.manual) ? "Logged here" : n.source ? "Device" : "No source";

/** Each rejects when nothing was saved. */
type Writes = { onSave: (input: SleepInput) => Promise<void>; onRemove: (typed: ManualSleep) => Promise<void>; onRestore: (typed: ManualSleep) => Promise<void> };
const weekday = (date: string) => dayLabel(date).slice(0, 3);

function NightEditor({ nights, today, onSave, onRemove, onRestore }: { nights: SleepNight[] | null; today: string } & Writes) {
  const [picked, setPicked] = useState<string | null>(null); // Null is last night, whichever that is once midnight has passed.
  const [edit, setEdit] = useState<{ minutes?: number; quality?: number | null }>({});
  const feedback = useActionFeedback();
  const evenings = Array.from({ length: 7 }, (_, i) => addDays(today, -1 - i));
  const evening = picked && evenings.includes(picked) ? picked : null, date = evening ?? evenings[0], night = nights?.find((n) => n.date === date);
  const typed = night?.manual ?? null, change = night?.nap ? null : typed, measured = night && !night.nap ? night.minutes : null;
  const minutes = edit.minutes ?? change?.minutes ?? 420, quality = edit.quality !== undefined ? edit.quality : change?.quality ?? null;
  const hours = Math.round(minutes / 30) / 2, setHours = (h: number) => setEdit({ ...edit, minutes: Math.min(24, Math.max(0.5, h)) * 60 });
  const typedText = typed && `typed ${night?.nap ? "a nap of " : ""}${hoursText(typed.minutes)}`;
  const save = () => void feedback.run(async () => { await onSave({ typed: change, evening, minutes, quality }); setEdit((now) => (now === edit ? {} : now)); }, { kind: "commit", key: date });
  const restore = (gone: ManualSleep) => void feedback.run(() => onRestore(gone), { kind: "commit", confirm: "notice", successMessage: "Your night is back." })
    .then((back) => { if (!back.ok) feedback.notify({ tone: "error", message: "Your night did not come back.", action: { label: "Try again", action: () => restore(gone) } }); });
  const remove = (gone: ManualSleep) => void feedback.run(() => onRemove(gone), { kind: "change", key: gone.id, successMessage: "Removed what you typed.", undo: { action: () => restore(gone) } });
  return <CardFrame as="div" size="sm" title="Log or change a night" titleAs="h3">
    <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
    <div className={GROUP} role="group" aria-label="Night">
      {evenings.map((d, i) => <Chip key={d} selected={d === date} aria-label={i ? `Night of ${dayLabel(d)}` : undefined}
        onClick={() => { setPicked(i ? d : null); setEdit({}); }}>{i ? weekday(d) : "Last night"}</Chip>)}
    </div>
    <AutoHeight><div className="flex flex-col gap-2">
      <p role="status" className={`m-0 ${MUTED}`}>{weekday(date)} night to {weekday(addDays(date, 1))} morning. {measured !== null
        ? `A watch or ring measured ${hoursText(measured)}. That counts, and you can’t change it here.${typedText ? ` You also ${typedText}.` : ""}`
        : typedText ? `You ${typedText}.` : night && "Nothing typed yet."}</p>
      {measured === null && <>
        <div className={GROUP} role="group" aria-label="Hours slept">
          {HOUR_PRESETS.map((h) => <Chip key={h} selected={hours === h} onClick={() => setHours(h)}>{h} h</Chip>)}
        </div>
        <Stepper label="Time asleep" value={hours} step={0.5} unit="h" onChange={setHours} />
        <div className={GROUP} role="group" aria-label="How it felt (optional)">
          {SLEEP_QUALITIES.map((q) => <Chip key={q} selected={quality === q}
            onClick={() => setEdit({ ...edit, quality: quality === q ? null : q })}>{QUALITY_LABELS[q]}</Chip>)}
        </div>
        <Button variant="secondary" {...feedback.controlPropsFor(date)} onClick={save}>{change ? "Save change" : `Save ${hours} h of sleep`}</Button>
      </>}
      {typed && <Button variant="danger" size="sm" {...feedback.controlPropsFor(typed.id)} className="self-start" onClick={() => remove(typed)}>Remove what you typed</Button>}
    </div></AutoHeight>
  </CardFrame>;
}

export type SleepRecoveryCardProps = {
  nights: SleepNight[] | null; today: string; recovery: RecoveryState | null; offline: boolean; loading: boolean;
} & Writes;

export default function SleepRecoveryCard({ nights, today, recovery, offline, loading, ...writes }: SleepRecoveryCardProps) {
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

  return <CardFrame as="section" className="jados-sleep" size="md" title="Sleep & recovery"
    aside={<Tag tone={badge.tone}>{badge.label}</Tag>} meta={meta}>
    {loading && nights === null && <p role="status" className={`m-0 ${MUTED}`}>Loading your nights…</p>}
    {!loading && nights === null && <p role="status" className={`m-0 ${MUTED}`}>Your nights can’t be read right now.</p>}
    {nights !== null && last === null && <p className={`m-0 ${MUTED}`}>
      No sleep recorded this week. Sync a ring or the Health app, or log a night below.</p>}
    {stats && <div className="grid grid-cols-2 gap-3">{stats.map(([l, v]) => <div key={l} className="flex flex-col">
      <span className={MUTED}>{l}</span><span className="numeral text-body text-charcoal">{v}</span></div>)}</div>}
    <p className={`m-0 ${MUTED}`}>Sleep shapes how the day is read. It never lowers what you eat.</p>
    {!offline && <NightEditor nights={nights} today={today} {...writes} />}
  </CardFrame>;
}
