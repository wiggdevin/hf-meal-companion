// set_day_type: makes dates rest days or training days for the food, or puts them back on the schedule, as the day type menu on Today does.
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
const DAYS_BACK = 14, DAYS_AHEAD = 60, MAX_DAYS = 14;
type Types = {
  kind: "set_day_type"; input: { kind: "set_day_type"; date?: string; through?: string; dayAs: DayAs };
  /** `workouts`: what the training plan has on those days. It stays there. */
  action: GroundedBase & { kind: "set_day_type"; dates: string[]; dayAs: DayAs; workouts?: { date: string; name: string }[] };
  token: { kind: "set_day_type"; days: { date: string; previous: DayType | null; written: DayType | null }[] };
};
const what = ({ dates, dayAs }: { dates: string[]; dayAs: DayAs }) => {
  const one = dates.length === 1, when = one ? dayLabel(dates[0]) : `${dayLabel(dates[0])} to ${dayLabel(dates.at(-1)!)}`;
  return `${when} ${dayAs === "schedule" ? "back on your schedule" : one ? `as a ${dayAs} day` : `as ${dayAs} days`}`;
};
/** "2026-11-31" is no day. */
const isDay = (date: string) => { const at = new Date(`${date}T12:00:00Z`); return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(date); };
/** A workout that the same answer moves away does not stay there, nor on the same weekday later when it moves every week. */
const movedAway = (asked: readonly { kind: string }[]) => {
  const moves = asked.flatMap((a) => { const { moves = [], everyWeek } = a as { moves?: { from: string }[]; everyWeek?: boolean }; return a.kind === "move_workout" ? moves.map(({ from }) => ({ from, everyWeek })) : []; });
  return (date: string) => moves.some(({ from, everyWeek }) => date === from || (everyWeek && date > from && (Date.parse(date) - Date.parse(from)) % (7 * 86_400_000) === 0));
};

export const setDayType: ActionSpec<Types> = {
  kind: "set_day_type",
  input: z.object({ kind: z.literal("set_day_type"), date: localDate().optional(), through: localDate().optional(), dayAs: z.enum(DAYS) }),
  wire: {
    named: ["date", "through"], strings: ["dayAs"], fields: { dayAs: describedEnum(DAYS) },
    // A date that was filled in for the model is not the day that it speaks of.
    candidate: ({ kind, dayAs }, { date, through }) => ({
      kind, ...(date ? { date: writtenDate(date) } : {}), ...(through ? { through: writtenDate(through) } : {}), dayAs: typeof dayAs === "string" ? dayAs.trim().toLowerCase() : dayAs,
    }),
  },
  replay: z.object({
    ...groundedBaseSchema, kind: z.literal("set_day_type"), dates: z.array(z.string().regex(LOCAL_DATE)).min(1).max(MAX_DAYS), dayAs: z.enum(DAYS),
    workouts: z.array(z.object({ date: z.string().regex(LOCAL_DATE), name: z.string().min(1).max(MAX_ROUTINE_NAME) })).max(MAX_DAYS).optional(),
  }),
  ground: async ({ kind, date, through = date, dayAs }, { ports: { training }, asked = [] }) => {
    if (!date || !through || !isDay(date) || !isDay(through) || through < date) return clarify("Which day do you mean? I left your days as they are.");
    const far = training && [date, through].find((d) => d < shiftCalendarDay(training.today, -DAYS_BACK) || d > shiftCalendarDay(training.today, DAYS_AHEAD));
    if (far) return clarify(`${dayLabel(far)} is too far away for me to change, so nothing changed. I can set a day from ${DAYS_BACK} days ago to ${DAYS_AHEAD} days from now.`);
    const dates = Array.from({ length: MAX_DAYS }, (_, i) => shiftCalendarDay(date, i)).filter((d) => d <= through);
    if (dates.at(-1) !== through) return clarify(`I can set ${MAX_DAYS} days at once, so nothing changed. Which ones come first?`);
    const moved = movedAway(asked), stays = (d: { date: string; workout: string | null }) => d.workout && training && d.date >= training.today && dates.includes(d.date) && !moved(d.date);
    const workouts = dayAs === "rest" ? (training?.plan?.days ?? []).flatMap((d) => (stays(d) ? [{ date: d.date, name: d.workout! }] : [])) : [];
    return act((actionId) => ({ kind, dates, dayAs, ...(workouts.length ? { workouts } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.dates.length > 1 ? `${a.dates[0]} to ${a.dates.at(-1)}` : a.dates[0]} ${a.dayAs}`,
  card: { title: (a) => `Set ${what(a)}`, pending: (a) => `Setting ${what(a)}` },
};
