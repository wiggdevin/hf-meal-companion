"use client";

import { useEffect, useRef, useState, type FormEvent, type Ref } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import { loadStore } from "@/lib/store";
import { keepSetDraft, readSetDraft, readTrainingPrefs, rememberTrainingPrefs, type SetDraft } from "@/lib/training/device-prefs";
import { clockText, lengthText, sideText } from "@/lib/training/figures";
import { routineNameForDay } from "@/lib/training/program-builder";
import { readActiveProgram } from "@/lib/training/program-client";
import type { DayGuide } from "@/lib/training/program-library";
import type { TrainingSession, TrainingSet } from "@/lib/training/schema";
import { exerciseKey, liveSets, refuseChanged, SET_FIGURES } from "@/lib/training/shared";
import LastTime from "./LastTime";
import LivePlayer from "./LivePlayer";
import RestTimer from "./RestTimer";
import SessionHeader from "./SessionHeader";
import { afterSet, checkDraft, draftOf, draftUnit, nextDraft, nextSetNumber, priorFigures, setsByExercise } from "./set-draft";
import { ChipGroup, SetFigures, SetKind } from "./SetFields";
import SetRow from "./SetRow";
import type { Refusal, TrainingStore } from "./store";

const RESTS = [0, 60, 90, 120, 180];
const DEFAULT_REST = 90;
/** Two taps this close are one finger bouncing: nobody does two sets in a second. */
const DOUBLE_TAP_MS = 1000;

type Props = { store: TrainingStore; session: TrainingSession; onFinished: () => void; onDiscarded: () => void };

/** Routines seed untouched blank sets at the start alongside the routine's title. Never repurpose a set someone entered later. */
function seeded(session: TrainingSession, set: TrainingSet) {
  return session.details.title !== null && set.addedAt === session.startedAt && set.rev === 1
    && !set.done && set.side === null && set.group === null && set.suggestion === null
    && set.load === null && set.unit === null && set.reps === null && set.rpe === null;
}

function initialExercise(session: TrainingSession) {
  const sets = liveSets(session);
  return (sets.find((set) => seeded(session, set)) ?? sets.at(-1))?.exercise ?? "";
}

function guideRepsPrefill(guide: DayGuide | undefined): string {
  if (!guide || guide.mode !== "lift") return "";
  const match = /^(\d+)/.exec(guide.reps.trim());
  return match ? match[1] : "";
}

export default function LiveLift({ store, session, onFinished, onDiscarded }: Props) {
  const { h } = store;
  const matchedGuide = (() => {
    const title = session.details.title?.trim();
    if (!title) return undefined;
    const program = readActiveProgram(h);
    if (!program) return undefined;
    const day = program.days.find((d) =>
      d.name === title || routineNameForDay(program.name, d.name) === title,
    );
    return day?.guide;
  })();

  const [draft, setDraft] = useState<SetDraft>(() => {
    const saved = readSetDraft(h, session.id);
    if (saved) return saved;
    const base = nextDraft(session, initialExercise(session), draftUnit(session, readTrainingPrefs(h), loadStore().settings.weightUnit));
    const hasCompleted = liveSets(session).some((s) => s.done && exerciseKey(s.exercise) === exerciseKey(base.exercise));
    if (!hasCompleted && base.exercise !== "" && base.reps === "") {
      const prefill = guideRepsPrefill(matchedGuide);
      if (prefill) return { ...base, reps: prefill };
    }
    return base;
  });
  const [rest, setRest] = useState(() => readTrainingPrefs(h).restSeconds ?? (matchedGuide?.mode === "lift" ? matchedGuide.restSeconds : DEFAULT_REST));
  const [said, setSaid] = useState("");
  const [refusal, setRefusal] = useState<Refusal>(null);
  /** The fields as they are now, for a write that ends after the person went on typing. */
  const newest = useRef(draft);
  /** The last tap that was taken, and the open sets being completed. */
  const lastTap = useRef<number | null>(null);
  const completing = useRef(new Set<string>());
  const [addedByUser, setAddedByUser] = useState<ReadonlySet<string>>(() => new Set());
  const paused = session.status === "paused";
  const groups = setsByExercise(session);
  const current = groups.find((g) => exerciseKey(g.name) === exerciseKey(draft.exercise));
  const pending = current?.sets.length === 1 && !addedByUser.has(current.sets[0].id)
    && seeded(session, current.sets[0]) ? current.sets[0] : null;
  const numberToEnter = pending ? 1 : nextSetNumber(session, draft);
  const others = groups.filter((g) => g !== current);

  const change = (next: SetDraft) => { newest.current = next; setDraft(next); keepSetDraft(h, session.id, next); };
  /** The fields of the next set, or the name of the next exercise: the button that opened them is gone, so they take the focus. */
  const fields = useRef<HTMLDivElement>(null);
  const went = useRef(false);
  useEffect(() => {
    if (went.current) (fields.current?.querySelector("#exercise-name") as HTMLElement | null ?? fields.current)?.focus();
    went.current = false;
  }, [draft.exercise]);
  const go = (exercise: string) => { went.current = true; setRefusal(null); change(nextDraft(session, exercise, draft.unit)); };

  const restText = () => (rest > 0 ? ` Rest started, ${lengthText(rest * 1000)}.` : "");

  /** Records the fields as they stand: done now, or for later. A tap that comes while the last is stored waits its turn. */
  async function addSet(done: boolean, tapped: number) {
    const { figures, valid } = checkDraft(draft);
    if (!valid) return;
    const since = tapped - (lastTap.current ?? -Infinity);
    if (since >= 0 && since < DOUBLE_TAP_MS) return;
    lastTap.current = tapped;
    const setId = pending?.id ?? crypto.randomUUID();
    if (!pending) setAddedByUser((prev) => new Set(prev).add(setId));
    let number = 0;
    const failed = await store.change(session.id, (s) => {
      if (pending) {
        number = 1;
        const update = { type: "set_update" as const, setId, baseRev: pending.rev, patch: figures };
        return done ? [update, { type: "set_complete", setId, baseRev: pending.rev + 1,
          ...(rest > 0 ? { restSeconds: rest } : {}) }] : [update];
      }
      number = nextSetNumber(s, draft);
      const add = { type: "set_add" as const, setId, exercise: draft.exercise, fields: figures };
      return done ? [add, { type: "set_complete", setId, baseRev: 1, ...(rest > 0 ? { restSeconds: rest } : {}) }] : [add];
    });
    setRefusal(failed);
    if (failed !== null) {
      if (lastTap.current === tapped) lastTap.current = null; // nothing was recorded, so the next tap is not a second one
      return;
    }
    if (draft.load !== "") rememberTrainingPrefs(h, { loadUnit: draft.unit });
    if (newest.current === draft) change(afterSet(draft));
    setSaid(done ? `Set ${number} recorded.${restText()}` : `Set ${number} added.`);
  }

  /** Completes the set as the row shows it: on a newer copy from another device it is refused. */
  async function complete(set: TrainingSet) {
    if (completing.current.has(set.id)) return;
    completing.current.add(set.id);
    let made = false;
    const failed = await store.change(session.id, (s) => {
      const now = s.sets.find((x) => x.id === set.id);
      made = !now?.done;
      if (made) refuseChanged(set, now, SET_FIGURES);
      return made ? [{ type: "set_complete", setId: set.id, baseRev: set.rev, ...(rest > 0 ? { restSeconds: rest } : {}) }] : [];
    });
    completing.current.delete(set.id);
    setRefusal(failed);
    if (failed === null && made) setSaid(`Set recorded.${restText()}`);
  }
  const problem = refusal && <p role="alert" className="m-0 text-caption text-alert">{refusal.message}</p>;

  const rows = (sets: TrainingSet[]) => <ol className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
    {sets.map((set) => <SetRow key={set.id} store={store} session={session} set={set}
      onComplete={(x) => { void complete(x); }} />)}
  </ol>;

  const steps = groups.map((g) => ({
    name: g.name,
    state: exerciseKey(g.name) === exerciseKey(draft.exercise)
      ? ("active" as const)
      : g.sets.some((s) => s.done)
        ? ("done" as const)
        : ("idle" as const),
  }));
  const upNext = others.find((g) => g.sets.every((s) => !s.done))?.name ?? others[0]?.name ?? null;

  return <>
    <p role="status" className="sr-only">{said}</p>
    <SessionHeader store={store} session={session} onSaid={setSaid} onFinished={onFinished} onDiscarded={onDiscarded} />
    <RestTimer store={store} session={session} />
    {draft.exercise !== "" && (
      <LivePlayer
        h={h}
        sessionId={session.id}
        exercise={draft.exercise}
        setNumber={numberToEnter}
        guide={matchedGuide}
        steps={steps}
        upNext={upNext}
        onSelectUpNext={go}
      />
    )}
    {draft.exercise === "" ? <><ExerciseForm ref={fields} first={groups.length === 0} onChoose={go} />{problem}</>
      : <CardFrame as="section" title={draft.exercise}
        aside={<Button variant="ghost" onClick={() => go("")}>Next exercise</Button>}>
        {/* Keyed by the exercise, so one exercise never shows the record of another. */}
        <LastTime key={draft.exercise} h={h} exercise={draft.exercise} sessionId={session.id} tz={session.tz}
          onUse={(prior) => change({ ...draftOf({ ...priorFigures(prior, draft.side, numberToEnter),
            exercise: draft.exercise }, draft.unit), rpe: "" })} />
        {current && (!pending || paused) && rows(current.sets)}
        {paused ? <p className="m-0 text-caption text-graphite">Resume the lift to record the next set.</p>
          : <NextSet ref={fields} draft={draft} number={numberToEnter} rest={rest} onChange={change} onAdd={addSet}
            onRest={(seconds) => { setRest(seconds); rememberTrainingPrefs(h, { restSeconds: seconds }); }} />}
        {problem}
      </CardFrame>}
    {others.map((group) => <CardFrame key={exerciseKey(group.name)} as="section" title={group.name} size="sm"
      aside={<Button variant="ghost" aria-label={`Go on with ${group.name}`} onClick={() => go(group.name)}>Go on</Button>}>
      {rows(group.sets)}
    </CardFrame>)}
  </>;
}

/** The fields of the next set. One tap records them as they stand. */
function NextSet({ ref, draft, number, rest, onChange, onAdd, onRest }: {
  ref: Ref<HTMLDivElement>;
  draft: SetDraft; number: number; rest: number; onChange: (next: SetDraft) => void;
  onAdd: (done: boolean, tapped: number) => void; onRest: (seconds: number) => void;
}) {
  const { errors, valid } = checkDraft(draft);
  const name = [`set ${number}`, sideText(draft.side)].filter(Boolean).join(", ");
  return <div ref={ref} tabIndex={-1} role="group" aria-label={`Next: ${name}`} className="flex flex-col gap-3 outline-none">
    <p className="m-0 text-caption font-semibold text-charcoal first-letter:uppercase">{name}</p>
    <SetFigures draft={draft} errors={errors} onChange={onChange} />
    <Button variant="primary" size="lg" block disabled={!valid} onClick={(e) => onAdd(true, e.timeStamp)}>{`Complete ${name}`}</Button>
    <Button variant="tertiary" block disabled={!valid} onClick={(e) => onAdd(false, e.timeStamp)}>Add it for later</Button>
    <Disclosure variant="row" size="sm" title="Bodyweight, sides and rest" divider>
      <div className="flex flex-col gap-3 pb-2">
        <SetKind draft={draft} onChange={onChange} />
        <ChipGroup label="Rest after each set">
          {RESTS.map((seconds) => <Chip key={seconds} selected={rest === seconds} onClick={() => onRest(seconds)}>
            {seconds === 0 ? "Off" : clockText(seconds)}</Chip>)}
        </ChipGroup>
      </div>
    </Disclosure>
  </div>;
}

function ExerciseForm({ ref, first, onChoose }: { ref: Ref<HTMLDivElement>; first: boolean; onChoose: (exercise: string) => void }) {
  const [name, setName] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() !== "") onChoose(name.trim());
  };
  return <div ref={ref}><CardFrame as="section" title={first ? "First exercise" : "Next exercise"}>
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <Field id="exercise-name" label="Exercise" hint="Use the same name each time, so you see what you did last time."
        value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      <Button variant="primary" type="submit" disabled={name.trim() === ""}>Use this exercise</Button>
    </form>
  </CardFrame></div>;
}
