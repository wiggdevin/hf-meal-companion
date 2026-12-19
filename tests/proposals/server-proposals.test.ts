import { describe, expect, it, vi } from "vitest";
import { decideProposal, listProposals, ProposalConflictError } from "@/lib/server/proposals";
import { adminFake } from "@/tests/helpers/admin-fake";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);

const PROPOSED = { kcalTrain: 2250, kcalRest: 1800, proteinG: 135, fatG: 85, carbG: 210,
  deltaKcalTrain: 50, deltaKcalRest: 50, raisedToFloor: false };
const ROW = { id: "pr1", week_start: "2026-09-14", created_at: "2026-09-13T21:00:00.000Z",
  status: "pending", based_on_estimate_id: "e1", proposed: PROPOSED };
const APPROVE = { decision: "approve", expectedStatus: "pending" } as const;
const REJECT = { decision: "reject", expectedStatus: "pending" } as const;

function clientWith(rows: Record<string, unknown>[], rpcResult: unknown, updated: unknown = ROW) {
  const rpc = vi.fn().mockResolvedValue({ data: rpcResult, error: null });
  const update = vi.fn(() => ({ eq: () => ({ eq: () => ({ eq: () => ({
    select: () => ({ maybeSingle: async () => ({ data: updated, error: null }) }),
  }) }) }) }));
  const leaf = {
    order: async () => ({ data: rows, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
  };
  const client = { from: vi.fn(() => ({ select: () => ({ eq: () => ({ ...leaf, eq: () => leaf }) }), update })), rpc } as never;
  adminFake.client = client;
  return { client, rpc, update };
}

describe("server proposals", () => {
  it("listProposals maps rows onto the wire type", async () => {
    await expect(listProposals(clientWith([ROW], null).client, "u1", "pending")).resolves.toEqual([{
      id: "pr1", weekStart: "2026-09-14", createdAt: "2026-09-13T21:00:00.000Z",
      status: "pending", basedOnEstimateId: "e1", proposed: PROPOSED,
    }]);
  });

  it("approve runs the RPC, returns profile id, and raises 409 carrying current row on conflict", async () => {
    const ok = clientWith([ROW], { status: "approved", target_profile_id: "tp1" });
    await expect(decideProposal(ok.client, "u1", "pr1", APPROVE))
      .resolves.toEqual({ status: "approved", targetProfileId: "tp1" });
    expect(ok.rpc).toHaveBeenCalledWith("approve_target_proposal", { p_user_id: "u1", p_proposal_id: "pr1" });
    const conflict = decideProposal(clientWith([ROW], { status: "conflict", current: { ...ROW, status: "approved" } }).client,
      "u1", "pr1", APPROVE);
    await expect(conflict).rejects.toBeInstanceOf(ProposalConflictError);
    await conflict.catch((e: ProposalConflictError) => expect([e.status, e.current.status]).toEqual([409, "approved"]));
  });

  it.each([["not_found", [], "pr9", { status: 404 }], ["stale", [ROW], "pr1", { status: 409, code: "stale_proposal" }]])(
    "approve handles RPC status %s", async (status, rows, id, expected) => {
      const { client } = clientWith(rows, { status, current: { ...ROW, status: "rejected" } });
      await expect(decideProposal(client, "u1", id, APPROVE)).rejects.toMatchObject(expected);
    },
  );

  it("reject updates expectedStatus without RPC and 409s when CAS misses", async () => {
    const ok = clientWith([ROW], null, { ...ROW, status: "rejected" });
    await expect(decideProposal(ok.client, "u1", "pr1", REJECT)).resolves.toEqual({ status: "rejected", targetProfileId: null });
    expect(ok.rpc).not.toHaveBeenCalled();
    expect(ok.update).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected", decided_by: "u1" }));
    await expect(decideProposal(clientWith([{ ...ROW, status: "approved" }], null, null).client, "u1", "pr1", REJECT))
      .rejects.toBeInstanceOf(ProposalConflictError);
  });
});
