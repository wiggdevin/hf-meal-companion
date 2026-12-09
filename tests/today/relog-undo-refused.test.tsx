// @vitest-environment jsdom
/**
 * A re-log Undo that was reported but refused later (an offline or unsettled exact delete the server
 * turned down because another device edited the entry) puts the entry back. The receipt must give the
 * Undo back and say why, and the next "Same as yesterday" tap must find that entry, not log a second
 * one under the generation the reported Undo spent (PR #292 review, WARN relog-batch.ts:283).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useRelogBatches } from "@/components/today/useRelogBatches";
import type { LoggedFood } from "@/lib/types";
import { EGG, entry, item } from "@/tests/log/fast/relog-fixtures";

const state = vi.hoisted(() => ({
  days: {} as Record<string, { extras: LoggedFood[] }>,
  account: { userId: "u1", epoch: 1 },
  live: true,
  storage: new Map<string, string>(),
  tombstones: new Set<string>(),
  /** What the server holds per entry id; unset ids answer from the card here (rev and day). */
  server: new Map<string, { rev: number; date: string | null } | "gone" | "unreadable">(),
}));
vi.mock("@/lib/device/account", () => ({
  accountHandle: () => state.account,
  currentAccountOrNull: () => state.account,
  isCurrent: (h: { userId: string; epoch: number }) =>
    state.live && h.userId === state.account.userId && h.epoch === state.account.epoch,
}));
vi.mock("@/lib/device/account-storage", () => ({
  readAccountItem: (h: { userId: string }, name: string) => state.storage.get(`${h.userId}:${name}`) ?? null,
  writeAccountItem: (h: { userId: string }, name: string, value: string) => {
    state.storage.set(`${h.userId}:${name}`, value);
    return true;
  },
}));
vi.mock("@/lib/store", () => ({
  getDay: (date: string) => state.days[date],
  loadStore: () => ({ days: state.days }),
}));
vi.mock("@/lib/log-commit-client", () => ({
  commitLogEntry: vi.fn(),
  committedEntry: (date: string, fallback: LoggedFood) =>
    state.days[date]?.extras.find((e) => e.id === fallback.id) ?? fallback,
}));
vi.mock("@/lib/log/delete-entry", () => ({
  forgetLoggedEntry: vi.fn(),
  isDeleted: async (_h: unknown, id: string) => state.tombstones.has(id),
  readServerEntry: async (_h: unknown, id: string) => {
    const set = state.server.get(id);
    if (set) return set;
    for (const [date, day] of Object.entries(state.days)) {
      const card = day.extras.find((e) => e.id === id);
      if (card) return typeof card.rev === "number" ? { rev: card.rev, date } : "unreadable";
    }
    return "gone";
  },
}));

import { forgetLoggedEntry } from "@/lib/log/delete-entry";
import { RELOG_UNDO_REFUSED } from "@/lib/log/restore-entry";
import { CHANGED, UNDO_CONFLICT, canUndo, planRelog, runRelog, undoRelog, type RelogBatch } from "@/lib/log/relog-batch";

type Req = { entry_id: string; eaten_at: string; tz: string; local_date: string; slot: string; items: { id: string }[] };
type Opts = { optimistic: { date: string; entry: LoggedFood }; account: unknown };

const eggs = entry("eggs", "2026-11-20T08:00:00Z", [item(EGG, 150)]);
const AT = new Date("2026-11-21T12:00:00Z");

/** A commit that writes the optimistic card, as the real one does, and answers `answer(req)`. */
function committer(answer: (req: Req) => Record<string, unknown> | Error) {
  return vi.fn(async (req: Req, opts: Opts) => {
    const out = answer(req);
    if (out instanceof Error) throw out;
    const keep = ["ok", "queued", "accepted", "conflict"].includes(String(out.status));
    if (keep) {
      const day = (state.days[opts.optimistic.date] ??= { extras: [] });
      day.extras.push({ ...opts.optimistic.entry, rev: out.status === "ok" ? 3 : undefined });
    }
    return out;
  });
}

beforeEach(() => {
  state.days = {};
  state.account = { userId: "u1", epoch: 1 };
  state.live = true;
  state.storage.clear();
  state.tombstones.clear();
  state.server.clear();
});



describe("an Undo refused after it was reported", () => {
  it("gives the Undo back, says why, and the next tap logs nothing twice", async () => {
    const key = "same-as-yesterday:2026-11-21:meal-1";
    const commit = committer(() => ({ status: "ok" }));
    vi.mocked(forgetLoggedEntry).mockImplementation(async (date, id) => {
      state.days[date].extras = state.days[date].extras.filter((e) => e.id !== id);
      return "done";
    });
    const { result } = renderHook(() => useRelogBatches(() => {}, { commit: commit as never }));
    let first: RelogBatch | null = null;
    await act(async () => { first = await result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: key }); });
    const logged = state.days["2026-11-21"].extras[0];
    await act(async () => { await result.current.undo(first!.opId); });
    expect(result.current.batches[0].receipts[0].undone).toBe(true);

    // The delete settles later as a conflict: the entry comes back, edited on another device.
    state.days["2026-11-21"].extras = [{ ...logged, rev: 4 }];
    act(() => { window.dispatchEvent(new CustomEvent(RELOG_UNDO_REFUSED, { detail: { userId: "u1", entryId: logged.id } })); });
    const batch = result.current.batches[0];
    expect(batch.receipts[0].undone).toBeUndefined();
    expect(batch.note).toBe(UNDO_CONFLICT);
    expect(canUndo(batch)).toBe(true);

    await act(async () => { await result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: key }); });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(state.days["2026-11-21"].extras).toHaveLength(1);
    expect(result.current.batches).toHaveLength(1);
  });
});

describe("an unsettled re-log's Undo", () => {
  it("is aimed at the revision its create made, not at a later edit pulled onto the card", async () => {
    vi.mocked(forgetLoggedEntry).mockClear();
    const commit = committer(() => ({ status: "queued" }));
    const batch = await runRelog(await planRelog([eggs], { at: AT, slot: "meal-1" }), { commit: commit as never });
    const id = batch.receipts[0].entryId;
    expect(batch.receipts[0].rev).toBeUndefined();
    // The create settles at rev 1; another device's edit (no field the fingerprint covers) pulls in as rev 2.
    const day = state.days["2026-11-21"];
    day.extras = day.extras.map((e) => (e.id === id ? { ...e, rev: 2 } : e));
    state.server.set(id, { rev: 2, date: "2026-11-21" });

    const out = await undoRelog(batch);

    expect(forgetLoggedEntry).not.toHaveBeenCalled();
    expect(out.note).toBe(CHANGED);
  });
});
