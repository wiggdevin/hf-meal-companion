/** What "Your week" reads about workouts, over the real routes and a phone that holds its own sessions. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { begin, clock, db, h, held, net, pickUp, record, setUpDevices, sync } from "@/tests/fixtures/jados-health/training-devices"; // First: it signs the routes in.
import { GET } from "@/app/api/health/workouts/route";
import { AccountChanged } from "@/lib/device/account";
import { fetchWorkouts } from "@/lib/health/workouts-client";
import { linkSessionImport } from "@/lib/server/training-import-links";
import { readWorkoutWindow } from "@/lib/trends/sources";
import { OTHER_USER, at, DAY } from "@/tests/fixtures/jados-health/training";
import { USER_ID } from "@/tests/fixtures/jados-health";

const FROM = "2027-02-11";
const server = vi.fn((input: RequestInfo | URL) => GET(new Request(`http://app.test${String(input)}`)));
const read = (fetchImpl: unknown = server) => readWorkoutWindow(h, FROM, DAY, { fetchImpl: fetchImpl as typeof fetch });
const answer = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
/** A lift of an hour with a break of 15 minutes, finished on this phone and not sent yet. */
async function lift(title: string | null = "Upper body"): Promise<string> {
  clock(0); const { session: { id } } = await begin();
  clock(20); await record(id, { type: "pause" }); clock(35); await record(id, { type: "resume" });
  clock(60); await record(id, { type: "finish", ...(title ? { baseRev: 1, details: { title } } : {}) }); return id;
}
const watch = (from: number, to: number, modality = "strength", vendorId = "WATCH") =>
  db.importWorkout(USER_ID, { vendorId, modality, start: at(from).toISOString(), end: at(to).toISOString(), activeKcal: 300 });
const UPPER = { date: DAY, name: "Upper body", minutes: 45 };

setUpDevices();
afterEach(() => vi.unstubAllGlobals());
describe("workouts of Your week", () => {
  it("counts a session from Train once, before and after it is sent, without its breaks", async () => {
    await lift(); expect(db.workouts(USER_ID)).toEqual([]);
    expect(await read()).toEqual({ status: "ok", workouts: [UPPER] });
    await sync(); expect(db.workouts(USER_ID)).toHaveLength(1);
    expect(await read()).toEqual({ status: "ok", workouts: [UPPER] });
  });

  it("knows a sent session by its id while a correction still waits on the phone, whatever its time says", async () => {
    const id = await lift(); await sync();
    Object.assign(db.workouts(USER_ID)[0], { start_time: at(-300).toISOString(), end_time: at(-255).toISOString() }); // Moved in Body: no overlap is left.
    clock(70); await record(id, { type: "details", baseRev: 2, patch: { rpe: 7 } });
    expect(await read()).toEqual({ status: "ok", workouts: [UPPER] });
  });

  it("counts a watch's copy of a session once, waiting, sent or linked by hand, and other workouts for themselves", async () => {
    watch(2, 62); const id = await lift();
    const once = { status: "ok", workouts: [{ date: DAY, name: "Upper body", minutes: 60 }] };
    expect(await read()).toEqual(once);
    await sync(); expect(await read()).toEqual(once);
    const other = watch(90, 120, "endurance", "WATCH-2");
    expect(await read()).toEqual({ status: "ok", workouts: [...once.workouts, { date: DAY, name: "Cardio", minutes: 30 }] });
    db.tables.health_workouts = db.tables.health_workouts.filter((w) => w.vendor_workout_id !== "WATCH");
    await linkSessionImport(db.client(USER_ID), USER_ID, id, other, "11111111-1111-4111-8111-111111111111");
    expect(await read()).toEqual({ status: "ok", workouts: [{ date: DAY, name: "Cardio", minutes: 30 }] });
  });

  it("carries the distance of a workout that has one", async () => {
    watch(90, 120, "endurance"); Object.assign(db.workouts(USER_ID)[0], { distance_m: "5000.00" }); watch(150, 170, "recovery", "WATCH-2");
    expect(await read()).toEqual({ status: "ok", workouts: [{ date: DAY, name: "Cardio", minutes: 30, metres: 5000 }, { date: DAY, name: "Mobility", minutes: 20 }] });
  });

  it("leaves out a session that is still running, one that was removed in Body, and one outside the days", async () => {
    clock(0); const { session: { id } } = await begin(); clock(30); expect(await read()).toEqual({ status: "ok", workouts: [] });
    await record(id, { type: "finish" }); expect((await readWorkoutWindow(h, FROM, "2027-03-09", { fetchImpl: server as typeof fetch }))).toEqual({ status: "ok", workouts: [] });
    await sync(); db.workouts(USER_ID)[0].deleted_at = at(40).toISOString();
    expect(await read()).toEqual({ status: "ok", workouts: [] });
  });

  it("counts a session once when the answer to sending it was lost", async () => {
    await lift(); net.signal = "lost"; await sync();
    expect([(await held())[0].sync, db.workouts(USER_ID).length, await read()]).toEqual(["pending", 1, { status: "ok", workouts: [UPPER] }]);
  });

  it("leaves a workout that was removed in Body out while a correction of its session waits on the phone", async () => {
    const id = await lift(); await sync(); db.workouts(USER_ID)[0].deleted_at = at(65).toISOString();
    clock(70); await record(id, { type: "details", baseRev: 2, patch: { rpe: 7 } });
    expect(await read()).toEqual({ status: "ok", workouts: [] });
  });

  it("answers off or unavailable, never an empty list, and leaves the stored week of Body alone", async () => {
    const kept = new Map<string, string>(); await lift();
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } });
    await fetchWorkouts(h, "2027-03-04", DAY, { fetchImpl: answer({ workouts: [] }) as typeof fetch });
    expect(await read(answer({ error: "unavailable" }, 503))).toEqual({ status: "off" });
    expect(await read(answer({ error: "boom" }, 500))).toEqual({ status: "unavailable" });
    const offline = async () => { throw new TypeError("offline"); };
    expect(await read(offline)).toEqual({ status: "unavailable" });
    await read();
    expect(await fetchWorkouts(h, "2027-03-04", DAY, { fetchImpl: offline as typeof fetch })).toMatchObject({ value: [], offline: true });
  });

  it("refuses an answer that arrives after another account signed in", async () => {
    await lift();
    await expect(read(async (url: string) => { const res = await server(url); await pickUp("phone", OTHER_USER); return res; })).rejects.toBeInstanceOf(AccountChanged);
  });
});
