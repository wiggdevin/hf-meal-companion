// change_runs: makes planned runs or rides easier, sets the pace, starts a new plan of four weeks, or stops the plan. All of it, or none.
import { z } from "zod";
import { dayLabel } from "@/lib/coach/actions/copy";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { checkRuns, paceWords, planWord, type NamedRun } from "@/lib/training/run-changes";
import type { RunsReceipt } from "@/lib/training/runs-client";

const MAX_CHANGES = 7, MAX_DAYS = 12, KM_PER_MILE = 1.609344;
const SPORTS = ["run", "ride"] as const;
type Sport = (typeof SPORTS)[number];
const days = z.array(localDate()).min(1).max(MAX_DAYS).optional(), pace = z.number().int().min(1).max(3599).nullable().optional();
type Types = {
  kind: "change_runs"; input: { kind: "change_runs"; sport?: Sport; easier?: string[]; planned?: string[]; pace?: number | null; perMile?: true; start?: string; stop?: true };
  /** `was`: the first day of the plan that a new one takes the place of. `perMile`: they said the pace in miles. */
  action: GroundedBase & { kind: "change_runs"; sport: Sport; easier?: NamedRun[]; planned?: NamedRun[]; pace?: number | null; perMile?: true; start?: string; was?: string; stop?: true };
  token: { kind: "change_runs" } & RunsReceipt;
};

const RUN = /^(?:runs?|running|jog(?:s|ging)?)$/i, RIDE = /^(?:rides?|riding|cycl(?:e|ing)|bik(?:e|ing))$/i;
const EASIER = /^(?:make\s+)?easier\b/i, PLANNED = /^(?:back\s+to\s+|not\s+easier\b|as\s+)?(?:as\s+)?(?:planned|normal|usual)\b|^not\s+easier\b/i;
const PACE = /^(?:(?:reference|steady|set)\s+)*pace\W+(?:to\s+)?(\d{1,2}):([0-5]\d)(?:\s*min(?:utes)?)?(?:\s*(?:\/|per|a)\s*(km|k|kilomet(?:er|re)|mi|mile))?\W*$/i, NO_PACE = /^(?:no|without|remove|clear|drop)\s+(?:the\s+)?pace\W*$|^pace\W+(?:none|off|no)\W*$/i;
const START = /^(?:re)?(?:start|new)\b/i, STOP = /^(?:stop|end|delete|remove|cancel)(?:\s+(?:the\s+|my\s+)?(?:(?:running|cycling)\s+)?plan)?\W*$/i;
const datesIn = (text: string) => text.match(/\d{4}-\d\d-\d\d/g) ?? [];
/** Null when one of the words is not clear: a guess could do the opposite of the ask. */
function read(said: readonly string[]): Partial<Types["input"]> | null {
  const out: Partial<Types["input"]> = {}, add = (key: "easier" | "planned", dates: string[]) => { out[key] = [...new Set([...(out[key] ?? []), ...dates])]; return dates.length > 0; };
  const one = (text: string): boolean => {
    const dates = datesIn(text), m = PACE.exec(text);
    if (RUN.test(text)) { out.sport = "run"; return true; }
    if (RIDE.test(text)) { out.sport = "ride"; return true; }
    if (NO_PACE.test(text)) { out.pace = null; return true; }
    if (m) {
      const mile = /^mi/i.test(m[3] ?? ""), seconds = Number(m[1]) * 60 + Number(m[2]);
      Object.assign(out, { pace: mile ? Math.round(seconds / KM_PER_MILE) : seconds, ...(mile ? { perMile: true } : {}) }); return true;
    }
    if (EASIER.test(text)) return add("easier", dates);
    if (PLANNED.test(text)) return add("planned", dates);
    if (STOP.test(text)) { out.stop = true; return true; }
    if (START.test(text) && dates.length === 1) { out.start = dates[0]; return true; }
    return false;
  };
  if (!said.every(one)) return null;
  // "Stop this one and start a new one on Monday": the new one takes its place.
  if (out.start !== undefined) delete out.stop;
  return out;
}

/** "I made your long run easier": an answer that says so needs the action beside it. */
const HEAD = "(?:^\\s*(?:(?:done|got it|ok(?:ay)?|sure)[.,!:]\\s+)?|\\bI(?:['\u2019]ve| have)?\\s+(?:(?:now|just|also)\\s+)*)";
export const RUNS_CLAIM = new RegExp(`${HEAD}(?:made\\s+[^.?!]{0,60}?\\b(?:runs?|rides?)\\b[^.?!]{0,40}?\\beasier\\b|(?:set|changed|updated)\\s+(?:your|the)\\s+(?:[\\w-]+\\s+){0,2}?pace\\s+to\\s+\\d|(?:started|made|created|built|set up|stopped|ended|cancel+ed|removed|deleted)\\s+(?:your|the|an?)\\s+(?:new\\s+|current\\s+|old\\s+)?(?:(?:four|4)[- ]week\\s+)?(?:running|run|cycling|ride|riding|bike)\\s+plan\\b)`, "i");
/** Said in place of such an answer. */
export const RUNS_NOT_CHANGED = "I have not changed your plan yet. Tell me which run or ride to change, and I will.";

type Action = Types["action"];
const dated = (runs: readonly NamedRun[], how: string) => runs.map((r) => `${r.workout}, ${dayLabel(r.date)}${how}`);
const steady = ({ pace, perMile }: Action) => pace === undefined ? [] : [pace === null ? "Steady runs go by effort" : `Steady runs at ${paceWords(pace)}${perMile ? `, which is ${mileWords(pace)}` : ""}`];
const mileWords = (perKm: number) => paceWords(Math.round(perKm * KM_PER_MILE)).replace("km", "mile");
/** The one thing that it does, when it is one. */
function only({ start, stop, easier = [], planned = [], pace }: Action): "start" | "stop" | "easier" | "planned" | "pace" | null {
  if (stop) return "stop";
  if (start) return "start";
  const parts = [...(easier.length ? ["easier" as const] : []), ...(planned.length ? ["planned" as const] : []), ...(pace === undefined ? [] : ["pace" as const])];
  return parts.length === 1 && easier.length + planned.length < 2 ? parts[0] : null;
}
function title(a: Action, now: boolean): string {
  const word = planWord(a.sport), run = [...(a.easier ?? []), ...(a.planned ?? [])][0]?.workout, does = (past: string, present: string) => (now ? present : past);
  switch (only(a)) {
    case "stop": return `${does("Stopped", "Stopping")} your ${word}`;
    case "start": return `${does("Made", "Making")} a new ${word}`;
    case "easier": return `${does("Made", "Making")} ${run} easier`;
    case "planned": return `${does("Put", "Putting")} ${run} back as planned`;
    case "pace": return a.pace === null ? `${does("Took", "Taking")} the pace off your steady runs` : `${does("Set", "Setting")} your pace to ${paceWords(a.pace!)}`;
    default: return `${does("Changed", "Changing")} your ${word}`;
  }
}
function lines(a: Action): string[] {
  const { easier = [], planned = [] } = a;
  switch (only(a)) {
    case "stop": return [];
    case "easier": case "planned": return [dayLabel([...easier, ...planned][0].date)];
    case "pace": return a.perMile ? [`That is ${mileWords(a.pace!)}`] : [];
    case "start": return [`Four weeks from ${dayLabel(a.start!)}`, ...steady(a), ...dated(easier, ", easier"), ...(a.was ? [`It takes the place of the plan from ${dayLabel(a.was)}`] : [])];
    default: return [...dated(easier, ", easier"), ...dated(planned, ", as planned"), ...steady(a)];
  }
}

const named = z.array(z.object({ date: z.string().regex(LOCAL_DATE), workout: z.string().min(1).max(MAX_ROUTINE_NAME) })).min(1).max(MAX_DAYS).optional();
export const changeRuns: ActionSpec<Types> = {
  kind: "change_runs",
  input: z.object({ kind: z.literal("change_runs"), sport: z.enum(SPORTS).optional(), easier: days, planned: days, pace, perMile: z.literal(true).optional(), start: localDate().optional(), stop: z.literal(true).optional() })
    .refine((a) => a.easier || a.planned || a.pace !== undefined || a.start || a.stop),
  wire: {
    named: [], stringsRest: { field: "changes", max: MAX_CHANGES + 1 }, fields: { changes: z.array(z.string().max(260)).max(MAX_CHANGES + 1) },
    stringsDoc: ` — "run" or "ride", then "easier YYYY-MM-DD", "as planned YYYY-MM-DD", "pace M:SS per km", "no pace", "start YYYY-MM-DD" or "stop"`,
    candidate: ({ kind, changes }) => {
      const said = (Array.isArray(changes) ? changes : []).filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean), sure = read(said);
      return sure && { kind, ...sure };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("change_runs"), sport: z.enum(SPORTS), easier: named, planned: named, pace, perMile: z.literal(true).optional(),
    start: z.string().regex(LOCAL_DATE).optional(), was: z.string().regex(LOCAL_DATE).optional(), stop: z.literal(true).optional() }),
  ground: async ({ kind, sport: said, ...value }, { ports: { training }, asked = [] }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so nothing changed.");
    const { runs = [] } = training.plan, sport = said ?? (runs.length === 1 ? runs[0].sport : undefined);
    if (!sport) return clarify("Is that for your running or your cycling?");
    const now = runs.find((r) => r.sport === sport) ?? null;
    // "Move my long run to Sunday and make it easier": this one goes first, so it means the day that the run stands on now.
    const moves = asked.flatMap((a) => (a.kind === "move_workout" && "moves" in a && Array.isArray(a.moves) ? a.moves as { from: string; to: string }[] : []));
    const here = (date: string) => { const holds = (d: string) => now?.days.some((x) => x.date === d); return holds(date) || value.start ? date : moves.find((m) => m.to === date && holds(m.from))?.from ?? date; };
    const ask = { ...value, sport, ...(value.easier ? { easier: value.easier.map(here) } : {}), ...(value.planned ? { planned: value.planned.map(here) } : {}) }, done = checkRuns(now, ask, training.today);
    if ("reason" in done) return clarify(done.reason);
    // A new plan keeps the pace of the old one, and the card says it.
    const paced = value.stop || sport === "ride" ? {} : value.start !== undefined || done.pace !== (now?.pace ?? null) ? { pace: done.pace, ...(value.perMile ? { perMile: true as const } : {}) } : {};
    const old = value.start && now?.days.some((d) => d.date >= training.today) ? { was: now.start } : {};
    return act((actionId) => ({ kind, sport, ...(value.start ? { start: value.start } : {}), ...old, ...paced, ...(done.easier.length ? { easier: done.easier } : {}), ...(done.planned.length ? { planned: done.planned } : {}), ...(value.stop ? { stop: true as const } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.sport}: ${[...(a.stop ? ["stopped the plan"] : []), ...(a.start ? [`new plan from ${a.start}`] : []), ...(a.easier ?? []).map((r) => `${r.workout} ${r.date} easier`), ...(a.planned ?? []).map((r) => `${r.workout} ${r.date} as planned`),
    ...(a.pace === undefined ? [] : [a.pace === null ? "no pace" : `pace ${paceWords(a.pace)}`])].join("; ")}`,
  card: { title: (a) => title(a, false), pending: (a) => title(a, true), lines: (a) => lines(a).map((name) => ({ name, grams: null })) },
};

/** Before the moves: it names the days as they are now. */
export const runsFirst = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const first = actions.filter((a) => a.kind === changeRuns.kind), move = actions.findIndex((a) => a.kind === "move_workout");
  return first.length === 0 || move < 0 ? [...actions] : [...actions.slice(0, move).filter((a) => a.kind !== changeRuns.kind), ...first, ...actions.slice(move).filter((a) => a.kind !== changeRuns.kind)];
};
