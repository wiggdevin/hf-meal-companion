import type { DailyHealthRow, RecoveryMorning } from "@/lib/health/contract";
import { addDays } from "@/lib/recipes-hub/put-in-meal";

type Status = "hold" | "ease" | "normal" | "unknown";
const MIN_READINGS = 7;
const usable = (n: number | null | undefined, min = 0, max = Infinity) =>
  n != null && Number.isFinite(n) && n >= min && n <= max ? n : null;
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const sorted = [...xs].sort((a, b) => a - b);
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2;
};

function pulse(morning: RecoveryMorning | undefined, history: DailyHealthRow[], key: "hrv" | "rhr") {
  const sourceKey = key === "hrv" ? "hrvSource" : "rhrSource";
  const source = morning?.[sourceKey] ?? null;
  const value = source ? usable(morning?.[key], Number.EPSILON) : null;
  const samples = history.flatMap(({ morning: m }) => {
    const sample = usable(m?.[key], Number.EPSILON);
    return source && m?.[sourceKey] === source && sample !== null ? [sample] : [];
  });
  const baseline = samples.length >= MIN_READINGS ? median(samples) : null;
  return { source, value, baseline, count: samples.length };
}

/** Conservative workout prompts, never a diagnosis or an instruction to add weight.
 * Same sleep, readiness and heart flags as dynamic nutrition. Require seven
 * comparable readings and use their median so a single outlier has less sway. */
export function recoveryWeek(days: DailyHealthRow[], today: string) {
  const unique = new Map(days.map((d) => [d.local_date, d]));
  const now = unique.get(today), morning = now?.morning;
  const since = addDays(today, -28), lastWeek = addDays(today, -7);
  const history = [...unique.values()].filter((d) => d.local_date >= since && d.local_date < today);
  const week = history.filter((d) => d.local_date >= lastWeek);
  const sleep = usable(morning?.minutes, 1, 1440);
  const readiness = usable(now?.readiness_score, 0, 100);
  const hrv = pulse(morning, history, "hrv"), rhr = pulse(morning, history, "rhr");
  const reasons: string[] = [];
  const short = sleep !== null && sleep < 360;
  const low = readiness !== null && readiness < 60;
  if (short) reasons.push("under six hours of sleep");
  if (low) reasons.push("low readiness");
  if (hrv.value !== null && hrv.baseline !== null && hrv.value < 0.8 * hrv.baseline) reasons.push("HRV below your usual level");
  if (rhr.value !== null && rhr.baseline !== null && rhr.value > rhr.baseline + 7) reasons.push("resting pulse above your usual level");
  const ease = short || low || reasons.length >= 2;
  if (morning?.disputed) reasons.push("conflicting sleep readings");
  if (sleep !== null && !short && sleep < 420) reasons.push("under seven hours of sleep");
  if (readiness !== null && !low && readiness < 70) reasons.push("lower readiness");
  const status: Status = ease ? "ease" : reasons.length ? "hold" : sleep === null ? "unknown" : "normal";
  const text = {
    ease: "Keep it easy or rest. Skip increases today.",
    hold: "Keep the load steady and check how warm-ups feel.",
    unknown: "No main sleep available for this morning. Check how you feel before training.",
    normal: "Follow your plan if you feel well. Keep any scheduled rest day.",
  };
  const reason = reasons.join(", ");
  const summary = reason ? `${reason[0].toUpperCase()}${reason.slice(1)}. ${text[status]}` : text[status];
  const prior = (read: (row: DailyHealthRow) => number | null) => {
    const samples = week.map(read).filter((n): n is number => n !== null);
    return { median: median(samples), count: samples.length };
  };
  return {
    status, summary, readiness, sleep, hrv, rhr, detail: now?.detail ?? {},
    sleepSource: morning?.sleepSource ?? null, inBed: usable(morning?.inBed, 1, 1440),
    steps: usable(now?.steps), active: usable(now?.active_kcal),
    priorSleep: prior((d) => usable(d.morning?.minutes, 1, 1440)),
    priorSteps: prior((d) => usable(d.steps)), priorActive: prior((d) => usable(d.active_kcal)),
  };
}
