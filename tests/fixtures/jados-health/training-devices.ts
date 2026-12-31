/** Two devices and one account over real IndexedDB + route handlers (`TrainingDb`) for JADOS 05a. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, vi } from "vitest";
import { GET as getWorkouts } from "@/app/api/health/workouts/route";
import { GET as getHistory } from "@/app/api/training/history/route";
import { GET as getPrior } from "@/app/api/training/prior/route";
import {
  DELETE as deleteImportLink, GET as getImportLink, POST as postImportLink,
} from "@/app/api/training/sessions/[id]/import-link/route";
import { GET as getOne } from "@/app/api/training/sessions/[id]/route";
import { POST as postOps } from "@/app/api/training/sessions/[id]/ops/route";
import { GET as getList, POST as postStart } from "@/app/api/training/sessions/route";
import type { AccountHandle } from "@/lib/device/account";
import { closeAllAccountDbs } from "@/lib/sync/idb";
import type { TrainingOp } from "@/lib/training/schema";
import { drainTrainingSessions, localTrainingSessions, recordTrainingOp, startTrainingSession } from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";
import { resetTestAccount } from "@/tests/helpers/account";
const ctx = vi.hoisted(() => ({ userId: "", client: null as unknown }));
vi.mock("@/lib/server/auth", async (original) => ({
  ...await original<typeof import("@/lib/server/auth")>(), requireUser: vi.fn(async () => ({ userId: ctx.userId, client: ctx.client })),
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...await original<typeof import("@/lib/server/ratelimit")>(), enforceRateLimit: vi.fn(async () => undefined),
}));
export const routes = { deleteImportLink, getHistory, getImportLink, getOne, getPrior, getWorkouts, postImportLink, postOps, postStart };
export let db: TrainingDb;
export let h: AccountHandle;
export const net = {
  signal: "online" as "online" | "lost" | "offline",
  requests: [] as string[], sizes: [] as number[], inTransit: null as (() => Promise<void>) | null,
};
const disks = { phone: new IDBFactory(), tablet: new IDBFactory() };
export const opts = () => ({ now: () => new Date(), fetchImpl: network as typeof fetch });
async function network(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const path = String(input);
  if (net.signal === "offline") throw new TypeError("Failed to fetch");
  net.requests.push(`${init?.method ?? "GET"} ${path}`);
  net.sizes.push(Buffer.byteLength(String(init?.body ?? "")));
  const { signal: _abort, ...rest } = init ?? {};
  const req = new Request(`http://app.test${path}`, rest);
  const [, id, sub] = /^\/api\/training\/sessions(?:\/([^/]+)(\/ops|\/import-link)?)?$/.exec(path) ?? [];
  const route = { params: Promise.resolve({ id: id ?? "" }) };
  const res = !id ? await (req.method === "POST" ? postStart(req) : getList(req))
    : sub === "/ops" ? await postOps(req, route)
    : sub === "/import-link" ? await (req.method === "POST" ? postImportLink(req, route)
      : req.method === "DELETE" ? deleteImportLink(req, route) : getImportLink(req, route))
    : await getOne(req, route);
  if (net.signal === "lost") throw new TypeError("Failed to fetch");
  const meanwhile = net.inTransit; net.inTransit = null;
  await meanwhile?.();
  return res;
}
export async function pickUp(device: keyof typeof disks, userId = USER_ID): Promise<void> {
  h = await resetTestAccount(userId); ctx.userId = userId; ctx.client = db.client(userId); globalThis.indexedDB = disks[device];
}
export const clock = (minutes: number) => vi.setSystemTime(at(minutes));
export const begin = () => startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE }, opts());
export const record = (id: string, input: Parameters<typeof recordTrainingOp>[2]) => recordTrainingOp(h, id, input, opts());
export const sync = () => drainTrainingSessions(h, opts());
export const held = () => localTrainingSessions(h, opts());
export async function elsewhere(id: string, ...ops: TrainingOp[]): Promise<void> {
  const res = await postOps(new Request(`http://app.test/api/training/sessions/${id}/ops`, {
    method: "POST", headers: { "content-type": "application/json", "x-smc-account": ctx.userId }, body: JSON.stringify({ ops }),
  }), { params: Promise.resolve({ id }) });
  if (!res.ok) throw new Error(`the server refused the other device: ${res.status}`);
}
export function setUpDevices(): void {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); clock(0); await closeAllAccountDbs(); db = new TrainingDb();
    Object.assign(net, { signal: "online", requests: [], sizes: [], inTransit: null });
    disks.phone = new IDBFactory(); disks.tablet = new IDBFactory();
    await pickUp("phone");
    return () => { vi.useRealTimers(); };
  });
}
