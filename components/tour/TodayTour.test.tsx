// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import TodayTour, { AUTO_OPEN_DELAY_MS } from "./TodayTour";
import TourLayer from "./TourLayer";
import { TOUR_SEEN_NAME, hasSeenTour, readTourSeen } from "./tour-seen";
import SproutStage from "@/components/today/island/Sprout";
import { OFFER_MS } from "./TourOffer";
import { FINE_PET, btn, clickBtn, qBtn, qRole, reduced, renderReduced, txt } from "@/tests/helpers/coloc/components/today/_test-helpers";

type Handle = { userId: string; epoch: number };
const account = vi.hoisted(() => ({
  current: { userId: "a", epoch: 1 } as Handle | null,
  ready: new Set<(h: Handle) => void>(), gone: new Set<(h: Handle) => void>(),
}));
vi.mock("@/lib/device/account", async (orig) => ({
  ...(await orig<typeof import("@/lib/device/account")>()), currentAccountOrNull: () => account.current, assertCurrent: () => {},
  onAccountReady: (fn: (h: Handle) => void) => { account.ready.add(fn); return () => { account.ready.delete(fn); }; },
  onAccountGone: (fn: (h: Handle) => void) => { account.gone.add(fn); return () => { account.gone.delete(fn); }; },
}));
const ONBOARDED = "2026-10-08T12:00:00Z", SEEN_KEY = `smc:u:a:${TOUR_SEEN_NAME}`;
const wait = (ms = AUTO_OPEN_DELAY_MS + 50) => act(() => { vi.advanceTimersByTime(ms); });
const tour = () => qRole("dialog", "Meet JADOS");
const mount = (onboardedAt: string | null, sprout = false) =>
  renderReduced(<><TodayTour onboardedAt={onboardedAt} />{sprout && <SproutStage state={FINE_PET} glance={null} bounce={0} />}</>);
const openOffer = () => { const s = btn("Sprout. Say hello"); act(() => { s.focus(); fireEvent.click(s); }); };
const acceptOffer = () => { const o = btn("How JADOS works?"); act(() => { o.focus(); fireEvent.click(o); }); };
/** The overview is loaded when it opens for the first time. After that it is there at once. */
beforeAll(async () => {
  render(<TourLayer opening={{ origin: null, returnFocusTo: null, seq: 0 }} onClose={() => undefined} />);
  await screen.findByRole("dialog", { name: "Meet JADOS" }); cleanup();
});
beforeEach(() => {
  localStorage.clear(); account.current = { userId: "a", epoch: 1 }; account.ready.clear(); account.gone.clear(); vi.useFakeTimers();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("TodayTour", () => {
  it("opens once per account after onboarding, re-opens for another account, and waits until onboarded", () => {
    const v1 = mount(ONBOARDED); expect(tour()).toBeNull(); wait();
    expect([Boolean(tour()), Boolean(localStorage.getItem(SEEN_KEY))]).toEqual([true, true]);
    clickBtn("Skip"); v1.unmount(); const again = mount(ONBOARDED); wait(); expect(tour()).toBeNull(); again.unmount();
    account.current = { userId: "b", epoch: 2 }; const v2 = mount(null); wait(); expect(tour()).toBeNull();
    v2.rerender(reduced(<TodayTour onboardedAt={ONBOARDED} />)); wait();
    expect([Boolean(tour()), hasSeenTour({ userId: "b", epoch: 2 })]).toEqual([true, true]);
  });

  it("re-opens via companion offer, cancels auto-open on manual open, and expires the offer", () => {
    localStorage.setItem(SEEN_KEY, ONBOARDED); const v1 = mount(ONBOARDED, true); wait(); expect(tour()).toBeNull();
    openOffer(); expect([tour(), Boolean(txt("Sprout says hello back."))]).toEqual([null, true]);
    acceptOffer(); expect(tour()).toBeTruthy(); fireEvent.keyDown(document, { key: "Escape" }); act(() => { vi.runOnlyPendingTimers(); });
    openOffer(); wait(OFFER_MS + 100); act(() => { vi.runOnlyPendingTimers(); }); expect(qBtn("How JADOS works?")).toBeNull(); v1.unmount();
    localStorage.removeItem(SEEN_KEY); mount(ONBOARDED, true); wait(AUTO_OPEN_DELAY_MS / 2);
    openOffer(); acceptOffer(); expect(screen.getAllByRole("dialog")).toHaveLength(1);
    clickBtn("Skip"); const shown = screen.queryAllByRole("dialog").length; wait(AUTO_OPEN_DELAY_MS * 2);
    expect(screen.queryAllByRole("dialog").length).toBeLessThanOrEqual(Math.min(shown, 1));
  });

  it("re-checks mark, probes storage cleanly, and never auto-opens when storage.getItem/setItem throws", () => {
    expect([readTourSeen({ userId: "a", epoch: 1 }), Object.keys(localStorage).filter((k) => k.includes("probe"))])
      .toEqual(["unseen", []]);
    const v0 = mount(ONBOARDED); localStorage.setItem(SEEN_KEY, ONBOARDED);
    expect(readTourSeen({ userId: "a", epoch: 1 })).toBe("seen"); wait(); expect(tour()).toBeNull(); v0.unmount();
    for (const method of ["getItem", "setItem"] as const) {
      localStorage.clear();
      const spy = vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error("blocked"); });
      expect(readTourSeen({ userId: "a", epoch: 1 })).toBe("unknown");
      mount(ONBOARDED, true); wait(); expect(tour()).toBeNull();
      if (method === "getItem") { openOffer(); acceptOffer(); expect(tour()).toBeTruthy(); }
      spy.mockRestore(); cleanup();
    }
  });

  it("binds late accounts, unbinds on gone, and cleans up listeners on unmount", () => {
    account.current = null; const late = mount(ONBOARDED); wait(); expect([tour(), account.ready.size]).toEqual([null, 1]);
    act(() => { for (const fn of [...account.ready]) fn({ userId: "late", epoch: 3 }); }); wait();
    expect([Boolean(tour()), hasSeenTour({ userId: "late", epoch: 3 })]).toEqual([true, true]);
    late.unmount(); expect([account.ready.size, account.gone.size]).toEqual([0, 0]);
    account.current = { userId: "a", epoch: 1 }; mount(ONBOARDED);
    act(() => { for (const fn of [...account.gone]) fn({ userId: "a", epoch: 1 }); }); wait();
    expect([tour(), localStorage.getItem(SEEN_KEY)]).toEqual([null, null]);
  });
});
