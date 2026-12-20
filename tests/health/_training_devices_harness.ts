import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { dismissTrainingConflict, openLiveTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { begin, clock, db, h, held, net, opts, pickUp, record, sync } from "@/tests/fixtures/jados-health/training-devices";

type RecInput = Parameters<typeof record>[1];
export const spoilLive = () => { db.sessions(USER_ID)[0].sets = [{ from: "another version" }]; };
export const conflictPairs = (e: Awaited<ReturnType<typeof held>>[number]) => e.conflicts.map((c) => [c.op.type, c.code]);
export const openOn = async (device: "phone" | "tablet", userId = USER_ID) => {
  await pickUp(device, userId);
  return openLiveTrainingSession(h, opts());
};
export const syncOn = async (device: "phone" | "tablet") => { await pickUp(device); await sync(); };
export const step = async (id: string, items: (number | RecInput)[]) => {
  for (const item of items) await (typeof item === "number" ? Promise.resolve(clock(item)) : record(id, item));
};
export const sendSync = async (id: string, items: (number | RecInput)[]) => { await step(id, items); await sync(); };
export const expectTop = async (match: object) => expect((await held())[0]).toMatchObject(match);
export const expectNoMoreRequests = async () => {
  const sent = net.requests.length;
  await sync();
  expect(net.requests).toHaveLength(sent);
};
export async function dismissAllConflicts(sessionId: string) {
  for (const c of (await held())[0].conflicts) await dismissTrainingConflict(h, sessionId, c.op.opId);
  expect((await held())[0].sync).toBe("synced");
}
export async function twoDeviceRace(race: {
  setup?: (id: string) => Promise<void>;
  tablet: (id: string) => Promise<void>;
  phone: (id: string) => Promise<void>;
  loseFirstTabletSync?: boolean;
}) {
  const { session } = await begin();
  await race.setup?.(session.id);
  await sync();
  await openOn("tablet");
  net.signal = "offline";
  await race.tablet(session.id);
  net.signal = "online";
  await pickUp("phone");
  await race.phone(session.id);
  await sync();
  await pickUp("tablet");
  if (race.loseFirstTabletSync) { net.signal = "lost"; await sync(); net.signal = "online"; await sync(); }
  await sync();
  return { session, entry: (await held())[0] };
}
export async function editedElsewhere(): Promise<{ id: string; setId: string }> {
  const [{ session: { id } }, setId] = [await begin(), randomUUID()];
  await sendSync(id, [{ type: "set_add", setId, exercise: "Squat" }]);
  await openOn("tablet");
  await sendSync(id, [{ type: "set_update", setId, baseRev: 1, patch: { reps: 5 } }]);
  await pickUp("phone");
  return { id, setId };
}
