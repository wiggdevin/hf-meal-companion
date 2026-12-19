import { describe, expect, it } from "vitest";
import { decideErrorMessage, proposalGone } from "@/components/ProposalCard";
import { ProposalRefusedError } from "@/lib/estimator-client";

const stale = new ProposalRefusedError(409, "stale_proposal",
  "Your targets changed after this suggestion was made. A new one will follow.");
describe("decideErrorMessage and proposalGone", () => {
  it.each([
    [new Error("decide failed: 409"), "This proposal changed — reload to see the latest."],
    [new ProposalRefusedError(422, "below_floor", "That is below your minimum of 1900 kcal a day. Choose 1900 or more."),
      "That is below your minimum of 1900 kcal a day. Choose 1900 or more."],
    [new ProposalRefusedError(409, "profile_required", "Finish your profile first."), "Finish your profile first."],
    [new Error("decide failed: 500"), "Couldn't save. Try again."],
    [new Error("Needs a connection"), "Couldn't save. Try again."],
    ["not an Error instance", "Couldn't save. Try again."],
  ])("decideErrorMessage maps %p", (err, expected) => expect(decideErrorMessage(err)).toBe(expected));

  it("drops stale/conflict cards and keeps retryable or fixable errors", () => {
    expect([proposalGone(stale), decideErrorMessage(stale),
      proposalGone(new ProposalRefusedError(409, "conflict", "This proposal was already decided."))])
      .toEqual([true, stale.message, true]);
    for (const err of [
      new ProposalRefusedError(409, "rate_not_eligible", "Your health answers changed. A new suggestion will follow at maintenance."),
      new Error("decide failed: 409"), new ProposalRefusedError(409, "profile_required", "Finish your profile first."),
      new ProposalRefusedError(422, "below_floor", "Below your minimum."),
      new Error("decide failed: 500"), new Error("Needs a connection"),
    ]) expect(proposalGone(err)).toBe(false);
  });
});
