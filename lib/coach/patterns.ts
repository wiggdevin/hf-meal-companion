/**
 * Habits that show in a person's own logs (docs/specs/coach-account-memory.md). Pure.
 * A pattern is a guess: it is shown apart, and the coach hears of it only after a tap on Keep. Its words
 * come from its key alone, so nobody can keep other words under it.
 */
import type { FactTopic, MemoryPattern } from "@/lib/coach/memory-types";
import type { Occasion } from "@/lib/meals/occasion";

/** Eight whole weeks, so that each weekday counts eight times. */
export const PATTERN_WEEKS = 8, PATTERNS_MAX = 3;
const OFTEN = 6, MIN_SESSIONS = 10, SHARE = 0.75;
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];
const MEALS = ["breakfast", "lunch", "dinner"] as const;
/** From this hour to the next one; the hours before 4 belong to the evening. */
const TIMES = { "in the morning": 4, "around midday": 11, "in the afternoon": 14, "in the evening": 17 } as const;
const timeOf = (hour: number) => (Object.keys(TIMES) as (keyof typeof TIMES)[]).findLast((t) => hour >= TIMES[t]) ?? "in the evening";

/** `date` and `hour` are the person's own, at the place of the log. */
export type PatternLogs = { workouts: readonly { date: string; hour: number }[]; meals: readonly { date: string; occasion: Occasion | null }[] };

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const ofWeeks = (least: number) => `${least === PATTERN_WEEKS ? "each" : `${least} or more`} of the last ${PATTERN_WEEKS} weeks`;
/** Monday first. */
const inWeek = (days: number[]) => [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));

/** The words of a key, or null for a key that this app does not write. */
export function patternFact(key: string): { topic: FactTopic; text: string } | null {
  const [kind, what, extra, ...rest] = key.split(":"); if (rest.length || (kind !== "skips" && extra !== undefined)) return null;
  // One habit has one key: each day once, Monday first.
  const days = (raw = "") => { const all = raw.split(",").map(Number); return /^[0-6](?:,[0-6]){0,4}$/.test(raw) && inWeek([...new Set(all)]).join(",") === raw ? list(all.map((d) => DAYS[d])) : null; };
  if (kind === "train-days") { const on = days(what); return on ? { topic: "training", text: `Usually trains on ${on}` } : null; }
  if (kind === "train-time") return Object.hasOwn(TIMES, what ?? "") ? { topic: "training", text: `Usually trains ${what}` } : null;
  const on = days(extra);
  return kind === "skips" && on && (MEALS as readonly string[]).includes(what) ? { topic: "schedule", text: `Usually skips ${what} on ${on}` } : null;
}
/** A newer pattern of the same family takes the place of the older one. */
export const patternFamily = (key: string): string => key.slice(0, key.lastIndexOf(":") + 1);

export function findPatterns({ workouts, meals }: PatternLogs): MemoryPattern[] {
  const found: MemoryPattern[] = [];
  const add = (key: string, seen: string) => { const fact = patternFact(key); if (fact) found.push({ key, ...fact, seen }); };
  /** The weekdays that are in `hits` (one a date) at least six times of eight; a habit of six or seven days has no days to name. */
  const often = (hits: ReadonlySet<string>) => {
    const times = DAYS.map((_, d) => [...hits].filter((date) => weekday(date) === d).length), days = inWeek(DAYS.map((_, d) => d).filter((d) => times[d] >= OFTEN));
    return days.length >= 1 && days.length <= 5 ? { days, least: Math.min(...days.map((d) => times[d])) } : null;
  };
  const training = often(new Set(workouts.map((w) => w.date)));
  if (training) add(`train-days:${training.days.join(",")}`, `In ${ofWeeks(training.least)}`);
  if (workouts.length >= MIN_SESSIONS) for (const time of Object.keys(TIMES)) {
    const at = workouts.filter((w) => timeOf(w.hour) === time).length;
    if (at >= workouts.length * SHARE) add(`train-time:${time}`, `${at} of your last ${workouts.length} workouts`);
  }
  // A day without any log says nothing, and a log without a known meal could be the one that looks skipped.
  const days = new Map<string, Set<Occasion | null>>();
  for (const m of meals) days.set(m.date, (days.get(m.date) ?? new Set()).add(m.occasion));
  const logged = [...days].filter(([, had]) => !had.has(null) && !had.has("other") && MEALS.some((meal) => had.has(meal)));
  for (const meal of MEALS) {
    const full = logged.filter(([, had]) => MEALS.every((m) => m === meal || had.has(m)));
    const without = often(new Set(full.filter(([, had]) => !had.has(meal)).map(([date]) => date)));
    const others = full.filter(([date]) => !without?.days.includes(weekday(date))), eaten = others.filter(([, had]) => had.has(meal)).length;
    // Only a day that stands out: a person who never logs this meal has no such day.
    if (without && others.length >= 10 && eaten >= others.length * SHARE) add(`skips:${meal}:${without.days.join(",")}`, `No ${meal} in your log in ${ofWeeks(without.least)}`);
  }
  return found;
}
