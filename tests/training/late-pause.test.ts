/**
 * OPEN, for the lead: a lift left open for a day, paused in hour 25, can't be given the end it really had.
 * `finish` moves the given end up to the last pause, and the session is then too long. The server
 * runs the same state machine (app/api/training/sessions/[id]/ops/route.ts), so a phone that allowed it
 * would hold a finish its account refuses for ever. It needs one change of lib/training/session.ts that is
 * shipped on the server with, or before, the phone. Synthetic data only.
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

it.fails("an end before the last pause is taken, and the pauses after it are cut off with it", () => {
  const { session, rejection } = applyOp(pausedInHour25(), finishAt(HOUR), at(26 * HOUR));
  expect(rejection).toBeNull();
  expect(session).toMatchObject({ status: "finished", endedAt: at(HOUR).toISOString(), pauses: [] });
  expect(activeMs(session!, at(26 * HOUR))).toBe(HOUR * 60_000);
});

it("today it is refused as too long, by the state machine the server runs", () => {
  expect(applyOp(pausedInHour25(), finishAt(HOUR), at(26 * HOUR)).rejection?.code).toBe("too_long");
});
