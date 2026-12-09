// tests/expenditure/proposal-card-decide.test.ts
//
// F-059 / F-062: ProposalCard's decide() had a try/finally with no catch, so a
// rejected decideProposalOnline() (offline, a 5xx, or a 409 stale-proposal
// conflict) propagated as an unhandled promise rejection with nothing shown
// on screen. decideErrorMessage is the pure piece of that fix: given the
// thrown error, what copy should the card show. It is exported the same way
// deltaSentence already is, so it is testable without a DOM
// (@testing-library/react is not installed, per tests/expenditure/card-copy.test.ts).
import { describe, expect, it } from "vitest";
import { decideErrorMessage, proposalGone } from "@/components/ProposalCard";
import { ProposalRefusedError } from "@/lib/estimator-client";

describe("decideErrorMessage", () => {
  it("names a stale/superseded proposal on a 409 conflict", () => {
    expect(decideErrorMessage(new Error("decide failed: 409")))
      .toBe("This proposal changed — reload to see the latest.");
  });

  it("shows the server's own sentence for a refused approval (floor, macros, profile)", () => {
    const sentence = "That is below your minimum of 1900 kcal a day. Choose 1900 or more.";
    expect(decideErrorMessage(new ProposalRefusedError(422, "below_floor", sentence))).toBe(sentence);
    // A 409 profile_required is not a stale proposal.
    expect(decideErrorMessage(new ProposalRefusedError(409, "profile_required",
      "Finish your profile first."))).toBe("Finish your profile first.");
  });

  it("gives a generic retry message for any other failure", () => {
    expect(decideErrorMessage(new Error("decide failed: 500")))
      .toBe("Couldn't save. Try again.");
    expect(decideErrorMessage(new Error("Needs a connection")))
      .toBe("Couldn't save. Try again.");
    expect(decideErrorMessage("not an Error instance"))
      .toBe("Couldn't save. Try again.");
  });
});

// Audit 2026-12-08 L5-1/L5-2: a proposal a newer revision replaced is refused (409 stale_proposal)
// or already rejected (409 conflict); either way the card must go away, with the server's sentence.
describe("proposalGone", () => {
  const stale = new ProposalRefusedError(409, "stale_proposal",
    "Your targets changed after this suggestion was made. A new one will follow.");

  it("drops the card for a stale proposal and for one already decided", () => {
    expect(proposalGone(stale)).toBe(true);
    expect(decideErrorMessage(stale)).toBe(stale.message);
    expect(proposalGone(new ProposalRefusedError(409, "conflict", "This proposal was already decided.")))
      .toBe(true);
  });

  it("keeps the card for a refusal the user can fix, or a failure worth retrying", () => {
    // A 409 rate_not_eligible refuses the approval but leaves the proposal pending.
    expect(proposalGone(new ProposalRefusedError(409, "rate_not_eligible",
      "Your health answers changed. A new suggestion will follow at maintenance."))).toBe(false);
    // A 409 that names no code proves nothing about the proposal's state.
    expect(proposalGone(new Error("decide failed: 409"))).toBe(false);
    expect(proposalGone(new ProposalRefusedError(409, "profile_required", "Finish your profile first.")))
      .toBe(false);
    expect(proposalGone(new ProposalRefusedError(422, "below_floor", "Below your minimum."))).toBe(false);
    expect(proposalGone(new Error("decide failed: 500"))).toBe(false);
    expect(proposalGone(new Error("Needs a connection"))).toBe(false);
  });
});
