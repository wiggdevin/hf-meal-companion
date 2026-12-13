"use client";

import { useState } from "react";
import { AnimatePresence } from "motion/react";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Notice from "@/components/ui/Notice";
import { timeText, titleText } from "@/lib/training/figures";
import { blockedMessage, conflictMessage } from "@/lib/training/messages";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import type { Refusal, TrainingStore } from "./store";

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
    {unreadable !== null && !sessions.some((s) => s.session.id === unreadable)
      && <Notice tone="attention" title="A session in your account can't be read"
        action={{ label: "Discard it", onClick: () => setQuestion({ title: "Discard that session?", confirmLabel: "Discard",
          body: "It can't be opened on any device, and no new session can be saved to your account while it is there. This can't be undone.",
          run: () => store.discardUnreadable(unreadable).then((r) => r && { ...r, message: "Discarding it needs a connection. Try again when you are online." }) }) }}>
        It is still open and blocks a new one. Discard it to go on.</Notice>}
    {sessions.map((held) => <SessionNotices key={held.session.id} held={held} store={store} shown={held.session.id === shownId}
      onAsk={setQuestion} onRefusal={setRefusal} />)}
    <AnimatePresence>
      {question && <ConfirmSheet key="question" title={question.title} confirmLabel={question.confirmLabel} destructive
        onConfirm={() => { void run(question.run); }} onCancel={() => setQuestion(null)}>{question.body}</ConfirmSheet>}
    </AnimatePresence>
  </>;
}

function SessionNotices({ held, store, shown, onAsk, onRefusal }: {
  held: LocalTrainingSession; store: TrainingStore; shown: boolean;
  onAsk: (question: Question) => void; onRefusal: (refusal: Refusal) => void;
}) {
  const { session, blocked, conflicts } = held;
  const message = blocked === null ? null : blockedMessage(blocked);
  const remove = { label: "Remove from this phone", onClick: () => onAsk({ title: "Remove this session from this phone?",
    body: "What is left of it here is gone after this. Your account is not changed.", confirmLabel: "Remove",
    run: () => store.remove(session.id) }) };
  const discard = { label: "Discard this session", onClick: () => onAsk({ title: "Discard this session?",
    body: "Nothing of it is kept as a workout. This can't be undone.", confirmLabel: "Discard",
    run: () => store.end(session.id, { type: "discard" }) }) };
  // A stand-in for something unreadable has no figures of its own, so it is never named.
  const named = !shown && blocked !== "malformed" ? ` (${nameOf(held)})` : "";
  return <>
    {message && <Notice tone="attention" title={`${message.title}${named}`}
      action={message.way === "remove" ? remove : message.way === "discard" ? discard : undefined}>{message.body}</Notice>}
    {/* One message says it all for a session that takes nothing more; its changes are on the screen below. */}
    {message?.way !== "remove" && conflicts.map((conflict) => {
      const { title, body } = conflictMessage(conflict, session);
      return <Notice key={conflict.op.opId} tone="attention" title={`${title}${named}`}
        action={{ label: "OK", ariaLabel: `OK, hide: ${title}`,
          onClick: () => { void store.dismissConflict(session.id, conflict.op.opId).then(onRefusal); } }}>{body}</Notice>;
    })}
  </>;
}
