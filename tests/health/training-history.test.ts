/** The history and the records of one exercise and of runs, as the account's own server reads them. Synthetic data only. */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { sessionRecord, trainingHistory } from "@/lib/server/training-history";
import { finishedWork } from "@/lib/server/training-sessions";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, OTHER_USER, refusal } from "@/tests/fixtures/jados-health/training";
import type { DbRow } from "@/tests/fixtures/jados-health/training-db";
import { quietErrors, trainingDb } from "./_training_db_harness";
import { detOp, finOp, setAdd, setDone } from "./_training_fixtures";

const t = trainingDb(), DAY = 24 * 60, KG = { weight: "kg", distance: "km" } as const;
type Done = { load: number; reps: number; unit?: "kg" | "lb" };
const lift = (day: number, sets: Record<string, Done>) => {
  const from = day * DAY, all = Object.entries(sets).map(([name, done]) => ({ id: randomUUID(), name, done }));
  return t.finish([...all.flatMap(({ id, name, done }) => [setAdd(id, name, at(from + 1)), setDone(id, 1, at(from + 2), { unit: "kg", ...done })]), finOp(at(from + 45))],
    { startedAt: at(from).toISOString() }, at(from + 46));
};
const run = (day: number, metres: number, minutes: number, kind: "run" | "ride" = "run") =>
  t.finish([detOp(1, { distanceM: metres }, at(day * DAY + 1)), finOp(at(day * DAY + minutes))], { kind, startedAt: at(day * DAY).toISOString() }, at(day * DAY + minutes));
const history = (exercise: string | null, user = USER_ID) => trainingHistory(t.db.client(user), user, exercise, KG);
const record = (id: string) => sessionRecord(t.mine(), USER_ID, id, KG);

it("finds an exercise under any case and spacing, on every device, and never in another account", async () => {
  await lift(0, { Squat: { load: 220.5, reps: 5, unit: "lb" }, Bench: { load: 60, reps: 5 } }); await lift(7, { " SQUAT": { load: 90, reps: 8 } });
  const { records, days, weeks } = await history("squat");
  expect(records.map((r) => r.title)).toEqual(["100 kg, 5 reps", "About 117 kg, from 100 kg, 5 reps"]);
  expect([days.map((d) => d.meta), weeks?.points]).toEqual([["90 kg, 8 reps", "100 kg, 5 reps"], [100, 90]]);
  expect(await history("Squat", OTHER_USER)).toMatchObject({ records: [], weeks: null, days: [], about: "Nothing here yet. What you finish on Train shows once it is saved to your account." });
});
it("reads page by page, back past what the list of Train holds, and says since when", async () => {
  await lift(0, { Squat: { load: 60, reps: 5 } }); const [first] = t.sess();
  const older = Array.from({ length: 230 }, (_, i): DbRow => ({ ...first, id: randomUUID(), started_at: at(-(i + 1) * DAY).toISOString(), ended_at: at(-(i + 1) * DAY + 45).toISOString() }));
  older[229].sets = (first.sets as DbRow[]).map((s) => ({ ...s, load: 140 })); t.db.tables.training_sessions = [first, ...older];
  const { records, days, about } = await history("Squat");
  expect([days.length, new Set(days.map((d) => d.id)).size, about]).toEqual([231, 231, "231 lifts on Train since Jul 23, 2026, saved to your account."]);
  expect(records[0]).toEqual({ title: "140 kg, 5 reps", meta: "Heaviest set, Jul 23, 2026" });
});
it("quotes the names it asks for, and asks for the finished sessions of one account only", async () => {
  const asked: URLSearchParams[] = [], client = createClient("http://db.test", "fixture-key", { auth: { persistSession: false },
    global: { fetch: async (input) => { asked.unshift(new URL(String(input)).searchParams); return Response.json([]); } } });
  await finishedWork(client, USER_ID, ['Press, "wide"', "Row"], "2027-03-10T18:00:00.000Z");
  expect(Object.fromEntries(asked[0])).toMatchObject({ user_id: `eq.${USER_ID}`, status: "eq.finished", exercise_keys: String.raw`ov.{"press, \"wide\"","row"}`,
    started_at: "lt.2027-03-10T18:00:00.000Z", order: "started_at.desc,id.asc", offset: "0", limit: "200" });
});
it("says that a session could not be read, and goes on without it", async () => {
  quietErrors(); await lift(0, { Squat: { load: 60, reps: 5 } }); await lift(1, { Squat: { load: 70, reps: 5 } }); t.sess()[1].sets = [{ from: "another version" }];
  expect(await history("Squat")).toMatchObject({ about: "1 lift on Train since Mar 10, 2027, saved to your account. 1 more can't be read and isn't counted.", days: [{ meta: "60 kg, 5 reps" }] });
});
it("names the record of a session only against the sessions before it", async () => {
  const first = await lift(0, { Squat: { load: 100, reps: 5 }, Bench: { load: 60, reps: 5 } });
  const second = await lift(7, { squat: { load: 105, reps: 5 }, Bench: { load: 62.5, reps: 5 }, Row: { load: 50, reps: 5 } });
  const third = await lift(14, { Squat: { load: 105, reps: 5 } });
  expect([await record(first), await record(second), await record(third)]).toEqual([null, "New record: squat. 105 kg, 5 reps. Your heaviest set since Mar 10, 2027. And 1 more.", null]);
  expect(await refusal(sessionRecord(t.db.client(OTHER_USER), OTHER_USER, second, KG))).toEqual([404, "session_not_found"]);
});
it("keeps the runs for themselves: a ride and a lift are none, and hold no record of a run", async () => {
  await run(0, 5000, 25); await run(1, 40_000, 90, "ride"); await lift(2, { Squat: { load: 100, reps: 5 } });
  const ride = await run(3, 60_000, 120, "ride"), longer = await run(4, 8000, 44);
  const { records, days } = await history(null);
  expect([records.map((r) => r.title), days.map((d) => d.meta)]).toEqual([["8 km", "5:00 per km, over 5 km"], ["8 km, 44 min, 5:30 per km", "5 km, 25 min, 5:00 per km"]]);
  expect([await record(ride), await record(longer)]).toEqual([null, "New record: 8 km. Your longest run since Mar 10, 2027."]);
});
