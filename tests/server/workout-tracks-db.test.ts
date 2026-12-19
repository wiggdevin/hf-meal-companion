import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listWorkoutTracks, readWorkoutTrack, saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { deleteWorkout } from "@/lib/server/workouts";
import { type Track, trackSummary } from "@/lib/training/track";
import { anonClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { expectHttpError } from "./_helpers";

const UP_SQL = readFileSync("supabase/migrations/20270122090000_jados_workout_tracks.sql", "utf8");
const DOWN_SQL = readFileSync("supabase/migrations/down/20270122090000_jados_workout_tracks.down.sql", "utf8");
describe("workout_tracks migration text", () => {
  it("defines workout_tracks with owner RLS, SECURITY INVOKER save_workout_track, and matching down script", () => {
    for (const s of [
      "create table if not exists public.workout_tracks", "alter table public.workout_tracks enable row level security;",
      "create policy workout_tracks_owner_read on public.workout_tracks",
      "create policy workout_tracks_owner_insert on public.workout_tracks",
      "grant select, insert on table public.workout_tracks to authenticated;",
      "create or replace function public.save_workout_track(", "security invoker",
      "set search_path = ''", "'workout-track:' || p_track_id::text",
    ]) expect(UP_SQL).toContain(s);
    expect(UP_SQL).not.toMatch(/prototype_track/i);
    expect(DOWN_SQL).toContain("drop function if exists public.save_workout_track(");
    expect(DOWN_SQL).toContain("drop table if exists public.workout_tracks;");
  });
});
const makeTrack = (o: Partial<Track> = {}): Track => {
  const start = o.start ?? "2026-12-13T16:00:00.000Z", ms = Date.parse(start);
  const iso = (m: number) => new Date(ms + m * 60_000).toISOString();
  const end = o.end ?? iso(20);
  return {
    version: 1, source: "recorder", id: randomUUID(), sport: "run", start, end, tz: "America/Los_Angeles",
    segments: [
      [{ lat: 37.7749, lon: -122.4194, at: start }, { lat: 37.7799, lon: -122.4144, at: iso(8) }],
      [{ lat: 37.781, lon: -122.412, at: iso(12) }, { lat: 37.785, lon: -122.408, at: end }],
    ], ...o,
  };
};
const hk = (id: string, o: Partial<Track> = {}) => makeTrack({ source: "healthkit", id, ...o });
const at = (t: string) => `2026-12-13T${t}Z`;
const notFound = (p: Promise<unknown>) => expectHttpError(p, 404, "not_found");
const expect409 = (p: Promise<unknown>, code: string) => expectHttpError(p, 409, code);
describe.skipIf(!HAS_BRANCH)("private workout tracks on live database", () => {
  let a: { client: SupabaseClient; userId: string }, b: { client: SupabaseClient; userId: string }, admin: SupabaseClient;
  const clearUsers = () => Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  const saveA = (t: Track) => saveWorkoutTrack(a.client, a.userId, t);
  const readA = (id: string) => readWorkoutTrack(a.client, a.userId, id);
  const listA = () => listWorkoutTracks(a.client, a.userId);
  async function seedSource(uid: string, kind: "apple_healthkit" | "oura" = "apple_healthkit",
    opts: { deviceLabel?: string; revokedAt?: string | null } = {}): Promise<string> {
    const { data, error } = await admin.from("health_sources")
      .insert({ user_id: uid, kind, device_label: opts.deviceLabel ?? "Test watch", revoked_at: opts.revokedAt ?? null })
      .select("id").single();
    if (error || !data) throw error ?? new Error("failed to seed health_source");
    return data.id as string;
  }
  async function seedWorkout(uid: string, sourceId: string, vendorId: string, opts: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await admin.from("health_workouts").insert({
      user_id: uid, source_id: sourceId, vendor_workout_id: vendorId, modality: "endurance",
      start_time: "2026-12-13T16:00:00.000Z", end_time: "2026-12-13T16:20:00.000Z", tz: "UTC", ...opts,
    }).select("id").single();
    if (error || !data) throw error ?? new Error("seed workout failed");
    return data.id as string;
  }
  const userWorkouts = async (uid: string) => {
    const cols = "id, source_id, vendor_workout_id, request_id, modality, title, start_time, end_time, tz, distance_m, active_kcal, "
      + "rev, deleted_at";
    const { data, error } = await admin.from("health_workouts").select(cols).eq("user_id", uid);
    if (error) throw error;
    return (data ?? []) as unknown as Record<string, unknown>[];
  };
  const userTrackRows = async (uid: string) => {
    const { data, error } = await admin.from("workout_tracks").select("workout_id, source, id").eq("user_id", uid);
    if (error) throw error;
    return data ?? [];
  };
  const counts = async () => [(await userWorkouts(a.userId)).length, (await userTrackRows(a.userId)).length];
  beforeAll(async () => { ({ a, b, admin } = await createTestUsers()); });
  beforeEach(clearUsers);
  afterAll(clearUsers);
  it("saves recorder tracks as manual endurance workouts, reads full tracks, and lists newest 30 summaries only", async () => {
    expect(await listA()).toEqual([]);
    const run = makeTrack({ sport: "run" }), runSummary = await saveA(run);
    expect(runSummary).toEqual(trackSummary(run, runSummary.workoutId));
    expect("segments" in runSummary).toBe(false);
    const ride = makeTrack({ sport: "ride", start: at("18:00:00.000"), end: at("18:45:00.000"), tz: "America/Chicago" });
    const rideSummary = await saveA(ride);
    expect(rideSummary).toEqual(trackSummary(ride, rideSummary.workoutId));
    const workouts = await userWorkouts(a.userId);
    expect(workouts).toHaveLength(2);
    const runW = workouts.find((w) => w.id === runSummary.workoutId), rideW = workouts.find((w) => w.id === rideSummary.workoutId);
    expect(runW).toMatchObject({
      source_id: null, vendor_workout_id: null, request_id: `workout-track:${run.id}`,
      modality: "endurance", title: "Run", tz: "America/Los_Angeles", deleted_at: null,
    });
    expect([Number(runW?.distance_m), Date.parse(String(runW?.start_time)), Date.parse(String(runW?.end_time))])
      .toEqual([runSummary.distanceM, Date.parse(run.start), Date.parse(run.end)]);
    expect(rideW).toMatchObject({
      source_id: null, request_id: `workout-track:${ride.id}`, modality: "endurance", title: "Ride", tz: "America/Chicago",
    });
    expect(Number(rideW?.distance_m)).toBe(rideSummary.distanceM);
    expect(await readA(runSummary.workoutId)).toEqual(run);
    await notFound(readA(randomUUID()));
    const baseMs = Date.parse("2026-11-01T10:00:00.000Z"); // Seed 30 older tracks (32 total) to check newest-30 listing.
    for (let i = 0; i < 30; i += 1) await saveA(makeTrack({ start: new Date(baseMs + i * 3_600_000).toISOString() }));
    const listed = await listA();
    expect([listed.length, listed[0], listed[1]]).toEqual([30, rideSummary, runSummary]);
    for (const item of listed) expect("segments" in item).toBe(false);
    for (let i = 1; i < listed.length; i += 1) expect(Date.parse(listed[i - 1].start)).toBeGreaterThanOrEqual(Date.parse(listed[i].start));
  });
  it("handles duplicate replays, concurrent identical replays, and 409 conflicts without leaking coordinates", async () => {
    const track = makeTrack(), concurrent = await Promise.all(Array.from({ length: 5 }, () => saveA(track))), first = concurrent[0];
    for (const s of concurrent) expect(s).toEqual(first);
    expect(await counts()).toEqual([1, 1]);
    expect(await saveA(track)).toEqual(first);
    expect(await counts()).toEqual([1, 1]);
    const mutated: Track = {
      ...track, segments: [[{ lat: 37.7749, lon: -122.4194, at: track.start }, { lat: 37.9999, lon: -122.9999, at: track.end }]],
    };
    const conflict = await expect409(saveA(mutated), "track_conflict");
    for (const coord of ["37.7749", "37.9999", "-122.4194", "-122.9999"]) expect(conflict.message).not.toContain(coord);
    expect(await readA(first.workoutId)).toEqual(track);
    expect(await counts()).toEqual([1, 1]);
  });
  it("attaches healthkit tracks to matching workouts case-insensitively and rejects mismatches and ambiguity", async () => {
    const sourceId = await seedSource(a.userId), attachId = randomUUID();
    const existingId = await seedWorkout(a.userId, sourceId, attachId.toUpperCase(), {
      title: "Outdoor Run", start_time: at("16:00:00.400"), end_time: at("16:20:00.400"), tz: "America/Los_Angeles", active_kcal: 310,
    });
    const hkTrack = hk(attachId, { start: at("16:00:00.000"), end: at("16:20:00.000") }), attached = await saveA(hkTrack);
    expect(attached).toEqual(trackSummary(hkTrack, existingId));
    for (const r of await Promise.all(Array.from({ length: 4 }, () => saveA(hkTrack)))) expect(r).toEqual(attached);
    expect(await counts()).toEqual([1, 1]);
    const [afterAttach] = await userWorkouts(a.userId);
    expect([Number(afterAttach.active_kcal), afterAttach.rev]).toEqual([310, 1]);
    const wrongModId = randomUUID(), wrongTimeId = randomUUID(), ambId = randomUUID();
    const span = (s: string, e: string) => ({ start_time: at(s), end_time: at(e) });
    await seedWorkout(a.userId, sourceId, wrongModId.toUpperCase(), { modality: "strength", ...span("17:00:00.000", "17:20:00.000") });
    await expect409(saveA(hk(wrongModId, { start: at("17:00:00.000"), end: at("17:20:00.000") })), "workout_mismatch");
    await seedWorkout(a.userId, sourceId, wrongTimeId.toLowerCase(), span("19:00:00.000", "19:20:00.000"));
    await expect409(saveA(hk(wrongTimeId, { start: at("19:00:02.000"), end: at("19:20:02.000") })), "workout_mismatch");
    const secondSourceId = await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Second watch" });
    const ambTime = span("20:00:00.000", "20:20:00.000");
    await seedWorkout(a.userId, sourceId, ambId.toUpperCase(), ambTime);
    await seedWorkout(a.userId, secondSourceId, ambId.toLowerCase(), ambTime);
    await expect409(saveA(hk(ambId, { start: ambTime.start_time, end: ambTime.end_time })), "workout_ambiguous");
    expect(await userTrackRows(a.userId)).toHaveLength(1);
  });
  it("creates an imported healthkit workout only on one active owned apple_healthkit source with uppercase UUID", async () => {
    const track = hk(randomUUID(), { sport: "ride" });
    await seedSource(a.userId, "oura", { deviceLabel: "Ring" });
    await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Revoked watch", revokedAt: "2026-12-01T00:00:00.000Z" });
    await expect409(saveA(track), "healthkit_source_missing");
    expect(await counts()).toEqual([0, 0]);
    const activeSourceId = await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Active watch" });
    const concurrent = await Promise.all(Array.from({ length: 4 }, () => saveA(track)));
    for (const item of concurrent) expect(item).toEqual(concurrent[0]);
    const workouts = await userWorkouts(a.userId);
    expect(workouts).toHaveLength(1);
    expect(workouts[0]).toMatchObject({
      id: concurrent[0].workoutId, source_id: activeSourceId, vendor_workout_id: track.id.toUpperCase(),
      request_id: null, modality: "endurance", title: "Ride", tz: track.tz,
    });
    expect(Number(workouts[0].distance_m)).toBe(concurrent[0].distanceM);
    await seedSource(a.userId, "apple_healthkit", { deviceLabel: "Second active watch" });
    await expect409(saveA(hk(randomUUID())), "healthkit_source_ambiguous");
    expect(await userWorkouts(a.userId)).toHaveLength(1);
  });
  it("never shows or revives a soft-deleted workout for recorder or healthkit tracks", async () => {
    const rec = makeTrack({ source: "recorder" }), saved = await saveA(rec);
    await deleteWorkout(a.client, a.userId, saved.workoutId, 1);
    const hidden = await a.client.from("workout_tracks").select("track").eq("workout_id", saved.workoutId);
    expect([hidden.error, hidden.data]).toEqual([null, []]);
    expect(await listA()).toEqual([]);
    await notFound(readA(saved.workoutId));
    await expect409(saveA(rec), "workout_deleted");
    const afterReplay = await userWorkouts(a.userId);
    expect(afterReplay).toHaveLength(1);
    expect(afterReplay[0].deleted_at).not.toBeNull();
    const sourceId = await seedSource(a.userId), deletedHkId = randomUUID();
    await seedWorkout(a.userId, sourceId, deletedHkId.toUpperCase(),
      { start_time: at("12:00:00.000"), end_time: at("12:30:00.000"), deleted_at: at("13:00:00.000") });
    await expect409(saveA(hk(deletedHkId, { start: at("12:00:00.000"), end: at("12:30:00.000") })), "workout_deleted");
    const workouts = await userWorkouts(a.userId);
    expect(workouts.find((w) => w.vendor_workout_id === deletedHkId.toUpperCase())?.deleted_at).not.toBeNull();
    expect(await counts()).toEqual([2, 1]);
  });
  it("enforces owner isolation, blocks cross-account/anon access, and isolates identical UUIDs across accounts", async () => {
    const sharedId = randomUUID(), aTrack = makeTrack({ source: "recorder", id: sharedId }), aSaved = await saveA(aTrack);
    for (const uid of [b.userId, a.userId]) {
      expect(await listWorkoutTracks(b.client, uid)).toEqual([]);
      await notFound(readWorkoutTrack(b.client, uid, aSaved.workoutId));
    }
    await expectHttpError(saveWorkoutTrack(b.client, a.userId, makeTrack()), 403, "forbidden");
    const bDirectRead = await b.client.from("workout_tracks").select("workout_id").eq("workout_id", aSaved.workoutId);
    expect([bDirectRead.error, bDirectRead.data]).toEqual([null, []]);
    const row = { workout_id: aSaved.workoutId, source: "recorder", id: aTrack.id, start_time: aTrack.start, track: aTrack };
    expect((await b.client.from("workout_tracks").insert({ user_id: a.userId, ...row })).error?.code).toBe("42501");
    expect((await b.client.from("workout_tracks").insert({ user_id: b.userId, ...row })).error?.code).toBe("42501");
    expect((await a.client.from("workout_tracks").update({ start_time: "2026-12-13T17:00:00.000Z" })
      .eq("workout_id", aSaved.workoutId)).error).not.toBeNull();
    expect((await a.client.from("workout_tracks").delete().eq("workout_id", aSaved.workoutId)).error).not.toBeNull();
    const bTrack = makeTrack({ source: "recorder", id: sharedId, sport: "ride" });
    const bSaved = await saveWorkoutTrack(b.client, b.userId, bTrack);
    expect(bSaved.workoutId).not.toBe(aSaved.workoutId);
    expect(await readA(aSaved.workoutId)).toEqual(aTrack);
    expect(await readWorkoutTrack(b.client, b.userId, bSaved.workoutId)).toEqual(bTrack);
    const aSourceId = await seedSource(a.userId), hkId = randomUUID();
    await seedWorkout(a.userId, aSourceId, hkId.toUpperCase());
    await expectHttpError(saveWorkoutTrack(b.client, b.userId, hk(hkId)), 409, "healthkit_source_missing");
    const anon = anonClient(), rpcErr = await anon.rpc("save_workout_track", {
      p_user_id: a.userId, p_source: aTrack.source, p_track_id: aTrack.id, p_sport: aTrack.sport,
      p_start_time: aTrack.start, p_end_time: aTrack.end, p_tz: aTrack.tz, p_distance_m: 100, p_track: aTrack,
    });
    expect((await anon.from("workout_tracks").select("workout_id")).error).not.toBeNull();
    expect(rpcErr.error).not.toBeNull();
  });
});
