// @vitest-environment jsdom
/**
 * Design §8.3 — the render spec for every phase `BarcodeScanSheet` puts on screen, and the three
 * answers `ScanConfirmSheet` heads. The doubles (camera, worker, lookup) are in
 * `scan-sheet-harness.ts`; the failure paths are in `scan-sheet-errors.test.tsx`.
 *
 * Each assertion is the sheet's own subtitle in the DOM — the sentence a person reads — never the
 * `MESSAGES` map in source.
 */
import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { BarcodeRejected, ScanUnavailable } from "@/lib/barcode/client";
import {
  camera, fakeStream, readTwice, scanGtin, setupScanSheetWorld, worker,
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
const ScanConfirmSheet = (await import("@/components/ScanConfirmSheet")).default;

function sheet() {
  return render(<BarcodeScanSheet onResolved={() => {}} onClose={() => {}} />);
}

setupScanSheetWorld();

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
