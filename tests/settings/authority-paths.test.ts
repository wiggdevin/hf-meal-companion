/** Settings authority paths: profile edits, unit sync, target pins, and account-change guards. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { persistProfilePatch, persistTargetPin, type SettingsWriteDeps } from "@/components/settings/use-settings-controller";
import { AccountChanged, bindAccount, unbindAccount } from "@/lib/device/account";
import { defaultStore } from "@/lib/store";

describe("Settings authority paths", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const applied = async () => ({ status: "applied" as const, token: {} as never });
  const deps = (): SettingsWriteDeps => ({ applyProfile: vi.fn(applied), applyTargets: vi.fn(applied),
    syncProfile: vi.fn(async () => undefined), load: vi.fn(() => defaultStore()), save: vi.fn() });
  afterEach(unbindAccount);

  it("routes goal edits and cleared values through profile authority", async () => {
    const p = deps();
    await persistProfilePatch(defaultStore(), { goal: "maintain" }, p);
    await persistProfilePatch(defaultStore(), { goal: null }, p);
    await persistProfilePatch(defaultStore(), { birthYear: null }, p);
    expect([1, 2, 3].map((n) => (p.applyProfile as ReturnType<typeof vi.fn>).mock.calls[n - 1][0])).toEqual([
      { kind: "update_profile", goal: "maintain" }, { kind: "update_profile", goal: null }, { kind: "update_profile", birthYear: null }]);
    expect(p.syncProfile).not.toHaveBeenCalled();
  });
  it("syncs display units without deriving targets, and routes calorie pins through target authority", async () => {
    const p1 = deps();
    const next = await persistProfilePatch(defaultStore(), { heightUnit: "cm", weightUnit: "kg" }, p1);
    expect(p1.applyProfile).not.toHaveBeenCalled();
    expect(p1.syncProfile).toHaveBeenCalledWith(
      expect.objectContaining({ heightUnit: "cm", weightUnit: "kg" }), undefined, ["heightUnit", "weightUnit"]);
    expect(p1.save).toHaveBeenCalledWith(next);
    const p2 = deps();
    await persistTargetPin({ dayType: "training", kcal: 2450 }, p2);
    expect(p2.applyTargets).toHaveBeenCalledWith({ kind: "set_targets", dayType: "training", kcal: 2450 });
    expect(p2.save).not.toHaveBeenCalled();
  });
  it.each([
    ["profile write", "applyProfile", (p: SettingsWriteDeps) =>
      persistProfilePatch(defaultStore(), { goal: "maintain", heightUnit: "cm" }, p)],
    ["unit sync", "syncProfile", (p: SettingsWriteDeps) => persistProfilePatch(defaultStore(), { heightUnit: "cm" }, p)],
    ["target pin", "applyTargets", (p: SettingsWriteDeps) =>
      persistTargetPin({ dayType: "both", kcal: null, proteinG: null }, p)],
  ] as const)("writes nothing when account changes during %s", async (_, hook, run) => {
    bindAccount(A); const p = deps();
    p[hook] = vi.fn(async () => { bindAccount(B); return applied(); }) as never;
    await expect(run(p)).rejects.toBeInstanceOf(AccountChanged);
    expect(p.save).not.toHaveBeenCalled();
    if (hook !== "syncProfile") expect(p.load).not.toHaveBeenCalled();
    if (hook === "applyProfile") expect(p.syncProfile).not.toHaveBeenCalled();
  });
});
