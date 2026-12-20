import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as E from "@/lib/expenditure";
import * as C from "@/lib/expenditure-cycle";
import { BMR_KCAL, PRIOR_KCAL } from "@/lib/expenditure.fixtures";

const EXP: Record<string, unknown> = {
  ENGINE_VERSION: "exp-3.1.0", KCAL_PER_KG: 7700, ROUND_KCAL: 10, MIN_ENERGY_COVERAGE: 0.95,
  MIN_QUALIFIED_KCAL: 1000, SHORT_WINDOW_DAYS: 14, LONG_WINDOW_DAYS: 28, SHORT_MIN_QUALIFIED: 10,
  SHORT_MIN_WEIGH_DAYS: 6, SHORT_MIN_SPAN_DAYS: 11, LONG_MIN_QUALIFIED: 14, LONG_MIN_WEIGH_DAYS: 12,
  LONG_MIN_SPAN_DAYS: 24, LONG_MIN_PER_WEEK_BLOCK: 2, MAX_STALE_DAYS: 2, FADE_START_DAYS: 14,
  FADE_LENGTH_DAYS: 28, PROPOSAL_MIN_QUALIFIED_28: 21, PROPOSAL_MIN_CALENDAR_DAYS: 28,
  AGREEMENT_MIN_KCAL: 150, AGREEMENT_PCT: 0.08, CLEAN_HISTORY_DAYS: 7, MAX_HALF_WIDTH_KCAL: 200,
  MAX_HALF_WIDTH_PCT: 0.1, FAR_FROM_SEED_PCT: 0.35, FLAG_RELEASE_DAYS: 14, BMR_LOW: 0.9, BMR_HIGH: 2.2,
  MIN_HALF_WIDTH_KCAL: 150, SEED_HALF_WIDTH_PCT: 0.15, RANGE_HISTORY_DAYS: 14, HELD_LOOKBACK_DAYS: 28,
  CYCLE_MIN_QUALIFIED: 28, PRE_CYCLE_MAX_WEIGHT: 0.5, POST_STEP_DAYS: 28, WEIGH_EPISODE_GAP_DAYS: 14,
  CYCLE_PERSIST_NIGHTS: [14, 28], CYCLE_PERIOD_TOLERANCE_DAYS: 3,
};
const CYC: Record<string, unknown> = {
  CYCLE_WINDOW_DAYS: 56, CYCLE_MIN_SPAN_DAYS: 38, CYCLE_MIN_WEIGH_DAYS: 16, CYCLE_MIN_AMPLITUDE_KG: 0.3,
  CYCLE_MIN_BIC_GAIN: 10, CYCLE_MIN_OUTLIER_KG: 0.5, BREAK_EDGE_DAYS: 7, MIN_STEP_KG: 0.7,
  MIN_HALF_AMPLITUDE_SHARE: 0.5, MAX_HALF_PHASE_RAD: Math.PI / 3,
  CYCLE_PERIODS: [24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35],
};
const pick = (mod: Record<string, unknown>, keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, Array.isArray(mod[k]) ? [...(mod[k] as unknown[])] : mod[k]]));

describe("engine constants, thresholds and isQualifiedDay", () => {
  it("pins exp-3.1.0, fluid-cycle (R10), BMR clamp, seeds, toDayNumber and SQL floor", () => {
    expect(pick(E, Object.keys(EXP))).toEqual(EXP);
    expect(pick(C, Object.keys(CYC))).toEqual(CYC);
    expect([Math.round(E.BMR_LOW * BMR_KCAL), Math.round(E.BMR_HIGH * BMR_KCAL)]).toEqual([1235, 3018]);
    expect([PRIOR_KCAL, BMR_KCAL, E.MIN_ENERGY_COVERAGE, E.MIN_QUALIFIED_KCAL]).toEqual([2130, 1372, 0.95, 1000]);
    expect([E.toDayNumber("2026-09-11") - E.toDayNumber("2026-09-01"),
      E.toDayNumber("2027-03-01") - E.toDayNumber("2027-02-28")]).toEqual([10, 1]);
    expect(readFileSync("supabase/migrations/20261006090100_phase6_expenditure.sql", "utf8"))
      .toContain("coalesce(v_active.kcal_min, 1650)");
  });

  const day = (over: Partial<E.IntakeDay> = {}): E.IntakeDay =>
    ({ date: "2026-09-10", kcal: 2000, energyCoverage: 1, ...over });
  it.each([
    ["complete fed day", {}, "2026-09-11", undefined, true],
    ["coverage 0.94 refused", { energyCoverage: 0.94 }, "2026-09-11", undefined, false],
    ["coverage 0.95 accepted", { energyCoverage: 0.95 }, "2026-09-11", undefined, true],
    ["kcal 999 refused", { kcal: 999 }, "2026-09-11", undefined, false],
    ["kcal 1000 accepted", { kcal: 1000 }, "2026-09-11", undefined, true],
    ["today refused", { date: "2026-09-11" }, "2026-09-11", undefined, false],
    ["future refused", { date: "2026-09-12" }, "2026-09-11", undefined, false],
    ["marked before marksStart", { energyCoverage: 0.2, userMarkedComplete: true }, "2026-09-11", undefined, true],
    ["marked after marksStart", { energyCoverage: 0.2, userMarkedComplete: true }, "2026-09-11", "2026-09-01", true],
    ["R3 unmarked before start", { date: "2026-06-20" }, "2026-07-10", "2026-07-01", true],
    ["R3 explicit false after start", { date: "2026-07-05", userMarkedComplete: false }, "2026-07-10", "2026-07-01", false],
    ["R3 unmarked on start", { date: "2026-07-01" }, "2026-07-10", "2026-07-01", false],
    ["R3 marked after start", { date: "2026-07-05", userMarkedComplete: true }, "2026-07-10", "2026-07-01", true],
  ] as const)("isQualifiedDay: %s", (_n, over, asOf, marksStartedOn, ok) => {
    expect(E.isQualifiedDay(day(over), asOf, marksStartedOn)).toBe(ok);
  });
});
