// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SyncBootstrap from "@/components/SyncBootstrap";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { cachedRead } from "@/lib/health/cached-read";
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
