/**
 * JADOS 05a / 06 audit (Lane E): a session lands on the account day it happened. Covers a session
 * across local midnight, a travel zone change with a delayed import, both 2027 US DST transitions
 * (derived from Intl, not hard-coded), the MCP log's default zone and the day-progress fraction.
 * The "right day" for a past record is the local date where it happened (stated assumption).
 */
import { describe, expect, it, vi } from "vitest";
import { localDateOf, rollUpDay } from "@/lib/health/daily";
import { normalizeHealthKit, normalizeWorkouts } from "@/lib/health/normalize";
import { workoutMinutes } from "@/lib/health/workouts";
import { computeLiquidDynamicNutrition } from "@/lib/nutrition/liquid-dynamic";
import { dayProgress } from "@/lib/server/dynamic-nutrition";
import { applyIngest } from "@/lib/server/health-ingest";
import { listWorkouts } from "@/lib/server/workouts";
import {
  HEALTHKIT_V2_STRENGTH_SESSION, USER_ID, callMcpTool, fakeClient, liquidInput, migrationText, workoutRow,
} from "@/tests/fixtures/jados-health";

const NY = "America/New_York";
const LA = "America/Los_Angeles";

/** The UTC offset of `zone` at `ms`, in minutes, read from Intl ("GMT-5" → -300). */
function offsetMinutes(zone: string, ms: number): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
    .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")!.value;
  const m = /GMT([+-]\d+)?(?::(\d+))?/.exec(name)!;
  const h = Number(m[1] ?? 0);
  return h * 60 + Math.sign(h) * Number(m[2] ?? 0);
}

/** Every instant in `year` where `zone`'s offset changes, found by hourly scan then bisection. */
function transitions(zone: string, year: number): { at: number; before: number; after: number }[] {
  const out: { at: number; before: number; after: number }[] = [];
  const end = Date.UTC(year + 1, 0, 1);
  for (let t = Date.UTC(year, 0, 1); t < end; t += 3_600_000) {
    const a = offsetMinutes(zone, t);
    const b = offsetMinutes(zone, t + 3_600_000);
    if (a === b) continue;
    let lo = t;
    let hi = t + 3_600_000;
    while (hi - lo > 60_000) {
      const mid = lo + (hi - lo) / 2;
      if (offsetMinutes(zone, mid) === a) lo = mid; else hi = mid;
    }
    out.push({ at: hi, before: a, after: b });
  }
  return out;
}

const [spring, fall] = transitions(NY, 2027);
const iso = (ms: number) => new Date(ms).toISOString();

/** A listWorkouts client whose one stored row is `row` (filters are the server's job). */
function workoutsClient(row: ReturnType<typeof workoutRow>) {
  return fakeClient(() => ({ data: [row], error: null })).client;
}

describe("2027 US DST transitions (derived from Intl)", () => {
  it("finds exactly two: spring forward on 2027-03-14 and fall back on 2027-11-07", () => {
    expect([spring, fall].map((t) => localDateOf(iso(t.at), NY))).toEqual(["2027-03-14", "2027-11-07"]);
    expect(spring).toMatchObject({ before: -300, after: -240 });
    expect(fall).toMatchObject({ before: -240, after: -300 });
  });

  it("a session across spring forward (01:30 EST → 03:30 EDT) is 60 minutes, filed on 2027-03-14", async () => {
    const start = iso(spring.at - 30 * 60_000);
    const end = iso(spring.at + 30 * 60_000);
    expect(workoutMinutes({ start, end })).toBe(60);
    const client = workoutsClient(workoutRow({ id: "w-spring", start_time: start, end_time: end, tz: NY }));
    expect((await listWorkouts(client, USER_ID, "2027-03-14", "2027-03-14")).map((w) => w.id)).toEqual(["w-spring"]);
    expect(await listWorkouts(client, USER_ID, "2027-03-13", "2027-03-13")).toEqual([]);
  });

  it("a session across fall back (01:30 EDT → 01:30 EST) is 60 minutes, filed on 2027-11-07", async () => {
    const start = iso(fall.at - 30 * 60_000);
    const end = iso(fall.at + 30 * 60_000);
    expect(workoutMinutes({ start, end })).toBe(60);
    const client = workoutsClient(workoutRow({ id: "w-fall", start_time: start, end_time: end, tz: NY }));
    expect((await listWorkouts(client, USER_ID, "2027-11-07", "2027-11-07")).map((w) => w.id)).toEqual(["w-fall"]);
  });

  it("HealthKit energy samples either side of the spring gap land on 2027-03-14, once each", () => {
    const { samples } = normalizeHealthKit({ samples: [
      { type: "active_energy", value: 40, unit: "kcal", start_time: iso(spring.at - 30 * 60_000),
        end_time: iso(spring.at), vendor_sample_id: "FIXTURE-AE-DST-1", device_label: "Watch" },
      { type: "active_energy", value: 45, unit: "kcal", start_time: iso(spring.at),
        end_time: iso(spring.at + 30 * 60_000), vendor_sample_id: "FIXTURE-AE-DST-2", device_label: "Watch" },
    ] }, NY);
    const day = rollUpDay(samples, NY);
    expect(day).toMatchObject({ local_date: "2027-03-14", active_kcal: 85 });
  });
});

describe("dayProgress on a DST day (JE-007)", () => {
  // 03:00 EDT on 2027-03-14 is 2 real hours into a 23-hour day; 01:30 EST (second pass) on
  // 2027-11-07 is 2.5 real hours into a 25-hour day.
  const springNow = new Date(spring.at);
  const fallNow = new Date(fall.at + 30 * 60_000);

  it("JE-007 dayProgress is elapsed real time over the day's real length on spring forward (2/23)", () => {
    expect(dayProgress("2027-03-14", NY, springNow)).toBeCloseTo(120 / 1380, 6);
  });

  it("JE-007 dayProgress is elapsed real time over the day's real length on fall back (2.5/25)", () => {
    expect(dayProgress("2027-11-07", NY, fallNow)).toBeCloseTo(150 / 1500, 6);
  });

  it("an ordinary day is unaffected, and past/future dates return 1 and 0", () => {
    expect(dayProgress("2027-03-10", NY, new Date("2027-03-10T17:00:00.000Z"))).toBeCloseTo(720 / 1440, 6);
    expect(dayProgress("2027-03-09", NY, new Date("2027-03-10T17:00:00.000Z"))).toBe(1);
    expect(dayProgress("2027-03-11", NY, new Date("2027-03-10T17:00:00.000Z"))).toBe(0);
  });
});

describe("a session across local midnight", () => {
  // 23:30 EST on 2027-03-12 → 00:30 EST on 2027-03-13.
  const start = "2027-03-13T04:30:00.000Z";
  const end = "2027-03-13T05:30:00.000Z";

  it("the workout is filed once, on the day it started", async () => {
    const client = workoutsClient(workoutRow({ id: "w-midnight", start_time: start, end_time: end, tz: NY }));
    expect((await listWorkouts(client, USER_ID, "2027-03-12", "2027-03-12")).map((w) => w.id)).toEqual(["w-midnight"]);
    expect(await listWorkouts(client, USER_ID, "2027-03-13", "2027-03-13")).toEqual([]);
  });

  it("its HealthKit energy splits by sample: each half counts once, on its own day", () => {
    const { samples } = normalizeHealthKit({ samples: [
      { type: "active_energy", value: 160, unit: "kcal", start_time: start, end_time: "2027-03-13T05:00:00.000Z",
        vendor_sample_id: "FIXTURE-AE-MID-1", device_label: "Watch" },
      { type: "active_energy", value: 150, unit: "kcal", start_time: "2027-03-13T05:00:00.000Z", end_time: end,
        vendor_sample_id: "FIXTURE-AE-MID-2", device_label: "Watch" },
    ] }, NY);
    const byDay = Object.groupBy(samples, (s) => localDateOf(s.start_time, s.tz));
    expect(rollUpDay(byDay["2027-03-12"]!, NY).active_kcal).toBe(160);
    expect(rollUpDay(byDay["2027-03-13"]!, NY).active_kcal).toBe(150);
  });

  it("Liquid adds nothing for the synced session on the day its energy is already counted", () => {
    const out = computeLiquidDynamicNutrition(liquidInput({
      date: "2027-03-12", asOf: "2027-03-13T05:30:00.000Z",
      todayWorkouts: [{ modality: "strength", start, end, activeKcal: 310, rpe: null, source: "apple_healthkit" }],
      todayActiveEnergy: { kcal: 160, coverage: "intervals", windows: [{ start, end: "2027-03-13T05:00:00.000Z" }] },
    }));
    expect(out.exercise.addedKcal).toBe(0);
  });
});

describe("travel and a delayed import (JE-005, needs owner ruling)", () => {
  // Recorded at 00:30 EST on 2027-03-11 in New York; the phone next syncs after landing in LA.
  // The raw body goes through applyIngest, the real server entry; its RPC arguments are recorded.
  const recorded = { vendor_workout_id: "FIXTURE-WK-TRAVEL", modality: "endurance" as const,
    start_time: "2027-03-11T05:30:00.000Z", end_time: "2027-03-11T06:15:00.000Z", active_kcal: 280 };
  const delayedBody = { ...HEALTHKIT_V2_STRENGTH_SESSION, tz: LA, sent_at: "2027-03-11T23:00:00.000Z",
    samples: [{ type: "active_energy", value: 280, unit: "kcal", start_time: recorded.start_time,
      end_time: recorded.end_time, vendor_sample_id: "FIXTURE-AE-TRAVEL", device_label: "Watch" }],
    workouts: [recorded] };

  type IngestRow = { start_time: string; end_time: string; tz: string; vendor_updated_at?: string };
  async function ingestDelayed(): Promise<{ workout: IngestRow; sample: IngestRow }> {
    const { client, calls } = fakeClient((table) => table === "rpc:health_ingest_record_v2"
      ? { data: [{ event_id: "e1", is_new: true, accepted: 1, updated: 0, skipped: 0,
          workouts_written: 1, workouts_skipped: 0, deleted: 0 }], error: null }
      : { data: null, error: null });
    const result = await applyIngest(client, { id: "src-hk", userId: USER_ID, kind: "apple_healthkit" },
      delayedBody, new Date(delayedBody.sent_at));
    expect(result.status).toBe("applied");
    const call = calls.find((c) => c.table === "rpc:health_ingest_record_v2");
    const params = call?.args[0] as { p_workouts: IngestRow[]; p_samples: IngestRow[] };
    return { workout: params.p_workouts[0], sample: params.p_samples[0] };
  }

  it("pins today's value: applyIngest stamps the workout and its sample with the payload's sync-time zone", async () => {
    const { workout, sample } = await ingestDelayed();
    expect([workout.tz, sample.tz]).toEqual([LA, LA]);
  });

  it("pins today's value: with no vendor timestamp, both records take sent_at, so every re-send reads as newer", async () => {
    const { workout, sample } = await ingestDelayed();
    expect([workout.vendor_updated_at, sample.vendor_updated_at]).toEqual([delayedBody.sent_at, delayedBody.sent_at]);
  });

  it("pins today's value: the delayed workout is filed under 2027-03-10, the day before it happened", async () => {
    const { workout: w } = await ingestDelayed();
    const client = workoutsClient(workoutRow({ id: "w-travel", start_time: w.start_time, end_time: w.end_time, tz: w.tz }));
    expect((await listWorkouts(client, USER_ID, "2027-03-10", "2027-03-10")).map((x) => x.id)).toEqual(["w-travel"]);
  });

  it.fails("JE-005 a workout imported after travel stays on the local day it was recorded (2027-03-11)", async () => {
    const { workout: w } = await ingestDelayed();
    const client = workoutsClient(workoutRow({ id: "w-travel", start_time: w.start_time, end_time: w.end_time, tz: w.tz }));
    expect((await listWorkouts(client, USER_ID, "2027-03-11", "2027-03-11")).map((x) => x.id)).toEqual(["w-travel"]);
  });

  it.fails("JE-005 energy imported after travel stays on the local day it was recorded (2027-03-11)", async () => {
    const { sample: s } = await ingestDelayed();
    expect(localDateOf(s.start_time, s.tz)).toBe("2027-03-11");
  });

  it("static (not executed against Postgres): a newer re-send overwrites the stored zone of a workout and of a sample", () => {
    const workoutUpsert = migrationText("20270113090100_health_ingest_v2.sql");
    expect(workoutUpsert).toMatch(/do update\s+set[^;]*\btz = excluded\.tz/);
    // normalizeWorkouts falls back to sent_at, so every re-send reads as newer and passes the gate.
    expect(normalizeWorkouts([{ ...recorded }], LA, "2027-03-12T00:00:00.000Z")[0].vendor_updated_at)
      .toBe("2027-03-12T00:00:00.000Z");
    // The live health_ingest_apply is the 20261230091000 redefinition (A095), not 20261013090200.
    const sampleUpsert = migrationText("20261230091000_health_ingest_record.sql");
    const set = /on conflict \(user_id, source_id, dedupe_key\) do update\s+set([\s\S]*?)where/i.exec(sampleUpsert)?.[1] ?? "";
    expect(set).toMatch(/value = excluded\.value/);
    expect(set).toMatch(/start_time = excluded\.start_time/);
    expect(set).toMatch(/\btz = excluded\.tz/);
  });
});

describe("the MCP log_workout zone (JE-006)", () => {
  // 20:00 EST on 2027-03-10 for an account whose stored zone is New York; the agent omits tz.
  const args = {
    requestId: "workout-1",
    modality: "strength",
    start: "2027-03-11T01:00:00.000Z",
    end: "2027-03-11T01:45:00.000Z",
  };

  function accountClient() {
    return fakeClient((table, mine) => {
      if (table === "user_settings") return { data: { time_zone: NY }, error: null };
      const insert = mine.find((c) => c.op === "insert")?.args[0] as Record<string, string> | undefined;
      return { data: insert ? workoutRow({ id: "w-mcp", start_time: insert.start_time,
        end_time: insert.end_time, tz: insert.tz }) : null, error: null };
    });
  }

  it("JE-006 a log_workout with no tz takes the account's stored zone, not UTC", async () => {
    const db = accountClient();
    await callMcpTool(db.client, "log_workout", args);
    const insert = db.calls.find((c) => c.op === "insert")!.args[0] as { tz: string; start_time: string };
    expect(insert.tz).toBe(NY);
    expect(localDateOf(insert.start_time, insert.tz)).toBe("2027-03-10");
  });

  it("JE-006 a failed zone read saves nothing and reports an error instead of filing under UTC", async () => {
    const db = fakeClient((table) => table === "user_settings"
      ? { data: null, error: { message: "timeout" } } : { data: null, error: null });
    const out = await callMcpTool(db.client, "log_workout", args);
    expect(out.isError).toBe(true);
    expect(db.calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("JE-006 falls back to UTC with a warning only when the account has no stored zone", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const db = fakeClient((table, mine) => {
        if (table === "user_settings") return { data: { time_zone: null }, error: null };
        const insert = mine.find((c) => c.op === "insert")?.args[0] as Record<string, string> | undefined;
        return { data: insert ? workoutRow({ id: "w-mcp", start_time: insert.start_time,
          end_time: insert.end_time, tz: insert.tz }) : null, error: null };
      });
      await callMcpTool(db.client, "log_workout", args);
      expect((db.calls.find((c) => c.op === "insert")!.args[0] as { tz: string }).tz).toBe("UTC");
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/mcp log_workout.*UTC/));
    } finally {
      warn.mockRestore();
    }
  });
});

describe("the MCP log_sleep zone (JE-012)", () => {
  // 23:00 EST on 2027-03-10 to 07:00 EST; the agent omits tz. In UTC the night starts on 2027-03-11.
  const args = { requestId: "sleep-1", start: "2027-03-11T04:00:00.000Z", end: "2027-03-11T12:00:00.000Z" };
  const log = async (settings: { data: unknown; error: unknown }, extra = {}) => {
    const db = fakeClient((table) => table === "user_settings" ? settings
      : { data: { id: "s-1", start_time: args.start, end_time: args.end }, error: null });
    const out = await callMcpTool(db.client, "log_sleep", { ...args, ...extra });
    const insert = db.calls.find((c) => c.op === "insert")?.args[0] as { local_date: string } | undefined;
    return { failed: out.isError === true, savedOn: insert?.local_date };
  };

  it("JE-012 a log_sleep with no tz is filed on the account's own day; a named zone still wins", async () => {
    const account = { data: { time_zone: NY }, error: null };
    expect(await log(account)).toEqual({ failed: false, savedOn: "2027-03-10" });
    expect(await log(account, { tz: "Asia/Tokyo" })).toEqual({ failed: false, savedOn: "2027-03-11" });
  });

  it("JE-012 a failed zone read saves no night and reports an error", async () => {
    expect(await log({ data: null, error: { message: "timeout" } })).toEqual({ failed: true, savedOn: undefined });
  });
});
