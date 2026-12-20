import { beforeEach, describe, expect, it, vi } from "vitest";
import { actionTitle } from "@/components/CoachActionCard";
import { coachActionSchema, coachActionWireSchema, type CoachAction } from "@/lib/coach/actions";
import { actionLine } from "@/lib/coach/history";
import { deriveTargetRevision } from "@/lib/profile/derive";
import { SETTINGS_CHANGED_EVENT } from "@/lib/settings-events";
import { __resetStoreCache, defaultStore, loadStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({ mutateUserSettings: vi.fn(), persistTargetSet: vi.fn(), restoreTarget: vi.fn() }));
vi.mock("@/lib/sync/outbox", () => ({ mutateUserSettings: mocks.mutateUserSettings, USER_SETTINGS_KEY: "settings" }));
vi.mock("@/lib/targets/client", async (original) => ({
  ...(await original<typeof import("@/lib/targets/client")>()),
  persistDerivedTargetRevisionSet: mocks.persistTargetSet,
  restoreTargetRevisionOnline: mocks.restoreTarget,
}));

import { applyUpdateProfile, undoSettingsAction } from "@/lib/coach/apply-profile";

type ProfileAction = Extract<CoachAction, { kind: "update_profile" }>;
const act = (fields: Partial<ProfileAction>): ProfileAction => ({ kind: "update_profile", actionId: "u1", flagged: [], ...fields });
const PROFILE = { sex: "female" as const, birthYear: 1992, heightCm: 165, weightKg: 58.1,
  activityLevel: "moderate" as const, goal: "maintain" as const, trainingWeekdays: [1, 3, 4, 5] };
const SERVER_ROW = { rev: 3, user_id: "u", height_cm: 165, weight_kg: 80, weight_unit: "lb",
  height_unit: "ft_in", birth_year: 1992, sex: "female", goal: "maintain" };
const { rev: _rev, user_id: _user, ...STORED } = SERVER_ROW;
let ops: Record<string, unknown>[];
let events: number;

beforeEach(async () => {
  vi.clearAllMocks();
  await resetTestAccount();
  ops = [];
  mocks.mutateUserSettings.mockImplementation(async (_h, mutate) => {
    const out = mutate({ ...SERVER_ROW });
    ops.push(out.op as Record<string, unknown>);
    return out.result;
  });
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => { values.set(k, v); }, removeItem: (k: string) => { values.delete(k); } });
  __resetStoreCache();
  const store = defaultStore();
  const rev = { ...deriveTargetRevision({ settings: { ...store.settings, ...PROFILE }, latestWeighInKg: null,
    today: "2026-09-18", trainingWeekdays: [1, 3, 4, 5] }), id: "00000000-0000-4000-8000-000000000009", revision: 8 };
  saveStore({ ...store, settings: { ...store.settings, ...PROFILE, activeTargetProfile: rev } }, { silent: true });
  events = 0;
  globalThis.addEventListener = (() => {}) as never;
  vi.stubGlobal("dispatchEvent", (e: Event) => { if (e.type === SETTINGS_CHANGED_EVENT) events += 1; return true; });
});

describe("update_profile unit fields", () => {
  it("validates unit schemas, positional wire args, card titles, and history line", () => {
    expect([{ kind: "update_profile", weightUnit: "kg" }, { kind: "update_profile", heightUnit: "cm" },
      { kind: "update_profile", weightUnit: "stone" }, { kind: "update_profile", heightUnit: "in" }]
      .map((v) => coachActionSchema.safeParse(v).success)).toEqual([true, true, false, false]);
    const wire = coachActionWireSchema.safeParse({ kind: "update_profile", stringArgs: ["", "", "", "kg", "cm"] });
    expect(wire.success && wire.data).toEqual({ kind: "update_profile", weightUnit: "kg", heightUnit: "cm" });
    expect([act({ weightUnit: "kg" }), act({ heightUnit: "cm" }),
      act({ weightUnit: "lb", heightUnit: "ft_in" }), act({ weightUnit: "kg", goal: "recomp" })].map(actionTitle))
      .toEqual(["Weight unit: kg", "Height unit: cm", "Weight unit: lb · Height unit: ft and in", "Profile updated"]);
    expect(actionLine(act({ weightUnit: "kg" }))).toBe("[action: update_profile weightUnit → kg]");
  });

  it("queues and undoes only the unit column without deriving a target; mixed update derives target", async () => {
    const w = await applyUpdateProfile(act({ weightUnit: "kg" }));
    expect(w.status).toBe("applied");
    expect([mocks.persistTargetSet.mock.calls.length, mocks.mutateUserSettings.mock.calls.length]).toEqual([0, 1]);
    expect(ops[0].payload).toEqual({ ...STORED, weight_unit: "kg" });
    expect(loadStore().settings).toMatchObject({ weightUnit: "kg", weightKg: PROFILE.weightKg });
    expect(events).toBe(1);
    if (w.status !== "applied") throw new Error("not applied");
    expect(w.token).toMatchObject({ kind: "update_profile", fields: ["weightUnit"] });

    const h = await applyUpdateProfile(act({ heightUnit: "cm" }));
    if (h.status !== "applied" || h.token.kind !== "update_profile") throw new Error("token");
    ops.length = 0;
    await undoSettingsAction(h.token);
    expect([mocks.restoreTarget.mock.calls.length, mocks.persistTargetSet.mock.calls.length, ops.length]).toEqual([0, 0, 1]);
    expect(ops[0].payload).toEqual({ ...STORED, height_unit: "ft_in" });
    expect([loadStore().settings.heightUnit ?? "ft_in", events]).toEqual(["ft_in", 3]);

    mocks.persistTargetSet.mockImplementation(async (input) => ({
      revision: { ...deriveTargetRevision(input), id: "00000000-0000-4000-8000-000000000011", revision: 9 },
    }));
    await applyUpdateProfile(act({ weightUnit: "kg", goal: "recomp" }));
    expect(mocks.persistTargetSet).toHaveBeenCalledTimes(1);
    expect([loadStore().settings.weightUnit, loadStore().settings.goal, events]).toEqual(["kg", "recomp", 4]);
  });
});
