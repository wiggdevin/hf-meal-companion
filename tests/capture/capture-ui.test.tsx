// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { saveDraft } from "@/lib/capture/drafts";
import type { ProposeResponse } from "@/lib/capture/types";
import { TEST_USER } from "@/tests/helpers/account";
import { captureProposal } from "@/tests/coach/editors/fixtures";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
const capture = vi.hoisted(() => ({ commit: vi.fn() }));
vi.mock("@/lib/capture-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/capture-client")>(), commitDraft: capture.commit,
}));
const { default: CaptureSheet } = await import("@/components/CaptureSheet");
const { default: CaptureConfirm } = await import("@/components/CaptureConfirm");

const noop = () => {};
const NOTICE = /keep medicines, prescriptions and labels/i;
const EMPTY: ProposeResponse = { draftId: "3b1f0c62-3d2c-4a52-9a1e-0c2f5d8a7b11", method: "photo",
  notes: [], spend: { usedToday: 1, softCap: 20 }, items: [] };
const MATCHED: ProposeResponse = { ...EMPTY, items: [{ seq: 1, label: "Banana, raw",
  foodRefId: "11111111-1111-4111-8111-111111111111", catalogFoodRevisionId: 910, grams: 120, qty: 1,
  unit: "each", portionId: null, confidence: 0.9, policy: { verdict: "allowed" }, alternatives: [], autoResolved: true }] };

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); capture.commit.mockReset().mockResolvedValue({ status: "queued" }); });
afterEach(() => { cleanup(); unbindAccount(); });

describe("a meal that was typed again", () => {
  const E1 = "99999999-9999-4999-8999-999999999999";
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const sent = (fetchFn: ReturnType<typeof vi.fn>) => fetchFn.mock.calls.map(([, init]) => { const { text, again } = JSON.parse(String((init as RequestInit).body)); return [text, again]; });
  const type = async (text: string) => {
    fireEvent.change(screen.getByLabelText("What you ate"), { target: { value: text } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Check it" })); });
  };
  const again = () => screen.queryByRole("button", { name: "I had it again" });
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it("says that it is logged, and one tap opens a new draft that saves as a new entry", async () => {
    // The first draft is still on this phone, as after a lost answer: its save would only repeat the first meal.
    saveDraft({ ...MATCHED, draftId: "old" }, undefined, undefined, "text:two eggs");
    let answer!: (r: Response) => void;
    const fetchFn = vi.fn().mockResolvedValueOnce(json(409, { error: "duplicate_request", message: "", aiCallId: null, entryId: E1 }))
      .mockImplementationOnce(() => new Promise<Response>((r) => { answer = r; }));
    vi.stubGlobal("fetch", fetchFn);
    render(<CaptureSheet open initialMode="text" slot="meal-2" onClose={noop} onLogged={noop} onOpenSearch={noop} />);
    await type("two eggs");
    expect(screen.getByText("You logged this a few minutes ago.")).toBeTruthy();
    const tap = again()!;
    await act(async () => { fireEvent.click(tap); fireEvent.click(tap); });
    expect([again(), sent(fetchFn)]).toEqual([null, [["two eggs", undefined], ["two eggs", E1]]]);
    await act(async () => { answer(json(200, { ...MATCHED, method: "text", draftId: "new" })); });
    await act(async () => { fireEvent.click(screen.getAllByRole("button").find((b) => /^(Log it|Save \d)/.test(b.textContent ?? ""))!); });
    const [draft, , ctx] = capture.commit.mock.calls[0] as [ProposeResponse, unknown, { entryId: string }];
    expect([capture.commit.mock.calls.length, draft.draftId, ctx.entryId === E1]).toEqual([1, "new", false]);
  });
  it("takes the offer away when the words change, and asks to wait while the first one still runs", async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(json(409, { error: "duplicate_request", message: "", aiCallId: null, entryId: E1 }))
      .mockResolvedValueOnce(json(409, { error: "duplicate_request", message: "", aiCallId: null }));
    vi.stubGlobal("fetch", fetchFn);
    render(<CaptureSheet open initialMode="text" slot="meal-2" onClose={noop} onLogged={noop} onOpenSearch={noop} />);
    await type("two eggs");
    expect(again()).toBeTruthy();
    await type("three eggs");
    expect(sent(fetchFn)).toEqual([["two eggs", undefined], ["three eggs", undefined]]);
    expect([again(), screen.queryByText("You logged this a few minutes ago.")]).toEqual([null, null]);
    expect(screen.getByText("You just sent this. Try again in a moment.")).toBeTruthy();
  });
  it("keeps the words as they were sent until the answer is here, so the offer is about the words in the box", async () => {
    let answer!: (r: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => { answer = r; })));
    render(<CaptureSheet open initialMode="text" slot="meal-2" onClose={noop} onLogged={noop} onOpenSearch={noop} />);
    const box = screen.getByLabelText<HTMLTextAreaElement>("What you ate");
    await type("two eggs");
    expect([box.readOnly, again()]).toEqual([true, null]);
    await act(async () => { answer(json(409, { error: "duplicate_request", message: "", aiCallId: null, entryId: E1 })); });
    expect([box.readOnly, box.value, again() !== null]).toEqual([false, "two eggs", true]);
  });
});

describe("CaptureSheet and CaptureConfirm UI", () => {
  it("commits past-day time/slot and edited time/name, and shows privacy notice only for cameras", async () => {
    const at = new Date("2026-10-05T08:30:00");
    render(<CaptureSheet open initialMode="confirm" initialDraft={captureProposal} at={at} slot="meal-2"
      onClose={noop} onLogged={noop} onOpenSearch={noop} />);
    const logBtn = () => screen.getAllByRole("button").find((b) => /^(Log it|Save \d)/.test(b.textContent ?? ""))!;
    await act(async () => { fireEvent.click(logBtn()); });
    const ctx1 = capture.commit.mock.calls[0][2] as { eatenAt?: Date; slot: string };
    expect([capture.commit.mock.calls.length, ctx1.eatenAt?.getTime(), ctx1.slot]).toEqual([1, at.getTime(), "meal-2"]);
    capture.commit.mockClear();
    const time = screen.getByLabelText("Eaten at") as HTMLInputElement;
    expect(time.value).toBe("08:30");
    fireEvent.change(time, { target: { value: "07:45" } });
    fireEvent.change(screen.getByLabelText("Meal name"), { target: { value: "Early oats" } });
    await act(async () => { fireEvent.click(logBtn()); });
    const ctx2 = capture.commit.mock.calls[0][2] as { eatenAt?: Date; title?: string };
    expect([ctx2.eatenAt?.getTime(), ctx2.title]).toEqual([new Date("2026-10-05T07:45:00").getTime(), "Early oats"]);
    for (const [mode, btn, copy, shown] of [
      ["photo", "Photograph the plate", null, true], ["label", "Scan the label", "Photograph the nutrition panel.", true],
      ["text", null, null, false], ["voice", null, null, false],
    ] as const) {
      cleanup();
      render(<CaptureSheet open initialMode={mode} onClose={noop} onLogged={noop} onOpenSearch={noop} />);
      if (btn) expect(screen.getByRole("button", { name: btn })).toBeTruthy();
      if (copy) expect(screen.getByText(copy)).toBeTruthy();
      expect(screen.queryByText(NOTICE) !== null).toBe(shown);
    }
  });
  it("offers Search manually when empty or after removing all items, only when callback exists", () => {
    const onSearch = vi.fn();
    render(<CaptureConfirm draft={EMPTY} saving={false} onSave={vi.fn()} onDismiss={vi.fn()} onSearchManually={onSearch} />);
    expect(screen.getByText(/Nothing came back to check/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Search manually" }));
    expect(onSearch).toHaveBeenCalledOnce();
    cleanup();
    render(<CaptureConfirm draft={MATCHED} saving={false} onSave={vi.fn()} onDismiss={vi.fn()} onSearchManually={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Search manually" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("button", { name: "Search manually" })).toBeTruthy();
    cleanup();
    render(<CaptureConfirm draft={EMPTY} saving={false} onSave={vi.fn()} onDismiss={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Search manually" })).toBeNull();
  });
});
