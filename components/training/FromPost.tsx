"use client";
import { useEffect } from "react";
import type { AccountHandle } from "@/lib/device/account";
import { todayIso } from "@/lib/settings/date";
import type { SharedWorkout } from "@/lib/social/workout";
import { readActiveProgram } from "@/lib/training/active-program";
import { takeFromPost } from "@/lib/training/from-post";
import { buildProgramFromTemplate, type ProgramDoc } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import type { TrainingStore } from "./store";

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

/** Starts the workout, or opens the program, that someone chose under a post in Community. It stands on the page once the sessions of this
 *  phone are read, so `live` tells whether one is open. */
export default function FromPost({ h, store, live, onProgram, onProblem }: {
  h: AccountHandle; store: TrainingStore; live: boolean; onProgram: (offer: Offer) => void; onProblem: (text: string) => void;
}) {
  useEffect(() => {
    const workout = takeFromPost(h);
    if (!workout) return;
    if (workout.program) {
      const offer = programOf(h, workout);
      if (offer) onProgram(offer); else onProblem("This program is from a newer version of the app. Close the app and open it again.");
    } else if (live) onProblem(`A session is open already. Finish or discard it, then start “${workout.name}” from the post again.`);
    else {
      void store.startRoutine(Intl.DateTimeFormat().resolvedOptions().timeZone, workout.name, workout.days[0].exercises)
        .then((why) => { if (why) onProblem(why.message); });
    }
    // Once each time that Train opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}
