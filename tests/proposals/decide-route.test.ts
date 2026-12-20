import { beforeEach, describe, expect, it, vi } from "vitest";
const [requireUser, enforceRateLimit, decide] = [vi.fn(), vi.fn(), vi.fn()];
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: (...a: unknown[]) => enforceRateLimit(...a) }));
vi.mock("@/lib/server/proposals", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/proposals")>("@/lib/server/proposals")),
  decideProposal: (...a: unknown[]) => decide(...a),
}));
const { POST } = await import("@/app/api/proposals/[id]/decide/route");
const { ProposalConflictError } = await import("@/lib/server/proposals");
const { HttpError } = await import("@/lib/server/auth");

const ID = "5f1b1a2c-0000-4000-8000-0000000000a1";
const OK = { decision: "approve", expectedStatus: "pending" };
const CURRENT = { id: "pr1", weekStart: "2026-09-14", createdAt: "2026-09-13T21:00:00.000Z", status: "approved" as const,
  basedOnEstimateId: "e1", proposed: { kcalTrain: 2250, kcalRest: 1800, proteinG: 135, fatG: 85, carbG: 210,
    deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false } };
const call = (body: unknown, id = ID) => POST(new Request(`https://x.test/api/proposals/${id}/decide`,
  { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id }) });

beforeEach(() => {
  enforceRateLimit.mockReset().mockResolvedValue(undefined);
  requireUser.mockReset().mockResolvedValue({ userId: "u1", client: {} });
  decide.mockReset().mockResolvedValue({ status: "approved", targetProfileId: "tp1" });
});

describe("POST /api/proposals/[id]/decide", () => {
  it("approves with 30/min rate limit and returns 409 carrying current row on conflict", async () => {
    const ok = await call(OK);
    expect([ok.status, await ok.json()]).toEqual([200, { status: "approved", targetProfileId: "tp1" }]);
    expect(enforceRateLimit).toHaveBeenCalledWith("proposals:decide:u1", 30, 60);
    expect(decide).toHaveBeenCalledWith({}, "u1", ID, OK);
    decide.mockRejectedValue(new ProposalConflictError(CURRENT));
    const conflict = await call(OK);
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ error: "conflict", current: { status: "approved" } });
  });

  it.each([
    [401, OK, ID, () => requireUser.mockRejectedValue(new HttpError(401, "unauthorized")), false],
    [400, { decision: "approve" }, ID, () => {}, false],
    [413, { ...OK, pad: "x".repeat(5000) }, ID, () => {}, false],
    [404, { decision: "reject", expectedStatus: "pending" }, "5f1b1a2c-0000-4000-8000-0000000000a9",
      () => decide.mockRejectedValue(new HttpError(404, "not_found")), true],
    [400, OK, "pr1", () => {}, false],
  ])("returns %i for invalid/denied requests", async (status, body, id, arrange, called) => {
    arrange();
    expect((await call(body, id)).status).toBe(status);
    if (!called) expect(decide).not.toHaveBeenCalled();
  });
});
