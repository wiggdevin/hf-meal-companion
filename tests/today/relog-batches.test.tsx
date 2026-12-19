// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { LoggedFood } from "@/lib/types";
import { EGG, RICE, entry, item } from "@/tests/log/fast/relog-fixtures";
import { btn, btns, click, deferred, ftxt, qbtn, txt } from "./_fixtures";

const state = vi.hoisted(() => ({
  days: {} as Record<string, { extras: LoggedFood[] }>, account: { userId: "u1", epoch: 1 }, live: true,
  storage: new Map<string, string>(), tombstones: new Set<string>(),
  server: new Map<string, { rev: number; date: string | null } | "gone" | "unreadable">(),
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => state.account, currentAccountOrNull: () => state.account,
  isCurrent: (h: { userId: string; epoch: number }) => state.live && h.userId === state.account.userId && h.epoch === state.account.epoch,
}));
vi.mock("@/lib/device/account-storage", () => ({
  readAccountItem: (h: { userId: string }, n: string) => state.storage.get(`${h.userId}:${n}`) ?? null,
  writeAccountItem: (h: { userId: string }, n: string, v: string) => { state.storage.set(`${h.userId}:${n}`, v); return true; },
}));
vi.mock("@/lib/store", () => ({ getDay: (d: string) => state.days[d], loadStore: () => ({ days: state.days }) }));
vi.mock("@/lib/log-commit-client", () => ({
  commitLogEntry: vi.fn(),
  committedEntry: (d: string, fb: LoggedFood) => state.days[d]?.extras.find((e) => e.id === fb.id) ?? fb,
}));
vi.mock("@/lib/log/delete-entry", () => ({
  forgetLoggedEntry: vi.fn(), isDeleted: async (_h: unknown, id: string) => state.tombstones.has(id),
  readServerEntry: async (_h: unknown, id: string) => {
    const p = state.server.get(id); if (p) return p;
    for (const [d, day] of Object.entries(state.days)) {
      const c = day.extras.find((e) => e.id === id);
      if (c) return typeof c.rev === "number" ? { rev: c.rev, date: d } : "unreadable";
    }
    return "gone";
  },
}));

import RelogReceipts from "@/components/today/RelogReceipts";
import { useRelogBatches } from "@/components/today/useRelogBatches";
import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { RELOG_UNDO_REFUSED } from "@/lib/log/restore-entry";
import { batchMessage, canUndo, CHANGED, planRelog, runRelog, UNDO_CONFLICT, undoRelog, type RelogBatch, type RelogDeps } from "@/lib/log/relog-batch";
import { NUTRITION_UNCHECKED_COPY } from "@/lib/nutrition-display";

type Req = { local_date: string };
type Opts = { optimistic: { date: string; entry: LoggedFood } };
const eggs = entry("eggs", "2026-11-20T08:00:00Z", [item(EGG, 150)]);
const rice = entry("rice", "2026-11-20T13:00:00Z", [item(RICE, 200)], { name: "Rice" });
const AT = new Date("2026-11-21T12:00:00Z"), SAME_KEY = "same-as-yesterday:2026-11-21:meal-1";
let answers: Record<string, unknown>[];
const committer = (rev = 2) => vi.fn(async (req: Req, opts: Opts) => {
  const out = answers.shift() ?? { status: "ok" };
  if (["ok", "queued", "accepted", "conflict"].includes(String(out.status))) {
    (state.days[req.local_date] ??= { extras: [] }).extras.push({ ...opts.optimistic.entry, rev: out.status === "ok" ? rev : undefined });
  }
  return out;
});
const forget = vi.fn(async (d: string, id: string) => { state.days[d].extras = state.days[d].extras.filter((e) => e.id !== id); });
const cards = () => screen.queryAllByText(/Logged|Undone|did not log/).map((el) => el.closest("[data-relog-batch]") as HTMLElement);
function Harness({ onChange, commit }: { onChange: () => void; commit: ReturnType<typeof committer> }) {
  const relogs = useRelogBatches(onChange, { commit, forget } as unknown as RelogDeps);
  return <>
    <button type="button" onClick={() => void relogs.start([eggs], { at: AT, slot: "meal-1" })}>eggs</button>
    <button type="button" onClick={() => void relogs.start([rice, eggs], { at: AT, slot: "meal-2" })}>both</button>
    <button type="button" onClick={() => void relogs.start([eggs], { at: AT, slot: "meal-1", durableKey: SAME_KEY })}>same</button>
    <RelogReceipts batches={relogs.batches} isRunning={relogs.isRunning}
      onUndo={(id) => void relogs.undo(id)} onRetry={(id) => void relogs.retry(id)} onDismiss={relogs.dismiss} />
  </>;
}

beforeEach(() => {
  state.days = {}; state.account = { userId: "u1", epoch: 1 }; state.live = true;
  state.storage.clear(); state.tombstones.clear(); state.server.clear();
  answers = []; forget.mockClear(); vi.mocked(forgetLoggedEntry).mockReset();
});
afterEach(cleanup);

describe("Today's re-log receipts and safety", () => {
  it("keeps batch Undo/Dismiss independent, disables Undo in flight, retries failures, and resumes Same as yesterday", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} commit={committer()} />);
    fireEvent.click(txt("eggs")); await waitFor(() => expect(btns("Undo")).toHaveLength(1));
    fireEvent.click(txt("both")); await waitFor(() => expect(btns("Undo")).toHaveLength(2));
    expect(screen.getByRole("group", { name: "Re-logged meals" })).toBeTruthy();
    const hold = deferred();
    forget.mockImplementationOnce(async (d, id) => { await hold.promise; state.days[d].extras = state.days[d].extras.filter((e) => e.id !== id); });
    click("Undo", cards()[0]); await waitFor(() => expect(btn("Undo", cards()[0]).disabled).toBe(true));
    await act(async () => { hold.resolve(); }); await ftxt("Undone.");
    expect(btns("Undo")).toHaveLength(1); expect(txt("Logged Rice, Eggs.")).toBeTruthy();
    expect([forget.mock.calls.length, onChange.mock.calls.length]).toEqual([1, 3]);
    click("Dismiss", cards()[1]); expect(screen.queryAllByRole("button", { name: "Undo" })).toHaveLength(0);
    cleanup();
    const c = committer(); answers = [{ status: "ok" }, { status: "refused", reason: "x", message: "No." }];
    render(<Harness onChange={() => {}} commit={c} />); fireEvent.click(txt("both"));
    await ftxt("Logged Rice. Eggs did not log."); c.mockClear(); click("Try again");
    await ftxt("Logged Rice, Eggs."); expect(c).toHaveBeenCalledTimes(1); expect(qbtn("Try again")).toBeNull();
    cleanup();
    answers = [{ status: "ok", nutrition_unchecked: true }, { status: "ok", flagged: [{ path: "p", message: "blocked:gluten" }] }];
    render(<Harness onChange={() => {}} commit={committer()} />); fireEvent.click(txt("both"));
    await ftxt(/off-plan/); expect(txt(new RegExp(NUTRITION_UNCHECKED_COPY.replace(".", "\\.")))).toBeTruthy();
    cleanup();
    answers = [{ status: "refused", reason: "x", message: "No." }, { status: "ok" }];
    render(<Harness onChange={() => {}} commit={committer()} />); fireEvent.click(txt("both"));
    await ftxt("Logged Eggs. Rice did not log."); expect(txt("Rice: The server would not take that one. Try again.")).toBeTruthy();
    cleanup();
    const s = committer(); render(<Harness onChange={() => {}} commit={s} />);
    fireEvent.click(txt("same")); await waitFor(() => expect(btns("Undo")).toHaveLength(1));
    fireEvent.click(txt("same")); await waitFor(() => expect(s).toHaveBeenCalledTimes(1)); await act(async () => {});
    expect(document.querySelectorAll("[data-relog-batch]")).toHaveLength(1);
    forget.mockClear(); click("Undo"); await ftxt("Undone."); expect(forget).toHaveBeenCalledTimes(1);
  });

  it("handles hand-deleted durable re-log, refused Undo restoration, and unsettled edit conflict", async () => {
    const c1 = committer(3);
    const r1 = renderHook(() => useRelogBatches(() => {}, { commit: c1 as never, serverEntry: async () => "gone" as const }));
    let first!: RelogBatch, second!: RelogBatch;
    await act(async () => { first = (await r1.result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: SAME_KEY }))!; });
    expect(first.receipts[0].state).toBe("done"); state.days["2026-11-21"].extras = [];
    await act(async () => { second = (await r1.result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: SAME_KEY }))!; });
    expect(state.days["2026-11-21"].extras.length === 1 || batchMessage(second) !== "Logged.").toBe(true);
    expect([c1.mock.calls.length, state.days["2026-11-21"].extras.length, r1.result.current.batches.length]).toEqual([2, 1, 1]);
    expect(second.receipts[0].entryId).not.toBe(first.receipts[0].entryId);
    expect(r1.result.current.batches[0].opId).toBe(second.opId);
    cleanup(); state.days = {}; state.storage.clear();
    const c2 = committer(3);
    vi.mocked(forgetLoggedEntry).mockImplementation(async (d, id) => { state.days[d].extras = state.days[d].extras.filter((e) => e.id !== id); return "done"; });
    const r2 = renderHook(() => useRelogBatches(() => {}, { commit: c2 as never }));
    let b1!: RelogBatch;
    await act(async () => { b1 = (await r2.result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: SAME_KEY }))!; });
    const logged = state.days["2026-11-21"].extras[0];
    await act(async () => { await r2.result.current.undo(b1.opId); });
    expect(r2.result.current.batches[0].receipts[0].undone).toBe(true);
    state.days["2026-11-21"].extras = [{ ...logged, rev: 4 }];
    act(() => { window.dispatchEvent(new CustomEvent(RELOG_UNDO_REFUSED, { detail: { userId: "u1", entryId: logged.id } })); });
    expect([r2.result.current.batches[0].receipts[0].undone, r2.result.current.batches[0].note, canUndo(r2.result.current.batches[0])])
      .toEqual([undefined, UNDO_CONFLICT, true]);
    await act(async () => { await r2.result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: SAME_KEY }); });
    expect([c2.mock.calls.length, state.days["2026-11-21"].extras.length]).toEqual([1, 1]);
    state.days = {}; state.storage.clear(); vi.mocked(forgetLoggedEntry).mockReset(); answers = [{ status: "queued" }];
    const batch = await runRelog(await planRelog([eggs], { at: AT, slot: "meal-1" }), { commit: committer(3) as never });
    const id = batch.receipts[0].entryId; expect(batch.receipts[0].rev).toBeUndefined();
    state.days["2026-11-21"].extras = state.days["2026-11-21"].extras.map((e) => (e.id === id ? { ...e, rev: 2 } : e));
    state.server.set(id, { rev: 2, date: "2026-11-21" });
    expect((await undoRelog(batch)).note).toBe(CHANGED); expect(forgetLoggedEntry).not.toHaveBeenCalled();
  });
});
