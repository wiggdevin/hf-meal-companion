// @vitest-environment jsdom
/** UI audit 2026-10-18 §3 (targets and health) plus health-off probe gating (`fetchDailyIfEnabled`). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultSettings } from "@/lib/store";
import type { Settings } from "@/lib/types";

const health = vi.hoisted(() => ({ read: vi.fn(), probe: vi.fn(), daily: vi.fn() }));
vi.mock("@/lib/health/capability", () => ({
  readBodyCapability: () => health.read(), probeBodyCapability: () => health.probe() }));
vi.mock("@/lib/health-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/health-client")>()), fetchDaily: (...args: unknown[]) => health.daily(...args) }));
import { profileProgress, profileStatusLabel } from "@/components/settings/AppProfileCard";
import ScheduleSection from "@/components/settings/ScheduleSection";
import { fetchDailyIfEnabled, settingsDaily } from "@/components/settings/use-settings-controller";
import TargetModeSheet from "@/components/TargetModeSheet";

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
describe("Settings health read and rows", () => {
  it.each([
    ["disabled", null, null, 0, 0], ["unknown", "disabled", null, 0, 1],
    ["unknown", "unknown", { ok: true }, 1, 1], ["enabled", null, { ok: true }, 1, 0],
  ] as const)("fetchDailyIfEnabled read=%s probe=%s", async (cap, probeRes, expected, dailyCalls, probeCalls) => {
    health.read.mockReturnValue(cap); health.probe.mockResolvedValue(probeRes); health.daily.mockResolvedValue({ ok: true });
    expect(await fetchDailyIfEnabled({} as never, "2026-10-01", "2026-10-17")).toEqual(expected);
    expect([health.daily.mock.calls.length, health.probe.mock.calls.length]).toEqual([dailyCalls, probeCalls]);
  });
  it.each([["disabled", false, true], ["unknown", true, false]] as const)("settingsDaily cap=%s", async (cap, offline, disabled) => {
    health.read.mockReturnValue(cap); health.probe.mockRejectedValue(new Error("network"));
    expect(await settingsDaily({} as never, "a", "b")).toEqual({ response: null, fetchedAt: null, offline, disabled });
    if (disabled) expect(health.daily).not.toHaveBeenCalled();
  });
});

describe("profile card, targets sheet, and Add to Calendar", () => {
  it("fills the ring from set profile fields and gates status labels by load state", () => {
    const partial = { ...defaultSettings(), sex: "female", birthYear: 1990, heightCm: 165 } as Settings;
    expect([profileProgress(defaultSettings()), profileProgress(partial)]).toEqual([0, 50]);
    expect([profileStatusLabel(true, "loading"), profileStatusLabel(true, "ready"),
      profileStatusLabel(true, "failed"), profileStatusLabel(true, "needs_profile"), profileStatusLabel(false, "loading")])
      .toEqual([null, "Plan ready", "Targets unavailable", "No targets yet", "Setup needed"]);
  });
  it("disables Save while saving and announces errors on TargetModeSheet", () => {
    const initial = { mode: "grams" as const, kcalTrain: 2200, kcalRest: 1900,
      grams: { proteinG: 140, fatG: 70, carbG: 220 }, percent: { proteinPct: 25, fatPct: 30, carbPct: 45 } };
    const markup = renderToStaticMarkup(<TargetModeSheet initial={initial} floors={{ proteinG: 100, fatG: 40 } as never}
      saving saveError="Couldn't save" onClose={() => {}} onSave={() => {}} />);
    expect(markup).toMatch(/role="alert"[^>]*>Couldn&#x27;t save/);
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*data-status="pending"|<button[^>]*data-status="pending"[^>]*disabled=""/);
  });
  it("downloads nothing when the share sheet is dismissed", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    vi.stubGlobal("navigator", { ...navigator, share: vi.fn().mockRejectedValue(abort), canShare: () => true });
    const before = window.location.href;
    render(<ScheduleSection shiftMinutes={0} slotTimes={{}} onShiftChange={() => {}} onSlotTimeChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Add to Calendar" }));
    await waitFor(() => expect(navigator.share).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect([window.location.href, screen.queryByText(/Downloaded\./)]).toEqual([before, null]);
  });
});
