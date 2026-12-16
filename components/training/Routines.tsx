"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import {
  MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME, readRoutines, routineProblem, saveRoutine,
  type Routine, type RoutinesRead,
} from "@/lib/training/routines-client";
import type { Refusal, TrainingStore } from "./store";

type List = RoutinesRead | { state: "unread" | "reading" };
/** A routine as it is typed. `id` and `baseRev` stay the same for every try of one save. */
type Draft = { id: string; baseRev: number; name: string; rows: { key: string; text: string }[] };
/** `unloaded`: after a conflict, the saved copy could not be read either. */
type Trouble = "offline" | "failed" | "conflict" | "unloaded";

const rowOf = (text: string) => ({ key: crypto.randomUUID(), text });
const draftOf = (r: Routine): Draft => ({ id: r.id, baseRev: r.rev, name: r.name, rows: r.exercises.map(rowOf) });
const emptyDraft = (): Draft => ({ id: crypto.randomUUID(), baseRev: 0, name: "", rows: [rowOf("")] });

const TROUBLE: Record<Trouble, { title: string; body: string }> = {
  offline: { title: "Saving a routine needs a connection", body: "What you typed is still here. Save again when you are back online." },
  failed: { title: "We couldn't confirm that this was saved", body: "What you typed is still here. You can save again without making a second routine." },
  conflict: { title: "Your account holds a different copy of this routine", body: "Nothing was overwritten. Loading the saved copy replaces what you typed here." },
  unloaded: { title: "The saved copy couldn't be loaded", body: "What you typed is still here. Try again in a moment." },
};

/**
 * Saved routines: a name and its exercises in order, read from the account each time the person opens
 * this. They are kept only while the screen is open and go with the account (`TrainingArea` is keyed by
 * the sign-in). Starting one makes an ordinary lift with its own copy of the names, so a later edit changes no lift that exists.
 */
export default function Routines({ store, tz }: { store: TrainingStore; tz: string }) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<List>({ state: "unread" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [said, setSaid] = useState("");
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [starting, setStarting] = useState(false);
  const create = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  // The form took the keyboard with it; closed, it gives it back to the list.
  useEffect(() => {
    if (wasEditing.current && draft === null) create.current?.focus();
    wasEditing.current = draft !== null;
  }, [draft]);

  const read = async () => {
    const mine: List = { state: "reading" };
    setList(mine);
    const next = await readRoutines(h).catch((): List => ({ state: "failed" }));
    setList((held) => (held === mine ? next : held));
  };
  const toggle = (next: boolean) => {
    setOpen(next);
    if (next && draft === null) { setSaid(""); setRefusal(null); void read(); }
  };
  const edit = (next: Draft) => { setSaid(""); setRefusal(null); setDraft(next); };
  const saved = (routine: Routine) => {
    setList((held) => (held.state !== "read" ? held : { state: "read", routines: held.routines.some((r) => r.id === routine.id)
      ? held.routines.map((r) => (r.id === routine.id ? routine : r)) : [...held.routines, routine] }));
    setDraft(null);
    setSaid(`${routine.name} is saved.`);
  };
  /** After a conflict: the account's copy, or null when it could not be read. */
  const reload = async (id: string): Promise<Draft | null> => {
    const next = await readRoutines(h);
    if (next.state !== "read") return null;
    setList(next);
    const routine = next.routines.find((r) => r.id === id);
    if (routine) return draftOf(routine);
    setDraft(null);
    setSaid("That routine is no longer in your account.");
    return null;
  };
  const start = async (routine: Routine) => {
    setStarting(true);
    setRefusal(await store.startRoutine(tz, routine.name, routine.exercises));
    setStarting(false);
  };

  return <Disclosure title="Routines" heading={2} open={open} onOpenChange={toggle}>
    <div className="flex flex-col gap-3">
      <p role="status" className={said === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said}</p>
      {draft !== null
        ? <RoutineForm store={store} opened={draft} onSaved={saved} onReload={reload}
          onCancel={(unsure) => { setDraft(null); if (unsure) void read(); }} />
        : <RoutineList list={list} starting={starting} create={create} onRetry={() => { void read(); }}
          onNew={() => edit(emptyDraft())} onEdit={(r) => edit(draftOf(r))} onStart={(r) => { void start(r); }} />}
      {refusal && <Notice tone="error" title={refusal.message} />}
    </div>
  </Disclosure>;
}

function RoutineList({ list, starting, create, onRetry, onNew, onEdit, onStart }: {
  list: List; starting: boolean; create: React.Ref<HTMLButtonElement>; onRetry: () => void;
  onNew: () => void; onEdit: (routine: Routine) => void; onStart: (routine: Routine) => void;
}) {
  if (list.state === "unread") return null;
  if (list.state === "reading") return <p className="m-0 text-caption text-muted">Reading your routines…</p>;
  if (list.state !== "read") return <Notice tone={list.state === "offline" ? "attention" : "error"}
    title={list.state === "offline" ? "Your routines need a connection" : "Your routines couldn't be read"}
    action={{ label: "Try again", onClick: onRetry }}>You can start a lift as usual.</Notice>;
  return <>
    {list.routines.length === 0 ? <Notice tone="neutral" title="No routines yet">Save the exercises you do together, then start a lift from them.</Notice>
      : <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
        {list.routines.map((routine) => <li key={routine.id} className="flex flex-wrap items-center gap-2 py-2">
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
            <span className="break-words text-body font-semibold text-charcoal">{routine.name}</span>
            <span className="break-words text-caption text-muted">{routine.exercises.join(", ")}</span>
          </div>
          <Button variant="ghost" disabled={starting} aria-label={`Edit ${routine.name}`} onClick={() => onEdit(routine)}>Edit</Button>
          <Button variant="secondary" disabled={starting} aria-label={`Start ${routine.name}`} onClick={() => onStart(routine)}>Start</Button>
        </li>)}
      </ul>}
    <div><Button ref={create} variant="secondary" disabled={starting} onClick={onNew}>New routine</Button></div>
  </>;
}

function RoutineForm({ store, opened, onSaved, onReload, onCancel }: {
  store: TrainingStore; opened: Draft; onSaved: (routine: Routine) => void; onReload: (id: string) => Promise<Draft | null>;
  /** `unsure`: a save was sent and its end is not known here, so the list may be old. */
  onCancel: (unsure: boolean) => void;
}) {
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that opened the form is gone, so the keyboard and a screen reader go on here.
  useEffect(() => { heading.current?.focus(); }, []);
  const exercises = draft.rows.map((row) => row.text);
  const problem = tried ? routineProblem({ name: draft.name, exercises }) : null;
  const stale = trouble === "conflict" || trouble === "unloaded";

  /** One request at a time. `otherwise`: it ended because the account changed. Once it has, this form is gone too. */
  const run = async (work: () => Promise<void>, otherwise: Trouble) => {
    setBusy(true);
    try { await work(); } catch { setTrouble(otherwise); }
    setBusy(false);
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (busy || stale || routineProblem({ name: draft.name, exercises }) !== null) return;
    void run(async () => {
      setTrouble(null);
      const answer = await saveRoutine(store.h, { id: draft.id, baseRev: draft.baseRev, name: draft.name, exercises });
      if (answer.state === "saved") { onSaved(answer.routine); return; }
      if (answer.state !== "offline") setUnsure(true);
      setTrouble(answer.state);
    }, "failed");
  };
  const load = () => {
    if (busy) return;
    void run(async () => {
      const copy = await onReload(draft.id);
      if (copy === null) { setTrouble("unloaded"); return; }
      setDraft(copy);
      setTried(false);
      setTrouble(null);
    }, "unloaded");
  };
  const type = (key: string, text: string) =>
    setDraft({ ...draft, rows: draft.rows.map((row) => (row.key === key ? { key, text } : row)) });
  const remove = (key: string) => {
    setDraft({ ...draft, rows: draft.rows.filter((row) => row.key !== key) });
    heading.current?.focus();
  };

  return <form className="flex flex-col gap-3" aria-busy={busy || undefined} onSubmit={save}>
    <h3 ref={heading} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">
      {draft.baseRev === 0 ? "New routine" : "Edit routine"}</h3>
    <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <Field id="routine-name" label="Routine name" value={draft.name} maxLength={MAX_ROUTINE_NAME} autoComplete="off"
        error={problem?.at === "name" ? problem.message : null} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {draft.rows.map((row, i) => <li key={row.key} className="flex items-end gap-2">
          <Field id={`routine-exercise-${row.key}`} label={`Exercise ${i + 1}`} className="flex-1" value={row.text}
            maxLength={MAX_EXERCISE_NAME} autoComplete="off" autoFocus={i > 0 && row.text === ""}
            error={problem?.at === i ? problem.message : null} onChange={(e) => type(row.key, e.target.value)} />
          {draft.rows.length > 1 && <Button variant="ghost" aria-label={`Remove exercise ${i + 1}`} onClick={() => remove(row.key)}>Remove</Button>}
        </li>)}
      </ol>
      <div><Button variant="tertiary" disabled={draft.rows.length >= MAX_EXERCISES}
        onClick={() => setDraft({ ...draft, rows: [...draft.rows, rowOf("")] })}>Add exercise</Button></div>
      {draft.baseRev > 0 && <p className="m-0 text-caption text-muted">Changes apply to future lifts. Your logged lifts stay the same.</p>}
      {trouble && <Notice tone={trouble === "failed" || trouble === "unloaded" ? "error" : "attention"} title={TROUBLE[trouble].title}
        action={stale ? { label: "Load the saved copy", onClick: load, disabled: busy } : undefined}>{TROUBLE[trouble].body}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" type="submit" status={busy ? "pending" : "idle"} disabled={stale}>Save routine</Button>
        <Button variant="tertiary" onClick={() => onCancel(unsure)}>Cancel</Button>
      </div>
    </fieldset>
  </form>;
}
