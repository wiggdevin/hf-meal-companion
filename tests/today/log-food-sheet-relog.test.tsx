// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { FavoriteRow } from "@/lib/favorites";
import type { RelogBatch } from "@/lib/log/relog-batch";
import type { RelogStart } from "@/components/today/useRelogBatches";
import type { StoredDay } from "@/lib/types";
import { EGG, RICE, entry, item } from "../log/fast/relog-fixtures";
import { btn, click, deferred, ftxt, qbtn, txt } from "./_fixtures";

const mocked = vi.hoisted(() => ({ savedMealRefs: vi.fn(), live: true }));
const savedMealRefs = mocked.savedMealRefs;
vi.mock("@/lib/device/account", async (o) => ({
  ...(await o<typeof import("@/lib/device/account")>()), currentAccountOrNull: () => ({ userId: "u1", epoch: 1 }), isCurrent: () => mocked.live,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("@/components/Sheet", () => ({
  default: ({ children, footer }: { children: React.ReactNode; footer: React.ReactNode }) => <div>{children}{footer}</div>,
  Pill: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => <button type="button" onClick={onClick}>{children}</button>,
}));
vi.mock("@/components/CatalogSearch", () => ({ default: () => null }));
vi.mock("@/components/FavoritesStrip", () => ({
  default: ({ onPick, disabled }: { onPick: (row: FavoriteRow) => void; disabled?: boolean }) => <>
    <button type="button" disabled={disabled} onClick={() => onPick({ kind: "food", id: "f1", name: "Egg", sort: 0, foodRefId: EGG, catalogFoodId: 7 })}>Star egg</button>
    <button type="button" disabled={disabled} onClick={() => onPick({ kind: "meal", id: "m1", name: "Two eggs", sort: 1 })}>Star meal</button>
  </>,
}));
vi.mock("@/lib/log/quick-relog", async (o) => ({
  ...(await o<typeof import("@/lib/log/quick-relog")>()), savedMealRefs: (...a: unknown[]) => savedMealRefs(...a),
}));

import LogFoodSheet from "@/components/LogFoodSheet";

const eggs = entry("e1", "2026-11-20T08:00:00.000Z", [item(EGG, 100)], { name: "Two eggs" });
const bowl = entry("b1", "2026-11-19T13:00:00.000Z", [item(EGG, 50), item(RICE, 200, 2)], { name: "Rice bowl", slot: "meal-2", grams: 250 });
const DAYS: Record<string, StoredDay> = { "2026-11-19": { extras: [bowl] } as StoredDay, "2026-11-20": { extras: [eggs] } as StoredDay };
const AT = new Date(2026, 10, 21, 8, 30);
const batch = (state: "done" | "failed", message?: string) => ({
  opId: "op", at: AT.toISOString(), tz: "UTC", account: { userId: "u", epoch: 1 }, sources: [],
  receipts: [{ sourceId: "e1", entryId: "n1", itemIds: [], name: "Two eggs", date: "2026-11-21", state, message }],
  warnings: [], nutritionUnchecked: false,
}) as RelogBatch;

let savedFlag: string | undefined, onRelog: Mock<RelogStart>, onClose: Mock<() => void>;
const sheet = (withRelog = true, relogPending = false, at = AT, days = DAYS) =>
  render(<LogFoodSheet mode="food" mine={{}} slot="meal-1" at={at} onAdd={() => {}} onSomethingElse={() => {}}
    onClose={onClose} onCapture={() => {}} days={days} onRelog={withRelog ? onRelog : undefined} relogPending={relogPending} />);

beforeEach(() => {
  savedFlag = process.env.NEXT_PUBLIC_CATALOG_SEARCH; process.env.NEXT_PUBLIC_CATALOG_SEARCH = "1";
  onRelog = vi.fn<RelogStart>(async () => batch("done")); onClose = vi.fn<() => void>();
  savedMealRefs.mockReset(); mocked.live = true;
});
afterEach(() => {
  cleanup();
  if (savedFlag === undefined) delete process.env.NEXT_PUBLIC_CATALOG_SEARCH; else process.env.NEXT_PUBLIC_CATALOG_SEARCH = savedFlag;
});

describe("LogFoodSheet's one-tap re-log", () => {
  it("logs recents, Same as yesterday, and matching stars without a portion step", async () => {
    sheet(); expect(btn(/Log Rice bowl again, 2 foods, 250 g · Thu, Nov 19/)).toBeTruthy();
    click("Log Two eggs again, 2 eggs · yesterday"); await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onRelog).toHaveBeenCalledWith([eggs], { at: AT, slot: "meal-1", durableKey: undefined });
    cleanup(); sheet(); expect(txt("Same as yesterday: Copies Two eggs.")).toBeTruthy(); click("Same as yesterday");
    await waitFor(() => expect(onRelog).toHaveBeenLastCalledWith([eggs], { at: AT, slot: "meal-1", durableKey: "same-as-yesterday:2026-11-21:meal-1" }));
    cleanup(); sheet(); click("Star egg"); await waitFor(() => expect(onRelog).toHaveBeenLastCalledWith([eggs], expect.objectContaining({ slot: "meal-1" })));
    cleanup(); savedMealRefs.mockResolvedValueOnce([RICE, EGG]).mockResolvedValueOnce([RICE]);
    sheet(); click("Star meal"); await waitFor(() => expect(onRelog).toHaveBeenLastCalledWith([bowl], expect.anything()));
    expect(savedMealRefs).toHaveBeenCalledWith("m1", { userId: "u1", epoch: 1 });
    const count = onRelog.mock.calls.length; click("Star meal");
    await ftxt(/Saved meals are offered/); expect(onRelog).toHaveBeenCalledTimes(count);
  });

  it("disables controls in flight, guards saved-meal read/account switch, and hides on future days or unset onRelog", async () => {
    const gate = deferred<RelogBatch | null>(); onRelog.mockImplementationOnce(() => gate.promise);
    const view = sheet(); click(/Log Two eggs again/); click("Same as yesterday");
    await waitFor(() => expect(btn("Star egg").disabled).toBe(true));
    expect(btn("Same as yesterday").disabled && btn(/Log Rice bowl again/).disabled).toBe(true);
    expect(onRelog).toHaveBeenCalledTimes(1); view.unmount();
    await act(async () => { gate.resolve(batch("done")); }); expect(onClose).not.toHaveBeenCalled();
    onRelog.mockResolvedValueOnce(batch("failed", "The server would not take that one. Try again."));
    sheet(); click(/Log Two eggs again/); await ftxt("The server would not take that one. Try again."); expect(onClose).not.toHaveBeenCalled();
    cleanup(); const r1 = deferred<string[]>(); savedMealRefs.mockImplementationOnce(() => r1.promise); onRelog.mockClear();
    sheet(); click("Star meal"); click("Star meal"); click(/Log Two eggs again/); expect(onRelog).not.toHaveBeenCalled();
    await act(async () => { r1.resolve([RICE, EGG]); }); await waitFor(() => expect(onRelog).toHaveBeenCalledTimes(1));
    cleanup(); const r2 = deferred<string[]>(); savedMealRefs.mockImplementationOnce(() => r2.promise); onRelog.mockClear(); mocked.live = true;
    sheet(); click("Star meal"); mocked.live = false; await act(async () => { r2.resolve([RICE, EGG]); }); expect(onRelog).not.toHaveBeenCalled();
    cleanup(); sheet(true, true); expect(btn("Same as yesterday").disabled && btn(/Log Two eggs again/).disabled && btn("Star egg").disabled).toBe(true);
    cleanup(); sheet(false); expect(qbtn("Same as yesterday")).toBeNull();
    cleanup();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const future = new Date(Date.now() + 3 * 86_400_000), today = new Date();
    sheet(true, false, future, { ...DAYS, [iso(new Date(future.getTime() - 86_400_000))]: { extras: [eggs] } as StoredDay });
    expect(qbtn("Same as yesterday")).toBeNull();
    cleanup(); sheet(true, false, today, { [iso(new Date(today.getTime() - 86_400_000))]: { extras: [eggs] } as StoredDay });
    expect(btn("Same as yesterday")).toBeTruthy();
  });
});
