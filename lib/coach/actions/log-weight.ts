// log_weight: records a weigh-in in kg (prompt line is shared with log_water).
import { z } from "zod";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { addLocalDays, dayArgs, FAST_PATH_ARGUMENT_CONFIDENCE, kgOf, measuredNumber, type MissingArgs } from "@/lib/coach/intent-args";

const input = z.object({ kind: z.literal("log_weight"), date: localDate().optional(), kg: z.number().min(20).max(400) });
type Types = {
  kind: "log_weight"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "log_weight"; date?: string; kg: number };
  /** `lb` is what the action wrote, `choices` the person's settings then, `targets` what the targets rested on before, `made` the
   *  revision after it when the server answered; older cards have none. */
  token: { kind: "log_weight"; date: string; previousLb: number | null; lb?: number; choices?: string; targets?: string; made?: string; tz: string };
  intentArgs: MissingArgs & { kg?: number; dayOffset?: number };
};

export const logWeight: ActionSpec<Types> = {
  kind: "log_weight", input,
  wire: { named: ["date"], numbers: ["kg"], fields: { kg: z.number().min(0).max(400) } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("log_weight"), date: z.string().regex(LOCAL_DATE).optional(), kg: z.number().min(20).max(400) }),
  ground: async (a) => passThrough(a),
  history: (a) => `${a.date ? ` ${a.date}` : ""} ${a.kg} kg`,
  example: { rank: 40, lines: () => [
    '  User: "I weigh 128 lb"',
    '  Final: { "kind": "final", "text": "Logged 58.1 kg.", "actions": [{ "kind": "log_weight", "numericArgs": [58.1] }] }',
  ] },
  intent: {
    extract: ({ numbers, raw, message }) => {
      const measured = measuredNumber(["kg", "lb"], numbers, raw);
      const kg = kgOf(measured.candidate);
      const day = dayArgs(message, [-1]);
      const missing = [...(kg === undefined || measured.confidence < FAST_PATH_ARGUMENT_CONFIDENCE ? ["kg"] : []), ...(day.missing ?? [])];
      return {
        args: { ...(kg === undefined ? {} : { kg }), ...(day.dayOffset === undefined ? {} : { dayOffset: day.dayOffset }), ...(missing.length ? { missing } : {}) },
        argConfidence: { ...(kg === undefined ? {} : { kg: measured.confidence }), ...day.argConfidence },
      };
    },
  },
  fastPath: {
    candidate: (args, today) => args.kg === undefined ? null : { kind: "log_weight", kg: args.kg, date: args.dayOffset ? addLocalDays(today, args.dayOffset) : today },
    reply: (a) => `Logging ${Math.round(a.kg * 10) / 10} kg.`,
  },
  card: { title: (a) => `Weight ${a.kg.toLocaleString()} kg`, pending: (a) => `Logging weight ${a.kg.toLocaleString()} kg` },
};
