// @vitest-environment jsdom
/** The line under a reply that says what the coach remembered: only what the database stored, with Undo, and a question before a fact about health or people. */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoachMessageExtras } from "@/components/CoachChat";
import { toMessageView } from "@/lib/coach/message-view";
import { AccountChanged, bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const change = vi.hoisted(() => vi.fn());
vi.mock("@/lib/coach/memory-client", () => ({ changeCoachMemory: change }));
const [A, B] = ["a", "b"].map((c) => `${c.repeat(8)}-0000-4000-8000-000000000001`), OTHER = "bbbbbbbb-0000-4000-8000-00000000000b";
const note = (over = {}) => ({ id: A, op: "add", status: "kept", rev: 1, body: "Trains at noon", ...over });
const show = (tool_calls: unknown, role: "assistant" | "user" = "assistant") => {
  const message = toMessageView({ id: "m1", role, content: "Good.", seq: 2, tool_calls });
  return render(<CoachMessageExtras message={message} messages={[message]} tz="UTC" onAttachment={() => {}} onSearchManually={() => {}} onBlockStatus={() => {}} />);
};
const line = () => screen.getByRole("region", { name: "What your coach remembers" }).textContent;
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const answers = (status: string) => change.mockResolvedValueOnce({ state: "done", status, memory: { learning: true, facts: [] } });
const signIn = (user = TEST_USER) => { unbindAccount(); markAccountReady(bindAccount(user)); };
beforeEach(() => { localStorage.clear(); signIn(); change.mockReset(); });
afterEach(cleanup);

describe("what the coach remembered, under its reply", () => {
  it.each([["add", "Remembered: Trains at noonUndo"], ["replace", "Updated: Trains at noonUndo"], ["remove", "Forgotten: Trains at noonUndo"]])("says what a stored %s did", (op, text) => {
    show({ memory: [note({ op })] }); expect(line()).toBe(text);
  });
  it("says what a changed fact was before, and goes back to it", async () => {
    const calls = { memory: [note({ op: "replace", rev: 2 })], memoryWas: { [A]: { topic: "training", text: "Trains at 6 am" } } };
    answers("undone"); show(calls); expect(line()).toBe("Updated: Trains at noon (before: Trains at 6 am)Undo");
    tap("Undo: Trains at noon"); expect(await screen.findByText("Back to: Trains at 6 am")).toBe(document.activeElement); cleanup();
    show({ ...calls, memoryWas: { [A]: { topic: "secrets", text: 7 } } }); expect(line(), "broken data costs only the older words").toBe("Back to: Trains at noon".replace("Back to", "Undone"));
  });
  it("shows nothing for a fact that was not stored, for broken data, or on the person's own message", () => {
    for (const memory of [[note({ status: "changed" }), note({ status: "gone", body: null })], [note({ id: "x" }), note({ body: "" }), 7, null], "kept", {}]) {
      show({ memory }); expect(screen.queryByRole("region")).toBeNull(); cleanup();
    }
    show({ memory: [note()] }, "user"); expect(screen.queryByRole("region")).toBeNull();
  });
  it("says it when the fact was known, the list is full, or the write failed", () => {
    show({ memory: [note({ status: "known" })] }); expect(line()).toBe("Already remembered: Trains at noon"); cleanup();
    show({ memory: [note({ status: "full" })] }); expect(line()).toContain("The list of facts is full."); cleanup();
    show({ memoryTried: true }); expect(line()).toContain("That did not reach my memory.");
    expect(screen.getByRole("link").getAttribute("href")).toBe("/settings#coach-memory"); cleanup();
    show({ memoryTried: true, memory: [note()] }); expect(line()).toBe("Remembered: Trains at noonUndo");
  });
  it("undoes once, and still says so when the chat opens again", async () => {
    change.mockResolvedValueOnce({ state: "offline" }); answers("undone");
    show({ memory: [note({ rev: 3, op: "replace" })] });
    tap("Undo: Trains at noon"); expect(await screen.findByRole("alert")).toBeTruthy();
    tap("Undo: Trains at noon"); expect(await screen.findByText("Undone: Trains at noon")).toBeTruthy();
    expect(change.mock.calls.map(([, c]) => c)).toEqual([{ op: "undo", id: A, rev: 3 }, { op: "undo", id: A, rev: 3 }]);
    cleanup(); show({ memory: [note({ rev: 3, op: "replace" })] });
    expect(line()).toBe("Undone: Trains at noon"); cleanup();
    signIn(OTHER); show({ memory: [note({ rev: 3, op: "replace" })] }); expect(line(), "another account on this phone").toContain("Updated");
  });
  it("puts a forgotten fact back, and tells when a fact changed since", async () => {
    answers("kept"); show({ memory: [note({ op: "remove", rev: null })], memoryWas: { [A]: { topic: "training", text: "Trains at noon" } } }); tap("Undo: Trains at noon");
    expect(await screen.findByText("Kept: Trains at noon")).toBe(document.activeElement);
    expect(change.mock.calls[0][1]).toEqual({ op: "keep", id: A, topic: "training", text: "Trains at noon" }); cleanup();
    answers("changed"); show({ memory: [note({ id: B })] }); tap("Undo: Trains at noon");
    expect((await screen.findByText(/This fact changed since\./)).getAttribute("role")).toBe("status");
  });
  it("asks before it keeps a fact about health or people", async () => {
    const memoryAsk = [{ id: A, topic: "health", text: "Has asthma" }, { id: B, topic: "people", text: "Cooks for two sons", replaces: { id: OTHER, rev: 2 } }];
    show({ memoryAsk }); expect(line()).toContain("Shall I remember this? “Has asthma”"); expect(change).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole("button", { name: "No" })[0]); expect(screen.getByText("Not remembered.")).toBeTruthy(); expect(change).not.toHaveBeenCalled();
    change.mockResolvedValueOnce({ state: "refused", why: "food_rule" }); tap("Remember"); expect((await screen.findByRole("alert")).textContent).toContain("food rules");
    for (const [answer, words] of [[{ state: "refused", why: "number" }, "I do not keep this kind of fact."], [{ state: "off" }, "My memory is off. You can turn it on in Settings."]] as const) {
      change.mockResolvedValueOnce(answer); tap("Remember"); expect(await screen.findByText(words)).toBeTruthy();
    }
    answers("full"); tap("Remember"); expect((await screen.findByText(/^The list of facts is full/)).getAttribute("role")).toBe("alert");
    answers("kept"); tap("Remember"); await screen.findByText("Remembered:"); expect(document.activeElement?.textContent).toBe("Remembered: Cooks for two sons"); expect(line()).toBe("Not remembered.Remembered: Cooks for two sons");
    expect(change.mock.calls.at(-1)?.[1]).toEqual({ op: "keep", ...memoryAsk[1] });
    cleanup(); show({ memoryAsk }); expect(screen.queryByRole("button")).toBeNull();
  });
  it("leaves the line alone when the account changes under the tap", async () => {
    change.mockRejectedValueOnce(new AccountChanged()); show({ memory: [note()] }); tap("Undo: Trains at noon");
    expect(await screen.findByRole("button", { name: "Undo: Trains at noon" })).toBeTruthy(); expect(screen.queryByRole("alert")).toBeNull();
    change.mockImplementationOnce(async () => { signIn(OTHER); return { state: "done", status: "undone", memory: { learning: true, facts: [] } }; });
    tap("Undo: Trains at noon"); await screen.findByRole("button", { name: "Undo: Trains at noon" }); await Promise.resolve();
    expect(line(), "the answer came for the account before").toBe("Remembered: Trains at noonUndo"); expect(Object.keys(localStorage).filter((k) => k.includes("coach-memory:"))).toEqual([]);
  });
});
