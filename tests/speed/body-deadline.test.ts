/** A stalled response body triggers the same timeout outcome as stalled headers across every client. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureText } from "@/lib/capture-client";
import { searchFoods } from "@/lib/catalog-client";
import { scanGtin, ScanUnavailable } from "@/lib/barcode/client";
import { postTurn, CoachError } from "@/lib/coach-client";
import { DEADLINES } from "@/lib/fetch-with-deadline";
import { resetTimings } from "@/lib/timing";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { TEST_USER } from "@/tests/helpers/account";
import { CTX_UTC, stallingFetch } from "./_fixtures";

const past = (budget: keyof typeof DEADLINES) => vi.advanceTimersByTimeAsync(DEADLINES[budget] + 1);

beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); vi.useFakeTimers(); resetTimings(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a body that never arrives", () => {
  it.each([200, 500])("reads as the capture timeout on status %i", async (status) => {
    const outcome = captureText("two eggs", { ...CTX_UTC, fetchFn: stallingFetch(status) });
    await past("propose");
    expect(await outcome).toEqual({ kind: "error", status: 0, message: "Capture is resting, try search" });
  });

  it("falls back to the foods on this phone for a search", async () => {
    const result = searchFoods("rice", { fetchImpl: stallingFetch(), mine: {} });
    await past("search");
    expect((await result).kind).toBe("offline");
  });

  it("is a scan the sheet can fall back from", async () => {
    const scan = scanGtin({ gtin: "00000000000000" }, { fetchImpl: stallingFetch() }).catch((e: unknown) => e);
    await past("barcode");
    expect(await scan).toBeInstanceOf(ScanUnavailable);
  });

  it("is a coach turn she can send again", async () => {
    const turn = postTurn({ text: "what now" } as never, { fetchImpl: stallingFetch() }).catch((e: unknown) => e);
    await past("coach");
    const error = await turn;
    expect(error).toBeInstanceOf(CoachError);
    expect((error as CoachError).status).toBe(503);
  });
});
