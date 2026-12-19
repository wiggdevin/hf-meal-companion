// Pure plain-language insights derived from whole TrendDays when sample thresholds are met.
import { metGoal, type TrendDay } from "@/lib/trends/series";

type InsightKind = "sleep_intake" | "protein_training" | "weekend_intake" | "active_intake";
type Insight = { kind: InsightKind; text: string; days: number; strength: number };
const [MIN_SIDE_DAYS, MIN_TOTAL_DAYS, MIN_INTAKE_DIFF, MIN_RATE_GAP, MAX_INSIGHTS] = [3, 7, 0.1, 0.25, 3];

const wholeIntake = (d: TrendDay): d is TrendDay & { kcal: number } => d.kcal !== null && !d.intakePartial && d.kcal > 0;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

function intakeSplit(kind: InsightKind, high: number[], low: number[], line: (more: boolean, diff: string, days: number) => string): Insight | null {
  const days = high.length + low.length;
  if (high.length < MIN_SIDE_DAYS || low.length < MIN_SIDE_DAYS || days < MIN_TOTAL_DAYS) return null;
  const ratio = mean(high) / mean(low) - 1;
  return !Number.isFinite(ratio) || Math.abs(ratio) < MIN_INTAKE_DIFF ? null : { kind, text: line(ratio > 0, `${Math.round(Math.abs(ratio) * 100)}%`, days), days, strength: Math.abs(ratio) };
}

function medianSplit(days: TrendDay[], kind: InsightKind, pick: (d: TrendDay) => number | null, ok: (d: TrendDay) => boolean, line: (more: boolean, diff: string, days: number) => string): Insight | null {
  const paired = days.filter((d) => wholeIntake(d) && ok(d));
  if (paired.length < MIN_TOTAL_DAYS) return null;
  const mid = median(paired.map((d) => pick(d) as number));
  const [below, above] = [paired.filter((d) => (pick(d) as number) < mid).map((d) => d.kcal as number), paired.filter((d) => (pick(d) as number) > mid).map((d) => d.kcal as number)];
  return kind === "sleep_intake" ? intakeSplit(kind, below, above, line) : intakeSplit(kind, above, below, line);
}

export const sleepIntake = (days: TrendDay[]): Insight | null =>
  medianSplit(days, "sleep_intake", (d) => d.sleepMin, (d) => d.sleepMin !== null && d.sleepMin > 0, (more, diff, n) => `After shorter sleep you ate about ${diff} ${more ? "more" : "less"} (${n} days).`);

export function weekendIntake(days: TrendDay[]): Insight | null {
  const whole = days.filter(wholeIntake);
  return intakeSplit("weekend_intake", whole.filter((d) => d.weekday === 0 || d.weekday === 6).map((d) => d.kcal), whole.filter((d) => d.weekday !== 0 && d.weekday !== 6).map((d) => d.kcal),
    (more, diff, n) => `On weekends you ate about ${diff} ${more ? "more" : "less"} than on weekdays (${n} days).`);
}

export const activeIntake = (days: TrendDay[]): Insight | null =>
  medianSplit(days, "active_intake", (d) => d.activeKcal, (d) => d.activeKcal !== null && !d.today, (more, diff, n) => `On more active days you ate about ${diff} ${more ? "more" : "less"} (${n} days).`);

export function proteinTraining(days: TrendDay[]): Insight | null {
  const judged = days.filter((d) => d.protein !== null && !d.proteinPartial && d.proteinTarget !== null && d.proteinTarget > 0);
  const [training, rest] = [judged.filter((d) => d.dayType !== "rest"), judged.filter((d) => d.dayType === "rest")];
  if (training.length < MIN_SIDE_DAYS || rest.length < MIN_SIDE_DAYS || judged.length < MIN_TOTAL_DAYS) return null;
  const hits = (list: TrendDay[]) => list.filter((d) => metGoal("protein", d.protein as number, d.proteinTarget as number)).length;
  const [t, r] = [hits(training), hits(rest)];
  const gap = t / training.length - r / rest.length;
  return Math.abs(gap) < MIN_RATE_GAP ? null : { kind: "protein_training", days: judged.length, strength: Math.abs(gap), text: `Protein reached its target on ${t} of ${training.length} training days and ${r} of ${rest.length} rest days.` };
}

export const insights = (days: TrendDay[]): Insight[] =>
  [sleepIntake(days), proteinTraining(days), weekendIntake(days), activeIntake(days)]
    .filter((i): i is Insight => i !== null).sort((a, b) => b.strength - a.strength).slice(0, MAX_INSIGHTS);
