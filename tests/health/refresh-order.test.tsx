// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SyncBootstrap from "@/components/SyncBootstrap";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { cachedRead } from "@/lib/health/cached-read";
import { fetchSleepWeek } from "@/lib/health/workouts-client";
import { fetchDaily, readCachedDaily } from "@/lib/health-client";
import { todayIso } from "@/lib/settings/date";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { jsonRes, TEST_UID } from "@/tests/body/_fixtures";

vi.mock("@/lib/sync/account-sync", () => ({ mountAccountSync: () => () => {} }));
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); unbindAccount(); });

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
});
