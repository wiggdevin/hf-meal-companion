"use client";
import { useId, useMemo, useState } from "react";
import CompanionFace from "@/components/dash/DashFace";
import { Icon } from "@/components/jados/Kit";
import { tapFeedback } from "@/components/jados/phone-motion";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { programDayOn, readActiveProgram } from "@/lib/training/active-program";
import { currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import { buildProgram, contextChecklist, prefillAnswers, setProgramDayCount, toggleProgramWeekday, WEEKDAY_SHORT,
  type BuilderAnswers, type BuilderContext, type ProgramDayDoc, type ProgramDoc,
  type SessionLengthMinutes } from "@/lib/training/program-builder";
import { guideSummary, type ProgramGoal, type ProgramLevel } from "@/lib/training/program-library";
import { parseSchedule, storedSchedule, type ScheduleCount } from "@/lib/training/schedule";
import { readProgram, type Equipment } from "@/lib/training/strength-program";
import { BtnRow, equipLabel, OptionPills, ProgramResult, SheetDialog, Stack, useProgramCommit, WeekdayStrip, type ProgramUndo } from "./ui";

export interface ProgramBuilderProps {
  variant: "sheet" | "inline"; source?: { title?: string }; onDone?: (undo: ProgramUndo) => void; onClose?: () => void;
  h?: AccountHandle | null; /** Null where it is not known: then nothing is claimed about it. */ sessionsLast28Days?: number | null; healthConnected?: boolean;
  onStartDay?: (day: ProgramDayDoc, equipment: Equipment) => void;
}
type Phase = 1 | 2 | 3 | "review" | "result";
const GOALS: readonly { value: ProgramGoal; title: string; subtitle: string }[] = [
  { value: "strength", title: "Get stronger", subtitle: "Full-body squat, push, hinge & pull" },
  { value: "muscle", title: "Build muscle", subtitle: "Upper / Lower split with steady volume" },
  { value: "hybrid", title: "Run + lift", subtitle: "Two strength lifts paired with runs" },
  { value: "mobility", title: "Move better", subtitle: "Calm floor mobility & recovery flows" },
  { value: "express", title: "Short on time", subtitle: "25-min timed work / rest circuits" },
];
const LEVELS: readonly { value: ProgramLevel; title: string; subtitle: string }[] = [
  { value: "new", title: "New to it", subtitle: "Lighter start, room to learn form" },
  { value: "some", title: "Some experience", subtitle: "Steady progression over 4 weeks" },
  { value: "regular", title: "Training regularly", subtitle: "Higher volume and movement variety" },
];
const LEVEL_COPY = Object.fromEntries(LEVELS.map((l) => [l.value, l.title])) as Record<ProgramLevel, string>;
const DAY_OPTS = ([2, 3, 4] as const).map((n) => ({ value: n as ScheduleCount, label: `${n} days` }));
const EQUIP_OPTS: { value: Equipment; label: string }[] = [
  { value: "dumbbells", label: "Dumbbells" }, { value: "bodyweight", label: "Bodyweight" },
];
const LEN_OPTS = ([25, 35, 45] as const).map((m) => ({ value: m as SessionLengthMinutes, label: `${m} min` }));
const headerFor = (phase: Phase, hasSource: boolean, committing: boolean) => committing
  ? { expression: "think" as const, title: "Fitting your week…" }
  : phase === "result" ? { expression: "done" as const, title: "Added to your week" }
  : phase === "review" ? { expression: "act" as const, title: "Review with Dash" }
  : phase === 1 && hasSource ? { expression: "look" as const, title: "Looking at this" }
  : { expression: "think" as const, title: "Reading your selection" };
/** 3-step AI Program Builder (sheet on `/train`, inline in Coach/AskDash); zero writes before "Add to my week". */
export default function ProgramBuilder({
  variant, source, onDone, onClose, h: handleProp, sessionsLast28Days = null, healthConnected = false, onStartDay,
}: ProgramBuilderProps) {
  const titleId = useId();
  const account = handleProp ?? currentAccountOrNull();
  const context: BuilderContext = useMemo(() => ({
    today: todayIso(), sessionsLast28Days,
    activeProgram: account ? readActiveProgram(account) : null, legacyStrength: account ? readProgram(account) : null,
    schedule: parseSchedule(storedSchedule()), healthConnected,
  }), [account, sessionsLast28Days, healthConnected]);
  const checklist = useMemo(() => contextChecklist(context), [context]);
  const [answers, setAnswers] = useState<BuilderAnswers>(() => prefillAnswers(context, source?.title));
  const [phase, setPhase] = useState<Phase>(1);
  const [draftDoc, setDraftDoc] = useState<ProgramDoc | null>(null);
  const { committing, error, undoNotice, commit, undo } = useProgramCommit(handleProp);
  const meta = headerFor(phase, Boolean(source?.title), committing);
  const update = (p: Partial<BuilderAnswers>) => setAnswers((prev) => ({ ...prev, ...p }));
  // A change made in the review counts as an answer, so "Adjust answers" does not undo it.
  const edit = (doc: ProgramDoc) => { setDraftDoc(doc); update({ days: doc.schedule.count, weekdays: doc.schedule.weekdays }); };
  const next = () => {
    tapFeedback("select");
    if (phase === 1) setPhase(2); else if (phase === 2) setPhase(3);
    else if (phase === 3) { setDraftDoc(buildProgram(answers, { today: context.today, held: context.activeProgram })); setPhase("review"); }
  };
  const back = () => setPhase(phase === 2 ? 1 : phase === 3 ? 2 : 3);
  const today = draftDoc && programDayOn(draftDoc, todayIso());
  const body = (
    <Stack gap={4}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <CompanionFace state={meta.expression} size={32} />
          <div className="flex flex-col"><span className="train-mono-overline">DASH · PROGRAM BUILDER</span>
            <h2 id={titleId} className="m-0 text-body-md font-semibold text-charcoal">{meta.title}</h2></div></div>
        {onClose && variant === "inline" && <button type="button" aria-label="Close"
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-full" onClick={onClose}>
          <Icon name="x" size={18} /></button>}</div>
      {source?.title && <div className="flex items-center gap-2">
        <span className="glass-pill glass-pill-compact">{`Viewing · ${source.title}`}</span></div>}
      {undoNotice && <Notice tone="info" title={undoNotice} />}
      {(phase === 1 || phase === 2 || phase === 3) && <Stack gap={4}>
        <div className="step-bar" role="progressbar" aria-label="Survey progress" aria-valuemin={1} aria-valuemax={3} aria-valuenow={phase}>
          {([1, 2, 3] as const).map((n) => <span key={n} data-state={n < phase ? "done" : n === phase ? "active" : "idle"} />)}</div>
        {checklist.length > 0 && <p className="train-using-line m-0">{`Using: ${checklist.join(" · ")}`}</p>}
        {phase === 1 && <TileStep title="What are you into?" tiles={GOALS} value={answers.goal} onNext={next}
          onPick={(goal) => update({ goal, ...(goal === "mobility" ? { equipment: "bodyweight", lengthMinutes: 25 } : {}),
            ...(goal === "express" ? { lengthMinutes: 25 } : {}) })} />}
        {phase === 2 && <TileStep title="Where are you at?" tiles={LEVELS} value={answers.level} onBack={back} onNext={next}
          onPick={(level) => update({ level })} />}
        {phase === 3 && <Stack gap={4}>
          <h3 className="m-0 text-title font-semibold text-charcoal">Your week</h3>
          <LabeledPills label="Days per week" options={DAY_OPTS} value={answers.days} onChange={(days) => update({ days })} />
          {answers.goal !== "mobility" && <LabeledPills label="Equipment" options={EQUIP_OPTS}
            value={answers.equipment} onChange={(equipment) => update({ equipment })} />}
          <LabeledPills label="Session length" options={LEN_OPTS} value={answers.lengthMinutes}
            onChange={(lengthMinutes) => update({ lengthMinutes })} />
          <div className="flex gap-2"><Button variant="tertiary" onClick={back}>Back</Button>
            <Button variant="primary" size="lg" block onClick={next}>Review plan</Button></div>
        </Stack>}
      </Stack>}
      {phase === "review" && draftDoc && <ReviewView doc={draftDoc} checklist={checklist} committing={committing} error={error}
        onChangeDays={(count) => edit(setProgramDayCount(draftDoc, count))}
        onToggleWeekday={(wd) => edit(toggleProgramWeekday(draftDoc, wd))}
        onCommit={() => { void (async () => { if (await commit(draftDoc, (_saved, undoSaved) => onDone?.(undoSaved))) setPhase("result"); })(); }} onBack={back} />}
      {phase === "result" && draftDoc && <ProgramResult doc={draftDoc}
        body={`${draftDoc.name} is active on this device and your training days are saved to Routines.`}
        primaryLabel={source?.title ? "Back to post" : today && onStartDay ? `Start ${today.name}` : onClose ? "Done" : undefined}
        onPrimary={source?.title || !today || !onStartDay ? onClose : () => { onStartDay(today, draftDoc.equipment); onClose?.(); }}
        onUndo={() => { void undo(() => setPhase("review")); }} />}</Stack>);
  return variant === "sheet" ? <SheetDialog title="Build a program" titleId={titleId} onClose={onClose} dataVariant="sheet">{body}</SheetDialog>
    : <section aria-label="Build a training program" data-program-builder-variant="inline"
      className="surface train-builder-inline flex flex-col gap-3 p-4">{body}</section>;
}
const TileStep = <T extends string>({ title, tiles, value, onPick, onBack, onNext }: {
  title: string; tiles: readonly { value: T; title: string; subtitle: string }[]; value: T;
  onPick: (v: T) => void; onBack?: () => void; onNext: () => void;
}) => <Stack>
  <h3 className="m-0 text-title font-semibold text-charcoal">{title}</h3>
  <div className="tile-grid" role="group" aria-label={title}>{tiles.map((t) => (
    <button key={t.value} type="button" aria-pressed={value === t.value} onClick={() => onPick(t.value)}>
      <span className="text-body-md font-semibold">{t.title}</span><span className="text-caption">{t.subtitle}</span>
    </button>))}</div>
  <div className={onBack ? "flex gap-2" : undefined}>{onBack && <Button variant="tertiary" onClick={onBack}>Back</Button>}
    <Button variant="primary" size="lg" block onClick={onNext}>Continue</Button></div>
</Stack>;
const LabeledPills = <T extends string | number>(props: {
  label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) => <Stack gap={2}><span className="text-caption font-semibold text-muted">{props.label}</span><OptionPills {...props} /></Stack>;
function ReviewView({ doc, checklist, committing, error, onChangeDays, onToggleWeekday, onCommit, onBack }: {
  doc: ProgramDoc; checklist: readonly string[]; committing: boolean; error: string | null;
  onChangeDays: (c: ScheduleCount) => void; onToggleWeekday: (wd: number) => void; onCommit: () => void; onBack: () => void;
}) {
  const equip = equipLabel(doc.equipment);
  return <Stack gap={4}>
    <div className="train-review-card">
      <div className="flex items-end justify-between gap-3">
        <div className="flex items-baseline gap-2.5"><span className="train-cut-numeral">{`${doc.schedule.count}×`}</span>
          <div className="flex flex-col"><strong className="text-body-md font-semibold">{`${doc.minutesPerSession} min per session`}</strong>
            <span className="text-caption">{`${LEVEL_COPY[doc.level]} · ${equip} · Rest built in`}</span></div></div>
        <span className="train-mono-meta">{doc.name}</span></div>
      <OptionPills label="Adjust days per week" options={DAY_OPTS} value={doc.schedule.count} onChange={onChangeDays} />
      <WeekdayStrip label="Move training days" activeWord="training day" weekdays={doc.schedule.weekdays} onToggle={onToggleWeekday} />
      <ol className="m-0 flex list-none flex-col gap-2 p-0">{doc.days.map((day) => <li key={day.name} className="train-review-row">
        <div className="flex flex-wrap items-baseline justify-between gap-1">
          <span className="text-body font-semibold">
            {`${WEEKDAY_SHORT[day.weekday]} · ${day.focus} · ${equip}${day.guide.mode === "lift" ? ` · ${day.guide.rpe}` : ""}`}</span>
          <span className="train-mono-meta">{guideSummary(day.guide)}</span></div>
        <span className="text-caption">{`${day.name}: ${day.exercises.join(", ")}`}</span>
      </li>)}</ol>
      <p className="m-0 text-caption">{doc.progressionNote}</p></div>
    {checklist.length > 0 && <ul className="m-0 flex list-none flex-col gap-1 p-0 text-caption text-muted" aria-label="What Dash read">
      {checklist.map((item) => <li key={item}>{`✓ ${item}`}</li>)}</ul>}
    <p className="m-0 text-caption text-muted">
      I&apos;ll fit this to your week. I can&apos;t promise results: sleep, recovery and time differ.
      Program guide ranges are starting points — nothing is written to a session until you lift.</p>
    {error && <Notice tone="error" title={error}>Your completed days are safe — tap retry to finish saving without duplicates.</Notice>}
    <BtnRow>
      <Button variant="tertiary" onClick={onBack} disabled={committing}>Adjust answers</Button>
      <Button variant="primary" size="lg" block status={committing ? "pending" : "idle"} onClick={onCommit}>
        {error ? "Retry adding to my week" : "Add to my week"}</Button></BtnRow>
  </Stack>;
}
