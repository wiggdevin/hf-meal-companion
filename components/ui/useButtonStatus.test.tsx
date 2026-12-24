// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIRM_MS, ERROR_MS, useButtonStatus } from "@/components/ui/useButtonStatus";
import { deferred, flush } from "@/tests/helpers/coloc/components/ui/_test-helpers";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("useButtonStatus", () => {
  it.each([["is saved", true], ["fails", false]])("starts no timer when a write %s after its button has gone", async (_how, saved) => {
    const op = deferred<string>(), { result, unmount } = renderHook(() => useButtonStatus());
    let settled!: ReturnType<typeof result.current.run<string>>;
    act(() => { settled = result.current.run(() => op.promise); });
    await act(async () => { await flush(); }); expect(result.current.status).toBe("pending"); unmount();
    await act(async () => { if (saved) op.resolve("saved"); else op.reject(new Error("offline")); await settled; });
    expect((await settled).ok).toBe(saved); expect(vi.getTimerCount()).toBe(0);
  });

  it.each([["", undefined], [" under Strict Mode, which runs every effect twice", StrictMode]])(
    "ends the confirmation and the error%s", async (_how, wrapper) => {
      const { result } = renderHook(() => useButtonStatus(), { wrapper });
      for (const [op, shown, ms] of [
        [async () => "ok", "success", CONFIRM_MS], [async () => { throw new Error("offline"); }, "error", ERROR_MS],
      ] as const) {
        await act(async () => { await result.current.run<unknown>(op); }); expect(result.current.status).toBe(shown);
        act(() => vi.advanceTimersByTime(ms - 1)); expect(result.current.status).toBe(shown);
        act(() => vi.advanceTimersByTime(1)); expect(result.current.status).toBe("idle");
      }
    });
});
