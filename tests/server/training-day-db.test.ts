import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { trainingDay } from "@/lib/server/training-day";
import { applySessionOps, createSession, getSession } from "@/lib/server/training-sessions";
import { matchDay } from "@/lib/training/next-time";
import type { TrainingOp, TrainingStart } from "@/lib/training/schema";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

it.skipIf(!HAS_BRANCH)("a retried lift appears once on the owner's local day, even across UTC midnight", async () => {
  const { a, b } = await createTestUsers();
  await Promise.all([resetUser(a.userId), resetUser(b.userId)]);
  const start: TrainingStart = {
    id: randomUUID(), kind: "lift", origin: "web", tz: "America/Los_Angeles", startedAt: "2026-12-14T04:00:00Z",
  };
  const setId = randomUUID();
  const ops: TrainingOp[] = [
    { type: "set_add", opId: randomUUID(), at: "2026-12-14T04:01:00Z", setId, exercise: "Row" },
    { type: "set_complete", opId: randomUUID(), at: "2026-12-14T04:03:00Z", setId, baseRev: 1,
      actual: { reps: 8, load: 20, unit: "kg", rpe: 7 } },
    { type: "finish", opId: randomUUID(), at: "2026-12-14T04:30:00Z" },
  ];
  const [now, date] = [new Date("2026-12-14T05:00:00Z"), "2026-12-13"];
  await createSession(a.client, a.userId, start, ops, now);
  const first = await trainingDay(a.client, a.userId, date);
  expect([first.day.status, first.day.computedFrom.targetRev]).toEqual(["needs_profile", null]);
  expect(first.training.sessions).toMatchObject([{ id: start.id, status: "finished", sets: [{ id: setId, reps: 8, done: true }] }]);
  await createSession(a.client, a.userId, start, ops, now);
  expect(await trainingDay(a.client, a.userId, date)).toEqual(first);
  const w = await a.client.from("health_workouts").select("request_id")
    .eq("user_id", a.userId).eq("request_id", `training:${start.id}`);
  expect([w.error, w.data?.length]).toEqual([null, 1]);
  expect((await trainingDay(a.client, a.userId, "2026-12-14")).training.sessions).toEqual([]);
  const other = await trainingDay(b.client, b.userId, date);
  expect(other.training.sessions).toEqual([]);
  const saved = await getSession(a.client, a.userId, start.id);
  expect(matchDay(first, saved, a.userId, date))
    .toMatchObject({ state: "advice", advice: [{ next: { load: 20, unit: "kg", reps: 9 } }] });
  expect([matchDay(first, saved, b.userId, date), matchDay(other, saved, b.userId, date)])
    .toEqual([{ state: "failed" }, { state: "missing" }]);
  await applySessionOps(a.client, a.userId, start.id, [{
    type: "set_update", opId: randomUUID(), at: "2026-12-14T04:40:00Z", setId, baseRev: saved.sets[0].rev, patch: { rpe: 9 },
  }], now);
  const corrected = await trainingDay(a.client, a.userId, date);
  expect(matchDay(corrected, saved, a.userId, date)).toEqual({ state: "changed" });
  expect(matchDay(corrected, await getSession(a.client, a.userId, start.id), a.userId, date))
    .toMatchObject({ state: "advice", advice: [{ next: { load: 20, unit: "kg", reps: 8 } }] });
  expect(await trainingDay(b.client, b.userId, date)).toEqual(other);
});
