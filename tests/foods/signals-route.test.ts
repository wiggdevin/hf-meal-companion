import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNAL_RANKING_VERSIONS, SWAP_SHEET_RANKING_VERSION } from "@/lib/foods/signals";
import { RANKING_VERSION } from "@/lib/meals/snapshot";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { postJson } from "./_route_helpers";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const { rpc, sessionRpc } = vi.hoisted(() => ({ rpc: vi.fn(), sessionRpc: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({ rpc }) }));
const { requireUser } = await import("@/lib/server/auth");
const { POST } = await import("@/app/api/foods/signals/route");

const USER = "6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f11"; const OWN = "food:6f1d0c1e-4a52-4c39-9a8e-3b2c1d0e9f12";
const THEIRS = "food:7a2e1d2f-5b63-4d4a-8b9f-4c3d2e1f0a22"; const MISSING = "food:8b3f2e3a-6c74-4e5b-9cae-5d4e3f2a1b33";
const ROWS = [{ id: OWN.slice(5), user_id: USER }, { id: THEIRS.slice(5), user_id: "someone-else" }];
const reads: { table: string; filters: [string, unknown][] }[] = [];
let readErr: { code: string } | null = null;
const from = (table: string) => {
  const r = { table, filters: [] as [string, unknown][] }; reads.push(r);
  const c = { select: () => c, eq: (k: string, v: unknown) => { r.filters.push([k, v]); return c; },
    in: (k: string, ids: string[]) => {
      r.filters.push([k, ids]); const uid = r.filters.find(([col]) => col === "user_id")?.[1];
      return Promise.resolve(readErr ? { data: null, error: readErr }
        : { data: ROWS.filter((x) => x.user_id === uid && ids.includes(x.id)).map((x) => ({ id: x.id })), error: null });
    } };
  return c;
};
const ev = (over: Record<string, unknown> = {}) => ({
  clientEventId: crypto.randomUUID(), slateId: crypto.randomUUID(), at: new Date().toISOString(),
  localDate: new Date().toISOString().slice(0, 10), surface: "swap_sheet", kind: "picked", occasion: "lunch",
  chosenKey: "food:smoked-salmon", offeredKeys: ["food:smoked-salmon", "catalog:42"], rankingVersion: "o2.1", ...over,
});
const post = (body: unknown, raw?: string) => POST(postJson("https://app.test/api/foods/signals", body, raw));

beforeEach(() => {
  resetRateLimits(); sessionRpc.mockReset(); reads.length = 0; readErr = null;
  rpc.mockReset().mockResolvedValue({ data: [{ inserted: 1, duplicates: 0, rejected: 0 }], error: null });
  vi.mocked(requireUser).mockResolvedValue({ userId: USER, client: { rpc: sessionRpc, from } as never });
});
afterEach(() => { vi.restoreAllMocks(); });

describe("POST /api/foods/signals", () => {
  it("stores valid events under session user, accepts ranking versions, and filters bad events", async () => {
    const sent = ev({ kind: "not_this", surface: "plan_sheet", chosenKey: "catalog:42" });
    const res = await post({ events: [sent] });
    expect([res.status, res.headers.get("cache-control"), await res.json()])
      .toEqual([202, "no-store", { accepted: 1, rejected: 0 }]);
    expect(sessionRpc).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("record_food_signals_for", { p_user_id: USER, p_events: [{
      client_event_id: sent.clientEventId, slate_id: sent.slateId, at: sent.at, local_date: sent.localDate,
      surface: "plan_sheet", kind: "not_this", occasion: "lunch", chosen_key: "catalog:42",
      offered_keys: ["food:smoked-salmon", "catalog:42"], ranking_version: "o2.1",
    }] });
    expect(SIGNAL_RANKING_VERSIONS).toEqual(expect.arrayContaining(
      [RANKING_VERSION, "o2.1", "plan-sheet-v1", "suggestion-card-v1", SWAP_SHEET_RANKING_VERSION]));
    expect(SWAP_SHEET_RANKING_VERSION).toBe("swap-sheet-v1");
    expect(await (await post({ events: [ev({ rankingVersion: SWAP_SHEET_RANKING_VERSION })] })).json())
      .toEqual({ accepted: 1, rejected: 0 });
    expect(rpc.mock.calls[1][1].p_events[0].ranking_version).toBe("swap-sheet-v1");

    rpc.mockClear();
    const r1 = await post({ events: [ev({ kind: "not_this", chosenKey: "food:beef-liver-pan-fried" }), ev()] });
    expect([r1.status, await r1.json(), (rpc.mock.calls[0][1].p_events as { chosen_key: string }[]).map((x) => x.chosen_key)])
      .toEqual([202, { accepted: 1, rejected: 1 }, ["food:smoked-salmon"]]);
    rpc.mockClear();
    const r2 = await post({ events: [
      ev({ chosenKey: "food:my-hiv-diagnosis", offeredKeys: ["food:my-hiv-diagnosis"] }),
      ev({ offeredKeys: ["food:smoked-salmon", "food:stomach-pain-after"] }), ev({ rankingVersion: "has-hiv" }),
      ev({ chosenKey: OWN, offeredKeys: [OWN, "catalog:42"] }),
    ] });
    expect([await r2.json(), (rpc.mock.calls[0][1].p_events as { chosen_key: string }[]).map((x) => x.chosen_key)])
      .toEqual([{ accepted: 1, rejected: 3 }, [OWN]]);
    rpc.mockClear(); const day = 86_400_000;
    expect(await (await post({ events: [
      ev({ at: new Date(Date.now() + 11 * 60_000).toISOString() }),
      ev({ at: new Date(Date.now() - 15 * day).toISOString() }),
      ev({ localDate: new Date(Date.now() - 3 * day).toISOString().slice(0, 10) }),
    ] })).json()).toEqual({ accepted: 0, rejected: 3 });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("checks ownership in one batched read and answers 202 logging only error codes on failure", async () => {
    const upper = OWN.toUpperCase().replace("FOOD:", "food:");
    const res = await post({ events: [
      ev({ chosenKey: OWN, offeredKeys: [OWN, "food:smoked-salmon"] }),
      ev({ chosenKey: THEIRS, offeredKeys: [THEIRS, OWN] }), ev({ chosenKey: OWN, offeredKeys: [OWN, MISSING] }),
      ev({ chosenKey: upper, offeredKeys: [upper] }),
    ] });
    expect([await res.json(), (rpc.mock.calls[0][1].p_events as { offered_keys: string[] }[]).map((x) => x.offered_keys[0])])
      .toEqual([{ accepted: 2, rejected: 2 }, [OWN, upper]]);
    expect([reads.length, reads[0].table, reads[0].filters[0]]).toEqual([1, "user_foods", ["user_id", USER]]);
    expect(new Set(reads[0].filters[1][1] as string[])).toEqual(new Set([OWN, THEIRS, MISSING].map((k) => k.slice(5))));

    reads.length = 0;
    const batch = Array.from({ length: 20 }, (_, e) => {
      const keys = Array.from({ length: 8 }, (_, k) =>
        `food:00000000-0000-4000-8000-${(e * 8 + k).toString(16).padStart(12, "0")}`);
      return ev({ chosenKey: keys[0], offeredKeys: keys });
    });
    expect([await (await post({ events: batch })).json(), reads.length, (reads[0].filters[1][1] as string[]).length])
      .toEqual([{ accepted: 0, rejected: 20 }, 1, 160]);
    reads.length = 0;
    await post({ events: [ev(), ev({ chosenKey: OWN, offeredKeys: [OWN], rankingVersion: "nope" })] });
    expect(reads).toHaveLength(0);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined); readErr = { code: "57014" };
    const rf = await post({ events: [ev({ chosenKey: OWN, offeredKeys: [OWN] }), ev()] });
    expect([rf.status, await rf.json()]).toEqual([202, { accepted: 1, rejected: 1 }]);
    expect(JSON.stringify(warn.mock.calls)).toContain("57014");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/food:|6f1d0c1e/);
    warn.mockClear(); readErr = null;
    rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "canceling food:smoked-salmon" } });
    expect(await (await post({ events: [ev()] })).json()).toEqual({ accepted: 1, rejected: 0 });
    rpc.mockRejectedValueOnce(new Error("fetch failed for food:smoked-salmon"));
    expect((await post({ events: [ev()] })).status).toBe(202);
    expect(JSON.stringify(warn.mock.calls)).toContain("57014");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/food:|catalog:|salmon/);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(USER);
  });

  it("rejects bad payloads (400), oversized bodies (413), >60/min (429), and missing auth (401)", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => `catalog:${i + 1}`);
    for (const body of [
      {}, { events: [] }, { events: Array.from({ length: 21 }, () => ev()) }, { events: [ev({ kind: "dislike" })] },
      { events: [ev({ surface: "coach" })] }, { events: [ev({ offeredKeys: nine, chosenKey: "catalog:1" })] },
      { events: [ev({ offeredKeys: ["food:smoked-salmon", "food:smoked-salmon"] })] },
      { events: [ev({ chosenKey: "Salmon fillet", offeredKeys: ["Salmon fillet"] })] },
      { events: [ev({ name: "Salmon fillet" })] }, { events: [ev({ note: "hurt my stomach" })] },
      { events: [ev()], userId: USER }, { events: [ev({ clientEventId: "retry-1" })] },
      { events: [ev({ occasion: "brunch" })] }, { events: [ev({ localDate: "2026-02-30" })] },
    ]) expect((await post(body)).status, JSON.stringify(body).slice(0, 50)).toBe(400);
    expect((await post(null, "not json")).status).toBe(400);
    expect((await post(null, JSON.stringify({ events: [ev()], pad: "x".repeat(50 * 1024) }))).status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();

    resetRateLimits(); const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) statuses.push((await post({ events: [ev()] })).status);
    expect([statuses.slice(0, 60).every((s) => s === 202), statuses[60]]).toEqual([true, 429]);
    const { HttpError } = await import("@/lib/server/auth");
    vi.mocked(requireUser).mockRejectedValue(new HttpError(401, "unauthorized", "Sign in to continue."));
    rpc.mockClear(); expect((await post({ events: [ev()] })).status).toBe(401); expect(rpc).not.toHaveBeenCalled();
  });
});
