import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError, requireUser } from "@/lib/server/auth";
import { resolveBarcode } from "@/lib/server/barcode";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { POST } from "@/app/api/foods/barcode/route";
import { recordingDb, type TableSpec } from "@/tests/shopping/_s3_routes";
import { GTIN } from "./_helpers";

vi.mock("@/lib/server/auth", async (o) => ({ ...(await o<typeof import("@/lib/server/auth")>()), requireUser: vi.fn() }));
vi.mock("@/lib/server/barcode", async (o) => ({ ...(await o<typeof import("@/lib/server/barcode")>()), resolveBarcode: vi.fn() }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => ({}) }));

const [mockedUser, mockedResolve] = [vi.mocked(requireUser), vi.mocked(resolveBarcode)];
const NOT_FOUND = { status: "not_found" as const, gtin14: GTIN, searchHint: {} };
const post = (body: unknown) => POST(new Request("https://app.test/api/foods/barcode", {
  method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "3.3.3.3" }, body: JSON.stringify(body),
}));

beforeEach(() => {
  resetRateLimits();
  process.env.NEXT_PUBLIC_FEATURE_SCAN = "1";
  mockedUser.mockReset().mockResolvedValue({ userId: "user-a", client: {} as never });
  mockedResolve.mockReset().mockResolvedValue(NOT_FOUND);
});
afterEach(() => { delete process.env.NEXT_PUBLIC_FEATURE_SCAN; });

describe("POST /api/foods/barcode", () => {
  it("gates flag, validates body/auth/size, resolves with hint & provenance, and maps errors", async () => {
    delete process.env.NEXT_PUBLIC_FEATURE_SCAN;
    const off = await post({ gtin: GTIN });
    expect([off.status, (await off.json()).error, mockedUser.mock.calls.length]).toEqual([404, "not_found", 0]);

    process.env.NEXT_PUBLIC_FEATURE_SCAN = "1";
    const ok = await post({ gtin: "4006381333931", hint: { brand: "Ella's" } });
    expect([ok.status, await ok.json()]).toEqual([200, { ...NOT_FOUND, provenance: { ai: false, source: "app" } }]);
    expect(mockedResolve).toHaveBeenCalledWith({}, {}, "user-a",
      { gtin: "4006381333931", hint: { brand: "Ella's" } }, expect.any(Object));
    expect(typeof mockedResolve.mock.calls[0][4]?.scheduleRefresh).toBe("function");

    mockedResolve.mockClear();
    expect([(await post({})).status, (await post({ gtin: 42 })).status, mockedResolve.mock.calls.length]).toEqual([400, 400, 0]);
    mockedUser.mockRejectedValueOnce(new HttpError(401, "unauthorized", "Sign in to continue."));
    expect([(await post({ gtin: GTIN })).status, mockedResolve.mock.calls.length]).toEqual([401, 0]);
    expect((await post({ gtin: GTIN, hint: { name: "x".repeat(9000) } })).status).toBe(413);

    for (const [status, code, msg, gtin] of [
      [400, "invalid_gtin", "That is not a barcode we can read.", "4006381333932"],
      [503, "upstream_unavailable", "The food databases are not answering. Try again in a minute.", GTIN],
    ] as const) {
      mockedResolve.mockRejectedValueOnce(new HttpError(status, code, msg));
      const res = await post({ gtin });
      expect([res.status, (await res.json()).error]).toEqual([status, code]);
    }
    mockedResolve.mockRejectedValueOnce(new Error("relation catalog_barcodes does not exist"));
    const err = await post({ gtin: GTIN });
    expect([err.status, await err.json()]).toEqual([500, { error: "internal", message: "Something went wrong." }]);
  });

  it("says when an FDA report names the barcode, and answers all the same when the reports cannot be read in time", async () => {
    const day = new Date().toISOString().slice(0, 10), report = { recall_number: "F-1", gtin14: [GTIN], reason: "Listeria", classification: "Class I", status: "Ongoing", code_info: "Lot 1", report_date: day };
    const answer = async (food_recalls: TableSpec) => { mockedUser.mockResolvedValueOnce({ userId: "user-a", client: recordingDb({ food_recalls }) }); return (await post({ gtin: GTIN })).json(); };
    expect((await answer([report, { ...report, recall_number: "F-2", gtin14: ["00012345678905"] }])).recalls).toEqual([expect.objectContaining({ kind: "food", id: GTIN, recallNumber: "F-1", codeInfo: "Lot 1" })]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const none of [[], new Error("down")]) expect(await answer(none)).toEqual({ ...NOT_FOUND, provenance: { ai: false, source: "app" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const chain: object = new Proxy({}, { get: (_, key) => (key === "then" ? () => undefined : () => chain) });
      mockedUser.mockResolvedValueOnce({ userId: "user-a", client: chain as never });
      const slow = post({ gtin: GTIN }); await vi.advanceTimersByTimeAsync(1_000);
      expect((await (await slow).json()).recalls).toBeUndefined();
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });

  it("429s past 120/min requests with Retry-After and past 20/min outbound calls", async () => {
    for (let i = 0; i < 120; i += 1) expect((await post({ gtin: GTIN })).status).toBe(200);
    const res = await post({ gtin: GTIN });
    expect([res.status, res.headers.get("retry-after"), (await res.json()).error]).toEqual([429, "60", "rate_limited"]);
    resetRateLimits();
    mockedResolve.mockImplementation(async (_c, _a, _u, _r, deps) => (await deps?.onOutbound?.(), NOT_FOUND));
    for (let i = 0; i < 20; i += 1) expect((await post({ gtin: GTIN })).status).toBe(200);
    expect((await post({ gtin: GTIN })).status).toBe(429);
  });
});
