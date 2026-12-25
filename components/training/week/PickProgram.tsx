"use client";
import { useMemo, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { targetRevisionOn } from "@/lib/targets/revision";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { buildProgramFromTemplate, inferLevelFromSessions, type ProgramDoc } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type ProgramGoal, type ProgramTemplate, type ProgramTemplateId } from "@/lib/training/program-library";
import { parseSchedule, storedSchedule, type ScheduleCount } from "@/lib/training/schedule";
import { readProgram } from "@/lib/training/strength-program";
import { dayCard, planSlots } from "@/lib/training/week-calendar";
import { MovementArt, useProgramCommit, type ProgramUndo } from "../ui";
import { WeekStrip } from "./WeekView";

const SHORT: Record<ProgramGoal, string> = { strength: "Strength", muscle: "Muscle", hybrid: "Run + lift", mobility: "Mobility", express: "25 min" };
/** The program as this account would have it. The training days given at the start, the equipment used before and how much was trained lately
 *  are known, so nothing is asked. */
export function fittedProgram(h: AccountHandle, id: ProgramTemplateId, today: string, sessionsLast28Days: number | null): ProgramDoc {
  const { settings } = loadStore(), before = readProgram(h);
  // The plan counts its days from Sunday, a program from Monday.
  const days = (targetRevisionOn(settings, today)?.inputs?.trainingWeekdays ?? settings.trainingWeekdays ?? []).map((d) => (d + 6) % 7).sort((a, b) => a - b).slice(0, 4);
  const count = [days.length, parseSchedule(storedSchedule())?.count, before?.count].find((n): n is ScheduleCount => n === 2 || n === 3 || n === 4);
  return buildProgramFromTemplate(id, { today, days: count, weekdays: count === days.length ? days : undefined, equipment: before?.equipment,
    level: sessionsLast28Days === null ? undefined : inferLevelFromSessions(sessionsLast28Days) });
}
/** Five programs, one of them on the card with its first week. One tap starts it. */
export default function PickProgram({ h, today, main, over, sessionsLast28Days, onAdded, onChange }: {
  h: AccountHandle; today: string; /** Whether this is the first thing to do on the page. */ main: boolean; /** The one whose weeks are behind. */ over: ProgramDoc | null; sessionsLast28Days: number | null; onAdded: (doc: ProgramDoc, undo: ProgramUndo) => void;
  onChange: (template: ProgramTemplate, doc: ProgramDoc) => void;
}) {
  const [id, setId] = useState<ProgramTemplateId>((PROGRAM_LIBRARY.find((t) => t.id === over?.templateId) ?? PROGRAM_LIBRARY[0]).id);
  const { committing, error, commit } = useProgramCommit(h);
  const template = PROGRAM_LIBRARY.find((t) => t.id === id) ?? PROGRAM_LIBRARY[0], doc = useMemo(() => fittedProgram(h, id, today, sessionsLast28Days), [h, id, today, sessionsLast28Days]);
  const week = useMemo(() => {
    const c = { today, program: doc, slots: planSlots(doc, []), schedule: null, endurance: [], trained: [], knownFrom: null, distanceUnit: "km" as const };
    return Array.from({ length: 7 }, (_, n) => dayCard(c, shiftCalendarDay(today, n)));
  }, [doc, today]);
  return <>
    <div className="pick-row" role="group" aria-label="Programs">{PROGRAM_LIBRARY.map((t) => <button key={t.id} type="button" aria-pressed={t.id === id} aria-label={t.name} onClick={() => setId(t.id)}>
      <MovementArt exercise={t.coverExercise} decorative /><span>{SHORT[t.goal]}</span></button>)}</div>
    <article className="week-card pick-card" data-on="true" aria-label={template.name}>
      <div className="week-card-art" aria-hidden="true"><MovementArt exercise={template.coverExercise} size="stage" decorative /></div>
      <div className="week-card-in"><p className="week-card-top"><b>{`${template.weeks} weeks`}</b><strong>{template.level}</strong></p>
        <div className="week-card-words"><h3 className="week-card-title">{template.name}</h3>
          <p className="m-0 text-body">{template.tagline}</p><p className="m-0 text-caption">{`${doc.schedule.count} days a week, ${doc.minutesPerSession} min each`}</p></div>
        <Button variant={main ? "primary" : "secondary"} size="lg" block status={committing ? "pending" : "idle"} onClick={() => { void commit(doc, onAdded); }}>{over?.templateId === id ? "Go again" : "Start this program"}</Button></div></article>
    {error && <Notice tone="error" title={error}>Tap the button again to finish. Nothing is added twice.</Notice>}
    <div className="flex flex-col gap-2"><div className="flex items-center justify-between gap-3"><h3 className="m-0 text-body font-semibold text-charcoal">Your first week</h3>
      <Button variant="ghost" size="sm" onClick={() => onChange(template, doc)}>Change days</Button></div><WeekStrip days={week} today={today} /></div>
  </>;
}
