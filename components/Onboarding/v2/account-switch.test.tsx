// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { useStoredEligibility } from "./stored-eligibility";
import { usePreviewAccount } from "./preview-account";
import { defaultStore } from "@/lib/store";
import { SAFETY_CONDITION_TEXT } from "@/lib/profile/rate-eligibility";
import { ACCOUNT_A, ACCOUNT_B, EMPTY_RULES, deferred } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

afterEach(() => { cleanup(); unbindAccount(); });
const switchToB = () => act(() => { unbindAccount(); markAccountReady(bindAccount(ACCOUNT_B)); });

describe("account switching", () => {
  it("stored pace holds stay loading for B and drop late answers for A", async () => {
    bindAccount(ACCOUNT_A);
    const bRead = deferred<unknown>(); const lateA = deferred<unknown>(); let calls = 0;
    const reads = {
      constraints: vi.fn(async () => (++calls === 1 ? { profile: EMPTY_RULES, rev: 1 } : calls === 2 ? lateA.promise : bRead.promise)),
      instances: vi.fn(async () => ({ instances: [], catalog: [], legacyProfileIds: [] })),
    };
    const { result } = renderHook(() => useStoredEligibility(true, 0, reads as never));
    await vi.waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.eligibility).toEqual({ holds: [], minor: false });
    let late: Promise<unknown> | null = null;
    act(() => { late = result.current.refresh(); });
    switchToB();
    expect([result.current.status, result.current.eligibility]).toEqual(["loading", null]);
    lateA.resolve({ profile: EMPTY_RULES, rev: 2 });
    await act(async () => { expect(await late).toBeNull(); });
    expect(result.current.status).toBe("loading");
    await act(async () => { bRead.resolve({ profile: { ...EMPTY_RULES, conditions: [SAFETY_CONDITION_TEXT.pregnant] }, rev: 4 }); });
    await vi.waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.eligibility?.holds).toEqual(["pregnancy"]);
  });

  it("reward preview drops on close and never shows A's foods to B", async () => {
    bindAccount(ACCOUNT_A);
    const storeA = { ...defaultStore(), foods: {} }; const bStore = deferred<void>(); let which = "A";
    const reads = { store: vi.fn(() => ({ ...storeA, marker: which }) as never), eligible: vi.fn() };
    const { result, rerender } = renderHook(({ on }) => usePreviewAccount(on, reads as never), { initialProps: { on: true } });
    await vi.waitFor(() => expect(result.current).not.toBeNull());
    expect((result.current?.store as unknown as { marker: string }).marker).toBe("A");
    rerender({ on: false }); expect(result.current).toBeNull(); switchToB(); which = "B";
    reads.store.mockImplementationOnce(() => { void bStore.promise; return ({ ...storeA, marker: "B" }) as never; });
    rerender({ on: true });
    expect((result.current?.store as unknown as { marker: string } | undefined)?.marker).not.toBe("A");
    await vi.waitFor(() => expect((result.current?.store as unknown as { marker: string }).marker).toBe("B"));
  });
});
