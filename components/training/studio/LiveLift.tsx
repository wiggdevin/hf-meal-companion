"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import { loadStore } from "@/lib/store";
import { readActiveProgram } from "@/lib/training/active-program";
import { readEasierSession, keepEasierSession, readPlanDate, keepSetDraft, readHowToOpen, readSetDraft, readTrainingPrefs, rememberHowToOpen, rememberNoSides, rememberTrainingPrefs,
  type EasierSession, type IntervalTimerState, type SetDraft } from "@/lib/training/device-prefs";
import { easierDraft, easierGuide, extendRest, extraRest, type RestChange } from "@/lib/training/fatigue";
import { lengthText, sideText } from "@/lib/training/figures";
import { guideSummary } from "@/lib/training/guide-text";
import { guideForExercise } from "@/lib/training/imported-guide";
import { isOneSided, movementGuideFor } from "@/lib/training/movement-guide";
import { MAX_EFFORT, plannedSetsDone, repRange } from "@/lib/training/progression";
import { liveCue, liveGuide, targetFor, type RecoveryLimit, type RoutineCue } from "@/lib/training/routine-day";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { guideOf } from "@/lib/training/session-guide";
import { exerciseKey, liveSets, refuseChanged, refuseUnlessActive, SET_FIGURES, setCount, setNumber, sideCounts, TrainingRefused } from "@/lib/training/shared";
import { allowTone, playTone, toneState } from "@/lib/training/tone";
import CoachOnStage from "../coach/CoachOnStage";
import IntervalTimer from "../IntervalTimer";
import { afterSet, BUSY, checkDraft, draftOf, draftUnit, isFirstSide, nextDraft, nextSetNumber, priorDraft, SetRow, setsByExercise } from "../sets";
import { focusAfter } from "../place";
import type { Refusal, TimedOp } from "../store";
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
export default function LiveLift({ store: base, session, planned, limit, cue = null, planDate = null, onFinished, onDiscarded }: LiveProps & { planned?: boolean; limit?: RecoveryLimit; cue?: RoutineCue | null; /** The date of the program it counts for. */ planDate?: string | null }) {
  const { h } = base;
  const printed = guideOf(h, session, planDate)?.week;
  const advice = liveCue(cue, session, readPlanDate(h, session.id) ?? planDate);
  const original = liveGuide(printed, advice, limit);
  const [backup, setBackup] = useState(() => readEasierSession(h,session.id));
  const easier = !!backup;
  const [regularRest, setRest] = useState(() => readTrainingPrefs(h).restSeconds ?? (original?.mode === "lift" ? original.restSeconds : 90));
  const rest = easier ? extraRest(regularRest) : regularRest;
  const day = easier ? easierGuide(original, rest) : original;
  const timed = day?.mode === "interval";
  const [draft, setDraft] = useState<SetDraft>(() => {
    const saved = readSetDraft(h, session.id); if (saved) return saved;
    const sets = liveSets(session);
    const first = (sets.find((s) => seeded(session, s)) ?? sets.at(-1))?.exercise ?? "";
    const base = nextDraft(h, session, first, draftUnit(session, readTrainingPrefs(h), loadStore().settings.weightUnit), timed);
    const range = repRange(guideForExercise(day, base.exercise));
    const hasDone = sets.some((s) => s.done && exerciseKey(s.exercise) === exerciseKey(base.exercise));
    return !hasDone && base.exercise && !base.reps && range ? { ...base, reps: String(range.low) } : base; });
  const guide = guideForExercise(day, draft.exercise);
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
  const target = targetFor(advice, draft.exercise);
  const hold = guide?.mode === "lift" && guide.targetUnit === "seconds" ? guide.targets?.find((g) => exerciseKey(g.name) === key) : null;
  const rangeText = target && (target.goal.low === target.goal.high ? target.goal.low : `${target.goal.low}–${target.goal.high}`);
  const mismatch = target?.plan.unit && (draft.unit !== target.plan.unit || draft.kind !== "weight");
  const hard = liveSets(session).some((x) => x.done && x.rpe !== null && x.rpe > MAX_EFFORT);
  const others = groups.filter((g) => g !== current);
  const change = (next: SetDraft) => { newest.current = next; setDraft(next); keepSetDraft(h, session.id, next); };
  const go = (ex: string) => {
    if (storing.current === CONSOLE) return;
    went.current = true; setRefusal(null); const next = nextDraft(h, session, ex, draft.unit, timed);
    const range = repRange(guideForExercise(day, ex));
    const fresh = !groups.some((g) => exerciseKey(g.name) === exerciseKey(ex) && g.sets.some((s) => s.done));
    change(easier ? easierDraft(next, day) : ex && fresh && !next.reps && range ? { ...next, reps: String(range.low) } : next);
  };
  /** Completes a set and starts the rest, or none between two sides: the rest from before is over then too. `then` says which. */
  const then = useRef("");
  const completion = (s: TrainingSession, set: Pick<TrainingSet, "exercise" | "side">, setId: string, baseRev: number): TimedOp[] => {
    if (isFirstSide(s, set)) {
      then.current = ` Now the ${set.side === "left" ? "right" : "left"} side.`;
      return [{ type: "set_complete", setId, baseRev }, ...(s.rest ? [{ type: "rest_clear" as const }] : [])];
    }
    then.current = rest > 0 ? ` Rest started, ${lengthText(rest * 1000)}.` : "";
    return [{ type: "set_complete", setId, baseRev, ...(rest > 0 ? { restSeconds: rest } : {}) }];
  };
  /** One set at a time, whichever button it came from: no tap is made against a set that may yet fail, and no success clears another's error. */
  const storeSet = async (what: string, build: Parameters<typeof store.change>[1]) => {
    storing.current = what; setSaving(what); setRefusal(null); setSaid(""); // Emptied first, or the same words would not be read out twice.
    try { const failed = await store.change(session.id, build); setRefusal(failed); return failed; }
    finally { storing.current = null; setSaving(null); }
  };
  const adjust = async () => {
    if (paused || storing.current || advice?.mode === "rest") return;
    const completed = liveSets(session).filter(x => x.done).length;
    let timer: RestChange | null = null;
    if (session.rest && (!easier || backup?.timer)) {
      const failed = await storeSet(CONSOLE, (s, now) => {
        refuseUnlessActive(s);
        if (!s.rest || s.rest.endsAt !== session.rest?.endsAt) return [];
        if (backup && (backup.timer?.extended !== s.rest.endsAt || backup.completed !== liveSets(s).filter(x => x.done).length)) return [];
        timer = easier ? null : extendRest(s, now);
        const end = easier ? backup?.timer?.original : timer?.extended;
        if (!end) return [];
        const seconds = Math.ceil((Date.parse(end)-now.getTime())/1000);
        return seconds > 0 ? [{ type: "rest_start", seconds }] : [{ type: "rest_clear" }];
      });
      if (failed) return;
    }
    let choice: EasierSession | null = null;
    const current = newest.current;
    if (backup) {
      if (backup.completed === completed && current.exercise === backup.exercise && current.side === backup.side && current.reps === backup.after)
        change({ ...current, reps: backup.before });
    } else {
      const after = easierDraft(current, easierGuide(original, extraRest(regularRest)));
      choice = { exercise:current.exercise, side:current.side, before:current.reps, after:after.reps, completed, timer };
      change(after);
    }
    keepEasierSession(h, session.id, choice);
    setBackup(choice);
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
        return done ? [upd, ...completion(s, draft, setId, seed.rev + 1)] : [upd];
      }
      number = nextSetNumber(s, draft);
      const add = { type: "set_add" as const, setId, exercise: draft.exercise, fields: figures };
      return done ? [add, ...completion(s, draft, setId, 1)] : [add]; });
    // A set that was not stored comes back as it was typed, whatever was typed over it since.
    if (failed) { lastTap.current = null; if (newest.current !== draft) change(draft); return; }
    if (draft.load !== "") rememberTrainingPrefs(h, { loadUnit: draft.unit });
    // Figures typed meanwhile are for the next set, so for the other side where there is one. A side picked meanwhile stays.
    const typed = newest.current;
    if (typed === draft) change(afterSet(draft)); else if (typed.side === draft.side) change({ ...typed, side: afterSet(draft).side });
    setSaid(`${spoken(draft, number)} ${done ? `recorded.${then.current}` : "added."}`);
  };
  const complete = async (set: TrainingSet, pressed: Element) => {
    if (storing.current !== null) return;
    let made = false; goneFrom.current = pressed;
    const failed = await storeSet(set.id, (s) => {
      const now = s.sets.find((x) => x.id === set.id);
      made = !now?.done; if (made) { refuseUnlessActive(s); refuseChanged(set, now, SET_FIGURES); }
      return made ? completion(s, set, set.id, set.rev) : []; });
    if (!failed && made) setSaid(`Set recorded: ${spoken(set, setNumber(session, set.id))}.${then.current}`);
  };
  const rows = (sets: TrainingSet[]) => <ol className={LIST_CLS}>{sets.map((s) => (
    <SetRow key={s.id} store={store} session={session} set={s} live readOnly={paused} busy={saving !== null} onRemoved={goOn}
      onComplete={paused ? undefined : (x, pressed) => { void complete(x, pressed); }} />))}</ol>;
  // With a plan, a movement is finished when its planned sets are (on both sides, when sides are used); without one, any set counts,
  // or a set for each side where the library has it one side at a time.
  const countFor = (name: string) => {
    const target = guideForExercise(day, name);
    return target?.mode === "lift" ? target.sets : null;
  };
  const finished = (g: { name: string; sets: TrainingSet[] }) => {
    const planned = countFor(g.name);
    const done = g.sets.filter((s) => s.done); return planned === null && !isOneSided(g.name) ? done.length > 0 : plannedSetsDone(done, planned ?? 1);
  };
  /** "2 sets done of 3, right side to do": a set that has one of its sides only is not counted yet. */
  const doneText = (g: { name: string; sets: TrainingSet[] }) => {
    const planned = countFor(g.name);
    const done = g.sets.filter((s) => s.done), { left, right } = sideCounts(done), open = isOneSided(g.name) ? Math.abs(left - right) : 0;
    const full = setCount(done) - open;
    return [(full > 0 || open === 0) && `${plural(full, "set")} done${planned !== null && full < planned ? ` of ${planned}` : ""}`,
      open > 0 && `${left > right ? "right" : "left"} side to do`].filter(Boolean).join(", ");
  };
  const steps = groups.map((g) => ({ name: g.name, state: g === current ? ("active" as const)
    : finished(g) ? ("done" as const) : ("idle" as const) }));
  // The planned sets are done: offer the next movement first (one not begun, then one left part way), one more set second.
  const past = guide?.mode === "lift" && current !== undefined && finished(current);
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
      const planned = countFor(g.name);
      const done = g.sets.filter((s) => s.done).length;
      const waiting = g.sets.every((s) => seeded(session, s) && !addedByUser.has(s.id));
      const verb = done === 0 ? "Start" : finished(g) ? "Open" : "Continue";
      return <li key={exerciseKey(g.name)} className="flex flex-col py-2">
        <div className="flex items-center gap-3">
          <span className="train-breakdown-thumb"><MovementArt exercise={g.name} size="md" decorative /></span>
          <div className="flex min-w-0 flex-1 flex-col"><strong className="break-words text-body font-semibold text-charcoal">{g.name}</strong>
            <span className="text-caption text-muted first-letter:uppercase">{done > 0 ? doneText(g)
              : planned !== null ? `${plural(planned, "set")} to do` : "Not started"}</span></div>
          <Button variant="ghost" aria-label={`${verb} ${g.name}`} {...held} onClick={() => go(g.name)}>{verb}</Button></div>
        {!waiting && (done === g.sets.length && finished(g)
          ? <Disclosure variant="row" size="sm" title={plural(setCount(g.sets), "set")}>{rows(g.sets)}</Disclosure> : rows(g.sets))}</li>;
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
        <MovementStage exercise={draft.exercise} setNumber={num} side={draft.side} guide={guide} steps={steps} past={past}
          resting={session.rest !== null}>
          {restPanel}
          <CoachOnStage h={h} exercise={draft.exercise} resting={session.rest !== null} onAway={goOn} /></MovementStage>
        {guide?.mode === "interval" && guide.workSeconds < 600 && <IntervalTimer key={key} h={h} sessionId={session.id}
          workSeconds={guide.workSeconds} restSeconds={guide.restSeconds} totalRounds={guide.rounds} holdOnly={guide.holdOnly} onState={setPhase} sound={soundButton} />}
        {hold && !past && <IntervalTimer key={`${key}-${num}`} h={h} sessionId={`${session.id}:${key}:${num}`}
          workSeconds={hold.low} restSeconds={0} totalRounds={1} holdOnly onState={setPhase} sound={soundButton} />}
        <CardFrame as="section" aria-label={draft.exercise}>
          {!paused && advice?.mode !== "rest" && (hard || easier || day) && <div className="flex flex-col gap-1">
            {hard && !easier && <p role="status" className="m-0 text-caption">That set felt hard. Take a break or finish here. Skip increases.</p>}
            {easier && <p role="status" className="m-0 text-caption">Lighter targets for this session. Rest {rest} seconds between sets.</p>}
            {session.rest && guide && (easier || hard) && <p className="m-0 text-caption">{guideSummary(guide)}</p>}
            <Button variant="secondary" size="sm" {...held} onClick={() => void adjust()}>
              {easier ? "Undo lighter session" : "Make remaining sets easier"}
            </Button>
          </div>}
          {target && !hard && !easier && num <= target.plan.count && <div className="text-caption text-graphite" role="status">
            {mismatch ?
              `Your earlier sets used ${target.plan.unit}. Choose Weight and ${target.plan.unit} below to see a comparable target.` : <>
              <strong className="text-charcoal">{`Set ${num} of ${target.plan.count} · ${target.plan.load ? target.plan.load + " · " : ""}${target.plan.reps[num - 1] ?? rangeText} ${target.goal.unit}`}</strong>
              <p className="m-0">{target.plan.reason}</p>
            </>}
          </div>}
          {past && nextUp && <Button variant="primary" size="lg" block {...held} onClick={() => go(nextUp)}>
            <span className="truncate">{`Next up: ${nextUp}`}</span></Button>}
          {past && !nextUp && <Button variant="primary" size="lg" block onClick={() => controls.ask("finish")}>That&apos;s the workout. Finish</Button>}
          {paused ? <div ref={fields} tabIndex={-1} className="text-caption text-graphite outline-none">Resume the lift to record the next set.</div>
            : <SetConsole hold={!!hold} ref={fields} draft={draft} number={num} rest={rest} past={past} saving={saving !== null}
              onChange={(next) => {
                if (!timed && isOneSided(draft.exercise) && !next.side !== !draft.side) rememberNoSides(h, key, !next.side); change(next); }}
              onStale={() => { setSaid(""); setRefusal({ code: "stale", message: "The set changed. Nothing was logged. Check the side and number, then try again." }); }}
              onAdd={(done, tapped) => { void addSet(done, tapped); }}
              onRest={(s) => { setRest(s); rememberTrainingPrefs(h, { restSeconds: s }); }} extra={easier} />}
          {refusal && <AlertLine text={refusal.message} />}
          {current && (!pending || paused) && rows(current.sets)}
          {/* A planned session has one progression rule, including while its recovery check is pending. */}
          {(!planned || !cue) && !advice && !easier && !hard && !hold && <LastTime historyOnly={!!planned || limit !== undefined} key={draft.exercise} h={h} exercise={draft.exercise} sessionId={session.id} tz={session.tz} unit={draft.unit} guide={guide}
            onUse={(p) => change(priorDraft(p, draft, num))}
            onStepUp={(n) => change({ ...draftOf({ ...n, exercise: draft.exercise, side: draft.side, rpe: null, bodyweight: n.bodyweight ?? false }, draft.unit), rpe: draft.rpe })} />}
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
