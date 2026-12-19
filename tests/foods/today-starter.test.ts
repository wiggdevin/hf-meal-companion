/** W13 (D14): Today auto-seed runs only on server `{ world: "closed", starterSeed: true }`. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocked = vi.hoisted(() => ({ fetch: vi.fn(), seed: vi.fn(async () => true), saveStoreFor: vi.fn(),
  mark: vi.fn(async () => undefined), drain: vi.fn(async () => "opened") }));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => ({ userId: "account-a", epoch: 1 }), accountJson: async (_h: unknown, r: Response) => r.json(),
  accountFetch: (_h: unknown, u: string, init?: RequestInit) => mocked.fetch(u, init),
  assertCurrent: () => undefined, currentAccountOrNull: () => ({ userId: "account-a", epoch: 1 }),
}));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: async () => ({ profile: {}, rev: 1 }) }));
vi.mock("@/lib/profile/instances-client", () => ({ fetchProfileInstances: async () => ({ instances: [] }) }));
vi.mock("@/lib/rule-review-client", () => ({ loadRuleReview: async () => ({ required: false }) }));
vi.mock("@/lib/store", () => ({ loadStore: () => ({ settings: {} }), saveStoreFor: mocked.saveStoreFor }));
vi.mock("@/lib/foods/starter-seed", () => ({ seedZeroFoodAccount: mocked.seed }));
vi.mock("@/lib/foods/world-open-client", () => ({
  markWorldOpenPending: () => mocked.mark(), drainWorldOpenPending: () => mocked.drain(),
}));
import { refreshStarterGate } from "@/lib/foods/today-starter";

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const ws = (world: string, openDefaultPending: boolean, starterSeed: boolean) => ok({ world, openDefaultPending, starterSeed });
const serve = (world: () => Promise<Response>, access = false) => mocked.fetch.mockImplementation((url: string) => {
  if (url === "/api/recipes/access") return ok({ enabled: access });
  if (url === "/api/foods/world") return world();
  throw new Error(`unexpected fetch ${url}`);
});

beforeEach(() => {
  mocked.fetch.mockReset(); mocked.seed.mockClear(); mocked.mark.mockClear(); mocked.drain.mockClear();
  serve(() => ws("closed", false, true));
});

describe("refreshStarterGate", () => {
  it.each([
    ["legacy CLOSED", () => ws("closed", false, true), false, 1],
    ["explicit CLOSED", () => ws("closed", false, true), false, 1],
    ["OPEN account", () => ws("open", false, false), false, 0],
    ["closed not onboarded", () => ws("closed", false, false), false, 0],
    ["existing foods", () => ws("closed", false, true), true, 0],
    ["rejected read", () => Promise.reject(new Error("offline")), false, 0],
    ["503 response", () => Promise.resolve(new Response("{}", { status: 503 })), false, 0],
    ["200 missing world", () => ok({}), false, 0],
    ["200 closed missing starterSeed", () => ok({ world: "closed" }), false, 0],
    ["200 closed non-boolean starterSeed", () => ok({ world: "closed", starterSeed: "true" }), false, 0],
    ["unreadable JSON", () => Promise.resolve(new Response("not json", { status: 200 })), false, 0],
  ])("%s -> seed called %d times", async (_l, world, access, seeds) => {
    serve(world, access); expect(await refreshStarterGate()).toBe("ready");
    expect(mocked.seed).toHaveBeenCalledTimes(seeds); expect(mocked.mark).not.toHaveBeenCalled();
  });

  it("pending open default on device B never seeds and takes over; failed mark never throws", async () => {
    serve(() => ws("closed", true, false)); expect(await refreshStarterGate()).toBe("ready");
    expect(mocked.seed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(mocked.drain).toHaveBeenCalledTimes(1)); expect(mocked.mark).toHaveBeenCalledTimes(1);
    mocked.mark.mockRejectedValueOnce(new Error("no indexeddb"));
    expect(await refreshStarterGate()).toBe("ready"); expect(mocked.seed).not.toHaveBeenCalled();
  });
});
