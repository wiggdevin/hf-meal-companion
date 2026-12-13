/**
 * JADOS 06 audit (Lane E): unknown is never zero, a measured zero is its own value, and a late
 * sample, a correction or a vendor delete reconciles the same day by source and vendor id. The
 * ingest RPCs run in Postgres; their rules are checked against the migration text ("static", not
 * executed against Postgres) and never re-implemented here.
 */
import { describe, expect, it } from "vitest";
import { healthIngestBodySchema } from "@/lib/health/contract";
import { dedupeKey } from "@/lib/health/dedupe";
import { normalizeHealthAutoExport, normalizeHealthKit, normalizeWorkouts } from "@/lib/health/normalize";
import { summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { mergedDays } from "@/lib/server/health-daily";
import {
  HEALTHKIT_V2_STRENGTH_SESSION, USER_ID, fakeClient, fixtureHealthKitWorkout, liquidInput, migrationText,
  sampleRow, type SampleRow,
} from "@/tests/fixtures/jados-health";

const ZONE = "America/New_York";
const DATE = "2027-03-10";
const V2 = migrationText("20270113090100_health_ingest_v2.sql");

async function dayFrom(rows: SampleRow[]) {
  const { client } = fakeClient(() => ({ data: rows, error: null }));
  const [day] = await mergedDays(client, USER_ID, DATE, DATE);
  return day;
}

function workout(over: Partial<Workout>): Workout {
  return { id: "w-1", modality: "strength", title: null, start: `${DATE}T18:00:00.000Z`,
    end: `${DATE}T19:00:00.000Z`, tz: ZONE, activeKcal: null, distanceM: null, avgHrBpm: null,
    rpe: null, notes: null, source: "manual", rev: 1, ...over };
}

describe("unknown active energy stays unknown", () => {
  it("a day with no rows is null, never 0", async () => {
    expect((await dayFrom([])).active_kcal).toBeNull();
  });

  it("a day with steps but no energy sample keeps energy null", async () => {
    const day = await dayFrom([sampleRow({ id: "s-1", type: "step_count", value: 900, unit: "count",
      start_time: `${DATE}T14:00:00.000Z`, end_time: `${DATE}T15:00:00.000Z` })]);
    expect(day).toMatchObject({ steps: 900, active_kcal: null });
  });

  it("a measured zero is 0, distinct from unknown", async () => {
    const day = await dayFrom([sampleRow({ id: "s-2", value: 0, start_time: `${DATE}T14:00:00.000Z`,
      end_time: `${DATE}T15:00:00.000Z` })]);
    expect(day.active_kcal).toBe(0);
  });

  it("Liquid never cuts on unknown energy, and may on a measured low day", () => {
    const unknown = computeLiquidDynamicNutrition(liquidInput({
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] } }));
    const measuredZero = computeLiquidDynamicNutrition(liquidInput({
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }));
    expect(unknown.delta!.kcal).toBeGreaterThanOrEqual(0);
    expect(measuredZero.delta!.kcal).toBeLessThan(0);
  });

  it("normalizeWorkouts keeps a measured 0 kcal as 0 and a missing figure as null", () => {
    const rows = normalizeWorkouts([
      { vendor_workout_id: "FIXTURE-WK-ZERO", modality: "recovery", start_time: `${DATE}T12:00:00.000Z`,
        end_time: `${DATE}T12:20:00.000Z`, active_kcal: 0, distance_m: 0, avg_hr_bpm: 88 },
      { vendor_workout_id: "FIXTURE-WK-NONE", modality: "strength", start_time: `${DATE}T18:00:00.000Z`,
        end_time: `${DATE}T19:00:00.000Z` },
    ], ZONE, HEALTHKIT_V2_STRENGTH_SESSION.sent_at);
    expect(rows.map((w) => [w.active_kcal, w.distance_m, w.avg_hr_bpm])).toEqual([[0, 0, 88], [null, null, null]]);
  });
});

describe("unknown workout energy (JE-008)", () => {
  // A synced HealthKit workout that carries no energy figure, on a day with no energy samples.
  const unknownKcal = fixtureHealthKitWorkout({ activeKcal: null });
  const noEnergy = { kcal: null, coverage: "intervals" as const, windows: [] };

  it("a measured-zero synced workout adds 0", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [fixtureHealthKitWorkout({ activeKcal: 0 })],
      todayActiveEnergy: noEnergy }));
    expect(out.exercise.addedKcal).toBe(0);
  });

  it("pins today's value: a synced workout with no figure gets the hand-log estimate, 5 kcal/min × 60 = 300", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [unknownKcal], todayActiveEnergy: noEnergy }));
    expect(out.exercise.addedKcal).toBe(300);
  });

  it.fails("JE-008 a synced workout with unknown energy adds no invented figure (DEFAULT_KCAL_PER_MIN is for hand logs only)", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({ todayWorkouts: [unknownKcal], todayActiveEnergy: noEnergy }));
    expect(out.exercise.addedKcal).toBe(0);
  });
});

describe("unknown totals in summaries (JE-009, JE-010)", () => {
  it("a week with one measured figure sums the known figures only", () => {
    expect(summarizeWorkouts([workout({ activeKcal: 220 }), workout({ id: "w-2", activeKcal: null })]).kcal).toBe(220);
  });

  it("JE-009 a week where no session has an energy figure reports unknown, not 0", () => {
    expect(summarizeWorkouts([workout({ activeKcal: null })]).kcal).toBeNull();
    expect(summarizeWorkouts([]).kcal).toBeNull();
    expect(summarizeWorkouts([workout({ activeKcal: 0 })]).kcal).toBe(0);
  });

  it("JE-010 Liquid reports an unknown active-energy load as unknown, not 0", () => {
    const unknown = computeLiquidDynamicNutrition(liquidInput({
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] } }));
    expect(unknown.exercise.loadKcal).toBeNull();
    const measuredZero = computeLiquidDynamicNutrition(liquidInput({
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }));
    expect(measuredZero.exercise.loadKcal).toBe(0);
    const loggedOnly = computeLiquidDynamicNutrition(liquidInput({
      todayWorkouts: [{ modality: "strength", start: `${DATE}T18:00:00.000Z`, end: `${DATE}T19:00:00.000Z`,
        activeKcal: 340, rpe: 7, source: "manual" }],
      todayActiveEnergy: { kcal: null, coverage: "intervals", windows: [] } }));
    expect(loggedOnly.exercise.loadKcal).toBe(340);
  });
});

describe("late samples and corrections reconcile by source and vendor id", () => {
  const [first] = normalizeHealthKit(HEALTHKIT_V2_STRENGTH_SESSION, ZONE).samples;

  it("a corrected HealthKit sample keeps its dedupe key and reads as newer, so the upsert replaces it", () => {
    const corrected = normalizeHealthKit({ ...HEALTHKIT_V2_STRENGTH_SESSION, sent_at: "2027-03-11T09:00:00.000Z",
      samples: [{ ...HEALTHKIT_V2_STRENGTH_SESSION.samples[0], value: 195 }] }, ZONE).samples[0];
    expect(dedupeKey(corrected)).toBe(dedupeKey(first));
    expect(Date.parse(corrected.vendor_updated_at!)).toBeGreaterThan(Date.parse(first.vendor_updated_at!));
  });

  it("a later Health Auto Export of the same day folds to the same vendor id", () => {
    const payload = (qty: number) => ({ data: { metrics: [{ name: "active_energy", units: "kcal",
      data: [{ date: "2027-03-10 00:00:00 -0500", qty, source: "Apple Watch" }] }] } });
    const early = normalizeHealthAutoExport(payload(410), ZONE, new Date("2027-03-10T20:00:00.000Z")).samples[0];
    const late = normalizeHealthAutoExport(payload(620), ZONE, new Date("2027-03-11T08:00:00.000Z")).samples[0];
    expect(late.vendor_sample_id).toBe(early.vendor_sample_id);
    expect(dedupeKey(late)).toBe(dedupeKey(early));
  });

  it("a late sample for the same day lands in that day's bucket, and the day totals both", async () => {
    const day = await dayFrom([
      sampleRow({ id: "s-a", value: 180, start_time: `${DATE}T18:00:00.000Z`, end_time: `${DATE}T18:30:00.000Z` }),
      sampleRow({ id: "s-late", value: 90, start_time: `${DATE}T22:00:00.000Z`, end_time: `${DATE}T22:30:00.000Z` }),
    ]);
    expect(day).toMatchObject({ local_date: DATE, active_kcal: 270 });
  });

  it("after the vendor deletes the day's only sample, the day reads unknown again (not 0)", async () => {
    expect((await dayFrom([])).active_kcal).toBeNull();
  });

  it("static: the sample upsert updates value only when the incoming copy is newer", () => {
    const sql = migrationText("20261230091000_health_ingest_record.sql");
    expect(sql).toMatch(/on conflict \(user_id, source_id, dedupe_key\) do update\s+set value = excluded\.value/);
    expect(sql).toMatch(/excluded\.vendor_updated_at > health_samples\.vendor_updated_at/);
  });
});

describe("vendor deletes and source-recorded values (static: not executed against Postgres)", () => {
  it("a deleted sample is removed by user, source and vendor id only", () => {
    expect(V2).toMatch(/delete from public\.health_samples hs[\s\S]*?g\.kind = 'sample' and hs\.user_id = p_user_id and hs\.source_id = p_source_id\s+and hs\.vendor_sample_id = g\.vendor_id/);
  });

  it("a deleted workout is soft-deleted by user, source and vendor id, and a later re-send never revives it", () => {
    expect(V2).toMatch(/set deleted_at = now\(\)[\s\S]*?w\.user_id = p_user_id and w\.source_id = p_source_id\s+and w\.vendor_workout_id = g\.vendor_id/);
    expect(V2).toMatch(/do update[\s\S]*?where health_workouts\.deleted_at is null/);
    expect(V2).not.toMatch(/deleted_at = null/);
  });

  it("one payload's duplicate workout ids collapse to the newest copy", () => {
    expect(V2).toMatch(/distinct on \(p\.vendor_workout_id\)[\s\S]*?order by p\.vendor_workout_id, p\.vendor_updated_at desc nulls last/);
  });

  it("the v2 delete list parses for HealthKit, and is refused for Health Auto Export (no HAE delete path)", () => {
    const deleted = [{ kind: "sample", vendor_id: "FIXTURE-AE-0001" }];
    expect(healthIngestBodySchema.safeParse({ ...HEALTHKIT_V2_STRENGTH_SESSION, deleted }).success).toBe(true);
    expect(healthIngestBodySchema.safeParse({ source_kind: "health_auto_export", sent_at: HEALTHKIT_V2_STRENGTH_SESSION.sent_at,
      tz: ZONE, samples: [], deleted }).success).toBe(false);
  });
});
