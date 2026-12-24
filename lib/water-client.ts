/** Client water reads/writes backed by atomic `water_log` and `user_settings` outbox ops. */
import { AccountChanged, accountHandle, assertCurrent, type AccountHandle } from "@/lib/device/account";
import { clampGoal, goalColumnFor, goalFor, mergeCups, WATER_GOAL_MIN, type WaterGoalSettings } from "@/lib/water";
import { resolveWaterGoal, waterWeightKg } from "@/lib/water-goal";
import { dietPrefsWithWater, waterPrefsOfDietPrefs, waterUnitFor, type WaterGoalMode, type WaterPrefs } from "@/lib/water-prefs";
import type { WaterUnit } from "@/lib/water-units";
import { allOps, getRow, setLastError } from "@/lib/sync/idb";
import { syncOnce } from "@/lib/sync/client";
import { enqueueWithRow, mutateUserSettings, USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { pendingSettingsOps, readSettingsBaseline } from "@/lib/sync/settings";
import type { DayType } from "@/lib/types";
type Settings = Record<string, unknown> & WaterGoalSettings & { rev?: number };
export type WaterRead = { cups: number; goal: number; unit: WaterUnit; goalMode: WaterGoalMode };
export type WaterSettings = { stored: WaterGoalSettings; prefs: WaterPrefs; profileWeightKg: number | null };
type Target = (current: number, rev: number | null) => { add: number } | { set: number };
const waterSettingsOf = (row: Settings | undefined): WaterSettings => ({
  stored: {
    water_goal_cups: row?.water_goal_cups ?? null,
    water_goal_cups_training: row?.water_goal_cups_training ?? null,
    water_goal_cups_rest: row?.water_goal_cups_rest ?? null,
  },
  prefs: waterPrefsOfDietPrefs(row?.diet_prefs),
  profileWeightKg: waterWeightKg(row?.weight_kg),
});
export async function readWaterSettings(): Promise<WaterSettings> {
  return waterSettingsOf((await getRow(accountHandle(), "user_settings", USER_SETTINGS_KEY)) as Settings | undefined);
}
export async function getWater(localDate: string, dayType: DayType, weightKg?: number | null): Promise<WaterRead> {
  const h = accountHandle();
  const day = (await getRow(h, "water_log", localDate)) as { cups?: number } | undefined;
  const { stored, prefs, profileWeightKg } = waterSettingsOf(
    (await getRow(h, "user_settings", USER_SETTINGS_KEY)) as Settings | undefined);
  const goal = resolveWaterGoal({ dayType, stored, prefs, weightKg: waterWeightKg(weightKg, profileWeightKg) });
  return { cups: Number(day?.cups ?? 0), goal: goal.cups, unit: waterUnitFor(prefs), goalMode: goal.mode };
}
let waterQueue: Promise<unknown> = Promise.resolve();
function writeCups(localDate: string, target: Target, h: AccountHandle = accountHandle(), opId?: string): Promise<number> {
  const run = waterQueue.then(() => writeCupsNow(h, localDate, target, opId));
  waterQueue = run.catch(() => undefined);
  return run;
}
export const addCups = (localDate: string, delta: number): Promise<number> => writeCups(localDate, () => ({ add: delta }));
export async function addCupsWithRev(
  localDate: string, delta: number, h: AccountHandle = accountHandle(), opId?: string,
): Promise<{ cups: number; rev: number | null }> {
  let rev: number | null = null;
  const cups = await writeCups(localDate, (_c, stored) => { rev = (stored ?? 0) + 1; return { add: delta }; }, h, opId);
  return { cups, rev };
}
export async function undoAddedCups(
  localDate: string, cups: number, after: number, afterRev?: number, h: AccountHandle = accountHandle(),
): Promise<boolean> {
  let matched = false;
  await writeCups(localDate, (current, rev) => {
    matched = current === after && (afterRev === undefined || rev === afterRev);
    return { add: matched ? -cups : 0 };
  }, h);
  return matched;
}
export const setCups = (localDate: string, cups: number, h: AccountHandle = accountHandle()): Promise<number> =>
  writeCups(localDate, () => ({ set: cups }), h);
async function writeCupsNow(h: AccountHandle, localDate: string, target: Target, cardOp?: string): Promise<number> {
  try {
    assertCurrent(h);
    const row = (await getRow(h, "water_log", localDate)) as { cups?: number; rev?: number } | undefined;
    const current = Number(row?.cups ?? 0);
    const rev = typeof row?.rev === "number" ? row.rev : null;
    const change = target(current, rev);
    const wanted = "add" in change ? current + change.add : change.set;
    const next = wanted >= current ? mergeCups(current, wanted) : Math.max(0, wanted);
    if (row && Math.round(next) === current) return current;
    const payload = { local_date: localDate, cups: Math.round(next) };
    await enqueueWithRow(h, { ...row, ...payload, rev: (rev ?? 0) + 1 }, {
      op_id: cardOp ?? crypto.randomUUID(), entity: "water_log", entity_id: localDate,
      kind: rev === null ? "create" : "update", base_rev: rev, payload, client_ts: new Date().toISOString(),
      ...(cardOp ? { base_fields: { cups: current } } : {}),
      ...("add" in change ? { added: change.add } : {}),
    });
    return payload.cups;
  } catch (e) {
    if (e instanceof AccountChanged) throw e;
    await setLastError(h, (e instanceof Error ? e.message : "something went wrong").slice(0, 90));
    throw e;
  }
}
const settingsOp = (rev: number | null, payload: Record<string, unknown>) => ({
  op_id: crypto.randomUUID(), entity: "user_settings" as const, entity_id: USER_SETTINGS_KEY,
  kind: rev === null ? "create" as const : "update" as const,
  base_rev: rev, payload, client_ts: new Date().toISOString(),
});
/** Rev 0 is "the account had no saved settings"; another phone may have saved some since. An unsent create means the row was made here. */
async function savedSettingsRead(h: AccountHandle): Promise<boolean> {
  const baseline = await readSettingsBaseline(h);
  if (baseline) return !!baseline.rev;
  return typeof (await getRow(h, "user_settings", USER_SETTINGS_KEY))?.rev === "number"
    && !pendingSettingsOps(await allOps(h)).some((op) => op.base_rev === null);
}
const READ_WAIT_MS = 10_000;
/** A water edit sends the other goal and the diet switches along, so a phone that never read the saved ones must read them first. */
async function mutateSavedSettings<T>(mutate: Parameters<typeof mutateUserSettings<T>>[1]): Promise<T> {
  const h = accountHandle();
  if (!(await savedSettingsRead(h))) {
    const read = syncOnce(h).then(({ pull }) => !pull.hasMore, (e: unknown) => { if (e instanceof AccountChanged) throw e; return false; });
    const whole = await Promise.race([read, new Promise<false>((done) => setTimeout(done, READ_WAIT_MS, false))]);
    if (!whole && !(await savedSettingsRead(h))) throw new Error("The saved settings are not on this device yet.");
  }
  return mutateUserSettings(h, mutate);
}
export async function setGoal(cups: number, dayType: DayType): Promise<number> {
  const goal = clampGoal(cups);
  const column = goalColumnFor(dayType);
  await mutateSavedSettings((row) => {
    const settings = row as Settings;
    const rev = typeof settings.rev === "number" ? settings.rev : null;
    const { rev: _r, user_id: _u, ...columns } = settings;
    void _r; void _u;
    const split = { water_goal_cups_training: goalFor("training-10", settings), water_goal_cups_rest: goalFor("rest", settings) };
    const storedLegacy = Number(columns.water_goal_cups);
    const legacy = Number.isFinite(storedLegacy) && storedLegacy >= WATER_GOAL_MIN ? storedLegacy : split.water_goal_cups_training;
    const payload = {
      ...columns, ...split, water_goal_cups: legacy, [column]: goal,
      diet_prefs: dietPrefsWithWater(columns.diet_prefs, { goal: "manual" }),
    };
    return { row: { ...settings, ...payload }, op: settingsOp(rev, payload), result: goal };
  });
  return goal;
}
export async function setWaterPrefs(patch: WaterPrefs): Promise<WaterPrefs> {
  return mutateSavedSettings((row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    const dietPrefs = dietPrefsWithWater(row.diet_prefs, patch);
    const payload = { diet_prefs: dietPrefs };
    return { row: { ...row, ...payload }, op: settingsOp(rev, payload), result: waterPrefsOfDietPrefs(dietPrefs) };
  });
}
