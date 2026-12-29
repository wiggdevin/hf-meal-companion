/** A water edit on a phone that has not read the saved settings yet changes only what the person changed. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { syncOnce } from "@/lib/sync/client";
import { allOps, appendOp, getRow, putRow } from "@/lib/sync/idb";
import { captureTimeZone } from "@/lib/sync/settings";
import { setGoal, setWaterPrefs } from "@/lib/water-client";
import { resetTestAccount } from "@/tests/helpers/account";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { freshSync } from "@/tests/sync/_harness";

const DIET = { flags: ["no_dairy"], text: "Keep fibre gentle", taste: { dislikes: ["t:soft"] }, water: { unit: "ml", goal: "auto" } };
const SAVED = { training_kcal: 2400, water_goal_cups: 9, water_goal_cups_training: 11, water_goal_cups_rest: 7, diet_prefs: DIET, time_zone: "Europe/Lisbon" };
let h: AccountHandle, server: FakeSyncServer;
const online = (up: boolean) => vi.stubGlobal("fetch", up ? server.fetch : async () => { throw new TypeError("offline"); });
const saved = async () => { online(true); await syncOnce(h); return server.row("user_settings", "settings"); };
beforeEach(async () => {
  h = await freshSync();
  server = new FakeSyncServer(); server.seed("user_settings", "settings", SAVED);
  online(true);
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const goal = () => setGoal(13, "training-10"), unit = () => setWaterPrefs({ unit: "oz" });
const GOAL = { ...SAVED, water_goal_cups_training: 13, diet_prefs: { ...DIET, water: { unit: "ml", goal: "manual" } } };
const UNIT = { ...SAVED, diet_prefs: { ...DIET, water: { unit: "oz", goal: "auto" } } };

it.each([["goal", goal, GOAL], ["unit", unit, UNIT]] as const)("keeps the rest-day goal and the diet rules when the %s changes", async (_name, edit, want) => {
  await edit();
  expect(await saved()).toMatchObject(want);
});

it("does the same when the phone's time zone is already waiting to be sent", async () => {
  await captureTimeZone(h, "America/Denver");
  await goal();
  expect(await saved()).toMatchObject(GOAL);
});

const pullOnly = (async (...args: Parameters<typeof fetch>) => String(args[0]).includes("/api/sync/ops") ? new Response(null, { status: 503 }) : server.fetch(...args)) as typeof fetch;
const sentLater = async () => {
  for (let i = 1; i < 4; i += 1) { vi.setSystemTime(Date.now() + 3_600_000); await saved(); }
  return server.row("user_settings", "settings");
};

it("reads again when another phone saved the first settings after this one found none", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  server = new FakeSyncServer(); vi.stubGlobal("fetch", pullOnly);
  await captureTimeZone(h, "America/Denver");
  await syncOnce(h).catch(() => undefined);
  server.seed("user_settings", "settings", SAVED); online(true);
  await goal();
  expect(await sentLater()).toMatchObject(GOAL);
});

it("does not take a row that an older app version made here for the saved one", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await putRow(h, "user_settings", "settings", { time_zone: "America/Denver", rev: 1 });
  await appendOp(h, { op_id: crypto.randomUUID(), entity: "user_settings", entity_id: "settings", kind: "create", base_rev: null, payload: { time_zone: "America/Denver" }, client_ts: new Date().toISOString() });
  await goal();
  expect(await sentLater()).toMatchObject({ ...GOAL, time_zone: "America/Denver" });
});

it("gives up on a network that does not answer, and says so", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  const saving = expect(goal()).rejects.toThrow("The saved settings are not on this device yet.");
  for (let i = 0; i < 40; i += 1) { await new Promise((done) => setImmediate(done)); await vi.advanceTimersByTimeAsync(500); }
  await saving;
  expect(await allOps(h)).toEqual([]);
});

it.each([["goal", goal, GOAL], ["unit", unit, UNIT]] as const)("offline it saves nothing and says so, and the %s goes through later", async (_name, edit, want) => {
  online(false);
  await expect(edit()).rejects.toThrow("The saved settings are not on this device yet.");
  expect([await allOps(h), await getRow(h, "user_settings", "settings")]).toEqual([[], undefined]);
  expect(await saved()).toMatchObject(SAVED);
  await edit();
  expect(await saved()).toMatchObject(want);
});

it("still saves offline once the settings were read", async () => {
  await syncOnce(h); online(false);
  await goal();
  expect(await saved()).toMatchObject(GOAL);
});

it.each([["goal", goal, GOAL], ["unit", unit, UNIT]] as const)("keeps a damaged list of diet rules on the server when the %s changes", async (_name, edit, want) => {
  server = new FakeSyncServer(); server.seed("user_settings", "settings", { ...SAVED, diet_prefs: { ...DIET, flags: "vegan" } });
  online(true);
  await edit();
  expect(await saved()).toMatchObject({ ...want, diet_prefs: { ...want.diet_prefs, flags: "vegan" } });
});

it("saves the first goal of an account that has no settings", async () => {
  server = new FakeSyncServer(); online(true);
  await goal();
  expect(await saved()).toMatchObject({ water_goal_cups_training: 13, water_goal_cups_rest: 8 });
});

it("writes nothing for either account when the person switches while the settings are read", async () => {
  const other = new FakeSyncServer(); other.seed("user_settings", "settings", { ...SAVED, water_goal_cups_rest: 5 });
  let next: AccountHandle | null = null;
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => { next ??= await resetTestAccount("bbbbbbbb-0000-4000-8000-000000000002"); return server.fetch(...args); });
  await expect(goal()).rejects.toThrow();
  h = next!;
  expect(await allOps(h)).toEqual([]);
  expect(server.received).toEqual([]);
  const mine = server; server = other;
  expect(await saved()).toMatchObject({ water_goal_cups_training: 11, water_goal_cups_rest: 5 });
  expect(mine.row("user_settings", "settings")).toMatchObject(SAVED);
});
