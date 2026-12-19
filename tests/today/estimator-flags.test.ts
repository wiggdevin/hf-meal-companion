import { afterEach, describe, expect, it } from "vitest";
import { visibleProposal } from "@/lib/estimator-client";
import type { ProposalSummary } from "@/lib/api-types";

const PROPOSAL: ProposalSummary = {
  id: "p1", weekStart: "2026-09-14", createdAt: "2026-09-13T21:00:00Z", status: "pending", basedOnEstimateId: "e1",
  proposed: { kcalTrain: 2400, kcalRest: 2100, proteinG: 135, fatG: 70, carbG: 250, deltaKcalTrain: 50, deltaKcalRest: 0, raisedToFloor: false },
};
const CACHED = { asOf: "2026-09-13", value: [PROPOSAL], stale: false };

afterEach(() => { delete process.env.NEXT_PUBLIC_ESTIMATOR_UI; });

describe("the Today proposal card (contracts §6)", () => {
  it("shows only when the flag is set and [0] is pending", () => {
    delete process.env.NEXT_PUBLIC_ESTIMATOR_UI;
    expect(visibleProposal(CACHED)).toBeNull();
    process.env.NEXT_PUBLIC_ESTIMATOR_UI = "1";
    expect(visibleProposal(null)).toBeNull();
    expect(visibleProposal({ asOf: "2026-09-13", value: [], stale: false })).toBeNull();
    expect(visibleProposal({ asOf: "2026-09-13", value: [{ ...PROPOSAL, id: "p0", status: "approved" }], stale: false })).toBeNull();
    expect(visibleProposal(CACHED)).toEqual(PROPOSAL);
  });
});
