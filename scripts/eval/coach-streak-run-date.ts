import type { StreakRunConfig } from "./coach-streak-state";

const DEFAULT_RUN_DATE = "2026-09-19";

export function withRunDate(config: StreakRunConfig, raw: string | undefined = process.env.COACH_STREAK_RUN_DATE): StreakRunConfig {
  const runDate = raw?.trim();
  if (!runDate || config.category !== null) return config;
  if (!/^\d{4}-\d{2}-\d{2}[a-z0-9]*(-[a-z0-9]+)*$/.test(runDate)) {
    throw new Error("COACH_STREAK_RUN_DATE must be YYYY-MM-DD, optionally followed by a lowercase suffix.");
  }
  const swap = (v: string) => v.replaceAll(DEFAULT_RUN_DATE, runDate);
  return { ...config, statePath: swap(config.statePath), reportPath: swap(config.reportPath),
    turnDir: swap(config.turnDir), title: swap(config.title) };
}
