import { describe, expect, it } from "vitest";
import { emptyDay, rollUpDay } from "@/lib/health/daily";
import { withRecovery } from "@/lib/health/recovery-days";
import { recoveryWeek } from "@/lib/health/recovery-week";
import type { DailyHealthRow, RecoveryMorning } from "@/lib/health/contract";
import { addDays } from "@/lib/recipes-hub/put-in-meal";
import { ouraSleepToSamples } from "@/lib/oura/map";

const today = "2027-03-14", tz = "America/New_York";
const measured = (offset: number, patch: Partial<RecoveryMorning> = {}): DailyHealthRow => ({
  ...emptyDay(addDays(today, offset)), steps: 4500, active_kcal: 230,
  morning: { hrv: 60, rhr: 55, inBed: 510, minutes: 460, sleepSource: "oura",
    hrvSource: "oura", rhrSource: "oura", disputed: false, ...patch },
});
const prior = Array.from({ length: 7 }, (_, i) => measured(-i - 1));

describe("recovery week", () => {
  it("uses one main sleep after midnight, with its own heart data rather than the nap or the next night", () => {
    const sleep = (id: string, start: string, end: string, minutes: number, hrv: number) =>
      ouraSleepToSamples({ id, bedtime_start: start, bedtime_end: end, total_sleep_duration: minutes * 60,
        time_in_bed: (minutes + 15) * 60, average_hrv: hrv, lowest_heart_rate: 55 }, tz).map((s) => ({ ...s, source_kind: "oura" }));
    const sameDay = rollUpDay([
      ...sleep("main", "2027-03-14T05:10Z", "2027-03-14T12:25Z", 420, 64),
      ...sleep("nap", "2027-03-14T17:00Z", "2027-03-14T17:45Z", 30, 15),
      ...sleep("next", "2027-03-15T03:00Z", "2027-03-15T10:15Z", 400, 51),
    ], tz);
    sameDay.readiness_score = 88;
    const tomorrow = addDays(today, 1);
    const days = withRecovery([sameDay, emptyDay(tomorrow)], tz);
    expect(recoveryWeek(days, today)).toMatchObject({ sleep: 420, inBed: 435, readiness: 88, hrv: { value: 64, source: "oura" } });
    expect(recoveryWeek(days, tomorrow)).toMatchObject({ sleep: 400, readiness: null, hrv: { value: 51 } });
  });
  it("does not treat a nap, an earlier day or undated sleep totals as today's recovery", () => {
    const day = emptyDay(today);
    day.sleep_minutes = 440;
    day.sleeps = [{ start: "2027-03-14T17:30Z", end: "2027-03-14T18:30Z", minutes: 50, kind: "oura" }];
    expect(recoveryWeek(withRecovery([day], tz), today)).toMatchObject({ status: "unknown", sleep: null });
    expect(recoveryWeek(prior, today)).toMatchObject({ status: "unknown", sleep: null });
    expect(recoveryWeek([], today).status).toBe("unknown");
  });
  it("excludes future, duplicate, old and cross-provider readings", () => {
    const now = measured(0, { hrv: 20 });
    const days = [now, measured(-8, { hrvSource: "apple_healthkit" }), ...prior.slice(0, 6), measured(-1), measured(1), measured(-29)];
    expect(recoveryWeek(days, today)).toMatchObject({ hrv: { baseline: null, count: 6 }, priorSteps: { median: 4500, count: 6 } });
    expect(recoveryWeek([...days, measured(-28)], today)).toMatchObject({ status: "hold", hrv: { baseline: 60, count: 7 } });
  });
  it("holds for one change, eases for two, resists outliers and ignores missing observations", () => {
    const readings = [measured(-9, { hrv: 250 }), ...prior];
    expect(recoveryWeek([...readings, measured(0)], today).status).toBe("normal");
    expect(recoveryWeek([...readings, measured(0, { rhr: 63 })], today).status).toBe("hold");
    expect(recoveryWeek([...readings, measured(0, { rhr: 63, hrv: 40 })], today).status).toBe("ease");
    expect(recoveryWeek([measured(0, { minutes: 340 })], today).status).toBe("ease");
    expect(recoveryWeek([measured(0, { disputed: true })], today).status).toBe("hold");
    expect(recoveryWeek([{ ...emptyDay(today), readiness_score: 53 }], today).status).toBe("ease");
    expect(recoveryWeek([{ ...measured(0), readiness_score: 67 }], today).status).toBe("hold");
    expect(recoveryWeek([measured(0, { minutes: 0, hrv: NaN })], today)).toMatchObject({ status: "unknown", hrv: { value: null } });
  });
});
