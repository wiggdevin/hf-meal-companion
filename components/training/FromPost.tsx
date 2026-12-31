"use client";
import { useState } from "react";
import WorkoutList from "@/components/social/WorkoutList";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Notice from "@/components/ui/Notice";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { SharedWorkout } from "@/lib/social/workout";
import { readActiveProgram } from "@/lib/training/active-program";
import { dropFromPost, readFromPost } from "@/lib/training/from-post";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import { focusAfter } from "./place";
import { isLive, type TrainingStore } from "./store";

type Offer = { template: ProgramTemplate; start: ProgramDoc };
/** The exercises are its author's. The start, the weekdays and how hard it is are those of who sets it up. Null for one that this version of
 *  the app does not know. */
function programOf(h: AccountHandle, { days, program }: SharedWorkout): Offer | null {
  const template = PROGRAM_LIBRARY.find((t) => t.id === program?.templateId), count = template?.allowedDays.find((n) => n === days.length);
  if (!program || !template || !count) return null;
  const { equipment, minutes } = program, held = readActiveProgram(h);
  const doc = buildProgramFromTemplate(template.id, { today: todayIso(), equipment, days: count, level: held?.level, lengthMinutes: minutes, held });
  return { template, start: { ...doc, days: doc.days.map((d, i) => ({ ...d, exercises: [...days[i].exercises] })) } };
}

/** What someone chose under a post in Community. Nothing starts by itself: it waits for a press here, and first for a session that is `live`.
 *  `free`: the page shows no session and no form. */
export default function FromPost({ h, store, live, free, onStart, onProgram, next }: {
  h: AccountHandle; store: TrainingStore; live: boolean; free: boolean; onStart: () => void; onProgram: (offer: Offer & { onTaken: () => void }) => void;
  /** Where the keyboard goes on when this has gone. */
  next: () => HTMLElement | null;
}) {
  const [workout, setWorkout] = useState(() => readFromPost(h));
  const [starting, setStarting] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const drop = () => { dropFromPost(h); setWorkout(null); };
  const setUp = () => {
    const offer = workout && programOf(h, workout);
    if (offer) onProgram({ ...offer, onTaken: drop }); else setProblem("This program is from a newer version of the app. Close the app and open it again.");
  };
  if (!workout) return null;
  if (live) return <Notice tone="info" title={`“${workout.name}” from the post is here when this session is done`} onDismiss={drop} />;
  if (!free) return null;

  async function start({ name, days }: SharedWorkout) {
    const before = new Set(store.snapshot().sessions?.map((s) => s.session.id));
    onStart(); setStarting(true); setProblem(null);
    const why = await store.startRoutine(Intl.DateTimeFormat().resolvedOptions().timeZone, name, days[0].exercises);
    setStarting(false);
    if (why) setProblem(why.message);
    // Another session can be in the way. That one is on the page by then, and this waits for it.
    else if (store.snapshot().sessions?.some((s) => isLive(s.session) && s.session.kind === "lift" && !before.has(s.session.id))) drop();
  }
  return (
    <CardFrame as="section" title="From Community" aria-label="From Community">
      <div className="mt-2 flex flex-col gap-3">
        <WorkoutList workout={workout} />
        {problem && <Notice tone="error" title={problem} />}
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="md" status={starting ? "pending" : "idle"} onClick={() => { if (workout.program) setUp(); else if (!starting) void start(workout); }}>
            {workout.program ? "Set up this program" : "Start this workout"}</Button>
          <Button variant="ghost" size="md" onClick={(e) => { focusAfter(e.currentTarget, next()); drop(); }}>Not now</Button>
        </div>
      </div>
    </CardFrame>
  );
}
