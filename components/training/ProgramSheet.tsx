"use client";
import { useId, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { programDayOn, workoutAfter } from "@/lib/training/active-program";
import { buildProgramFromTemplate, setProgramDayCount, toggleProgramWeekday, WEEKDAY_SHORT, type ProgramDayDoc,
  type ProgramDoc } from "@/lib/training/program-builder";
import { guideSummary, type ProgramTemplate } from "@/lib/training/program-library";
import type { Equipment } from "@/lib/training/strength-program";
import { Aside, equipLabel, MovementArt, OptionPills, ProgramResult, SheetDialog, useFocusOnStep, useProgramCommit, WeekdayStrip } from "./ui";
import StopPlan from "./week/StopPlan";

export type ProgramSheetProps = {
  h: AccountHandle; template: ProgramTemplate; /** The program as it was offered. */ start: ProgramDoc; /** The name of this program, while it is the one that runs. */ running?: string | null; onStopped?: () => void; onClose: () => void;
  onCommitted?: (doc: ProgramDoc) => void; onStartDay?: (day: ProgramDayDoc, equipment: Equipment) => void;
};
export default function ProgramSheet({ h, template, start, running = null, onStopped, onClose, onCommitted, onStartDay }: ProgramSheetProps) {
  const titleId = useId();
  const [equipment, setEquipment] = useState<Equipment>(start.equipment);
  const [doc, setDoc] = useState<ProgramDoc>(start);
  const [phase, setPhase] = useState<"overview" | "partial" | "committed">("overview");
  const { committing, error, undoNotice, commit, undo } = useProgramCommit(h);
  useFocusOnStep(phase === "committed", () => document.getElementById(titleId));
  /** Its own exercises come back with the days and the equipment it was offered with: a program that someone shared can have others than the app's. */
  const asOffered = (next: ProgramDoc): ProgramDoc => (next.days.length !== start.days.length || next.equipment !== start.equipment ? next
    : { ...next, days: next.days.map((day, i) => ({ ...day, exercises: start.days[i].exercises })) });
  const changeEquipment = (next: Equipment) => {
    setEquipment(next);
    setDoc(asOffered(buildProgramFromTemplate(template.id, { today: doc.schedule.start, equipment: next, days: doc.schedule.count, weekdays: doc.schedule.weekdays, level: doc.level, lengthMinutes: doc.minutesPerSession, held: doc })));
  };
  const today = programDayOn(doc, todayIso()), first = workoutAfter(doc, todayIso());
  return <SheetDialog title={template.name} titleId={titleId} onClose={onClose}>
    <div className="train-sheet-hero">
      <div className="train-sheet-art"><MovementArt exercise={template.coverExercise} size="lg" decorative /></div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="train-mono-overline m-0">{`${template.weeks} WEEKS · ${doc.schedule.count} DAYS · ${template.minutesRange}`}</p>
        <p className="m-0 text-body text-charcoal">{template.overview}</p><Aside>{doc.progressionNote}</Aside></div></div>
    {undoNotice && <Notice tone="info" title={undoNotice} />}
    {phase !== "committed" ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <OptionPills label="Days per week" options={template.allowedDays.map((n) => ({ value: n, label: `${n} days` }))}
          value={doc.schedule.count} onChange={(n) => setDoc((p) => asOffered(setProgramDayCount(p, n)))} />
        {template.equipment.length > 1 && <OptionPills label="Equipment"
          options={template.equipment.map((eq) => ({ value: eq, label: equipLabel(eq) }))}
          value={equipment} onChange={changeEquipment} />}</div>
      <WeekdayStrip label="Training days in the week" activeWord="scheduled"
        weekdays={doc.schedule.weekdays} onToggle={(idx) => setDoc((p) => toggleProgramWeekday(p, idx))} />
      <ol className="m-0 flex list-none flex-col gap-3 p-0">{doc.days.map((day) => <li key={day.name} className="train-day-card">
        <div className="flex items-baseline justify-between gap-2">
          <strong className="text-body font-semibold text-charcoal">{`${WEEKDAY_SHORT[day.weekday]} · ${day.name}`}</strong>
          <span className="train-mono-meta">{guideSummary(day.guide)}</span></div>
        <Aside>{day.exercises.join(" · ")}</Aside></li>)}</ol>
      <Aside>Program guide figures are starting ranges only — never locked targets.</Aside>
      {phase === "partial" && error && <Notice tone="error" title={error}>
        Retrying reuses the same routine IDs so nothing duplicates.</Notice>}
      <Button variant="primary" size="lg" block status={committing ? "pending" : "idle"}
        onClick={() => { void (async () => setPhase(await commit(doc, onCommitted) ? "committed" : "partial"))(); }}>
        {phase === "partial" ? "Retry adding program" : "Start this program"}</Button>
      <StopPlan h={h} plan="program" name={running} onStopped={onStopped} />
    </> : <ProgramResult doc={doc}
      body={`Added to your week. Routines are saved to your account${today ? " and today's session is ready on Train." : first ? `. ${first.name} is first, ${first.when}.` : "."}`}
      primaryLabel={today && onStartDay ? `Start ${today.name}` : undefined}
      onPrimary={today && onStartDay ? () => { onStartDay(today, doc.equipment); onClose(); } : undefined}
      onUndo={() => { void undo(() => setPhase("overview")); }} doneAction={<Button variant="ghost" onClick={onClose}>Done</Button>} />}
  </SheetDialog>;
}
