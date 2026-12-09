// @vitest-environment jsdom
/**
 * Audit 2026-12-08 L3-6 / L3-7 (PR #287): a failed lookup, a missing account, a decoder that never
 * loads or a reply that never comes back never leaves `BarcodeScanSheet` stuck on one line. The
 * doubles are in `scan-sheet-harness.ts`; the render spec for each phase is `scan-sheet.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { ScanUnavailable } from "@/lib/barcode/client";
import { unbindAccount } from "@/lib/device/account";
import {
  camera, fakeStream, readTwice, resolveOffline, scanGtin, setupScanSheetWorld, worker,
} from "@/tests/cards/scan-sheet-harness";

vi.mock("@/lib/barcode/client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  scanGtin: (await import("@/tests/cards/scan-sheet-harness")).scanGtin,
}));
vi.mock("@/lib/barcode/scan-cache", async () => ({
  rememberScan: vi.fn(async () => {}),
  resolveOffline: (await import("@/tests/cards/scan-sheet-harness")).resolveOffline,
  addPendingScan: vi.fn(),
}));

const BarcodeScanSheet = (await import("@/components/BarcodeScanSheet")).default;

function sheet() {
  return render(<BarcodeScanSheet onResolved={() => {}} onClose={() => {}} />);
}

setupScanSheetWorld();

/** Audit 2026-12-08 L3-6 / L3-7: a failure never leaves the sheet stuck on one line. */
describe("BarcodeScanSheet's error paths", () => {
  const SCANNER_ERROR = "The scanner isn't reading right now. Search for the food instead.";

  it("says offline when the lookup is unreachable and the phone's cache cannot be read", async () => {
    scanGtin.mockRejectedValue(new ScanUnavailable("05000000000000"));
    resolveOffline.mockRejectedValue(new Error("IndexedDB unavailable"));
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await readTwice();
    await screen.findByText(
      "No connection, and this one is not on the phone yet. It will retry when you are back.");
  });

  it("leaves resolving for the manual fallback when the lookup throws, and reads again", async () => {
    scanGtin.mockRejectedValue(new Error("unexpected"));
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await readTwice();
    await screen.findByText(SCANNER_ERROR);
    await readTwice("05000000000001");
    await waitFor(() => expect(scanGtin).toHaveBeenCalledTimes(2));
  });

  it("leaves resolving for the manual fallback when no account is bound", async () => {
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    unbindAccount();
    await readTwice();
    await screen.findByText(SCANNER_ERROR);
    expect(scanGtin).not.toHaveBeenCalled();
  });

  it("falls back to manual search when the decoder worker fails to load", async () => {
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    expect(worker.errorListeners).toHaveLength(1);
    await act(async () => { for (const listener of worker.errorListeners) listener(); });
    await screen.findByText(SCANNER_ERROR);
  });

  it("keeps the decoder failure through camera startup and a hide and show", async () => {
    const pending: ((stream: MediaStream) => void)[] = [];
    camera(() => new Promise((resolve) => { pending.push(resolve); }));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    try {
      sheet();
      await act(async () => { for (const listener of worker.errorListeners) listener(); });
      await screen.findByText(SCANNER_ERROR);
      await act(async () => { pending[0](fakeStream()); });
      expect(screen.getByText(SCANNER_ERROR)).toBeTruthy();
      expect(screen.queryByText("Point the camera at the barcode.")).toBeNull();
      visibility.mockReturnValue("hidden");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      await waitFor(() => expect(pending).toHaveLength(2));
      await act(async () => { pending[1](fakeStream()); });
      expect(screen.getByText(SCANNER_ERROR)).toBeTruthy();
    } finally {
      visibility.mockRestore();
    }
  });

  /** The camera loop, driven by hand: one `tick` runs every pending animation frame 200 ms on. */
  describe("frames to the decoder", () => {
    let frames: Map<number, FrameRequestCallback>;
    let now: number;
    let restore: { mockRestore: () => void }[];
    const tick = async (): Promise<void> => {
      now += 200;
      const due = [...frames.values()];
      frames.clear();
      await act(async () => { for (const fn of due) fn(now); });
    };
    const answer = async (id: number): Promise<void> => {
      await act(async () => {
        for (const listener of worker.listeners) listener({ data: { id, results: [] } });
      });
    };

    beforeEach(() => {
      frames = new Map();
      now = 0;
      let nextId = 0;
      vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
        nextId += 1;
        frames.set(nextId, fn);
        return nextId;
      });
      vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
      const media = window.HTMLMediaElement.prototype;
      const video = window.HTMLVideoElement.prototype;
      restore = [
        vi.spyOn(media, "readyState", "get").mockReturnValue(4),
        vi.spyOn(video, "videoWidth", "get").mockReturnValue(1280),
        vi.spyOn(video, "videoHeight", "get").mockReturnValue(720),
        vi.spyOn(window.HTMLCanvasElement.prototype, "getContext").mockReturnValue(
          { drawImage: () => {}, getImageData: () => ({}) } as never),
      ];
    });
    afterEach(() => { restore.forEach((spy) => spy.mockRestore()); });

    it("posts no new frame while the decoder has not answered the last one", async () => {
      sheet();
      await screen.findByText("Point the camera at the barcode.");
      await tick();
      expect(worker.posted).toHaveLength(1);
      await tick();
      await tick();
      expect(worker.posted).toHaveLength(1);
      await answer(1);
      await tick();
      expect(worker.posted).toHaveLength(2);
    });

    it("posts again when a reply never comes back", async () => {
      sheet();
      await screen.findByText("Point the camera at the barcode.");
      await tick();
      expect(worker.posted).toHaveLength(1);
      for (let i = 0; i < 10; i += 1) await tick(); // 2 s with no reply
      expect(worker.posted.length).toBeGreaterThan(1);
    });

    it("posts straight away after a hide and show, whatever was in flight", async () => {
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
      try {
        sheet();
        await screen.findByText("Point the camera at the barcode.");
        await tick();
        expect(worker.posted).toHaveLength(1);
        visibility.mockReturnValue("hidden");
        await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
        visibility.mockReturnValue("visible");
        await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
        await screen.findByText("Point the camera at the barcode.");
        await tick();
        expect(worker.posted).toHaveLength(2);
      } finally {
        visibility.mockRestore();
      }
    });
  });
});
