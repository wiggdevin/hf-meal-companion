import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { applyIngest } from "@/lib/server/health-ingest";
import { listPrototypeTracks, readPrototypeTrack, savePrototypeTrack } from "@/lib/server/prototype-tracks";
import { listWorkouts } from "@/lib/server/workouts";
import { exampleTrack, trackSchema } from "@/lib/training/track";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

// Ingest events reference their source. Clear the fixture in dependency order, including after a failed assertion.
let owner: string | undefined;
afterEach(async () => {
  if (owner) await resetUser(owner);
  owner = undefined;
});

// Exercise the existing v2 Apple ingestion transaction as well as the separate route upload.
it.skipIf(!(HAS_BRANCH && process.env.CRAFT_PROTOTYPE_DB === "1")).each(["workout", "track"])(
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
    const attach = () => savePrototypeTrack(a.client, a.userId, track);
    if (first === "track") await attach();
    expect((await send()).status).toBe("applied");
    const saved = await attach();
    expect((await send()).status).toBe("duplicate");
    expect(await attach()).toEqual(saved);
    const date = track.start.slice(0, 10);
    const workouts = await listWorkouts(a.client, a.userId, date, date);
    expect(workouts).toMatchObject([{ id: saved.workoutId, source: "apple_healthkit", distanceM: 3456, activeKcal: 208 }]);
    expect(workouts[0]).not.toHaveProperty("segments");
    expect(await listPrototypeTracks(a.client, a.userId)).toEqual([saved]);
    expect(await readPrototypeTrack(a.client, a.userId, saved.workoutId)).toEqual(track);
    expect(await listPrototypeTracks(b.client, b.userId)).toEqual([]);
    await expect(readPrototypeTrack(b.client, b.userId, saved.workoutId)).rejects.toMatchObject({ status: 404 });

    await applyIngest(admin, source, { ...payload, workouts: [],
      deleted: [{ kind: "workout", vendor_id: workout.vendor_workout_id }] }, new Date(track.end));
    expect(await listPrototypeTracks(a.client, a.userId)).toEqual([]);
    await expect(readPrototypeTrack(a.client, a.userId, saved.workoutId)).rejects.toMatchObject({ status: 404 });
    await expect(attach()).rejects.toMatchObject({ status: 409 });
    expect(await listWorkouts(a.client, a.userId, date, date)).toEqual([]);
  },
);
