"use client";
import { useState } from "react";
import { AnimatePresence } from "motion/react";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Notice from "@/components/ui/Notice";
import { recordedLines, timeText, titleText } from "@/lib/training/figures";
import { blockedMessage, conflictMessage } from "@/lib/training/messages";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Refusal, TrainingStore } from "./store";
import { preferredDistance } from "./ui";

type Question = { title: string; body: string; confirmLabel: string; run: () => Promise<Refusal> };
const UNDO_NOTE = "This can't be undone.";
const discardUnreadable = (store: TrainingStore, id: string): Promise<Refusal> => store.discardUnreadable(id)
  .then((r) => (r?.code === "failed" ? { ...r, message: "Discarding it needs a connection. Try again when you are online." } : r));
/** What needs the person: sessions that cannot be sent or read, and edits that did not go through. */
export default function SessionMessages({ store, sessions, unreadable, shownId }: {
  store: TrainingStore; sessions: LocalTrainingSession[]; unreadable: string | null; shownId: string | null;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const run = async (work: () => Promise<Refusal>) => { setQuestion(null); setRefusal(await work()); };
  const unit = preferredDistance(store.h);
  return <>
    {refusal && <Notice tone="error" title="That didn't work" onDismiss={() => setRefusal(null)}>{refusal.message}</Notice>}
    {unreadable !== null && !sessions.some((s) => s.session.id === unreadable && s.blocked === "unreadable") && (
      <Notice tone="attention" title="A session in your account can't be read" action={{ label: "Discard it",
        onClick: () => setQuestion({ title: "Discard that session?", confirmLabel: "Discard",
          body: `It can't be opened on any device, and no new session can be saved to your account while it is there. ${UNDO_NOTE}`,
          run: () => discardUnreadable(store, unreadable) }) }}>
        It is still open and blocks a new one. Discard it to go on.</Notice>)}
    {sessions.map((held) => {
      const { session, blocked, conflicts, recorded } = held;
      const source = store.conflictSource(held);
      const message = blocked === null ? null : blockedMessage(blocked, source);
      const ask = (label: string, title: string, body: string, confirmLabel: string, work: () => Promise<Refusal>) =>
        ({ label, onClick: () => setQuestion({ title, body, confirmLabel, run: work }) });
      const action = message?.way === "remove"
        ? ask("Remove from this phone", "Remove this session from this phone?",
          "What is left of it here is gone after this. Your account is not changed.", "Remove", () => store.remove(session.id))
        : message?.way === "discard" ? (blocked === "unreadable"
          ? ask("Discard this session", "Discard this session?",
            `The copy in your account can't be opened. What was recorded on this phone is deleted too, so note down what you need first. ${UNDO_NOTE}`,
            "Discard", () => discardUnreadable(store, session.id))
          : ask("Discard this session", "Discard this session?", `Nothing of it is kept as a workout. ${UNDO_NOTE}`,
            "Discard", () => store.end(session.id, { type: "discard" }))) : undefined;
      const listed = message !== null && blocked !== "malformed" && (message.way === "remove" || blocked === "unreadable");
      const inList = new Set(message?.way === "remove" ? recorded.history.filter((e) => !e.refused).map((e) => e.op.opId) : []);
      const apart = blocked === "malformed" ? [] : conflicts.filter((c) => !inList.has(c.op.opId));
      const named = session.id !== shownId && blocked !== "malformed"
        ? ` (${titleText({ kind: session.kind, title: session.details.title })}, started ${timeText(session.startedAt, session.tz)})` : "";
      return <div key={session.id} className="contents">
        {message && <Notice tone="attention" title={`${message.title}${named}`} action={action}>{message.body}
          {listed && <span role="list" aria-label="Recorded on this phone" className="mt-2 flex flex-col gap-0.5 text-charcoal">
            {recordedLines(recorded, unit).map((line, i) => <span key={i} role="listitem" className="break-words">{line}</span>)}
          </span>}</Notice>}
        {apart.map((c) => {
          const { title, body } = conflictMessage(c, held, unit, source);
          return <Notice key={c.op.opId} tone="attention" title={`${title}${named}`} action={{ label: "OK",
            ariaLabel: `OK, hide: ${title}`,
            onClick: () => { void store.dismissConflict(session.id, c.op.opId).then(setRefusal); } }}>{body}</Notice>;
        })}
      </div>;
    })}
    <AnimatePresence>{question && <ConfirmSheet key="question" title={question.title} confirmLabel={question.confirmLabel} destructive
      onConfirm={() => { void run(question.run); }} onCancel={() => setQuestion(null)}>{question.body}</ConfirmSheet>}</AnimatePresence>
  </>;
}
