// @vitest-environment jsdom
/** A waiting meal moved in two time zones: Undo of the second move sends the time and zone of the first move. */
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { logLabelFood } from "@/components/LogFoodSheet.picks";
import { applyMoveEntry, undoMoveEntry } from "@/lib/coach/apply-entries";
import type { AccountHandle } from "@/lib/device/account";
import { localDateFor, type LogCommitRequest } from "@/lib/log/contract";
import { drainDeferredPicks } from "@/lib/log/picked-deferred";
import { resetFoodRefCache } from "@/lib/log-client";
import { getDay, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { makeFood } from "@/tests/today/_fixtures";

vi.mock("@/lib/supabase/client", () => {
  const offline = async () => ({ data: null, error: { message: "TypeError: Failed to fetch" } });
  return { browserClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: offline, order: offline }), order: offline }), upsert: () => ({ select: () => ({ single: offline }) }) }),
    rpc: offline,
  }) };
});

const DATE = "2026-11-02";
const OATS = makeFood("own-oats", "carb", { protein: 0.7, carbs: 3.4, fat: 0.4 }, { name: "Zed oats", updatedAt: "2026-11-01T00:00:00.000Z" });
const offline = (async () => { throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;

let h: AccountHandle, id: string;
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear(); h = await resetTestAccount(); resetFoodRefCache(); saveStore({ ...loadStore(), days: {} });
  vi.stubGlobal("fetch", offline); vi.spyOn(console, "warn").mockImplementation(() => {});
  await logLabelFood(OATS, "meal-1", new Date(`${DATE}T12:00:00.000Z`));
  id = getDay(DATE)!.extras![0].id;
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const move = async (at: string, tz: string) => {
  const result = await applyMoveEntry({ kind: "move_entry", entryId: id, at, what: "Zed oats", actionId: "a", flagged: [] } as never, { tz });
  if (result.status !== "applied" || result.token.kind !== "move_entry") throw new Error("not moved");
  return JSON.parse(JSON.stringify(result.token));
};

it("sends the zone of the time that Undo put back", async () => {
  await move("23:00", "Asia/Tokyo");
  const second = await move("09:00", "America/New_York");
  await undoMoveEntry(second);
  const sent: LogCommitRequest[] = [];
  await drainDeferredPicks(h, { mint: async () => "33333333-3333-4333-8333-333333333333", fetchImpl: (async (_url: unknown, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)) as LogCommitRequest); throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch });
  expect([sent[0].eaten_at, sent[0].tz, localDateFor(sent[0].eaten_at, sent[0].tz)]).toEqual([`${DATE}T14:00:00.000Z`, "Asia/Tokyo", DATE]);
  expect(sent[0].local_date).toBe(DATE);
});

it("changes nothing when another account is open", async () => {
  const token = await move("23:00", "Asia/Tokyo");
  await resetTestAccount("99999999-9999-4999-8999-999999999999");
  saveStore({ ...loadStore(), days: {} });
  await expect(undoMoveEntry(token)).rejects.toThrow("not on this phone");
});
