import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/auth";
import { expectJson, jsonReq } from "./_helpers";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), day: vi.fn(), state: vi.fn(), set: vi.fn(), undo: vi.fn(), resolve: vi.fn() }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: mocks.auth }));
vi.mock("@/lib/server/shopping-focus", () => ({
  focusDay: mocks.day, readShoppingFocusState: mocks.state, setShoppingFocus: mocks.set,
  undoShoppingFocus: mocks.undo, resolveFocusEnd: mocks.resolve,
}));
const { GET, POST } = await import("@/app/api/shopping/focus/route");
const { POST: UNDO } = await import("@/app/api/shopping/focus/undo/route");
const [u, act] = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-0000000000a1"];
const [DAY, URL] = [{ date: "2026-10-05", zone: "America/Los_Angeles" }, "http://test/api/shopping/focus"];
const [getF, postF, undoF] = [(qs = "") => GET(jsonReq(`${URL}${qs}`)), (b: unknown) => POST(jsonReq(URL, b)),
  (b: unknown) => UNDO(jsonReq(`${URL}/undo`, b))];
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ userId: u, client: { fake: true } });
  mocks.day.mockResolvedValue(DAY);
});
describe("shopping focus routes", () => {
  it("W11 acceptance 4: refuses GET, POST, undo with 404 before any read or write", async () => {
    mocks.auth.mockRejectedValue(new HttpError(404, "recipe_pilot_unavailable", "Not available."));
    for (const c of [() => getF(), () => postF({ on: true }), () => undoF({ actionId: act })]) expect((await c()).status).toBe(404);
    for (const fn of [mocks.state, mocks.set, mocks.undo, mocks.resolve]) expect(fn).not.toHaveBeenCalled();
  });
  it("POST turns focus on with server end, off without resolving, and rejects timestamps/bad bodies", async () => {
    const until = "2026-10-10T06:59:59.999Z";
    mocks.resolve.mockResolvedValue(until);
    mocks.set.mockResolvedValue({ actionId: act, until, previous: null });
    expect([await expectJson(await postF({ on: true, date: "2026-10-05", zone: "America/Los_Angeles" }), 200),
      mocks.day.mock.calls[0], mocks.resolve.mock.calls[0], mocks.set.mock.calls[0]])
      .toEqual([{ actionId: act, until, previous: null },
        [{ fake: true }, u, { clientDay: "2026-10-05", requestZone: "America/Los_Angeles" }, expect.any(Date)],
        [{ fake: true }, u, expect.any(Date), DAY, undefined], [u, until]]);
    mocks.resolve.mockClear();
    mocks.set.mockResolvedValue({ actionId: act, until: null, previous: "2026-10-09T00:00:00.000Z" });
    expect((await postF({ on: false })).status).toBe(200);
    expect([mocks.resolve.mock.calls.length, mocks.set.mock.calls[1]]).toEqual([0, [u, null]]);
    mocks.set.mockClear();
    for (const body of [{ on: true, exact: "2026-10-09T00:00:00.000Z" }, { on: false, exact: null },
      { on: true, until: "2099-01-01T00:00:00.000Z" }, { on: "yes" }, { on: true, days: 32 }]) {
      expect((await postF(body)).status).toBe(400);
    }
    expect(mocks.set).not.toHaveBeenCalled();
  });
  it("UNDO passes undone/superseded by action id alone and rejects timestamps/malformed ids", async () => {
    for (const [status, until] of [["undone", null], ["superseded", "2026-10-20T00:00:00.000Z"]] as const) {
      mocks.undo.mockResolvedValueOnce({ status, until });
      expect(await expectJson(await undoF({ actionId: act }), 200)).toEqual({ status, until });
      expect(mocks.undo).toHaveBeenCalledWith(u, act);
    }
    mocks.undo.mockClear();
    for (const b of [{ actionId: act, exact: null }, { actionId: "nope" }]) expect((await undoF(b)).status).toBe(400);
    expect(mocks.undo).not.toHaveBeenCalled();
  });
  it("GET answers end, active flag, and dated keys", async () => {
    const keys = [{ key: "rice", from: "2026-10-01", to: "2026-10-07" }];
    mocks.state.mockResolvedValueOnce({ until: "2099-01-01T00:00:00.000Z", keys });
    expect([await expectJson(await getF("?date=2026-10-05&zone=UTC"), 200), mocks.day.mock.calls[0]])
      .toEqual([{ until: "2099-01-01T00:00:00.000Z", active: true, keys },
        [{ fake: true }, u, { clientDay: "2026-10-05", requestZone: "UTC" }, expect.any(Date)]]);
    mocks.state.mockResolvedValueOnce({ until: null, keys: [] });
    expect(await expectJson(await getF(), 200)).toEqual({ until: null, active: false, keys: [] });
  });
});
