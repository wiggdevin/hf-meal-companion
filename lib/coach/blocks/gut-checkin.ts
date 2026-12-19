// Gut check-in card schema and hydrator; the user's tap applies log_gut.
import { z } from "zod";

export const GUT_STATES = ["good", "iffy", "flare"] as const;
export type GutState = (typeof GUT_STATES)[number];
export const gutCheckinBlockV1Schema = z.object({
  kind: z.literal("gut_checkin"), v: z.literal(1), id: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();
export type GutCheckinBlockV1 = z.infer<typeof gutCheckinBlockV1Schema>;
export function hydrateGutCheckin(id: string, args: { date?: string }, today: string): GutCheckinBlockV1 | null {
  const date = args.date ?? today;
  return date > today ? null : { kind: "gut_checkin", v: 1, id, date };
}
