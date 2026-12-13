/**
 * Two devices and one account for the JADOS 05a client tests. The phone half
 * (lib/training/sessions-client.ts) runs on a real per-device IndexedDB and talks to the real route
 * handlers; only sign-in, the rate limiter (both mocked here) and Postgres (`TrainingDb`) are replaced.
 * Call `setUpDevices()` once per file. `h` and `db` are the device in hand and the server's tables.
 */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, vi } from "vitest";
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
import {
  drainTrainingSessions, localTrainingSessions, recordTrainingOp, startTrainingSession,
} from "@/lib/training/sessions-client";
import { USER_ID } from "@/tests/fixtures/jados-health";
import { at, ZONE } from "@/tests/fixtures/jados-health/training";
import { TrainingDb } from "@/tests/fixtures/jados-health/training-db";
import { resetTestAccount } from "@/tests/helpers/account";

const ctx = vi.hoisted(() => ({ userId: "", client: null as unknown }));
vi.mock("@/lib/server/auth", async (original) => ({
  ...await original<typeof import("@/lib/server/auth")>(),
  requireUser: vi.fn(async () => ({ userId: ctx.userId, client: ctx.client })),
}));
vi.mock("@/lib/server/ratelimit", async (original) => ({
  ...await original<typeof import("@/lib/server/ratelimit")>(), enforceRateLimit: vi.fn(async () => undefined),
}));

/** The real handlers. Take them from here: a test that imports them itself can load them before the mocks above. */
export const routes = { deleteImportLink, getImportLink, getOne, getPrior, postImportLink, postOps, postStart };
export let db: TrainingDb;
export let h: AccountHandle;
export const net = {
  /** `online`: requests arrive. `lost`: they arrive but the answer does not. `offline`: neither. */
  signal: "online" as "online" | "lost" | "offline",
  requests: [] as string[],
  /** The body size of each request, in bytes. */
  sizes: [] as number[],
  /** Runs once, when the next answer is on its way back to the device. */
  inTransit: null as (() => Promise<void>) | null,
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
  const meanwhile = net.inTransit;
  net.inTransit = null;
  await meanwhile?.();
  return res;
}

/** The person picks up a device. Its storage is as it was left, also when the app had been killed. */
export async function pickUp(device: keyof typeof disks, userId = USER_ID): Promise<void> {
  h = await resetTestAccount(userId);
  ctx.userId = userId;
  ctx.client = db.client(userId);
  globalThis.indexedDB = disks[device];
}
export const clock = (minutes: number) => vi.setSystemTime(at(minutes));
export const begin = () => startTrainingSession(h, { kind: "lift", origin: "web", tz: ZONE }, opts());
export const record = (id: string, input: Parameters<typeof recordTrainingOp>[2]) => recordTrainingOp(h, id, input, opts());
export const sync = () => drainTrainingSessions(h, opts());
export const held = () => localTrainingSessions(h, opts());

/** Another device changes the session on the server, while this one stays in hand with its screen open. */
export async function elsewhere(id: string, ...ops: TrainingOp[]): Promise<void> {
  const res = await postOps(new Request(`http://app.test/api/training/sessions/${id}/ops`, { method: "POST",
    headers: { "content-type": "application/json", "x-smc-account": ctx.userId }, body: JSON.stringify({ ops }) }),
  { params: Promise.resolve({ id }) });
  if (!res.ok) throw new Error(`the server refused the other device: ${res.status}`);
}

export function setUpDevices(): void {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock(0);
    await closeAllAccountDbs();
    db = new TrainingDb();
    Object.assign(net, { signal: "online", requests: [], sizes: [], inTransit: null });
    disks.phone = new IDBFactory();
    disks.tablet = new IDBFactory();
    await pickUp("phone");
    return () => { vi.useRealTimers(); };
  });
}
