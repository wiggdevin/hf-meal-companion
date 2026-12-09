/**
 * F-031: the gut check-in card. The model calls `gut_checkin` when the person mentions how their
 * gut is or asks to log a check-in; the server hydrates this block and the phone shows Good / Iffy
 * / Flare (components/coach/blocks/gut_checkin.tsx). The tap is the only write: it applies a
 * `log_gut` action (lib/coach/actions/log-gut.ts). The three states are the `gut_log.state` values
 * every reader expects (the coach's get_recent_gut_log, lib/summary.ts, the Week page).
 *
 * Pure. No I/O.
 */
import { z } from "zod";

export const GUT_STATES = ["good", "iffy", "flare"] as const;
export type GutState = (typeof GUT_STATES)[number];

export const gutCheckinBlockV1Schema = z.object({
  kind: z.literal("gut_checkin"),
  v: z.literal(1),
  id: z.string().min(1),
  /** The day the check-in is for: the turn's day, or an earlier day the person named. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
export type GutCheckinBlockV1 = z.infer<typeof gutCheckinBlockV1Schema>;

/** The card for `date` (default `today`). A day after today has no check-in yet: null. */
export function hydrateGutCheckin(
  id: string, args: { date?: string }, today: string,
): GutCheckinBlockV1 | null {
  const date = args.date ?? today;
  return date > today ? null : { kind: "gut_checkin", v: 1, id, date };
}
