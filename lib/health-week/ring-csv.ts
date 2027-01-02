import { stressLevels, resilienceLevels } from "@/lib/health/ring-signals";
import type { Night } from "./schema";

// Oura Trends and membership export files measure durations in seconds.
// Do not treat a missing field, another file's generic score or a blank as 0.
export function csvNight(row: Record<string, string>): Night | null {
  const number = (...names: string[]) => {
    const raw = names.map((k) => row[k]).find(Boolean);
    if (!raw) return undefined;
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)%?$/.test(raw)) throw new Error("Invalid reading");
    return Number(raw.replace(/%$/, "").replace(",", "."));
  };
  const duration = (minutes: string, ...seconds: string[]) => {
    const n = number(...seconds);
    return n === undefined ? number(minutes) : Math.round(n / 60);
  };
  const type = row.type?.toLowerCase();
  if (type === "late_nap" || type === "sleep" || type === "rest" || type === "deleted") return null;
  // Depending on the export, spo2_percentage is a scalar or a nested average.
  const spo2 = () => {
    const raw = row["spo2 percentage"];
    if (raw?.startsWith("{")) {
      const m = /^\{\s*["']average["']\s*:\s*(\d+(?:\.\d+)?)\s*\}$/.exec(raw);
      if (!m) throw new Error("Check oxygen value");
      return Number(m[1]);
    }
    return number("spo2", "average spo2", "average blood oxygen", "blood oxygen", "spo2 percentage", "spo2 percentage.average", "spo2 percentage average");
  };
  const detail = {
    stressHigh: duration("stress minutes","stress high"), recoveryHigh: duration("recovery minutes","recovery high"),
    stressSummary: stressLevels.find(s=>s===row["day summary"]?.toLowerCase()),
    resilience: resilienceLevels.find(s=>s===(row.resilience || row.level)?.toLowerCase()),
    deep: duration("deep minutes", "deep sleep duration"),
    light: duration("light minutes", "light sleep duration"),
    rem: duration("rem minutes", "rem sleep duration"),
    awake: duration("awake minutes", "awake time", "awake time duration"),
    efficiency: number("sleep efficiency", "efficiency"),
    sleepScore: number("sleep score"),
    activityScore: number("activity score"),
    tempDelta: number("temperature deviation", "body temperature deviation", "temperature deviation (°c)", "body temperature deviation (°c)", "temp delta"),
    spo2: spo2(),
    respiratoryRate: number("respiratory rate", "average breath", "average respiratory rate"),
  };
  const night: Night = {
    date: row["bedtime end"]?.slice(0,10) || row.date || row.day, source: "oura_csv", sleep: duration("sleep minutes","total sleep duration") ?? null,
    hrv: number("average hrv", "average hrv (ms)", "hrv") ?? null,
    pulse: number("lowest resting heart rate", "resting heart rate", "lowest heart rate", "pulse") ?? null,
    readiness: number("readiness score", "readiness") ?? null,
    inBed: duration("in bed minutes", "time in bed", "total bedtime"),
    steps: number("steps", "step count"), active: number("active calories", "activity burn", "active kcal"),
    detail: Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined)),
  };
  return [night.hrv,night.pulse,night.sleep,night.readiness,night.steps,night.active,night.inBed,...Object.values(detail)]
    .some((n) => n != null) ? night : null;
}
