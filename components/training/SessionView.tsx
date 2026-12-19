"use client";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import {
  keepSetDraft, readSetDraft, readTrainingPrefs, rememberTrainingPrefs, type DistanceUnit, type SetDraft,
} from "@/lib/training/device-prefs";
import {
  clockText, dayText, fromMetres, kindText, lengthText, setText, sideText, timeInput, timeText, titleText,
} from "@/lib/training/figures";
import { blockedMessage } from "@/lib/training/messages";
import { pastInstantAt } from "@/lib/training/past-instant";
import { readPriorPerformance } from "@/lib/training/prior-client";
import { routineNameForDay } from "@/lib/training/program-builder";
import { readActiveProgram } from "@/lib/training/program-client";
import type { DayGuide } from "@/lib/training/program-library";
import type { PriorPerformance, SessionDetails, TrainingSession, TrainingSet } from "@/lib/training/schema";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import {
  activeMs, exerciseKey, liveSets, MAX_SESSION_MINUTES, refuseChanged, restRemainingMs, SET_FIGURES,
} from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";
import LivePlayer from "./LivePlayer";
import SessionReview from "./SessionReview";
import {
  afterSet, checkDraft, ChipGroup, DistanceField, draftOf, draftUnit, EffortField, nextDraft, nextSetNumber,
  parseDistance, parseEffort, priorFigures, SetFigures, SetKind, SetRow, setsByExercise,
} from "./sets";
import { isLive, type Refusal, type TrainingStore } from "./store";
import { AlertLine, Aside, BtnRow, LIST_CLS, preferredDistance, Stack, TimerRing } from "./ui";
import { useCountdown, useElapsed } from "./useClock";

type PriorState = { state: "loading" } | { state: "failed" } | { state: "read"; prior: PriorPerformance | null };
type Typed = { text: string; baseRev: number; before: string; beforeUnit: DistanceUnit };
const RESTS = [0, 60, 90, 120, 180];
const restLeftSec = (s: Pick<TrainingSession, "rest">, now: Date) => Math.ceil(restRemainingMs(s, now) / 1000);
const seeded = (session: TrainingSession, set: TrainingSet) =>
  session.details.title !== null && set.addedAt === session.startedAt && set.rev === 1
  && !set.done && set.side === null && set.group === null && set.suggestion === null
  && set.load === null && set.unit === null && set.reps === null && set.rpe === null;
const guideReps = (g: DayGuide | undefined) => (g?.mode === "lift" ? (/^(\d+)/.exec(g.reps.trim())?.[1] ?? "") : "");
function finishText(s: TrainingSession): string {
  if (s.kind !== "lift") return `You can correct the ${kindText(s.kind).toLowerCase()} afterwards, but not continue it.`;
  const sets = liveSets(s); const done = sets.filter((x) => x.done).length; const open = sets.length - done;
  return `${done} ${done === 1 ? "set is" : "sets are"} done${open > 0 ? `, and ${open} not done` : ""}. `
    + "You can correct the lift afterwards, but not continue it.";
}
/** One session: live lift/run/ride, or finished/closed review. */
export default function SessionView({ store, held, onFinished, onDiscarded, onClose }: {
  store: TrainingStore; held: LocalTrainingSession; onFinished: () => void; onDiscarded: () => void; onClose: () => void;
}) {
  const { session, blocked } = held;
  const closed = blocked !== null && blockedMessage(blocked).way === "remove";
  if (!isLive(session) || closed) return <SessionReview store={store} session={held.recorded} conflicts={held.conflicts}
    readOnly={closed} synced={held.sync === "synced"} onClose={isLive(session) ? undefined : onClose} />;
  return session.kind === "lift" ? <LiveLift store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />
    : <LiveRun store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />;
}
function LiveRun({ store, session, onFinished, onDiscarded }: {
  store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void;
}) {
  const [unit, setUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [typed, setTyped] = useState<Typed | null>(null);
  const [typedEffort, setTypedEffort] = useState<{ text: string; baseRev: number } | null>(null);
  const [said, setSaid] = useState("");
  const { distanceM, rpe } = session.details;
  const text = typed?.text ?? (distanceM === null ? "" : fromMetres(distanceM, unit));
  const distance = parseDistance(text, unit);
  const storedEffort = rpe === null ? "" : String(rpe);
  const effortText = typedEffort?.text ?? storedEffort;
  const effort = parseEffort(effortText);
  const edit = (next: string) => {
    const before = typed?.before ?? text; const beforeUnit = typed?.beforeUnit ?? unit;
    setTyped(next === before && unit === beforeUnit ? null : { text: next, before, beforeUnit, baseRev: typed?.baseRev ?? session.detailsRev });
  };
  const given = !typed && !typedEffort ? undefined : {
    details: { ...(typed && { distanceM: distance.value }), ...(typedEffort && { rpe: effort.value }) },
    baseRev: Math.min(typed?.baseRev ?? Infinity, typedEffort?.baseRev ?? Infinity),
  };
  return <><p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded}
      finishDisabled={!distance.valid || !effort.valid} given={given}>
      <DistanceField id="live-distance" text={text} unit={unit} valid={distance.valid} onText={edit}
        onUnit={(n) => { setUnit(n); rememberTrainingPrefs(store.h, { distanceUnit: n }); }} />
      {session.kind === "ride" && <EffortField id="live-effort" text={effortText}
        onText={(n) => setTypedEffort(n === storedEffort ? null : { text: n, baseRev: typedEffort?.baseRev ?? session.detailsRev })} />}
    </SessionHeader></>;
}
function SessionHeader({ store, session, given, finishDisabled = false, onSaid, onFinished, onDiscarded, children }: {
  store: TrainingStore; session: TrainingSession; given?: { details: Partial<SessionDetails>; baseRev: number };
  finishDisabled?: boolean; onSaid: (t: string) => void; onFinished: () => void; onDiscarded: () => void; children?: ReactNode;
}) {
  const [asking, setAsking] = useState<"finish" | "discard" | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const paused = session.status === "paused";
  const seconds = useElapsed((now) => Math.floor(activeMs(session, now) / 1000), paused);
  const noun = kindText(session.kind).toLowerCase();
  const pause = async () => {
    const failed = await store.change(session.id, () => [{ type: paused ? "resume" : "pause" }]);
    setRefusal(failed); if (!failed) onSaid(paused ? "Resumed." : "Paused.");
  };
  const endSession = async (op: "finish" | "discard", at?: string) => {
    setAsking(null); if (op === "finish" && finishDisabled) return;
    const failed = await store.end(session.id, op === "finish"
      ? { type: "finish", ...(at ? { at, endGiven: true } : {}), ...given } : { type: "discard" });
    setRefusal(failed); if (!failed) (op === "finish" ? onFinished : onDiscarded)();
  };
  return <>
    <CardFrame as="section" tone="ink" title={titleText({ kind: session.kind, title: session.details.title })}
      meta={`${paused ? "Paused" : "In progress"}. Started ${dayText(session.startedAt, session.tz)}, ${timeText(session.startedAt, session.tz)}`}>
      <div className="flex items-baseline gap-2">
        <p role="timer" className="numeral m-0 text-numeral-lg">{clockText(seconds)}</p>
        <span className="text-caption text-muted">{paused ? "active time, paused" : "active time"}</span></div>
      {children}{refusal && <p role="alert" className="m-0 text-caption">{refusal.message}</p>}
      {seconds > MAX_SESSION_MINUTES * 60
        ? <EndTime session={session} disabled={finishDisabled} onEnd={(at) => { void endSession("finish", at); }} />
        : <BtnRow>
          <Button variant={paused ? "primary" : "secondary"} onClick={() => { void pause(); }}>{paused ? "Resume" : "Pause"}</Button>
          <Button variant="secondary" disabled={finishDisabled} onClick={() => setAsking("finish")}>{`Finish ${noun}`}</Button>
        </BtnRow>}
      <div><Button variant="ghost" onClick={() => setAsking("discard")}>{`Discard ${noun}`}</Button></div></CardFrame>
    <AnimatePresence>
      {asking === "finish" && <ConfirmSheet key="finish" title={`Finish this ${noun}?`} confirmLabel="Finish" cancelLabel="Keep going"
        onConfirm={() => { void endSession("finish"); }} onCancel={() => setAsking(null)}>{finishText(session)}</ConfirmSheet>}
      {asking === "discard" && <ConfirmSheet key="discard" title={`Discard this ${noun}?`} confirmLabel="Discard" destructive
        cancelLabel="Keep it" onConfirm={() => { void endSession("discard"); }} onCancel={() => setAsking(null)}>
        Nothing of it is kept as a workout. This can&apos;t be undone.</ConfirmSheet>}</AnimatePresence>
  </>;
}
function EndTime({ session, disabled, onEnd }: { session: TrainingSession; disabled: boolean; onEnd: (at: string) => void }) {
  const last = liveSets(session).findLast((s) => s.doneAt !== null)?.doneAt ?? session.startedAt;
  const [day, setDay] = useState(() => dateInZone(new Date(last), session.tz) ?? "");
  const [time, setTime] = useState(() => timeInput(new Date(last), session.tz));
  const end = day && time ? pastInstantAt(day, time, session.tz, new Date()) : null;
  return <Stack>
    <p className="m-0 text-caption">This has been open for more than a day. Enter when it really ended.</p>
    <BtnRow>
      <Field id="end-day" label="Day it ended" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <Field id="end-time" label="Time it ended" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></BtnRow>
    <div><Button variant="primary" disabled={disabled || !end}
      onClick={() => { if (end) onEnd(end.toISOString()); }}>Finish at this time</Button></div>
  </Stack>;
}
function LiveLift({ store, session, onFinished, onDiscarded }: {
  store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void;
}) {
  const { h } = store;
  const matchedGuide = (() => {
    const title = session.details.title?.trim();
    const prog = title ? readActiveProgram(h) : null;
    return prog?.days.find((d) => d.name === title || routineNameForDay(prog.name, d.name) === title)?.guide;
  })();
  const [draft, setDraft] = useState<SetDraft>(() => {
    const saved = readSetDraft(h, session.id); if (saved) return saved;
    const sets = liveSets(session);
    const first = (sets.find((s) => seeded(session, s)) ?? sets.at(-1))?.exercise ?? "";
    const base = nextDraft(session, first, draftUnit(session, readTrainingPrefs(h), loadStore().settings.weightUnit));
    const hasDone = sets.some((s) => s.done && exerciseKey(s.exercise) === exerciseKey(base.exercise));
    const prefill = !hasDone && base.exercise && !base.reps ? guideReps(matchedGuide) : "";
    return prefill ? { ...base, reps: prefill } : base; });
  const [rest, setRest] = useState(() => readTrainingPrefs(h).restSeconds ?? (matchedGuide?.mode === "lift" ? matchedGuide.restSeconds : 90));
  const [said, setSaid] = useState("");
  const [refusal, setRefusal] = useState<Refusal>(null);
  const newest = useRef(draft);
  const lastTap = useRef<number | null>(null);
  const completing = useRef(new Set<string>());
  const [addedByUser, setAddedByUser] = useState<ReadonlySet<string>>(() => new Set());
  const fields = useRef<HTMLDivElement>(null);
  const went = useRef(false);
  useEffect(() => {
    if (went.current) (fields.current?.querySelector("#exercise-name") as HTMLElement | null ?? fields.current)?.focus();
    went.current = false;
  }, [draft.exercise]);
  const paused = session.status === "paused";
  const groups = setsByExercise(session);
  const current = groups.find((g) => exerciseKey(g.name) === exerciseKey(draft.exercise));
  const pending = current?.sets.length === 1 && !addedByUser.has(current.sets[0].id) && seeded(session, current.sets[0])
    ? current.sets[0] : null;
  const num = pending ? 1 : nextSetNumber(session, draft);
  const others = groups.filter((g) => g !== current);
  const change = (next: SetDraft) => { newest.current = next; setDraft(next); keepSetDraft(h, session.id, next); };
  const go = (ex: string) => { went.current = true; setRefusal(null); change(nextDraft(session, ex, draft.unit)); };
  const restText = () => (rest > 0 ? ` Rest started, ${lengthText(rest * 1000)}.` : "");
  const restOpt = () => (rest > 0 ? { restSeconds: rest } : {});
  const addSet = async (done: boolean, tapped: number) => {
    const { figures, valid } = checkDraft(draft);
    const delta = tapped - (lastTap.current ?? -Infinity);
    if (!valid || (delta >= 0 && delta < 1000)) return;
    lastTap.current = tapped;
    const setId = pending?.id ?? crypto.randomUUID();
    if (!pending) setAddedByUser((prev) => new Set(prev).add(setId));
    let number = 0;
    const failed = await store.change(session.id, (s) => {
      if (pending) {
        number = 1; const upd = { type: "set_update" as const, setId, baseRev: pending.rev, patch: figures };
        return done ? [upd, { type: "set_complete", setId, baseRev: pending.rev + 1, ...restOpt() }] : [upd];
      }
      number = nextSetNumber(s, draft);
      const add = { type: "set_add" as const, setId, exercise: draft.exercise, fields: figures };
      return done ? [add, { type: "set_complete", setId, baseRev: 1, ...restOpt() }] : [add]; });
    setRefusal(failed);
    if (failed) { if (lastTap.current === tapped) lastTap.current = null; return; }
    if (draft.load !== "") rememberTrainingPrefs(h, { loadUnit: draft.unit });
    if (newest.current === draft) change(afterSet(draft));
    setSaid(done ? `Set ${number} recorded.${restText()}` : `Set ${number} added.`);
  };
  const complete = async (set: TrainingSet) => {
    if (completing.current.has(set.id)) return;
    completing.current.add(set.id); let made = false;
    const failed = await store.change(session.id, (s) => {
      const now = s.sets.find((x) => x.id === set.id);
      made = !now?.done; if (made) refuseChanged(set, now, SET_FIGURES);
      return made ? [{ type: "set_complete", setId: set.id, baseRev: set.rev, ...restOpt() }] : []; });
    completing.current.delete(set.id); setRefusal(failed); if (!failed && made) setSaid(`Set recorded.${restText()}`);
  };
  const rows = (sets: TrainingSet[]) => <ol className={LIST_CLS}>{sets.map((s) => (
    <SetRow key={s.id} store={store} session={session} set={s} onComplete={(x) => { void complete(x); }} />))}</ol>;
  const steps = groups.map((g) => ({ name: g.name,
    state: exerciseKey(g.name) === exerciseKey(draft.exercise) ? ("active" as const)
      : g.sets.some((s) => s.done) ? ("done" as const) : ("idle" as const) }));
  const upNext = others.find((g) => g.sets.every((s) => !s.done))?.name ?? others[0]?.name ?? null;
  return <>
    <p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded} />
    <RestTimer store={store} session={session} />
    {draft.exercise && <LivePlayer h={h} sessionId={session.id} exercise={draft.exercise} setNumber={num}
      guide={matchedGuide} steps={steps} upNext={upNext} onSelectUpNext={go} />}
    {!draft.exercise ? <><ExerciseForm ref={fields} first={groups.length === 0} onChoose={go} />
      {refusal && <AlertLine text={refusal.message} />}</>
      : <CardFrame as="section" title={draft.exercise} aside={<Button variant="ghost" onClick={() => go("")}>Next exercise</Button>}>
        <LastTime key={draft.exercise} h={h} exercise={draft.exercise} sessionId={session.id} tz={session.tz}
          onUse={(p) => change({ ...draftOf({ ...priorFigures(p, draft.side, num), exercise: draft.exercise }, draft.unit), rpe: "" })} />
        {current && (!pending || paused) && rows(current.sets)}
        {paused ? <p className="m-0 text-caption text-graphite">Resume the lift to record the next set.</p>
          : <NextSet ref={fields} draft={draft} number={num} rest={rest} onChange={change} onAdd={addSet}
            onRest={(s) => { setRest(s); rememberTrainingPrefs(h, { restSeconds: s }); }} />}
        {refusal && <AlertLine text={refusal.message} />}
      </CardFrame>}
    {others.map((g) => <CardFrame key={exerciseKey(g.name)} as="section" title={g.name} size="sm"
      aside={<Button variant="ghost" aria-label={`Go on with ${g.name}`} onClick={() => go(g.name)}>Go on</Button>}>
      {rows(g.sets)}</CardFrame>)}
  </>;
}
function NextSet({ ref, draft, number, rest, onChange, onAdd, onRest }: {
  ref: Ref<HTMLDivElement>; draft: SetDraft; number: number; rest: number;
  onChange: (n: SetDraft) => void; onAdd: (done: boolean, tapped: number) => void; onRest: (s: number) => void;
}) {
  const { errors, valid } = checkDraft(draft);
  const name = [`set ${number}`, sideText(draft.side)].filter(Boolean).join(", ");
  return <div ref={ref} tabIndex={-1} role="group" aria-label={`Next: ${name}`} className="flex flex-col gap-3 outline-none">
    <p className="m-0 text-caption font-semibold text-charcoal first-letter:uppercase">{name}</p>
    <SetFigures draft={draft} errors={errors} onChange={onChange} />
    <Button variant="primary" size="lg" block disabled={!valid} onClick={(e) => onAdd(true, e.timeStamp)}>{`Complete ${name}`}</Button>
    <Button variant="tertiary" block disabled={!valid} onClick={(e) => onAdd(false, e.timeStamp)}>Add it for later</Button>
    <Disclosure variant="row" size="sm" title="Bodyweight, sides and rest" divider>
      <div className="flex flex-col gap-3 pb-2"><SetKind draft={draft} onChange={onChange} />
        <ChipGroup label="Rest after each set">{RESTS.map((s) => (
          <Chip key={s} selected={rest === s} onClick={() => onRest(s)}>{s === 0 ? "Off" : clockText(s)}</Chip>))}</ChipGroup></div>
    </Disclosure>
  </div>;
}
function ExerciseForm({ ref, first, onChoose }: { ref: Ref<HTMLDivElement>; first: boolean; onChoose: (ex: string) => void }) {
  const [name, setName] = useState("");
  const submit = (e: FormEvent) => { e.preventDefault(); if (name.trim()) onChoose(name.trim()); };
  return <div ref={ref}><CardFrame as="section" title={first ? "First exercise" : "Next exercise"}>
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Field id="exercise-name" label="Exercise" hint="Use the same name each time, so you see what you did last time."
        value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      <Button variant="primary" type="submit" disabled={!name.trim()}>Use this exercise</Button></form>
  </CardFrame></div>;
}
function RestTimer({ store, session }: { store: TrainingStore; session: TrainingSession }) {
  const key = session.rest ? `${session.rest.endsAt}:${session.rest.seconds}` : "";
  const left = useCountdown((now) => (session.rest ? Date.parse(session.rest.endsAt) - now.getTime() : 0),
    key, session.rest ? session.rest.seconds * 1000 : 0);
  const over = session.rest !== null && left === 0;
  const progress = session.rest && session.rest.seconds > 0 ? Math.max(0, Math.min(1, left / session.rest.seconds)) : 0;
  const [refusal, setRefusal] = useState<Refusal>(null);
  const add = async () => setRefusal(await store.change(session.id, (s, now) => {
    const base = s.rest?.endsAt === session.rest?.endsAt ? Math.min(restLeftSec(s, now), left) : restLeftSec(s, now);
    return [{ type: "rest_start", seconds: Math.min(3600, Math.max(0, base) + 30) }];
  }));
  const skip = async () => setRefusal(await store.change(session.id, (s) => (s.rest ? [{ type: "rest_clear" }] : [])));
  return <><p role="status" className="sr-only">{over ? "Rest is over." : ""}</p>
    {session.rest && <CardFrame size="sm" tone="ink">
      <div className="train-rest-ring-row">
        <TimerRing progress={progress}>
          <span className="text-tiny text-muted">{over ? "Rest is over" : "Rest left"}</span>
          <p role="timer" aria-label="Rest left" className="numeral m-0 text-numeral-md">{clockText(left)}</p></TimerRing>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Button variant="secondary" aria-label="+30 s, add 30 seconds of rest" onClick={() => { void add(); }}>+30 s</Button>
          <Button variant="secondary" onClick={() => { void skip(); }}>{over ? "Hide" : "Skip rest"}</Button></div></div>
      {refusal && <p role="alert" className="m-0 text-caption">{refusal.message}</p>}
    </CardFrame>}</>;
}
function LastTime({ h, exercise, sessionId, tz, onUse }: {
  h: AccountHandle; exercise: string; sessionId: string; tz: string; onUse: (prior: PriorPerformance) => void;
}) {
  const [answer, setAnswer] = useState<PriorState>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let wanted = true;
    readPriorPerformance(h, exercise, sessionId).then(
      (prior) => { if (wanted && isCurrent(h)) setAnswer({ state: "read", prior }); },
      () => { if (wanted && isCurrent(h)) setAnswer({ state: "failed" }); });
    return () => { wanted = false; };
  }, [h, exercise, sessionId, attempt]);
  useEffect(() => {
    const again = () => setAttempt((n) => n + 1);
    window.addEventListener("online", again); return () => window.removeEventListener("online", again);
  }, []);
  if (answer.state === "loading") return <Aside>Looking up last time…</Aside>;
  if (answer.state === "failed") return <Aside>Last time can&apos;t be shown without a connection. You can record sets as usual.</Aside>;
  if (!answer.prior) return <Aside>No earlier record of this exercise.</Aside>;
  const { prior } = answer;
  return <section aria-label="Last time" className="flex flex-col gap-1">
    <p className="m-0 text-caption font-semibold text-charcoal">{`Last time, ${dayText(prior.startedAt, tz)}`}</p>
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-caption text-graphite">
      {prior.sets.map((s, i) => <li key={i} className="first-letter:uppercase">{[sideText(s.side), setText(s)].filter(Boolean).join(": ")}</li>)}
    </ul>
    <div><Button variant="ghost" onClick={() => onUse(prior)}>Use these figures</Button></div>
  </section>;
}
