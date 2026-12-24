// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { lbToKg } from "@/lib/health/units";
import { defaultSettings } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { WaterSettings } from "@/lib/water-client";

const water = vi.hoisted(() => ({
  read: null as unknown as WaterSettings, readWaterSettings: vi.fn(), setWaterPrefs: vi.fn(), setGoal: vi.fn() }));
vi.mock("@/lib/water-client", () => ({
  readWaterSettings: water.readWaterSettings, setWaterPrefs: water.setWaterPrefs, setGoal: water.setGoal }));
vi.mock("@/lib/today/water-and-weight", () => ({ waterGoalWeightKg: () => null }));
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), saveStore: vi.fn(),
  loadStore: () => ({ version: 1, firstOpenedAt: "2026-09-01", settings: defaultSettings(), days: {}, foods: {} }) }));

const { default: WaterSection } = await import("@/components/settings/WaterSection");
const settings = { ...defaultSettings(), weightUnit: "lb" as const };
const renderWith = (read: WaterSettings) => { water.read = read; return render(<WaterSection settings={settings} />); };
beforeEach(() => {
  water.readWaterSettings.mockImplementation(async () => water.read);
  water.setWaterPrefs.mockImplementation(async (patch) => ({ ...water.read.prefs, ...patch }));
  water.setGoal.mockImplementation(async (cups: number) => cups);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });
describe("Settings › Water", () => {
  it("shows auto goal from the weight and rewrites figures on unit change", async () => {
    renderWith({ stored: { water_goal_cups: 8, water_goal_cups_training: 8, water_goal_cups_rest: 8 },
      prefs: {}, profileWeightKg: lbToKg(215) });
    expect(await screen.findByText("From your weight (215 lb): 128 oz a day, 144 oz on training days.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Auto (from your weight)" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Cups" }));
    expect(screen.getByText("From your weight (215 lb): 16 cups a day, 18 cups on training days.")).toBeTruthy();
    expect(water.setWaterPrefs).toHaveBeenCalledExactlyOnceWith({ unit: "cups" });
  });
  it("keeps goal set by hand while advertising auto, and switches back to auto", async () => {
    renderWith({ stored: { water_goal_cups_training: 10, water_goal_cups_rest: 7 },
      prefs: { unit: "oz" }, profileWeightKg: lbToKg(215) });
    expect(await screen.findByText("Auto (from your weight) is available: 128 oz a day, 144 oz on training days.")).toBeTruthy();
    expect([screen.getByRole("group", { name: "Training days water goal" }).textContent,
      screen.getByRole("group", { name: "Rest days water goal" }).textContent])
      .toEqual([expect.stringContaining("80 oz"), expect.stringContaining("56 oz")]);
    fireEvent.click(screen.getByRole("button", { name: "Raise the training days goal" }));
    expect(water.setGoal).toHaveBeenCalledExactlyOnceWith(11, "training-10");
    expect(screen.getByText("88 oz").getAttribute("aria-live")).toBe("polite");
    fireEvent.click(screen.getByRole("button", { name: "Auto (from your weight)" }));
    await vi.waitFor(() => expect(water.setWaterPrefs).toHaveBeenCalledWith({ goal: "auto" }));
  });
  it.each([["goals that were saved but not read yet", { water_goal_cups_training: 11, water_goal_cups_rest: 7 }, []],
    ["no goals", {}, [[8, "training-10"], [8, "rest"]]]] as const)("My own goal starts from the account's %s", async (_name, stored, started) => {
    renderWith({ stored: {}, prefs: {}, profileWeightKg: null });
    water.setWaterPrefs.mockImplementation(async (patch) => { water.read = { stored, prefs: patch, profileWeightKg: null }; return patch; });
    fireEvent.click(await screen.findByRole("button", { name: "My own goal" }));
    await vi.waitFor(() => expect(water.readWaterSettings.mock.calls.length).toBeGreaterThanOrEqual(3));
    expect(water.setWaterPrefs).toHaveBeenCalledExactlyOnceWith({ goal: "manual" });
    expect(water.setGoal.mock.calls).toEqual(started);
  });
  it("shows a goal set on another device and steps on from it, but not over a tap that is still being saved", async () => {
    const goals = (training: number, rest: number): WaterSettings => ({ profileWeightKg: null, prefs: { unit: "cups", goal: "manual" },
      stored: { water_goal_cups: training, water_goal_cups_training: training, water_goal_cups_rest: rest } });
    const shown = () => ["Training days", "Rest days"].map((day) => screen.getByRole("group", { name: `${day} water goal` }).textContent);
    const cups = (...n: number[]) => n.map((v) => expect.stringContaining(`${v} cups`));
    const raise = () => fireEvent.click(screen.getByRole("button", { name: "Raise the training days goal" }));
    const sync = (row: WaterSettings) => { water.read = row; fireEvent(window, new Event(SYNCED_EVENT)); };
    renderWith(goals(10, 9)); await vi.waitFor(() => expect(shown()).toEqual(cups(10, 9)));
    sync(goals(14, 12)); await vi.waitFor(() => expect(shown()).toEqual(cups(14, 12)));
    let stored = () => {};
    water.setGoal.mockImplementation((n: number) => new Promise<number>((res) => { stored = () => { water.read = goals(n, 13); res(n); }; }));
    raise(); expect(water.setGoal).toHaveBeenLastCalledWith(15, "training-10");
    sync(goals(14, 13)); await act(async () => {}); expect(shown()).toEqual(cups(15, 12));
    raise(); expect(shown()).toEqual(cups(16, 12));
    await act(async () => { stored(); }); expect(shown()).toEqual(cups(16, 12));
    await vi.waitFor(() => expect(water.setGoal).toHaveBeenLastCalledWith(16, "training-10"));
    await act(async () => { stored(); }); await vi.waitFor(() => expect(shown()).toEqual(cups(16, 13)));
    // A tap that could not be saved gives way to the stored goal, and later syncs still show up.
    water.setGoal.mockRejectedValue(new Error("offline"));
    raise(); expect(shown()).toEqual(cups(17, 13));
    await vi.waitFor(() => expect(shown()).toEqual(cups(16, 13))); expect(screen.getByText(/Couldn't save that change/)).toBeTruthy();
    sync(goals(11, 10)); await vi.waitFor(() => expect(shown()).toEqual(cups(11, 10)));
  });
  it("starts a custom goal from auto numbers, and says 64 oz until the profile has a weight", async () => {
    renderWith({ stored: {}, prefs: {}, profileWeightKg: lbToKg(215) });
    fireEvent.click(await screen.findByRole("button", { name: "My own goal" }));
    await vi.waitFor(() => expect(water.setGoal).toHaveBeenCalledTimes(2));
    expect(water.setGoal.mock.calls).toEqual([[18, "training-10"], [16, "rest"]]);
    cleanup(); renderWith({ stored: {}, prefs: {}, profileWeightKg: null });
    expect(await screen.findByText("64 oz a day until your profile has a weight.")).toBeTruthy();
  });
});
