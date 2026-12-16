"use client";

import type { LocalTrainingSession } from "@/lib/training/sessions-client";
import { blockedMessage } from "@/lib/training/messages";
import LiveLift from "./LiveLift";
import LiveRun from "./LiveRun";
import SessionReview from "./SessionReview";
import { isLive, type TrainingStore } from "./store";

/** One session: live, or over and open to correction. Loaded only when there is one to show. */
export default function SessionView({ store, held, onFinished, onDiscarded, onClose }: {
  store: TrainingStore; held: LocalTrainingSession; onFinished: () => void; onDiscarded: () => void; onClose: () => void;
}) {
  const { session, blocked } = held;
  // Nothing more goes through: the figures, the refused ones too, stay readable until the person removes the session.
  const closed = blocked !== null && blockedMessage(blocked).way === "remove";
  if (!isLive(session) || closed) return <SessionReview store={store} session={held.recorded} conflicts={held.conflicts}
    readOnly={closed} synced={held.sync === "synced"} onClose={isLive(session) ? undefined : onClose} />;
  const Live = session.kind === "lift" ? LiveLift : LiveRun;
  return <Live store={store} session={session} onFinished={onFinished} onDiscarded={onDiscarded} />;
}
