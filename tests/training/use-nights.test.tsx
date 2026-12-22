// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNights } from "@/components/training/useNights";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";

const mocks = vi.hoisted(() => ({ fetchSleep: vi.fn() }));
vi.mock("@/lib/health/workouts-client", () => ({ fetchSleepWeek: mocks.fetchSleep }));
vi.mock("@/lib/device/account", () => ({ currentAccountOrNull: () => ({ userId: "u" }), isCurrent: () => true }));
const night = (date: string, minutes: number | null, typed?: number) => ({ date, minutes, manual: typed ? { minutes: typed } : null });
beforeEach(() => { mocks.fetchSleep.mockResolvedValue({ value: [night("2026-12-08", 420), night("2026-12-09", null, 300)], offline: false }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it("names each morning's own night, typed ones too, and reads again after one is saved", async () => {
  const { result } = renderHook(() => useNights("2026-12-10", true));
  expect(result.current("2026-12-10")).toBeUndefined();
  await waitFor(() => expect([result.current("2026-12-09"), result.current("2026-12-10"), result.current("2026-12-08")]).toEqual([420, 300, null]));
  expect(mocks.fetchSleep).toHaveBeenCalledWith({ userId: "u" }, "2026-12-10");
  mocks.fetchSleep.mockResolvedValue({ value: [night("2026-12-09", 390, 300)], offline: false });
  act(() => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); });
  await waitFor(() => expect(result.current("2026-12-10")).toBe(390));
});
it("reads nothing while body data is off", () => {
  const { result } = renderHook(() => useNights("2026-12-10", false));
  expect([result.current("2026-12-10"), mocks.fetchSleep.mock.calls.length]).toEqual([undefined, 0]);
});
it("keeps the newest answer when an older one comes back last", async () => {
  let older = (_: unknown) => {};
  mocks.fetchSleep.mockReset().mockReturnValueOnce(new Promise((done) => { older = done; })).mockResolvedValue({ value: [night("2026-12-09", 300)], offline: false });
  const { result } = renderHook(() => useNights("2026-12-10", true));
  act(() => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); });
  await waitFor(() => expect(result.current("2026-12-10")).toBe(300));
  await act(async () => { older({ value: [night("2026-12-09", 480)], offline: false }); });
  expect(result.current("2026-12-10")).toBe(300);
});
it("shows no figure when a refresh fails, rather than the one from before", async () => {
  mocks.fetchSleep.mockReset().mockResolvedValueOnce({ value: [night("2026-12-09", 480)], offline: false }).mockRejectedValue(new Error("500"));
  const { result } = renderHook(() => useNights("2026-12-10", true));
  await waitFor(() => expect(result.current("2026-12-10")).toBe(480));
  act(() => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); });
  await waitFor(() => expect(result.current("2026-12-10")).toBeUndefined());
});
