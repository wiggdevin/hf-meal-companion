// change_runs: makes planned runs or rides easier, sets the pace, starts a new plan of four weeks, or stops the plan. All of it, or none.
import { z } from "zod";
import { dayLabel } from "@/lib/coach/actions/copy";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import type { TrainingPlan } from "@/lib/coach/training-plan";
import { enduranceName, makeEndurancePlan } from "@/lib/training/endurance-plan";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { daysBetween } from "@/lib/training/plan-slots";
import { checkRuns, paceWords, planWord, type NamedRun } from "@/lib/training/run-changes";
import type { RunsReceipt } from "@/lib/training/runs-client";

const MAX_CHANGES = 7, MAX_DAYS = 12, KM_PER_MILE = 1.609344;
const SPORTS = ["run", "ride"] as const;
type Sport = (typeof SPORTS)[number];
const days = z.array(localDate()).min(1).max(MAX_DAYS).optional(), pace = z.number().int().min(1).max(3599).nullable().optional();
type Types = {
  kind: "change_runs"; input: { kind: "change_runs"; sport?: Sport; easier?: string[]; planned?: string[]; pace?: number | null; perMile?: number; start?: string; stop?: true };
  /** `was`: the first day of the plan that stops, or that a new one takes the place of. `perMile`: the pace in seconds per mile, when they said it so. */
  action: GroundedBase & { kind: "change_runs"; sport: Sport; easier?: NamedRun[]; planned?: NamedRun[]; pace?: number | null; perMile?: number; start?: string; was?: string; stop?: true };
  token: { kind: "change_runs" } & RunsReceipt;
};

const RUN = /^(?:runs?|running|jog(?:s|ging)?)(?:\s+plan)?$/i, RIDE = /^(?:rides?|riding|cycl(?:e|ing)|bik(?:e|ing))(?:\s+plan)?$/i;
const EASIER = /^(?:make\s+)?easier\b/i, PLANNED = /^(?:back\s+to\s+|not\s+easier\b|as\s+)?(?:as\s+)?(?:planned|normal|usual)\b|^not\s+easier\b/i;
const PACE = /^(?:(?:reference|steady|set)\s+)*pace\W+(?:to\s+)?(\d{1,2}):([0-5]\d)(?:\s*min(?:utes)?)?(?:\s*(?:\/|per|a)\s*(km|k|kilomet(?:er|re)|mi|mile))?(?:\s+for\s+(?:the\s+|my\s+)?steady\s+runs?)?\W*$/i, NO_PACE = /^(?:no|without|remove|clear|drop)\s+(?:the\s+)?pace\W*$|^pace\W+(?:none|off|no)\W*$/i;
const START = /^(?:(?:re)?start|new|begin)\b/i, STOP = /^(?:stop|end|delete|remove|cancel)(?:\s+(?:the|my))?(?:\s+(?:running|cycling|runs?|rides?))?(?:\s+plan)?\W*$/i;
const datesIn = (text: string) => text.match(/\d{4}-\d\d-\d\d/g) ?? [], ONLY_A_DAY = /^(?:[a-z]{3,9},?\s+)?\d{4}-\d\d-\d\d$/i, DAY_FIRST = /^(?:make\s+)?(\D*\d{4}-\d\d-\d\d)\W*\s+(easier|as\s+planned)\W*$/i;
const ONLY_A_PACE = /^\d{1,2}:[0-5]\d(?:\s*min(?:utes)?)?\s*(?:\/|per|a)\s*(?:km|k|kilomet(?:er|re)|mi|mile)\W*$/i;
/** Two changes in one string: "easier 2027-03-09, as planned 2027-03-11". */
const NEXT_CHANGE = /\s*(?:[,;&]|\band\b|\bwith\b)\s*(?=(?:make\s+)?(?:(?:not\s+)?easier|as\s+planned|back\s+to|(?:(?:no|set|steady|reference)\s+)*pace(?!\s+goal))\b)|(?<=\d{4}-\d\d-\d\d)\s+(?=(?:no\s+)?pace\b(?!\s+goal))/i;
/** What stands beside the days can turn a change around, or mean more days: "easier, but not …", "easier … to …". */
const UNSURE = /\b(?:to|until|till|through|thru|except|but|not|no|without|than|move|pace|easier|planned|stop)\b|\.\.|[–—]|\d\s+-|-\s+\d/i;
/** Null when one of the words is not clear: a guess could do the opposite of the ask. */
function read(said: readonly string[]): Partial<Types["input"]> | null {
  const out: Partial<Types["input"]> = {}, add = (key: "easier" | "planned", dates: string[]) => { out[key] = [...new Set([...(out[key] ?? []), ...dates])]; return dates.length > 0; };
  /** Another sport, day or pace than the one before it is another ask. */
  const same = <K extends "sport" | "pace" | "start">(key: K, value: Partial<Types["input"]>[K]) => { if (out[key] !== undefined && out[key] !== value) return false; out[key] = value; return true; };
  let last: "easier" | "planned" | null = null;
  const one = (part: string): boolean => {
    const text = part.replace(/\W+no\s+pace\s+goal\W*$/i, "").replace(DAY_FIRST, "$2 $1").replace(ONLY_A_PACE, "pace $&"), dates = datesIn(text), m = PACE.exec(text), beside = last;
    last = null;
    if (RUN.test(text)) return same("sport", "run");
    if (RIDE.test(text)) return same("sport", "ride");
    if (NO_PACE.test(text)) return same("pace", null);
    if (beside && ONLY_A_DAY.test(text)) { last = beside; return add(beside, dates); }
    if (m) {
      const mile = /^mi/i.test(m[3] ?? ""), seconds = Number(m[1]) * 60 + Number(m[2]);
      if (mile) out.perMile = seconds; return same("pace", mile ? Math.round(seconds / KM_PER_MILE) : seconds);
    }
    if (EASIER.test(text) && !UNSURE.test(text.replace(EASIER, ""))) { last = "easier"; return add(last, dates); }
    if (PLANNED.test(text) && !UNSURE.test(text.replace(PLANNED, ""))) { last = "planned"; return add(last, dates); }
    if (STOP.test(text)) { out.stop = true; return true; }
    if (START.test(text) && dates.length === 1 && !UNSURE.test(text.replace(START, ""))) return same("start", dates[0]);
    return false;
  };
  if (!said.flatMap((s) => s.split(NEXT_CHANGE)).every(one)) return null;
  // "Stop this one and start a new one on Monday": the new one takes its place.
  if (out.start !== undefined) delete out.stop;
  return out;
}

/** "I made your long run easier": an answer that says so needs the action beside it. */
const HEAD = "(?:^\\s*(?:(?:done|got it|ok(?:ay)?|sure)[.,!:]\\s+)?|\\bI(?:['\u2019]ve| have)?\\s+(?:(?:now|just|also)\\s+)*)";
const RUNS_CLAIM = new RegExp(`\\byour\\s+[^.?!]{0,60}?\\b(?:(?:runs?|rides?)\\b[^.?!]{0,40}?\\b(?:is|are)\\s+(?:now\\s+easier|easier\\s+now)\\b(?!\\s+(?:that|because|than))|plan\\s+is\\s+now\\s+stopped|pace\\s+is\\s+now\\s+\\d)|${HEAD}(?:made\\s+[^.?!]{0,60}?\\b(?:runs?|rides?)\\b[^.?!]{0,40}?\\beasier\\b|put\\s+[^.?!]{0,60}?\\b(?:runs?|rides?)\\b[^.?!]{0,40}?\\b(?:as\\s+planned|back\\s+to\\s+(?:normal|the\\s+plan))\\b|(?:took|taken|removed)\\s+the\\s+pace\\s+off\\b|(?:set|changed|updated)\\s+(?:your|the)\\s+(?:[\\w-]+\\s+){0,2}?pace\\s+to\\s+\\d|(?:changed|updated|adjusted)\\s+your\\s+(?:running|cycling)\\s+plan\\b|(?:started|made|created|built|set up|stopped|ended|cancel+ed|removed|deleted)\\s+(?:you\\s+)?(?:your|the|an?)\\s+(?:new\\s+|current\\s+|old\\s+)?(?:(?:four|4)[- ]week\\s+)?(?:running|run|cycling|ride|riding|bike)\\s+plan\\b)`, "i");
/** What was changed on an earlier day, a question, and "if I made" are no claim. */
const NO_CLAIM = /\b(?:yesterday|ago|earlier\s+(?:this|today|on)|last\s+(?:week|month|time|night|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:if|once|when|after|before|should|did|have|had)\s+I)\b/i;
export const claimsRuns = (text: string): boolean => text.split(/(?<=[.!?])\s+|\n+/).some((said) => RUNS_CLAIM.test(said) && !NO_CLAIM.test(said));
/** Said in place of such an answer. */
export const RUNS_NOT_CHANGED = "I have not changed your runs or rides yet. Tell me what to change, and I will.";

type Action = Types["action"];
const dated = (runs: readonly NamedRun[], how: string) => runs.map((r) => `${r.workout}, ${dayLabel(r.date)}${how}`);
const steady = ({ pace, perMile }: Action) => pace === undefined ? [] : [pace === null ? "Steady runs go by effort" : `Steady runs at ${paceWords(pace)}${perMile ? `, which is ${mileWords(perMile)}` : ""}`];
const mileWords = (perMile: number) => paceWords(perMile).replace("km", "mile");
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
    case "pace": return a.perMile ? [`That is ${mileWords(a.perMile)}`] : [];
    case "start": return [`Four weeks from ${dayLabel(a.start!)}`, ...steady(a), ...dated(easier, ", easier"), ...(a.was ? [`It takes the place of the plan from ${dayLabel(a.was)}`] : [])];
    default: return [...dated(easier, ", easier"), ...dated(planned, ", as planned"), ...steady(a)];
  }
}

const named = z.array(z.object({ date: z.string().regex(LOCAL_DATE), workout: z.string().min(1).max(MAX_ROUTINE_NAME) })).min(1).max(MAX_DAYS).optional();
export const changeRuns: ActionSpec<Types> = {
  kind: "change_runs",
  input: z.object({ kind: z.literal("change_runs"), sport: z.enum(SPORTS).optional(), easier: days, planned: days, pace, perMile: z.number().int().min(1).max(3599).optional(), start: localDate().optional(), stop: z.literal(true).optional() })
    .refine((a) => a.easier || a.planned || a.pace !== undefined || a.start || a.stop),
  wire: {
    named: [], stringsRest: { field: "changes", max: MAX_CHANGES + 1 }, fields: { changes: z.array(z.string().max(260)).max(MAX_CHANGES + 1) },
    stringsDoc: ` — "run" or "ride", then "easier YYYY-MM-DD", "as planned YYYY-MM-DD", "pace M:SS per km", "no pace", "start YYYY-MM-DD" or "stop"`,
    candidate: ({ kind, changes }) => {
      const said = (Array.isArray(changes) ? changes : []).filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean), sure = read(said);
      return sure && { kind, ...sure };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("change_runs"), sport: z.enum(SPORTS), easier: named, planned: named, pace, perMile: z.number().int().min(1).max(3599).optional(),
    start: z.string().regex(LOCAL_DATE).optional(), was: z.string().regex(LOCAL_DATE).optional(), stop: z.literal(true).optional() }),
  ground: async ({ kind, sport: said, ...value }, { ports: { training }, asked = [] }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so nothing changed.");
    const { runs = [] } = training.plan, sport = said ?? (runs.length === 1 ? runs[0].sport : undefined);
    if (!sport) return clarify("Is that for your running or your cycling?");
    const now = runs.find((r) => r.sport === sport) ?? null;
    // "Move my long run to Sunday and make it easier": this one goes first, so it means the day that the run stands on now.
    const moves = asked.flatMap((a) => (a.kind === "move_workout" && "moves" in a && Array.isArray(a.moves) ? (a.moves as { from: string; to: string }[]).map((m) => ({ ...m, weekly: "everyWeek" in a && a.everyWeek === true })) : []));
    const on = (d: string) => now?.days.find((x) => x.date === d), before = (date: string) => {
      for (const { from, to, weekly } of moves) {
        const later = weekly ? Math.max(0, daysBetween(to, date)) : 0, was = shiftCalendarDay(from, later);
        if (later % 7 === 0 && shiftCalendarDay(to, later) === date && on(was)) return was;
      }
      return date;
    }, here = (date: string) => (on(date) || value.start ? date : before(date));
    // "Move my long run to Wednesday and make it easier", and Wednesday has a run of its own: the day alone does not say which of the two is meant.
    for (const dates of value.start ? [] : [value.easier ?? [], value.planned ?? []]) {
      const two = dates.find((date) => on(date) && !dates.includes(before(date)));
      if (two) return clarify(`Do you mean the ${on(two)!.workout.toLowerCase()} of ${dayLabel(two)}, or the ${on(before(two))!.workout.toLowerCase()} that takes its day?`);
    }
    const ask = { ...value, sport, ...(value.easier ? { easier: value.easier.map(here) } : {}), ...(value.planned ? { planned: value.planned.map(here) } : {}) }, done = checkRuns(now, ask, training.today);
    if ("reason" in done) return clarify(done.reason);
    // A new plan keeps the pace of the old one, and the card says it.
    const paced = value.stop || sport === "ride" ? {} : value.start !== undefined || done.pace !== (now?.pace ?? null) ? { pace: done.pace, ...(value.perMile ? { perMile: value.perMile } : {}) } : {};
    const old = now && (value.stop || (value.start && now.days.some((d) => d.date >= training.today))) ? { was: now.start } : {};
    return act((actionId) => ({ kind, sport, ...(value.start ? { start: value.start } : {}), ...old, ...paced, ...(done.easier.length ? { easier: done.easier } : {}), ...(done.planned.length ? { planned: done.planned } : {}), ...(value.stop ? { stop: true as const } : {}), actionId, flagged: [] }));
  },
  history: (a) => ` ${a.sport}: ${[...(a.stop ? ["stopped the plan"] : []), ...(a.start ? [`new plan from ${a.start}`] : []), ...(a.easier ?? []).map((r) => `${r.workout} ${r.date} easier`), ...(a.planned ?? []).map((r) => `${r.workout} ${r.date} as planned`),
    ...(a.pace === undefined ? [] : [a.pace === null ? "no pace" : `pace ${paceWords(a.pace)}`])].join("; ")}`,
  card: { title: (a) => title(a, false), pending: (a) => title(a, true), lines: (a) => lines(a).map((name) => ({ name, grams: null })) },
};

type Input = Types["input"];
const isRuns = (a: { kind: string }): a is Input => a.kind === changeRuns.kind;
/** Several of these for one plan are one ask: apart, "easier" beside "start" asks the old plan for the day, and "stop" beside "start" stops the new one. */
function joinRuns<A extends { kind: string }>(actions: readonly A[]): A[] {
  return actions.reduce<A[]>((out, a) => {
    const at = isRuns(a) ? out.findIndex((b) => isRuns(b) && b.sport === a.sport && !(["start", "pace"] as const).some((k) => a[k] !== undefined && b[k] !== undefined && a[k] !== b[k])) : -1;
    if (at < 0) return [...out, a];
    const [b, more] = [out[at] as unknown as Input, a as unknown as Input], both = (key: "easier" | "planned") => (b[key] || more[key] ? { [key]: [...new Set([...(b[key] ?? []), ...(more[key] ?? [])])] } : {});
    const { stop, ...one } = { ...b, ...more, ...both("easier"), ...both("planned") };
    return out.map((x, i) => (i === at ? { ...one, ...(stop && one.start === undefined ? { stop } : {}) } as unknown as A : x));
  }, []);
}
/** The plans as they are once this answer made or stopped one. A move in the same answer comes after that. */
export function afterRuns(plan: TrainingPlan, asked: readonly { kind: string }[], today: string): TrainingPlan {
  const had = plan.runs ?? [], runs = asked.filter(isRuns).reduce<NonNullable<TrainingPlan["runs"]>>((list, { kind: _kind, sport: said, ...ask }) => {
    const sport = said ?? (had.length === 1 ? had[0].sport : undefined), now = had.find((r) => r.sport === sport) ?? null;
    if (!sport || !(ask.start || ask.stop) || "reason" in checkRuns(now, { ...ask, sport }, today)) return list;
    return [...list.filter((r) => r.sport !== sport), ...(ask.start ? [{ sport, start: ask.start, pace: null, days: makeEndurancePlan(ask.start, sport, null).sessions.map((s) => ({ date: s.date, workout: enduranceName(s, sport) })) }] : [])];
  }, had);
  return runs === had ? plan : { ...plan, runs };
}

/** Before the moves: it names the days as they are now. */
export const runsFirst = <A extends { kind: string }>(said: readonly A[]): A[] => {
  const actions = joinRuns(said), first = actions.filter((a) => a.kind === changeRuns.kind), move = actions.findIndex((a) => a.kind === "move_workout");
  return first.length === 0 || move < 0 ? [...actions] : [...actions.slice(0, move).filter((a) => a.kind !== changeRuns.kind), ...first, ...actions.slice(move).filter((a) => a.kind !== changeRuns.kind)];
};
