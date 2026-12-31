/** What someone does with a workout from a post. Loaded when they ask for it, because it brings a part of Train along. */
import { createTrainingStore } from "@/components/training/store";
import type { AccountHandle } from "@/lib/device/account";
import { uuidV5 } from "@/lib/foods/uuid5";
import { todayIso } from "@/lib/settings/date";
import type { SharedWorkout } from "@/lib/social/workout";
import { readActiveProgram } from "@/lib/training/active-program";
import { buildProgramFromTemplate, type ProgramDayDoc, type ProgramDoc } from "@/lib/training/program-builder";
import { PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import { saveRoutine } from "@/lib/training/routines-client";
import * as sessions from "@/lib/training/sessions-client";
import type { Equipment } from "@/lib/training/strength-program";

/** One routine for each post, so saving it twice does not make a second one. */
const ROUTINE_NS = "6d0f4c1e-52a7-4f0a-9a53-0b6c6f0f7a11";
export type SharedProgram = { h: AccountHandle; template: ProgramTemplate; start: ProgramDoc };
export const UNKNOWN_PROGRAM = { tone: "info", text: "This program is from a newer version of the app. Close the app and open it again." } as const;

async function start(h: AccountHandle, name: string, exercises: readonly string[], bodyweight = false, planDate: string | null = null) {
  // The store says nothing about a session that is in the way, because Train shows it. This page does not.
  let started = false;
  const client = { ...sessions, startTrainingSession: async (...input: Parameters<typeof sessions.startTrainingSession>) => {
    const made = await sessions.startTrainingSession(...input);
    started = true;
    return made;
  } };
  const refused = await createTrainingStore(h, client)
    .startRoutine(Intl.DateTimeFormat().resolvedOptions().timeZone, name, exercises, bodyweight, planDate);
  if (refused) return { tone: "error" as const, text: refused.message };
  return started ? "train" : { tone: "attention" as const, text: "Another session is in progress. Finish or discard it in Train first." };
}
export const startWorkout = (h: AccountHandle, { name, days }: SharedWorkout) => start(h, name, days[0].exercises);
/** A run is not timed by the app: Train asks for it when it is done. */
export const startProgramDay = async (h: AccountHandle, day: ProgramDayDoc, equipment: Equipment) =>
  day.kind === "run" ? "train" : start(h, day.name, day.exercises, equipment === "bodyweight", todayIso());

export async function saveWorkout(h: AccountHandle, postId: string, { name, days }: SharedWorkout) {
  const { state } = await saveRoutine(h, { id: await uuidV5(ROUTINE_NS, postId), baseRev: 0, name, exercises: days[0].exercises });
  switch (state) {
    case "saved": return { tone: "success", text: "Saved to your routines. You find it in Train." } as const;
    case "conflict": return { tone: "info", text: "You saved this before and changed it since. Your own version stays." } as const;
    case "offline": return { tone: "error", text: "Saving a routine needs a connection." } as const;
    case "failed": return { tone: "error", text: "We could not confirm that this was saved. Try again: it is not saved twice." } as const;
  }
}

/** The exercises are its author's. The start, the weekdays and how hard it is are those of who sets it up. Null for one that this version of
 *  the app does not know. */
export function programOf(h: AccountHandle, { days, program }: SharedWorkout): SharedProgram | null {
  const template = PROGRAM_LIBRARY.find((t) => t.id === program?.templateId), count = template?.allowedDays.find((n) => n === days.length);
  if (!program || !template || !count) return null;
  const { equipment, minutes } = program, held = readActiveProgram(h);
  const doc = buildProgramFromTemplate(template.id, { today: todayIso(), equipment, days: count, level: held?.level, lengthMinutes: minutes, held });
  return { h, template, start: { ...doc, days: doc.days.map((d, i) => ({ ...d, exercises: [...days[i].exercises] })) } };
}
