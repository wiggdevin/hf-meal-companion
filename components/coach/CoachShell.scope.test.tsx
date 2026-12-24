// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import type { CoachAttachment } from "@/lib/coach/attachments";
import { bindAccount, unbindAccount } from "@/lib/device/account";
const mocks = vi.hoisted(() => ({ postTurn: vi.fn(), postAttachmentTurn: vi.fn(), readShownDay: vi.fn(), readTrainingPlan: vi.fn() }));
vi.mock("@/lib/coach/shown-day-client", () => ({ readShownDay: mocks.readShownDay }));
vi.mock("@/lib/coach/training-plan-client", () => ({ readTrainingPlan: mocks.readTrainingPlan }));
vi.mock("@/lib/coach-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/coach-client")>()),
  postTurn: mocks.postTurn, postAttachmentTurn: mocks.postAttachmentTurn,
  getThread: vi.fn(() => new Promise(() => {})), readCache: () => ({ messages: [], actions: [] }), writeCache: vi.fn(),
}));
afterEach(() => { cleanup(); mocks.postTurn.mockReset(); mocks.postAttachmentTurn.mockReset(); });
const scope = { kind: "page", page: "today", date: "2026-10-04" } as const;
const cap = { kind: "capture", v: 1, method: "photo", mediaPath: "u/1/p.jpg", localDate: "2026-10-04", slot: "meal-1" } as CoachAttachment;
const mount = (s?: typeof scope, fill?: "parent") => render(
  <CoachShell userId="user-1" threadId={null} scope={s} fill={fill} onOpenDraft={() => undefined} onThreadSaved={() => undefined}
    toolbar={(c) => <button type="button" onClick={() => void c.sendAttachment(cap, "Sent a photo")}>Attach</button>} />);
const send = (text: string) => act(() => { window.dispatchEvent(new CustomEvent("coach:dock-submit", { detail: { text } })); });
describe("CoachShell turn scope", () => {
  it("sends page scope on typed and attachment turns, omits scope when unset", async () => {
    mocks.postTurn.mockReturnValue(new Promise(() => {})); mocks.postAttachmentTurn.mockReturnValue(new Promise(() => {}));
    mount(scope, "parent"); send("Move lunch to 1 pm");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    expect(mocks.postTurn.mock.calls[0][0]).toMatchObject({ text: "Move lunch to 1 pm", scope });
    expect(screen.getByTestId("coach-shell").getAttribute("data-fill")).toBe("parent"); cleanup();
    mount(scope); fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    await waitFor(() => expect(mocks.postAttachmentTurn).toHaveBeenCalledTimes(1));
    expect(mocks.postAttachmentTurn.mock.calls[0][0]).toMatchObject({ attachment: cap, scope }); cleanup();
    mount(); send("Hi"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect("scope" in mocks.postTurn.mock.calls[1][0]).toBe(false);
  });
  it("sends the meals on screen with a question, for the day that is open", async () => {
    unbindAccount(); const account = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), shownDay = { date: "2026-10-04", slots: [] };
    mocks.postTurn.mockReturnValue(new Promise(() => {})); mocks.readShownDay.mockResolvedValueOnce(shownDay).mockResolvedValueOnce(undefined);
    mount(scope); send("What is for dinner?");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    expect(mocks.readShownDay).toHaveBeenCalledWith(account, "2026-10-04"); expect(mocks.postTurn.mock.calls[0][0]).toMatchObject({ shownDay }); cleanup();
    mount(scope); send("What is for dinner?"); await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(2));
    expect("shownDay" in mocks.postTurn.mock.calls[1][0]).toBe(false); unbindAccount();
  });
  it("sends the training plan of the phone with a question, from today and not from the day that is open", async () => {
    unbindAccount(); const account = bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), trainingPlan = { days: [], workouts: [] };
    // Noon in London is the next day in Auckland.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-10T12:00:00Z") }); vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: "Pacific/Auckland" } as Intl.ResolvedDateTimeFormatOptions);
    mocks.postTurn.mockReturnValue(new Promise(() => {})); mocks.readTrainingPlan.mockReturnValueOnce(trainingPlan);
    mount(scope); send("What do I train on Friday?");
    await waitFor(() => expect(mocks.postTurn).toHaveBeenCalledTimes(1));
    expect(mocks.postTurn.mock.calls[0][0]).toMatchObject({ trainingPlan });
    expect(mocks.readTrainingPlan).toHaveBeenCalledWith(account, "2026-10-11"); vi.useRealTimers(); vi.restoreAllMocks();
    unbindAccount();
  });
});
