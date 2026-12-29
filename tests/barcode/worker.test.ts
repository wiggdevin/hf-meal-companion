import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Reader = typeof import("zxing-wasm/reader");
const ROOT = path.resolve(__dirname, "../..");
const readBarcodes = vi.fn();
const prepare = vi.fn();
vi.mock("zxing-wasm/reader", async (original) => ({ ...(await original<Reader>()), prepareZXingModule: prepare, readBarcodes: (...args: unknown[]) => readBarcodes(...args) }));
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

describe("barcode decoder file", () => {
  const out = mkdtempSync(path.join(tmpdir(), "zxing-"));
  afterEach(() => { delete (globalThis as unknown as { self?: unknown }).self; rmSync(out, { recursive: true, force: true }); });

  it("is asked for under its own version, and that file reads a real EAN-13 with this code", async () => {
    execFileSync(process.execPath, [path.join(ROOT, "scripts/copy-zxing-wasm.mjs"), out]);
    const zxing = await vi.importActual<Reader>("zxing-wasm/reader");
    // Open pages from before the version was in the path run 3.1.6: they get that file, or none.
    expect(readdirSync(out).sort()).toEqual([zxing.ZXING_WASM_VERSION, ...(zxing.ZXING_WASM_VERSION === "3.1.6" ? ["zxing_reader.wasm"] : [])]);
    vi.resetModules(); prepare.mockClear();
    const { emit, postMessage } = stubSelf();
    await import("@/lib/barcode/worker");
    const url = prepare.mock.calls[0][0].overrides.locateFile("zxing_reader.wasm", "") as string;
    expect(url).toBe(`/zxing/${zxing.ZXING_WASM_VERSION}/zxing_reader.wasm`);

    zxing.prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(readFileSync(path.join(out, url.replace("/zxing/", "")))).buffer } });
    readBarcodes.mockImplementationOnce(zxing.readBarcodes);
    const bars = "10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101"; // 4006381333931
    const [bar, width, height] = [3, (bars.length + 24) * 3, 120];
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let i = 0; i < width * height; i += 1) if (bars[Math.floor((i % width) / bar) - 12] === "1") pixels.fill(0, i * 4, i * 4 + 3);
    emit({ id: 9, data: { data: pixels, width, height, colorSpace: "srgb" } });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledWith({ id: 9, results: [{ text: "4006381333931", format: expect.stringMatching(/^EAN-?13$/) }] }), { timeout: 10_000 });
  });
});

/** A worker bundles everything it imports again, so it takes only the decoder and a small leaf (bundle budget). */
describe("barcode worker bundle", () => {
  const runtimeImports = (file: string) => readFileSync(path.join(ROOT, file), "utf8").split("\n")
    .filter((line) => line.startsWith("import ") && !line.startsWith("import type "))
    .map((line) => /["']([^"']+)["'];?\s*$/.exec(line)?.[1] ?? line);

  it("loads nothing of the app but the list of code formats", () => {
    expect(runtimeImports("lib/barcode/worker.ts")).toEqual(["zxing-wasm/reader", "@/lib/barcode/formats"]);
    expect(runtimeImports("lib/barcode/formats.ts")).toEqual([]);
  });
});
