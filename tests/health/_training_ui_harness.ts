import { act, fireEvent, screen } from "@testing-library/react";
import { expect, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { held } from "@/tests/fixtures/jados-health/training-devices";
import { openLane3Train, reopenLane3 } from "@/tests/fixtures/jados-health/training-lane3-host";
import { button, gone, sees, signal, tap } from "@/tests/fixtures/jados-health/training-screen";
import { mockStorageThrow, OTHER_ACCT } from "./_training_fixtures";

export const shown = (name: string | RegExp) => screen.queryByRole("button", { name }) !== null;
export const storedSnapshot = () => JSON.stringify(Object.entries({ ...localStorage }).sort());
export function planScreen(toggleLabel: string) {
  const panel = async () => document.getElementById((await button(toggleLabel)).getAttribute("aria-controls")!)!;
  const open = async () => { await openLane3Train(); await tap(toggleLabel); };
  const reopenOffline = async () => { await reopenLane3(); await signal("offline"); await tap(toggleLabel); };
  const taps = async (...names: (string | RegExp)[]) => { for (const n of names) await tap(n); };
  const seesAll = async (...items: (string | RegExp)[]) => { for (const s of items) await sees(s); };
  const saveAndSee = async () => { await tap("Save to this device"); await sees("Saved to this device."); };
  const quotaRetry = async (errMsg: string, checkDraft: () => Promise<void>) => {
    const full = mockStorageThrow("setItem", "QuotaExceededError");
    await tap("Save to this device");
    await sees(errMsg);
    full.mockRestore();
    await checkDraft();
    await saveAndSee();
    await gone(errMsg);
  };
  const startRetry = async (mockStart: unknown, name: string, waitReady: () => Promise<unknown>) => {
    vi.mocked(mockStart as () => Promise<unknown>).mockRejectedValueOnce(new Error("no storage"));
    await tap(name);
    await sees("That didn't work. Nothing was changed. Try again.");
    expect(await held()).toEqual([]);
    await tap(name);
    await waitReady();
    await sees("Saved to your account.");
  };
  const checkAccountIsolation = async (
    saveSpy: unknown, editDraft: () => Promise<void>, checkHidden: () => Promise<void>, checkRestored: () => Promise<void>,
  ) => {
    const before = storedSnapshot();
    await editDraft();
    const save = await button("Save to this device");
    await act(async () => { unbindAccount(); bindAccount(OTHER_ACCT); });
    fireEvent.click(save);
    expect([shown("Save to this device"), storedSnapshot(), vi.mocked(saveSpy as () => unknown).mock.calls])
      .toEqual([false, before, []]);
    await reopenLane3("tablet", OTHER_ACCT);
    await tap(toggleLabel);
    await button("Preview plan");
    await checkHidden();
    await reopenLane3();
    await tap(toggleLabel);
    await checkRestored();
  };
  return { panel, open, reopenOffline, shown, stored: storedSnapshot, taps, seesAll, saveAndSee,
    quotaRetry, startRetry, checkAccountIsolation };
}
