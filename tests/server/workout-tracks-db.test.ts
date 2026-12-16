import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/server/auth";
import {
  listWorkoutTracks,
  readWorkoutTrack,
  saveWorkoutTrack,
} from "@/lib/server/workout-tracks";
import { deleteWorkout } from "@/lib/server/workouts";
import { type Track, trackSummary } from "@/lib/training/track";
import { anonClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

const UP_SQL = readFileSync("supabase/migrations/20270122090000_jados_workout_tracks.sql", "utf8");
const DOWN_SQL = readFileSync("supabase/migrations/down/20270122090000_jados_workout_tracks.down.sql", "utf8");

describe("workout_tracks migration text", () => {
  it("defines workout_tracks with owner RLS, SECURITY INVOKER save_workout_track, and matching down script", () => {
    expect(UP_SQL).toContain("create table if not exists public.workout_tracks");
    expect(UP_SQL).toContain("alter table public.workout_tracks enable row level security;");
    expect(UP_SQL).toContain("create policy workout_tracks_owner_read on public.workout_tracks");
    expect(UP_SQL).toContain("create policy workout_tracks_owner_insert on public.workout_tracks");
    expect(UP_SQL).toContain("grant select, insert on table public.workout_tracks to authenticated;");
    expect(UP_SQL).toContain("create or replace function public.save_workout_track(");
    expect(UP_SQL).toContain("security invoker");
    expect(UP_SQL).toContain("set search_path = ''");
    expect(UP_SQL).toContain("'workout-track:' || p_track_id::text");
    expect(UP_SQL).not.toMatch(/prototype_track/i);
    expect(DOWN_SQL).toContain("drop function if exists public.save_workout_track(");
    expect(DOWN_SQL).toContain("drop table if exists public.workout_tracks;");
  });
});

async function expectHttpError(
  promise: Promise<unknown>,
  status: number,
  code: string,
): Promise<HttpError> {
  try {
    await promise;
    throw new Error(`expected HttpError(${status}, ${code})`);
  } catch (err) {
    expect(err).toBeInstanceOf(HttpError);
    const http = err as HttpError;
    expect(http.status).toBe(status);
    expect(http.code).toBe(code);
    return http;
  }
}

function makeTrack(overrides: Partial<Track> = {}): Track {
  const startIso = overrides.start ?? "2026-12-13T16:00:00.000Z";
  const startMs = Date.parse(startIso);
  const endIso = overrides.end ?? new Date(startMs + 20 * 60_000).toISOString();
  return {
    version: 1,
    source: "recorder",
    id: randomUUID(),
    sport: "run",
    start: startIso,
    end: endIso,
    tz: "America/Los_Angeles",
    segments: [
      [
        { lat: 37.7749, lon: -122.4194, at: startIso },
        { lat: 37.7799, lon: -122.4144, at: new Date(startMs + 8 * 60_000).toISOString() },
      ],
      [
        { lat: 37.781, lon: -122.412, at: new Date(startMs + 12 * 60_000).toISOString() },
        { lat: 37.785, lon: -122.408, at: endIso },
      ],
    ],
    ...overrides,
  };
}

describe.skipIf(!HAS_BRANCH)("private workout tracks on live database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;

  async function clearUsers(): Promise<void> {
    await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  }

  async function seedSource(
    userId: string,
    kind: "apple_healthkit" | "oura" = "apple_healthkit",
    opts: { deviceLabel?: string; revokedAt?: string | null } = {},
  ): Promise<string> {
    const { data, error } = await admin
      .from("health_sources")
      .insert({
        user_id: userId,
        kind,
        device_label: opts.deviceLabel ?? "Test watch",
        revoked_at: opts.revokedAt ?? null,
      })
      .select("id")
      .single();
    if (error || !data) throw error ?? new Error("failed to seed health_source");
    return data.id as string;
  }

  async function userWorkouts(userId: string) {
    const { data, error } = await admin
      .from("health_workouts")
      .select("id, source_id, vendor_workout_id, request_id, modality, title, start_time, end_time, tz, distance_m, active_kcal, rev, deleted_at")
      .eq("user_id", userId);
    if (error) throw error;
    return data ?? [];
  }

  async function userTrackRows(userId: string) {
    const { data, error } = await admin
      .from("workout_tracks")
      .select("workout_id, source, id")
      .eq("user_id", userId);
    if (error) throw error;
    return data ?? [];
  }

  beforeAll(async () => {
    ({ a, b, admin } = await createTestUsers());
  });

  beforeEach(async () => {
    await clearUsers();
  });

  afterAll(async () => {
    await clearUsers();
  });

  it("saves recorder tracks as manual endurance workouts, reads full tracks, and lists newest 30 summaries only", async () => {
    expect(await listWorkoutTracks(a.client, a.userId)).toEqual([]);

    const run = makeTrack({ sport: "run" });
    const runSummary = await saveWorkoutTrack(a.client, a.userId, run);
    expect(runSummary).toEqual(trackSummary(run, runSummary.workoutId));
    expect("segments" in runSummary).toBe(false);

    const rideStart = "2026-12-13T18:00:00.000Z";
    const ride = makeTrack({
      sport: "ride",
      start: rideStart,
      end: "2026-12-13T18:45:00.000Z",
      tz: "America/Chicago",
    });
    const rideSummary = await saveWorkoutTrack(a.client, a.userId, ride);
    expect(rideSummary).toEqual(trackSummary(ride, rideSummary.workoutId));

    const workouts = await userWorkouts(a.userId);
    expect(workouts).toHaveLength(2);
    const runWorkout = workouts.find((w) => w.id === runSummary.workoutId);
    const rideWorkout = workouts.find((w) => w.id === rideSummary.workoutId);
    expect(runWorkout).toMatchObject({
      source_id: null,
      vendor_workout_id: null,
      request_id: `workout-track:${run.id}`,
      modality: "endurance",
      title: "Run",
      tz: "America/Los_Angeles",
      deleted_at: null,
    });
    expect(Number(runWorkout?.distance_m)).toBe(runSummary.distanceM);
    expect(Date.parse(String(runWorkout?.start_time))).toBe(Date.parse(run.start));
    expect(Date.parse(String(runWorkout?.end_time))).toBe(Date.parse(run.end));

    expect(rideWorkout).toMatchObject({
      source_id: null,
      request_id: `workout-track:${ride.id}`,
      modality: "endurance",
      title: "Ride",
      tz: "America/Chicago",
    });
    expect(Number(rideWorkout?.distance_m)).toBe(rideSummary.distanceM);

    expect(await readWorkoutTrack(a.client, a.userId, runSummary.workoutId)).toEqual(run);
    await expectHttpError(readWorkoutTrack(a.client, a.userId, randomUUID()), 404, "not_found");

    // Seed 30 more older tracks so 32 total exist; listWorkoutTracks must return newest 30 summaries only.
    const baseMs = Date.parse("2026-11-01T10:00:00.000Z");
    for (let i = 0; i < 30; i += 1) {
      const startIso = new Date(baseMs + i * 3_600_000).toISOString();
      await saveWorkoutTrack(a.client, a.userId, makeTrack({ start: startIso }));
    }

    const listed = await listWorkoutTracks(a.client, a.userId);
    expect(listed).toHaveLength(30);
    expect(listed[0]).toEqual(rideSummary);
    expect(listed[1]).toEqual(runSummary);
    for (const item of listed) {
      expect("segments" in item).toBe(false);
    }
    for (let i = 1; i < listed.length; i += 1) {
      expect(Date.parse(listed[i - 1].start)).toBeGreaterThanOrEqual(Date.parse(listed[i].start));
    }
  });

  it("handles duplicate replays, concurrent identical replays, and 409 conflicts without leaking coordinates", async () => {
    const track = makeTrack();

    // Concurrent identical replays produce exactly one workout and one track.
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => saveWorkoutTrack(a.client, a.userId, track)),
    );
    const first = concurrent[0];
    for (const summary of concurrent) {
      expect(summary).toEqual(first);
    }
    expect(await userWorkouts(a.userId)).toHaveLength(1);
    expect(await userTrackRows(a.userId)).toHaveLength(1);

    // Sequential identical replay is also idempotent.
    const replay = await saveWorkoutTrack(a.client, a.userId, track);
    expect(replay).toEqual(first);
    expect(await userWorkouts(a.userId)).toHaveLength(1);
    expect(await userTrackRows(a.userId)).toHaveLength(1);

    // Changed payload for the same owner/source/UUID fails with 409 and never leaks coordinates.
    const mutated: Track = {
      ...track,
      segments: [
        [
          { lat: 37.7749, lon: -122.4194, at: track.start },
          { lat: 37.9999, lon: -122.9999, at: track.end },
        ],
      ],
    };
    const conflict = await expectHttpError(
      saveWorkoutTrack(a.client, a.userId, mutated),
      409,
      "track_conflict",
    );
    expect(conflict.message).not.toContain("37.7749");
    expect(conflict.message).not.toContain("37.9999");
    expect(conflict.message).not.toContain("-122.4194");
    expect(conflict.message).not.toContain("-122.9999");

    // Original track and workout remain intact.
    expect(await readWorkoutTrack(a.client, a.userId, first.workoutId)).toEqual(track);
    expect(await userWorkouts(a.userId)).toHaveLength(1);
    expect(await userTrackRows(a.userId)).toHaveLength(1);
  });

  it("attaches healthkit tracks to matching workouts case-insensitively and rejects mismatches and ambiguity", async () => {
    const sourceId = await seedSource(a.userId, "apple_healthkit");

    // Existing HealthKit workout with uppercase UUID and minor sub-second rounding attaches cleanly.
    const attachId = randomUUID();
    const { data: existing, error: seedErr } = await admin
      .from("health_workouts")
      .insert({
        user_id: a.userId,
        source_id: sourceId,
        vendor_workout_id: attachId.toUpperCase(),
        modality: "endurance",
        title: "Outdoor Run",
        start_time: "2026-12-13T16:00:00.400Z",
        end_time: "2026-12-13T16:20:00.400Z",
        tz: "America/Los_Angeles",
        active_kcal: 310,
      })
      .select("id")
      .single();
    if (seedErr || !existing) throw seedErr ?? new Error("seed workout failed");

    const hkTrack = makeTrack({
      source: "healthkit",
      id: attachId,
      start: "2026-12-13T16:00:00.000Z",
      end: "2026-12-13T16:20:00.000Z",
    });
    const attached = await saveWorkoutTrack(a.client, a.userId, hkTrack);
    expect(attached.workoutId).toBe(existing.id);
    expect(attached).toEqual(trackSummary(hkTrack, existing.id as string));

    // Concurrent replay of attached healthkit track stays single.
    const replays = await Promise.all(
      Array.from({ length: 4 }, () => saveWorkoutTrack(a.client, a.userId, hkTrack)),
    );
    for (const r of replays) expect(r).toEqual(attached);
    expect(await userWorkouts(a.userId)).toHaveLength(1);
    expect(await userTrackRows(a.userId)).toHaveLength(1);
    // Vendor workout fields were not overwritten.
    const [afterAttach] = await userWorkouts(a.userId);
    expect(Number(afterAttach.active_kcal)).toBe(310);
    expect(afterAttach.rev).toBe(1);

    // Modality mismatch (strength vs endurance) is refused with 409.
    const wrongModalityId = randomUUID();
    await admin.from("health_workouts").insert({
      user_id: a.userId,
      source_id: sourceId,
      vendor_workout_id: wrongModalityId.toUpperCase(),
      modality: "strength",
      start_time: "2026-12-13T17:00:00.000Z",
      end_time: "2026-12-13T17:20:00.000Z",
      tz: "UTC",
    });
    await expectHttpError(
      saveWorkoutTrack(
        a.client,
        a.userId,
        makeTrack({
          source: "healthkit",
          id: wrongModalityId,
          start: "2026-12-13T17:00:00.000Z",
          end: "2026-12-13T17:20:00.000Z",
        }),
      ),
      409,
      "workout_mismatch",
    );

    // Accommodate a timestamp written at second precision, never a different minute.
    const wrongTimeId = randomUUID();
    await admin.from("health_workouts").insert({
      user_id: a.userId,
      source_id: sourceId,
      vendor_workout_id: wrongTimeId.toLowerCase(),
      modality: "endurance",
      start_time: "2026-12-13T19:00:00.000Z",
      end_time: "2026-12-13T19:20:00.000Z",
      tz: "UTC",
    });
    await expectHttpError(
      saveWorkoutTrack(
        a.client,
        a.userId,
        makeTrack({
          source: "healthkit",
          id: wrongTimeId,
          start: "2026-12-13T19:00:02.000Z",
          end: "2026-12-13T19:20:02.000Z",
        }),
      ),
      409,
      "workout_mismatch",
    );

    // Ambiguous case-insensitive matches across sources are refused with 409.
    const secondSourceId = await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Second watch" });
    const ambiguousId = randomUUID();
    await admin.from("health_workouts").insert([
      {
        user_id: a.userId,
        source_id: sourceId,
        vendor_workout_id: ambiguousId.toUpperCase(),
        modality: "endurance",
        start_time: "2026-12-13T20:00:00.000Z",
        end_time: "2026-12-13T20:20:00.000Z",
        tz: "UTC",
      },
      {
        user_id: a.userId,
        source_id: secondSourceId,
        vendor_workout_id: ambiguousId.toLowerCase(),
        modality: "endurance",
        start_time: "2026-12-13T20:00:00.000Z",
        end_time: "2026-12-13T20:20:00.000Z",
        tz: "UTC",
      },
    ]);
    await expectHttpError(
      saveWorkoutTrack(
        a.client,
        a.userId,
        makeTrack({
          source: "healthkit",
          id: ambiguousId,
          start: "2026-12-13T20:00:00.000Z",
          end: "2026-12-13T20:20:00.000Z",
        }),
      ),
      409,
      "workout_ambiguous",
    );
    expect(await userTrackRows(a.userId)).toHaveLength(1);
  });

  it("creates an imported healthkit workout only on one active owned apple_healthkit source with uppercase UUID", async () => {
    const track = makeTrack({ source: "healthkit", sport: "ride" });

    // Missing active apple_healthkit source (even with an Oura source or revoked HealthKit source) -> 409.
    await seedSource(a.userId, "oura", { deviceLabel: "Ring" });
    await seedSource(a.userId, "apple_healthkit", {
      deviceLabel: "Revoked watch",
      revokedAt: "2026-12-01T00:00:00.000Z",
    });
    await expectHttpError(
      saveWorkoutTrack(a.client, a.userId, track),
      409,
      "healthkit_source_missing",
    );
    expect(await userWorkouts(a.userId)).toEqual([]);
    expect(await userTrackRows(a.userId)).toEqual([]);

    // Exactly one active apple_healthkit source -> creates imported workout with uppercase UUID.
    const activeSourceId = await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Active watch" });
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, () => saveWorkoutTrack(a.client, a.userId, track)),
    );
    for (const item of concurrent) expect(item).toEqual(concurrent[0]);

    const workouts = await userWorkouts(a.userId);
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({
      id: concurrent[0].workoutId,
      source_id: activeSourceId,
      vendor_workout_id: track.id.toUpperCase(),
      request_id: null,
      modality: "endurance",
      title: "Ride",
      tz: track.tz,
    });
    expect(Number(workouts[0].distance_m)).toBe(concurrent[0].distanceM);

    // Two active apple_healthkit sources -> ambiguous source 409 for a new unmatched track.
    await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Second active watch" });
    await expectHttpError(
      saveWorkoutTrack(a.client, a.userId, makeTrack({ source: "healthkit" })),
      409,
      "healthkit_source_ambiguous",
    );
    expect(await userWorkouts(a.userId)).toHaveLength(1);
  });

  it("never shows or revives a soft-deleted workout for recorder or healthkit tracks", async () => {
    // 1. Recorder track whose workout is soft-deleted afterwards.
    const rec = makeTrack({ source: "recorder" });
    const saved = await saveWorkoutTrack(a.client, a.userId, rec);
    await deleteWorkout(a.client, a.userId, saved.workoutId, 1);
    const hidden = await a.client.from("workout_tracks").select("track").eq("workout_id", saved.workoutId);
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([]);

    expect(await listWorkoutTracks(a.client, a.userId)).toEqual([]);
    await expectHttpError(readWorkoutTrack(a.client, a.userId, saved.workoutId), 404, "not_found");
    await expectHttpError(saveWorkoutTrack(a.client, a.userId, rec), 409, "workout_deleted");

    const afterRecorderReplay = await userWorkouts(a.userId);
    expect(afterRecorderReplay).toHaveLength(1);
    expect(afterRecorderReplay[0].deleted_at).not.toBeNull();

    // 2. HealthKit workout soft-deleted before any track was attached.
    const sourceId = await seedSource(a.userId, "apple_healthkit");
    const deletedHkId = randomUUID();
    await admin.from("health_workouts").insert({
      user_id: a.userId,
      source_id: sourceId,
      vendor_workout_id: deletedHkId.toUpperCase(),
      modality: "endurance",
      start_time: "2026-12-13T12:00:00.000Z",
      end_time: "2026-12-13T12:30:00.000Z",
      tz: "UTC",
      deleted_at: "2026-12-13T13:00:00.000Z",
    });

    await expectHttpError(
      saveWorkoutTrack(
        a.client,
        a.userId,
        makeTrack({
          source: "healthkit",
          id: deletedHkId,
          start: "2026-12-13T12:00:00.000Z",
          end: "2026-12-13T12:30:00.000Z",
        }),
      ),
      409,
      "workout_deleted",
    );
    const workouts = await userWorkouts(a.userId);
    const hkRow = workouts.find((w) => w.vendor_workout_id === deletedHkId.toUpperCase());
    expect(hkRow?.deleted_at).not.toBeNull();
    expect(workouts).toHaveLength(2);
    expect(await userTrackRows(a.userId)).toHaveLength(1);
  });

  it("enforces owner isolation, blocks cross-account/anon access, and isolates identical UUIDs across accounts", async () => {
    const sharedId = randomUUID();
    const aTrack = makeTrack({ source: "recorder", id: sharedId });
    const aSaved = await saveWorkoutTrack(a.client, a.userId, aTrack);

    // Account B cannot list, read, or spoof-save Account A's track.
    expect(await listWorkoutTracks(b.client, b.userId)).toEqual([]);
    expect(await listWorkoutTracks(b.client, a.userId)).toEqual([]);
    await expectHttpError(readWorkoutTrack(b.client, b.userId, aSaved.workoutId), 404, "not_found");
    await expectHttpError(readWorkoutTrack(b.client, a.userId, aSaved.workoutId), 404, "not_found");
    await expectHttpError(saveWorkoutTrack(b.client, a.userId, makeTrack()), 403, "forbidden");

    // Raw RLS checks from Account B against Account A's rows.
    const bDirectRead = await b.client
      .from("workout_tracks")
      .select("workout_id")
      .eq("workout_id", aSaved.workoutId);
    expect(bDirectRead.error).toBeNull();
    expect(bDirectRead.data).toEqual([]);

    const bSpoofInsert = await b.client.from("workout_tracks").insert({
      user_id: a.userId,
      workout_id: aSaved.workoutId,
      source: "recorder",
      id: aTrack.id,
      start_time: aTrack.start,
      track: aTrack,
    });
    expect(bSpoofInsert.error?.code).toBe("42501");

    const bCrossWorkoutInsert = await b.client.from("workout_tracks").insert({
      user_id: b.userId,
      workout_id: aSaved.workoutId,
      source: "recorder",
      id: aTrack.id,
      start_time: aTrack.start,
      track: aTrack,
    });
    expect(bCrossWorkoutInsert.error?.code).toBe("42501");

    // Authenticated users have no update or delete grant on workout_tracks.
    const aUpdate = await a.client
      .from("workout_tracks")
      .update({ start_time: "2026-12-13T17:00:00.000Z" })
      .eq("workout_id", aSaved.workoutId);
    expect(aUpdate.error).not.toBeNull();

    const aDelete = await a.client
      .from("workout_tracks")
      .delete()
      .eq("workout_id", aSaved.workoutId);
    expect(aDelete.error).not.toBeNull();

    // Account B can independently save its own track with the same UUID without affecting Account A.
    const bTrack = makeTrack({ source: "recorder", id: sharedId, sport: "ride" });
    const bSaved = await saveWorkoutTrack(b.client, b.userId, bTrack);
    expect(bSaved.workoutId).not.toBe(aSaved.workoutId);
    expect(await readWorkoutTrack(a.client, a.userId, aSaved.workoutId)).toEqual(aTrack);
    expect(await readWorkoutTrack(b.client, b.userId, bSaved.workoutId)).toEqual(bTrack);

    // Account B cannot use Account A's apple_healthkit source or workout.
    const aSourceId = await seedSource(a.userId, "apple_healthkit");
    const hkId = randomUUID();
    await admin.from("health_workouts").insert({
      user_id: a.userId,
      source_id: aSourceId,
      vendor_workout_id: hkId.toUpperCase(),
      modality: "endurance",
      start_time: "2026-12-13T16:00:00.000Z",
      end_time: "2026-12-13T16:20:00.000Z",
      tz: "UTC",
    });
    await expectHttpError(
      saveWorkoutTrack(b.client, b.userId, makeTrack({ source: "healthkit", id: hkId })),
      409,
      "healthkit_source_missing",
    );

    // Anon has zero access to the table or RPC.
    const anon = anonClient();
    const anonRead = await anon.from("workout_tracks").select("workout_id");
    expect(anonRead.error).not.toBeNull();

    const anonRpc = await anon.rpc("save_workout_track", {
      p_user_id: a.userId,
      p_source: aTrack.source,
      p_track_id: aTrack.id,
      p_sport: aTrack.sport,
      p_start_time: aTrack.start,
      p_end_time: aTrack.end,
      p_tz: aTrack.tz,
      p_distance_m: 100,
      p_track: aTrack,
    });
    expect(anonRpc.error).not.toBeNull();
  });
});
