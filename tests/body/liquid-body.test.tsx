// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import LiquidDynamicCard, { formatDelta, macroRows, type LiquidDynamicCardProps } from "@/components/body/LiquidDynamicCard";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import LiquidBody from "@/components/body/LiquidBody";
import { useLiquidBody } from "@/components/body/useLiquidBody";
import ExerciseSection, { parseKcal, type ExerciseSectionProps } from "@/components/body/ExerciseSection";
import SleepRecoveryCard, { hoursText, type SleepRecoveryCardProps } from "@/components/body/SleepRecoveryCard";
import { COPY } from "@/lib/nutrition/liquid-dynamic";
import type { LiquidDynamicResult } from "@/lib/nutrition/liquid-dynamic-types";
import type { SleepNight, Workout } from "@/lib/health/workouts";
import { expectText, jsonRes, TEST_UID } from "./_fixtures";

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
const WORKOUT: Workout = {
  id: "w1", modality: "strength", title: null, start: "2026-09-15T21:00:00.000Z",
  end: "2026-09-15T21:45:00.000Z", tz: "UTC", activeKcal: 310, distanceM: null, avgHrBpm: null,
  rpe: 7, notes: null, source: "apple_healthkit", rev: 1,
};
const NIGHT: SleepNight = {
  date: "2026-09-14", minutes: 444, source: "oura", hrv: 45, rhr: 48, readiness: 81, manual: null,
};
const ok = async () => true;
const card = (props: Partial<LiquidDynamicCardProps> = {}) => renderToStaticMarkup(
  <LiquidDynamicCard result={RESULT} status="ready" offline={false} fetchedAt={null}
    preferences={PREFS} saving={false} onChange={() => {}} onRetry={() => {}} {...props} />);
const exercise = (props: Partial<ExerciseSectionProps> = {}) => renderToStaticMarkup(
  <ExerciseSection workouts={[WORKOUT]} offline={false} loading={false} onLog={ok} onDelete={ok} onRpe={ok} {...props} />);
const sleep = (props: Partial<SleepRecoveryCardProps> = {}) => renderToStaticMarkup(
  <SleepRecoveryCard nights={[NIGHT]} today="2026-09-15" recovery="primed" offline={false} loading={false} onLog={ok} {...props} />);

function mockLiquidFetch(opts: { shouldFail?: () => boolean; onPost?: (init?: RequestInit) => Response } = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("/api/health/workouts") && init?.method === "POST" && opts.onPost) return opts.onPost(init);
    if (url.includes("/api/nutrition/dynamic/preferences")) return jsonRes(PREFS);
    if (url.includes("/api/nutrition/dynamic")) {
      return opts.shouldFail?.() ? jsonRes({ error: "rate_limit_unavailable" }, 503) : jsonRes(RESULT);
    }
    if (url.includes("/api/health/workouts")) return jsonRes({ workouts: [] });
    if (url.includes("/api/health/sleep")) return jsonRes({ nights: [] });
    return new Response("{}", { status: 404 });
  });
}

describe("LiquidDynamicCard, ExerciseSection, and SleepRecoveryCard", () => {
  it.each([
    ["loading", { result: null, status: "loading" as const }, ["Reading today"], []],
    ["error empty", { result: null, status: "error" as const }, ["Try again"], []],
    ["error hides stale active", { result: RESULT, status: "error" as const },
      ["Try again"], ["2,200 kcal", "Plan 2,000 kcal", "Balanced"]],
    ["needs profile", { result: { ...RESULT, status: "needs_profile" as const, baseline: null, dynamic: null,
      delta: null, band: null, summary: COPY.needsProfile } }, [COPY.needsProfile], ["kcal"]],
    ["held", { result: { ...RESULT, status: "held" as const, baseline: null, dynamic: null, delta: null,
      band: null, week: { days: [], rollKcal: 0, loggedDays: 0 }, drivers: [], summary: COPY.held } },
      [COPY.held], [/kcal|Turn on|Turn off|Balanced|Why today/]],
    ["off preview", { preferences: { ...PREFS, enabled: false }, result: { ...RESULT, status: "off" as const,
      dynamic: null, delta: null, band: null, summary: COPY.off,
      preview: { dynamic: UP, delta: RESULT.delta!, band: RESULT.band! } } },
      ["Preview", "Turn on daily adjustments"], ["Why today adjusted"]],
    ["active", {}, ["Plan 2,000 kcal", "2,200 kcal", "bg-gauge-protein", "1 of 2 days logged",
      "Why today adjusted", "Turn off daily adjustments"], []],
    ["offline", { offline: true, fetchedAt: new Date().toISOString() }, ["Offline"], []],
  ])("LiquidDynamicCard %s", (_name, props, present, absent) => { expectText(card(props), present, absent); });

  it("calls a night last night only when it is the one the food is eased by", () => {
    const typed = (date: string, minutes: number) => ({ ...NIGHT, date, minutes: null, source: null, manual: { id: date, localDate: date, start: "", end: "", minutes, quality: null, notes: null, savedAt: "" } });
    expectText(sleep({ nights: [typed("2026-09-14", 300), typed("2026-09-13", 480)] }), ["5 h 00 m", "Last night"]);
    const older = sleep({ nights: [typed("2026-09-13", 480)] }); expectText(older, ["8 h 00 m", "Night of"]); expect(older).not.toContain("Last night ·");
    expectText(sleep({ nights: [{ ...NIGHT, date: "2026-09-15", minutes: 60 }, NIGHT] }), ["7 h 24 m"]);
  });
  it("checks macro helpers, ExerciseSection populated/empty/loading/offline, and SleepRecoveryCard populated states (JE-019)", () => {
    expect(macroRows(BASE, UP).find((r) => r.key === "kcal")).toMatchObject({ delta: 200, width: 100 });
    expect([formatDelta(-50, "kcal"), formatDelta(0, "g")]).toEqual(["−50 kcal", "no change"]);

    expect(exercise({ workouts: null, loading: true })).toContain("Loading your sessions");
    expectText(exercise({ workouts: [] }), ["No sessions this week", "Log a session"]);
    expectText(exercise(), ["1</span> session", "Apple Health", "Remove session"]);
    expectText(exercise({ workouts: [{ ...WORKOUT, activeKcal: null }] }), ["—</span> kcal"], ["0</span> kcal"]);
    expect(exercise({ workouts: [{ ...WORKOUT, activeKcal: 0 }] })).toContain("0</span> kcal");
    expectText(exercise({ offline: true }), ["Offline"], ["Log a session"]);
    const run = { ...WORKOUT, modality: "endurance" as const, title: "Evening run", distanceM: 8046.72, avgHrBpm: 151 };
    expectText(exercise({ workouts: [run] }), ["5 mi", "9:00 per mile", "151 bpm on average"]); // No unit was picked, and weights are in lb.
    expectText(exercise({ workouts: [{ ...run, distanceM: 0, avgHrBpm: null }] }), ["Evening run"], [/per mile|\d mi\b|bpm/]);
    expect([parseKcal("250"), parseKcal(""), parseKcal("-3"), parseKcal("abc")]).toEqual([250, null, null, null]);

    expect(sleep({ nights: null, loading: true })).toContain("Loading your nights");
    expectText(sleep({ nights: [], recovery: null }), ["No sleep recorded", "No read yet"]);
    expectText(sleep(), [hoursText(444), "45 ms", "48 bpm", "Primed", "never lowers what you eat", "Last night · Oura"]);
    expectText(sleep({ today: "2026-09-14" }), ["Tonight so far · Oura"], ["Last night ·"]);
    expectText(sleep({ today: "2026-09-16" }), ["Night of Mon, Sep 14 · Oura"], ["Last night ·"]);
    expectText(sleep({ offline: true }), ["Offline"], ["Log last night"]);
  });
});

describe("useLiquidBody and NativeAppleHealthCard", () => {
  afterEach(() => { cleanup(); unbindAccount(); localStorage.clear(); delete window.jadasNative; vi.restoreAllMocks(); });

  it("clears stale active dynamic state on a transient 503 refresh failure", async () => {
    bindAccount(TEST_UID);
    let failDynamic = false;
    mockLiquidFetch({ shouldFail: () => failDynamic });
    const { result } = renderHook(() => useLiquidBody());
    await waitFor(() => expect(result.current.dynamicStatus).toBe("ready"));
    expect(result.current.dynamic?.value?.dynamic?.kcal).toBe(2200);
    failDynamic = true;
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await waitFor(() => expect(result.current.dynamicStatus).toBe("error"));
    expect(result.current.dynamic).toBeNull();
  });

  it("reads the night again with the food after a sync", async () => {
    bindAccount(TEST_UID); mockLiquidFetch();
    const { result } = renderHook(() => useLiquidBody());
    await waitFor(() => expect(result.current.sleep).not.toBeNull());
    const asked = () => vi.mocked(fetch).mock.calls.filter(([u]) => String(u).includes("/api/health/sleep")).length;
    const before = asked();
    await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    expect(asked()).toBe(before + 1);
  });

  it("moves every read on at midnight, and drops a night it could not read again", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 23, 58) });
    try {
      bindAccount(TEST_UID); mockLiquidFetch(); const { result } = renderHook(() => useLiquidBody());
      await waitFor(() => expect(result.current.sleep).not.toBeNull());
      vi.setSystemTime(new Date(2026, 11, 10, 0, 1)); vi.mocked(fetch).mockClear();
      await act(async () => { window.dispatchEvent(new Event("focus")); });
      const urls = vi.mocked(fetch).mock.calls.map(([u]) => String(u));
      for (const path of ["/api/health/sleep", "/api/health/workouts", "/api/nutrition/dynamic"]) expect(urls.some((u) => u.includes(path) && u.includes("2026-12-10"))).toBe(true);
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (u, init) => String(u).includes("/api/health/sleep") ? jsonRes({}, 500) : answer(u, init));
      await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
      await waitFor(() => expect(result.current.sleep).toMatchObject({ value: null }));
      expectText(sleep({ nights: null }), ["can’t be read right now"], ["Loading"]);
    } finally { vi.useRealTimers(); }
  });

  it.each(["working", "full"])("JE-003 re-sends the same workout after a lost answer, then generates a new requestId (%s storage)", async (storage) => {
    bindAccount(TEST_UID);
    if (storage === "full") vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    const posts: { requestId: string; start: string; end: string }[] = [];
    mockLiquidFetch({
      onPost: (init) => {
        posts.push(JSON.parse(String(init?.body)));
        if (posts.length === 1) throw new TypeError("the answer was lost");
        return jsonRes({ workout: WORKOUT });
      },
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

  it("JE-003 re-sends the same tap after a reload, per account, until its session is saved or removed", async () => {
    const posts: { requestId: string; start: string; user: string; kept: boolean }[] = []; let lost = true, listed: Workout[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).includes("/api/nutrition/dynamic")) return jsonRes(String(url).includes("preferences") ? PREFS : RESULT);
      if (!init?.method) return jsonRes({ workouts: listed, nights: [] });
      if (init.method === "POST") {
        const user = new Headers(init.headers).get("x-smc-account")!;
        posts.push({ ...JSON.parse(String(init.body)), user, kept: localStorage.getItem(`smc:u:${user}:workout_log_sent`) !== null });
      }
      if (lost) throw new TypeError("the answer was lost");
      return init.method === "DELETE" ? new Response(null, { status: 204 }) : jsonRes({ workout: WORKOUT });
    });
    const open = (user: string) => { cleanup(); unbindAccount(); bindAccount(user); render(<LiquidBody />); };
    const tap = async (answer: "saved" | "lost") => {
      lost = answer === "lost"; const before = posts.length;
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Log 30 min/ })); });
      expect([posts.length, screen.queryByText(/Couldn.t save/) !== null]).toEqual([before + 1, lost]);
      return posts[before];
    };
    const remove = async (row: number) => {
      const buttons = await screen.findAllByText("Remove session");
      await act(async () => { fireEvent.click(buttons[row]); });
    };
    const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    open(TEST_UID); const first = await tap("lost");
    open(OTHER); const others = await tap("lost");
    expect([others.user, others.requestId === first.requestId]).toEqual([OTHER, false]);
    open(TEST_UID); expect(await tap("saved")).toEqual(first);
    expect(first.kept).toBe(true); // Before it was sent: the app can be closed while it waits.
    open(TEST_UID); const next = await tap("lost");
    expect(next.requestId).not.toBe(first.requestId);
    // The server had saved it, so it is in the list, between two other sessions.
    const row = (id: string, over: Partial<Workout> = {}): Workout => ({ ...WORKOUT, id, source: "manual", start: next.start, ...over });
    listed = [row("later", { start: new Date(Date.parse(next.start) + 60_000).toISOString() }), row("saved"), row("cardio", { modality: "endurance" })];
    open(TEST_UID); await remove(0); await remove(2); expect(await tap("lost")).toEqual(next);
    open(TEST_UID); await remove(1); // Its answer is lost too, but the session is gone on the server.
    expect((await tap("saved")).requestId).not.toBe(next.requestId);
    open(OTHER); expect(await tap("saved")).toEqual(others);
  });

  it("logs a new session when the one it sent before was removed on another device, and none when it is removed here meanwhile", async () => {
    const posts: string[] = [], saved = new Map<string, Workout>(); let lost = true, held: Promise<void> | null = null;
    const live = () => [...saved.values()].filter((w) => !w.removed);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).includes("/api/nutrition/dynamic")) return jsonRes(String(url).includes("preferences") ? PREFS : RESULT);
      if (init?.method === "DELETE") { saved.forEach((w) => { if (String(url).includes(w.id)) w.removed = true; }); return new Response(null, { status: 204 }); }
      if (init?.method !== "POST") return jsonRes({ workouts: live(), nights: [] });
      const { requestId, start, end } = JSON.parse(String(init.body)) as { requestId: string; start: string; end: string };
      posts.push(requestId); await held;
      if (!saved.has(requestId)) saved.set(requestId, { ...WORKOUT, id: requestId, source: "manual", start, end });
      if (lost) throw new TypeError("the answer was lost");
      return jsonRes({ workout: saved.get(requestId) });
    });
    const open = () => { cleanup(); render(<LiquidBody />); };
    const tap = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Log 30 min/ })); }); return posts.splice(0); };
    unbindAccount(); bindAccount(TEST_UID); open(); const [first] = await tap();
    saved.get(first)!.removed = true; // The other device removes it.
    lost = false; const again = await tap();
    expect([again.length, again[0], live().length]).toEqual([2, first, 1]);
    expect(screen.queryByText(/Couldn.t save/)).toBeNull();
    const next = await tap(); // That one is saved, so the next tap starts from nothing.
    expect([next.length, again.includes(next[0])]).toEqual([1, false]);
    // The person removes it on this phone while the second tap still waits for its answer, on this screen or after opening it again.
    for (const reopened of [false, true]) {
      saved.clear(); lost = true; held = null; const [kept] = await tap(); open(); await screen.findByText("Remove session");
      let answer = () => {}; held = new Promise((r) => { answer = r; }); lost = false; expect(await tap()).toEqual([kept]);
      if (reopened) open();
      const remove = await screen.findByText("Remove session"); await act(async () => { fireEvent.click(remove); });
      expect(saved.get(kept)!.removed).toBe(true);
      await act(async () => { answer(); });
      expect([posts, live()]).toEqual([[], []]);
    }
  });

  it("sends the same night again when a sleep log is retried after midnight, per account, and a new one after three hours", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 10, 23, 58) });
    try {
      const posts: { requestId: string; end: string; kept: boolean }[] = []; let lost = true;
      vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
        if (String(url).includes("/api/nutrition/dynamic")) return jsonRes(String(url).includes("preferences") ? PREFS : RESULT);
        if (!init?.method) return jsonRes({ workouts: [], nights: [] });
        posts.push({ ...JSON.parse(String(init.body)), kept: localStorage.getItem(`smc:u:${new Headers(init.headers).get("x-smc-account")}:sleep_log_sent`) !== null });
        if (lost) throw new TypeError("the answer was lost");
        return jsonRes({ sleep: {} });
      });
      const open = (user: string) => { cleanup(); unbindAccount(); bindAccount(user); render(<LiquidBody />); };
      const tap = async (hours = 7) => {
        fireEvent.click(screen.getByRole("button", { name: `${hours} h` }));
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Save . h of sleep/ })); });
        return posts.at(-1)!;
      };
      open(TEST_UID); const first = await tap();
      expect(new Date(first.end)).toEqual(new Date(2026, 11, 10, 7));
      vi.setSystemTime(new Date(2026, 11, 11, 0, 3));
      open("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"); expect((await tap()).requestId).not.toBe(first.requestId);
      open(TEST_UID); expect(new Date((await tap()).end)).toEqual(new Date(first.end));
      expect([posts.at(-1), first.kept]).toEqual([first, true]); // Kept before it was sent: the app can be closed while it waits.
      vi.setSystemTime(new Date(2026, 11, 11, 2, 57)); lost = false;
      expect(await tap()).toEqual(first);
      expect((await tap()).requestId).not.toBe(first.requestId); // Saved, so the next one is new.
      lost = true; const ids = [(await tap(8)).requestId, (await tap(6)).requestId]; // Other hours or another feeling: another entry.
      fireEvent.click(screen.getByRole("button", { name: "Good" })); const last = await tap(6);
      expect(new Set([...ids, last.requestId]).size).toBe(3);
      vi.setSystemTime(new Date(2026, 11, 11, 5, 56, 59)); expect(await tap(6)).toEqual(last);
      for (const [h, m] of [[5, 57], [5, 56]]) { // Three hours later, and with the clock set back: a new entry.
        vi.setSystemTime(new Date(2026, 11, 11, h, m)); expect(new Date((await tap(6)).end)).toEqual(new Date(2026, 11, 11, h, m));
      }
    } finally { vi.useRealTimers(); }
  });

  it("renders NativeAppleHealthCard hidden on web, ready actions, connected, and syncing events on iOS", async () => {
    const { container, unmount } = render(<NativeAppleHealthCard />);
    expect(container.firstChild).toBeNull();
    unmount();
    const [authorizeHealth, syncHealth, getHealthStatus] = [vi.fn(), vi.fn(), vi.fn()];
    window.jadasNative = { isNativeIOS: true, authorizeHealth, syncHealth, getHealthStatus };
    render(<NativeAppleHealthCard />);
    expect(screen.getByText("Apple Health")).toBeTruthy();
    expect(getHealthStatus).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Connect Apple Health" }));
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
    expect([authorizeHealth.mock.calls.length, syncHealth.mock.calls.length]).toEqual([1, 1]);
    await act(async () => {
      window.dispatchEvent(new CustomEvent("jadas:health-status", {
        detail: { authorized: true, syncing: true, status: "Syncing…" },
      }));
    });
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Syncing…" })).toBeTruthy();
  });

  it("asks the phone for its status once, however often the screen around it redraws", async () => {
    const answer = () => { window.dispatchEvent(new CustomEvent("jadas:health-status", { detail: { authorized: true, syncing: false, lastSync: "2026-12-10T12:00:00.000Z" } })); };
    const getHealthStatus = vi.fn(() => queueMicrotask(() => act(answer)));
    window.jadasNative = { isNativeIOS: true, getHealthStatus };
    let synced = 0;
    function Screen() { const [, redraw] = useState(0); return <NativeAppleHealthCard onSynced={() => { if (++synced < 20) redraw(synced); }} />; }
    render(<Screen />);
    await waitFor(() => expect(synced).toBe(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect([getHealthStatus.mock.calls.length, synced]).toEqual([1, 1]);
  });
});
