// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProposalSummary } from "@/lib/api-types";
import { COMMIT_FEEDBACK_MS } from "@/components/ui/ActionFeedback";
import { proposed } from "./_fixtures";

const decideProposalOnline = vi.fn();
vi.mock("@/lib/estimator-client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  decideProposalOnline: (...args: unknown[]) => decideProposalOnline(...args),
}));
const { default: ProposalCard, deltaSentence } = await import("@/components/ProposalCard");
const { ProposalRefusedError } = await import("@/lib/estimator-client");
const PROPOSAL: ProposalSummary = { id: "p-1", weekStart: "2026-09-14",
  createdAt: "2026-09-14T06:00:00.000Z", status: "pending", basedOnEstimateId: "e-1", proposed: proposed() };
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const card = (offline = false, onDecided: (d: "approve" | "reject") => void = () => {}) =>
  render(<ProposalCard proposal={PROPOSAL} offline={offline} onDecided={onDecided} />);
const mockVibrate = () => {
  const vibrate = vi.fn(() => true);
  Object.defineProperty(window.navigator, "vibrate", { configurable: true, value: vibrate });
  return vibrate;
};

describe("ProposalCard", () => {
  afterEach(() => { cleanup(); decideProposalOnline.mockReset(); vi.useRealTimers(); });

  it.each([
    [{}, "Your training days could go to 2,250 kcal, protein unchanged."],
    [{ kcalTrain: 2150, deltaKcalTrain: -50 }, "Your training days could come down to 2,150 kcal, protein unchanged."],
    [{ deltaKcalTrain: 0, deltaKcalRest: 0 }, "Your training days stay at 2,250 kcal, protein unchanged."],
  ])("delta sentence formats %p", (over, expected) => expect(deltaSentence(proposed(over))).toBe(expected));

  it.each([
    ["pending", false, ["Your training days could go to 2,250 kcal, protein unchanged.",
      "Nothing changes until you tap.", "var(--color-feedback-pending)"], false],
    ["offline", true, ["Needs a connection"], true],
  ])("state %s: copy and disabled=%s", (_n, offline, terms, disabled) => {
    const html = renderToStaticMarkup(<ProposalCard proposal={PROPOSAL} offline={offline} onDecided={() => {}} />);
    terms.forEach((t) => expect(html).toContain(t));
    expect(/<button[^>]*\sdisabled(="")?[\s>]/.test(html)).toBe(disabled);
  });

  it("busy disables both buttons; save error alerts, re-enables and does not vibrate", async () => {
    decideProposalOnline.mockReturnValueOnce(new Promise(() => {}));
    card(); fireEvent.click(btn("Use these"));
    await waitFor(() => expect(btn("Use these").disabled).toBe(true));
    expect(btn("Keep mine").disabled).toBe(true);
    cleanup();
    const vibrate = mockVibrate();
    decideProposalOnline.mockRejectedValueOnce(new Error("decide failed: 500"));
    card(); fireEvent.click(btn("Use these"));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save. Try again.");
    expect([btn("Use these").disabled, vibrate.mock.calls.length]).toEqual([false, 0]);
  });

  it.each([
    ["stale_proposal", "Your targets changed after this suggestion was made. A new one will follow.", true],
    ["rate_not_eligible", "Your health answers changed. A new suggestion will follow at maintenance.", false],
  ])("409 %s stale check: gone=%s", async (code, sentence, gone) => {
    vi.useFakeTimers();
    const onDecided = vi.fn();
    decideProposalOnline.mockRejectedValue(new ProposalRefusedError(409, code, sentence));
    card(false, onDecided); fireEvent.click(btn("Use these"));
    await act(async () => {});
    expect(screen.getByRole("alert").textContent).toContain(sentence);
    expect([btn("Use these").disabled, onDecided.mock.calls.length]).toEqual([gone, 0]);
    await act(async () => { vi.advanceTimersByTime(COMMIT_FEEDBACK_MS); });
    if (gone) expect(onDecided).toHaveBeenCalledWith("reject"); else expect(onDecided).not.toHaveBeenCalled();
  });

  it("confirms acceptance only after server resolves and feedback timer completes", async () => {
    vi.useFakeTimers();
    const vibrate = mockVibrate(), onDecided = vi.fn();
    let settle!: () => void;
    decideProposalOnline.mockReturnValue(new Promise<void>((r) => { settle = r; }));
    card(false, onDecided); fireEvent.click(btn("Use these"));
    expect([btn("Use these").getAttribute("data-feedback-state"), vibrate.mock.calls.length]).toEqual(["pending", 0]);
    await act(async () => settle());
    expect([btn("Use these").getAttribute("data-feedback-state"), vibrate.mock.calls.length, onDecided.mock.calls.length])
      .toEqual(["success", 1, 0]);
    act(() => vi.advanceTimersByTime(COMMIT_FEEDBACK_MS - 1));
    expect(onDecided).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDecided).toHaveBeenCalledWith("approve");
  });
});
