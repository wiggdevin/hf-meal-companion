// @vitest-environment jsdom
/** Error paths and decoder frame pacing for `BarcodeScanSheet` (audit L3-6 / L3-7). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { ScanUnavailable } from "@/lib/barcode/client";
import { unbindAccount } from "@/lib/device/account";
import { camera, fakeStream, readTwice, resolveOffline, scanGtin, setVisibility, setupScanSheetWorld, worker } from "@/tests/cards/scan-sheet-harness";
import { noop, remount } from "./_kit";

vi.mock("@/lib/barcode/client", async (orig) => ({ ...(await orig<Record<string, unknown>>()), scanGtin: (await import("@/tests/cards/scan-sheet-harness")).scanGtin }));
vi.mock("@/lib/barcode/scan-cache", async () => ({
  rememberScan: vi.fn(async () => {}),
  resolveOffline: (await import("@/tests/cards/scan-sheet-harness")).resolveOffline,
  addPendingScan: vi.fn(),
}));

const BarcodeScanSheet = (await import("@/components/BarcodeScanSheet")).default;
const openSheet = () => render(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
const SCAN_MSG = "Point the camera at the barcode.";
const ERR_MSG = "The scanner isn't reading right now. Search for the food instead.";
setupScanSheetWorld();

describe("BarcodeScanSheet's error paths", () => {
  it("reports offline when lookup fails and cache throws, or falls back on lookup throw / missing account", async () => {
    scanGtin.mockRejectedValue(new ScanUnavailable("05000000000000"));
    resolveOffline.mockRejectedValue(new Error("IndexedDB unavailable"));
    openSheet(); await screen.findByText(SCAN_MSG); await readTwice();
    await screen.findByText("No connection, and this one is not on the phone yet. It will retry when you are back.");
    scanGtin.mockReset().mockRejectedValue(new Error("unexpected"));
    remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
    await screen.findByText(SCAN_MSG); await readTwice(); await screen.findByText(ERR_MSG);
    await readTwice("05000000000001"); await waitFor(() => expect(scanGtin).toHaveBeenCalledTimes(2));
    scanGtin.mockClear(); remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
    await screen.findByText(SCAN_MSG); unbindAccount(); await readTwice(); await screen.findByText(ERR_MSG);
    expect(scanGtin).not.toHaveBeenCalled();
  });
  it("keeps decoder failure through camera startup and visibility toggle", async () => {
    const pending: ((stream: MediaStream) => void)[] = [];
    camera(() => new Promise((r) => { pending.push(r); }));
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      openSheet(); expect(worker.errorListeners).toHaveLength(1);
      await act(async () => { for (const fn of worker.errorListeners) fn(); });
      await screen.findByText(ERR_MSG);
      await act(async () => { pending[0](fakeStream()); });
      expect(screen.getByText(ERR_MSG) && screen.queryByText(SCAN_MSG) === null).toBe(true);
      await setVisibility(vis, "hidden"); await setVisibility(vis, "visible");
      await waitFor(() => expect(pending).toHaveLength(2));
      await act(async () => { pending[1](fakeStream()); });
      expect(screen.getByText(ERR_MSG)).toBeTruthy();
    } finally { vis.mockRestore(); }
  });
  describe("frames to the decoder", () => {
    let frames: Map<number, FrameRequestCallback>; let now: number; let restore: { mockRestore: () => void }[];
    const tick = async () => { now += 200; const due = [...frames.values()]; frames.clear(); await act(async () => { for (const fn of due) fn(now); }); };
    const answer = (id: number) => act(async () => { for (const fn of worker.listeners) fn({ data: { id, results: [] } }); });
    beforeEach(() => {
      frames = new Map(); now = 0; let nextId = 0;
      vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { frames.set(++nextId, fn); return nextId; });
      vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
      restore = [
        vi.spyOn(window.HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4),
        vi.spyOn(window.HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1280),
        vi.spyOn(window.HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(720),
        vi.spyOn(window.HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: noop, getImageData: () => ({}) } as never),
      ];
    });
    afterEach(() => { restore.forEach((s) => s.mockRestore()); });
    it("throttles to one frame in flight, recovers on missing reply, and resumes after visibility change", async () => {
      openSheet(); await screen.findByText(SCAN_MSG);
      await tick(); expect(worker.posted).toHaveLength(1);
      await tick(); await tick(); expect(worker.posted).toHaveLength(1);
      await answer(1); await tick(); expect(worker.posted).toHaveLength(2);
      for (let i = 0; i < 10; i += 1) await tick();
      expect(worker.posted.length).toBeGreaterThan(2);
      const before = worker.posted.length;
      const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      try {
        await setVisibility(vis, "hidden"); await setVisibility(vis, "visible");
        await screen.findByText(SCAN_MSG); await tick();
        expect(worker.posted.length).toBe(before + 1);
      } finally { vis.mockRestore(); }
    });
  });
});
