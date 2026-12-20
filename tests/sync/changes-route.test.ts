import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pullChanges } from "@/lib/sync/client";
import { getCursor, getRow } from "@/lib/sync/idb";
import type { ChangeRow } from "@/lib/sync/types";
import { EMPTY_FOODS, waterChange } from "./_fixtures";
import { freshSync } from "./_harness";

const m = vi.hoisted(() => ({ rpc: vi.fn(), requireUser: vi.fn(), enforceRateLimit: vi.fn(), loadAccountFoodSnapshot: vi.fn() }));
vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: m.loadAccountFoodSnapshot }));
vi.mock("@/lib/server/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth");
  return { ...actual, requireUser: (req: Request) => m.requireUser(req) };
});
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...args: unknown[]) => m.enforceRateLimit(...args) }));

const { GET } = await import("@/app/api/sync/changes/route");
const { HttpError } = await import("@/lib/server/auth");
const get = (q: string) => GET(new Request(`https://x.test/api/sync/changes${q}`));

beforeEach(() => {
  m.rpc.mockReset().mockResolvedValue({ data: [], error: null });
  m.enforceRateLimit.mockReset().mockResolvedValue(undefined);
  m.requireUser.mockReset().mockResolvedValue({ userId: "u1", client: { rpc: m.rpc } });
  m.loadAccountFoodSnapshot.mockReset().mockResolvedValue(EMPTY_FOODS);
});

describe("GET /api/sync/changes & byte-capped pull (W045)", () => {
  it("401s without session, rate-limits 60/min/user, validates params, defaults/clamps limits", async () => {
    m.requireUser.mockRejectedValueOnce(new HttpError(401, "unauthorized"));
    expect((await get("?since=0")).status).toBe(401);
    await get("?since=0"); expect(m.enforceRateLimit).toHaveBeenCalledWith("sync:changes:u1", 60, 60, "fail_open");
    for (const q of ["?since=yesterday", "?since=-1", "?since=0&limit=lots"]) {
      const r = await get(q); expect(r.status).toBe(400);
      if (q === "?since=yesterday") await expect(r.json()).resolves.toMatchObject({ error: "bad_request" });
    }
    await get(""); expect(m.rpc).toHaveBeenCalledWith("sync_changes", { p_user_id: "u1", p_since: 0, p_limit: 500 });
    await get("?since=7&limit=9000"); expect(m.rpc).toHaveBeenLastCalledWith("sync_changes", { p_user_id: "u1", p_since: 7, p_limit: 500 });
  });
  it.each<[string, string, ChangeRow[], number[], number, boolean]>([
    ["full page", "?since=7&limit=2", [waterChange(8), waterChange(9)], [8, 9], 9, true],
    ["past byte cap (W045)", "?since=7&limit=50", [8, 9, 10, 11].map((s) =>
      waterChange(s, "2026-09-11", s, { current: { note: "x".repeat(700_000) } })), [8, 9], 9, true],
    ["first row past cap still advances", "?since=7&limit=50",
      [waterChange(8, "2026-09-11", 8, { current: { note: "é".repeat(1_200_000) } }), waterChange(9)], [8], 8, true],
    ["short page under cap", "?since=7&limit=50", [waterChange(8), waterChange(9)], [8, 9], 9, false],
    ["empty page keeps cursor", "?since=7", [], [], 7, false],
  ])("%s", async (_l, q, rows, seqs, next_cursor, has_more) => {
    m.rpc.mockResolvedValue({ data: rows, error: null });
    const body = await (await get(q)).json();
    expect([body.changes.map((c: ChangeRow) => c.seq), body]).toMatchObject([seqs, { next_cursor, has_more }]);
  });
  it("reads a byte-capped change feed to the end across cut pages, each row once", async () => {
    const h = await freshSync({ store: true });
    const feed = Array.from({ length: 6 }, (_, i) => waterChange(i + 1, `2026-10-0${i + 1}`, i + 1,
      { op: "create", current: { local_date: `2026-10-0${i + 1}`, cups: i + 1, rev: 1, pad: "x".repeat(700_000) } }));
    m.rpc.mockImplementation(async (_n: string, a: { p_since: number; p_limit: number }) =>
      ({ data: feed.filter((c) => c.seq > a.p_since).slice(0, a.p_limit), error: null }));
    const sinces: number[] = [];
    const fetchFn = (async (url: string, init?: RequestInit) => {
      sinces.push(Number(new URL(url, "https://x.test").searchParams.get("since")));
      return GET(new Request(new URL(url, "https://x.test"), init));
    }) as unknown as typeof fetch;
    expect(await pullChanges(h, undefined, { fetchFn })).toMatchObject({ applied: 6, cursor: 6, hasMore: false, pages: 3 });
    expect([sinces, await getCursor(h), m.rpc.mock.calls.map(([, a]) => a.p_since)]).toEqual([[0, 2, 4], 6, [0, 2, 4]]);
    for (const row of feed) expect(await getRow(h, "water_log", row.entity_key)).toMatchObject({ cups: row.seq });
  });
});
