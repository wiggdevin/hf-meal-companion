import "./local-only";
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LOCAL_READY, authReq, localPair, must, mustInsert, resetRateLimits, rowsOf } from "./_admin-canary-helpers";
const routeAdmin = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => routeAdmin.client }));
import { DELETE as dropRoutine } from "@/app/api/training/routines/route";
import { DELETE as dropTrack, POST as sendTrack } from "@/app/api/training/tracks/route";
import { deleteTrainingRoutine, deleteWorkoutTrack } from "@/lib/server/training-delete";
import { saveWorkoutTrack } from "@/lib/server/workout-tracks";
import { exampleTrack, type Track } from "@/lib/training/track";

describe.skipIf(!LOCAL_READY)("what an account deletes on Train (canary)", () => {
  const id = randomUUID(), track = { ...exampleTrack(), source: "recorder", id: randomUUID() } as Track, workouts = { a: "", b: "" };
  const c = localPair("training-delete", routeAdmin, async ({ admin, a, b }) => {
    for (const [who, name] of [[a, "Upper A"], [b, "Canary"]] as const) await mustInsert("training_routines", { user_id: who.id, id, name, exercises: ["Dips"], rev: 1 }, admin);
    for (const who of ["a", "b"] as const) workouts[who] = (await saveWorkoutTrack({ a, b }[who].client, { a, b }[who].id, track)).workoutId;
    const card = (owner: string, viewer: string, source: string) => ({ id: randomUUID(), owner_id: owner, viewer_id: viewer, source_kind: "track", source_id: source, revision: "a".repeat(64),
      preview: { kind: "run", owner: "owner_one", viewer: "viewer_one", segments: [], exercises: [], distanceM: 1000 } });
    await must(admin.schema("social").from("activity_shares").insert([card(a.id, b.id, workouts.a), card(b.id, a.id, workouts.b)]), "shares");
  });
  const drop = (handler: (r: Request) => Promise<Response>, path: string) => { resetRateLimits(); return handler(authReq(c.a, `/api/training/${path}`, { method: "DELETE" })); };
  const cards = async (owner: string) => (await must(c.admin.schema("social").from("activity_shares").select("*").eq("owner_id", owner))).data;
  it("A's routine goes, and B's with the same id stays as it was", async () => {
    const before = await rowsOf("training_routines", c.b.id, "*", c.admin); expect(before).toHaveLength(1);
    expect((await drop(dropRoutine, `routines?id=${id}&rev=7`)).status).toBe(409); expect(await rowsOf("training_routines", c.a.id, "*", c.admin)).toHaveLength(1);
    expect((await drop(dropRoutine, `routines?id=${id}&rev=1`)).status).toBe(200); expect(await rowsOf("training_routines", c.a.id, "*", c.admin)).toEqual([]);
    await deleteTrainingRoutine(c.admin, c.a.id, id, 1); expect(await rowsOf("training_routines", c.b.id, "*", c.admin)).toEqual(before);
  });
  it("A's points and card go, the workout stays, and B's are untouched even when A names them", async () => {
    const held = async () => [await rowsOf("workout_tracks", c.b.id, "*", c.admin), await cards(c.b.id)], before = await held(); expect(before.map((rows) => rows?.length)).toEqual([1, 1]);
    for (const workout of [workouts.b, workouts.a]) expect((await drop(dropTrack, `tracks?workoutId=${workout}`)).status).toBe(200);
    expect([await rowsOf("workout_tracks", c.a.id, "*", c.admin), await cards(c.a.id)]).toEqual([[], []]);
    expect(await rowsOf("health_workouts", c.a.id, "id, deleted_at", c.admin)).toEqual([{ id: workouts.a, deleted_at: null }]);
    await deleteWorkoutTrack(c.admin, c.a.id, workouts.b); expect(await held()).toEqual(before);
  });
  it("A's file puts the points back on the workout that stayed", async () => {
    resetRateLimits(); const res = await sendTrack(authReq(c.a, "/api/training/tracks", { method: "POST", body: track })), body = await res.json();
    expect([res.status, body.summary?.workoutId]).toEqual([200, workouts.a]); expect(await rowsOf("workout_tracks", c.a.id, "*", c.admin)).toHaveLength(1); expect(await rowsOf("health_workouts", c.a.id, "id", c.admin)).toHaveLength(1);
  });
  it("A's own session can delete neither", async () => {
    for (const table of ["training_routines", "workout_tracks"]) expect((await c.a.client.from(table).delete().eq("user_id", c.a.id)).error?.code).toBe("42501");
  });
});
