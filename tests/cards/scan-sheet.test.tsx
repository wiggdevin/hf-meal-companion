// @vitest-environment jsdom
/**
 * Design §8.3 — the render spec for every phase `BarcodeScanSheet` puts on screen. The phase is
 * internal state driven by two external systems, so both are stubbed here and nothing else is:
 * the camera (`navigator.mediaDevices.getUserMedia`) and the decoding worker (a `Worker` whose
 * messages this file posts itself). The lookup (`scanGtin`) is stubbed the same way, because the
 * three phases after a reading are answers to it.
 *
 * Each assertion is the sheet's own subtitle in the DOM — the sentence a person reads — never the
 * `MESSAGES` map in source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { BarcodeRejected, ScanUnavailable } from "@/lib/barcode/client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";

/** Phase 9 §0.1: every call acts for the bound account. */
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });

const scanGtin = vi.fn();
vi.mock("@/lib/barcode/client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  scanGtin: (...args: unknown[]) => scanGtin(...args),
}));
const resolveOffline = vi.fn();
vi.mock("@/lib/barcode/scan-cache", () => ({
  rememberScan: vi.fn(async () => {}),
  resolveOffline: (...args: unknown[]) => resolveOffline(...args),
  addPendingScan: vi.fn(),
}));

const BarcodeScanSheet = (await import("@/components/BarcodeScanSheet")).default;
const ScanConfirmSheet = (await import("@/components/ScanConfirmSheet")).default;

/** The one worker the sheet constructs, captured so a test can post a reading into it. */
let worker: {
  listeners: ((e: { data: unknown }) => void)[];
  errorListeners: (() => void)[];
  posted: unknown[];
  terminated: boolean;
};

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
function fakeStream(): MediaStream {
  const track = { stop: () => {}, getCapabilities: () => ({}), applyConstraints: async () => {} };
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}

function camera(impl: () => Promise<MediaStream>): void {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: impl }, configurable: true,
  });
}

/** One accepted reading is two matching frames inside the quorum window. */
async function readTwice(text = "05000000000000"): Promise<void> {
  await act(async () => {
    for (const listener of worker.listeners) {
      listener({ data: { id: 1, results: [{ text, format: "ean_13" }] } });
      listener({ data: { id: 2, results: [{ text, format: "ean_13" }] } });
    }
  });
}

function sheet() {
  return render(<BarcodeScanSheet onResolved={() => {}} onClose={() => {}} />);
}

beforeEach(() => {
  vi.stubGlobal("Worker", FakeWorker as unknown as typeof Worker);
  camera(async () => fakeStream());
  scanGtin.mockReset().mockResolvedValue({ status: "not_found", gtin14: "05000000000000" });
  resolveOffline.mockReset().mockResolvedValue(null);
  window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("BarcodeScanSheet's phases", () => {
  it("opens starting, before the camera has answered", () => {
    camera(() => new Promise<MediaStream>(() => {}));
    sheet();
    expect(screen.getByText("Starting the camera…")).toBeTruthy();
  });

  it("says scanning once the camera is live", async () => {
    sheet();
    await screen.findByText("Point the camera at the barcode.");
  });

  it("says resolving while the lookup is in flight", async () => {
    scanGtin.mockReturnValue(new Promise(() => {}));
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await readTwice();
    await screen.findByText("Looking it up…");
  });

  it("says the camera is denied, and points at the way round it", async () => {
    camera(async () => { throw new DOMException("no", "NotAllowedError"); });
    sheet();
    await screen.findByText(
      "The camera is blocked. Allow it in Settings, or search for the food instead.");
  });

  it("says a rejected code is unreadable rather than blaming the food", async () => {
    scanGtin.mockRejectedValue(new BarcodeRejected("invalid_gtin"));
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await readTwice();
    await screen.findByText(
      "That is not a barcode we can read. Try the other side of the pack.");
  });

  it("says offline, and promises a retry, when the lookup cannot be reached", async () => {
    scanGtin.mockRejectedValue(new ScanUnavailable("05000000000000"));
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await readTwice();
    await screen.findByText(
      "No connection, and this one is not on the phone yet. It will retry when you are back.");
  });

  it("calls it a scanner error only after the failures are persistent", async () => {
    sheet();
    await screen.findByText("Point the camera at the barcode.");
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        for (const listener of worker.listeners) listener({ data: { id: i, results: [], error: true } });
      }
    });
    await waitFor(() => expect(
      screen.getByText("The scanner isn't reading right now. Search for the food instead."),
    ).toBeTruthy());
  });
});

/** One match, enough to head the confirm sheet and fill the editor's fields. */
const MATCH: Record<string, unknown> = {
  foodRefId: "r-1", catalogFoodId: 1, revisionId: 3, description: "Oat crackers",
  brand: "Pantry", source: "off", qualityClass: "label", qualityFlags: [],
  per100g: { energy_kcal: 430, protein: 9 }, portions: [], ingredientsText: "Oats, sea salt",
  allergenTags: [], policy: { verdict: "allowed", marks: [] },
};

describe("ScanConfirmSheet's three answers", () => {
  const sheet = (response: unknown) => render(
    <ScanConfirmSheet response={response as never} slot="meal-2" onLogged={() => {}}
      onClose={() => {}} onSearch={() => {}} />);

  it("heads a match with the food it found, not the barcode", () => {
    sheet({ status: "resolved", gtin14: "05000000000000", cached: false, match: MATCH });
    expect(screen.getByText("Oat crackers")).toBeTruthy();
    expect(screen.queryByText("Which one?")).toBeNull();
  });

  it("asks which one on an ambiguous code rather than picking for the account", () => {
    sheet({ status: "ambiguous", gtin14: "05000000000000", cached: false,
      matches: [MATCH, { ...MATCH, revisionId: 4, description: "Oat crackers, thin" }] });
    expect(screen.getByText("Which one?")).toBeTruthy();
    expect(screen.getByText("This barcode matches more than one product.")).toBeTruthy();
  });

  it("says not found, and points at the pack, when the database has no such code", () => {
    sheet({ status: "not_found", gtin14: "05000000000000", searchHint: { name: "crackers" } });
    expect(screen.getByText("Not in the database")).toBeTruthy();
    expect(screen.getByText("Search for it by what is on the pack.")).toBeTruthy();
  });
});

/** UI audit 2026-10-07 (scan BLOCK + C3): a late lookup after close, and the camera while hidden. */
describe("BarcodeScanSheet's lifecycle", () => {
  it("drops a lookup that settles after the sheet has closed", async () => {
    let answer!: (value: unknown) => void;
    scanGtin.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const onResolved = vi.fn();
    const view = render(<BarcodeScanSheet onResolved={onResolved} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText("Point the camera at the barcode.")).toBeTruthy());
    await readTwice();
    view.unmount();
    await act(async () => { answer({ status: "not_found", gtin14: "05000000000000" }); });
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("lets the camera go while the page is hidden and takes it back when shown", async () => {
    const stops: number[] = [];
    let opened = 0;
    camera(async () => {
      opened += 1;
      const track = { stop: () => { stops.push(opened); }, getCapabilities: () => ({}), applyConstraints: async () => {} };
      return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
    });
    const visibility = vi.spyOn(document, "visibilityState", "get");
    sheet();
    await waitFor(() => expect(screen.getByText("Point the camera at the barcode.")).toBeTruthy());
    visibility.mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(stops).toEqual([1]);
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(opened).toBe(2));
    visibility.mockRestore();
  });

  it("asks for the camera once through a quick hide and show, and never keeps two streams", async () => {
    const pending: ((stream: MediaStream) => void)[] = [];
    const stopped: number[] = [];
    camera(() => new Promise((resolve) => { pending.push(resolve); }));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    sheet();
    visibility.mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(pending).toHaveLength(1);
    const track = { stop: () => { stopped.push(1); }, getCapabilities: () => ({}), applyConstraints: async () => {} };
    await act(async () => { pending[0]({ getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream); });
    expect(screen.getByText("Point the camera at the barcode.")).toBeTruthy();
    expect(stopped).toHaveLength(0);
    visibility.mockRestore();
  });

  it("takes the camera back after an unreadable answer that came while hidden", async () => {
    let opened = 0;
    camera(async () => { opened += 1; return fakeStream(); });
    scanGtin.mockRejectedValue(new BarcodeRejected("invalid_gtin"));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    sheet();
    await waitFor(() => expect(screen.getByText("Point the camera at the barcode.")).toBeTruthy());
    let answer!: (value: unknown) => void;
    scanGtin.mockReturnValueOnce(new Promise((_resolve, reject) => { answer = reject; }));
    await readTwice();
    visibility.mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(opened).toBe(1);
    await act(async () => { answer(new BarcodeRejected("invalid_gtin")); });
    await waitFor(() => expect(opened).toBe(2));
    expect(screen.getByText(/That is not a barcode we can read/)).toBeTruthy();
    visibility.mockRestore();
  });
});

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
