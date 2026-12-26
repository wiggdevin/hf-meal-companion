// change_exercises: swaps, adds or takes out exercises of a workout in the program that the person's phone holds, all of them or none.
import { z } from "zod";
import { groundedBaseSchema, LOCAL_DATE, localDate, type GroundedBase } from "@/lib/coach/actions/fields";
import { dayLabel, displayName } from "@/lib/coach/actions/copy";
import { act, clarify } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { changeExercises, type ExerciseChange } from "@/lib/training/exercise-changes";
import type { ExerciseReceipt } from "@/lib/training/exercise-client";
import { MAX_EXERCISE_NAME, MAX_ROUTINE_NAME } from "@/lib/training/limits";
import { exerciseKey } from "@/lib/training/shared";

/** With "weekly" that makes the eight strings that an action can carry. */
const MAX_CHANGES = 7;
const exercise = z.string().min(1).max(MAX_EXERCISE_NAME), change = z.object({ remove: exercise.optional(), add: exercise.optional() });
const input = z.object({ kind: z.literal("change_exercises"), workout: z.string().min(1).max(MAX_ROUTINE_NAME).optional(), date: localDate().optional(), everyWeek: z.boolean().optional(),
  changes: z.array(change.refine((c) => c.remove || c.add)).min(1).max(MAX_CHANGES) });
type Types = {
  kind: "change_exercises"; input: z.infer<typeof input>;
  /** Without a date it is for every week. */
  action: GroundedBase & { kind: "change_exercises"; workout: string; date?: string; changes: ExerciseChange[] };
  token: { kind: "change_exercises" } & ExerciseReceipt;
};
const said = ({ remove, add }: ExerciseChange) => !remove ? `Added ${add}` : add ? `Swapped ${remove} for ${add}` : `Took out ${remove}`;

const OFTEN = /^(?:weekly|(?:every|each) week|from now on)\b[.!:,]?\s*/i, OFTEN_LAST = /[\s,;(–—-]+(?:weekly|(?:every|each) week|from now on)[)\s.!]*$/i;
const ONCE_LAST = /[\s,;(–—-]+(?:once|(?:just |only )?(?:for )?today(?: only)?|(?:just |only )?this time(?: only)?)[)\s.!]*$/i;
const NOTHING = /^\W*(?:none|nothing|nil|n\/?a|rest(?: day)?|skip(?:ped)?|drop(?:ped)?|removed?|deleted?|no exercise)?\W*$/i;
/** "Plank and remove Push-up", "Plank instead of Push-up": more than one name. "Clean and jerk" is one. */
const SECOND_CHANGE = /[,;]|\b(?:and|then)\s+(?:add|remove|drop|delete|skip|swap|switch|replace|take)\b|\b(?:instead|rather than)\b|[-=]>|→/i;
/** "Lighter weight", "something easier" or "keep it" is a wish, and no exercise. */
const NO_NAME = /^\W*$|^\W*\d+\s*(?:[x×*]\s*\d|sets?\b|reps?\b|s\b|sec|min)|^(?:keep|leave|the same)\b|^(?:an?\s+|with\s+)?(?:lighter|heavier|less|more|fewer|slower|faster|easier|harder|something|anything|another|other)\b/i;
/** The name without its sets, reps and time: "Forearm plank - 3x30s", "Plank 3 sets". Null when no name of one exercise is left. */
function nameIn(text: string): string | null {
  const name = text.replace(/(?!^)\s*[-−–—(,:]?\s*(?:\bfor\s+)?\b\d+\s*(?:[x×*]\s*\d+|sets?\b|reps?\b|s\b|sec(?:ond)?s?\b|min(?:ute)?s?\b).*$/i, "").trim();
  return NO_NAME.test(name) || SECOND_CHANGE.test(name) ? null : name;
}
/** "Old -> New", "+ New" or "- Old", and the words that say the same. Null for anything else: a guess could do the opposite of the ask. */
function readChange(text: string): ExerciseChange | null {
  const added = /^(?:\+\s*|add(?:\s*:\s*|\s+))(.+)$/i.exec(text), arrow = /^(?:(?:swap|switch|replace)(?:\s*:\s*|\s+)|[-−–—]\s*)?(.+?)\s*(?:[-−–—=]+>|→)\s*(.+)$/i.exec(text);
  const out = /^(?:(?:remove|drop|delete|skip|take out|cut)(?:\s*:\s*|\s+)|[-−–—]\s*)(.+)$/i.exec(text), pair = /^(?:swap|switch|replace):?\s+(.+?)\s+(?:for|with|to)\s+(.+)$/i.exec(text);
  const [, from, to] = arrow ?? pair ?? [], one = (key: "add" | "remove", name: string | null) => (name === null ? null : { [key]: name });
  if (added) return one("add", nameIn(added[1]));
  if (!from || !to) return out && one("remove", nameIn(out[1]));
  if (NOTHING.test(from)) return one("add", nameIn(to));
  const remove = nameIn(from), add = NOTHING.test(to) ? undefined : nameIn(to);
  return remove === null || add === null ? null : { remove, ...(add === undefined ? {} : { add }) };
}
const wordsOf = (name: string) => exerciseKey(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/(?<=..)s$/, ""));
/** The exercise of the list that these words mean, when they can mean only one: "squats" in a list with one squat. Whole words, so "pull ups" is no "Superman pull". */
function meant(list: readonly string[], name: string): string {
  const said = wordsOf(name), hits = list.filter((x) => { const has = wordsOf(x); return said.length > 0 && said.every((w) => has.includes(w)); });
  return list.find((x) => wordsOf(x).join("") === said.join("")) ?? (hits.length === 1 ? hits[0] : name);
}

/** Several of these for one workout in one answer are one ask, so that all of it is done, or none. */
export function joinChanges<A extends { kind: string }>(actions: readonly A[]): A[] {
  const isChange = (a: A): a is A & Types["input"] => a.kind === "change_exercises", groups = new Map<string, A & Types["input"]>(), out: A[] = [];
  for (const a of actions) {
    const key = isChange(a) ? JSON.stringify([a.workout && exerciseKey(a.workout), a.date, !!a.everyWeek]) : "", first = isChange(a) ? groups.get(key) : undefined;
    const more = isChange(a) && first ? a.changes.filter((c) => !first.changes.some((x) => x.remove === c.remove && x.add === c.add)) : [];
    if (first && first.changes.length + more.length <= MAX_CHANGES) { first.changes = [...first.changes, ...more]; continue; }
    const own = isChange(a) ? { ...a, changes: [...a.changes] } : a; out.push(own); if (isChange(own) && !first) groups.set(key, own);
  }
  return out;
}

export const changeExercisesOf: ActionSpec<Types> = {
  kind: "change_exercises", input,
  wire: {
    named: ["date", "name"], stringsRest: { field: "changes", max: MAX_CHANGES + 1 }, fields: { changes: z.array(z.string().max(260)).max(MAX_CHANGES + 1) },
    stringsDoc: ` — "Old -> New", "+ New" or "- Old" for each exercise, with "weekly" first for every week`,
    // The date that the model wrote. One that was filled in for it does not count.
    candidate: ({ kind, name, changes }, { date }) => {
      const said = (Array.isArray(changes) ? changes : []).filter((s): s is string => typeof s === "string").map((s) => s.trim()), weekly = said.some((s) => OFTEN.test(s) || OFTEN_LAST.test(s));
      const read = said.map((s) => s.replace(OFTEN, "").replace(OFTEN_LAST, "").replace(ONCE_LAST, "")).filter((s) => s && !/^once[.!]?$/i.test(s)).map(readChange), sure = read.filter((c) => c !== null);
      const day = typeof date === "string" ? /\d{4}-\d\d-\d\d/.exec(date)?.[0] ?? date : undefined;
      return sure.length < read.length ? null : { kind, ...(name === undefined ? {} : { workout: name }), ...(day ? { date: day } : {}), ...(weekly ? { everyWeek: true } : {}), changes: sure };
    },
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("change_exercises"), workout: z.string().min(1).max(MAX_ROUTINE_NAME), date: z.string().regex(LOCAL_DATE).optional(), changes: z.array(change).min(1).max(MAX_CHANGES) }),
  ground: async (value, { ports: { training } }) => {
    if (!training?.plan) return clarify("I could not see the training plan of your phone just now, so no exercise changed.");
    const { days, workouts } = training.plan, asked = value.workout && exerciseKey(value.workout), named = workouts.find((w) => exerciseKey(w.name) === asked);
    // With no word for how often it is one time: the next day that has it.
    const date = value.everyWeek ? undefined : value.date ?? days.find((d) => d.date >= training.today && d.workout === named?.name)?.date;
    const day = days.find((d) => d.date === (date ?? value.date)), workout = named ?? (asked ? undefined : workouts.find((w) => w.name === day?.workout));
    if (date && date < training.today) return clarify("That day is over, so no exercise changed. Pick today or a later day.");
    if (date && !day) return clarify(`Your plan has no workout on ${dayLabel(date)}, so no exercise changed. Which one do you mean?`);
    if (!workout) return clarify(`Which workout do you mean? Your plan has ${workouts.map((w) => w.name).join(", ") || "none"}.`);
    if (!date && !value.everyWeek) return clarify(`${workout.name} has no day left in your plan, so no exercise changed.`);
    if (date && day && day.workout !== workout.name) return clarify(`Your plan has ${day.workout} on ${dayLabel(date)}, not ${workout.name}, so no exercise changed. Which one do you mean?`);
    if (workout.exercises.length === 0) return clarify(`Your plan holds only the name of ${workout.name}, so it has no exercises to change. A program from Train has them.`);
    const list = (date && day?.exercises) || workout.exercises, changes = value.changes.map(({ remove, add }) => ({ ...(remove ? { remove: meant(list, remove) } : {}), ...(add ? { add: displayName(add.trim()) } : {}) }));
    const after = changeExercises(list, changes);
    if ("reason" in after) return clarify(`I did not change ${workout.name}. ${after.reason} It has ${list.join(", ")}.`);
    return act((actionId) => ({ kind: "change_exercises", workout: workout.name, ...(date ? { date } : {}), changes, actionId, flagged: [] }));
  },
  history: (a) => ` ${a.workout} ${a.date ?? "every week"}: ${a.changes.map((c) => (!c.remove ? `+ ${c.add}` : c.add ? `${c.remove} → ${c.add}` : `- ${c.remove}`)).join("; ")}`,
  prompt: { rank: 131, lines: [
    "  change_exercises { name, date, stringArgs: [...changes] } — change the exercises of a planned workout.",
    "    Call get_training first and copy the workout's name and the old exercises from its `plan`.",
    "    A change is \"Old -> New\", \"+ New\" or \"- Old\". Put all of them in one action. date is the day",
    "    they mean. When they mean from now on, leave date out and put \"weekly\" first. When they do not",
    "    say, take the next day that has the workout, not today when `workouts` shows that they did it",
    "    today, and offer every week. For a New that they did not name, pick one from `library` that",
    "    trains the same muscles. It does not change a workout that they have started: there they tap",
    "    Switch or add exercise. When something hurts, make the change they ask for, never say that a",
    "    move is safe for it, and say who can: a doctor or physiotherapist.",
  ] },
  example: { rank: 131, lines: () => [
    '  User: "no goblet squats today, give me something else"',
    '  After get_training shows Full Body A today with Goblet squat:',
    '  Final: { "kind": "final", "text": "Swapped Goblet squat for Dumbbell reverse lunge, today only. Want it every week?", "actions": [{ "kind": "change_exercises", "name": "Full Body A", "date": "<today>", "stringArgs": ["Goblet squat -> Dumbbell reverse lunge"] }] }',
  ] },
  card: {
    title: (a) => a.changes.length === 1 ? said(a.changes[0]) : `Changed ${a.workout}`, pending: (a) => `Changing ${a.workout}`,
    lines: (a) => [`${a.changes.length === 1 ? `${a.workout}, ` : ""}${a.date ? dayLabel(a.date) : "every week"}`, ...(a.changes.length === 1 ? [] : a.changes.map(said))].map((name) => ({ name: displayName(name), grams: null })),
  },
};
