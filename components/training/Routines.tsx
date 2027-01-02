"use client";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { PROGRAM_CHANGED } from "@/lib/training/active-program";
import { deleteRoutine, MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME, readRoutines, routineProblem, saveRoutine, type Routine,
  type RoutinesRead } from "@/lib/training/routines-client";
import AskFirst from "./AskFirst";
import type { Refusal, TrainingStore } from "./store";
import { Aside, BtnRow, H3_CLS, LIST_CLS, RowText, Stack, StatusLine } from "./ui";

type List = RoutinesRead | { state: "unread" | "reading" };
type Draft = { id: string; baseRev: number; name: string; rows: { key: string; text: string }[] };
type Trouble = "offline" | "failed" | "conflict" | "unloaded" | "kept" | "undeleted";
const rowOf = (text: string) => ({ key: crypto.randomUUID(), text });
const draftOf = (r: Routine): Draft => ({ id: r.id, baseRev: r.rev, name: r.name, rows: r.exercises.map(rowOf) });
const TROUBLE: Record<Trouble, readonly [string, string]> = {
  offline: ["Saving a routine needs a connection", "What you typed is still here. Save again when you are back online."],
  failed: ["We couldn't confirm that this was saved",
    "What you typed is still here. You can save again without making a second routine."],
  conflict: ["Your account holds a different copy of this routine",
    "Nothing was overwritten. Loading the saved copy replaces what you typed here."],
  unloaded: ["The saved copy couldn't be loaded", "What you typed is still here. Try again in a moment."],
  kept: ["Deleting a routine needs a connection", "It is still in your account. Try again when you are back online."],
  undeleted: ["We couldn't confirm that this was deleted", "It may still be in your account. Try again in a moment."],
};
/** Saved lift routines read on open; starting one copies its names into a new live lift. */
export default function Routines({ store, tz, shown = true }: { store: TrainingStore; tz: string; shown?: boolean }) {
  const { h } = store;
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<List>({ state: "unread" });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [said, setSaid] = useState("");
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [starting, setStarting] = useState(false);
  const create = useRef<HTMLButtonElement>(null);
  const lists = useRef<HTMLDivElement>(null);
  const wasEditing = useRef(false);
  // A list that is being read has no button yet. Its own box stays while the list comes, so the keyboard keeps its place there.
  useEffect(() => {
    if (wasEditing.current && !draft && document.activeElement === document.body) (create.current ?? lists.current)?.focus();
    wasEditing.current = draft !== null;
  }, [draft]);
  const read = async () => {
    const mine: List = { state: "reading" }; setList(mine);
    const next = await readRoutines(h).catch((): List => ({ state: "failed" }));
    setList((held) => (held === mine ? next : held));
  };
  // Starting a program saves routines too, and Undo puts back what it replaced. The list stays until the new one is in.
  const newest = useRef(0);
  const again = useEffectEvent(() => {
    if (!shown || !open || draft) return;
    const mine = ++newest.current; void readRoutines(h).then((next) => { if (next.state === "read" && mine === newest.current) setList((held) => (held === list ? next : held)); }, () => undefined);
  });
  useEffect(() => { window.addEventListener(PROGRAM_CHANGED, again); return () => window.removeEventListener(PROGRAM_CHANGED, again); }, []);
  const wasShown = useRef(shown);
  useEffect(() => { const back = shown && !wasShown.current; wasShown.current = shown; if (back) again(); }, [shown]);
  const toggle = (next: boolean) => { setOpen(next); if (next && !draft) { setSaid(""); setRefusal(null); void read(); } };
  const edit = (next: Draft) => { setSaid(""); setRefusal(null); setDraft(next); };
  const saved = (r: Routine) => {
    setList((held) => held.state !== "read" ? held : { state: "read",
      routines: held.routines.some((x) => x.id === r.id) ? held.routines.map((x) => (x.id === r.id ? r : x)) : [...held.routines, r] });
    setDraft(null); setSaid(`${r.name} is saved.`);
  };
  const deleted = (id: string) => {
    setList((held) => held.state !== "read" ? held : { state: "read", routines: held.routines.filter((r) => r.id !== id) });
    setDraft(null); setSaid("The routine is deleted.");
  };
  const reload = async (id: string): Promise<Draft | null> => {
    const next = await readRoutines(h); if (next.state !== "read") return null;
    setList(next); const found = next.routines.find((r) => r.id === id); if (found) return draftOf(found);
    setDraft(null); setSaid("That routine is no longer in your account."); return null;
  };
  const start = async (r: Routine) => {
    setStarting(true); setRefusal(await store.startRoutine(tz, r.name, r.exercises)); setStarting(false);
  };
  return (
    <Disclosure title="Routines" variant="row" divider open={open} onOpenChange={toggle}><Stack>
      <StatusLine text={said} />
      {draft ? <RoutineForm store={store} opened={draft} onSaved={saved} onDeleted={deleted} onReload={reload}
        onCancel={(unsure) => { setDraft(null); if (unsure) void read(); }} />
        : <div ref={lists} tabIndex={-1} role="group" aria-label="Saved routines" className="flex flex-col gap-3 outline-none">
        {list.state === "unread" ? null : list.state === "reading" ? <Aside>Reading your routines…</Aside>
        : list.state !== "read" ? <Notice tone={list.state === "offline" ? "attention" : "error"}
          title={list.state === "offline" ? "Your routines need a connection" : "Your routines couldn't be read"}
          action={{ label: "Try again", onClick: () => { lists.current?.focus(); void read(); } }}>You can start a lift as usual.</Notice>
        : <>
          {list.routines.length === 0 ? <Notice tone="neutral" title="No routines yet">
            Save the exercises you do together, then start a lift from them.</Notice>
            : <ul className={LIST_CLS}>{list.routines.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                <RowText title={r.name} meta={r.exercises.join(", ")} />
                <Button variant="ghost" disabled={starting} aria-label={`Edit ${r.name}`} onClick={() => edit(draftOf(r))}>Edit</Button>
                <Button variant="secondary" disabled={starting} aria-label={`Start ${r.name}`}
                  onClick={() => { void start(r); }}>Start</Button></li>
            ))}</ul>}
          <div><Button ref={create} variant="secondary" disabled={starting}
            onClick={() => edit({ id: crypto.randomUUID(), baseRev: 0, name: "", rows: [rowOf("")] })}>New routine</Button></div>
        </>}</div>}
      {refusal && <Notice tone="error" title={refusal.message} />}
    </Stack></Disclosure>);
}
function RoutineForm({ store, opened, onSaved, onDeleted, onReload, onCancel }: {
  store: TrainingStore; opened: Draft; onSaved: (r: Routine) => void; onDeleted: (id: string) => void;
  onReload: (id: string) => Promise<Draft | null>; onCancel: (unsure: boolean) => void;
}) {
  const [draft, setDraft] = useState(opened);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const from = useRef<Element | null>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  // A busy form is disabled, and a browser then drops the focus. It goes back to the button that was used. When that is gone or off,
  // or was a text field (its keyboard would open again), it goes to what went wrong, or to the top of the copy just loaded.
  useEffect(() => {
    const last = from.current; if (busy || last === null) return;
    from.current = null; if (document.activeElement !== document.body) return;
    const back = last instanceof HTMLElement && last.isConnected && !last.matches("input, :disabled") ? last : note.current ?? heading.current;
    // Only a keyboard is taken there: the page never moves under a thumb.
    back?.focus({ preventScroll: true }); if (back?.matches(":focus-visible")) back.scrollIntoView?.({ block: "nearest" });
  }, [busy]);
  const exercises = draft.rows.map((r) => r.text);
  const problem = tried ? routineProblem({ name: draft.name, exercises }) : null;
  const stale = trouble === "conflict" || trouble === "unloaded";
  const run = async (work: () => Promise<void>, otherwise: Trouble) => {
    from.current = document.activeElement; setBusy(true); try { await work(); } catch { setTrouble(otherwise); } setBusy(false);
  };
  const save = (e: FormEvent) => {
    e.preventDefault(); setTried(true);
    if (busy || stale || routineProblem({ name: draft.name, exercises }) !== null) return;
    void run(async () => {
      setTrouble(null);
      const res = await saveRoutine(store.h, { id: draft.id, baseRev: draft.baseRev, name: draft.name, exercises });
      if (res.state === "saved") { onSaved(res.routine); return; }
      if (res.state !== "offline") setUnsure(true); setTrouble(res.state);
    }, "failed");
  };
  const load = () => {
    if (busy) return;
    void run(async () => {
      const copy = await onReload(draft.id); if (!copy) { setTrouble("unloaded"); return; }
      setDraft(copy); setTried(false); setTrouble(null);
    }, "unloaded");
  };
  const remove = () => run(async () => {
    setTrouble(null);
    const { state } = await deleteRoutine(store.h, { id: draft.id, rev: draft.baseRev });
    if (state === "deleted") { onDeleted(draft.id); return; }
    if (state !== "offline") setUnsure(true); setTrouble(state === "offline" ? "kept" : state === "failed" ? "undeleted" : state);
  }, "undeleted");
  const tr = trouble ? TROUBLE[trouble] : null;
  return (
    <form className="flex flex-col gap-3" aria-busy={busy || undefined} onSubmit={save}>
      <h3 ref={heading} tabIndex={-1} className={H3_CLS}>{draft.baseRev === 0 ? "New routine" : "Edit routine"}</h3>
      <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        <Field id="routine-name" label="Routine name" value={draft.name} maxLength={MAX_ROUTINE_NAME} autoComplete="off"
          error={problem?.at === "name" ? problem.message : null} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <ol className="m-0 flex list-none flex-col gap-3 p-0">{draft.rows.map((row, i) => (
          <li key={row.key} className="flex items-end gap-2">
            <Field id={`routine-exercise-${row.key}`} label={`Exercise ${i + 1}`} className="flex-1" value={row.text}
              maxLength={MAX_EXERCISE_NAME} autoComplete="off" autoFocus={i > 0 && row.text === ""}
              error={problem?.at === i ? problem.message : null}
              onChange={(e) => setDraft({ ...draft,
                rows: draft.rows.map((r) => (r.key === row.key ? { ...r, text: e.target.value } : r)) })} />
            {draft.rows.length > 1 && <Button variant="ghost" aria-label={`Remove exercise ${i + 1}`}
              onClick={() => { setDraft({ ...draft, rows: draft.rows.filter((r) => r.key !== row.key) });
                heading.current?.focus(); }}>Remove</Button>}</li>
        ))}</ol>
        <div><Button variant="tertiary" disabled={draft.rows.length >= MAX_EXERCISES}
          onClick={() => setDraft({ ...draft, rows: [...draft.rows, rowOf("")] })}>Add exercise</Button></div>
        {draft.baseRev > 0 && <Aside>Changes apply to future lifts. Your logged lifts stay the same.</Aside>}
        {tr && <div ref={note} tabIndex={-1} className="outline-none">
          <Notice tone={trouble === "failed" || trouble === "unloaded" || trouble === "undeleted" ? "error" : "attention"} title={tr[0]}
            action={stale ? { label: "Load the saved copy", onClick: load, disabled: busy } : undefined}>{tr[1]}</Notice></div>}
        <BtnRow>
          <Button variant="secondary" type="submit" status={busy ? "pending" : "idle"} disabled={stale}>Save routine</Button>
          <Button variant="tertiary" onClick={() => onCancel(unsure)}>Cancel</Button></BtnRow>
        {draft.baseRev > 0 && <AskFirst label="Delete routine" title="Delete this routine?" confirmLabel="Delete routine" onConfirm={remove}>
          It goes from your account and your other phones, and can&apos;t be brought back. Lifts you did with it stay in your history. A program that uses it keeps its exercises.</AskFirst>}</fieldset></form>);
}
