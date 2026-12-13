/**
 * A lift left open for a day and paused in hour 25 can be given the end it really had. The phone and the
 * server run the same state machine (app/api/training/sessions/[id]/ops/route.ts), so both take it.
 * Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { trainingOpSchema } from "@/lib/training/schema";
import { activeMs, applyOp, applyOps, startSession } from "@/lib/training/session";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";

const HOUR = 60;
function pausedInHour25() {
  const start = startSession({ id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, at(0));
  const pause = trainingOpSchema.parse({ opId: randomUUID(), at: at(25 * HOUR).toISOString(), type: "pause" });
  return applyOps(start, [pause], at(25 * HOUR)).session;
}
const finishAt = (minutes: number) =>
  trainingOpSchema.parse({ opId: randomUUID(), at: at(minutes).toISOString(), type: "finish" });

it("an end before the last pause is taken, and the pauses after it are cut off with it", () => {
  const { session, rejection } = applyOp(pausedInHour25(), finishAt(HOUR), at(26 * HOUR));
  expect(rejection).toBeNull();
  expect(session).toMatchObject({ status: "finished", endedAt: at(HOUR).toISOString(), pauses: [] });
  expect(activeMs(session!, at(26 * HOUR))).toBe(HOUR * 60_000);
});

it("an end that is itself past the limit is still refused as too long", () => {
  expect(applyOp(pausedInHour25(), finishAt(25 * HOUR), at(26 * HOUR)).rejection?.code).toBe("too_long");
});

it("a pause that reaches over the end given is cut at that end", () => {
  const ops = [[30, "pause"], [90, "resume"], [25 * HOUR + 30, "pause"]].map(([minutes, type]) =>
    trainingOpSchema.parse({ opId: randomUUID(), at: at(minutes as number).toISOString(), type }));
  const start = startSession({ id: randomUUID(), kind: "lift", origin: "web", tz: ZONE, startedAt: at(0).toISOString() }, at(0));
  const open = applyOps(start, ops, at(25 * HOUR + 30)).session;
  const { session, rejection } = applyOp(open, finishAt(HOUR), at(26 * HOUR));
  expect(rejection).toBeNull();
  expect(session!.pauses).toEqual([expect.objectContaining({ endedAt: at(HOUR).toISOString() })]);
  expect(activeMs(session!, at(26 * HOUR))).toBe(30 * 60_000);
});
