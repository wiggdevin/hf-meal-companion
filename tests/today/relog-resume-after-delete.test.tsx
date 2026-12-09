// @vitest-environment jsdom
/**
 * Fast logging (2026-11-21): a re-log tap as a batch with a receipt per entry. One frozen instant,
 * zone and account per batch; failures never hide what logged; a retry sends only what is left,
 * under the same ids; "Same as yesterday" has durable ids; a tap that finds its entry already there
 * is a replay with no Undo; Undo takes back only what the batch created and only while the server
 * still holds it at the revision and day it logged at, under the account it logged as; an undone or
 * deleted durable entry gets new ids on the next tap.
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

import { batchMessage, type RelogBatch } from "@/lib/log/relog-batch";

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



describe("L3-1 via the real useRelogBatches hook", () => {
  it("second Same as yesterday tap after a hand delete re-logs, or at least does not say Logged with Undo", async () => {
    const key = "same-as-yesterday:2026-11-21:meal-1";
    const commit = committer(() => ({ status: "ok" }));
    const { result } = renderHook(() => useRelogBatches(() => {}, { commit: commit as never,
      serverEntry: async () => "gone" as const }));
    let first: RelogBatch | null = null;
    await act(async () => { first = await result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: key }); });
    expect(first!.receipts[0].state).toBe("done");
    expect(commit).toHaveBeenCalledTimes(1);
    // Hand delete, completed online: card gone, pending record cleared (isDeleted false), server tombstone.
    state.days["2026-11-21"].extras = [];
    let second: RelogBatch | null = null;
    await act(async () => { second = await result.current.start([eggs], { at: AT, slot: "meal-1", durableKey: key }); });
    expect(state.days["2026-11-21"].extras.length === 1 || batchMessage(second!) !== "Logged.").toBe(true);
    // The fix: new ids, a new entry, and only the new batch's Undo listed.
    expect(commit).toHaveBeenCalledTimes(2);
    expect(state.days["2026-11-21"].extras).toHaveLength(1);
    expect(second!.receipts[0].entryId).not.toBe(first!.receipts[0].entryId);
    expect(result.current.batches).toHaveLength(1);
    expect(result.current.batches[0].opId).toBe(second!.opId);
  });
});
