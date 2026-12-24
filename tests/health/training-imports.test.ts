/**
 * JADOS 05a: finished training sessions vs watch imports (overlap and explicit links JE-013/014/015).
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { summarizeWorkouts } from "@/lib/health/workouts";
import { linkSessionImport } from "@/lib/server/training-import-links";
import { deleteWorkout, listWorkouts } from "@/lib/server/workouts";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, DAY, liquid, OTHER_USER, refusal, start } from "@/tests/fixtures/jados-health/training";
import { trainingDb } from "./_training_db_harness";
import { detOp, finOp, makeWorkoutRow, pOp, rOp } from "./_training_fixtures";

const t = trainingDb();
const ONCE = { week: [1, 60, 320], liquid: [1, 60, 320] };
const paused = () => t.finish([pOp(1), rOp(121), finOp(at(180))]);

describe("training session imports", () => {
  it("counts overlapping imports once before/after finish, after re-send, shortening, and preserves RPE protein", async () => {
    await t.finish(); t.watch(at(0), at(60)); expect(await t.dayOf()).toEqual(ONCE);
    t.reset(); t.watch(at(0), at(60), { activeKcal: 250 }); await t.finish(); t.watch(at(0), at(60)); t.watch(at(0), at(60));
    expect([t.wk().length, await t.dayOf()]).toEqual([2, ONCE]);
    t.reset(); const id = await t.finish([finOp(at(200))]);
    await t.send(id, [detOp(1, { endedAt: at(65).toISOString() }, at(300))], at(300));
    t.watch(at(3), at(63)); expect(await t.dayOf()).toEqual(ONCE);
    const protein = async (rpe: number) => {
      t.reset(); await t.finish([finOp(at(60), 1, { rpe })]); t.watch(at(0), at(60), { activeKcal: 250 });
      const { exercise, delta } = liquid(await t.workoutsOn(DAY), DAY, 100);
      expect(exercise).toMatchObject({ sessions: 1, minutes: 60, addedKcal: 250 }); return delta?.protein;
    };
    expect([await protein(5), (await protein(9))! > 0]).toEqual([0, true]);
  });
  it("JE-013/014/015: explicit links count once, unlinked/missed count twice, unlink restores both", async () => {
    const [s1, w1] = [await paused(), t.watch(at(121), at(180))];
    const u1 = await t.dayOf();
    expect([u1.week, u1.liquid.slice(0, 2)]).toEqual([[2, 119, 320], [2, 119]]);
    expect(await t.link(s1, w1, randomUUID())).toMatchObject({ status: "applied", linked: { id: w1, minutes: 59 } });
    expect(await t.dayOf()).toEqual({ week: [1, 59, 320], liquid: [1, 59, 320] });
    await t.unlink(s1, w1, randomUUID());
    const a1 = await t.dayOf();
    expect([a1.week, a1.liquid.slice(0, 2)]).toEqual([[2, 119, 320], [2, 119]]);
    t.reset();
    const [s2, w2] = [await t.finish(), t.watch(at(0), at(60), { modality: "hiit" })];
    expect(await t.dayOf()).toEqual({ week: [2, 120, 320], liquid: [2, 120, 320] });
    await t.link(s2, w2, randomUUID()); expect(await t.dayOf()).toEqual(ONCE);
    await t.unlink(s2, w2, randomUUID()); expect(await t.dayOf()).toEqual({ week: [2, 120, 320], liquid: [2, 120, 320] });
    t.reset();
    const [from, to] = [new Date("2027-03-10T02:00:00.000Z"), new Date("2027-03-10T03:00:00.000Z")];
    const [sid, wid] = [await t.finish([finOp(to)], { tz: "UTC", startedAt: from.toISOString() }),
      t.watch(from, to, { tz: "America/New_York" })];
    expect([(await t.dayOf("2027-03-09")).liquid[0], (await t.dayOf("2027-03-10")).liquid[0]]).toEqual([1, 1]);
    await t.link(sid, wid, randomUUID());
    expect([(await t.dayOf("2027-03-09")).liquid[0], (await t.dayOf("2027-03-10")).liquid[0],
      summarizeWorkouts(await listWorkouts(t.mine(), USER_ID, "2027-03-09", "2027-03-10"))])
      .toEqual([1, 0, expect.objectContaining({ sessions: 1, minutes: 60, kcal: 320 })]);
    await t.unlink(sid, wid, randomUUID());
    expect([(await t.dayOf("2027-03-09")).liquid[0], (await t.dayOf("2027-03-10")).liquid[0]]).toEqual([1, 1]);
  });
  it("JE-002: a copy on the other side of midnight counts once, on the synced session's day", async () => {
    const [EVE, NEXT, midnight] = ["2027-03-10", "2027-03-11", Date.parse("2027-03-11T05:00:00.000Z")]; // New York
    const quickLog = (from: number, to: number, over: Record<string, unknown> = {}) => expect(t.db.insert("health_workouts", USER_ID, {
      user_id: USER_ID, modality: "strength", start_time: at(from, midnight).toISOString(), end_time: at(to, midnight).toISOString(),
      tz: "America/New_York", ...over })).toBeNull();
    const synced = (from: number, to: number, over = {}) => t.watch(at(from, midnight), at(to, midnight), over);
    const days = async () => [(await t.dayOf(EVE)).week, (await t.dayOf(NEXT)).week];
    const both = async () => listWorkouts(t.mine(), USER_ID, EVE, NEXT);

    synced(1, 46); quickLog(-14, 46);
    expect([await days(), (await t.dayOf(EVE)).liquid]).toEqual([[[0, 0, null], [1, 45, 320]], [0, 0, 0]]);
    expect([(await both()).map((w) => w.source), summarizeWorkouts(await both()).sessions]).toEqual([["apple_healthkit", "manual"], 1]); // Inside one range both rows stay.
    // The same for an account that has linked another session.
    await t.link(await t.finish([finOp(at(-240, midnight))], { startedAt: at(-300, midnight).toISOString() }, at(-200, midnight)),
      synced(-300, -240, { vendorId: "LINKED" }), randomUUID());
    expect(await days()).toEqual([[1, 60, 320], [1, 45, 320]]);
    t.reset(); synced(-15, 30); quickLog(1, 31);
    expect(await days()).toEqual([[1, 45, 320], [0, 0, null]]);

    // The synced halves of one hand log share its energy and keep its effort.
    t.reset(); synced(1, 25, { vendorId: "A", activeKcal: null }); synced(25, 49, { vendorId: "B", activeKcal: null });
    quickLog(-10, 50, { rpe: 9, active_kcal: 400 });
    expect([await days(), (await t.workoutsOn(NEXT)).map((w) => w.rpe)]).toEqual([[[0, 0, null], [2, 48, 400]], [9, 9]]);
    for (const from of [-65, 1]) { // A half on each side of midnight, and a hand log that began before or after it.
      t.reset(); synced(-20, 24, { vendorId: "A", activeKcal: null }); synced(24, 68, { vendorId: "B", activeKcal: null });
      quickLog(from, 68, { rpe: 9, active_kcal: 400 });
      expect([await days(), (await t.workoutsOn(EVE))[0].rpe, (await t.workoutsOn(NEXT))[0].rpe]).toEqual([[[1, 44, 200], [1, 44, 200]], 9, 9]);
    }

    // A finished session follows the same rule, until the person says it is another session.
    t.reset(); const wid = synced(1, 46);
    const sid = await t.finish([finOp(at(46, midnight))], { startedAt: at(-1, midnight).toISOString() }, at(60, midnight));
    expect(await days()).toEqual([[0, 0, null], [1, 45, 320]]);
    await t.unlink(sid, wid, randomUUID());
    expect(await days()).toEqual([[1, 47, null], [1, 45, 320]]);

    // Two sessions that only touch, and rows of two zones, stay two.
    t.reset(); synced(1, 46); quickLog(-59, 1);
    expect(await days()).toEqual([[1, 60, null], [1, 45, 320]]);
    t.reset(); synced(1, 46); quickLog(-14, 46, { tz: "America/Toronto" });
    expect(await days()).toEqual([[1, 60, null], [1, 45, 320]]);
    expect(summarizeWorkouts(await both()).sessions).toBe(1); // A range that holds both counts them once, and moves nothing to another day.
  });
  it.each([
    ["Asia/Kolkata", "Asia/Calcutta", "2027-03-10T18:30:00.000Z", true], ["America/Buenos_Aires", "America/Argentina/Buenos_Aires", "2027-03-11T03:00:00.000Z", true],
    ["Asia/Kolkata", "Asia/Colombo", "2027-03-10T18:30:00.000Z", false], // The same clock, but two zones (JE-015).
  ])("a copy across midnight counts once when %s and %s name one zone", async (phone, browser, midnight, one) => {
    const from = (minutes: number) => at(minutes, Date.parse(midnight));
    for (const [synced, hand] of [[phone, browser], [browser, phone]]) {
      t.reset(); t.watch(from(1), from(46), { tz: synced });
      expect(t.db.insert("health_workouts", USER_ID, { user_id: USER_ID, modality: "strength", tz: hand, start_time: from(-14).toISOString(), end_time: from(46).toISOString() })).toBeNull();
      expect([(await t.dayOf("2027-03-10")).week, (await t.dayOf("2027-03-11")).week]).toEqual([one ? [0, 0, null] : [1, 60, null], [1, 45, 320]]);
    }
  });
  it("preserves explicit link/unlink across re-import and enforces account, state, 1:1, and idempotency rules", async () => {
    const [s1, w1] = [await t.finish(), t.watch(at(0), at(60), { modality: "hiit", activeKcal: 260 })];
    await t.link(s1, w1, randomUUID()); t.watch(at(0), at(65), { modality: "hiit", activeKcal: 340 });
    expect(await t.dayOf()).toEqual({ week: [1, 65, 340], liquid: [1, 65, 340] });
    t.reset();
    const [s2, w2] = [await t.finish(), t.watch(at(0), at(60), { modality: "strength", activeKcal: 320 })];
    expect(await t.dayOf()).toEqual(ONCE);
    await t.unlink(s2, w2, randomUUID()); t.watch(at(0), at(60), { modality: "strength", activeKcal: 350 });
    expect([(await t.dayOf()).week[0], (await t.dayOf()).liquid[0]]).toEqual([2, 2]);
    t.reset();
    const live = start(); await t.create(live);
    const [importA, importB] = [t.watch(at(0), at(60), { vendorId: "WK-A" }), t.watch(at(70), at(120), { vendorId: "WK-B" })];
    const otherImport = t.db.importWorkout(OTHER_USER, {
      vendorId: "WK-OTHER", modality: "strength", activeKcal: 200, start: at(0).toISOString(), end: at(60).toISOString(),
    });
    expect(await refusal(t.link(live.id, importA, randomUUID()))).toEqual([409, "session_not_finished"]);
    await t.send(live.id, [finOp(at(60))], at(60));
    const manualId = t.wk().find((r) => r.source_id === null)?.id as string;
    const req1 = randomUUID();
    expect([await refusal(t.link(live.id, manualId, randomUUID())), await refusal(t.link(live.id, otherImport, randomUUID())),
      await refusal(linkSessionImport(t.db.client(OTHER_USER), OTHER_USER, live.id, importA, randomUUID())),
      await t.link(live.id, importA, req1), await t.link(live.id, importA, req1),
      await refusal(t.link(live.id, importB, req1))]).toEqual([
      [422, "not_an_import"], [404, "workout_not_found"], [404, "session_not_found"],
      expect.objectContaining({ status: "applied", linked: expect.objectContaining({ id: importA }) }),
      expect.objectContaining({ status: "replayed", linked: expect.objectContaining({ id: importA }) }),
      [409, "idempotency_conflict"]]);
    const second = await t.finish([finOp(at(120))], { startedAt: at(70).toISOString() });
    expect([await refusal(t.link(second, importA, randomUUID())), await refusal(t.link(live.id, importB, randomUUID()))])
      .toEqual([[409, "import_already_linked"], [409, "session_already_linked"]]);
    await t.unlink(live.id, importA, randomUUID());
    expect(await t.link(live.id, importA, req1)).toMatchObject({ status: "replayed", linked: null });
  });
  describe("one Apple Health workout stored under two sources", () => {
    const [JAN, FEB, MAR] = ["2027-01-01T00:00:00Z", "2027-02-01T00:00:00Z", "2027-03-01T00:00:00Z"];
    const send = (source_id: string, created_at: string, over: Record<string, unknown> = {}) => {
      expect(t.db.insert("health_workouts", USER_ID, { user_id: USER_ID, source_id, vendor_workout_id: "FIXTURE-WK-05A", modality: "strength",
        start_time: at(0).toISOString(), end_time: at(60).toISOString(), tz: "America/New_York", active_kcal: 320, created_at,
        health_sources: { kind: "apple_healthkit" }, ...over })).toBeNull();
      return t.db.tables.health_workouts.at(-1)!.id as string;
    };
    const shown = async () => (await t.workoutsOn()).map((w) => w.id);

    it("counts once: the first stored row, whichever came first in the list, with the energy it misses", async () => {
      for (const flip of [false, true]) {
        t.reset();
        const add = [() => send("old", JAN, { active_kcal: null }), () => send("new", FEB)];
        const ids = flip ? [add[1](), add[0]()].reverse() : [add[0](), add[1]()];
        expect([await shown(), await t.dayOf()]).toEqual([[ids[0]], ONCE]);
      }
      send("new", FEB, { vendor_workout_id: "ANOTHER" }); // The same times under another id are another workout.
      expect((await shown()).length).toBe(2);
    });
    it("keeps the row with the person's effort, and removes every copy with it", async () => {
      send("old", JAN); const rated = send("new", FEB, { rpe: 8 });
      expect((await t.workoutsOn()).map((w) => [w.id, w.rpe])).toEqual([[rated, 8]]);
      expect(await refusal(deleteWorkout(t.mine(), USER_ID, rated, 7))).toEqual([409, "stale"]);
      expect(t.wk().length).toBe(2);
      t.db.writesLeft = 1; // The connection breaks half way: the same row is still the one listed.
      await expect(deleteWorkout(t.mine(), USER_ID, rated, 1)).rejects.toThrow();
      expect(await shown()).toEqual([rated]);
      t.db.writesLeft = Infinity; await deleteWorkout(t.mine(), USER_ID, rated, 1);
      expect(await shown()).toEqual([]);
      // The stand-in keeps accounts apart itself, so read the requests: each one names the account.
      const asked: URL[] = [];
      await deleteWorkout(createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
        asked.push(new URL(String(url)));
        return Response.json(init?.method === "PATCH" ? [{ id: "w" }] : { id: "w", rev: 1, vendor_workout_id: "V" });
      } } }), USER_ID, "w", 1);
      expect(asked.map((u) => u.searchParams.get("user_id"))).toEqual([1, 2, 3].map(() => `eq.${USER_ID}`));
    });
    it("takes a link to any copy as a link to the workout", async () => {
      for (const pick of [0, 1, 2]) {
        t.reset(); const sid = await t.finish(), ids = [send("old", JAN), send("new", FEB), send("newest", MAR)];
        await t.link(sid, ids[pick], randomUUID());
        expect([await shown(), await t.dayOf()]).toEqual([[ids[0]], ONCE]);
        await t.unlink(sid, ids[pick], randomUUID());
        expect((await t.dayOf()).week[0]).toBe(2);
      }
      t.reset(); const over = { start_time: at(2880).toISOString(), end_time: at(2940).toISOString() }; // Two days after its session.
      const sid = await t.finish([finOp(at(60), 1, { rpe: 9 })]); send("old", JAN, over);
      await t.link(sid, send("new", FEB, over), randomUUID());
      expect((await t.workoutsOn("2027-03-12")).map((w) => w.rpe)).toEqual([9]);
    });
    it("is offered once for a link, and to no other session once a copy is linked", async () => {
      const [one, two] = [await t.finish(), await t.finish([finOp(at(240))], { startedAt: at(180).toISOString() })];
      const ids = [send("old", JAN), send("new", FEB)];
      expect((await t.linkView(one)).candidates.length).toBe(1);
      for (const id of ids) {
        await t.link(one, id, randomUUID());
        expect([(await t.linkView(one)).linked?.id, (await t.linkView(one)).candidates, (await t.linkView(two)).candidates]).toEqual([id, [], []]);
        await t.unlink(one, id, randomUUID());
      }
    });
  });
  it("carries RPE/kcal fallback, restores manual on delete, and filters candidates within ±1 day", async () => {
    const sid = await t.finish([finOp(at(60), 1, { rpe: 9, activeKcal: 410 })]);
    const wid = t.watch(at(121), at(180), { modality: "strength", activeKcal: null });
    await t.link(sid, wid, randomUUID());
    const [w] = await t.workoutsOn(DAY);
    expect([w.id, w.rpe, w.activeKcal]).toEqual([wid, 9, 410]);
    await deleteWorkout(t.mine(), USER_ID, wid, w.rev);
    const after = await t.workoutsOn(DAY);
    expect([after.length, after[0].source]).toEqual([1, "manual"]);
    t.reset();
    const [s1, s2] = [await t.finish(), await t.finish([finOp(at(120))], { startedAt: at(70).toISOString() })];
    const [nearB, nearA] = [t.watch(at(-1200), at(-1140), { vendorId: "B" }), t.watch(at(1200), at(1260), { vendorId: "A" })];
    const taken = t.watch(at(70), at(120), { vendorId: "T" });
    t.watch(at(-1800), at(-1740), { vendorId: "OLD" }); t.watch(at(1800), at(1860), { vendorId: "NEW" });
    t.db.importWorkout(OTHER_USER, { vendorId: "O", modality: "strength", activeKcal: 200,
      start: at(0).toISOString(), end: at(60).toISOString() });
    await t.link(s2, taken, randomUUID());
    const view = await t.linkView(s1);
    expect([view.linked, view.candidates.map((c) => c.id).sort()]).toEqual([null, [nearB, nearA].sort()]);
  });
  const rec = (source: string, activeKcal: number | null, from = 0, to = 60) =>
    makeWorkoutRow({ id: `${source}-${from}`, source, activeKcal, start: at(from).toISOString(), end: at(to).toISOString() });
  it.each([[320, 400, 320], [320, null, 320], [null, 400, 400]])(
    "synced %s, hand log %s: Liquid and week both say %s", (synced, hand, expected) => {
      const both = [rec("manual", hand), rec("apple_healthkit", synced)];
      expect([liquid(both).exercise.addedKcal, summarizeWorkouts(both).kcal]).toEqual([expected, expected]);
    });
  it("prices an unknown pair once and shares hand energy across split synced halves", () => {
    const once = liquid([rec("manual", null)]).exercise;
    expect(liquid([rec("manual", null), rec("apple_healthkit", null)]).exercise)
      .toMatchObject({ sessions: 1, minutes: 60, addedKcal: once.addedKcal });
    expect(once.addedKcal).toBeGreaterThan(0);
    const all = [rec("manual", 400), rec("apple_healthkit", null, 0, 30), rec("apple_healthkit", null, 30, 60)];
    expect([summarizeWorkouts(all), liquid(all).exercise]).toEqual([
      expect.objectContaining({ sessions: 2, minutes: 60, kcal: 400 }),
      expect.objectContaining({ sessions: 2, minutes: 60, addedKcal: 400 })]);
  });
});
