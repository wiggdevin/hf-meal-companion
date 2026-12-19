// shift_schedule: moves one date's slots (all or remaining) by signed minutes.
import { z } from "zod";
import type { SlotId } from "@/lib/coach/types";
import type { FoodComponent } from "@/lib/types";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { direction } from "@/lib/coach/actions/copy";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { addLocalDays, choiceConfidence, dayArgs, FAST_PATH_ARGUMENT_CONFIDENCE, measuredNumber, minutesOf, type MissingArgs } from "@/lib/coach/intent-args";

const minutes = () => z.number().int().min(-720).max(720).refine((v) => v !== 0);
const scope = () => z.enum(["all", "remaining"]);
const input = z.object({ kind: z.literal("shift_schedule"), date: localDate(), minutes: minutes(), scope: scope() });

type Types = {
  kind: "shift_schedule"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "shift_schedule"; date: string; minutes: number; scope: "all" | "remaining" };
  token: { kind: "shift_schedule"; date: string; slots: { slot: SlotId; baseMealId: string | null; planned: FoodComponent[]; previousTime: string | null; time?: string }[] };
  intentArgs: MissingArgs & { minutes?: number; direction: "later" | "earlier"; scope: "all" | "remaining" | "one_slot"; dayOffset?: number };
};

export const shiftSchedule: ActionSpec<Types> = {
  kind: "shift_schedule", input,
  wire: { named: ["date"], numbers: ["minutes"], strings: ["scope"], fields: { minutes: z.number().int().min(-720).max(720), scope: describedEnum(["all", "remaining"]) } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("shift_schedule"), date: z.string().regex(LOCAL_DATE), minutes: minutes(), scope: scope() }),
  ground: async (value) => passThrough(value),
  history: (a) => ` ${a.date} ${a.minutes} min ${a.scope}`,
  prompt: { rank: 50, lines: [
    "  shift_schedule { date, numericArgs: [minutes], stringArgs: [scope] } — move that date's",
    "    slots by signed minutes. Use",
    "    scope remaining when you woke late or mean meals you have not eaten; all only when you",
    "    explicitly mean every slot. Name the new times in the reply.",
  ] },
  example: { rank: 20, lines: (ctx) => [
    '  User: "I woke up late, move all my meals by 30 minutes"',
    `  Final: { "kind": "final", "text": "Moved your remaining meals 30 minutes later. They are now at 13:30, 17:00 and 20:00.", "actions": [{ "kind": "shift_schedule", "date": "${ctx.today}", "numericArgs": [30], "stringArgs": ["remaining"] }] }`,
  ] },
  intent: {
    extract: ({ numbers, raw, message }) => {
      const measured = measuredNumber(["min", "hour"], numbers, raw);
      const mins = minutesOf(measured.candidate);
      const day = dayArgs(message, [1]);
      const missing = [
        ...(mins === undefined || measured.confidence < FAST_PATH_ARGUMENT_CONFIDENCE ? ["minutes"] : []),
        ...(raw.scope.choice === "one_slot" ? ["slot"] : []), ...(day.missing ?? []),
      ];
      return {
        args: {
          ...(mins === undefined ? {} : { minutes: mins }), ...(day.dayOffset === undefined ? {} : { dayOffset: day.dayOffset }),
          direction: raw.direction.choice, scope: raw.scope.choice, ...(missing.length ? { missing } : {}),
        },
        argConfidence: {
          ...(mins === undefined ? {} : { minutes: measured.confidence }),
          direction: choiceConfidence(raw.direction), scope: choiceConfidence(raw.scope), ...day.argConfidence,
        },
      };
    },
  },
  fastPath: {
    candidate: (args, today) => args.minutes === undefined || args.scope === "one_slot" ? null : {
      kind: "shift_schedule", date: args.dayOffset ? addLocalDays(today, args.dayOffset) : today,
      minutes: args.direction === "earlier" ? -Math.abs(args.minutes) : Math.abs(args.minutes),
      scope: args.scope ?? "remaining",
    },
    reply: (a) => `Moving your ${a.scope === "remaining" ? "remaining" : "planned"} meals ${Math.abs(a.minutes)} minutes ${a.minutes < 0 ? "earlier" : "later"}.`,
  },
  card: {
    title: (a) => `Moved ${a.scope === "all" ? "all" : "remaining"} meals ${direction(a.minutes)}`,
    pending: (a) => `Moving ${a.scope === "all" ? "all" : "remaining"} meals ${direction(a.minutes)}`,
  },
};
