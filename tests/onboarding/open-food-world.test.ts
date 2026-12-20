// W13 (D14): onboarding's open-world default is durable and flushes the outbox before the first POST.
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ fetch: vi.fn(), flush: vi.fn(), meta: new Map<string, unknown>(), metaBroken: false }));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => ({ userId: "account-a", epoch: 1 }),
  accountFetch: (_h: unknown, url: string, init?: RequestInit) => m.fetch(url, init),
  accountJson: async (_h: unknown, res: Response) => res.json(),
  assertCurrent: () => undefined, rethrowAccountChanged: () => undefined,
}));
vi.mock("@/lib/sync/client", () => ({ flushOutboxNow: (h: unknown) => m.flush(h) }));
vi.mock("@/lib/sync/idb", () => ({
  getRow: async () => undefined,
  getMeta: async (h: { userId: string }, k: string) => m.meta.get(`${h.userId}:${k}`),
  putMeta: async (h: { userId: string }, k: string, v: unknown) => {
    if (m.metaBroken) throw new Error("no indexeddb"); m.meta.set(`${h.userId}:${k}`, v);
  },
  deleteMeta: async (h: { userId: string }, k: string) => { m.meta.delete(`${h.userId}:${k}`); },
}));

import { openFoodWorld } from "@/lib/profile/onboarding-client";
import { clearWorldOpenPending, drainWorldOpenPending, isWorldOpenPending } from "@/lib/foods/world-open-client";

const H = { userId: "account-a", epoch: 1 } as never;
const KEY = "account-a:food_world_open_pending";
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

beforeEach(() => { m.fetch.mockReset(); m.flush.mockReset(); m.meta.clear(); m.metaBroken = false; });

describe("openFoodWorld and drainWorldOpenPending", () => {
  it("flushes first, persists intent across failed flush/503/offline/409, never throws, and handles broken meta", async () => {
    m.flush.mockResolvedValueOnce(true); m.fetch.mockResolvedValueOnce(res(200, { world: "open" }));
    await openFoodWorld(H);
    expect(m.flush).toHaveBeenCalledTimes(1);
    expect(m.fetch).toHaveBeenCalledWith("/api/foods/world", expect.objectContaining({ method: "POST" }));
    expect(await isWorldOpenPending(H)).toBe(false);

    m.fetch.mockClear(); m.flush.mockResolvedValueOnce(false);
    await openFoodWorld(H);
    expect([m.fetch.mock.calls.length, await isWorldOpenPending(H)]).toEqual([0, true]);
    m.fetch.mockResolvedValueOnce(res(200, { world: "open" }));
    expect([await drainWorldOpenPending(H), await isWorldOpenPending(H)]).toEqual(["opened", false]);

    m.fetch.mockReset(); m.flush.mockResolvedValue(true);
    m.fetch.mockResolvedValueOnce(res(503, { error: "unavailable" }));
    await openFoodWorld(H); expect(await isWorldOpenPending(H)).toBe(true);
    m.fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await drainWorldOpenPending(H)).toBe("retry");
    m.fetch.mockResolvedValueOnce(res(409, { error: "profile_required" }));
    expect([await drainWorldOpenPending(H), await isWorldOpenPending(H)]).toEqual(["retry", true]);
    m.fetch.mockResolvedValueOnce(res(200, { world: "open" }));
    expect([await drainWorldOpenPending(H), await isWorldOpenPending(H), m.fetch.mock.calls.length])
      .toEqual(["opened", false, 4]);
    expect([await drainWorldOpenPending(H), m.fetch.mock.calls.length]).toEqual(["none", 4]);

    m.fetch.mockRejectedValueOnce(new Error("offline"));
    await expect(openFoodWorld(H)).resolves.toBeUndefined();
    expect(await isWorldOpenPending(H)).toBe(true);
    m.metaBroken = true; m.fetch.mockResolvedValueOnce(res(200, { world: "open" }));
    await openFoodWorld(H); expect(m.fetch).toHaveBeenCalledTimes(6);
  });

  it.each([
    ["423 held", res(423, { error: "held" }), "settled", false],
    ["423 unreleased", res(423, { error: "open_world_not_released" }), "settled", false],
    ["409 condition_review", res(409, { error: "condition_review", conditions: ["ckd"] }), "settled", false],
    ["400", res(400, { error: "bad_request" }), "settled", false],
    ["200 { world: closed }", res(200, { world: "closed" }), "settled", false],
    ["500", res(500, {}), "retry", true], ["401", res(401, {}), "retry", true],
    ["429", res(429, {}), "retry", true], ["200 missing world", res(200, {}), "retry", true],
  ])("on %s -> %s (pending=%s)", async (_label, response, outcome, pending) => {
    m.meta.set(KEY, { since: "2026-10-07T00:00:00Z" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    m.fetch.mockResolvedValue(response);
    expect([await drainWorldOpenPending(H), await isWorldOpenPending(H)]).toEqual([outcome, pending]);
  });

  it("clears the intent on an explicit choice so no retry overrides it", async () => {
    m.meta.set(KEY, { since: "2026-10-07T00:00:00Z" });
    await clearWorldOpenPending(H);
    expect(await drainWorldOpenPending(H)).toBe("none");
    expect(m.fetch).not.toHaveBeenCalled();
  });
});
