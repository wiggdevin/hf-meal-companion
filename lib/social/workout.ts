/** A workout or a program in a post: names of days and exercises, and nothing about the person who trains by it. */
import type { ProgramDoc, SessionLengthMinutes } from "@/lib/training/program-builder";
import type { ProgramTemplateId } from "@/lib/training/program-library";
import type { Equipment } from "@/lib/training/strength-program";

export type SharedDay = { name: string; exercises: string[] };
/** One day is a workout. More days are a program, with what the app needs to set it up for someone else. */
export type SharedWorkout = {
  name: string; days: SharedDay[];
  program?: { templateId: ProgramTemplateId; equipment: Equipment; minutes: SessionLengthMinutes };
};

export const workoutOfRoutine = ({ name, exercises }: SharedDay): SharedWorkout => ({ name, days: [{ name, exercises: [...exercises] }] });
/** The days as they stand in the program. The weekdays, the start, what was moved or changed for one date and how experienced its owner is
 *  stay with its owner. A race plan is made from what its owner runs now, for one date, so it is null. */
export const workoutOfProgram = ({ name, templateId, equipment, minutesPerSession: m, days }: ProgramDoc): SharedWorkout | null => templateId === "race" ? null : {
  name, days: days.map((d) => ({ name: d.name, exercises: [...d.exercises] })),
  program: { templateId, equipment, minutes: m === 25 || m === 45 ? m : 35 },
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const NEEDS: Record<Equipment, string> = { gym: "Gym", dumbbells: "Dumbbells", bodyweight: "No equipment" };
/** "6 exercises", or "3 days a week · Dumbbells · 35 min". */
export const workoutSize = ({ days, program }: SharedWorkout): string => program
  ? `${days.length} days a week · ${NEEDS[program.equipment]} · ${program.minutes} min`
  : count(days[0]?.exercises.length ?? 0, "exercise");
/** Every word of it, one day a line. */
export const workoutLines = ({ name, days, program }: SharedWorkout): string[] =>
  [name, ...days.map((d) => (program ? `${d.name}: ` : "") + d.exercises.join(", "))];

const isText = (v: unknown): v is string => typeof v === "string";
/** For what this phone kept: an earlier version of the app can have written it. */
export function isSharedWorkout(v: unknown): v is SharedWorkout {
  const w = v as SharedWorkout | null;
  return isText(w?.name) && Array.isArray(w.days) && w.days.length > 0 && w.days.every((d) => isText(d?.name) && Array.isArray(d.exercises) && d.exercises.every(isText));
}
