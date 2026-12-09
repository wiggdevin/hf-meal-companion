// @vitest-environment jsdom
/**
 * Audit 2026-12-08 L3-6: a scan made offline whose IndexedDB read throws (private mode, quota,
 * a corrupt store) still answers with an outcome. A rejection here left the scan sheet on
 * "Looking it up…" for good.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";

vi.mock("@/lib/barcode/scan-cache", async (orig) => ({
  ...(await orig<typeof import("@/lib/barcode/scan-cache")>()),
  resolveOffline: vi.fn(async () => { throw new Error("IndexedDB unavailable"); }),
}));
const { resolveScan } = await import("@/lib/barcode/resolve-scan");
const { readPendingScans } = await import("@/lib/barcode/scan-cache");

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const GTIN = "04006381333931";

beforeEach(() => { unbindAccount(); localStorage.clear(); });

describe("resolveScan when the offline cache cannot be read", () => {
  it("answers offline and queues the scan for retry instead of rejecting", async () => {
    const h = bindAccount(A);
    const fetchImpl = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    const out = await resolveScan(h, GTIN, undefined, undefined, { fetchImpl: fetchImpl as never });
    expect(out).toEqual({ kind: "offline" });
    expect(readPendingScans().map((r) => r.gtin14)).toEqual([GTIN]);
  });
});
