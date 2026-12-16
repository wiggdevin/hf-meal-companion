"use client";

import { useState } from "react";
import { AnimatePresence } from "motion/react";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Notice from "@/components/ui/Notice";
import { recordedLines, timeText, titleText } from "@/lib/training/figures";
import { blockedMessage, conflictMessage } from "@/lib/training/messages";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Refusal, TrainingStore } from "./store";
import { preferredDistance } from "./units";

type Question = { title: string; body: string; confirmLabel: string; run: () => Promise<Refusal> };
const nameOf = ({ session }: LocalTrainingSession) =>
  `${titleText({ kind: session.kind, title: session.details.title })}, started ${timeText(session.startedAt, session.tz)}`;

/**
 * Everything the account refused or this phone can't read, each with a way forward. It covers every
 * session on this phone, also one that is not on the screen, so nothing is refused in silence.
 */
export default function SessionMessages({ store, sessions, unreadable, shownId }: {
  store: TrainingStore; sessions: LocalTrainingSession[]; unreadable: string | null;
  /** The session on the screen: its messages need not name it. */
  shownId: string | null;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const run = async (work: () => Promise<Refusal>) => { setQuestion(null); setRefusal(await work()); };

  return <>
    {refusal && <Notice tone="error" title="That didn't work" onDismiss={() => setRefusal(null)}>{refusal.message}</Notice>}
    {unreadable !== null && !sessions.some((s) => s.session.id === unreadable && s.blocked === "unreadable")
      && <Notice tone="attention" title="A session in your account can't be read"
        action={{ label: "Discard it", onClick: () => setQuestion({ title: "Discard that session?", confirmLabel: "Discard",
          body: "It can't be opened on any device, and no new session can be saved to your account while it is there. This can't be undone.",
          run: () => discardUnreadable(store, unreadable) }) }}>
        It is still open and blocks a new one. Discard it to go on.</Notice>}
    {sessions.map((held) => <SessionNotices key={held.session.id} held={held} store={store} shown={held.session.id === shownId}
      onAsk={setQuestion} onRefusal={setRefusal} />)}
    <AnimatePresence>
      {question && <ConfirmSheet key="question" title={question.title} confirmLabel={question.confirmLabel} destructive
        onConfirm={() => { void run(question.run); }} onCancel={() => setQuestion(null)}>{question.body}</ConfirmSheet>}
    </AnimatePresence>
  </>;
}

const discardUnreadable = (store: TrainingStore, id: string): Promise<Refusal> => store.discardUnreadable(id)
  .then((r) => (r?.code === "failed" ? { ...r, message: "Discarding it needs a connection. Try again when you are online." } : r));

/** What this phone recorded, inside a notice: its body is one paragraph, so the list is made of spans. */
function Recorded({ held, store }: { held: LocalTrainingSession; store: TrainingStore }) {
  return <span role="list" aria-label="Recorded on this phone" className="mt-2 flex flex-col gap-0.5 text-charcoal">
    {recordedLines(held.recorded, preferredDistance(store.h)).map((line, i) =>
      <span key={i} role="listitem" className="break-words">{line}</span>)}
  </span>;
}

function SessionNotices({ held, store, shown, onAsk, onRefusal }: {
  held: LocalTrainingSession; store: TrainingStore; shown: boolean;
  onAsk: (question: Question) => void; onRefusal: (refusal: Refusal) => void;
}) {
  const { session, blocked, conflicts, recorded } = held;
  const source = store.conflictSource(held);
  const message = blocked === null ? null : blockedMessage(blocked, source);
  const remove = { label: "Remove from this phone", onClick: () => onAsk({ title: "Remove this session from this phone?",
    body: "What is left of it here is gone after this. Your account is not changed.", confirmLabel: "Remove",
    run: () => store.remove(session.id) }) };
  const discard = { label: "Discard this session", onClick: () => onAsk({ title: "Discard this session?",
    body: "Nothing of it is kept as a workout. This can't be undone.", confirmLabel: "Discard",
    run: () => store.end(session.id, { type: "discard" }) }) };
  // The account can't open its copy, so the end has to be made there, and nothing of this one is left after it.
  const discardBoth = { ...discard, onClick: () => onAsk({ title: "Discard this session?",
    body: "The copy in your account can't be opened. What was recorded on this phone is deleted too, so note down what you need first. This can't be undone.",
    confirmLabel: "Discard", run: () => discardUnreadable(store, session.id) }) };
  const action = message?.way === "remove" ? remove
    : message?.way === "discard" ? (blocked === "unreadable" ? discardBoth : discard) : undefined;
  // A stand-in for something unreadable has nothing to show. A refused change is in the list, or gets its own notice.
  const listed = message !== null && blocked !== "malformed" && (message.way === "remove" || blocked === "unreadable");
  const inList = new Set(message?.way === "remove" ? recorded.history.filter((e) => !e.refused).map((e) => e.op.opId) : []);
  const apart = blocked === "malformed" ? [] : conflicts.filter((c) => !inList.has(c.op.opId));
  // A stand-in for something unreadable has no figures of its own, so it is never named.
  const named = !shown && blocked !== "malformed" ? ` (${nameOf(held)})` : "";
  return <>
    {message && <Notice tone="attention" title={`${message.title}${named}`}
      action={action}>{message.body}{listed && <Recorded held={held} store={store} />}</Notice>}
    {apart.map((conflict) => {
      const { title, body } = conflictMessage(conflict, held, preferredDistance(store.h), source);
      return <Notice key={conflict.op.opId} tone="attention" title={`${title}${named}`}
        action={{ label: "OK", ariaLabel: `OK, hide: ${title}`,
          onClick: () => { void store.dismissConflict(session.id, conflict.op.opId).then(onRefusal); } }}>{body}</Notice>;
    })}
  </>;
}
