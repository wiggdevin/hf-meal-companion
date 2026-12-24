// move_workout: puts one planned workout on another day of the plan that the person's phone holds.
import { z } from "zod";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, weekdayName } from "@/lib/coach/actions/copy";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { MoveReceipt } from "@/lib/training/move-client";
import { askProblem, moveProblem } from "@/lib/training/moves";
import { shiftCalendarDay } from "@/lib/today/calendar";

const input = z.object({ kind: z.literal("move_workout"), from: localDate(), to: localDate(), everyWeek: z.boolean().optional() });
type Types = {
  kind: "move_workout"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "move_workout"; from: string; to: string; everyWeek?: boolean; workout: string };
  token: { kind: "move_workout" } & MoveReceipt;
};
const target = (a: Types["action"]) => a.everyWeek ? `${weekdayName(a.to)}s` : dayLabel(a.to);
/** "once", or left out, is one time. Any other word is no answer to go by. */
const weekly = (repeat: unknown) => repeat === undefined || repeat === "once" ? {} : repeat === "weekly" ? { everyWeek: true } : null;

export const moveWorkout: ActionSpec<Types> = {
  kind: "move_workout", input,
  wire: {
    named: ["from"], strings: ["to", "repeat"], fields: { to: z.string(), repeat: describedEnum(["once", "weekly"]) },
    candidate: ({ repeat, ...c }) => { const every = weekly(repeat); return every && { ...c, from: c.from ?? c.date, ...every }; },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("move_workout"), from: z.string().regex(LOCAL_DATE), to: z.string().regex(LOCAL_DATE),
    everyWeek: z.boolean().optional(), workout: z.string().min(1).max(MAX_ROUTINE_NAME) }),
  ground: async (value, { ports: { training } }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so I moved nothing.");
    const on = (date: string) => training.plan?.days.find((d) => d.date === date)?.workout ?? null, wrong = askProblem(value);
    if (wrong) return clarify(`I moved nothing. ${wrong}`);
    // For every week, the first one that has it: this week's can stand on another day already.
    const workout = (value.everyWeek ? [0, 7, 14, 21] : [0]).map((days) => on(shiftCalendarDay(value.from, days))).find((name) => name !== null);
    if (!workout) return clarify(`Your plan has no workout on ${dayLabel(value.from)}, so I moved nothing. Which one do you mean?`);
    const problem = value.everyWeek ? null : moveProblem(value, workout, on(value.to), training.today);
    return problem ? clarify(`I did not move ${workout}. ${problem}`) : act((actionId) => ({ ...value, workout, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.workout} ${a.from} → ${a.to}${a.everyWeek ? " every week" : ""}`,
  prompt: { rank: 130, lines: [
    "  move_workout { from, stringArgs: [to, repeat] } — move a planned workout to another day.",
    "    Both are YYYY-MM-DD. Call get_training first and take them from its `plan`. repeat is",
    "    \"weekly\" only when they mean every week from now on, else \"once\". When a workout stands on",
    "    the new day, the two change places: say so. A missed workout needs a free day. To move",
    "    several, start with the last one. It moves a day in the plan, never a clock time or a",
    "    workout they did.",
  ] },
  example: { rank: 130, lines: () => [
    '  User: "I can\'t train Monday, do it Tuesday"',
    '  After get_training shows Upper Body on that Monday and no workout on that Tuesday:',
    '  Final: { "kind": "final", "text": "Moved Upper Body to Tuesday.", "actions": [{ "kind": "move_workout", "from": "<that Monday>", "stringArgs": ["<that Tuesday>", "once"] }] }',
  ] },
  card: { title: (a) => `Moved ${a.workout} to ${target(a)}`, pending: (a) => `Moving ${a.workout} to ${target(a)}` },
};
