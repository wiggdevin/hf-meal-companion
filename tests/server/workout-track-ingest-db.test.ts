import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { applyIngest } from "@/lib/server/health-ingest";
import { listWorkoutTracks, readWorkoutTrack, saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { deleteWorkout, listWorkouts } from "@/lib/server/workouts";
import { exampleTrack, trackSchema } from "@/lib/training/track";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

let owner: string | undefined;
afterEach(async () => { if (owner) await resetUser(owner); owner = undefined; });
// Exercise v2 Apple ingest transaction and separate route upload; clear owner fixture even after failure.
it.skipIf(!HAS_BRANCH).each(["workout", "track"])(
  "keeps one activity through Apple and route retries, %s first", async (first) => {
    const { a, b, admin } = await createTestUsers();
    owner = a.userId;
    await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
    const source = { id: randomUUID(), userId: a.userId, kind: "apple_healthkit" };
    const { error } = await admin.from("health_sources").insert({
      id: source.id, user_id: source.userId, kind: source.kind, device_label: "Synthetic watch",
    });
    expect(error).toBeNull();
    const track = trackSchema.parse({ ...exampleTrack(), source: "healthkit", id: randomUUID() });
    const workout = { vendor_workout_id: track.id.toUpperCase(), modality: "endurance",
      start_time: track.start, end_time: track.end, distance_m: 3456, active_kcal: 208 };
    const payload = { version: 2, source_kind: source.kind, tz: track.tz, samples: [], sent_at: track.end,
      workouts: [workout], deleted: [] };
    const send = () => applyIngest(admin, source, payload, new Date(track.end));
    const attach = () => saveWorkoutTrack(a.client, a.userId, track);
    if (first === "track") await attach();
    expect((await send()).status).toBe("applied");
    const saved = await attach();
    expect((await send()).status).toBe("duplicate");
    expect(await attach()).toEqual(saved);
    const date = track.start.slice(0, 10);
    const workouts = await listWorkouts(a.client, a.userId, date, date);
    expect(workouts).toMatchObject([{ id: saved.workoutId, source: "apple_healthkit", distanceM: 3456, activeKcal: 208 }]);
    expect(workouts[0]).not.toHaveProperty("segments");
    expect(await listWorkoutTracks(a.client, a.userId)).toEqual([saved]);
    expect(await readWorkoutTrack(a.client, a.userId, saved.workoutId)).toEqual(track);
    expect(await listWorkoutTracks(b.client, b.userId)).toEqual([]);
    await expect(readWorkoutTrack(b.client, b.userId, saved.workoutId)).rejects.toMatchObject({ status: 404 });
    await applyIngest(admin, source, {
      ...payload, workouts: [], deleted: [{ kind: "workout", vendor_id: workout.vendor_workout_id }],
    }, new Date(track.end));
    expect(await listWorkoutTracks(a.client, a.userId)).toEqual([]);
    await expect(readWorkoutTrack(a.client, a.userId, saved.workoutId)).rejects.toMatchObject({ status: 404 });
    await expect(attach()).rejects.toMatchObject({ status: 409 });
    expect(await listWorkouts(a.client, a.userId, date, date)).toEqual([]);
  },
);

it.skipIf(!HAS_BRANCH)("keeps a removed workout removed when the phone connects again", async () => {
  const { a, b, admin } = await createTestUsers();
  owner = a.userId;
  await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  const [removed, other] = [randomUUID().toUpperCase(), randomUUID().toUpperCase()], end = "2027-03-10T19:00:00.000Z";
  const workout = (vendor_workout_id: string) => ({ vendor_workout_id, modality: "strength", start_time: "2027-03-10T18:00:00.000Z", end_time: end });
  const connectAndSend = async (userId: string, ids: string[]) => { // Every connection is a new source.
    const source = { id: randomUUID(), userId, kind: "apple_healthkit" };
    expect((await admin.from("health_sources").insert({ id: source.id, user_id: userId, kind: source.kind, device_label: "Synthetic phone" })).error).toBeNull();
    return applyIngest(admin, source, { version: 2, source_kind: source.kind, tz: "UTC", samples: [], sent_at: end, workouts: ids.map(workout) }, new Date(end));
  };
  const listed = async (user: typeof a) => (await listWorkouts(user.client, user.userId, "2027-03-10", "2027-03-10"));
  await connectAndSend(a.userId, [removed]);
  await deleteWorkout(a.client, a.userId, (await listed(a))[0].id, null);
  expect(await connectAndSend(a.userId, [removed, other])).toMatchObject({ status: "applied", workouts: { written: 1, skipped: 1 } });
  expect(await listed(a)).toHaveLength(1);
  await connectAndSend(b.userId, [removed]);
  expect(await listed(b)).toHaveLength(1);
  await resetUser(b.userId);
});
