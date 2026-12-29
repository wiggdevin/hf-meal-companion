import { describe, expect, it } from "vitest";
import { healthIngestBodySchema, type NormalizedSample } from "@/lib/health/contract";
import { rollUpDay } from "@/lib/health/daily";
import { dedupeKey } from "@/lib/health/dedupe";
import { normalizeHealthAutoExport, normalizeHealthKit, normalizeWorkouts } from "@/lib/health/normalize";
import { presetWorkout, quickLogBody, summarizeWorkouts, type Workout } from "@/lib/health/workouts";
import { PROTEIN_BONUS_MAX_G, computeLiquidDynamicNutrition, splitDelta } from "@/lib/nutrition/liquid-dynamic";
import { LIQUID_MODES, type LiquidWorkout } from "@/lib/nutrition/liquid-dynamic-types";
import { ouraActivityToSamples } from "@/lib/oura/map";
import { mergedDays } from "@/lib/server/health-daily";
import { createWorkout } from "@/lib/server/workouts";
import {
  HEALTHKIT_V2_STRENGTH_SESSION, USER_ID, callMcpTool, fakeClient, fixtureHealthKitWorkout,
  liquidInput, manualCopyOfFixtureWorkout, migrationText, recentDay, sampleRow, workoutRow, type SampleRow,
} from "@/tests/fixtures/jados-health";
import { JADOS_DATE as DATE, NY_TZ as ZONE, haeEnergyDay, haePayload, mkWorkout } from "./_daily_harness";

const SENT_AT = new Date(HEALTHKIT_V2_STRENGTH_SESSION.sent_at);
const V2 = migrationText("20270113090100_health_ingest_v2.sql");
const noEnergy = { kcal: null, coverage: "intervals" as const, windows: [] };
const at = (hhmm: string) => `${DATE}T${hhmm}:00.000Z`;
const liq = (over: Parameters<typeof liquidInput>[0] = {}) => computeLiquidDynamicNutrition(liquidInput(over));
const sr = (id: string, value: number, a: string, b: string, extra: Partial<SampleRow> = {}) =>
  sampleRow({ id, value, start_time: at(a), end_time: at(b), ...extra });
const heavyLift: LiquidWorkout = { modality: "strength", start: at("13:00"), end: at("14:00"),
  activeKcal: 420, rpe: 8, source: "manual" };
const wk = (id: string, w: { modality: Workout["modality"]; start: string; end: string;
  activeKcal: number | null; rpe: number | null; source?: string }) =>
  mkWorkout({ id, modality: w.modality, start: w.start, end: w.end, activeKcal: w.activeKcal, rpe: w.rpe,
    source: w.source ?? "manual" });
const sum = (...ws: Workout[]) => summarizeWorkouts(ws);
const dayFrom = async (rows: SampleRow[]) =>
  (await mergedDays(fakeClient(() => ({ data: rows, error: null })).client, USER_ID, DATE, DATE))[0];
const tag = (res: { samples: NormalizedSample[]; rejected: unknown[] }, source_kind: string) => {
  expect(res.rejected).toEqual([]);
  return res.samples.map((s) => ({ ...s, source_kind }));
};
const healthKitDay = () => tag(normalizeHealthKit({ ...HEALTHKIT_V2_STRENGTH_SESSION, samples: [
  ...HEALTHKIT_V2_STRENGTH_SESSION.samples,
  { type: "active_energy", value: 250, unit: "kcal", start_time: at("13:00"), end_time: at("13:30"),
    vendor_sample_id: "FIXTURE-AE-0003", device_label: "Watch" },
] }, ZONE), "apple_healthkit");
const healthAutoExportDay = () => tag(normalizeHealthAutoExport(haeEnergyDay(600), ZONE, SENT_AT), "health_auto_export");

describe("JADOS duplicates & retries (JE-001..JE-004)", () => {
  it("JE-001 totals once per provider, keeps dedupeKey, prefers fuller provider, and avoids summing splits", () => {
    const hkDay = healthKitDay(), haeDay = healthAutoExportDay();
    expect([rollUpDay(hkDay, ZONE).active_kcal, rollUpDay(haeDay, ZONE).active_kcal]).toEqual([600, 600]);
    const again = { ...hkDay[0], vendor_updated_at: "2027-03-11T08:00:00.000Z" };
    expect(dedupeKey(again)).toBe(dedupeKey(hkDay[0]));
    const both = rollUpDay([...hkDay, ...haeDay], ZONE);
    expect(both.active_kcal).toBeLessThanOrEqual(600);
    expect([both.active_kcal, both.provenance.active_energy?.kind]).toEqual([600, "apple_healthkit"]);
    const partial = rollUpDay([...hkDay.slice(0, 1), ...haeDay], ZONE);
    expect([partial.active_kcal, partial.provenance.active_energy?.kind]).toEqual([600, "health_auto_export"]);
    const split = hkDay.map((s) => (s.vendor_sample_id === "FIXTURE-AE-0003" ? { ...s, source_kind: "health_auto_export" } : s));
    expect([rollUpDay(hkDay, ZONE).active_kcal, rollUpDay(split, ZONE).active_kcal]).toEqual([600, 350]);
  });

  it.each([
    ["an export the ring wrote, east of UTC", "Europe/Berlin", "+0100", "Oura", "health_auto_export", null],
    ["an export whose label names the watch and the ring", ZONE, "-0500", "Apple Watch|Oura", "health_auto_export", 480],
    ["the ring's own readings in Apple Health", ZONE, "-0500", "Oura", "apple_healthkit", null],
  ])("JE-001 counts the larger of Oura's own day total and %s", (_name, tz, offset, source, kind, healthKit) => {
    const row = { date: `${DATE} 00:00:00 ${offset}`, qty: 500, source };
    const apple = tag(normalizeHealthAutoExport(haePayload({ name: "active_energy", units: "kcal", data: [row] },
      { name: "step_count", units: "count", data: [row] }), tz, SENT_AT), kind);
    const hours = healthKit === null ? [] : tag(normalizeHealthKit({ samples: (["active_energy", "step_count"] as const).map((type) => ({
      type, value: healthKit, unit: type === "step_count" ? "count" : "kcal", start_time: at("17:00"), end_time: at("18:00"),
      vendor_sample_id: `hourly:${type}:1`, device_label: "Apple Health" })) }, tz), "apple_healthkit");
    const ring = ouraActivityToSamples({ id: "ring-1", day: DATE, steps: 450, active_calories: 450 })
      .map((s) => ({ ...s, source_kind: "oura" }));
    for (const day of [[...apple, ...hours, ...ring], [...ring, ...hours, ...apple]]) {
      const { active_kcal, steps, provenance } = rollUpDay(day, tz);
      expect([active_kcal, steps, provenance.active_energy.kind]).toEqual([500, 500, kind]);
    }
    for (const value of [400, 450]) expect(rollUpDay([...apple.map((s) => ({ ...s, value })), ...ring], tz))
      .toMatchObject({ active_kcal: 450, steps: 450, provenance: { active_energy: { kind: "oura" } } });
    const later = (t: string) => new Date(Date.parse(t) + 3 * 3_600_000).toISOString();
    const otherWay = apple.map((s) => ({ ...s, source_kind: kind === "apple_healthkit" ? "health_auto_export" : "apple_healthkit",
      start_time: later(s.start_time), end_time: later(s.end_time) }));
    expect(rollUpDay([...apple, ...otherWay], tz)).toMatchObject({ active_kcal: 500, steps: 500 });
  });

  it("JE-002 dedupes HK + manual copy across Liquid, weekly summaries, edge overlaps, and re-imports", () => {
    const hk = fixtureHealthKitWorkout(), manual = manualCopyOfFixtureWorkout();
    expect(liq({ todayWorkouts: [manual, hk],
      todayActiveEnergy: { kcal: 350, coverage: "intervals", windows: [{ start: hk.start, end: hk.end }] } }).exercise)
      .toMatchObject({ addedKcal: 0, loadKcal: 350, sessions: 1, minutes: 60 });
    expect(liq({ todayWorkouts: [manual], todayActiveEnergy: noEnergy }).exercise.addedKcal).toBe(340);
    expect(sum(wk("w-hk", hk), wk("w-m", manual))).toMatchObject({ sessions: 1, minutes: 60, kcal: 350 });
    expect(sum(wk("w-m", manual), wk("w-hk", hk))).toMatchObject({ sessions: 1, minutes: 60, kcal: 350 });
    expect(sum(wk("w-hk", hk), wk("w-l", { ...manual, start: at("19:00"), end: at("19:30"), activeKcal: 150 })))
      .toMatchObject({ sessions: 2, minutes: 90, kcal: 500 });
    expect(sum(wk("w-hk", hk), wk("w-r", { ...manual, modality: "endurance", activeKcal: 200 })))
      .toMatchObject({ sessions: 2, minutes: 116, kcal: 550 });
    const end = Date.parse(hk.end);
    const span = (a: number, b: number) => wk("w-n", { ...manual, activeKcal: 200,
      start: new Date(end + a * 60_000).toISOString(), end: new Date(end + b * 60_000).toISOString() });
    expect(sum(wk("w-hk", hk), span(-1, 44))).toMatchObject({ sessions: 2, minutes: 105, kcal: 550 });
    expect([sum(wk("w-hk", hk), span(-22, 23)).sessions, sum(wk("w-hk", hk), span(-23, 22)).sessions]).toEqual([2, 1]);
    expect(sum(wk("w-hk", { ...hk, activeKcal: null }), wk("w-m", manual)))
      .toMatchObject({ sessions: 1, minutes: 60, kcal: 340 });
    const body = healthIngestBodySchema.parse(HEALTHKIT_V2_STRENGTH_SESSION);
    expect([normalizeWorkouts(body.workouts ?? [], body.tz, body.sent_at).map((w) => w.vendor_workout_id),
      normalizeWorkouts(body.workouts ?? [], body.tz, "2027-03-12T07:00:00.000Z").map((w) => w.vendor_workout_id)])
      .toEqual([["FIXTURE-WK-0001"], ["FIXTURE-WK-0001"]]);
  });

  it("JE-002 a hand log changes nothing when one of two apps measured the same session", () => {
    const hk = fixtureHealthKitWorkout(), other = { ...hk, id: "w-other", start: new Date(Date.parse(hk.start) - 60_000).toISOString(), activeKcal: null };
    const added = (...todayWorkouts: LiquidWorkout[]) => liq({ todayWorkouts, todayActiveEnergy: noEnergy }).exercise.addedKcal;
    for (const activeKcal of [340, 360]) { // Less and more than the measured 350.
      const manual = { ...manualCopyOfFixtureWorkout(), activeKcal };
      expect(added(manual, other, hk)).toBe(added(other, hk));
      expect(sum(wk("w-m", manual), wk("w-other", other), wk("w-hk", hk)).kcal).toBe(350);
    }
    expect(added(other, hk)).toBeGreaterThan(300);
  });

  it("JE-003/004 replays duplicate requestIds, rotates quickLogBody ids, and forwards MCP requestId", async () => {
    const NOW = new Date(at("19:00"));
    const dup = (start_time: string, end_time: string) => {
      let seen = false;
      return fakeClient((_t, mine) => {
        if (mine.some((c) => c.op === "insert")) {
          if (seen) return { data: null, error: { code: "23505", message: "duplicate" } };
          seen = true;
        }
        return { data: workoutRow({ id: "w-1", start_time, end_time }), error: null };
      }).client;
    };
    const fixed = { ...presetWorkout("strength", 45, NOW, ZONE), requestId: "fixture-request-1" };
    const c1 = dup(at("18:15"), at("19:00"));
    expect((await createWorkout(c1, USER_ID, fixed)).id).toBe((await createWorkout(c1, USER_ID, fixed)).id);
    const first = presetWorkout("strength", 45, NOW, ZONE), second = presetWorkout("strength", 45, NOW, ZONE);
    expect([first.requestId, second.requestId]).toEqual([expect.any(String), expect.any(String)]);
    expect(second.requestId).not.toBe(first.requestId);
    const c2 = dup(first.start, first.end);
    expect((await createWorkout(c2, USER_ID, first)).id).toBe((await createWorkout(c2, USER_ID, first)).id);
    const input = { modality: "strength" as const, minutes: 45, activeKcal: null, rpe: 7 };
    const later = (m: number) => new Date(NOW.getTime() + m * 60_000), failed = quickLogBody(null, input, NOW, ZONE);
    expect([quickLogBody(failed, input, later(5), ZONE), quickLogBody(failed, input, later(44), ZONE).requestId])
      .toEqual([failed, failed.requestId]);
    expect(quickLogBody(failed, input, later(45), ZONE).requestId).not.toBe(failed.requestId);
    for (const ch of [{ rpe: 8 }, { minutes: 30 }, { activeKcal: 200 }, { modality: "hiit" as const }]) {
      expect(quickLogBody(failed, { ...input, ...ch }, later(5), ZONE).requestId).not.toBe(failed.requestId);
    }
    let n = 0;
    const { client, calls } = fakeClient((_t, mine) => {
      const ins = mine.find((c) => c.op === "insert");
      if (!ins) return { data: null, error: null };
      const r = ins.args[0] as Record<string, string>;
      return { data: workoutRow({ id: `w-${++n}`, start_time: r.start_time, end_time: r.end_time, tz: r.tz }), error: null };
    });
    expect((await callMcpTool(client, "log_workout", { requestId: "fixture-request-2", modality: "strength",
      start: at("18:15"), end: at("19:00"), tz: ZONE })).isError).toBeUndefined();
    expect(calls.find((c) => c.op === "insert")!.args[0]).toHaveProperty("request_id", "fixture-request-2");
  });
});

describe("unknowns, corrections, vendor deletes & protein stability (JE-008..JE-011)", () => {
  it("distinguishes unknown active energy from measured zero and pins JE-008/009/010", async () => {
    expect((await dayFrom([])).active_kcal).toBeNull();
    expect(await dayFrom([sr("s-1", 900, "14:00", "15:00", { type: "step_count", unit: "count" })]))
      .toMatchObject({ steps: 900, active_kcal: null });
    expect((await dayFrom([sr("s-2", 0, "14:00", "15:00")])).active_kcal).toBe(0);
    expect(liq({ todayActiveEnergy: noEnergy }).delta!.kcal).toBeGreaterThanOrEqual(0);
    expect(liq({ todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }).delta!.kcal).toBeLessThan(0);
    expect(normalizeWorkouts([
      { vendor_workout_id: "FIXTURE-WK-ZERO", modality: "recovery", start_time: at("12:00"), end_time: at("12:20"),
        active_kcal: 0, distance_m: 0, avg_hr_bpm: 88 },
      { vendor_workout_id: "FIXTURE-WK-NONE", modality: "strength", start_time: at("18:00"), end_time: at("19:00") },
    ], ZONE, HEALTHKIT_V2_STRENGTH_SESSION.sent_at).map((w) => [w.active_kcal, w.distance_m, w.avg_hr_bpm]))
      .toEqual([[0, 0, 88], [null, null, null]]);
    expect([liq({ todayWorkouts: [fixtureHealthKitWorkout({ activeKcal: 0 })], todayActiveEnergy: noEnergy }).exercise.addedKcal,
      liq({ todayWorkouts: [fixtureHealthKitWorkout({ activeKcal: null })], todayActiveEnergy: noEnergy }).exercise.addedKcal,
      liq({ todayActiveEnergy: noEnergy }).exercise.loadKcal]).toEqual([0, 300, null]);
    expect([sum(mkWorkout({ activeKcal: 220 }), mkWorkout({ id: "w-2", activeKcal: null })).kcal,
      sum(mkWorkout({ activeKcal: null })).kcal, sum().kcal, sum(mkWorkout({ activeKcal: 0 })).kcal])
      .toEqual([220, null, null, 0]);
  });

  it.fails("JE-008 a synced workout with unknown energy adds no invented figure (DEFAULT_KCAL_PER_MIN is for hand logs only)", () => {
    expect(liq({ todayWorkouts: [fixtureHealthKitWorkout({ activeKcal: null })], todayActiveEnergy: noEnergy })
      .exercise.addedKcal).toBe(0);
  });

  it("JE-010 Liquid reports an unknown active-energy load as unknown, not 0", () => {
    expect(liq({ todayActiveEnergy: noEnergy }).exercise.loadKcal).toBeNull();
    expect(liq({ baseline: null }).exercise.loadKcal).toBeNull();
    // A measured zero is a figure, and so is a load made of the logged sessions.
    expect([liq({ todayActiveEnergy: { ...noEnergy, kcal: 0 } }).exercise.loadKcal,
      liq({ todayWorkouts: [fixtureHealthKitWorkout({ activeKcal: 0 })], todayActiveEnergy: noEnergy }).exercise.loadKcal]).toEqual([0, 0]);
  });

  it("reconciles corrections, totals late samples, clears deleted days, and checks static SQL", async () => {
    const [first] = normalizeHealthKit(HEALTHKIT_V2_STRENGTH_SESSION, ZONE).samples;
    const corrected = normalizeHealthKit({ ...HEALTHKIT_V2_STRENGTH_SESSION, sent_at: "2027-03-11T09:00:00.000Z",
      samples: [{ ...HEALTHKIT_V2_STRENGTH_SESSION.samples[0], value: 195 }] }, ZONE).samples[0];
    expect(dedupeKey(corrected)).toBe(dedupeKey(first));
    expect(Date.parse(corrected.vendor_updated_at!)).toBeGreaterThan(Date.parse(first.vendor_updated_at!));
    const early = normalizeHealthAutoExport(haeEnergyDay(410), ZONE, new Date(at("20:00"))).samples[0];
    const late = normalizeHealthAutoExport(haeEnergyDay(620), ZONE, new Date("2027-03-11T08:00:00.000Z")).samples[0];
    expect([late.vendor_sample_id, dedupeKey(late)]).toEqual([early.vendor_sample_id, dedupeKey(early)]);
    expect(await dayFrom([sr("s-a", 180, "18:00", "18:30"), sr("s-late", 90, "22:00", "22:30")]))
      .toMatchObject({ local_date: DATE, active_kcal: 270 });
    expect((await dayFrom([])).active_kcal).toBeNull();
    const upsert = migrationText("20261230091000_health_ingest_record.sql");
    expect(upsert).toMatch(/on conflict \(user_id, source_id, dedupe_key\) do update\s+set value = excluded\.value/);
    expect(upsert).toMatch(/excluded\.vendor_updated_at > health_samples\.vendor_updated_at/);
    expect(V2).toMatch(new RegExp("delete from public\\.health_samples hs[\\s\\S]*?g\\.kind = 'sample' "
      + "and hs\\.user_id = p_user_id and hs\\.source_id = p_source_id\\s+and hs\\.vendor_sample_id = g\\.vendor_id"));
    expect(V2).toMatch(new RegExp("set deleted_at = now\\(\\)[\\s\\S]*?w\\.user_id = p_user_id "
      + "and w\\.source_id = p_source_id\\s+and w\\.vendor_workout_id = g\\.vendor_id"));
    expect(V2).toMatch(/do update[\s\S]*?where health_workouts\.deleted_at is null/);
    expect(V2).not.toMatch(/deleted_at = null/);
    expect(V2).toMatch(/distinct on \(p\.vendor_workout_id\)[\s\S]*?order by p\.vendor_workout_id, p\.vendor_updated_at desc nulls last/);
    const deleted = [{ kind: "sample", vendor_id: "FIXTURE-AE-0001" }];
    expect([healthIngestBodySchema.safeParse({ ...HEALTHKIT_V2_STRENGTH_SESSION, deleted }).success,
      healthIngestBodySchema.safeParse({ source_kind: "health_auto_export",
        sent_at: HEALTHKIT_V2_STRENGTH_SESSION.sent_at, tz: ZONE, samples: [], deleted }).success]).toEqual([true, false]);
  });

  it("JE-011 keeps protein still across ordinary activity/cuts/pins/poor sleep and pins heavy strength bonus", () => {
    const energies = [null, 0, 150, 400, 900, 1600], progress = [0.25, 0.5, 0.75, 1];
    const sessions: LiquidWorkout[][] = [[],
      [{ modality: "endurance", start: at("12:00"), end: at("13:00"), activeKcal: 520, rpe: 8, source: "manual" }],
      [{ modality: "strength", start: at("12:00"), end: at("12:30"), activeKcal: 120, rpe: 5, source: "manual" }],
      [{ modality: "hiit", start: at("12:00"), end: at("12:40"), activeKcal: 380, rpe: 9, source: "apple_healthkit" }]];
    let checked = 0;
    for (const mode of LIQUID_MODES) for (const kcal of energies) for (const p of progress) for (const todayWorkouts of sessions) {
      const out = liq({ preferences: { enabled: true, mode, weeklyRebalance: false }, dayProgressFraction: p, todayWorkouts,
        todayActiveEnergy: { kcal, coverage: "intervals", windows: [] } });
      expect([out.delta!.protein, out.dynamic!.protein], `${mode} kcal=${kcal} p=${p}`).toEqual([0, 150]);
      checked += 1;
    }
    expect(checked).toBe(LIQUID_MODES.length * energies.length * progress.length * sessions.length);
    const cut = liq({ dayProgressFraction: 1, todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } });
    expect([cut.delta!.kcal < 0, cut.delta!.protein, splitDelta({ kcal: 2300, protein: 150, carbs: 250, fat: 75 }, -400,
      { floors: { kcalMin: 1700, proteinGMin: 120, fatGMin: 50, carbGMin: 120 }, proteinBonus: true, carbShare: 0.7 }).protein])
      .toEqual([true, 0, 0]);
    const pinned = liq({ todayWorkouts: [heavyLift], todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] },
      baseline: { ...liquidInput().baseline!, pins: { trainingKcal: null, restKcal: null, proteinG: 150 } } });
    expect([pinned.delta!.kcal > 0, pinned.delta!.protein]).toEqual([true, 0]);
    expect(liq({ recentDays: [recentDay("2027-03-09", { sleepMinutes: 240 })],
      todayActiveEnergy: { kcal: 0, coverage: "intervals", windows: [] } }).delta!.protein).toBe(0);
    const heavy = liq({ todayWorkouts: [heavyLift], todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] } });
    expect([heavy.delta!.kcal > 0, heavy.delta!.protein > 0, heavy.delta!.protein <= PROTEIN_BONUS_MAX_G])
      .toEqual([true, true, true]);
  });

  it.fails("JE-011 a calorie add from a heavy strength session leaves the protein portion unchanged", () => {
    expect(liq({ todayWorkouts: [heavyLift],
      todayActiveEnergy: { kcal: 700, coverage: "intervals", windows: [] } }).delta!.protein).toBe(0);
  });
});
