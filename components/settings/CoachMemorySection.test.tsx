// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachFact, CoachMemory, MemoryChange, MemoryPattern } from "@/lib/coach/account-memory";
import type { MemoryChanged, MemoryRead } from "@/lib/coach/memory-client";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

const client = vi.hoisted(() => ({ read: vi.fn(), change: vi.fn() }));
vi.mock("@/lib/coach/memory-client", () => ({ readCoachMemory: client.read, changeCoachMemory: client.change }));
const { default: CoachMemorySection, COACH_MEMORY_COPY, FACT_REFUSED } = await import("./CoachMemorySection");

const OTHER = "bbbbbbbb-0000-4000-8000-00000000000b";
const fact = (n: number, text: string, over: Partial<CoachFact> = {}): CoachFact => ({ id: `f${n}`, topic: "life", text, basis: "typed", learnedAt: "2026-12-20T12:00:00Z", rev: 1, ...over });
const read = (facts: CoachFact[], learning = true, patterns: MemoryPattern[] = []): MemoryRead => ({ state: "read", memory: { learning, facts }, patterns });
const done = (facts: CoachFact[], status: "kept" | "known" | "full" | "changed" | "gone" = "kept", learning = true): MemoryChanged => ({ state: "done", status, memory: { learning, facts } satisfies CoachMemory });
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const sheet = () => screen.getByRole("dialog");
const write = (text: string) => fireEvent.change(within(sheet()).getByRole("textbox"), { target: { value: text } });
const sent = () => client.change.mock.calls.map(([, c]) => c as MemoryChange);
beforeEach(() => { localStorage.clear(); unbindAccount(); markAccountReady(bindAccount(TEST_USER)); client.read.mockReset(); client.change.mockReset(); });
afterEach(cleanup);

describe("Settings › What your coach knows", () => {
  it("lists each fact with its source and its day, five at first", async () => {
    client.read.mockResolvedValue(read([fact(1, "Trains at noon"), fact(2, "Works nights", { basis: "said" }), fact(3, "Skips breakfast on Fridays", { basis: "pattern" }), ...[4, 5, 6].map((n) => fact(n, `Fact ${n}`))]));
    render(<CoachMemorySection />);
    expect(await screen.findByText("Trains at noon")).toBeTruthy();
    for (const meta of ["You said this in a chat · 20 Dec 2026", "Seen in your logs · 20 Dec 2026"]) expect(screen.getByText(meta)).toBeTruthy();
    expect(screen.queryByText("Fact 6")).toBeNull();
    fireEvent.click(button("Show all 6")); expect(screen.getByText("Fact 6")).toBeTruthy();
  });
  it("adds a fact, and a second try after a lost answer keeps the same id", async () => {
    client.read.mockResolvedValue(read([]));
    client.change.mockResolvedValueOnce({ state: "failed" }).mockResolvedValueOnce(done([fact(1, "Trains at noon")]));
    render(<CoachMemorySection />);
    expect(await screen.findByText(COACH_MEMORY_COPY.empty)).toBeTruthy();
    fireEvent.click(button("Add a fact")); write("  Trains at  noon ");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    expect(await within(sheet()).findByText(COACH_MEMORY_COPY.retry)).toBeTruthy();
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Trains at noon")).toBeTruthy();
    const [first, second] = sent(); expect(first).toEqual({ op: "add", id: expect.any(String), text: "Trains at noon" }); expect(second).toEqual(first);
  });
  it("saves other words after a lost answer as a change of the stored fact", async () => {
    client.read.mockResolvedValue(read([])); render(<CoachMemorySection />); await screen.findByText(COACH_MEMORY_COPY.empty);
    client.change.mockResolvedValueOnce({ state: "failed" });
    fireEvent.click(button("Add a fact")); write("Trains at noon"); fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await within(sheet()).findByText(COACH_MEMORY_COPY.retry); const { id } = sent()[0] as { id: string };
    client.change.mockResolvedValueOnce(done([fact(1, "Trains at noon", { id })], "changed")).mockResolvedValueOnce(done([fact(1, "Trains at 1 pm", { id, rev: 2 })]));
    write("Trains at 1 pm"); fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); expect(screen.getByText("Trains at 1 pm")).toBeTruthy();
    expect(sent().slice(1)).toEqual([{ op: "add", id, text: "Trains at 1 pm" }, { op: "edit", id, rev: 1, text: "Trains at 1 pm" }]);
  });
  it("does not write over the words of another device when the first try was stored and changed there", async () => {
    client.read.mockResolvedValue(read([])); render(<CoachMemorySection />); await screen.findByText(COACH_MEMORY_COPY.empty);
    client.change.mockResolvedValueOnce({ state: "failed" });
    fireEvent.click(button("Add a fact")); write("Trains at noon"); fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    await within(sheet()).findByText(COACH_MEMORY_COPY.retry); const { id } = sent()[0] as { id: string };
    client.change.mockResolvedValueOnce(done([fact(1, "Trains at 6 am", { id, rev: 2 })], "changed")); fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Another device changed this to “Trains at 6 am”. Open it to change it again.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull(); expect(screen.getByText("Trains at 6 am")).toBeTruthy(); expect(sent()).toHaveLength(2);
  });
  it.each(["food_rule", "number", "instruction"] as const)("says why the server does not keep it: %s", async (why) => {
    client.read.mockResolvedValue(read([])); client.change.mockResolvedValueOnce({ state: "refused", why }); render(<CoachMemorySection />);
    await screen.findByText(COACH_MEMORY_COPY.empty); fireEvent.click(button("Add a fact")); write("Allergic to peanuts"); fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    expect(await within(sheet()).findByText(FACT_REFUSED[why])).toBeTruthy();
    expect(within(sheet()).getByRole<HTMLTextAreaElement>("textbox").value, "the typed words stay").toBe("Allergic to peanuts");
    expect(within(sheet()).queryByRole("link", { name: "Open your food rules" })?.getAttribute("href") ?? null).toBe(why === "food_rule" ? "/foods#avoids" : null);
  });
  it.each([[" ", "empty"], ["a".repeat(141), "long"]] as const)("does not send “%s”", async (text, why) => {
    client.read.mockResolvedValue(read([])); render(<CoachMemorySection />);
    await screen.findByText(COACH_MEMORY_COPY.empty); fireEvent.click(button("Add a fact")); write(text);
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    expect(within(sheet()).getByText(FACT_REFUSED[why])).toBeTruthy(); expect(client.change).not.toHaveBeenCalled();
  });
  it("shows a habit from the logs as a guess, and keeps it or puts it away", async () => {
    const guess = (key: string, text: string): MemoryPattern => ({ key, topic: "training", text, seen: "In 7 or more of the last 8 weeks" });
    const all = [guess("train-days:1", "Usually trains on Mondays"), guess("train-time:in the evening", "Usually trains in the evening"), guess("skips:lunch:5", "Usually skips lunch on Fridays")];
    client.read.mockResolvedValue(read([], true, all)); render(<CoachMemorySection />);
    const list = await screen.findByRole("region", { name: "Seen in your logs" }); expect(within(list).getByText(COACH_MEMORY_COPY.patterns)).toBeTruthy();
    client.change.mockResolvedValueOnce(done([fact(1, "Usually trains on Mondays", { basis: "pattern" })])).mockResolvedValueOnce(done([])).mockResolvedValueOnce(done([], "full")).mockResolvedValueOnce({ state: "failed" });
    fireEvent.click(button("Keep: Usually trains on Mondays")); await waitFor(() => expect(screen.queryByRole("button", { name: "Keep: Usually trains on Mondays" })).toBeNull());
    expect(screen.getByRole("button", { name: /^Usually trains on Mondays/ }), "now a fact").toBeTruthy();
    expect(document.activeElement, "its buttons are gone, the focus is not").toBe(screen.getByRole("heading", { name: "Seen in your logs" }));
    fireEvent.click(button("Not right: Usually trains in the evening")); await waitFor(() => expect(screen.queryByText("Usually trains in the evening")).toBeNull());
    fireEvent.click(button("Keep: Usually skips lunch on Fridays")); expect(await screen.findByText(/The list holds 60 facts/)).toBeTruthy();
    fireEvent.click(button("Keep: Usually skips lunch on Fridays")); expect(await screen.findByText(COACH_MEMORY_COPY.retry)).toBeTruthy();
    expect(screen.getByText("Usually skips lunch on Fridays"), "a guess that was not kept stays").toBeTruthy();
    client.change.mockResolvedValueOnce(done([])); fireEvent.click(button("Not right: Usually skips lunch on Fridays"));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Seen in your logs" })).toBeNull()); expect(document.activeElement?.textContent, "the last one").toBe(COACH_MEMORY_COPY.empty);
    expect(sent().slice(0, 2)).toEqual([{ op: "pattern", id: expect.any(String), key: "train-days:1", keep: true }, { op: "pattern", id: expect.any(String), key: "train-time:in the evening", keep: false }]);
  });
  it("edits and deletes one fact, and says when another device was first", async () => {
    const [old, newer] = [fact(1, "Trains at noon", { rev: 3 }), fact(1, "Trains at 6 am", { rev: 4 })];
    client.read.mockResolvedValue(read([old])); render(<CoachMemorySection />);
    client.change.mockResolvedValueOnce(done([newer], "changed")).mockResolvedValueOnce(done([]));
    fireEvent.click(await screen.findByRole("button", { name: /Trains at noon/ })); write("Trains at 8 pm");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Save" }));
    expect(await within(sheet()).findByText("Another device changed this to “Trains at 6 am”. Try again if you still want your change.")).toBeTruthy();
    expect(within(sheet()).getByRole<HTMLTextAreaElement>("textbox").value, "the typed words stay").toBe("Trains at 8 pm");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Delete" }));
    await screen.findByText(COACH_MEMORY_COPY.empty);
    expect(sent()).toEqual([{ op: "edit", id: "f1", rev: 3, text: "Trains at 8 pm" }, { op: "remove", id: "f1", rev: 4 }]);
  });
  it("deletes everything only after a yes, and switches off without deleting", async () => {
    const facts = [fact(1, "Trains at noon"), fact(2, "Works nights")];
    client.read.mockResolvedValue(read(facts)); client.change.mockResolvedValueOnce(done(facts, "kept", false)).mockResolvedValueOnce(done([], "kept", false));
    render(<CoachMemorySection />);
    const toggle = await screen.findByRole("switch", { name: "Coach memory" }); expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle); expect(await screen.findByText(COACH_MEMORY_COPY.off)).toBeTruthy();
    expect(screen.getByText("Works nights")).toBeTruthy(); expect(screen.queryByRole("button", { name: "Add a fact" })).toBeNull();
    fireEvent.click(button("Delete all")); fireEvent.click(within(sheet()).getByRole("button", { name: "Cancel" })); expect(client.change).toHaveBeenCalledTimes(1);
    fireEvent.click(button("Delete all")); fireEvent.click(within(sheet()).getByRole("button", { name: "Delete all" }));
    await waitFor(() => expect(screen.queryByText("Works nights")).toBeNull());
    expect(sent()).toEqual([{ op: "learning", on: false }, { op: "clear" }]);
  });
  it("says that it loads, and offers a retry when there is no storage, the read fails or the phone is offline", async () => {
    client.read.mockResolvedValueOnce({ state: "unavailable" });
    const none = render(<CoachMemorySection />); expect(none.container.textContent).toBe(COACH_MEMORY_COPY.loading); await screen.findByText(COACH_MEMORY_COPY.unread); none.unmount();
    client.read.mockResolvedValueOnce({ state: "failed" }).mockResolvedValueOnce({ state: "offline" }).mockResolvedValueOnce(read([fact(1, "Trains at noon")]));
    render(<CoachMemorySection />); await screen.findByText(COACH_MEMORY_COPY.unread);
    fireEvent.click(button("Try again")); await screen.findByText(COACH_MEMORY_COPY.offline);
    fireEvent.click(button("Try again")); await screen.findByText("Trains at noon");
  });
  it("drops an answer that arrives after the account changed", async () => {
    let answer: (r: MemoryRead) => void = () => {};
    client.read.mockReturnValueOnce(new Promise<MemoryRead>((r) => { answer = r; }));
    const { container } = render(<CoachMemorySection />); await waitFor(() => expect(client.read).toHaveBeenCalled());
    unbindAccount(); markAccountReady(bindAccount(OTHER)); answer(read([fact(1, "Trains at noon")]));
    await new Promise((r) => setTimeout(r, 0)); expect(container.textContent).toBe(COACH_MEMORY_COPY.loading);
  });
});
