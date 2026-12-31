/** T8 §2: POST and DELETE /api/health/weigh-in route validation, RPC error mapping, auth, and rate limit. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError, requireUser } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { DATE_SEP, TZ_LA } from "./_body_fixtures";

vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
const rpc = vi.fn();
const db = vi.hoisted(() => ({ adminClient: vi.fn(), delete: vi.fn(), update: vi.fn(), match: vi.fn(), eq: vi.fn(), in: vi.fn(), from: vi.fn(), select: vi.fn(), there: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: db.adminClient }));

const { DELETE, POST } = await import("@/app/api/health/weigh-in/route");
const user = vi.mocked(requireUser);
const valid = { localDate: DATE_SEP, tz: TZ_LA, lb: 170 };
const post = (body: unknown) => POST(new Request("https://app.test/api/health/weigh-in", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}));
const remove = (date = DATE_SEP, lb = "") => DELETE(new Request(`https://app.test/api/health/weigh-in?date=${date}${lb}`, { method: "DELETE" }));
const MINE = { user_id: "user-1", type: "body_mass", device_label: "manual", vendor_sample_id: `manual:${DATE_SEP}` };
const CHANGED = { error: "weight_changed", message: "Your weight has changed since." };

beforeEach(() => {
  resetRateLimits();
  const write = { match: db.match, eq: db.eq, in: db.in, select: db.select };
  for (const step of [db.delete, db.update, db.match, db.eq, db.in]) step.mockReset().mockReturnValue(write);
  db.there.mockReset().mockResolvedValue({ data: [], error: null });
  db.from.mockReset().mockReturnValue({ delete: db.delete, update: db.update, select: () => ({ match: () => ({ limit: db.there }) }) });
  db.adminClient.mockReset().mockReturnValue({ from: db.from });
  db.select.mockReset().mockResolvedValue({ data: [{ id: "sample-1" }], error: null });
  rpc.mockReset().mockResolvedValue({ data: [{ sample_id: "sample-1", kg: 77.111 }], error: null });
  user.mockReset().mockResolvedValue({ userId: "user-1", client: { rpc } as never });
});

describe("POST /api/health/weigh-in", () => {
  it("converts pounds to kg and calls the RPC as the user, never sending a user id", async () => {
    const res = await post(valid);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ kg: 77.111, sampleId: "sample-1", replacedKg: null });
    expect(rpc.mock.calls[0][0]).toBe("health_weigh_in");
    expect(rpc.mock.calls[0][1]).toEqual({ p_local_date: DATE_SEP, p_tz: TZ_LA, p_kg: 77.111 });
    expect(JSON.stringify(rpc.mock.calls[0][1])).not.toContain("user");
  });
  it("says which weight it replaced, as it was before the write", async () => {
    db.there.mockImplementation(async () => ({ data: [{ value: rpc.mock.calls.length ? "77.111" : "80.5" }], error: null }));
    expect(await (await post(valid)).json()).toEqual({ kg: 77.111, sampleId: "sample-1", replacedKg: 80.5 });
    expect(db.there).toHaveBeenCalledTimes(1);
  });
  it("saves the weight also when it cannot read the one before", async () => {
    db.there.mockResolvedValue({ data: null, error: { message: "timeout" } });
    const res = await post(valid);
    expect([res.status, await res.json()]).toEqual([200, { kg: 77.111, sampleId: "sample-1" }]);
  });
  it.each([
    ["weight_out_of_range", "That weight looks wrong. Check it and try again.", 10],
    ["future_date", "That day has not happened yet.", 170],
    ["bad_tz", "Could not read your time zone.", 170],
    ["bad_weigh_in", "Could not save that weight.", 170],
  ])("422s RPC raise %s in readable words", async (raise, message, lb) => {
    rpc.mockResolvedValue({ data: null, error: { message: raise } });
    const res = await post({ ...valid, lb, ...(raise === "future_date" ? { localDate: "2099-01-01" } : {}) });
    expect(res.status).toBe(422);
    const body = await res.json() as { message: string };
    expect(body.message).toBe(message);
    expect(body.message).not.toContain("_");
  });
  it.each(["connection timeout", "Could not find the function public.health_weigh_in", "canceling statement due to timeout"])(
    "500s transient RPC failure: %s", async (message) => {
      rpc.mockResolvedValue({ data: null, error: { message } });
      const res = await post(valid);
      expect(res.status).toBe(500);
      expect((await res.json() as { message: string }).message).toBe("Something went wrong.");
    });
  it("500s an empty payload", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await post(valid)).status).toBe(500);
  });
  it("400s malformed bodies before calling the RPC", async () => {
    for (const body of [
      { ...valid, localDate: "17/09/2026" }, { ...valid, tz: "" },
      { ...valid, lb: "170" }, { localDate: DATE_SEP, tz: TZ_LA },
    ]) expect((await post(body)).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("refuses a body over 8 KB before it reaches the RPC", async () => {
    expect((await post({ localDate: DATE_SEP, lb: 170, tz: `America/${"x".repeat(9000)}` })).status).toBe(413);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/health/weigh-in", () => {
  it("401s before touching health data when signed out", async () => {
    user.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
    expect((await remove()).status).toBe(401);
    expect(db.from).not.toHaveBeenCalled();
  });
  it("400s an invalid date before constructing the admin client", async () => {
    expect((await remove("17/09/2026")).status).toBe(400);
    expect(db.adminClient).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  });
  it("shares the POST route's 60-per-minute weigh-in limit", async () => {
    for (let i = 0; i < 60; i += 1) expect((await remove()).status).toBe(204);
    expect((await remove()).status).toBe(429);
  });
  it("deletes only the caller's manual row for that date", async () => {
    expect((await remove()).status).toBe(204);
    expect(db.from).toHaveBeenCalledWith("health_samples");
    expect(db.match.mock.calls).toEqual([[MINE]]);
    expect(db.eq).not.toHaveBeenCalled();
  });
  it("404s when the caller has no manual row for that date", async () => {
    db.select.mockResolvedValueOnce({ data: [], error: null });
    expect((await remove()).status).toBe(404);
  });
  it("deletes only the weight that the Undo has seen", async () => {
    expect((await remove(DATE_SEP, "&lb=170")).status).toBe(204);
    expect([db.match.mock.calls, db.eq.mock.calls]).toEqual([[[MINE]], [["value", 77.111]]]);
  });
  it("409s when the day has another weight by now, and 404s when it has none", async () => {
    db.select.mockResolvedValue({ data: [], error: null });
    expect((await remove(DATE_SEP, "&lb=170")).status).toBe(404);
    db.there.mockResolvedValue({ data: [{ value: 80 }], error: null });
    const res = await remove(DATE_SEP, "&lb=170");
    expect([res.status, await res.json()]).toEqual([409, CHANGED]);
  });
  it.each(["&lb=", "&lb=heavy", "&lb=-3"])("400s a weight it cannot read, and deletes nothing: %s", async (lb) => {
    expect((await remove(DATE_SEP, lb)).status).toBe(400);
    expect(db.delete).not.toHaveBeenCalled();
  });
});

describe("POST /api/health/weigh-in of an Undo", () => {
  it("writes over a weight that the Undo has seen, in one statement", async () => {
    const res = await post({ ...valid, over: [180, 170] });
    expect([res.status, await res.json()]).toEqual([200, { kg: 77.111, sampleId: "sample-1" }]);
    expect(db.update.mock.calls).toEqual([[{ value: 77.111, received_at: expect.any(String) }]]);
    expect([db.match.mock.calls, db.in.mock.calls]).toEqual([[[MINE]], [["value", [81.647, 77.111]]]]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("409s when the day has another weight by now, or none", async () => {
    db.select.mockResolvedValue({ data: [], error: null });
    const res = await post({ ...valid, over: [180, 170] });
    expect([res.status, await res.json()]).toEqual([409, CHANGED]);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("saves on a day without a weigh-in only when the Undo has seen it like that", async () => {
    db.select.mockResolvedValue({ data: [], error: null });
    expect((await post({ ...valid, over: [180, null] })).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(1);
    db.there.mockResolvedValue({ data: [{ value: 80 }], error: null });
    expect((await post({ ...valid, over: [180, null] })).status).toBe(409);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("still refuses a weight that no body has", async () => {
    expect((await post({ ...valid, lb: 10, over: [180] })).status).toBe(422);
    expect(db.update).not.toHaveBeenCalled();
  });
  it.each([[[]], [[1, 2, 3, 4]], [["180"]], [180]])("400s a list it cannot read: %j", async (over) => {
    expect((await post({ ...valid, over })).status).toBe(400);
    expect(db.update).not.toHaveBeenCalled();
  });
});
