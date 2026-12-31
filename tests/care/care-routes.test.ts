import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/account-day", async (o) => ({
  ...(await o<typeof import("@/lib/server/account-day")>()),
  accountDay: vi.fn(async () => ({ date: "2041-01-05", zone: "UTC", source: "request_zone" as const })),
  readAccountZone: vi.fn(async () => "UTC"),
}));

const { requireUser } = await import("@/lib/server/auth");
const { accountDay } = await import("@/lib/server/account-day");
const [points, accolades, accoladesSeen, messages, messageRead, logGrowth, purchase, equip] = await Promise.all([
  import("@/app/api/care/points/route"), import("@/app/api/care/accolades/route"),
  import("@/app/api/care/accolades/seen/route"), import("@/app/api/care/messages/route"),
  import("@/app/api/care/messages/[id]/read/route"), import("@/app/api/care/log-growth/route"),
  import("@/app/api/care/purchase/route"), import("@/app/api/care/equip/route"),
]);

const rpc = vi.fn(), from = vi.fn(), UUID = "6f1c2f0e-4b7a-4a8e-9d2b-0c7d5e2a9b11";
const ok = (data: unknown) => ({ data, error: null });
const r1 = (data: unknown) => rpc.mockResolvedValueOnce(ok(data));
const get = (path: string) => new Request(`https://app.test${path}`);
const post = (path: string, body: unknown) => new Request(`https://app.test${path}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const selectChain = (rows: unknown[]) => {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order", "limit", "is", "in"]) c[m] = vi.fn(() => c);
  c.maybeSingle = vi.fn(async () => ok(rows[0] ?? null));
  c.then = (resolve: (v: { data: unknown; error: null }) => unknown) => resolve(ok(rows));
  return c;
};
const resOf = async (p: Promise<Response>) => { const r = await p; return [r.status, await r.json()]; };
beforeEach(() => {
  resetRateLimits(); rpc.mockReset(); from.mockReset();
  vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: { rpc, from } as never });
});
afterEach(() => { vi.restoreAllMocks(); });
describe("care routes", () => {
  it("serves points totals from care_balance, forwards client day, and returns 502 on balance failure", async () => {
    rpc.mockImplementation(async (n: string) => ok(n === "care_balance"
      ? { balance: 2002, pending: 1 } : { balance: 2002, pending: 1, awarded: [] }));
    from.mockReturnValue(selectChain([
      { id: "1", kind: "day_recorded", delta: 2, local_date: "2041-01-04", status: "settled", source: {} },
      { id: "2", kind: "water_goal", delta: 1, local_date: "2041-01-05", status: "pending", source: {} },
    ]));
    expect(await resOf(points.GET(get("/api/care/points")))).toEqual([200, { balance: 2002, pending: 1, recent: [
      { id: "1", kind: "day_recorded", delta: 2, localDate: "2041-01-04", status: "settled", itemId: null },
      { id: "2", kind: "water_goal", delta: 1, localDate: "2041-01-05", status: "pending", itemId: null },
    ] }]);
    expect(rpc).toHaveBeenCalledWith("care_points_sync", { p_user_id: "u1", p_local_date: "2041-01-05", p_zone: "UTC" });
    expect(rpc).toHaveBeenCalledWith("care_balance", { p_user_id: "u1" });
    vi.mocked(accountDay).mockResolvedValueOnce({ date: "2041-01-06", zone: "UTC", source: "client_day" });
    rpc.mockResolvedValue(ok({ balance: 0, pending: 0, awarded: [] }));
    from.mockReturnValue(selectChain([]));
    expect((await points.GET(get("/api/care/points?date=2041-01-06"))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("care_points_sync", { p_user_id: "u1", p_local_date: "2041-01-06", p_zone: "UTC" });
    rpc.mockImplementation(async (n: string) => n === "care_balance"
      ? { data: null, error: { code: "XX000", message: "boom" } } : ok({ balance: 0, pending: 0, awarded: [] }));
    expect((await points.GET(get("/api/care/points"))).status).toBe(502);
  });
  it("handles accolades, messages, log-growth, and rejects invalid inputs without RPC", async () => {
    r1({ granted: [] });
    from.mockReturnValue(selectChain([{ key: "first-meal", version: 1, earned_at: "2041-01-01T00:00:00Z", evidence: {}, seen_at: null }]));
    const acc = await accolades.GET(get("/api/care/accolades?unseen=1"));
    expect([acc.status, ((await acc.json()) as { accolades: unknown[] }).accolades.length]).toEqual([200, 1]);
    expect(rpc).toHaveBeenCalledWith("care_accolades_sync", { p_user_id: "u1", p_local_date: "2041-01-05", p_zone: "UTC" });
    rpc.mockReset();
    for (const p of [
      accoladesSeen.POST(post("/api/care/accolades/seen", { keys: ["not-a-key"] })),
      messageRead.POST(post("/api/care/messages/x/read", {}), { params: Promise.resolve({ id: "not-a-uuid" }) }),
      logGrowth.GET(get("/api/care/log-growth")),
      purchase.POST(post("/api/care/purchase", { itemId: "leaf-pin", actionId: "bad" })),
      equip.POST(post("/api/care/equip", { slot: "tail", itemId: null })),
    ]) expect((await p).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
    r1(2);
    expect(await resOf(accoladesSeen.POST(post("/api/care/accolades/seen", { keys: ["first-meal", "seven-days"] }))))
      .toEqual([200, { marked: 2 }]);
    const chain = selectChain([{ id: "m1", type: "observation", payload: { text: "hi" },
      created_at: "2041-01-01T00:00:00Z", read_at: null, dismissed_at: null }]);
    from.mockReturnValue(chain);
    expect((await messages.GET(get("/api/care/messages"))).status).toBe(200);
    expect(chain.is).toHaveBeenCalledWith("dismissed_at", null);
    expect(rpc).toHaveBeenCalledTimes(1);
    // The open inbox looks for a new award first, and shows its messages also when that fails.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const answer of [ok({ granted: [] }), { data: null, error: { code: "XX000", message: "boom" } }]) {
      rpc.mockReset(); from.mockClear(); rpc.mockResolvedValueOnce(answer);
      expect((await messages.GET(get("/api/care/messages?unread=1&date=2041-01-06"))).status).toBe(200);
      expect(accountDay).toHaveBeenLastCalledWith(expect.anything(), "u1", expect.objectContaining({ clientDay: "2041-01-06" }));
      expect(rpc).toHaveBeenCalledWith("care_accolades_sync", { p_user_id: "u1", p_local_date: "2041-01-05", p_zone: "UTC" });
      expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(from.mock.invocationCallOrder.at(-1)!);
    }
    r1(true);
    expect(await resOf(messageRead.POST(post(`/api/care/messages/${UUID}/read`, {}), { params: Promise.resolve({ id: UUID }) })))
      .toEqual([200, { marked: true }]);
    expect(rpc).toHaveBeenCalledWith("care_message_mark", { p_user_id: "u1", p_id: UUID, p_action: "read" });
    r1({ opId: "x", kind: "update", localDate: "2041-01-05", grew: false });
    expect(await resOf(logGrowth.GET(get(`/api/care/log-growth?opId=${UUID}`))))
      .toEqual([200, expect.objectContaining({ kind: "update", grew: false })]);
  });
  it("maps purchase receipts, insufficient, bad shape, equip conflict, and omitted rev", async () => {
    const buy = (b: unknown) => resOf(purchase.POST(post("/api/care/purchase", b)));
    const wear = (b: unknown) => resOf(equip.POST(post("/api/care/equip", b)));
    const receipt = { actionId: UUID, itemId: "leaf-pin", price: 10, balance: 2 };
    const conflict = { status: "conflict", equipped: { pin: "leaf-pin" }, rev: 3 };
    r1({ status: "applied", receipt });
    expect(await buy({ itemId: "leaf-pin", actionId: UUID })).toEqual([200, { status: "applied", receipt }]);
    expect(rpc).toHaveBeenCalledWith("care_purchase", {
      p_user_id: "u1", p_item_id: "leaf-pin", p_action_id: UUID, p_local_date: "2041-01-05", p_zone: "UTC",
    });
    r1({ status: "insufficient", short: 8 });
    expect(await buy({ itemId: "leaf-pin", actionId: UUID })).toEqual([200, { status: "insufficient", short: 8 }]);
    r1({ status: "applied", receipt: { actionId: UUID } });
    expect((await buy({ itemId: "leaf-pin", actionId: UUID }))[0]).toBe(502);
    r1(conflict);
    expect(await wear({ slot: "pin", itemId: "leaf-pin", rev: 1 })).toEqual([200, conflict]);
    r1({ status: "ok", equipped: {}, rev: 0 });
    await wear({ slot: "pin", itemId: null });
    expect(rpc).toHaveBeenCalledWith("care_equip", { p_user_id: "u1", p_slot: "pin", p_item_id: null, p_rev: null });
  });
});
