/** DELETE of a routine and of a private route over a Supabase stand-in (real rows and policies: tests/tenancy/admin-training-delete.test.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryRateLimitStore, resetRateLimits, setRateLimitStore } from "@/lib/server/ratelimit";
import { exampleTrack, trackSummary, type Track } from "@/lib/training/track";
import { claimsOf, expectJson, jsonReq, makeFakeSupabase, repeatUuid, type DbRow, type QueryState } from "./_helpers";

const [A, B, ID, OTHER] = ["a", "b", "c", "d"].map(repeatUuid), TRACK = { ...exampleTrack(), source: "recorder" } as Track;
let tables: Record<string, DbRow[]>, steps: string[], broken: string | null, conflict: string | null;
const getClaims = vi.fn();
const seen = (who: string) => (s: QueryState) => { steps.push(`${who} ${s.op} ${s.schema}.${s.table}`); return broken === s.table ? { data: null, error: { code: "08006", message: "secret detail" } } : undefined; };
vi.mock("@/lib/server/admin", () => ({ adminClient: () => makeFakeSupabase(tables, { onQuery: seen("server") }) }));
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<object>()), createRequestClient: () => makeFakeSupabase(tables, { auth: { getClaims }, onQuery: seen("own"),
  rpc: () => ({ data: null, error: { code: "P0001", message: conflict ?? "workout_conflict" } }) }) }));
const routines = await import("@/app/api/training/routines/route"), tracks = await import("@/app/api/training/tracks/route");

const ask = (route: { DELETE: (req: Request) => Promise<Response> }, path: string, account = A) => route.DELETE(jsonReq(`https://app.test/api/training/${path}`, undefined, { method: "DELETE", account }));
const routine = (over: DbRow = {}) => ({ user_id: A, id: ID, name: "Upper A", exercises: ["Dips"], rev: 2, ...over });
const route = (over: DbRow = {}) => ({ user_id: A, workout_id: ID, source: "recorder", id: TRACK.id, start_time: TRACK.start, track: TRACK, ...over });
const share = (over: DbRow = {}) => ({ id: repeatUuid("1"), owner_id: A, viewer_id: B, source_kind: "track", source_id: ID, revoked_at: null, ...over });
const workout = (over: DbRow = {}) => ({ id: ID, user_id: A, request_id: `workout-track:${TRACK.id}`, start_time: TRACK.start, end_time: TRACK.end, deleted_at: null, ...over });
beforeEach(() => { setRateLimitStore(memoryRateLimitStore()); getClaims.mockResolvedValue(claimsOf(A)); [tables, steps, broken, conflict] = [{}, [], null, null]; });
afterEach(() => { vi.restoreAllMocks(); setRateLimitStore(null); resetRateLimits(); });

describe("a saved routine", () => {
  it("goes for good, from the own account only, and may be asked for again", async () => {
    const stay = [routine({ user_id: B }), routine({ id: OTHER })]; tables.training_routines = [routine(), ...stay];
    for (let n = 0; n < 2; n++) { const res = await ask(routines, `routines?id=${ID.toUpperCase()}&rev=2`); expect(res.headers.get("cache-control")).toBe("no-store"); expect(await expectJson(res, 200)).toEqual({ deleted: true }); }
    expect(tables.training_routines).toEqual(stay);
  });
  it("stays when another phone changed it since", async () => {
    tables.training_routines = [routine({ rev: 3 })]; expect((await expectJson(await ask(routines, `routines?id=${ID}&rev=2`), 409)).error).toBe("stale"); expect(tables.training_routines).toHaveLength(1);
  });
  it.each(["routines", "routines?id=x&rev=1", `routines?id=${ID}`, `routines?id=${ID}&rev=0`, `routines?id=${ID}&rev=1.5`, `routines?id=${ID}&rev=2147483648`])("refuses %s before it reads anything", async (path) => {
    expect((await ask(routines, path)).status).toBe(400); expect(steps).toEqual([]);
  });
});

describe("a private route", () => {
  it("goes with every card that shows it, and the workout stays", async () => {
    const cards = [share({ id: repeatUuid("2"), owner_id: B }), share({ id: repeatUuid("3"), source_id: OTHER }), share({ id: repeatUuid("4"), source_kind: "lift" })], stay = [route({ user_id: B }), route({ workout_id: OTHER })];
    tables = { activity_shares: [share(), share({ id: repeatUuid("5"), revoked_at: "2027-01-01T00:00:00Z" }), ...cards], workout_tracks: [route(), ...stay], health_workouts: [workout()] };
    for (let n = 0; n < 2; n++) expect(await expectJson(await ask(tracks, `tracks?workoutId=${ID.toUpperCase()}`), 200)).toEqual({ deleted: true });
    expect(tables).toEqual({ activity_shares: cards, workout_tracks: stay, health_workouts: [workout()] });
    expect(steps.slice(0, 2)).toEqual(["server delete social.activity_shares", "server delete public.workout_tracks"]);
  });
  it.each([["activity_shares", 1, 1], ["workout_tracks", 0, 1]])("is not called deleted when %s fails", async (table, cards, points) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined); tables = { activity_shares: [share()], workout_tracks: [route()] }; broken = table;
    const res = await ask(tracks, `tracks?workoutId=${ID}`); expect(res.status).toBe(500); expect(await res.text()).not.toContain("secret");
    expect([tables.activity_shares.length, tables.workout_tracks.length]).toEqual([cards, points]);
  });
  it("needs an id, and both need the account that is signed in", async () => {
    expect((await ask(tracks, "tracks?workoutId=")).status).toBe(400);
    for (const [from, path] of [[tracks, `tracks?workoutId=${ID}`], [routines, `routines?id=${ID}&rev=1`]] as const) expect((await ask(from, path, B)).status).toBe(409);
    expect(steps).toEqual([]);
  });
});

describe("the file of a deleted route, imported again", () => {
  const send = () => tracks.POST(jsonReq("https://app.test/api/training/tracks", JSON.stringify(TRACK), { account: A }));
  it("goes back to the workout that stayed", async () => {
    tables = { health_workouts: [workout({ user_id: B, id: OTHER }), workout()], workout_tracks: [] };
    expect(await expectJson(await send(), 200)).toEqual({ summary: trackSummary(TRACK, ID) }); expect(tables.workout_tracks).toEqual([route()]); expect(steps.every((s) => s.startsWith("own "))).toBe(true);
  });
  it.each([["was deleted", { deleted_at: "2027-01-01T00:00:00Z" }], ["has another start now", { start_time: "2020-01-01T00:00:00.000Z" }]])("is refused as before when the workout %s", async (_what, over) => {
    tables = { health_workouts: [workout(over)], workout_tracks: [] }; expect((await expectJson(await send(), 409)).error).toBe("workout_conflict"); expect(tables.workout_tracks).toEqual([]);
  });
  it("looks for no workout after another refusal", async () => {
    conflict = "track_conflict"; tables = { health_workouts: [workout()], workout_tracks: [] }; expect((await expectJson(await send(), 409)).error).toBe("track_conflict"); expect(steps).toEqual([]);
  });
});
