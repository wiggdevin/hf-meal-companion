/** Day card summary helpers: next meal, Monday–Sunday week summary, and single next-step copy. Pure. */
import { dayHasPartialNutrition, resolveDay } from "@/lib/resolve";
import { plannedRuleMark, ruleMarkKey } from "@/lib/rule-mark";
import { completionFor, mondayFor, shiftCalendarDay } from "@/lib/today/calendar";
import { illustrativeMealImage } from "@/lib/today/meal-art";
import type { ResolvedDay, ResolvedSlot, RuleMark, Store } from "@/lib/types";

export type NextMeal = {
  slot: ResolvedSlot["slot"]; label: string; name: string; time: string;
  kcal: number; protein: number; image: string | null; mealId?: string; mark?: RuleMark | null;
};
export type WeekDay = {
  date: string; letter: string; kcal: number; partial?: boolean; target: number | null;
  status: ReturnType<typeof completionFor>; isToday: boolean; isViewed: boolean;
};
export type WeekSummary = {
  days: WeekDay[]; onPlan: number; elapsed: number; averageKcal: number | null; averagePartial?: boolean;
};
type NextStepInput = {
  when: "today" | "past" | "future"; planned: number; next: NextMeal | null; water?: { cups: number; goal: number };
};

const LETTERS = ["M", "T", "W", "T", "F", "S", "S"];
const minutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : Number.POSITIVE_INFINITY;
};

export const nextMealKey = (next: NextMeal | null) =>
  next ? [next.slot, next.mealId, next.name, next.kcal, next.protein, ruleMarkKey(next.mark)].join("|") : "";

export function nextMeal(slots: ResolvedSlot[], nowMinutes: number | null, hold: RuleMark | null = null): NextMeal | null {
  const open = slots.filter((s) => s.meal !== null && !s.eaten).sort((a, b) => minutes(a.time) - minutes(b.time));
  if (!open.length) return null;
  const pick = (nowMinutes === null ? open : open.filter((s) => minutes(s.time) >= nowMinutes - 120))[0] ?? open[0];
  return {
    slot: pick.slot, label: pick.label, name: pick.meal?.name ?? pick.label, time: pick.time,
    kcal: Math.round(pick.macros.kcal), protein: Math.round(pick.macros.protein),
    image: illustrativeMealImage(pick.meal?.name ?? pick.label, pick.components),
    mealId: pick.meal?.id, mark: plannedRuleMark(pick) ?? hold,
  };
}

/** What is ahead on the plate. An empty place in the plan is not a meal eaten. */
export type MealsAhead = "next" | "done" | "unplanned";
export const mealsAhead = (slots: ResolvedDay["slots"], next: NextMeal | null): MealsAhead =>
  next ? "next" : slots.length > 0 && slots.every((s) => s.eaten) ? "done" : "unplanned";

export function weekSummary(store: Store, viewed: string, today: string, eligibleIds?: ReadonlySet<string>): WeekSummary {
  const monday = mondayFor(viewed);
  const days = LETTERS.map((letter, index): WeekDay => {
    const date = shiftCalendarDay(monday, index);
    const day = resolveDay(store, date, 0, eligibleIds);
    return {
      date, letter, kcal: Math.round(day.consumed.kcal), partial: dayHasPartialNutrition(day),
      target: day.targets ? Math.round(day.targets.kcal) : null, status: completionFor(day, today, store.days[date]),
      isToday: date === today, isViewed: date === viewed,
    };
  });
  const past = days.filter((d) => d.date <= today);
  const logged = past.filter((d) => d.kcal > 0);
  return {
    days, onPlan: past.filter((d) => d.status === "all done").length, elapsed: past.length,
    averageKcal: logged.length ? Math.round(logged.reduce((s, d) => s + d.kcal, 0) / logged.length) : null,
    averagePartial: logged.some((d) => d.partial),
  };
}

export function nextStep({ when, planned, next, water }: NextStepInput): string {
  if (planned === 0) return when === "future" ? "Nothing is planned for this day yet." : "Nothing is planned. Tap + to log what you have.";
  if (when === "future") return "Coming up. Tap a meal below to change it.";
  if (when === "past") return next ? "Tick the meals you had so this day counts." : "Mark this day fully logged if nothing else went in.";
  if (!next) return "No other meal is planned. Mark the day fully logged when you're done.";
  return water && water.goal > 0 && water.cups === 0 ? "No water yet today. Tap the cup to log some." : "Tick each meal once you've had it.";
}
