// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { clearOnboardingDraft, loadOnboardingDraft, onboardingTargetRequestId, saveOnboardingDraft } from "./draft-store";
import { ACCOUNT_A, ACCOUNT_B } from "@/tests/helpers/coloc/components/Onboarding/_test-helpers";

const reloadStore = async () => {
  vi.resetModules(); (await import("@/lib/device/account")).bindAccount(ACCOUNT_A);
  return import("./draft-store");
};
const resetIdb = () => { (globalThis as { indexedDB: IDBFactory }).indexedDB = new IDBFactory(); };
beforeEach(() => { resetIdb(); bindAccount(ACCOUNT_A); });
afterEach(() => { vi.restoreAllMocks(); unbindAccount(); });

describe("onboarding draft store", () => {
  it("round-trips, overwrites, isolates accounts, clears, requires account, and tolerates missing IDB", async () => {
    expect(await loadOnboardingDraft()).toBeNull();
    await saveOnboardingDraft({ beat: "facts", settings: { goal: "recomp", heightCm: 170 } });
    const l = await loadOnboardingDraft();
    expect([l?.beat, l?.settings, typeof l?.savedAt]).toEqual(["facts", { goal: "recomp", heightCm: 170 }, "string"]);
    await saveOnboardingDraft({ beat: "foods", settings: { goal: "recomp", heightCm: 180 } });
    expect(await loadOnboardingDraft()).toMatchObject({ beat: "foods", settings: { heightCm: 180 } });
    unbindAccount(); bindAccount(ACCOUNT_B); expect(await loadOnboardingDraft()).toBeNull();
    await saveOnboardingDraft({ beat: "facts", settings: { goal: "maintain" } });
    unbindAccount(); bindAccount(ACCOUNT_A); expect(await loadOnboardingDraft()).toMatchObject({ beat: "foods" });
    await clearOnboardingDraft(); expect(await loadOnboardingDraft()).toBeNull();
    unbindAccount(); await saveOnboardingDraft({ beat: "facts", settings: { goal: "recomp" } });
    expect(await loadOnboardingDraft()).toBeNull();
    const orig = globalThis.indexedDB; delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    try {
      await expect(saveOnboardingDraft({ beat: "facts", settings: {} })).resolves.toBeUndefined();
      await expect(loadOnboardingDraft()).resolves.toBeNull();
      await expect(clearOnboardingDraft()).resolves.toBeUndefined();
    } finally { (globalThis as { indexedDB: IDBFactory }).indexedDB = orig; }
  });

  it("expires drafts past 21 days (keeps inside 21 days) and retains pending target request id", async () => {
    const DAY = 24 * 60 * 60 * 1000;
    await saveOnboardingDraft({ beat: "facts", settings: { goal: "recomp" } });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 20 * DAY);
    expect((await loadOnboardingDraft())?.beat).toBe("facts");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 22 * DAY);
    expect(await loadOnboardingDraft()).toBeNull();
    vi.restoreAllMocks(); expect(await loadOnboardingDraft()).toBeNull();
    resetIdb(); const id = await onboardingTargetRequestId("k1");
    await saveOnboardingDraft({ beat: "reward", settings: { goal: "recomp" } });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30 * DAY);
    expect(await loadOnboardingDraft()).toBeNull(); vi.restoreAllMocks();
    expect(await (await reloadStore()).onboardingTargetRequestId("k1")).toBe(id);
  });

  it("keeps target request id across reload, autosave, and midnight; rotates on key change/clear", async () => {
    const first = await onboardingTargetRequestId("request-a");
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    await saveOnboardingDraft({ beat: "facts", settings: { goal: "recomp" } });
    expect((await loadOnboardingDraft())?.targetRequest).toEqual({ id: first, key: "request-a" });
    expect(await (await reloadStore()).onboardingTargetRequestId("request-a")).toBe(first);
    const b = await onboardingTargetRequestId("request-b"); expect(b).not.toBe(first);
    await clearOnboardingDraft(); expect(await onboardingTargetRequestId("request-b")).not.toBe(b);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const { onboardingTargetRequestId: idFor, onboardingTargetRequestKey: keyFor } = await import("./draft-store");
      const key = keyFor({ goal: "lose_fat", heightCm: 170 }, { pregnancy: null, clinicianDiet: false, conditionText: null });
      vi.setSystemTime(new Date("2026-10-08T23:59:50")); const before = await idFor(key);
      vi.setSystemTime(new Date("2026-10-09T00:00:10")); expect(await idFor(key)).toBe(before);
    } finally { vi.useRealTimers(); }
  });
});
