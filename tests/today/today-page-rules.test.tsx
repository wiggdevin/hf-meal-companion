// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Today from "@/app/page";
import { StampedEligibleSet } from "@/lib/foods/eligible-client";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { SUGGESTIONS_NEED_CONNECTION } from "@/lib/meals/snapshot";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { ResolvedDay, ResolvedSlot, Store } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { click, deferred, fclick, ftxt, qbtn, qtxt, ZERO_MACROS } from "./_fixtures";

const eligible = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<Set<string>> => new Set()));
const pinned = vi.hoisted(() => ({ store: null as unknown as Store, day: null as unknown as ResolvedDay }));
const resolvedWith = vi.hoisted(() => ({ values: [] as (ReadonlySet<string> | undefined)[] }));
const gate = vi.hoisted(() => ({ status: "ready" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/store", async (o) => ({ ...(await o<typeof import("@/lib/store")>()), loadStore: () => pinned.store, saveStore: () => {}, getDay: () => null }));
vi.mock("@/lib/resolve", async (o) => ({
  ...(await o<typeof import("@/lib/resolve")>()),
  resolveDay: (_s: Store, d: string, _w: number, ids?: ReadonlySet<string>) => { resolvedWith.values.push(ids); return { ...pinned.day, date: d }; },
}));
vi.mock("@/lib/foods/eligible-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/eligible-client")>()), loadEligibleLocalFoodIds: eligible }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => gate.status }));
vi.mock("@/lib/log/today-state", async (o) => ({ ...(await o<typeof import("@/lib/log/today-state")>()), savingElsewhere: async () => null }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()),
  logEntryStates: async () => ({ pending: new Set(), stale: new Set(), unsaved: new Set(), lost: new Set() }),
}));
vi.mock("@/lib/estimator-client", async (o) => ({ ...(await o<typeof import("@/lib/estimator-client")>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (o) => ({ ...(await o<typeof import("@/lib/profile/onboarding-state")>()), readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));
vi.mock("@/components/TodayDayStrip", () => ({
  default: ({ onSelect }: { onSelect: (d: string) => void }) => <>
    <button type="button" onClick={() => onSelect("2026-01-02")}>pick other date</button>
    <button type="button" onClick={() => onSelect("2026-01-03")}>pick a third date</button>
  </>,
}));

const SLOT: ResolvedSlot = {
  slot: "meal-1", label: "Meal 1", time: "12:30", eaten: false, macros: { kcal: 610, protein: 53, carbs: 79, fat: 6 },
  meal: { id: "suggested:x:meal-1", slot: "meal-1", name: "Rice bowl", components: [], macros: { kcal: 610, protein: 53, carbs: 79, fat: 6 }, prepMinutes: 0, tags: [] },
  components: [{ name: "Chicken breast", qty: 150, unit: "g", role: "protein", macros: { kcal: 248, protein: 46, carbs: 0, fat: 5 } },
    { name: "Rice", qty: 1.5, unit: "cup", role: "carb", macros: { kcal: 362, protein: 7, carbs: 79, fat: 1 } }],
};
const wait = (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const renderToday = async (slots: ResolvedSlot[] = []) => {
  const date = new Date().toISOString().slice(0, 10);
  pinned.store = { version: 1, firstOpenedAt: date, days: {}, foods: {},
    settings: { trainingKcal: null, restKcal: null, proteinG: null, proteinLocked: true, slotTimes: {}, shiftMinutes: 0, changedAt: null } };
  pinned.day = { date, dayType: "rest", isFloorDay: false, targets: null, slots, extras: [], consumed: ZERO_MACROS, waterCups: 0 };
  await act(async () => { render(<Today />); });
};
const pickOtherDate = () => { act(() => { fireEvent.click(screen.getByRole("tab", { name: "Calendar" })); }); act(() => { click("pick other date"); }); };

beforeEach(async () => {
  await resetTestAccount(); eligible.mockReset(); gate.status = "ready";
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState(null, "", "/"); resolvedWith.values.length = 0;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("Today eligible-set refreshes and date-keyed drafts", () => {
  it("debounces/coalesces date picks, replaces held ids, and surfaces errors", async () => {
    eligible.mockResolvedValueOnce(new Set(["tofu"])).mockResolvedValueOnce(new Set(["beans"]));
    await renderToday(); await waitFor(() => expect(resolvedWith.values.at(-1)?.has("tofu")).toBe(true));
    pickOtherDate(); await act(() => wait(150)); expect(eligible).toHaveBeenCalledTimes(1);
    act(() => { click("pick a third date"); }); await act(() => wait(150)); expect(eligible).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(eligible).toHaveBeenCalledTimes(2), { timeout: 2000 });
    await waitFor(() => expect(resolvedWith.values.at(-1)?.has("beans")).toBe(true));
    expect(resolvedWith.values.at(-1)?.has("tofu")).toBe(false);
    eligible.mockRejectedValueOnce(new Error("Couldn’t check your food rules. Try again."));
    act(() => { click("pick other date"); }); await waitFor(() => expect(eligible).toHaveBeenCalledTimes(3), { timeout: 2000 });
    await ftxt(/couldn’t verify your food rules/);
  });

  it("re-reads expired hard-rule boundaries on focus tick without looping", async () => {
    const until = (b: number | null) => new StampedEligibleSet(["tofu"], new Map(), "k", foodRulesEpoch(), undefined, Date.now(), undefined, new Map(), undefined, b);
    const held = until(Date.now() + 400); eligible.mockResolvedValueOnce(held).mockResolvedValue(until(null));
    await renderToday(); await waitFor(() => expect(resolvedWith.values.at(-1)).toBe(held));
    const tick = () => act(async () => { window.dispatchEvent(new Event("focus")); await wait(20); });
    await tick(); expect(eligible).toHaveBeenCalledTimes(1);
    await act(() => wait(450)); await tick(); expect(eligible).toHaveBeenCalledTimes(2); expect(resolvedWith.values.at(-1)).not.toBe(held);
    await tick(); expect(eligible).toHaveBeenCalledTimes(2);
    cleanup(); eligible.mockReset().mockImplementation(async () => until(Date.now() - 1));
    await renderToday(); await act(() => wait(100)); expect(eligible).toHaveBeenCalledTimes(2);
    await act(async () => { window.dispatchEvent(new Event("focus")); await wait(100); }); expect(eligible).toHaveBeenCalledTimes(3);
  });

  it("resets meal draft on date switch (A069) and caps sync-burst reads (P06)", async () => {
    eligible.mockResolvedValue(new Set()); await renderToday([SLOT]);
    const kcal = () => (document.querySelector("[data-meal-calories]") as HTMLElement).textContent ?? "";
    await fclick("Expand Meal 1"); await fclick("Increase Rice");
    expect(kcal()).toContain("670"); expect(qbtn("Save ingredients")).toBeTruthy();
    pickOtherDate(); await waitFor(() => expect(kcal()).toContain("610")); expect(qbtn("Save ingredients")).toBeNull();
    cleanup(); eligible.mockClear(); await renderToday(); await waitFor(() => expect(eligible).toHaveBeenCalledTimes(1));
    const hold = deferred<Set<string>>(); eligible.mockImplementation(() => hold.promise);
    act(() => { for (let i = 0; i < 5; i += 1) window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await waitFor(() => expect(eligible).toHaveBeenCalledTimes(2));
    await act(async () => { hold.resolve(new Set()); }); await waitFor(() => expect(eligible).toHaveBeenCalledTimes(3));
    await act(() => wait(50)); expect(eligible).toHaveBeenCalledTimes(3);
  });
});

describe("Today suggestions without a connection", () => {
  it.each([
    ["offline snapshot error", "ready", false, new Error(SUGGESTIONS_NEED_CONNECTION), true, false],
    ["offline starter gate", "unavailable", false, null, true, false],
    ["online starter gate", "unavailable", true, null, false, true],
    ["other read error", "ready", true, new Error("Couldn’t check your food rules. Try again."), false, true],
    ["successful read", "ready", true, null, false, false],
  ] as const)("handles %s", async (_n, gateStatus, online, err, offlineNotice, rulesNotice) => {
    gate.status = gateStatus; vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
    if (err) eligible.mockRejectedValue(err); else eligible.mockResolvedValue(new Set(["tofu"]));
    await renderToday();
    if (offlineNotice) {
      expect((await ftxt("Suggestions need a connection")).closest("[data-tone]")?.getAttribute("data-tone")).toBe("info");
      if (gateStatus === "unavailable") expect(eligible).not.toHaveBeenCalled();
    } else if (rulesNotice) await ftxt(/couldn’t verify your food rules/);
    else { await waitFor(() => expect(eligible).toHaveBeenCalled()); await act(async () => {}); }
    expect(Boolean(qtxt("Suggestions need a connection"))).toBe(offlineNotice);
    expect(Boolean(qtxt(/couldn’t verify your food rules/))).toBe(rulesNotice);
  });
});
