// A weigh-in saves the weight and leaves an approved or hand-set target in force.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetStoreCache, defaultSettings, defaultStore, getDay, loadStore, saveStore } from "@/lib/store";
import { drainPendingTargetRevisions, readPendingTargetRevisions } from "@/lib/targets/client";
import { saveMorningWeight, TARGETS_PARTIAL_MESSAGE } from "@/lib/today/water-and-weight";
import type { TargetRevision } from "@/lib/types";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { OTHER_ACCOUNT } from "./_fixtures";

const DATE = "2026-09-19", KEPT = "Weight saved. Your own target was kept. You can change it in Settings, under Body & targets.";
const PROFILE = { sex: "female" as const, birthYear: 1996, heightCm: 165, weightKg: 60,
  activityLevel: "moderate" as const, goal: "recomp" as const, trainingWeekdays: [1, 3, 4, 5] };
const DERIVED: TargetRevision = {
  id: "00000000-0000-4000-8000-000000000001", revision: 1, source: "derived", effectiveFrom: "2026-09-01",
  training: { kcal: 2016, protein: 154, carbs: 190, fat: 71 }, rest: { kcal: 1864, protein: 154, carbs: 152, fat: 71 },
  pins: { trainingKcal: null, restKcal: null, proteinG: null },
  inputs: { effectiveDate: "2026-09-01", weightKg: 60, weightSource: "weigh-in", trainingWeekdays: [1, 3, 4, 5],
    activity: "moderate", goal: "recomp", goalRateBpWeek: 0, formulaName: "profile-energy-v1" },
};
const OWN: [string, TargetRevision][] = [
  ["an approved target", { ...DERIVED, source: "proposal", inputs: { ...DERIVED.inputs, formulaName: "adaptive-tdee-v1" } }],
  ["a training-day calorie pin", { ...DERIVED, source: "manual", pins: { trainingKcal: 2300, restKcal: null, proteinG: null } }],
  ["own grams", { ...DERIVED, source: "manual", inputs: { ...DERIVED.inputs, formulaName: "manual-macro-v1" } }],
];
const onPhone = (target: TargetRevision) => saveStore({ ...defaultStore(), settings: { ...defaultSettings(), ...PROFILE,
  trainingKcal: target.pins.trainingKcal, activeTargetProfile: target, targetHistory: [target] } });
/** Saves weights, and answers a weigh-in's targets as the route does when `held` is the person's own. */
const server = (held: TargetRevision) => vi.fn<typeof fetch>(async (url) => String(url).startsWith("/api/targets")
  ? Response.json({ error: "target_changed", revision: held }, { status: 409 })
  : Response.json({ kg: 77.111, sampleId: "s" }));
const targetsDown = vi.fn<typeof fetch>(async (url) => {
  if (String(url).startsWith("/api/targets")) throw new TypeError("offline");
  return Response.json({ kg: 77.111, sampleId: "s" });
});
const weigh = (fetchImpl: typeof fetch) => saveMorningWeight(DATE, 170, () => {}, { fetchImpl, targetDate: DATE, detailed: true });
const kept = { ok: true, partial: "targets", message: KEPT, previousTargetRevisionId: null, kept: true };

beforeEach(async () => {
  await resetTestAccount(); globalThis.indexedDB = new IDBFactory();
  const cells = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => cells.get(k) ?? null, setItem: (k: string, v: string) => void cells.set(k, v),
    removeItem: (k: string) => void cells.delete(k), clear: () => cells.clear(), key: (i: number) => [...cells.keys()][i] ?? null,
    get length() { return cells.size; } });
  __resetStoreCache();
});

describe("a weigh-in and the person's own target", () => {
  it.each(OWN)("saves the weight, keeps %s and says so", async (_name, own) => {
    onPhone(own);
    expect(await weigh(server(own))).toEqual(kept);
    expect([getDay(DATE)?.weightLb, loadStore().settings.activeTargetProfile]).toEqual([170, own]);
  });
  it("says so when the server has a hand-set target that this phone has not read", async () => {
    onPhone(DERIVED);
    const theirs = { ...OWN[1][1], id: "00000000-0000-4000-8000-000000000002", revision: 2 };
    expect(await weigh(server(theirs))).toEqual(kept);
    expect(loadStore().settings.activeTargetProfile?.id).toBe(theirs.id);
  });
  it.each(OWN)("waits offline with %s, and a replay after another account keeps it", async (_name, own) => {
    onPhone(own);
    expect(await weigh(targetsDown)).toEqual({ ...kept, targetRequestId: expect.any(String) });
    unbindAccount();
    const b = bindAccount(OTHER_ACCOUNT), none = server(own);
    await expect(drainPendingTargetRevisions(b, { fetchImpl: none })).resolves.toEqual({ posted: 0, pending: 0 });
    expect(none).not.toHaveBeenCalled();
    unbindAccount();
    const a = bindAccount(TEST_USER), replay = server(own);
    await expect(drainPendingTargetRevisions(a, { fetchImpl: replay })).resolves.toEqual({ posted: 1, pending: 0 });
    expect([replay.mock.calls.length, loadStore().settings.activeTargetProfile?.id, await readPendingTargetRevisions(a)]).toEqual([1, own.id, []]);
  });
  it("says the own target was kept when the server cannot send it", async () => {
    onPhone(DERIVED);
    const refused = vi.fn<typeof fetch>(async (url) => String(url).startsWith("/api/targets")
      ? Response.json({ error: "own_target", message: "Your own target was kept." }, { status: 409 })
      : Response.json({ kg: 77.111, sampleId: "s" }));
    expect(await weigh(refused)).toEqual({ ok: true, partial: "targets", previousTargetRevisionId: null,
      message: "Weight saved. Your targets were not changed: Your own target was kept." });
    expect(await readPendingTargetRevisions(bindAccount(TEST_USER))).toEqual([]);
  });
  it("still says the formula target will refresh when its update cannot be sent", async () => {
    onPhone(DERIVED);
    expect(await weigh(targetsDown)).toMatchObject({ partial: "targets", message: TARGETS_PARTIAL_MESSAGE });
  });
});
