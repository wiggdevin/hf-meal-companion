// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLiquidBody } from "@/components/body/useLiquidBody";
import { useTraining } from "@/components/jados/Score";
import SyncBootstrap from "@/components/SyncBootstrap";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { cachedRead } from "@/lib/health/cached-read";
import { fetchSleepWeek } from "@/lib/health/workouts-client";
import { useTodayBody } from "@/lib/health/today-card";
import { fetchDaily, readCachedDaily } from "@/lib/health-client";
import { localIsoDate, todayIso } from "@/lib/settings/date";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { makeWorkoutRow } from "./_training_fixtures";
import { jsonRes, TEST_UID } from "@/tests/body/_fixtures";

vi.mock("@/lib/sync/account-sync", () => ({ mountAccountSync: () => () => {} }));
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); unbindAccount(); vi.restoreAllMocks(); });

it("never stores an older answer over a newer one", async () => {
  const h = bindAccount(TEST_UID); let answer!: (r: Response) => void;
  const read = (fetchImpl: () => Promise<Response>) => cachedRead<number>(h, "test_read", "k", "/api/x", { fetchImpl: fetchImpl as unknown as typeof fetch });
  const older = read(() => new Promise((done) => { answer = done; }));
  await read(async () => jsonRes(300)); answer(jsonRes(480));
  expect((await older).value).toBe(480);
  expect((await read(async () => { throw new TypeError("offline"); })).value).toBe(300);
  await read(async () => jsonRes(240));
  expect((await read(async () => { throw new TypeError("offline"); })).value).toBe(240);
});
it("tells the open screen once for each Apple Health sync the phone finishes", () => {
  const told = vi.fn(); window.addEventListener(SYNCED_EVENT, told); render(<SyncBootstrap />);
  const status = (syncing: boolean, lastSync: string) => act(() => { window.dispatchEvent(new CustomEvent("jadas:health-status", { detail: { syncing, lastSync } })); });
  status(false, ""); status(true, "2026-12-10T12:00:00Z"); expect(told).toHaveBeenCalledTimes(0);
  status(false, "2026-12-10T12:00:00Z"); status(false, "2026-12-10T12:00:00Z"); expect(told).toHaveBeenCalledTimes(1);
  status(false, "2026-12-10T12:05:00Z"); expect(told).toHaveBeenCalledTimes(2);
  window.removeEventListener(SYNCED_EVENT, told);
});
it("never stores yesterday's days over today's when midnight falls between the two answers", async () => {
  const h = bindAccount(TEST_UID); let answer!: (r: Response) => void;
  const days = (local_date: string) => jsonRes({ days: [{ local_date }], sources: [] }); const as = (f: () => Promise<Response>) => ({ fetchImpl: f as unknown as typeof fetch });
  const before = fetchDaily(h, "2026-12-01", "2026-12-09", as(() => new Promise((done) => { answer = done; })));
  await fetchDaily(h, "2026-12-02", "2026-12-10", as(async () => days("2026-12-10"))); answer(days("2026-12-09")); await before;
  expect(readCachedDaily(h)?.response.days[0].local_date).toBe("2026-12-10");
});
it("keeps today's sleep for offline while another day is looked at", async () => {
  const h = bindAccount(TEST_UID); const as = (f: () => Promise<Response>) => ({ fetchImpl: f as unknown as typeof fetch });
  await fetchSleepWeek(h, todayIso(), as(async () => jsonRes({ nights: [{ minutes: 480 }] })));
  await fetchSleepWeek(h, "2026-01-09", as(async () => jsonRes({ nights: [{ minutes: 300 }] })));
  const offline = (date: string) => fetchSleepWeek(h, date, as(async () => { throw new TypeError("offline"); }));
  expect([(await offline(todayIso())).value, (await offline("2026-01-09")).value]).toEqual([[{ minutes: 480 }], [{ minutes: 300 }]]);
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 86_400_000 }); const yesterday = localIsoDate(new Date(Date.now() - 86_400_000));
  try { expect((await offline(yesterday)).value).toEqual([{ minutes: 480 }]);
    await fetchSleepWeek(h, yesterday, as(async () => jsonRes({ nights: [{ minutes: 420 }] }))); expect((await offline(yesterday)).value).toEqual([{ minutes: 420 }]);
    await fetchSleepWeek(h, "2026-01-09", as(async () => jsonRes({ nights: [] }))); expect((await offline(yesterday)).value).toBeNull(); } finally { vi.useRealTimers(); }
});
it.each([["is refused", async () => jsonRes({}, 500)], ["finds no connection", async () => { throw new TypeError("offline"); }]])("keeps the first answers when a sync asks again and that read %s, and drops sessions from a week that is over", async (_, fails) => {
  bindAccount(TEST_UID); const day = "2026-12-09"; let answer!: () => void, failing = false; const gate = new Promise<void>((done) => { answer = done; });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 23, 58) });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (failing) return fails();
    await gate; const url = String(input);
    if (url.includes("/api/health/daily")) return jsonRes({ days: [{ local_date: day, steps: 7200 }], sources: [] });
    return url.includes("/api/health/workouts") ? jsonRes({ workouts: [makeWorkoutRow({ start: "2026-12-09T15:00:00.000Z", end: "2026-12-09T15:30:00.000Z" })] }) : jsonRes({});
  });
  try {
    const { result } = renderHook(() => ({ body: useTodayBody(day), minutes: useTraining(day, true)?.minutes, liquid: useLiquidBody() }));
    failing = true; await act(async () => { window.dispatchEvent(new Event(SYNCED_EVENT)); });
    await act(async () => { answer(); await new Promise((done) => setTimeout(done, 20)); });
    expect([result.current.body.row?.steps, result.current.minutes, result.current.liquid.workouts?.value?.length]).toEqual([7200, 30, 1]);
    vi.setSystemTime(new Date(2026, 11, 10, 0, 1)); await act(async () => { window.dispatchEvent(new Event("focus")); await new Promise((done) => setTimeout(done, 20)); });
    expect(result.current.liquid.workouts).toMatchObject({ value: null });
  } finally { vi.useRealTimers(); }
});
it("shows a workout that was saved elsewhere on the page, and reads its own only once", async () => {
  bindAccount(TEST_UID); const at = (time: string) => `${todayIso()}T${time}:00.000Z`; let saved = [makeWorkoutRow({ id: "a", start: at("00:10"), end: at("00:40"), tz: "UTC" })], reads = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => { if (!String(input).includes("/api/health/workouts")) return jsonRes({}); if (init?.method === "POST") return jsonRes({ workout: saved[0] }, 201); reads += 1; return jsonRes({ workouts: saved }); });
  const wait = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  const { result, unmount } = renderHook(() => ({ minutes: useTraining(todayIso(), true)?.minutes, liquid: useLiquidBody() })); await wait(); expect([result.current.minutes, result.current.liquid.workouts?.value?.length]).toEqual([30, 1]);
  saved = [...saved, makeWorkoutRow({ id: "b", start: at("02:00"), end: at("02:20"), tz: "UTC" })]; act(() => { window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); }); await wait();
  expect([result.current.minutes, result.current.liquid.workouts?.value?.length]).toEqual([50, 2]);
  reads = 0; await act(async () => { await result.current.liquid.logWorkout({ modality: "strength", minutes: 5, activeKcal: null, rpe: null }); }); await wait(); expect(reads, "the week once, and the day's minutes once").toBe(2);
  unmount(); reads = 0; window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); await wait(); expect(reads).toBe(0);
});
it("ignores yesterday's late failure, and drops a stored week once it is over", async () => {
  bindAccount(TEST_UID); const wait = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 9, 23, 58) });
  let workouts: () => Promise<Response> = async () => jsonRes({ workouts: [makeWorkoutRow()] });
  vi.spyOn(globalThis, "fetch").mockImplementation((input) => String(input).includes("/api/health/workouts") ? workouts() : Promise.resolve(jsonRes({})));
  const midnight = () => { vi.setSystemTime(new Date(2026, 11, 10, 0, 1)); window.dispatchEvent(new Event("focus")); };
  try {
    const first = renderHook(() => useLiquidBody()); await wait();
    const good = workouts; let fail!: () => void; workouts = () => new Promise((done) => { fail = () => done(jsonRes({}, 500)); });
    act(() => { window.dispatchEvent(new Event(SYNCED_EVENT)); }); workouts = good; act(midnight); await wait(); fail(); await wait();
    expect(first.result.current.workouts?.value).toHaveLength(1); first.unmount();
    vi.setSystemTime(new Date(2026, 11, 9, 23, 58)); const online = renderHook(() => useLiquidBody()); await wait(); online.unmount();
    workouts = async () => { throw new TypeError("offline"); };
    const stored = renderHook(() => useLiquidBody()); await wait(); expect(stored.result.current.workouts).toMatchObject({ offline: true, value: [{}] });
    workouts = async () => jsonRes({}, 500); act(midnight); await wait(); expect(stored.result.current.workouts).toMatchObject({ value: null });
  } finally { vi.useRealTimers(); }
});
