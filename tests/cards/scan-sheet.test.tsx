// @vitest-environment jsdom
/** Render spec for BarcodeScanSheet phases/lifecycle and ScanConfirmSheet's three answers. */
import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { BarcodeRejected, ScanUnavailable } from "@/lib/barcode/client";
import { camera, fakeStream, readTwice, scanGtin, setVisibility, setupScanSheetWorld, worker } from "@/tests/cards/scan-sheet-harness";
import { noop, remount } from "./_kit";

vi.mock("@/lib/barcode/client", async (orig) => ({ ...(await orig<Record<string, unknown>>()), scanGtin: (await import("@/tests/cards/scan-sheet-harness")).scanGtin }));
vi.mock("@/lib/barcode/scan-cache", async () => ({
  rememberScan: vi.fn(async () => {}),
  resolveOffline: (await import("@/tests/cards/scan-sheet-harness")).resolveOffline,
  addPendingScan: vi.fn(),
}));

const BarcodeScanSheet = (await import("@/components/BarcodeScanSheet")).default;
const ScanConfirmSheet = (await import("@/components/ScanConfirmSheet")).default;
const openSheet = (onResolved = noop) => render(<BarcodeScanSheet onResolved={onResolved} onClose={noop} />);
const SCAN_MSG = "Point the camera at the barcode.";
setupScanSheetWorld();

describe("BarcodeScanSheet's phases", () => {
  it("opens starting, then scanning once camera is live, and shows denied on NotAllowedError", async () => {
    camera(() => new Promise<MediaStream>(() => {})); openSheet();
    expect(screen.getByText("Starting the camera…")).toBeTruthy();
    camera(async () => fakeStream()); remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
    await screen.findByText(SCAN_MSG);
    camera(async () => { throw new DOMException("no", "NotAllowedError"); }); remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
    await screen.findByText("The camera is blocked. Allow it in Settings, or search for the food instead.");
  });
  it.each([
    ["resolving", () => new Promise(() => {}), "Looking it up…"],
    ["unreadable", () => Promise.reject(new BarcodeRejected("invalid_gtin")), "That is not a barcode we can read. Try the other side of the pack."],
    ["offline", () => Promise.reject(new ScanUnavailable("05000000000000")), "No connection, and this one is not on the phone yet. It will retry when you are back."],
  ] as const)("shows %s after a barcode reading", async (_p, setup, copy) => {
    scanGtin.mockImplementation(setup); openSheet(); await screen.findByText(SCAN_MSG); await readTwice(); await screen.findByText(copy);
  });
  it("shows scanner error only after persistent worker failures", async () => {
    openSheet(); await screen.findByText(SCAN_MSG);
    await act(async () => { for (let i = 0; i < 5; i += 1) for (const fn of worker.listeners) fn({ data: { id: i, results: [], error: true } }); });
    await waitFor(() => expect(screen.getByText("The scanner isn't reading right now. Search for the food instead.")).toBeTruthy());
  });
});

const MATCH: Record<string, unknown> = {
  foodRefId: "r-1", catalogFoodId: 1, revisionId: 3, description: "Oat crackers", brand: "Pantry", source: "off",
  qualityClass: "label", qualityFlags: [], per100g: { energy_kcal: 430, protein: 9 }, portions: [],
  ingredientsText: "Oats, sea salt", allergenTags: [], policy: { verdict: "allowed", marks: [] },
};

describe("ScanConfirmSheet's three answers", () => {
  it("renders match, ambiguous, and not found states", () => {
    const view = (res: unknown) => <ScanConfirmSheet response={res as never} slot="meal-2" onLogged={noop} onClose={noop} onSearch={noop} />;
    render(view({ status: "resolved", gtin14: "05000000000000", cached: false, match: MATCH }));
    expect(screen.getByText("Oat crackers") && screen.queryByText("Which one?") === null).toBe(true);
    remount(view({ status: "ambiguous", gtin14: "05000000000000", cached: false, matches: [MATCH, { ...MATCH, revisionId: 4, description: "Oat crackers, thin" }] }));
    expect(screen.getByText("Which one?") && screen.getByText("This barcode matches more than one product.")).toBeTruthy();
    remount(view({ status: "not_found", gtin14: "05000000000000", searchHint: { name: "crackers" } }));
    expect(screen.getByText("Not in the database") && screen.getByText("Search for it by what is on the pack.")).toBeTruthy();
  });
});

describe("BarcodeScanSheet's lifecycle", () => {
  it("drops a late lookup after close and manages camera cleanly across visibility changes", async () => {
    let answer!: (v: unknown) => void;
    scanGtin.mockReturnValue(new Promise((r) => { answer = r; }));
    const onResolved = vi.fn(); const view = openSheet(onResolved);
    await screen.findByText(SCAN_MSG); await readTwice(); view.unmount();
    await act(async () => { answer({ status: "not_found", gtin14: "05000000000000" }); });
    expect(onResolved).not.toHaveBeenCalled();

    const stops: number[] = []; let opened = 0;
    camera(async () => { const n = (opened += 1); return fakeStream(() => stops.push(n)); });
    const vis = vi.spyOn(document, "visibilityState", "get");
    openSheet(); await screen.findByText(SCAN_MSG);
    await setVisibility(vis, "hidden"); expect(stops).toEqual([1]);
    await setVisibility(vis, "visible"); await waitFor(() => expect(opened).toBe(2));

    const pending: ((s: MediaStream) => void)[] = []; const stopped: number[] = [];
    camera(() => new Promise((r) => { pending.push(r); })); vis.mockReturnValue("visible");
    remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />);
    await setVisibility(vis, "hidden"); await setVisibility(vis, "visible");
    expect(pending).toHaveLength(1);
    await act(async () => { pending[0](fakeStream(() => stopped.push(1))); });
    expect(screen.getByText(SCAN_MSG) && stopped.length === 0).toBeTruthy();

    opened = 0; camera(async () => { opened += 1; return fakeStream(); }); vis.mockReturnValue("visible");
    remount(<BarcodeScanSheet onResolved={noop} onClose={noop} />); await screen.findByText(SCAN_MSG);
    let reject!: (e: unknown) => void;
    scanGtin.mockReturnValueOnce(new Promise((_r, rej) => { reject = rej; }));
    await readTwice(); await setVisibility(vis, "hidden"); await setVisibility(vis, "visible");
    expect(opened).toBe(1);
    await act(async () => { reject(new BarcodeRejected("invalid_gtin")); });
    await waitFor(() => expect(opened).toBe(2));
    expect(screen.getByText(/That is not a barcode we can read/)).toBeTruthy();
    vis.mockRestore();
  });
});
