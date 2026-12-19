import { describe, expect, it, vi } from "vitest";
import type { ScanReply } from "@/lib/barcode/client";
import { fitWithin, gtinFromReply, readBarcodeFromStill, STILL_MAX_SIDE } from "@/lib/barcode/still";

function fakeWorker(reply: ((id: number) => ScanReply) | null) {
  const ls = new Set<(e: Event) => void>();
  const w = {
    posted: [] as unknown[], terminate: vi.fn(),
    addEventListener: vi.fn((_t: string, l: (e: Event) => void) => { ls.add(l); }),
    removeEventListener: vi.fn((_t: string, l: (e: Event) => void) => { ls.delete(l); }),
    postMessage: vi.fn((m: { id: number }) => {
      w.posted.push(m);
      if (reply) queueMicrotask(() => ls.forEach((l) => l({ data: reply(m.id) } as unknown as Event)));
    }),
  };
  return w;
}
const pixels = { width: 4, height: 4, data: new Uint8ClampedArray(64) } as unknown as ImageData;
const photo = new Blob(["jpeg"], { type: "image/jpeg" });
const [EAN, OTHER] = ["4006381333931", "036000291452"];

describe("still barcode helpers", () => {
  it("scales within cap and validates decoded replies", () => {
    expect([fitWithin(4032, 3024, STILL_MAX_SIDE), fitWithin(3024, 4032, STILL_MAX_SIDE), fitWithin(800, 600, STILL_MAX_SIDE)])
      .toEqual([{ width: 1600, height: 1200 }, { width: 1200, height: 1600 }, { width: 800, height: 600 }]);
    expect([
      gtinFromReply({ id: 1, results: [{ text: EAN, format: "EAN-13" }] }),
      gtinFromReply({ id: 1, results: [{ text: EAN, format: "EAN-13" }, { text: EAN, format: "EAN-13" }] }),
      gtinFromReply({ id: 1, results: [{ text: "4006381333932", format: "EAN-13" }] }),
      gtinFromReply({ id: 1, results: [], error: true }),
      gtinFromReply({ id: 1, results: [{ text: EAN, format: "EAN-13" }, { text: OTHER, format: "UPC-A" }] }),
    ]).toEqual([EAN, EAN, null, null, null]);
  });

  it("posts one frame, handles empty/timeout, terminates worker, and skips worker on decode error", async () => {
    const w1 = fakeWorker((id) => ({ id, results: [{ text: EAN, format: "EAN-13" }] }));
    const toImageData = vi.fn(async () => pixels);
    await expect(readBarcodeFromStill(photo, { createWorker: () => w1, toImageData })).resolves.toBe(EAN);
    expect([toImageData.mock.calls[0], w1.posted, w1.terminate.mock.calls.length])
      .toEqual([[photo, STILL_MAX_SIDE], [{ id: 1, data: pixels }], 1]);

    for (const [reply, timeoutMs] of [[(id: number) => ({ id, results: [] }), undefined], [null, 5]] as const) {
      const w = fakeWorker(reply);
      await expect(readBarcodeFromStill(photo, { createWorker: () => w, toImageData: async () => pixels, timeoutMs }))
        .resolves.toBeNull();
      expect(w.terminate).toHaveBeenCalledTimes(1);
    }
    const createWorker = vi.fn(() => fakeWorker(null));
    await expect(readBarcodeFromStill(photo, { createWorker, toImageData: async () => { throw new Error("decode failed"); } }))
      .resolves.toBeNull();
    expect(createWorker).not.toHaveBeenCalled();
  });
});
