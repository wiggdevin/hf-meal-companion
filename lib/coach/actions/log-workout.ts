// log_workout: saves a workout that the person did, with the times worked out here, so that a second try sends the same one.
import { z } from "zod";
import { groundedBaseSchema, localDate, writtenDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, displayName } from "@/lib/coach/actions/copy";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MAX_WORKOUT_KCAL, WORKOUT_MODALITIES, type WorkoutModality } from "@/lib/health/contract";
import { MAX_WORKOUT_MINUTES, MODALITY_LABELS, sameSession, workoutMinutes } from "@/lib/health/workouts";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { distanceText, parseFigure, timeText, toMetres } from "@/lib/training/figures";
import { pastInstantAt } from "@/lib/training/past-instant";
import { MAX_DISTANCE_M } from "@/lib/training/shared";
import { dateInZone } from "@/lib/zoned-time";

const MAX_NAME = 120, DAYS_BACK = 60, MINUTE_MS = 60_000;
/** Two workouts of one kind on a day are one when the lengths are this close and nobody said when the second one was. */
const ABOUT_THE_SAME = 10;
/** 90 km an hour. Faster than that, a figure is wrong. */
const MAX_METRES_A_MINUTE = 1500;
const minutes = z.number().int().min(1).max(MAX_WORKOUT_MINUTES), effort = z.number().int().min(1).max(10), kcal = z.number().min(1).max(MAX_WORKOUT_KCAL), instant = z.iso.datetime({ offset: true });
const input = z.object({ kind: z.literal("log_workout"), date: localDate().optional(), name: z.string().min(1).max(MAX_NAME).optional(), minutes: minutes.optional(), effort: effort.optional(), burned: kcal.optional(),
  at: z.string().max(40).optional(), sport: z.string().max(40).optional(), distance: z.string().max(40).optional(),
  /** Minutes since it ended, for the first of two in one answer (`chainWorkouts`). */
  endedAgo: z.number().int().min(0).optional() });
type Types = {
  kind: "log_workout"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "log_workout"; modality: WorkoutModality; title?: string; start: string; end: string; tz: string; distanceM?: number; unit?: "km" | "mi"; effort?: number; burned?: number };
  token: { kind: "log_workout"; id: string; rev: number };
};

const SPORTS: readonly [RegExp, WorkoutModality][] = [
  [/\b(?:hiit|intervals?|circuits?|tabata|crossfit|sprints?)\b/i, "hiit"], [/\b(?:yoga|pilates|stretch\w*|mobility|recovery|foam roll\w*)\b/i, "recovery"],
  [/\b(?:strength|lift\w*|weights?|gym|(?:upper|lower|full)[- ]body|(?:push|pull|leg) day|legs|bodyweight)\b/i, "strength"],
  [/\b(?:cardio|endurance|run\w*|jog\w*|rid(?:e|ing)|bik\w+|cycl\w+|spin\w*|sw[ia]m\w*|walk\w*|hik\w+|rowing|elliptical|ski\w*)\b/i, "endurance"],
];
const modalityOf = (...texts: (string | undefined)[]): WorkoutModality =>
  texts.flatMap((text) => (text ? SPORTS.find(([words]) => words.test(text))?.[1] ?? [] : []))[0] ?? "other";
/** "9:15", "09:15" or "7 pm", as HH:MM. A bare "7" can be either half of the day. */
function clockOf(text: string): string | null {
  const [, hour, minute = "", half] = /^(\d{1,2})(?::(\d\d))?\s*([ap])?\.?m?\.?$/i.exec(text.trim()) ?? [], h = Number(hour);
  if (!hour || !(minute || half) || Number(minute) > 59 || h > (half ? 12 : 23) || (half && h === 0)) return null;
  return `${String(half ? h % 12 + (/p/i.test(half) ? 12 : 0) : h).padStart(2, "0")}:${minute || "00"}`;
}
/** "5 km", "5k", "3.1 miles" or "1500 m". Undefined for none, null when it cannot be read. */
function distanceOf(text: string): { distanceM: number; unit: "km" | "mi" } | null | undefined {
  if (/^\W*(?:0(?:[.,]0+)?\s*[a-z]*|none|no|n\/a)?\W*$/i.test(text)) return undefined;
  const [, figure, measure] = /^([\d.,]+)\s*(km?|kms|kilomet(?:er|re)s?|mi|miles?|m|met(?:er|re)s?)$/i.exec(text.trim()) ?? [], metres = /^m(?!i)/i.test(measure), value = figure ? parseFigure(metres ? figure.replace(/[.,](?=\d{3}$)/, "") : figure, { min: 0, max: MAX_DISTANCE_M }).value : null;
  if (!value) return null;
  const unit = /^mi/i.test(measure) ? "mi" as const : "km" as const, distanceM = metres ? value : toMetres(value, unit);
  return distanceM <= MAX_DISTANCE_M ? { distanceM, unit } : null;
}
const endedNow = (at?: string) => !at || /^(?:just )?now$/i.test(at.trim());
/** Two that both ended "just now" were done one after the other, in the order of the answer. */
export function chainWorkouts<A extends { kind: string }>(actions: readonly A[], today: string): A[] {
  let since = 0;
  return actions.toReversed().map((a) => {
    const w = a.kind === "log_workout" ? a as A & Types["input"] : null; if (!w?.minutes || !endedNow(w.at) || (w.date ?? today) !== today) return a;
    since += w.minutes; return { ...a, endedAgo: since - w.minutes };
  }).toReversed();
}
type Saved = Types["action"];
const nameOf = (w: { title?: string | null; modality: WorkoutModality }) => w.title ?? MODALITY_LABELS[w.modality];
const whenOf = ({ start, end, tz }: Pick<Saved, "start" | "end" | "tz">) => `${dayLabel(dateInZone(new Date(start), tz) ?? start)}, ${timeText(start, tz)} to ${timeText(end, tz)}`;
const figuresOf = (a: Saved) => [`${workoutMinutes(a)} min`, ...(a.distanceM ? [distanceText(a.distanceM, a.unit ?? "km")] : []), ...(a.effort ? [`effort ${a.effort} of 10`] : []), ...(a.burned ? [`${Math.round(a.burned)} kcal`] : [])];

export const logWorkoutOf: ActionSpec<Types> = {
  kind: "log_workout", input,
  wire: {
    named: ["date", "name"], numbers: ["minutes", "effort", "burned"], strings: ["at", "sport", "distance"],
    fields: { minutes: z.number().int().min(-720).max(720), effort: z.number(), burned: z.number(), at: z.string(), sport: z.string(), distance: z.string() },
    numbersDoc: " with zero placeholders", stringsDoc: ` — "HH:MM" that it started, strength, cardio, intervals, mobility or other, and "5 km" or "3 mi", with empty placeholders`,
    // No date is today for the person, and that is not always the day on their screen.
    candidate: (candidate, { date }) => {
      const { minutes, effort, ...rest } = candidate, felt = typeof effort === "number" ? Math.round(effort) : 0;
      return { ...rest, date: writtenDate(date), ...(typeof minutes === "number" ? { minutes: Math.round(minutes) } : {}), ...(felt >= 1 && felt <= 10 ? { effort: felt } : {}) };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("log_workout"), modality: z.enum(WORKOUT_MODALITIES), title: z.string().min(1).max(MAX_NAME).optional(), start: instant, end: instant, tz: z.string().min(1).max(64),
    distanceM: z.number().min(0).max(MAX_DISTANCE_M).optional(), unit: z.enum(["km", "mi"]).optional(), effort: effort.optional(), burned: kcal.optional() }),
  ground: async (value, { userId, workouts = [], ports: { clock, workoutsOn } }) => {
    const today = clock && dateInZone(clock.now, clock.tz); if (!clock || !today) return clarify("I could not tell the time where you are, so I did not log that workout.");
    const { now, tz } = clock, date = value.date ?? today, title = value.name && displayName(value.name.trim()), it = title ?? "that workout";
    if (date > today) return clarify(`${dayLabel(date)} has not come yet, so I did not log ${it}.`);
    if (date < shiftCalendarDay(today, -DAYS_BACK)) return clarify(`I can log a workout of the last ${DAYS_BACK} days. When was ${it}?`);
    if (!value.minutes) return clarify(`How long did ${it} take? Then I log it.`);
    const said = endedNow(value.at) ? undefined : value.at, time = said && clockOf(said), far = value.distance ? distanceOf(value.distance) : undefined;
    if (far === null) return clarify(`How far was ${it}, in km or miles? Then I log it.`);
    if (far && far.distanceM / value.minutes > MAX_METRES_A_MINUTE) return clarify(`${distanceText(far.distanceM, far.unit)} in ${value.minutes} minutes cannot be right. How far was ${it}, and how long did it take?`);
    if (said ? !time : date !== today) return clarify(`At what time did ${it} start${date === today ? "" : ` on ${dayLabel(date)}`}? Then I log it.`);
    const start = time ? pastInstantAt(date, time, tz, now) : new Date((Math.floor(now.getTime() / MINUTE_MS) - value.minutes - (value.endedAgo ?? 0)) * MINUTE_MS); if (!start) return clarify(`At what time did ${it} start? Then I log it.`);
    const end = new Date(start.getTime() + value.minutes * MINUTE_MS), span = { start: start.toISOString(), end: end.toISOString() }, modality = modalityOf(value.sport, value.name);
    if (end > now) return clarify(`${value.minutes} minutes from ${timeText(span.start, tz)} are not over yet, so I did not log ${it}. When did it start, and how long did it take?`);
    // A watch or Train may have saved it already. When that cannot be read, their word counts, and Undo takes it out.
    const there = await workoutsOn?.(userId, dateInZone(start, tz) ?? date).catch(() => []) ?? [];
    const twin = there.find((w) => sameSession(w, span) || (!time && w.modality === modality && Math.abs(workoutMinutes(w) - value.minutes!) <= ABOUT_THE_SAME));
    if (twin) return clarify(`Your log has ${nameOf(twin)} already: ${whenOf(twin)}. I did not log it twice. ${time ? "" : "If this is another one, tell me when it started. "}To correct that one, take it out first, with Undo on its card or on Body.`);
    if (workouts.some((w) => sameSession(w, span))) return clarify(`${title ?? "One workout"} would be at the same time as another one that you told me about. When did it start?`);
    workouts.push(span);
    return act((actionId) => ({ kind: "log_workout", modality, ...(title ? { title } : {}), ...span, tz, ...(far ?? {}), ...(value.effort ? { effort: value.effort } : {}), ...(value.burned ? { burned: value.burned } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${nameOf(a)}, ${whenOf(a)}, ${figuresOf(a).join(", ")}`,
  prompt: { rank: 132, lines: [
    "  log_workout { name, date, numericArgs: [minutes, effort, kcal], stringArgs: [at, sport, distance] }",
    "    — a workout that they did, never one that they plan or ask about. at is when it started: leave it",
    "    empty only when it ended just now. When they do not say how long it took, or when it was, ask.",
    "    Put two in the order that they did them. sport is strength, cardio, intervals, mobility or other.",
    "    distance keeps their unit: \"5 km\", \"3 mi\". effort (1 to 10) and kcal are only what they say, else",
    "    0. It holds no sets or weights: those they log on Train.",
  ] },
  example: { rank: 132, lines: () => [
    '  User: "just got back from a 30 min run, 5k"',
    '  Final: { "kind": "final", "text": "Logged your run: 30 minutes, 5 km.", "actions": [{ "kind": "log_workout", "name": "Run", "numericArgs": [30, 0, 0], "stringArgs": ["", "cardio", "5 km"] }] }',
  ] },
  card: { title: (a) => `Logged ${nameOf(a)}`, pending: (a) => `Logging ${nameOf(a)}`, lines: (a) => [whenOf(a), figuresOf(a).join(", ")].map((name) => ({ name, grams: null })) },
};
