// @vitest-environment jsdom
/**
 * Render spec for the Lane 4 Body cards (tests/cards/manifest/body.ts): Liquid Dynamic Nutrition,
 * Exercise, and Sleep & recovery. Every state is a function of props, so a static render is the
 * whole card.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import LiquidDynamicCard, { formatDelta, macroRows, type LiquidDynamicCardProps }
  from "@/components/body/LiquidDynamicCard";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import { useLiquidBody } from "@/components/body/useLiquidBody";
import ExerciseSection, { parseKcal, type ExerciseSectionProps } from "@/components/body/ExerciseSection";
import SleepRecoveryCard, { hoursText, type SleepRecoveryCardProps } from "@/components/body/SleepRecoveryCard";
import { COPY } from "@/lib/nutrition/liquid-dynamic";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import type { SleepNight, Workout } from "@/lib/health/workouts";

const BASE = { kcal: 2000, protein: 140, carbs: 200, fat: 70 };
const UP = { kcal: 2200, protein: 140, carbs: 250, fat: 70 };

const RESULT: LiquidDynamicResult = {
  version: "liquid-1.0.0", date: "2026-09-15", status: "active", mode: "balanced", baseline: BASE,
  dynamic: UP, delta: { kcal: 200, protein: 0, carbs: 50, fat: 0 }, band: { low: 2100, high: 2300 },
  preview: null, recoveryState: "steady", dominantModality: "strength",
  exercise: { sessions: 1, minutes: 45, addedKcal: 200, loadKcal: 400, expectedKcal: 0 },
  week: { days: [{ date: "2026-09-14", targetKcal: 2000, intakeKcal: 1900 },
    { date: "2026-09-13", targetKcal: 2000, intakeKcal: null }], rollKcal: 50, loggedDays: 1 },
  drivers: [{ kind: "exercise", label: "Strength session", deltaKcal: 200, detail: "45 min, logged here" }],
  summary: "A strength day: more carbs to refuel.",
};

const PREFS = { enabled: true, mode: "balanced" as const, weeklyRebalance: true };

function card(props: Partial<LiquidDynamicCardProps> = {}): string {
  return renderToStaticMarkup(<LiquidDynamicCard result={RESULT} status="ready" offline={false} fetchedAt={null}
    preferences={PREFS} saving={false} onChange={() => {}} onRetry={() => {}} {...props} />);
}

const WORKOUT: Workout = { id: "w1", modality: "strength", title: null, start: "2026-09-15T21:00:00.000Z",
  end: "2026-09-15T21:45:00.000Z", tz: "UTC", activeKcal: 310, distanceM: null, avgHrBpm: null, rpe: 7,
  notes: null, source: "apple_healthkit", rev: 1 };

function exercise(props: Partial<ExerciseSectionProps> = {}): string {
  const ok = async () => true;
  return renderToStaticMarkup(<ExerciseSection workouts={[WORKOUT]} offline={false} loading={false}
    onLog={ok} onDelete={ok} onRpe={ok} {...props} />);
}

const NIGHT: SleepNight = { date: "2026-09-14", minutes: 444, source: "oura", hrv: 45, rhr: 48, readiness: 81,
  manual: null };

function sleep(props: Partial<SleepRecoveryCardProps> = {}): string {
  return renderToStaticMarkup(<SleepRecoveryCard nights={[NIGHT]} today="2026-09-15" recovery="primed" offline={false}
    loading={false} onLog={async () => true} {...props} />);
}

describe("LiquidDynamicCard", () => {
  it("loading: says it is reading today", () => {
    expect(card({ result: null, status: "loading" })).toContain("Reading today");
  });

  it("error: offers a retry and never renders stale active numbers even if result is passed", () => {
    const emptyErr = card({ result: null, status: "error" });
    expect(emptyErr).toContain("Try again");
    const staleErr = card({ result: RESULT, status: "error" });
    expect(staleErr).toContain("Try again");
    expect(staleErr).not.toContain("2,200 kcal");
    expect(staleErr).not.toContain("Plan 2,000 kcal");
    expect(staleErr).not.toContain("Balanced");
  });

  it("needs profile: one line and no numbers", () => {
    const html = card({ result: { ...RESULT, status: "needs_profile", baseline: null, dynamic: null,
      delta: null, band: null, summary: COPY.needsProfile } });
    expect(html).toContain(COPY.needsProfile);
    expect(html).not.toContain("kcal");
  });

  it("held: neutral copy, no numbers, no toggle and no mode", () => {
    const html = card({ result: { ...RESULT, status: "held", baseline: null, dynamic: null, delta: null, band: null,
      week: { days: [], rollKcal: 0, loggedDays: 0 }, drivers: [], summary: COPY.held } });
    expect(html).toContain(COPY.held);
    expect(html).not.toMatch(/kcal|Turn on|Turn off|Balanced|Why today/);
  });

  it("off preview: the overlay is labelled a preview with a turn-on switch", () => {
    const html = card({ preferences: { ...PREFS, enabled: false }, result: { ...RESULT, status: "off",
      dynamic: null, delta: null, band: null, summary: COPY.off,
      preview: { dynamic: UP, delta: RESULT.delta!, band: RESULT.band! } } });
    expect(html).toContain("Preview");
    expect(html).toContain("Turn on daily adjustments");
    expect(html).not.toContain("Why today adjusted");
  });

  it("active: baseline beside the day's figure, the week strip and the why", () => {
    const html = card();
    expect(html).toContain("Plan 2,000 kcal");
    expect(html).toContain("2,200 kcal");
    expect(html).toContain("bg-gauge-protein");
    expect(html).toContain("1 of 2 days logged");
    expect(html).toContain("Why today adjusted");
    expect(html).toContain("Turn off daily adjustments");
  });

  it("offline: shows the age of the cached answer", () => {
    expect(card({ offline: true, fetchedAt: new Date().toISOString() })).toContain("Offline");
  });

  it("helpers: rows scale to the larger figure and deltas carry a sign", () => {
    const rows = macroRows(BASE, UP);
    expect(rows.find((r) => r.key === "kcal")).toMatchObject({ delta: 200, width: 100 });
    expect(formatDelta(-50, "kcal")).toBe("−50 kcal");
    expect(formatDelta(0, "g")).toBe("no change");
  });
});

describe("ExerciseSection", () => {
  it("loading: before the first read", () => {
    expect(exercise({ workouts: null, loading: true })).toContain("Loading your sessions");
  });

  it("empty: no sessions this week, with the logger", () => {
    const html = exercise({ workouts: [] });
    expect(html).toContain("No sessions this week");
    expect(html).toContain("Log a session");
  });

  it("populated: the week summary, a source badge and the recent list", () => {
    const html = exercise();
    expect(html).toContain("1</span> session");
    expect(html).toContain("Apple Health");
    expect(html).toContain("Remove session");
  });

  it("renders unknown week energy as an em dash, never 0, and keeps a measured zero as 0", () => {
    const unknownHtml = exercise({ workouts: [{ ...WORKOUT, activeKcal: null }] });
    expect(unknownHtml).toContain("—</span> kcal");
    expect(unknownHtml).not.toContain("0</span> kcal");
    const zeroHtml = exercise({ workouts: [{ ...WORKOUT, activeKcal: 0 }] });
    expect(zeroHtml).toContain("0</span> kcal");
  });

  it("offline: the cached list without the logger", () => {
    const html = exercise({ offline: true });
    expect(html).toContain("Offline");
    expect(html).not.toContain("Log a session");
  });

  it("kcal entry accepts whole numbers in range only", () => {
    expect(parseKcal("250")).toBe(250);
    expect(parseKcal("")).toBeNull();
    expect(parseKcal("-3")).toBeNull();
    expect(parseKcal("abc")).toBeNull();
  });
});

describe("SleepRecoveryCard", () => {
  it("loading: before the first read", () => {
    expect(sleep({ nights: null, loading: true })).toContain("Loading your nights");
  });

  it("empty: no nights this week, with the hand log", () => {
    const html = sleep({ nights: [], recovery: null });
    expect(html).toContain("No sleep recorded");
    expect(html).toContain("No read yet");
  });

  it("populated: last night, HRV, heart rate, readiness and the badge", () => {
    const html = sleep();
    expect(html).toContain(hoursText(444));
    expect(html).toContain("45 ms");
    expect(html).toContain("48 bpm");
    expect(html).toContain("Primed");
    expect(html).toContain("never lowers what you eat");
  });

  it("only calls a night last night when it began yesterday or today (JE-019)", () => {
    expect(sleep()).toContain("Last night · Oura");
    expect(sleep({ today: "2026-09-14" })).toContain("Last night · Oura");
    const old = sleep({ today: "2026-09-16" });
    expect(old).toContain("Night of Mon, Sep 14 · Oura");
    expect(old).not.toContain("Last night ·");
  });

  it("offline: the cached nights without the hand log", () => {
    const html = sleep({ offline: true });
    expect(html).toContain("Offline");
    expect(html).not.toContain("Log last night");
  });
});

describe("useLiquidBody refresh failures", () => {
  afterEach(() => {
    cleanup();
    unbindAccount();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("clears stale active dynamic state on a transient 503 refresh failure", async () => {
    bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    let failDynamic = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/nutrition/dynamic/preferences")) {
        return new Response(JSON.stringify(PREFS), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/nutrition/dynamic")) {
        if (failDynamic) {
          return new Response(JSON.stringify({ error: "rate_limit_unavailable" }),
            { status: 503, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify(RESULT), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/health/workouts")) {
        return new Response(JSON.stringify({ workouts: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/health/sleep")) {
        return new Response(JSON.stringify({ nights: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 404 });
    });

    const { result } = renderHook(() => useLiquidBody());
    await waitFor(() => expect(result.current.dynamicStatus).toBe("ready"));
    expect(result.current.dynamic?.value?.dynamic?.kcal).toBe(2200);

    failDynamic = true;
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await waitFor(() => expect(result.current.dynamicStatus).toBe("error"));
    expect(result.current.dynamic).toBeNull();
  });

  it("JE-003 a second tap after a lost answer re-sends the same workout, and the next log is a new one", async () => {
    bindAccount("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body),
      { status, headers: { "content-type": "application/json" } });
    const posts: { requestId: string; start: string; end: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/health/workouts") && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        if (posts.length === 1) throw new TypeError("the answer was lost");
        return json({ workout: WORKOUT });
      }
      if (url.includes("/api/health/workouts")) return json({ workouts: [] });
      if (url.includes("/api/health/sleep")) return json({ nights: [] });
      return json(url.includes("preferences") ? PREFS : RESULT);
    });
    const { result } = renderHook(() => useLiquidBody());
    await waitFor(() => expect(result.current.dynamicStatus).toBe("ready"));
    const log = () => result.current.logWorkout({ modality: "strength", minutes: 45, activeKcal: null, rpe: 7 });
    let saved: boolean[] = [];
    await act(async () => { saved = [await log(), await log(), await log()]; });
    expect(saved).toEqual([false, true, true]);
    expect(posts[1]).toEqual(posts[0]);
    expect(posts[2].requestId).not.toBe(posts[0].requestId);
  });

  it("NativeAppleHealthCard hidden on web renders nothing without the iOS bridge", () => {
    const { container } = render(<NativeAppleHealthCard />);
    expect(container.firstChild).toBeNull();
  });

  it("NativeAppleHealthCard ready state connects and syncs through the iOS bridge", () => {
    const authorizeHealth = vi.fn();
    const syncHealth = vi.fn();
    const getHealthStatus = vi.fn();
    window.jadasNative = { isNativeIOS: true, authorizeHealth, syncHealth, getHealthStatus };
    try {
      render(<NativeAppleHealthCard />);
      expect(screen.getByText("Apple Health")).toBeTruthy();
      expect(getHealthStatus).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Connect Apple Health" }));
      expect(authorizeHealth).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
      expect(syncHealth).toHaveBeenCalledTimes(1);
    } finally {
      delete window.jadasNative;
    }
  });

  it("NativeAppleHealthCard connected and syncing states reflect native HealthKit events", async () => {
    window.jadasNative = { isNativeIOS: true, getHealthStatus: vi.fn() };
    try {
      render(<NativeAppleHealthCard />);
      await act(async () => {
        window.dispatchEvent(new CustomEvent("jadas:health-status", {
          detail: { authorized: true, syncing: true, status: "Syncing…" },
        }));
      });
      expect(screen.getByText("Connected")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Syncing…" })).toBeTruthy();
    } finally {
      delete window.jadasNative;
    }
  });
});
