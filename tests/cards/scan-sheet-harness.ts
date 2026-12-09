/**
 * The doubles both BarcodeScanSheet suites run on: `scan-sheet.test.tsx` (the render spec for
 * every phase, design §8.3) and `scan-sheet-errors.test.tsx` (the failure paths, audit 2026-12-08
 * L3-6 / L3-7).
 *
 * The phase is internal state driven by two external systems, so both are stubbed and nothing else
 * is: the camera (`navigator.mediaDevices.getUserMedia`) and the decoding worker (a `Worker` whose
 * messages a test posts itself). The lookup (`scanGtin`) and the phone's scan cache
 * (`resolveOffline`) are stubbed too, because the phases after a reading are answers to them; each
 * suite mocks those modules onto the two `vi.fn`s exported here.
 */
import { afterEach, beforeEach, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

export const scanGtin = vi.fn();
export const resolveOffline = vi.fn();

export type FakeWorkerHandle = {
  listeners: ((e: { data: unknown }) => void)[];
  errorListeners: (() => void)[];
  posted: unknown[];
  terminated: boolean;
};

/** The one worker the sheet constructs, captured so a test can post a reading into it. */
export let worker: FakeWorkerHandle;

function FakeWorker(this: unknown) {
  const made = {
    listeners: [] as ((e: { data: unknown }) => void)[],
    errorListeners: [] as (() => void)[],
    posted: [] as unknown[],
    terminated: false,
    addEventListener(type: string, fn: (e: { data: unknown }) => void) {
      if (type === "message") made.listeners.push(fn);
      else if (type === "error") made.errorListeners.push(fn as () => void);
    },
    postMessage(message: unknown) { made.posted.push(message); },
    terminate() { made.terminated = true; },
  };
  worker = made;
  return made;
}

/** A stream with one track, enough for the sheet to reach `scanning`. */
export function fakeStream(): MediaStream {
  const track = { stop: () => {}, getCapabilities: () => ({}), applyConstraints: async () => {} };
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

export function camera(impl: () => Promise<MediaStream>): void {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: impl }, configurable: true,
  });
}

/** One accepted reading is two matching frames inside the quorum window. */
export async function readTwice(text = "05000000000000"): Promise<void> {
  await act(async () => {
    for (const listener of worker.listeners) {
      listener({ data: { id: 1, results: [{ text, format: "ean_13" }] } });
      listener({ data: { id: 2, results: [{ text, format: "ean_13" }] } });
    }
  });
}

/** Each test: the bound account (Phase 9 §0.1), a live camera, a fresh worker, a not-found lookup. */
export function setupScanSheetWorld(): void {
  beforeEach(() => {
    unbindAccount();
    bindAccount(TEST_USER);
    vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
    camera(async () => fakeStream());
    scanGtin.mockReset().mockResolvedValue({ status: "not_found", gtin14: "05000000000000" });
    resolveOffline.mockReset().mockResolvedValue(null);
    window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
}
