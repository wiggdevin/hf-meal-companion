// log_water: adds water to the day's cups; Undo applies the inverse delta while after/afterRev match.
import { z } from "zod";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import { cupsLabel, wholeCups } from "@/lib/water";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { addLocalDays, dayArgs, FAST_PATH_ARGUMENT_CONFIDENCE, measuredNumber, mlOf, type MissingArgs } from "@/lib/coach/intent-args";

const input = z.object({ kind: z.literal("log_water"), date: localDate().optional(), ml: z.number().int().min(1).max(3000) });
type Types = {
  kind: "log_water"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "log_water"; date?: string; ml: number };
  token: { kind: "log_water"; date: string; cups: number; after?: number; afterRev?: number };
  intentArgs: MissingArgs & { ml?: number; dayOffset?: number };
};

export const logWater: ActionSpec<Types> = {
  kind: "log_water", input,
  wire: { named: ["date"], numbers: ["ml"], fields: { ml: z.number().int().min(0).max(3000) } },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("log_water"), date: z.string().regex(LOCAL_DATE).optional(), ml: z.number().int().min(1).max(3000) }),
  ground: async (a) => wholeCups(a.ml) === 0
    ? clarify(`That is under half a cup (about ${a.ml} ml), so I did not log it. Say "log 1 cup" if you want it counted.`)
    : passThrough(a),
  history: (a) => `${a.date ? ` ${a.date}` : ""} ${cupsLabel(wholeCups(a.ml))}`,
  prompt: { rank: 70, lines: [
    "  log_water { date?, numericArgs: [ml] } — water you drank. log_weight { date?,",
    "    numericArgs: [kg] } — your weigh-in.",
  ] },
  example: { rank: 30, lines: () => [
    '  User: "log 2 cups of water"',
    '  Final: { "kind": "final", "text": "Logged 2 cups (16 oz) of water.", "actions": [{ "kind": "log_water", "numericArgs": [480] }] }',
  ] },
  intent: {
    extract: ({ numbers, raw, message }) => {
      const measured = measuredNumber(["cup", "ml", "oz"], numbers, raw);
      const ml = mlOf(measured.candidate);
      const day = dayArgs(message, [-1]);
      const missing = [
        ...(ml === undefined || measured.confidence < FAST_PATH_ARGUMENT_CONFIDENCE ? ["ml"] : []),
        ...(day.missing ?? []),
      ];
      return {
        args: { ...(ml === undefined ? {} : { ml }), ...(day.dayOffset === undefined ? {} : { dayOffset: day.dayOffset }), ...(missing.length ? { missing } : {}) },
        argConfidence: { ...(ml === undefined ? {} : { ml: measured.confidence }), ...day.argConfidence },
      };
    },
  },
  fastPath: {
    candidate: (args, today) => args.ml === undefined || wholeCups(args.ml) === 0 ? null
      : { kind: "log_water", ml: Math.round(args.ml), ...(args.dayOffset ? { date: addLocalDays(today, args.dayOffset) } : {}) },
    reply: (a) => `Logging ${cupsLabel(wholeCups(a.ml))} of water.`,
  },
  card: { title: (a) => `Logged ${cupsLabel(wholeCups(a.ml))} of water`, pending: (a) => `Logging ${cupsLabel(wholeCups(a.ml))} of water` },
};
