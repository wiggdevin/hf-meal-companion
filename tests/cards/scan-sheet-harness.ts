/** Shared doubles for `scan-sheet.test.tsx` and `scan-sheet-errors.test.tsx` (camera, worker, lookup). */
import { afterEach, beforeEach, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

export const scanGtin = vi.fn();
export const resolveOffline = vi.fn();
export type FakeWorkerHandle = { listeners: ((e: { data: unknown }) => void)[]; errorListeners: (() => void)[]; posted: unknown[]; terminated: boolean };
export let worker: FakeWorkerHandle;

function FakeWorker(this: unknown) {
  const made: FakeWorkerHandle = { listeners: [], errorListeners: [], posted: [], terminated: false,
    addEventListener(type: string, fn: (e: { data: unknown }) => void) {
      if (type === "message") made.listeners.push(fn); else if (type === "error") made.errorListeners.push(fn as () => void);
    },
    postMessage(m: unknown) { made.posted.push(m); }, terminate() { made.terminated = true; },
  } as FakeWorkerHandle;
  worker = made; return made;
}

export const fakeStream = (onStop?: () => void) => {
  const track = { stop: onStop ?? (() => {}), getCapabilities: () => ({}), applyConstraints: async () => {} };
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
};
export const camera = (impl: () => Promise<MediaStream>) =>
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: impl }, configurable: true });
export const setVisibility = async (spy: ReturnType<typeof vi.spyOn>, state: DocumentVisibilityState) => {
  spy.mockReturnValue(state); await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
};
export const readTwice = (text = "05000000000000") => act(async () => {
  for (const fn of worker.listeners) {
    fn({ data: { id: 1, results: [{ text, format: "ean_13" }] } });
    fn({ data: { id: 2, results: [{ text, format: "ean_13" }] } });
  }
});
export function setupScanSheetWorld(): void {
  beforeEach(() => {
    unbindAccount(); bindAccount(TEST_USER);
    vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
    camera(async () => fakeStream());
    scanGtin.mockReset().mockResolvedValue({ status: "not_found", gtin14: "05000000000000" });
    resolveOffline.mockReset().mockResolvedValue(null);
    window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
}
