"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import ListRow from "@/components/ui/ListRow";
import Notice from "@/components/ui/Notice";
import { FACT_MAX, FACTS_MAX, type CoachFact, type CoachMemory, type FactBasis, type FactProblem, type MemoryChange, type MemoryPattern, type MemoryStatus } from "@/lib/coach/memory-types";
import { changeCoachMemory, readCoachMemory } from "@/lib/coach/memory-client";
import { AccountChanged, currentAccountOrNull, isCurrent } from "@/lib/device/account";
import Card from "./Card";
import SettingsSection from "./Section";
import { CAPTION, FIELD_LABEL } from "./settings-styles";

export const COACH_MEMORY_COPY = {
  title: "What your coach knows",
  on: "Your coach uses these facts in every chat. They never change your food rules.",
  off: "Memory is off. Your coach does not use these facts. They stay here until you delete them.",
  empty: "Nothing yet. Add what helps your coach help you, such as “Trains at noon on weekdays”.",
  unread: "Your coach’s memory did not load.", offline: "You are offline. Connect to see or change this.",
  retry: "That did not save. Try again.",
  patterns: "These are guesses. Your coach uses one only after you keep it.",
} as const;
const SOURCE: Record<FactBasis, string> = { said: "You said this in a chat", typed: "You wrote this", pattern: "Seen in your logs" };
export const FACT_REFUSED: Record<FactProblem, string> = {
  empty: "Write a fact first.",
  long: `Keep it to ${FACT_MAX} characters.`,
  food_rule: "The coach does not keep allergies or diets here, yours or another person’s. Your own belong in your food rules, so that every meal follows them.",
  number: "Calories, macros and weight belong in your targets and your profile.",
  instruction: "Write it as a fact about yourself, such as “Likes short answers”.",
};
const ANSWER: Partial<Record<MemoryStatus, string>> = {
  known: "Your coach knows this already.", full: `The list holds ${FACTS_MAX} facts. Delete one first.`,
  changed: "This fact changed on another device. Try again.", gone: "This fact was already deleted.",
};
const SHORT = 5;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function CoachMemorySection() {
  const [memory, setMemory] = useState<CoachMemory | null>(null), [patterns, setPatterns] = useState<MemoryPattern[]>([]), [unread, setUnread] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null), [busy, setBusy] = useState(false), [all, setAll] = useState(false);
  const [editing, setEditing] = useState<CoachFact | "new" | null>(null), [clearing, setClearing] = useState(false);
  const latest = useRef(0), top = useRef<HTMLParagraphElement>(null), guesses = useRef<HTMLHeadingElement>(null);
  const load = () => {
    const h = currentAccountOrNull(); if (!h) return;
    const run = ++latest.current;
    void readCoachMemory(h).then((res) => {
      if (run !== latest.current || !isCurrent(h)) return;
      if (res.state === "read") { setMemory(res.memory); setPatterns(res.patterns); }
      setUnread(res.state === "offline" ? COACH_MEMORY_COPY.offline : res.state === "failed" ? COACH_MEMORY_COPY.unread : null);
    }).catch((e: unknown) => { if (!(e instanceof AccountChanged)) throw e; });
  };
  useEffect(() => { load(); return () => { latest.current += 1; }; }, []);

  /** Answers what to say in the open sheet, or null when the change is done and the sheet may close. */
  const change = async (next: MemoryChange): Promise<string | null> => {
    const h = currentAccountOrNull(); if (!h || busy) return COACH_MEMORY_COPY.retry;
    const run = ++latest.current; setBusy(true); setMessage(null);
    try {
      let res = await changeCoachMemory(h, next);
      const now = res.state === "done" && res.status === "changed" && "id" in next ? res.memory.facts.find((f) => f.id === next.id) : undefined;
      const theirs = now && `Another device changed this to “${now.text}”.`;
      // The first try was stored and its answer was lost: the new words are an edit of it, unless another device edited it since.
      if (now?.rev === 1 && next.op === "add" && isCurrent(h)) res = await changeCoachMemory(h, { op: "edit", id: now.id, rev: now.rev, text: next.text });
      if (!isCurrent(h)) return null;
      if (res.state === "refused") return FACT_REFUSED[res.why];
      if (res.state === "off") return COACH_MEMORY_COPY.off;
      if (res.state !== "done") return res.state === "offline" ? COACH_MEMORY_COPY.offline : COACH_MEMORY_COPY.retry;
      if (run === latest.current) setMemory(res.memory);
      if (now && res.status === "changed" && next.op !== "add") { setEditing(now); return `${theirs} Try again if you still want your change.`; }
      if (theirs && res.status === "changed" && now.rev > 1) { setMessage(`${theirs} Open it to change it again.`); return null; }
      const said = next.op === "pattern" && res.status === "known" ? null : ANSWER[res.status] ?? null;
      if (said && (next.op === "add" || next.op === "pattern")) return said; // The words stay in the open sheet, and a guess in its list.
      setMessage(said); return null;
    } catch (e) { if (!(e instanceof AccountChanged)) throw e; return null; } finally { setBusy(false); }
  };
  const act = (next: MemoryChange) => { void change(next).then((said) => { if (said) setMessage(said); }); };
  const judge = (p: MemoryPattern, keep: boolean) => { void change({ op: "pattern", id: crypto.randomUUID(), key: p.key, keep }).then((said) => {
    if (said) { setMessage(said); return; }
    // Its buttons go with it, so the focus moves to a place that stays.
    (patterns.length > 1 ? guesses : top).current?.focus(); setPatterns((all) => all.filter((o) => o.key !== p.key)); }); };

  if (!memory) return !unread ? null : <SettingsSection anchor="coach-memory" title={COACH_MEMORY_COPY.title}><Card>
    <p className={`m-0 ${CAPTION}`} role="status">{unread}</p>
    <Button variant="secondary" size="sm" className="self-start" onClick={load}>Try again</Button></Card></SettingsSection>;
  const { learning, facts } = memory, shown = all ? facts : facts.slice(0, SHORT);
  return <SettingsSection anchor="coach-memory" title={COACH_MEMORY_COPY.title}><Card>
    <p ref={top} tabIndex={-1} className={`m-0 ${CAPTION}`}>{!learning ? COACH_MEMORY_COPY.off : facts.length ? COACH_MEMORY_COPY.on : COACH_MEMORY_COPY.empty}</p>
    {facts.length > 0 && <ul className="m-0 flex list-none flex-col p-0" aria-label="Facts">{shown.map((f) => <li key={f.id}>
      <ListRow title={f.text} meta={`${SOURCE[f.basis]} · ${dayOf(f.learnedAt)}`} trailing="Edit" onClick={() => { setMessage(null); setEditing(f); }} /></li>)}</ul>}
    {facts.length > SHORT && <Button variant="ghost" size="sm" className="self-start" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show all ${facts.length}`}</Button>}
    {learning && patterns.length > 0 && <section aria-label="Seen in your logs" className="flex flex-col gap-3">
      <div><h3 ref={guesses} tabIndex={-1} className={`m-0 ${FIELD_LABEL}`}>Seen in your logs</h3><p className={`m-0 ${CAPTION}`}>{COACH_MEMORY_COPY.patterns}</p></div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">{patterns.map((p) => <li key={p.key} className="flex flex-col gap-2 px-3">
        <div><p className="m-0 text-body font-medium text-charcoal">{p.text}</p><p className={`m-0 ${CAPTION}`}>{p.seen}</p></div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" disabled={busy} aria-label={`Keep: ${p.text}`} onClick={() => judge(p, true)}>Keep</Button>
          <Button variant="ghost" size="sm" disabled={busy} aria-label={`Not right: ${p.text}`} onClick={() => judge(p, false)}>Not right</Button>
        </div></li>)}</ul>
    </section>}
    {message && <Notice tone="attention" title={message} />}
    {learning && <Button variant="secondary" disabled={busy} onClick={() => { setMessage(null); setEditing("new"); }}>Add a fact</Button>}
    <div className={`grid gap-2 ${facts.length ? "grid-cols-2" : ""}`}>
      <Button variant="tertiary" role="switch" aria-label="Coach memory" aria-checked={learning} disabled={busy}
        onClick={() => act({ op: "learning", on: !learning })}>{learning ? "Turn off memory" : "Turn on memory"}</Button>
      {facts.length > 0 && <Button variant="tertiary" disabled={busy} onClick={() => setClearing(true)}>Delete all</Button>}
    </div>
  </Card>
    {editing && <FactSheet key={editing === "new" ? "new" : editing.id} fact={editing === "new" ? null : editing} busy={busy} change={change} onClose={() => setEditing(null)} />}
    {clearing && <ConfirmSheet title="Delete everything your coach knows?" confirmLabel="Delete all" destructive busy={busy} onCancel={() => setClearing(false)}
      onConfirm={() => { void change({ op: "clear" }).then((said) => { setClearing(false); if (said) setMessage(said); }); }}>
      {facts.length === 1 ? "The one fact is" : `All ${facts.length} facts are`} deleted for good. Your chats stay.</ConfirmSheet>}
  </SettingsSection>;
}

function FactSheet({ fact, busy, change, onClose }: {
  fact: CoachFact | null; busy: boolean; change: (next: MemoryChange) => Promise<string | null>; onClose: () => void;
}) {
  // One id for each open sheet, so a second try after a lost answer adds nothing twice.
  const [id] = useState(() => fact?.id ?? crypto.randomUUID()), [text, setText] = useState(fact?.text ?? "");
  const [error, setError] = useState<{ said: string; rules: boolean } | null>(null), [doing, setDoing] = useState<"save" | "delete" | null>(null);
  const run = async (what: "save" | "delete", next: MemoryChange) => {
    setDoing(what); setError(null); const said = await change(next); setDoing(null);
    if (said) setError({ said, rules: said === FACT_REFUSED.food_rule }); else onClose();
  };
  const save = () => {
    if (busy) return; const words = text.replace(/\s+/g, " ").trim(), why = !words ? "empty" : words.length > FACT_MAX ? "long" : null;
    if (why) { setError({ said: FACT_REFUSED[why], rules: false }); return; } // The server says the other reasons.
    if (fact && words === fact.text) { onClose(); return; }
    void run("save", fact ? { op: "edit", id, rev: fact.rev, text: words } : { op: "add", id, text: words });
  };
  const close = () => { if (!busy) onClose(); };
  return <Sheet title={fact ? "Change this fact" : "Add a fact"} onClose={close} footer={<div className="flex flex-col gap-2.5">
    <Button variant="primary" size="lg" block disabled={busy} status={doing === "save" ? "pending" : "idle"} onClick={save}>Save</Button>
    {fact ? <Button variant="danger" block disabled={busy} status={doing === "delete" ? "pending" : "idle"} onClick={() => { void run("delete", { op: "remove", id, rev: fact.rev }); }}>Delete</Button>
      : <Button variant="tertiary" block disabled={busy} onClick={close}>Cancel</Button>}
  </div>}>
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <label className="flex flex-col gap-2"><span className={`pl-1.5 ${FIELD_LABEL}`}>One fact about you</span>
        <textarea value={text} rows={3} disabled={busy} aria-describedby="coach-fact-count" onChange={(e) => { setText(e.target.value); setError(null); }}
          className="well w-full resize-none px-4 py-3 text-body font-medium text-charcoal" /></label>
      <span id="coach-fact-count" className={`-mt-1 self-end ${CAPTION}`}>{text.length} / {FACT_MAX}</span>
      {error && <Notice tone="error" title={error.said} />}
      {error?.rules && <Link href="/foods#avoids" className="tap inline-flex min-h-11 items-center self-start text-caption font-medium text-link underline underline-offset-2">Open your food rules</Link>}
    </form>
  </Sheet>;
}
