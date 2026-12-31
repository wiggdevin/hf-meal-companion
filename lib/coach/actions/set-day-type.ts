// set_day_type: makes one date a rest day or a training day for the food, or puts it back on the schedule, as the day type menu on Today does.
import { z } from "zod";
import { dayLabel } from "@/lib/coach/actions/copy";
import { describedEnum, groundedBaseSchema, LOCAL_DATE, localDate, writtenDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import type { DayType } from "@/lib/types";

const DAYS = ["rest", "training", "schedule"] as const;
type DayAs = (typeof DAYS)[number];
const DAYS_BACK = 14, DAYS_AHEAD = 60;
type Types = {
  kind: "set_day_type"; input: { kind: "set_day_type"; date: string; dayAs: DayAs };
  /** `workout`: what the training plan has on that day. It stays there. */
  action: GroundedBase & { kind: "set_day_type"; date: string; dayAs: DayAs; workout?: string };
  token: { kind: "set_day_type"; date: string; previous: DayType | null; written: DayType | null };
};
const what = (a: { date: string; dayAs: DayAs }) => `${dayLabel(a.date)} ${a.dayAs === "schedule" ? "back on your schedule" : `as a ${a.dayAs} day`}`;

export const setDayType: ActionSpec<Types> = {
  kind: "set_day_type",
  input: z.object({ kind: z.literal("set_day_type"), date: localDate(), dayAs: z.enum(DAYS) }),
  wire: {
    named: ["date"], strings: ["dayAs"], fields: { dayAs: describedEnum(DAYS) },
    candidate: ({ kind, date, dayAs }) => ({ kind, date: writtenDate(date), dayAs: typeof dayAs === "string" ? dayAs.trim().toLowerCase() : dayAs }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("set_day_type"), date: z.string().regex(LOCAL_DATE), dayAs: z.enum(DAYS), workout: z.string().min(1).max(MAX_ROUTINE_NAME).optional() }),
  ground: async ({ kind, date, dayAs }, { ports: { training } }) => {
    if (training && (date < shiftCalendarDay(training.today, -DAYS_BACK) || date > shiftCalendarDay(training.today, DAYS_AHEAD))) {
      return clarify(`${dayLabel(date)} is too far away for me to change, so nothing changed. I can set a day from ${DAYS_BACK} days ago to ${DAYS_AHEAD} days from now.`);
    }
    const workout = dayAs === "rest" && training && date >= training.today ? training.plan?.days.find((d) => d.date === date)?.workout : undefined;
    return act((actionId) => ({ kind, date, dayAs, ...(workout ? { workout } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.date} ${a.dayAs}`,
  card: { title: (a) => `Set ${what(a)}`, pending: (a) => `Setting ${what(a)}` },
};
