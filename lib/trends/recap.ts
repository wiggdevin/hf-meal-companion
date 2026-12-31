// Pure: a full week (Monday to Sunday) or calendar month in figures, beside the one before it. A day without data is left out, never read as 0.
import { SHORT_MIN_SPAN_DAYS, SHORT_MIN_WEIGH_DAYS, SHORT_WINDOW_DAYS, toDayNumber } from "@/lib/expenditure";
import { lineAt, theilSen } from "@/lib/expenditure-slope";
import { withPhoneWeights } from "@/lib/health/daily";
import { kgToLb } from "@/lib/health/units";
import type { TargetEligibility } from "@/lib/profile/rate-eligibility";
import { mostRecentMonday } from "@/lib/today/week-date";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText, lengthText } from "@/lib/training/figures";
import { buildTrendDays, dailyPoints, dayIntake, formatMetric, goalProgress, isoShift, monthDay, windowDates, type TrendDay } from "@/lib/trends/series";
import type { HealthWindow, NightWindow, WorkoutWindow } from "@/lib/trends/sources";
import type { Store } from "@/lib/types";

export type RecapSpan = "week" | "month";
export type Period = { from: string; to: string };
/** `read` also covers the two weeks behind the trend at the start of `before`: 76 days at most, inside the limit of every route it is asked from. */
export type RecapPeriods = { span: RecapSpan; now: Period; before: Period; read: Period };
/** `hide`: no calories and no weight for this person. Null when that could not be read, and then neither is shown. */
export type RecapRead = { hide: boolean | null; health: HealthWindow; nights: NightWindow; workouts: WorkoutWindow; distance: DistanceUnit };
export type RecapLine = { label: string; value: string; note?: string; change?: string };
/** `none`: what was not recorded at all. `unread`: what could not be read, so nothing is said about it. */
export type RecapView = { lines: RecapLine[]; none: string[]; unread: string[] };
/** The fewest days on both sides behind a change from the period before. */
export const ENOUGH_DAYS: Record<RecapSpan, number> = { week: 4, month: 14 };

/** Food, workouts, sleep, steps and weigh-ins: only when `none` names them all was nothing recorded. One that is off or hidden is not named. */
export const RECAP_KINDS = 5;

const firstOfMonth = (date: string, add: number): string => {
  const at = Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1 + add;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}-01`;
};
function periodOf(span: RecapSpan, today: string, back: number): Period {
  const start = (n: number) => (span === "week" ? isoShift(mostRecentMonday(today), -7 * n) : firstOfMonth(today, -n));
  return { from: start(back + 1), to: isoShift(start(back), -1) };
}
/** `back` counts from the last one that is over: 0 is last week or last month. */
export function recapPeriods(span: RecapSpan, today: string, back: number): RecapPeriods {
  const [now, before] = [periodOf(span, today, back), periodOf(span, today, back + 1)];
  return { span, now, before, read: { from: isoShift(before.from, -SHORT_WINDOW_DAYS), to: now.to } };
}
export function periodName({ span, now }: RecapPeriods, today: string): string {
  if (span === "month") return new Date(`${now.from}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${monthDay(now.from)} to ${monthDay(now.to)}${now.to.slice(0, 4) === today.slice(0, 4) ? "" : `, ${now.to.slice(0, 4)}`}`;
}

/** Calories and weight stay out for an eating disorder, a pregnancy, breastfeeding, and anyone under 18. */
export const hidesFigures = ({ holds, minor }: TargetEligibility): boolean =>
  minor || holds.some((hold) => hold === "eating_disorder" || hold === "pregnancy" || hold === "breastfeeding");

type Average = { value: number; days: number; target: number | null };
type Day = TrendDay & { logged: boolean };
type Side = {
  length: number; logged: number; onTarget: { met: number; of: number } | null; kcal: Average | null; protein: Average | null;
  sleep: Average | null; steps: Average | null; weight: { kg: number; weighIns: number } | null; weighIns: number;
  workouts: { count: number; minutes: number; metres: number };
};
const mean = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
/** The target is the average over the same days, each by the revision in force on it, and only when every one of them had one. */
function average(days: Day[], value: (d: Day) => number | null, target: (d: Day) => number | null = () => null): Average | null {
  const counted = days.filter((d) => value(d) !== null), targets = counted.map(target).filter((t) => t !== null);
  return counted.length === 0 ? null
    : { value: mean(counted.map((d) => value(d)!)), days: counted.length, target: targets.length === counted.length ? mean(targets) : null };
}
/** The trend on one date: the line through the weigh-ins of the two weeks up to it, with the minimums of the calorie estimate and the weight badge. */
function trendOn(weights: ReadonlyMap<string, number>, date: string): { kg: number; dates: string[] } | null {
  const dates = windowDates(date, SHORT_WINDOW_DAYS).filter((d) => weights.has(d));
  const line = dates.length < SHORT_MIN_WEIGH_DAYS ? null : theilSen(dates.map((d) => ({ day: toDayNumber(d), kg: weights.get(d)! })));
  return line && line.spanDays >= SHORT_MIN_SPAN_DAYS ? { kg: lineAt(line, toDayNumber(date)), dates } : null;
}
function sideOf({ from, to }: Period, all: Day[], { nights, workouts }: RecapRead): Side {
  const days = all.filter((d) => from <= d.date && d.date <= to);
  const weights = new Map(all.flatMap((d): [string, number][] => (d.weightKg !== null && d.weightKg > 0 ? [[d.date, d.weightKg]] : [])));
  const start = trendOn(weights, isoShift(from, -1)), end = trendOn(weights, to);
  const done = workouts.status === "ok" ? workouts.workouts.filter((w) => from <= w.date && w.date <= to) : [];
  return {
    length: days.length, logged: days.filter((d) => d.logged).length, onTarget: goalProgress(dailyPoints(days, "kcal"), "kcal"),
    kcal: average(days, (d) => (d.intakePartial ? null : d.kcal), (d) => d.kcalTarget),
    protein: average(days, (d) => (d.proteinPartial ? null : d.protein), (d) => d.proteinTarget),
    // The night that ended that morning, "last night" on Today: a week or month that is over then has all of its nights.
    sleep: average(days, (d) => (nights.status === "ok" ? nights.minutes.get(isoShift(d.date, -1)) ?? null : null)),
    steps: average(days, (d) => d.steps),
    weight: start && end ? { kg: end.kg - start.kg, weighIns: new Set([...start.dates, ...end.dates]).size } : null,
    weighIns: days.filter((d) => weights.has(d.date)).length,
    workouts: { count: done.length, minutes: done.reduce((sum, w) => sum + w.minutes, 0), metres: done.reduce((sum, w) => sum + (w.metres ?? 0), 0) },
  };
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function recapView({ store, today, periods, read }: { store: Store; today: string; periods: RecapPeriods; read: RecapRead }): RecapView {
  const { span } = periods, { from, to } = periods.read, { health, nights, workouts } = read, shown = read.hide === false;
  const dates = windowDates(to, toDayNumber(to) - toDayNumber(from) + 1);
  const all = buildTrendDays({ store, today, dates, cups: null, waterGoal: null, health: health.status === "ok" ? withPhoneWeights(health.rows, store.days, to) : null })
    .map((d) => ({ ...d, logged: dayIntake(store.days[d.date]) !== null }));
  const now = sideOf(periods.now, all, read), before = sideOf(periods.before, all, read);
  const earlier = `The ${span} before:`, enough = (a: number, b: number) => Math.min(a, b) >= ENOUGH_DAYS[span];
  const lines: RecapLine[] = [], none: string[] = [];
  const add = (label: string, value: string, note = "", change: string | false | null = null) =>
    void lines.push({ label, value, ...(note ? { note } : {}), ...(change ? { change } : {}) });
  const addAverage = (label: string, key: "kcal" | "protein" | "sleep" | "steps", text: (n: number) => string, per: "day" | "night", by = text) => {
    const [a, b] = [now[key], before[key]]; if (!a) return;
    const diff = b && enough(a.days, b.days) ? a.value - b.value : null;
    add(label, `${text(a.value)} a ${per}`, `${a.target === null ? "" : `Target ${text(a.target)}. `}From ${plural(a.days, per)}.`,
      diff === null ? null : diff === 0 ? `The same as the ${span} before.` : `${by(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than the ${span} before.`);
  };

  if (now.logged === 0) none.push("food");
  else add("Days logged", `${now.logged} of ${now.length}`, "", enough(now.logged, before.logged) && `${earlier} ${before.logged} of ${before.length}.`);
  if (shown) {
    const [a, b] = [now.onTarget, before.onTarget];
    if (a) add("Days on target", `${a.met} of ${a.of}`, "Within 10% of that day's calorie target.", b && enough(a.of, b.of) && `${earlier} ${b.met} of ${b.of}.`);
    addAverage("Calories", "kcal", (n) => formatMetric("kcal", n), "day");
  }
  addAverage("Protein", "protein", (n) => formatMetric("protein", n), "day");

  const figures = ({ minutes, metres }: Side["workouts"]) =>
    [...(minutes > 0 ? [lengthText(minutes * 60_000)] : []), ...(metres > 0 ? [distanceText(metres, read.distance)] : [])];
  if (now.workouts.count > 0) {
    const note = figures(now.workouts).join(", ");
    add("Workouts", `${now.workouts.count}`, note && `${note}.`, before.workouts.count > 0 && `${earlier} ${[before.workouts.count, ...figures(before.workouts)].join(", ")}.`);
  } else if (workouts.status === "ok") none.push("workouts");
  if (nights.status === "ok" && !now.sleep) none.push("sleep");
  addAverage("Sleep", "sleep", (n) => formatMetric("sleep", n), "night", (n) => lengthText(n * 60_000));
  if (health.status === "ok" && !now.steps) none.push("steps");
  addAverage("Steps", "steps", (n) => n.toLocaleString("en-US"), "day");
  if (shown && health.status !== "unavailable") {
    const unit = store.settings.weightUnit ?? "lb";
    const moved = (kg: number) => {
      const by = Math.round((unit === "lb" ? kgToLb(kg) : kg) * 10) / 10;
      return by === 0 ? "steady" : `${by > 0 ? "up" : "down"} ${Math.abs(by)} ${unit}`;
    };
    if (now.weight) {
      const text = moved(now.weight.kg);
      add("Weight trend", text[0].toUpperCase() + text.slice(1), `From ${now.weight.weighIns} weigh-ins.`, before.weight && `${earlier} ${moved(before.weight.kg)}.`);
    } else if (now.weighIns > 0) add("Weight trend", "Not known", "It needs about three weigh-ins a week.");
    else none.push("weigh-ins");
  }
  const unread = [
    read.hide === null && "calories", workouts.status === "unavailable" && "workouts", nights.status === "unavailable" && "sleep",
    health.status === "unavailable" && "steps", (read.hide === null || (shown && health.status === "unavailable")) && "weight",
  ].filter((name) => name !== false);
  return { lines, none, unread };
}
