// What the card of each change says. The phone loads this file, and never the registry: that holds the forms for the model, the checks and the claims, which only the server needs.
import type { CoachAction, RegisteredTypes } from "@/lib/coach/actions";
import { countMeals, dayLabel, direction, displayName, itemLine, slotName, weekdayName } from "@/lib/coach/actions/copy";
import { describeRoutineChange, isoDays } from "@/lib/coach/actions/shared";
import type { CardLine, CardPart } from "@/lib/coach/actions/spec";
import type { WorkoutModality } from "@/lib/health/contract";
import { MODALITY_LABELS, workoutMinutes } from "@/lib/health/workouts";
import { clock12 } from "@/lib/recipes-hub/put-in-meal";
import { daysSaid } from "@/lib/reminders/types";
import { distanceText, timeText } from "@/lib/training/figures";
import { paceWords, planWord, type NamedRun } from "@/lib/training/run-changes";
import { cupsLabel, wholeCups } from "@/lib/water";
import { dateInZone } from "@/lib/zoned-time";

type Kind = CoachAction["kind"];
type Of<K extends Kind> = Extract<CoachAction, { kind: K }>;
type Cards = { [D in RegisteredTypes as D["kind"]]: CardPart<D["action"]> };
const plain = (names: readonly string[]): CardLine[] => names.map((name) => ({ name, grams: null }));

/* Food lists */
const listMark = (title: (name: string) => string, pending: (name: string) => string): CardPart<{ name: string }> =>
  ({ title: (a) => title(a.name), pending: (a) => pending(a.name), lines: (a) => plain([a.name]) });

/* Shopping and the kitchen */
export const forDays = (days: number): string => (days === 1 ? "for today" : `for ${days} days`);
type LineChange = Of<"change_shopping_list">["lines"][number];
export const lineChange = ({ name, remove, checked, rename, note }: LineChange): string => remove ? `${name}: removed` : `${name}: ${[
  ...(checked === undefined ? [] : [checked ? "ticked" : "not ticked"]), ...(rename ? [`now ${rename}`] : []), ...(note === undefined ? [] : [note ? `note "${note}"` : "no note"]),
].join(", ")}`;
/** All of them do this one thing, and nothing more. */
const only = (lines: readonly LineChange[], key: "remove" | "checked", value: boolean) => lines.every((l) => l[key] === value && Object.keys(l).length === 3);
const shoppingTitle = (lines: readonly LineChange[], [ticked, unticked, removed, changed]: readonly [string, string, string, string]): string => {
  const what = lines.length === 1 ? lines[0].name : `${lines.length} items`;
  return only(lines, "checked", true) ? `${ticked} ${what}` : only(lines, "checked", false) ? `${unticked} ${what}` : only(lines, "remove", true) ? `${removed} ${what} from your list` : `${changed} ${what} on your list`;
};
const kitchenTitle = ({ have, gone }: Of<"change_kitchen">, [put, took, changed]: readonly [string, string, string]): string => {
  const what = (all: readonly { name: string }[]) => (all.length === 1 ? all[0].name : `${all.length} foods`);
  return !gone.length ? `${put} ${what(have)} in your kitchen` : !have.length ? `${took} ${what(gone)} out of your kitchen` : `${changed} ${have.length + gone.length} foods in your kitchen`;
};

/* Meals */
const kcalOf = (meal: Of<"plan_meals">["meals"][number]) => Math.round(meal.items.reduce((sum, i) => sum + (i.kcalPer100g ?? 0) * i.grams / 100, 0));
const takenOut = (a: Of<"remove_logged_food">) => `${a.foods.length === 1 ? displayName(a.foods[0].name) : `${a.foods.length} foods`} out of ${a.what}`;
const NOTED = { add: ["Added a note to", "Adding a note to"], replace: ["Changed the note on", "Changing the note on"], remove: ["Removed the note from", "Removing the note from"] } as const;
const noted = ({ how, note }: Of<"note_meal">) => NOTED[how === "remove" && note ? "replace" : how];
type MealTime = Of<"set_meal_times">["times"][number];
const mealTime = ({ slot, time }: MealTime) => (time ? `${slotName(slot)} to ${time}` : `${slotName(slot)} back to the app's own time`);
const mealTimes = ({ times }: { times: MealTime[] }) => `${times.length === 1 ? mealTime(times[0]) : `${times.length} meal times`}, every day`;
const onDay = (a: { slot: string; date: string }) => `${slotName(a.slot)} on ${dayLabel(a.date)}`;

/* Training */
const exerciseChange = ({ remove, add }: Of<"change_exercises">["changes"][number]) => !remove ? `Added ${add}` : add ? `Swapped ${remove} for ${add}` : `Took out ${remove}`;
const newDay = (a: { everyWeek?: boolean }, to: string) => a.everyWeek ? `${weekdayName(to)}s` : dayLabel(to);
const movedWorkouts = ({ moves, ...a }: Of<"move_workout">) => moves.length === 1 ? `${moves[0].workout} to ${newDay(a, moves[0].to)}` : `${moves.length} workouts${a.everyWeek ? ", every week" : ""}`;
type Logged = Of<"log_workout">;
export const workoutName = (w: { title?: string | null; modality: WorkoutModality }): string => w.title ?? MODALITY_LABELS[w.modality];
export const workoutTime = ({ start, end, tz }: Pick<Logged, "start" | "end" | "tz">): string => `${dayLabel(dateInZone(new Date(start), tz) ?? start)}, ${timeText(start, tz)} to ${timeText(end, tz)}`;
export const workoutFigures = (a: Logged): string => [`${workoutMinutes(a)} min`, ...(a.distanceM ? [distanceText(a.distanceM, a.unit ?? "km")] : []), ...(a.effort ? [`effort ${a.effort} of 10`] : []), ...(a.burned ? [`${Math.round(a.burned)} kcal`] : [])].join(", ");
const dayType = ({ dates, dayAs }: Of<"set_day_type">) => {
  const one = dates.length === 1, when = one ? dayLabel(dates[0]) : `${dayLabel(dates[0])} to ${dayLabel(dates.at(-1)!)}`;
  return `${when} ${dayAs === "schedule" ? "back on your schedule" : one ? `as a ${dayAs} day` : `as ${dayAs} days`}`;
};

/* The plan of runs or rides */
type Runs = Of<"change_runs">;
const dated = (runs: readonly NamedRun[], how: string) => runs.map((r) => `${r.workout}, ${dayLabel(r.date)}${how}`);
const steady = ({ pace, perMile }: Runs) => pace === undefined ? [] : [pace === null ? "Steady runs go by effort" : `Steady runs at ${paceWords(pace)}${perMile ? `, which is ${mileWords(perMile)}` : ""}`];
const mileWords = (perMile: number) => paceWords(perMile).replace("km", "mile");
/** The one thing that it does, when it is one. */
function onlyThis({ start, stop, easier = [], planned = [], pace }: Runs): "start" | "stop" | "easier" | "planned" | "pace" | null {
  if (stop) return "stop";
  if (start) return "start";
  const parts = [...(easier.length ? ["easier" as const] : []), ...(planned.length ? ["planned" as const] : []), ...(pace === undefined ? [] : ["pace" as const])];
  return parts.length === 1 && easier.length + planned.length < 2 ? parts[0] : null;
}
function runsTitle(a: Runs, now: boolean): string {
  const word = planWord(a.sport), run = [...(a.easier ?? []), ...(a.planned ?? [])][0]?.workout, does = (past: string, present: string) => (now ? present : past);
  switch (onlyThis(a)) {
    case "stop": return `${does("Stopped", "Stopping")} your ${word}`;
    case "start": return `${does("Made", "Making")} a new ${word}`;
    case "easier": return `${does("Made", "Making")} ${run} easier`;
    case "planned": return `${does("Put", "Putting")} ${run} back as planned`;
    case "pace": return a.pace === null ? `${does("Took", "Taking")} the pace off your steady runs` : `${does("Set", "Setting")} your pace to ${paceWords(a.pace!)}`;
    default: return `${does("Changed", "Changing")} your ${word}`;
  }
}
function runsLines(a: Runs): string[] {
  const { easier = [], planned = [] } = a;
  switch (onlyThis(a)) {
    case "stop": return [];
    case "easier": case "planned": return [dayLabel([...easier, ...planned][0].date)];
    case "pace": return a.perMile ? [`That is ${mileWords(a.perMile)}`] : [];
    case "start": return [`Four weeks from ${dayLabel(a.start!)}`, ...steady(a), ...dated(easier, ", easier"), ...(a.was ? [`It takes the place of the plan from ${dayLabel(a.was)}`] : [])];
    default: return [...dated(easier, ", easier"), ...dated(planned, ", as planned"), ...steady(a)];
  }
}

/* Reminders */
const remindsAt = ({ time, date, days }: { time: string; date?: string | null; days: readonly number[] | null }) => `${date ? dayLabel(date) : daysSaid(days ?? [])} at ${clock12(time)}`;

/* The profile and the targets */
const UNIT_NAME = { lb: "lb", kg: "kg", ft_in: "ft and in", cm: "cm" } as const;
function profileTitle(action: Of<"update_profile">): string {
  const named = Object.keys(action).filter((k) => !["kind", "actionId", "flagged"].includes(k)), { weightUnit, heightUnit } = action;
  if (!named.length || named.some((k) => k !== "weightUnit" && k !== "heightUnit")) return "Profile updated";
  return [weightUnit ? `Weight unit: ${UNIT_NAME[weightUnit]}` : "", heightUnit ? `Height unit: ${UNIT_NAME[heightUnit]}` : ""].filter(Boolean).join(" · ");
}
function targetsTitle(a: Of<"set_targets">): string {
  const day = a.dayType === "both" ? "Both days" : `${displayName(a.dayType)} day`;
  const pin = (v: number | null | undefined, shown: (n: number) => string, what: string) =>
    v === undefined ? null : v === null ? `${what} back to automatic` : shown(v);
  return `${day} ${[pin(a.kcal, (n) => `${n.toLocaleString()} kcal`, "kcal"), pin(a.proteinG, (n) => `${n} g protein`, "protein")].filter(Boolean).join(" · ")}`;
}

export const CARDS: Cards = {
  log_meal: { title: (a) => a.slot === "snack" ? `Logged a snack${a.at ? ` at ${a.at}` : ""}` : `Logged ${slotName(a.slot)}`, lines: (a) => a.items, macroItems: (a) => a.items },
  add_slot_item: { title: (a) => `Added to ${slotName(a.slot)}`, lines: (a) => [a.item], macroItems: (a) => [a.item] },
  remove_slot_item: { title: (a) => `Removed ${a.name} from ${slotName(a.slot)}`, lines: (a) => plain([a.name]) },
  // No macro strip: grounded row may differ from the slot's own food scaled by apply.
  set_slot_item: { title: (a) => `Changed ${a.name} to ${a.grams} g`, lines: (a) => [{ name: a.name, grams: a.grams }] },
  move_slot: { title: (a) => `Moved ${slotName(a.slot)} to ${a.time}` },
  add_to_avoid: listMark((name) => `Added ${name} to your avoid list`, (name) => `Adding ${name} to your avoid list`),
  remove_from_avoid: listMark((name) => `Took ${name} off your avoid list`, (name) => `Removing ${name} from your avoid list`),
  set_slot_meal: { title: (a) => `Changed ${slotName(a.slot)}`, lines: (a) => a.items, macroItems: (a) => a.items },
  delete_entry: { title: (a) => `Deleted ${a.what}` },
  move_entry: { title: (a) => `Moved ${a.what} to ${a.at}` },
  save_recipe: { title: (a) => `Saved the recipe "${a.name}"`, lines: (a) => a.items, macroItems: (a) => a.items },
  shift_schedule: {
    title: (a) => `Moved ${a.scope === "all" ? "all" : "remaining"} meals ${direction(a.minutes)}`,
    pending: (a) => `Moving ${a.scope === "all" ? "all" : "remaining"} meals ${direction(a.minutes)}`,
  },
  log_water: { title: (a) => `Logged ${cupsLabel(wholeCups(a.ml))} of water`, pending: (a) => `Logging ${cupsLabel(wholeCups(a.ml))} of water` },
  log_weight: { title: (a) => `Weight ${a.kg.toLocaleString()} kg`, pending: (a) => `Logging weight ${a.kg.toLocaleString()} kg` },
  update_profile: { title: profileTitle },
  set_targets: { title: targetsTitle },
  add_to_eats: listMark((name) => `${displayName(name)} → Favored`, (name) => `Adding ${name} to your Favored list`),
  // Clears to neutral; never says it adds the food to Avoid.
  remove_from_eats: listMark((name) => `Took ${displayName(name)} off Favored`, (name) => `Marking ${name} no longer favored`),
  add_to_shopping_list: {
    title: (a) => a.names.length === 1 ? `Added ${a.names[0]} to your list` : `Added ${a.names.length} items to your list`,
    pending: (a) => a.names.length === 1 ? `Adding ${a.names[0]} to your list` : `Adding ${a.names.length} items to your list`,
    lines: (a) => plain(a.names),
  },
  skip_slot: { title: (a) => `Skipped ${onDay(a)}`, pending: (a) => `Skipping ${onDay(a)}` },
  restore_slot: { title: (a) => `Brought back ${onDay(a)}`, pending: (a) => `Bringing back ${onDay(a)}` },
  set_shopping_focus: { title: (a) => `Turned ${a.on ? "on" : "off"} "use my shopping list"`, pending: (a) => `Turning ${a.on ? "on" : "off"} "use my shopping list"`, lines: () => [] },
  log_gut: { title: (a) => `Logged gut check-in: ${a.state}`, pending: (a) => `Logging gut check-in: ${a.state}`, lines: () => [] },
  move_workout: {
    title: (a) => `Moved ${movedWorkouts(a)}`, pending: (a) => `Moving ${movedWorkouts(a)}`,
    lines: (a) => a.moves.length === 1 ? [] : plain(a.moves.map((m) => `${m.workout} to ${newDay(a, m.to)}`)),
  },
  change_exercises: {
    title: (a) => a.changes.length === 1 ? exerciseChange(a.changes[0]) : `Changed ${a.workout}`, pending: (a) => `Changing ${a.workout}`,
    lines: (a) => plain([`${a.changes.length === 1 ? `${a.workout}, ` : ""}${a.date ? dayLabel(a.date) : "every week"}`, ...(a.changes.length === 1 ? [] : a.changes.map(exerciseChange))].map(displayName)),
  },
  log_workout: { title: (a) => `Logged ${workoutName(a)}`, pending: (a) => `Logging ${workoutName(a)}`, lines: (a) => plain([workoutTime(a), workoutFigures(a)]) },
  correct_amount: { title: (a) => `Corrected ${a.what}`, pending: (a) => `Correcting ${a.what}`, lines: (a) => a.foods.map((f) => ({ name: displayName(f.name), grams: f.grams })) },
  mark_eaten: { title: (a) => `Marked ${onDay(a)} as eaten`, pending: (a) => `Marking ${onDay(a)} as eaten` },
  mark_not_eaten: { title: (a) => `Marked ${onDay(a)} as not eaten`, pending: (a) => `Marking ${onDay(a)} as not eaten` },
  set_meal_times: {
    title: (a) => `Set ${mealTimes(a)}`, pending: (a) => `Setting ${mealTimes(a)}`,
    lines: (a) => (a.times.length === 1 ? [] : plain(a.times.map(mealTime))),
  },
  plan_meals: {
    title: (a) => `Planned ${countMeals(a.meals.length)}`, pending: (a) => `Planning ${countMeals(a.meals.length)}`,
    lines: (a) => a.meals.map((m) => ({ name: `${dayLabel(m.date)}, ${slotName(m.slot)}: ${m.title}`, detail: `${kcalOf(m)} kcal · ${m.items.map(itemLine).join(", ")}`, grams: null })),
  },
  set_reminder: { title: (a) => `Reminder: ${remindsAt({ ...a, days: isoDays(a.weekdays) })}`, lines: (a) => plain([a.text]) },
  delete_reminder: {
    title: ({ reminders }) => reminders.length === 1 ? `Deleted reminder: ${remindsAt(reminders[0])}` : `Deleted ${reminders.length} reminders`,
    lines: ({ reminders }) => plain(reminders.map(({ text }) => text)),
  },
  set_meal_count: { title: (a) => `Set ${a.count} meals a day`, pending: (a) => `Setting ${a.count} meals a day` },
  note_meal: { title: (a) => `${noted(a)[0]} ${a.what}`, pending: (a) => `${noted(a)[1]} ${a.what}` },
  change_shopping_list: {
    title: (a) => shoppingTitle(a.lines, ["Ticked off", "Unticked", "Removed", "Changed"]), pending: (a) => shoppingTitle(a.lines, ["Ticking off", "Unticking", "Removing", "Changing"]),
    lines: (a) => (a.lines.length === 1 && (a.lines[0].remove || only(a.lines, "checked", true) || only(a.lines, "checked", false)) ? [] : plain(a.lines.map(lineChange))),
  },
  build_shopping_list: { title: (a) => `Your shopping list ${forDays(a.days)}`, pending: (a) => `Making your shopping list ${forDays(a.days)}`, lines: () => [] },
  change_kitchen: {
    title: (a) => kitchenTitle(a, ["Put", "Took", "Changed"]), pending: (a) => kitchenTitle(a, ["Putting", "Taking", "Changing"]),
    lines: ({ have, gone }) => (have.length === 0 && gone.length === 1 ? [] : [...have, ...plain(gone.map((f) => `${f.name}: gone`))]),
  },
  set_day_type: { title: (a) => `Set ${dayType(a)}`, pending: (a) => `Setting ${dayType(a)}` },
  remove_logged_food: { title: (a) => `Took ${takenOut(a)}`, pending: (a) => `Taking ${takenOut(a)}`, lines: (a) => a.foods.length === 1 ? [] : plain(a.foods.map((food) => displayName(food.name))) },
  routine_change: { title: describeRoutineChange, pending: describeRoutineChange },
  change_runs: { title: (a) => runsTitle(a, false), pending: (a) => runsTitle(a, true), lines: (a) => plain(runsLines(a)) },
};
/** A saved answer can name a kind that this version does not have. */
export const cardFor = (kind: string): CardPart<CoachAction> | undefined => (Object.hasOwn(CARDS, kind) ? CARDS[kind as Kind] as CardPart<CoachAction> : undefined);
