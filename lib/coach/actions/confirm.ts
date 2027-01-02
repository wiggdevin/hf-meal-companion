/** These wait for Confirm or Dismiss: what removes food-safety protection, what sets the targets, meals on several days, and a log whose reply did not pass the food rules. */
import type { CoachAction } from "@/lib/coach/actions";
import { dayLabel, displayName, slotName } from "@/lib/coach/actions/copy";
import { countMeals } from "@/lib/coach/actions/plan-meals";
import { isSeries } from "@/lib/coach/actions/set-slot-meal";
import type { Settings } from "@/lib/types";

const setsTargets = (a: CoachAction): boolean =>
  a.kind === "set_targets" || (a.kind === "update_profile" && (a.goal !== undefined || a.activityLevel !== undefined));
const daysOf = (a: CoachAction): string[] => [...new Set(a.kind === "set_slot_meal" ? a.dates ?? (a.date ? [a.date] : []) : a.kind === "set_day_type" ? a.dates : a.kind === "plan_meals" ? a.meals.map((m) => m.date) : [])].sort();
export const needsConfirmation = (action: CoachAction): boolean =>
  action.reviewWithRoutine === true || action.kind === "routine_change" || action.kind === "remove_from_avoid" || (action.kind === "add_to_eats" && action.verdict !== "allowed") || setsTargets(action) || action.kind === "plan_meals" || (action.kind === "set_slot_meal" && isSeries(action))
  || (action.kind === "log_meal" && action.confirm === true);
const TAP_CONFIRM = /\b(?:tap|press|hit|click)\W+(?:(?:on|the)\W+)*confirm\b/i;
/** The answer tells them to tap Confirm. With no action behind it there is no such card, unless the answer before this one had it. */
export const promisesCard = (reply: string, before: string | null): boolean => TAP_CONFIRM.test(reply) && !TAP_CONFIRM.test(before ?? "");
/** The words of an answer can say that it is done. The card says that it is not, and so does this. */
export function waitingText(text: string, actions: readonly CoachAction[]): string {
  const waiting = actions.filter(needsConfirmation).length, saved = actions.every((a) => a.kind === "log_meal") ? "logged" : "saved";
  if (!waiting || TAP_CONFIRM.test(text)) return text;
  const said = text.trim().replace(/[\p{L}\p{N}]$/u, "$&.");
  return `${said} ${waiting === actions.length ? `Nothing is ${saved} until you tap Confirm.` : waiting === 1 ? "One part waits: tap Confirm to save it." : `${waiting} parts wait: tap Confirm on each to save it.`}`.trim();
}
export const favorRefusedLine = (name: string): string =>
  `I didn't mark ${name} Favored — it goes against your food rules.`;

const GOAL = { lose_fat: "fat loss", recomp: "recomposition", maintain: "maintenance", gain_muscle: "muscle gain" } as const;
const ALSO: Partial<Record<string, string>> = { heightCm: "height", weightKg: "weight", birthYear: "birth year", sex: "sex", bodyFatPct: "body fat",
  trainingWeekdays: "training days", weightUnit: "weight unit", heightUnit: "height unit" };
/** What a change of the profile touches, in words, without the goal and the activity. */
export const profileParts = (a: Extract<CoachAction, { kind: "update_profile" }>): string[] => Object.keys(a).flatMap((k) => ALSO[k] ?? []);
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** What the card proposes, where the title of a saved change does not say it. */
export function proposalTitle(a: CoachAction): string | null {
  const n = daysOf(a).length, days = n === 1 ? "1 day" : `${n} days`;
  if (a.reviewWithRoutine) {
    switch (a.kind) {
      case "move_workout": return a.moves.map(m => `Move ${m.workout} from ${dayLabel(m.from)} to ${dayLabel(m.to)}`).join(" · ") + (a.everyWeek ? " every week" : "");
      case "change_exercises": return `Edit ${a.workout} ${a.date ? dayLabel(a.date) : "every week"}`;
      case "skip_slot": return `Skip ${slotName(a.slot)} on ${dayLabel(a.date)}`;
      case "restore_slot": return `Restore ${slotName(a.slot)} on ${dayLabel(a.date)}`;
      case "add_slot_item": return `Add to ${slotName(a.slot)} on ${dayLabel(a.date)}`;
      case "remove_slot_item": return `Remove ${a.name} from ${slotName(a.slot)} on ${dayLabel(a.date)}`;
      case "set_slot_item": return `Set ${a.name} to ${a.grams} g for ${slotName(a.slot)} on ${dayLabel(a.date)}`;
    }
  }
  if (a.kind === "set_day_type" && a.reviewWithRoutine) return `Use ${a.dayAs === "schedule" ? "scheduled" : a.dayAs + "-day"} meals for ${datesLine(a)}`;
  if (a.kind === "set_slot_meal" && (isSeries(a) || a.reviewWithRoutine)) return `${displayName(slotName(a.slot))} on ${days}${a.title ? `: ${a.title}` : ""}`;
  if (a.kind === "plan_meals") return `${countMeals(a.meals.length)} on ${days}`;
  if (a.kind === "log_meal") return a.confirm ? `Log ${a.slot === "snack" ? "a snack" : slotName(a.slot)}${a.title ? `: ${a.title}` : ""}` : null;
  if (a.kind !== "update_profile" || !setsTargets(a)) return null;
  return [a.goal && `Goal: ${GOAL[a.goal]}`, a.activityLevel && `Activity: ${a.activityLevel.replace("_", " ")}`].filter(Boolean).join(" · ");
}
function datesLine(a: CoachAction): string {
  const days = daysOf(a), on = a.kind === "set_slot_meal" && a.weekdays?.length && a.weekdays.length < 7 ? `, only ${[...a.weekdays].sort().map((d) => WEEKDAYS[d]).join(", ")}` : "";
  return days.length < 5 ? days.map(dayLabel).join(" · ") : `${dayLabel(days[0])} to ${dayLabel(days.at(-1)!)}${on}`;
}
const targetsNow = (s: Pick<Settings, "activeTargetProfile"> | undefined): string[] => {
  const now = s?.activeTargetProfile, day = (name: string, m: { kcal: number; protein: number }) => `${name} day ${Math.round(m.kcal).toLocaleString("en-US")} kcal, ${Math.round(m.protein)} g protein`;
  return now ? [`Now: ${day("training", now.training)}; ${day("rest", now.rest)}.`] : [];
};
/** `heldBy` gives the names on this phone's Avoid list that hold a food: "Eggs" for "Egg". */
export function proposalLines(action: CoachAction, settings?: Pick<Settings, "activeTargetProfile">, heldBy: (name: string) => readonly string[] = () => []): string[] {
  if (action.reviewWithRoutine && action.kind === "change_exercises")
    return action.changes.map(c => [c.remove && "Remove " + c.remove, c.add && "Add " + c.add].filter(Boolean).join(" · "));
  if (action.reviewWithRoutine && action.kind === "set_day_type" && action.workouts?.length)
    return ["This changes meals only. Your scheduled workouts stay in place."];
  if(action.kind==="routine_change"){
    if(["active","planned","stopped"].includes(action.step)) return ["This records a decision you already made. Check changes with your pharmacist or clinician first. It does not change prescriptions."];
    if(["taken","untaken"].includes(action.step))return ["Only log what you already took. This is not a reminder to take another dose."];
    if(["pickup","remove_pickup"].includes(action.step))return ["Only your private list changes. No purchase will be made."];
    if(action.keepMeals)return ["Applies to your workout only. Your meal days stay unchanged and your base program stays intact."];
    return ["Applies to the dates shown. Your base program stays intact."];
  }
  if (action.kind === "remove_from_avoid") {
    const held = heldBy(action.name);
    return [...(held.some((name) => name !== action.name) ? [`Confirming takes ${held.join(" and ")} off your Avoid list.`] : []), "Your other food rules still apply."];
  }
  if (action.kind === "set_targets") return targetsNow(settings);
  if (action.kind === "update_profile") {
    const also = profileParts(action);
    return setsTargets(action) ? ["Your calorie and macro targets are worked out again from this.", ...targetsNow(settings), ...(also.length ? [`It also saves your ${also.join(", ")}.`] : [])] : [];
  }
  if (action.kind === "set_slot_meal") return isSeries(action) || action.reviewWithRoutine ? [datesLine(action), "It takes the place of what is planned there."] : [];
  if (action.kind === "log_meal") {
    const at = action.at ?? (action.slot === "snack" ? action.askedAt : undefined);
    return action.confirm ? [`${dayLabel(action.date)}${at ? ` at ${at}` : ""}`, ...(action.instead ? ["It takes the place of what is planned there."] : [])] : [];
  }
  if (action.kind === "plan_meals") return ["This takes the place of what is planned there."];
  if (action.kind !== "add_to_eats") return [];
  const held = heldBy(action.name);
  if (held.length > 1) return [`${held.join(" and ")} are on your Avoid list. Confirming takes them off.`];
  return [held.length === 1 || action.verdict === "blocked"
    ? `${held[0] ?? action.name} is on your Avoid list. Confirming takes it off.`
    : `${action.name} could not be checked against your food rules.`];
}
