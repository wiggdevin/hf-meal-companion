"use client";
import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";
import type { MemoryChange, MemoryStatus } from "@/lib/coach/memory-types";
import { changeCoachMemory } from "@/lib/coach/memory-client";
import type { MemoryAsk, MemoryNote, MessageMemory } from "@/lib/coach/memory-note";
import { AccountChanged, accountKey, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";

/** How a line ended on this device: the message itself keeps saying what the turn stored. */
type End = "undone" | "kept" | "no" | "moved";
const ENDS: readonly unknown[] = ["undone", "kept", "no", "moved"];
const keyOf = (h: AccountHandle, line: string) => accountKey(h, `coach-memory:${line}`);
const readEnd = (h: AccountHandle | null, line: string): End | null => {
  try { const v = h && localStorage.getItem(keyOf(h, line)); return ENDS.includes(v) ? v as End : null; } catch { return null; }
};
const DID = { remembered: "Remembered", updated: "Updated", forgot: "Forgotten", known: "Already remembered" } as const;
const PROBLEM = { offline: "You are offline. Try again when you are connected.", failed: "That did not save. Try again.",
  off: "My memory is off. You can turn it on in Settings.",
  refused: "I do not keep this kind of fact.", food_rule: "I do not keep allergies or diets. They belong in your food rules.",
  full: "The list of facts is full. Delete one in Settings first." } as const;
const TEXT = "m-0 min-w-0 flex-1 break-words text-caption text-graphite", TAP = "tap min-h-11 min-w-11 shrink-0 text-left text-caption text-charcoal underline underline-offset-2 disabled:opacity-40";
const InSettings = () => <Link href="/settings#coach-memory" className="tap flex min-h-11 w-fit items-center underline underline-offset-2">Open Settings</Link>;

function useLine(line: string) {
  const [end, setEnd] = useState<End | null>(() => readEnd(currentAccountOrNull(), line));
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  // The button that had the focus is gone after its tap, so the focus moves to what became of the line, before anyone can see or read it.
  const said = useRef<HTMLParagraphElement>(null), tapped = useRef(false);
  useLayoutEffect(() => { if (end && tapped.current) said.current?.focus(); }, [end]);
  const settle = (h: AccountHandle | null, next: End) => {
    tapped.current = true; setEnd(next); try { if (h) localStorage.setItem(keyOf(h, line), next); } catch { /* shown until the chat reloads */ }
  };
  const send = async (change: MemoryChange, ended: Partial<Record<MemoryStatus, End>>) => {
    const h = currentAccountOrNull(); if (!h || busy) return;
    setBusy(true); setProblem(null);
    try {
      const res = await changeCoachMemory(h, change);
      if (!isCurrent(h)) return;
      if (res.state !== "done") setProblem(PROBLEM[res.state === "refused" && res.why === "food_rule" ? "food_rule" : res.state]);
      else if (res.status === "full") setProblem(PROBLEM.full);
      else settle(h, ended[res.status] ?? "moved");
    } catch (e) { if (!(e instanceof AccountChanged)) throw e; } finally { setBusy(false); }
  };
  return { end, busy, problem, said, send, decline: () => settle(currentAccountOrNull(), "no") };
}
const Problem = ({ text }: { text: string | null }) => text && <p role="alert" className="m-0 text-tiny text-muted">{text}</p>;

function Note({ note }: { note: MemoryNote }) {
  const { end, busy, problem, said, send } = useLine(`${note.id}:${note.did}:${note.rev ?? 0}`);
  if (note.did === "full") return <p className={TEXT}>{PROBLEM.full} <InSettings /></p>;
  const undo = () => send(note.did === "forgot" ? { op: "keep", id: note.id, topic: note.was?.topic ?? "life", text: note.text } : { op: "undo", id: note.id, rev: note.rev ?? 1 },
    { undone: "undone", kept: "undone", known: "undone" });
  const before = note.did === "updated" ? note.was?.text : undefined;
  return <div>
    <div className="flex items-center gap-3">
      <p ref={said} tabIndex={-1} role="status" className={TEXT}>{end === "moved" ? <>This fact changed since. <InSettings /></>
        : end ? note.did === "forgot" ? `Kept: ${note.text}` : before ? `Back to: ${before}` : `Undone: ${note.text}`
          : <><span className="font-semibold text-charcoal">{DID[note.did]}:</span> {note.text}{before && ` (before: ${before})`}</>}</p>
      {!end && note.did !== "known" && <button type="button" className={TAP} disabled={busy} aria-label={`Undo: ${note.text}`} onClick={() => void undo()}>{busy ? "Undoing…" : "Undo"}</button>}
    </div>
    <Problem text={problem} />
  </div>;
}

function Ask({ ask }: { ask: MemoryAsk }) {
  const { end, busy, problem, said, send, decline } = useLine(ask.id);
  return <div role="group" aria-label="Shall I remember this?">
    <p ref={said} tabIndex={-1} role="status" className={TEXT}>{end === "no" ? "Not remembered." : end === "moved" ? <>This fact changed since. <InSettings /></>
      : <><span className="font-semibold text-charcoal">{end ? `${DID.remembered}:` : "Shall I remember this?"}</span> {end ? ask.text : `“${ask.text}”`}</>}</p>
    {!end && <div className="flex gap-4">
      <button type="button" className={TAP} disabled={busy} onClick={() => void send({ op: "keep", ...ask }, { kept: "kept", known: "kept" })}>{busy ? "Saving…" : "Remember"}</button>
      <button type="button" className={TAP} disabled={busy} onClick={decline}>No</button>
    </div>}
    <Problem text={problem} />
  </div>;
}

/** Under a coach reply: what it stored in the memory, with Undo, and what it asks about first. */
export default function MemoryLine({ memory }: { memory: MessageMemory }) {
  return <section aria-label="What your coach remembers" className="ml-8.5 mr-4 flex flex-col gap-1">
    {memory.notes.map((note) => <Note key={`${note.id}:${note.did}`} note={note} />)}
    {memory.asks.map((ask) => <Ask key={ask.id} ask={ask} />)}
    {memory.failed && <p className={TEXT}>That did not reach my memory. Tell me again later, or change it in Settings. <InSettings /></p>}
  </section>;
}
