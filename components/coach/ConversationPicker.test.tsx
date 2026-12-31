// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConversationPicker, { limitLine } from "@/components/coach/ConversationPicker";
import { canShowRecord, useComposerInput } from "@/components/coach/use-composer-input";
import { filterThreads, fuzzyScore, groupOf, groupThreads, relativeTime, titleOf } from "@/components/coach/conversations/list";
import WeighInField, { SUGGESTIONS_ASK, TREND_ASK } from "@/components/coach/attachments/WeighInField";
import { WEIGH_IN_UNDO_MS, parseWeight, type WeightToken, type WeightWriter } from "@/components/coach/attachments/weigh-in";
import { CONFIRM_MS } from "@/components/ui/useButtonStatus";
import { ThreadsUnavailable, type ThreadSearchHit } from "@/lib/coach/threads-client";
afterEach(() => { cleanup(); vi.useRealTimers(); });
const btn = (n: string | RegExp) => screen.getByRole("button", { name: n });
const tap = (n: string | RegExp) => fireEvent.click(btn(n));
const txt = (s: string | RegExp) => screen.getByText(s);
const val = (n: string) => (screen.getByRole("textbox", { name: n }) as HTMLInputElement).value;
const settle = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const waitNoUndo = () => waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).toBeNull());
describe("ConversationPicker", () => {
  const NOW = new Date(2026, 9, 4, 18, 0);
  const at = (d: number) => new Date(2026, 9, 4 - d, 12, 0).toISOString();
  const thread = (id: string, title: string, d: number | null) => ({ id, title, kind: "chat", lastMessageAt: d === null ? null : at(d) });
  const THREADS = [thread("a", "Dinner ideas", 0), thread("b", "Snack swaps", 2), thread("c", "Old plan", 20), thread("d", "Empty", null)];
  const renderPicker = (over: Partial<Parameters<typeof ConversationPicker>[0]> = {}) => {
    const props = {
      mode: "conversations" as const, threads: THREADS, currentThreadId: "a", selectedSourceId: null,
      busy: false, loading: false, error: null, onSelect: vi.fn(), onNew: vi.fn(), onClose: vi.fn(),
      onRetry: vi.fn(), onDelete: vi.fn(async () => {}), onClear: vi.fn(async () => {}),
      onRename: vi.fn(async () => {}), search: vi.fn(async (): Promise<ThreadSearchHit[]> => []), now: () => NOW, ...over,
    };
    render(<ConversationPicker {...props} />); return props;
  };
  const menu = (t: string) => { tap(`More for ${t}`); return within(screen.getByRole("group", { name: `Actions for ${t}` })); };
  it("groups chats, marks current row, and opens on tap", () => {
    const props = renderPicker();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent))
      .toEqual(["Today", "This week", "Earlier", "No messages yet"]);
    expect(btn(/^Dinner ideas/).getAttribute("aria-current")).toBe("true");
    tap(/^Snack swaps/); expect(props.onSelect).toHaveBeenCalledWith("b");
  });
  it("confirms delete/clear twice, renames in place, and surfaces unavailable deletes", async () => {
    const props = renderPicker(); const del = menu("Snack swaps");
    fireEvent.click(del.getByRole("button", { name: "Delete" })); expect(props.onDelete).not.toHaveBeenCalled();
    fireEvent.click(del.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledExactlyOnceWith("b"));
    const clr = menu("Old plan"); fireEvent.click(clr.getByRole("button", { name: "Clear messages" }));
    fireEvent.click(clr.getByRole("button", { name: "Clear for good" }));
    await waitFor(() => expect(props.onClear).toHaveBeenCalledWith("c")); cleanup();
    const ren = renderPicker(); menu("Old plan"); tap("Rename");
    const name = screen.getByRole("textbox", { name: "Chat name" });
    fireEvent.change(name, { target: { value: "  Spring plan " } }); fireEvent.submit(name.closest("form")!);
    await waitFor(() => expect(ren.onRename).toHaveBeenCalledWith("c", "Spring plan")); cleanup();
    renderPicker({ onDelete: vi.fn(async () => { throw new ThreadsUnavailable(); }) });
    const ua = menu("Snack swaps"); fireEvent.click(ua.getByRole("button", { name: "Delete" }));
    fireEvent.click(ua.getByRole("button", { name: "Delete for good" }));
    expect((await screen.findByText(/arrive with the next update/)).textContent).toContain("Deleting");
  });
  it("enforces chat limit and counts deletions", () => {
    const props = renderPicker({ threads: Array.from({ length: 8 }, (_, i) => thread(String(i), `Chat ${i}`, i)), currentThreadId: "0" });
    const add = btn("New chat · make room first") as HTMLButtonElement;
    expect([add.disabled, Boolean(txt(/Delete one to start a new chat/))]).toEqual([false, true]);
    fireEvent.click(add); expect(props.onNew).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Saved conversations" }));
    expect(txt("Delete a chat to make room").closest("[role=status]")).toBeTruthy();
    expect(limitLine(15, 8))
      .toBe("You can keep 8 chats and have 15. Delete 8 to start a new chat: swipe each left, or use its … menu.");
    expect(limitLine(8, 8)).toMatch(/^You can keep 8 chats\. Delete one/);
  });
  it("filters titles immediately, searches server at 3+ chars, and handles unavailable search", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const search = vi.fn(async (): Promise<ThreadSearchHit[]> => [
      { threadId: "c", title: "Old plan", matches: [{ messageId: "m1", snippet: "…salmon and rice…", at: at(20) }] },
    ]);
    renderPicker({ search }); const field = screen.getByRole("searchbox", { name: "Search chats" });
    fireEvent.change(field, { target: { value: "sn" } });
    expect([Boolean(btn(/^Snack swaps/)), screen.queryByRole("button", { name: /^Dinner ideas/ })]).toEqual([true, null]);
    await settle(400); expect(search).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "salmon" } }); await settle(400);
    expect(search).toHaveBeenCalledWith("salmon", expect.any(AbortSignal));
    const row = await screen.findByRole("button", { name: /^Old plan/ });
    expect([row.textContent?.includes("salmon and rice"), row.querySelector("mark")?.textContent]).toEqual([true, "salmon"]);
    cleanup(); renderPicker({ search: vi.fn(async () => { throw new ThreadsUnavailable(); }) });
    fireEvent.change(screen.getByRole("searchbox", { name: "Search chats" }), { target: { value: "dinner" } });
    await settle(400);
    expect([Boolean(txt(/Searching inside messages arrives with the next update/)), Boolean(btn(/^Dinner ideas/))])
      .toEqual([true, true]);
  });
});
describe("composer input", () => {
  function Field({ onSend }: { onSend: (text: string) => void }) {
    const { input, textEvents } = useComposerInput(false, onSend); return <textarea aria-label="Message" ref={input} {...textEvents} />;
  }
  it.each([["", 0, 0, true], ["", null, null, true], ["hello", 5, 5, true], ["hello", 2, 2, false],
    ["hello", 0, 5, false], ["hello", 5, 4, false], ["hello", null, null, true]] as const)(
    "canShowRecord(%j, %s, %s) -> %s", (v, s, e, exp) => expect(canShowRecord(v, s, e)).toBe(exp));
  it("sends once on Enter and ignores Shift+Enter and IME composition", () => {
    const onSend = vi.fn(); render(<Field onSend={onSend} />);
    const el = screen.getByRole("textbox") as HTMLTextAreaElement;
    fireEvent.change(el, { target: { value: "breakfast" } });
    fireEvent.keyDown(el, { key: "Enter", shiftKey: true });
    fireEvent.compositionStart(el); fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.keyDown(el, { key: "Enter", isComposing: true });
    fireEvent.compositionEnd(el); fireEvent.keyDown(el, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(el, { key: "Enter" }); expect([onSend.mock.calls, el.value]).toEqual([[["breakfast"]], ""]);
  });
});
describe("conversations list helpers", () => {
  const NOW = new Date(2026, 9, 4, 18, 0);
  const at = (d: number, h = 0) => new Date(2026, 9, 4 - d, 18 - h, 0).toISOString();
  const tr = (id: string, title: string | null, lastMessageAt: string | null) => ({ id, title, kind: "chat", lastMessageAt });
  const iso = (m: number, d: number, h = 18, min = 0) => new Date(2026, m, d, h, min).toISOString();
  it("groups, formats relative times, keeps order, and respects DST transitions", () => {
    expect([[0, 3], [1, 0], [6, 0], [7, 0]].map(([d, h]) => groupOf(tr("a", "x", at(d, h)), NOW)))
      .toEqual(["Today", "This week", "This week", "Earlier"]);
    expect(groupOf(tr("e", "x", null), NOW)).toBe("No messages yet");
    expect([new Date(NOW.getTime() - 20_000).toISOString(), new Date(NOW.getTime() - 12 * 60_000).toISOString(),
      at(0, 3), at(1), null].map((ts) => relativeTime(tr("a", "x", ts), NOW))).toEqual(["Now", "12 min", "3 h", "Yesterday", ""]);
    expect(relativeTime(tr("a", "x", at(20)), NOW)).toMatch(/14/);
    const rows = [tr("a", "A", at(0)), tr("b", "B", at(9)), tr("c", "C", at(0, 1)), tr("d", "D", null)];
    expect(groupThreads(rows, NOW).map((s) => [s.group, s.threads.map((t) => t.id)]))
      .toEqual([["Today", ["a", "c"]], ["Earlier", ["b"]], ["No messages yet", ["d"]]]);
    expect(titleOf({ title: "  " })).toBe("Untitled chat");
    const savedTz = process.env.TZ; process.env.TZ = "America/New_York";
    try {
      const spring = new Date(2026, 2, 12, 18, 0); const autumn = new Date(2026, 10, 5, 18, 0);
      expect([new Date(2026, 2, 5).getTimezoneOffset(), spring.getTimezoneOffset()]).toEqual([300, 240]);
      expect([groupOf(tr("a", "x", iso(2, 5)), spring), groupOf(tr("b", "x", iso(2, 6)), spring),
        relativeTime(tr("c", "x", iso(2, 11, 9)), spring), groupOf(tr("d", "x", iso(9, 29)), autumn),
        groupOf(tr("e", "x", iso(9, 30)), autumn), relativeTime(tr("f", "x", iso(10, 1, 0, 30)), new Date(2026, 10, 2, 0, 15))])
        .toEqual(["Earlier", "This week", "Yesterday", "Earlier", "This week", "Yesterday"]);
    } finally { if (savedTz === undefined) delete process.env.TZ; else process.env.TZ = savedTz; }
  });
  it("scores fuzzy title matches and keeps recency order", () => {
    expect([["dinner", "What should I eat for dinner"], ["inner", "What should I eat for dinner"],
      ["chiken", "Chicken and rice"], ["CREME", "Crème brûlée ideas"], ["salmon", "Chicken and rice"],
      ["dinner", "Hi what should I replace for my lunch today? I'm getting sick of it"], ["dinner rice", "Dinner with rice"]]
      .map(([q, t]) => fuzzyScore(q, t))).toEqual([3, 2, 1, 3, null, null, 6]);
    const rows = [tr("1", "Lunch swaps", null), tr("2", "Snack for lunch", null), tr("3", "Lunchbox", null)];
    expect(["lunch", "box", "  "].map((q) => filterThreads(rows, q).map((t) => t.id))).toEqual([["1", "2", "3"], ["3"], ["1", "2", "3"]]);
  });
});
describe("WeighInField", () => {
  const token = { kind: "log_weight", date: "2026-10-04", previousLb: null, tz: "UTC" } as WeightToken;
  const makeWriter = (over: Partial<WeightWriter> = {}): WeightWriter =>
    ({ log: vi.fn(async () => ({ token, note: null })), undo: vi.fn(async () => {}), ...over });
  function Field({ w, onAsk = () => {}, initial = "80", unit = "kg" as const }: {
    w: WeightWriter; onAsk?: (text: string) => void; initial?: string; unit?: "lb" | "kg";
  }) {
    const [value, setValue] = useState(initial);
    return <WeighInField unit={unit} value={value} onValueChange={setValue} onAsk={onAsk} onClose={() => {}} writer={w} />;
  }
  const logSettled = async (over?: Partial<WeightWriter>) => {
    render(<Field w={makeWriter(over)} />); tap("Log"); await settle(CONFIRM_MS);
  };
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  it.each([["180", "lb", { kg: 180 / 2.2046226218 }], ["81,5", "kg", { kg: 81.5 }],
    ["abc", "lb", { hint: "Enter your weight in lb." }], ["900", "lb", { hint: "Enter a weight between 45 and 881 lb." }],
    ["10", "kg", { hint: "Enter a weight between 20 and 400 kg." }]] as const)(
    "parseWeight(%s, %s)", (raw, unit, expected) => expect(parseWeight(raw, unit)).toEqual(expected));
  it("logs, confirms, styles Undo/follow-ups, and undoes cleanly", async () => {
    const onAsk = vi.fn(); const w = makeWriter();
    render(<Field w={w} initial="180.4" unit="lb" onAsk={onAsk} />);
    tap("Log"); await settle(0);
    expect([vi.mocked(w.log).mock.calls, btn("Log").getAttribute("data-status")]).toEqual([[[180.4 / 2.2046226218]], "success"]);
    await settle(CONFIRM_MS);
    expect([Boolean(txt(/Logged 180\.4 lb/)), onAsk.mock.calls.length]).toEqual([true, 0]);
    const undo = btn("Undo"); expect(document.activeElement).toBe(undo);
    expect(undo.className).toMatch(/\bbtn-ghost\b/); expect(undo.className).not.toMatch(/underline/);
    for (const n of ["Your trend", "Suggestions"]) expect(btn(n).className).toMatch(/\bbtn-secondary\b.*\bbtn-sm\b/);
    tap("Your trend"); tap("Suggestions"); expect(onAsk.mock.calls).toEqual([[TREND_ASK], [SUGGESTIONS_ASK]]);
    fireEvent.click(undo); await settle(0); expect(w.undo).toHaveBeenCalledWith(token);
    await settle(CONFIRM_MS); expect(val("Weight in lb")).toBe("180.4");
  });
  it("expires Undo after 8 s, shifts focus, and resets window on relog", async () => {
    await logSettled(); const undo = btn("Undo"); fireEvent.focus(undo); undo.focus();
    await settle(WEIGH_IN_UNDO_MS + 100); expect(document.activeElement).toBe(btn("Your trend"));
    vi.useRealTimers(); await waitNoUndo(); cleanup();
    vi.useFakeTimers({ shouldAdvanceTime: true }); await logSettled(); tap("Undo"); await settle(CONFIRM_MS);
    tap("Log"); await settle(WEIGH_IN_UNDO_MS); expect(btn("Undo")).toBeTruthy();
  });
  it("leaves the chat's own buttons out where nobody can be asked, and moves the focus to Close after Undo", async () => {
    render(<WeighInField unit="kg" value="80" onValueChange={() => {}} onClose={() => {}} writer={makeWriter()} />);
    tap("Log"); await settle(CONFIRM_MS); expect(document.activeElement).toBe(btn("Undo"));
    expect(["Your trend", "Suggestions"].map((name) => screen.queryByRole("button", { name }))).toEqual([null, null]);
    await settle(WEIGH_IN_UNDO_MS + 100); expect(document.activeElement).toBe(btn("Close weigh-in"));
  });
  it("retains value on save error and keeps Undo on failed undo until retry or expiry", async () => {
    render(<Field w={makeWriter({ log: vi.fn(async () => { throw new Error("No connection. Try again."); }) })} />);
    tap("Log"); await settle(0);
    expect([screen.getByRole("alert").textContent?.includes("No connection. Try again."), val("Weight in kg")]).toEqual([true, "80"]);
    cleanup();
    const undo = vi.fn<WeightWriter["undo"]>()
      .mockRejectedValueOnce(new Error("No connection. Try again.")).mockResolvedValueOnce(undefined);
    await logSettled({ undo }); tap("Undo"); await settle(0);
    expect(screen.getByRole("alert").textContent).toContain("No connection. Try again.");
    const retry = btn("Undo");
    expect([retry.getAttribute("data-status"), retry.textContent?.includes("Try again")]).toEqual(["error", true]);
    fireEvent.click(retry); await settle(0);
    expect([undo.mock.calls.length, screen.queryByRole("alert")]).toEqual([2, null]);
    await settle(CONFIRM_MS); expect(val("Weight in kg")).toBe("80"); cleanup();
    await logSettled({ undo: vi.fn(async () => { throw new Error("Weight kept — edit it in Settings"); }) });
    tap("Undo"); await settle(0); expect(btn("Undo")).toBeTruthy();
    await settle(WEIGH_IN_UNDO_MS + 100); vi.useRealTimers(); await waitNoUndo();
    expect(screen.getByRole("alert").textContent).toContain("Weight kept — edit it in Settings");
  });
});
