"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import { activeProgramProgress, readActiveProgram, routineNameForDay } from "@/lib/training/active-program";
import { localDateOf } from "@/lib/health/daily";
import { loadStore } from "@/lib/store";
import { keepSetDraft, readHowToOpen, readPlanDate, readSetDraft, readTrainingPrefs, rememberHowToOpen, rememberTrainingPrefs,
  type IntervalTimerState, type SetDraft } from "@/lib/training/device-prefs";
import { lengthText, sideText } from "@/lib/training/figures";
import { movementGuideFor } from "@/lib/training/movement-guide";
import { plannedSetsDone, repRange } from "@/lib/training/progression";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets, refuseChanged, refuseUnlessActive, SET_FIGURES, setNumber, TrainingRefused } from "@/lib/training/shared";
import { allowTone, playTone, toneState } from "@/lib/training/tone";
import { dayInWeek } from "@/lib/training/week-plan";
import CoachOnStage from "../coach/CoachOnStage";
import IntervalTimer from "../IntervalTimer";
import { afterSet, BUSY, checkDraft, draftOf, draftUnit, nextDraft, nextSetNumber, priorFigures, SetRow, setsByExercise } from "../sets";
import { focusAfter } from "../place";
import type { Refusal } from "../store";
import { AlertLine, CuesList, LIST_CLS, MovementArt, plural } from "../ui";
import { useWakeLock } from "../useWakeLock";
import ExercisePicker from "./ExercisePicker";
import LastTime from "./LastTime";
import MovementStage from "./MovementStage";
import MusicBar from "./MusicBar";
import RestPanel from "./RestPanel";
import { DiscardButton, LiftBar, useSessionControls, type LiveProps } from "./session-controls";
import SetConsole from "./SetConsole";

/** What is being stored: the set in the console, or a waiting set by its id. */
const CONSOLE = "console";
const SOUND_LABEL = { on: "Sound on", off: "Sound off", tap: "Tap for sound" };
const seeded = (session: TrainingSession, set: TrainingSet) =>
  session.details.title !== null && set.addedAt === session.startedAt && set.rev === 1
  && !set.done && set.side === null && set.group === null && set.suggestion === null
  && set.load === null && set.unit === null && set.reps === null && set.rpe === null;

/** Names the set: words that say the same twice in a row are not read out the second time. */
const spoken = (set: Pick<TrainingSet, "exercise" | "side">, number: number | null) => [`${set.exercise}, set ${number ?? ""}`, sideText(set.side)].filter(Boolean).join(", ");
/** The button named one set of one side. A tap is stale when those sets are no longer the ones it was drawn from. */
function refuseStaleTap(shown: TrainingSession, now: TrainingSession, d: SetDraft): void {
  const ids = (s: TrainingSession) => liveSets(s)
    .filter((x) => x.side === d.side && exerciseKey(x.exercise) === exerciseKey(d.exercise)).map((x) => x.id);
  const [before, after] = [ids(shown), ids(now)];
  if (before.length !== after.length || before.some((id) => !after.includes(id))) throw new TrainingRefused("stale", "This changed since it was shown.");
}

/** A lift in progress: the movement on screen, the next set under the thumb, the rest of the workout below. */
export default function LiveLift({ store: base, session, planDate = null, onFinished, onDiscarded }: LiveProps & { /** The date of the program it counts for. */ planDate?: string | null }) {
  const { h } = base;
  const guide = (() => {
    const title = session.details.title?.trim();
    const prog = title ? readActiveProgram(h) : null;
    const day = prog?.days.find((d) => d.name === title || routineNameForDay(prog.name, d.name) === title);
    return prog && day ? dayInWeek(prog, day, activeProgramProgress(prog, readPlanDate(h, session.id) ?? planDate ?? localDateOf(session.startedAt, session.tz)).week).guide : undefined;
  })();
  const range = repRange(guide);
  const [draft, setDraft] = useState<SetDraft>(() => {
    const saved = readSetDraft(h, session.id); if (saved) return saved;
    const sets = liveSets(session);
    const first = (sets.find((s) => seeded(session, s)) ?? sets.at(-1))?.exercise ?? "";
    const base = nextDraft(session, first, draftUnit(session, readTrainingPrefs(h), loadStore().settings.weightUnit));
    const hasDone = sets.some((s) => s.done && exerciseKey(s.exercise) === exerciseKey(base.exercise));
    return !hasDone && base.exercise && !base.reps && range ? { ...base, reps: String(range.low) } : base; });
  const [rest, setRest] = useState(() => readTrainingPrefs(h).restSeconds ?? (guide?.mode === "lift" ? guide.restSeconds : 90));
  const [said, setSaid] = useState("");
  const [phase, setPhase] = useState<IntervalTimerState | null>(null);
  const [sound, setSound] = useState(() => toneState(h));
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [addedByUser, setAddedByUser] = useState<ReadonlySet<string>>(() => new Set());
  const newest = useRef(draft);
  const lastTap = useRef<number | null>(null);
  const storing = useRef<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  // The set on screen has to stay on screen until it is stored, or it could fail behind another exercise.
  const held = saving === CONSOLE ? BUSY : {};
  const fields = useRef<HTMLDivElement>(null);
  const went = useRef(false);
  /** A waiting set's button. When its whole row went with it, folded into the sets that are done, the next set takes the focus. */
  const goneFrom = useRef<Element | null>(null);
  useEffect(() => {
    if (saving !== null) return; const pressed = goneFrom.current; goneFrom.current = null;
    if (pressed && !pressed.isConnected) focusAfter(pressed, fields.current);
  }, [saving]);
  const controls = useSessionControls({ store: base, session, onFinished, onDiscarded, onSaid: setSaid });
  const { paused, store } = controls;
  useWakeLock(!paused);
  // Any tap lets the sound begin, so the one that starts a set, a rest or the timer always has. Heard on the page and not on the lift, which
  // would become one big button to a screen reader, and after the button's own turn, or the switch would turn off what this had just turned on.
  useEffect(() => {
    const tapped = () => setSound(allowTone(h)), elsewhere = () => setSound(toneState(h));
    document.addEventListener("click", tapped); window.addEventListener("storage", elsewhere);
    return () => { document.removeEventListener("click", tapped); window.removeEventListener("storage", elsewhere); };
  }, [h]);
  useEffect(() => {
    if (went.current) (document.getElementById("exercise-name") ?? fields.current)?.focus();
    went.current = false;
  }, [draft.exercise]);
  /** From a button that has gone, on to the next set. */
  const goOn = useCallback((pressed: Element) => focusAfter(pressed, fields.current), []);
  const key = exerciseKey(draft.exercise);
  const groups = setsByExercise(session);
  const current = groups.find((g) => exerciseKey(g.name) === key);
  const pending = current?.sets.length === 1 && !addedByUser.has(current.sets[0].id) && seeded(session, current.sets[0])
    ? current.sets[0] : null;
  const num = pending ? 1 : nextSetNumber(session, draft);
  const others = groups.filter((g) => g !== current);
  const change = (next: SetDraft) => { newest.current = next; setDraft(next); keepSetDraft(h, session.id, next); };
  const go = (ex: string) => {
    if (storing.current === CONSOLE) return;
    went.current = true; setRefusal(null); const next = nextDraft(session, ex, draft.unit);
    const fresh = !groups.some((g) => exerciseKey(g.name) === exerciseKey(ex) && g.sets.some((s) => s.done));
    change(ex && fresh && !next.reps && range ? { ...next, reps: String(range.low) } : next);
  };
  const restText = () => (rest > 0 ? ` Rest started, ${lengthText(rest * 1000)}.` : "");
  const restOpt = () => (rest > 0 ? { restSeconds: rest } : {});
  /** One set at a time, whichever button it came from: no tap is made against a set that may yet fail, and no success clears another's error. */
  const storeSet = async (what: string, build: Parameters<typeof store.change>[1]) => {
    storing.current = what; setSaving(what); setRefusal(null); setSaid(""); // Emptied first, or the same words would not be read out twice.
    try { const failed = await store.change(session.id, build); setRefusal(failed); return failed; }
    finally { storing.current = null; setSaving(null); }
  };
  const addSet = async (done: boolean, tapped: number) => {
    const { figures, valid } = checkDraft(draft);
    const delta = tapped - (lastTap.current ?? -Infinity);
    if (!valid || storing.current !== null || (delta >= 0 && delta < 1000)) return;
    lastTap.current = tapped;
    const seed = pending; const setId = seed?.id ?? crypto.randomUUID();
    if (!seed) setAddedByUser((prev) => new Set(prev).add(setId));
    let number = 0;
    const failed = await storeSet(CONSOLE, (s) => {
      refuseUnlessActive(s); refuseStaleTap(session, s, draft);
      if (seed) {
        number = 1; const upd = { type: "set_update" as const, setId, baseRev: seed.rev, patch: figures };
        return done ? [upd, { type: "set_complete", setId, baseRev: seed.rev + 1, ...restOpt() }] : [upd];
      }
      number = nextSetNumber(s, draft);
      const add = { type: "set_add" as const, setId, exercise: draft.exercise, fields: figures };
      return done ? [add, { type: "set_complete", setId, baseRev: 1, ...restOpt() }] : [add]; });
    // A set that was not stored comes back as it was typed, whatever was typed over it since.
    if (failed) { lastTap.current = null; if (newest.current !== draft) change(draft); return; }
    if (draft.load !== "") rememberTrainingPrefs(h, { loadUnit: draft.unit });
    if (newest.current === draft) change(afterSet(draft));
    setSaid(`${spoken(draft, number)} ${done ? `recorded.${restText()}` : "added."}`);
  };
  const complete = async (set: TrainingSet, pressed: Element) => {
    if (storing.current !== null) return;
    let made = false; goneFrom.current = pressed;
    const failed = await storeSet(set.id, (s) => {
      const now = s.sets.find((x) => x.id === set.id);
      made = !now?.done; if (made) { refuseUnlessActive(s); refuseChanged(set, now, SET_FIGURES); }
      return made ? [{ type: "set_complete", setId: set.id, baseRev: set.rev, ...restOpt() }] : []; });
    if (!failed && made) setSaid(`Set recorded: ${spoken(set, setNumber(session, set.id))}.${restText()}`);
  };
  const rows = (sets: TrainingSet[]) => <ol className={LIST_CLS}>{sets.map((s) => (
    <SetRow key={s.id} store={store} session={session} set={s} live readOnly={paused} busy={saving !== null} onRemoved={goOn}
      onComplete={paused ? undefined : (x, pressed) => { void complete(x, pressed); }} />))}</ol>;
  // With a plan, a movement is finished when its planned sets are (on both sides, when sides are used); without one, any set counts.
  const planned = guide?.mode === "lift" ? guide.sets : null;
  const finished = (g: { sets: TrainingSet[] }) => {
    const done = g.sets.filter((s) => s.done); return planned === null ? done.length > 0 : plannedSetsDone(done, planned);
  };
  const steps = groups.map((g) => ({ name: g.name, state: g === current ? ("active" as const)
    : finished(g) ? ("done" as const) : ("idle" as const) }));
  // The planned sets are done: offer the next movement first (one not begun, then one left part way), one more set second.
  const past = planned !== null && current !== undefined && finished(current);
  const nextUp = (others.find((g) => g.sets.every((s) => !s.done)) ?? others.find((g) => !finished(g)))?.name ?? null;
  const info = movementGuideFor(draft.exercise);
  const switchSound = () => {
    rememberTrainingPrefs(h, { sound: sound !== "on" }); const now = allowTone(h); setSound(now);
    if (now === "on") void playTone(h, Date.now());
  };
  const soundButton = <Button variant="ghost" size="sm" onClick={switchSound}>{SOUND_LABEL[sound]}</Button>;
  const restPanel = <RestPanel store={store} session={session} sound={soundButton} onSaid={setSaid} onAway={goOn} />;
  const restOfWorkout = others.length > 0 && <CardFrame as="section" title="The rest of your workout">
    <ul className={LIST_CLS}>{others.map((g) => {
      const done = g.sets.filter((s) => s.done).length;
      const waiting = g.sets.every((s) => seeded(session, s) && !addedByUser.has(s.id));
      const verb = done === 0 ? "Start" : finished(g) ? "Open" : "Continue";
      return <li key={exerciseKey(g.name)} className="flex flex-col py-2">
        <div className="flex items-center gap-3">
          <span className="train-breakdown-thumb"><MovementArt exercise={g.name} size="md" decorative /></span>
          <div className="flex min-w-0 flex-1 flex-col"><strong className="break-words text-body font-semibold text-charcoal">{g.name}</strong>
            <span className="text-caption text-muted">{done > 0 ? `${plural(done, "set")} done${planned !== null && done < planned ? ` of ${planned}` : ""}`
              : planned !== null ? `${plural(planned, "set")} to do` : "Not started"}</span></div>
          <Button variant="ghost" aria-label={`${verb} ${g.name}`} {...held} onClick={() => go(g.name)}>{verb}</Button></div>
        {!waiting && (done === g.sets.length && finished(g)
          ? <Disclosure variant="row" size="sm" title={plural(done, "set")}>{rows(g.sets)}</Disclosure> : rows(g.sets))}</li>;
    })}</ul></CardFrame>;
  return <div className="lift-studio">
    <p role="status" className="sr-only">{said}</p>
    <LiftBar session={session} controls={controls} />
    <MusicBar h={h} session={session} interval={phase} />
    {!draft.exercise ? <>
      <div className={session.rest ? "lift-stage lift-stage-short" : undefined}>{restPanel}</div>
      {restOfWorkout}
      <ExercisePicker ref={fields} first={groups.length === 0} equipment={readActiveProgram(h)?.equipment} onChoose={go} />
      {refusal && <AlertLine text={refusal.message} />}</>
      : <>
        <MovementStage exercise={draft.exercise} setNumber={num} guide={guide} steps={steps} past={past}
          resting={session.rest !== null}>
          {restPanel}
          <CoachOnStage h={h} exercise={draft.exercise} resting={session.rest !== null} onAway={goOn} /></MovementStage>
        {guide?.mode === "interval" && guide.workSeconds < 600 && <IntervalTimer key={key} h={h} sessionId={session.id}
          workSeconds={guide.workSeconds} restSeconds={guide.restSeconds} totalRounds={guide.rounds} holdOnly={guide.holdOnly} onState={setPhase} sound={soundButton} />}
        <CardFrame as="section" aria-label={draft.exercise}>
          {past && nextUp && <Button variant="primary" size="lg" block {...held} onClick={() => go(nextUp)}>
            <span className="truncate">{`Next up: ${nextUp}`}</span></Button>}
          {past && !nextUp && <Button variant="primary" size="lg" block onClick={() => controls.ask("finish")}>That&apos;s the workout. Finish</Button>}
          {paused ? <div ref={fields} tabIndex={-1} className="text-caption text-graphite outline-none">Resume the lift to record the next set.</div>
            : <SetConsole ref={fields} draft={draft} number={num} rest={rest} past={past} saving={saving !== null} onChange={change}
              onAdd={(done, tapped) => { void addSet(done, tapped); }}
              onRest={(s) => { setRest(s); rememberTrainingPrefs(h, { restSeconds: s }); }} />}
          {refusal && <AlertLine text={refusal.message} />}
          {current && (!pending || paused) && rows(current.sets)}
          <LastTime key={draft.exercise} h={h} exercise={draft.exercise} sessionId={session.id} tz={session.tz} guide={guide}
            onUse={(p) => change({ ...draftOf({ ...priorFigures(p, draft.side, num), exercise: draft.exercise }, draft.unit), rpe: "" })}
            onStepUp={(n) => change({ ...draft, kind: "weight", load: String(n.load), unit: n.unit, reps: String(n.reps) })} />
          <Disclosure key={key} variant="row" size="sm" title="How to" divider aside={info.side === "each" ? "Each side" : info.equipmentLabel}
            defaultOpen={readHowToOpen(h, key)} onOpenChange={(o) => rememberHowToOpen(h, key, o)}>
            <CuesList cues={info.cues} className="gap-1.5" /></Disclosure>
        </CardFrame></>}
    {draft.exercise && restOfWorkout}
    <div className="flex flex-wrap items-center justify-between gap-2">
      {draft.exercise ? <Button variant="secondary" {...held} onClick={() => go("")}>Switch or add exercise</Button> : <span />}
      <DiscardButton controls={controls} /></div>
    {controls.sheets}
  </div>;
}
