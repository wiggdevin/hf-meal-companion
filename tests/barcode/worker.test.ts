import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const readBarcodes = vi.fn();
vi.mock("zxing-wasm/reader", () => ({ prepareZXingModule: vi.fn(), readBarcodes: (...args: unknown[]) => readBarcodes(...args) }));
type Listener = (event: { data: { id: number; data: unknown } }) => void;
const stubSelf = () => {
  const ls: Listener[] = [];
  const postMessage = vi.fn();
  (globalThis as unknown as { self: unknown }).self = { addEventListener: (_t: string, l: Listener) => ls.push(l), postMessage };
  return { emit: (data: { id: number; data: unknown }) => ls[0]({ data }), postMessage };
};

describe("barcode worker decode failures", () => {
  let consoleError: ReturnType<typeof vi.spyOn>;
  beforeEach(() => { vi.resetModules(); consoleError = vi.spyOn(console, "error").mockImplementation(() => {}); });
  afterEach(() => { consoleError.mockRestore(); delete (globalThis as unknown as { self?: unknown }).self; });

  it("flags and logs decode rejections while returning plain empty results on clean reads", async () => {
    const first = stubSelf();
    readBarcodes.mockRejectedValueOnce(new Error("wasm module not instantiated"));
    await import("@/lib/barcode/worker");
    first.emit({ id: 7, data: {} });
    await vi.waitFor(() => expect(first.postMessage).toHaveBeenCalledWith({ id: 7, results: [], error: true }));
    expect(consoleError).toHaveBeenCalled();

    vi.resetModules();
    const second = stubSelf();
    readBarcodes.mockResolvedValueOnce([]);
    await import("@/lib/barcode/worker");
    second.emit({ id: 8, data: {} });
    await vi.waitFor(() => expect(second.postMessage).toHaveBeenCalledWith({ id: 8, results: [] }));
  });
});
