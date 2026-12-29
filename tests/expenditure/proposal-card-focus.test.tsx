// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ProposalCard from "@/components/ProposalCard";
import type { ProposalSummary } from "@/lib/api-types";
import { proposed } from "./_fixtures";

const decide = vi.hoisted(() => vi.fn());
vi.mock("@/lib/estimator-client", async (orig) => ({ ...await orig<typeof import("@/lib/estimator-client")>(), decideProposalOnline: decide }));
afterEach(cleanup);
const PROPOSAL: ProposalSummary = { id: "p-1", weekStart: "2026-09-14", createdAt: "2026-09-14T06:00:00.000Z", status: "pending", basedOnEstimateId: "e-1", proposed: proposed() };

// A browser drops focus from a button that becomes disabled. jsdom does not, so the test drops it by hand.
it.each(["Use these", "Keep mine"])("puts focus back on %s after it fails", async (name) => {
  let fail!: (e: Error) => void;
  decide.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
  render(<ProposalCard proposal={PROPOSAL} offline={false} onDecided={vi.fn()} />);
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
  const elsewhere = document.body.appendChild(document.createElement("input"));
  elsewhere.focus();
  elsewhere.remove();
  expect(document.activeElement).toBe(document.body);
  await act(async () => { fail(new Error("no network")); });
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(document.activeElement).toBe(button);
});
