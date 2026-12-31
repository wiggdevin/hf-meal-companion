import { z } from "zod";
import type { SharedWorkout } from "@/lib/social/workout";
import { MAX_EXERCISE_NAME, MAX_EXERCISES, MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { PROGRAM_LIBRARY } from "@/lib/training/program-library";
import { exerciseKey } from "@/lib/training/shared";

/** Others read these names as one line, so a character that nobody sees, or that turns the text around, is taken out. The joiner (200d) stays
 *  in an emoji, which is made with it. */
const line = (max: number) => z.string().transform((s) => s.replace(/\s+/gu, " ").replace(/\u200d(?!\p{Extended_Pictographic})|(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}\p{Co}]/gu, "").trim())
  .pipe(z.string().max(max).regex(/[^\p{C}\p{Z}\p{M}]/u));
const name = line(MAX_ROUTINE_NAME);
/** The same limits as a routine, because who reads the post can save it as one. */
const exercises = z.array(line(MAX_EXERCISE_NAME)).min(1).max(MAX_EXERCISES)
  .refine((list) => new Set(list.map(exerciseKey)).size === list.length, "An exercise is in this workout twice.");

/** The workout or program of a new post. A program is one of the app's own, so its names come from the app and not from the request. */
export const workoutField = z.object({
  name, days: z.array(z.object({ name, exercises })).min(1).max(4),
  program: z.object({
    templateId: z.enum(PROGRAM_LIBRARY.map((t) => t.id)), equipment: z.enum(["gym", "dumbbells", "bodyweight"]),
    minutes: z.union([z.literal(25), z.literal(35), z.literal(45)]),
  }).optional(),
}).transform(({ name, days, program }, ctx): SharedWorkout => {
  const template = program && PROGRAM_LIBRARY.find((t) => t.id === program.templateId);
  if (!program || !template) {
    if (days.length === 1) return { name, days: [{ name, exercises: days[0].exercises }] };
    ctx.addIssue({ code: "custom", message: "A workout has one day." });
    return z.NEVER;
  }
  if (template.allowedDays.some((n) => n === days.length) && template.equipment.includes(program.equipment)) {
    return { name: template.name, days: days.map((d, i) => ({ name: template.days[i].name, exercises: d.exercises })), program };
  }
  ctx.addIssue({ code: "custom", message: "This program does not come with these days or this equipment." });
  return z.NEVER;
});
