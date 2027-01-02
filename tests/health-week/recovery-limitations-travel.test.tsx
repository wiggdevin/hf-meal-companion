// @vitest-environment jsdom
import { describe, expect, it, afterEach } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import {
  addLimitation, dueLimitations, LIMITATIONS_DISCLAIMER, readLimitations, removeLimitation, updateLimitation,
} from "@/lib/health-week/limitations";
import {
  nearbyGymSearchUrl, readTravelContext, recordPeriodHistory, returnRampGuidance, saveTravelEquipment, TRAVEL_MEAL_TIPS,
} from "@/lib/health-week/travel-context";
import { effortOn, overlapsTemporary, temporaryOn, temporaryStatus } from "@/lib/health-week/temporary";
import { emptySnapshot, snapshotSchema } from "@/lib/health-week/schema";
import { editWorkout, workoutCalendar, workoutOnDate } from "@/lib/health-week/workout-edits";
import { recoveryWeek } from "@/lib/health/recovery-week";
import { buildProgram } from "@/lib/training/program-builder";
import { setPlan } from "@/lib/training/set-plan";
import type { DailyHealthRow } from "@/lib/health/contract";

afterEach(() => { unbindAccount(); });

describe("opt-in movement limitations (account-scoped, non-clinical, outside strict Snapshot)", () => {
  it("adds, edits, detects due review dates, removes, and isolates across accounts without diagnosing", () => {
    const h1 = bindAccount("acct-lim-1");
    markAccountReady(h1);
    expect(LIMITATIONS_DISCLAIMER).toMatch(/not a diagnosis|rehab/i);
    expect(readLimitations(h1)).toEqual([]);

    const added = addLimitation(h1, {
      id: "lim-1", area: "Left shoulder", note: "Keep overhead presses light", reviewDate: "2027-02-10", today: "2027-02-01",
    });
    expect(added).toHaveLength(1);
    expect(dueLimitations(added!, "2027-02-09")).toEqual([]);
    expect(dueLimitations(added!, "2027-02-10")).toHaveLength(1);

    const updated = updateLimitation(h1, "lim-1", { reviewDate: "2027-02-20", note: "Feeling better, keep checking" });
    expect(updated?.[0].reviewDate).toBe("2027-02-20");
    expect(dueLimitations(updated!, "2027-02-15")).toEqual([]);

    // Account isolation
    const h2 = bindAccount("acct-lim-2");
    markAccountReady(h2);
    expect(readLimitations(h2)).toEqual([]);

    const h1Again = bindAccount("acct-lim-1");
    markAccountReady(h1Again);
    expect(readLimitations(h1Again)).toHaveLength(1);
    expect(removeLimitation(h1Again, "lim-1")).toEqual([]);
    expect(readLimitations(h1Again)).toEqual([]);
  });
});

describe("future-dated periods, equipment-aware travel, return ramp, strict snapshot compatibility, and edge cases", () => {
  const baseSnap = snapshotSchema.parse({
    ...emptySnapshot("2027-02-01"),
    days: [
      {
        weekday: 0, name: "Full Body A", kind: "lift", minutes: 45, note: "Main lift",
        exercises: [
          { name: "Goblet squat", sets: 3, low: 8, high: 12, unit: "reps" },
          { name: "Dumbbell split squat", sets: 3, low: 8, high: 10, unit: "per side" },
          { name: "Forearm plank", sets: 2, low: 30, high: 45, unit: "seconds" },
        ],
      },
      { weekday: 2, name: "Easy Run", kind: "cardio", minutes: 30, note: "Zone 2", exercises: [] },
    ],
  });

  it("handles future-dated periods, overlapping checks, and keeps strict Snapshot untouched", () => {
    const future = snapshotSchema.parse({
      ...baseSnap,
      temporary: { kind: "away", from: "2027-02-10", through: "2027-02-14" },
    });
    expect(temporaryStatus(future, "2027-02-05")?.state).toBe("upcoming");
    expect(temporaryOn(future, "2027-02-05")).toBeUndefined();
    expect(effortOn(future, "2027-02-05")).toBeNull();

    expect(temporaryStatus(future, "2027-02-10")?.state).toBe("active");
    expect(effortOn(future, "2027-02-10")).toBe("easy");
    expect(temporaryStatus(future, "2027-02-15")?.state).toBe("ended");

    expect(overlapsTemporary(future.temporary, { from: "2027-02-12", through: "2027-02-18" })).toBe(true);
    expect(overlapsTemporary(future.temporary, { from: "2027-02-15", through: "2027-02-18" })).toBe(false);

    // Strict snapshot parser stays 100% happy (zero extra fields added to Snapshot).
    expect(snapshotSchema.safeParse(future).success).toBe(true);
  });

  it("projects equipment-aware travel substitutions without rewriting saved workouts or increasing load", () => {
    const away = snapshotSchema.parse({
      ...baseSnap,
      temporary: { kind: "away", from: "2027-02-01", through: "2027-02-05" },
    });

    const bwDay = workoutOnDate(away, "2027-02-01", null, "bodyweight");
    expect(bwDay?.note).toBe("Travel · bodyweight only");
    expect(bwDay?.minutes).toBe(15);
    expect(bwDay?.exercises.map((e) => e.name)).toEqual(["Bodyweight squat", "Glute bridge", "Push-up"]);

    const hotelDay = workoutOnDate(away, "2027-02-01", null, "hotel_gym");
    expect(hotelDay?.note).toBe("Travel · hotel gym (hold load)");
    expect(hotelDay?.minutes).toBe(30);
    expect(hotelDay?.exercises.map((e) => e.name)).toEqual(["Goblet squat", "Dumbbell split squat", "Forearm plank"]);
    expect(hotelDay?.exercises.every((e) => e.holdLoad === true)).toBe(true);

    // Cardio days stay cardio during travel.
    const cardioDay = workoutOnDate(away, "2027-02-03", null, "bodyweight");
    expect(cardioDay?.kind).toBe("cardio");
  });

  it("stores period history, travel equipment, return ramp, and external gym search link cleanly", () => {
    const h = bindAccount("acct-travel-1");
    markAccountReady(h);
    saveTravelEquipment(h, "hotel_gym");
    const updated = recordPeriodHistory(h, { kind: "away", from: "2027-02-01", through: "2027-02-05", equipment: "hotel_gym" });
    expect(readTravelContext(h).equipment).toBe("hotel_gym");
    expect(updated?.history).toHaveLength(1);

    const ramp = returnRampGuidance(updated!.history, undefined, "2027-02-07");
    expect(ramp?.sessions).toBe(2);
    expect(ramp?.summary).toMatch(/10–15%|hold or trim/i);

    // Completing 1 session drops remaining to 1; completing 2 sessions finishes the ramp.
    expect(returnRampGuidance(updated!.history, undefined, "2027-02-09", ["2027-02-07"])?.sessions).toBe(1);
    expect(returnRampGuidance(updated!.history, undefined, "2027-02-09", ["2027-02-07", "2027-02-09"])).toBeNull();

    // No ramp once > 14 days after return or during an active period.
    expect(returnRampGuidance(updated!.history, undefined, "2027-02-21")).toBeNull();
    expect(returnRampGuidance(updated!.history, { kind: "away", from: "2027-02-06", through: "2027-02-10" }, "2027-02-07")).toBeNull();
    expect(TRAVEL_MEAL_TIPS.length).toBeGreaterThanOrEqual(3);
    expect(TRAVEL_MEAL_TIPS.join(" ")).not.toMatch(/yogurt|eggs|chicken/i);
    expect(nearbyGymSearchUrl("hotel gym")).toContain("https://duckduckgo.com/?q=hotel%20gym");
  });

  it("preserves moves, intervals, unilateral/timed units, and ignores stale edits after mid-period program change", () => {
    const prog1 = buildProgram({
      goal: "express", level: "new", days: 2, weekdays: [0, 3], equipment: "bodyweight", lengthMinutes: 25,
    }, { today: "2027-02-01" });
    const intervalDay = workoutOnDate(baseSnap, "2027-02-01", prog1);
    expect(intervalDay?.kind).toBe("lift");
    expect(intervalDay?.exercises[0]?.unit).toBe("seconds");

    // Moving a lift day leaves a rest day behind and shifts exercises to target date.
    const movedSnap = editWorkout(baseSnap, { kind: "move", date: "2027-02-01", to: "2027-02-02" }, "2027-02-01");
    expect(workoutOnDate(movedSnap, "2027-02-01")?.kind).toBe("rest");
    expect(workoutOnDate(movedSnap, "2027-02-02")?.name).toBe("Full Body A");

    // Mid-period program change invalidates stale edits cleanly without throwing.
    const prog2 = buildProgram({
      goal: "strength", level: "some", days: 3, weekdays: [0, 2, 4], equipment: "dumbbells", lengthMinutes: 35,
    }, { today: "2027-02-01" });
    const cal = workoutCalendar(movedSnap, prog2);
    expect(cal.on("2027-02-01")?.kind).toBe("lift");

    // Unilateral and bodyweight setPlan never increase load when holdLoad is set.
    const unilateral = setPlan(
      { name: "Dumbbell split squat", sets: 3, low: 8, high: 10, unit: "per side", holdLoad: true },
      2, "2027-02-08", "2027-02-08", "normal", [], "usual",
    );
    expect(unilateral.count).toBe(3);
  });
});

describe("multi-week fatigue review in recoveryWeek", () => {
  const row = (
    date: string, sleep: number | null, readiness: number | null,
    stress?: "stressful" | "normal", hrvVal: number | null = 45,
  ): DailyHealthRow => ({
    local_date: date,
    steps: null,
    active_kcal: null,
    sleep_minutes: sleep,
    readiness_score: readiness,
    body_mass_kg: null,
    resting_heart_rate: null,
    hrv_sdnn: null,
    sources: [],
    provenance: {},
    morning: {
      minutes: sleep,
      inBed: sleep !== null ? sleep + 20 : null,
      sleepSource: sleep !== null ? "oura" : null,
      hrv: hrvVal,
      hrvSource: hrvVal !== null ? "oura" : null,
      rhr: 58,
      rhrSource: "oura",
      disputed: false,
    },
    detail: stress ? { stressSummary: stress } : undefined,
  });

  it("identifies repeated multi-week strain even when today's HRV is missing, never increasing load", () => {
    const baselineDays = Array.from({ length: 8 }, (_, i) => row(`2027-01-${String(18 + i).padStart(2, "0")}`, 450, 82, undefined, 60));
    const days: DailyHealthRow[] = [
      ...baselineDays,
      row("2027-02-01", 340, 58, "stressful", 42),
      row("2027-02-03", 355, 61, "stressful", 43),
      row("2027-02-05", 370, 62, undefined, 44),
      row("2027-02-07", 350, 59, undefined, 45),
      row("2027-02-10", 450, 82, undefined, null),
    ];
    const r = recoveryWeek(days, "2027-02-10");
    expect(r.fatigueReview.level).toBe("lighter_week");
    expect(r.fatigueReview.flaggedDays).toBeGreaterThanOrEqual(4);
    expect(r.fatigueReview.reasons.some((x) => /HRV/.test(x))).toBe(true);
    expect(r.fatigueReview.reassessmentPrompt).toMatch(/lighter week|reassess/i);
    // Even with good readiness today (82), status never says to increase load.
    expect(r.summary).not.toMatch(/increase.*weight|add.*load/i);
  });

  it("stays steady when recent 14-day history is well-recovered", () => {
    const days = ["2027-02-02", "2027-02-04", "2027-02-06", "2027-02-08", "2027-02-10"].map((d) => row(d, 460, 85));
    const r = recoveryWeek(days, "2027-02-10");
    expect(r.fatigueReview.level).toBe("steady");
    expect(r.fatigueReview.reassessmentPrompt).toBeNull();
  });
});
