// A diet rule goes away only when a phone that showed it takes it off.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { saveBodyProfile } from "@/lib/body-profile-client";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, getRow, setCursor } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { setGoal } from "@/lib/water-client";
import { dietPrefsWithWater, type WaterPrefs } from "@/lib/water-prefs";
import { casServer, enqueueLegacy, FRESH_SETTINGS, gatedServerFetch, serverFetch, type CasServer } from "@/tests/body/cas-server-fixture";
import { resetTestAccount } from "@/tests/helpers/account";
import { USER_A, USER_B } from "./_fixtures";
import { editSettings, freshSync } from "./_harness";

vi.mock("@/lib/sync/food-refs", () => ({ loadAccountFoodSnapshot: async () => ({ foods: [], prefs: [], refs: [] }) }));

const SAVED = { flags: ["no_peanuts", "halal"], text: "No peanuts", lifestyle: { cookingEffort: "quick" } };
const withDiet = (diet_prefs: unknown, rev = 4) => ({ ...FRESH_SETTINGS, rev, diet_prefs });
const offline = (async () => { throw new TypeError("offline"); }) as unknown as typeof fetch;

let h: AccountHandle;
const diet = (server: CasServer) => server.row()?.diet_prefs;
const mirrored = async () => ((await getRow(h, "user_settings", USER_SETTINGS_KEY)) as Record<string, unknown>).diet_prefs;
const setFlags = (flags: string[]) =>
  editSettings(h, (row) => ({ diet_prefs: { ...(row.diet_prefs as object | undefined), flags } }));
/** The water edit of an app version that does not read the saved settings first (`setGoal` now does). */
const setWater = (water: WaterPrefs) => editSettings(h, (row) => ({ diet_prefs: dietPrefsWithWater(row.diet_prefs, water) }));
const sync = async (server: CasServer, passes = 3) => {
  for (let i = 0; i < passes; i += 1) {
    await pushOutbox(h, { fetchFn: serverFetch(server) });
    await pullChanges(h, undefined, { fetchFn: serverFetch(server) });
  }
  expect(await allOps(h)).toEqual([]);
  expect(await mirrored()).toEqual(diet(server));
};

/** After the pause that a failed send needs before it is tried again. */
const later = async (run: () => Promise<void>) => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
  try { await run(); } finally { vi.useRealTimers(); }
};

beforeEach(async () => { h = await freshSync(); });

describe("a settings change made before the saved settings were read", () => {
  it.each<[string, () => Promise<unknown>, Record<string, unknown>]>([
    ["the water goal", () => setWater({ goal: "manual" }), { water: { goal: "manual" } }],
    ["the water unit", () => setWater({ unit: "ml" }), { water: { unit: "ml" } }],
    ["a whole profile without diet preferences", () => editSettings(h, () => ({ height_cm: 165, diet_prefs: null })), {}],
    ["the body profile", () => saveBodyProfile({ height_cm: 165 }), {}],
  ])("keeps every saved diet preference after %s, sent when the phone is back online", async (_name, edit, added) => {
    const server = casServer(withDiet(SAVED));
    await edit();
    await expect(pullChanges(h, undefined, { fetchFn: offline })).rejects.toThrow();
    await sync(server);
    expect(diet(server)).toEqual({ ...SAVED, ...added });
  });

  it("adds a rule picked on this phone, and takes back only that one", async () => {
    const server = casServer(withDiet(SAVED));
    await setFlags(["no_eggs"]);
    await sync(server);
    expect(diet(server)).toEqual({ ...SAVED, flags: ["no_peanuts", "halal", "no_eggs"] });

    h = await freshSync();
    const second = casServer(withDiet(SAVED));
    await setFlags(["no_eggs"]);
    await setFlags([]);
    await sync(second);
    expect(diet(second)).toEqual(SAVED);
  });

  it("keeps the foods to skip that were saved before", async () => {
    const server = casServer(withDiet({ ...SAVED, taste: { dislikes: ["f:olives"] } }));
    await editSettings(h, () => ({ diet_prefs: { flags: [], taste: { dislikes: ["f:beets"] } } }));
    await sync(server);
    expect(diet(server)).toEqual({ ...SAVED, taste: { dislikes: ["f:olives", "f:beets"] } });
  });

  it("clears every rule once the phone has read them, also offline and after a refused send", async () => {
    const server = casServer(withDiet(SAVED));
    await sync(server, 1);
    await setFlags([]);
    await pushOutbox(h, { fetchFn: offline });
    server.moveTo({ ...withDiet(SAVED, 5), training_kcal: 2500 });
    await later(() => sync(server));
    expect(diet(server)).toEqual({ ...SAVED, flags: [] });
    expect(server.row()).toMatchObject({ training_kcal: 2500 });
  });

  it.each([["clears the rules it had read", 4, []], ["keeps rules that changed since it read them", 5, SAVED.flags]])(
    "a change queued by an older app version %s", async (_name, rev, flags) => {
      const server = casServer(withDiet(SAVED, rev));
      await setCursor(h, 1);
      await enqueueLegacy(h, withDiet({ ...SAVED, flags: [] }), { base_rev: 4 });
      await sync(server);
      expect(diet(server)).toEqual({ ...SAVED, flags });
    });

  it("keeps each account's own rules across a switch", async () => {
    const [a, b] = [casServer(withDiet(SAVED)), casServer(withDiet({ flags: ["no_shellfish"] }))];
    h = await resetTestAccount(USER_A);
    await setWater({ goal: "manual" });
    h = await resetTestAccount(USER_B);
    await setWater({ unit: "ml" });
    await sync(b);
    expect(diet(b)).toEqual({ flags: ["no_shellfish"], water: { unit: "ml" } });
    h = await resetTestAccount(USER_A);
    await sync(a);
    expect(diet(a)).toEqual({ ...SAVED, water: { goal: "manual" } });
  });
});

describe("settings saved by another phone in the meantime", () => {
  const firstPull = (server: CasServer) => pullChanges(h, undefined, { fetchFn: serverFetch(server) });

  it.each<[string, unknown, () => Promise<unknown>, Record<string, unknown>]>([
    ["the water goal, with no diet saved", null, () => setWater({ goal: "manual" }), { water: { goal: "manual" } }],
    ["the water unit, with only water saved", { water: { goal: "manual" } }, () => setWater({ unit: "ml" }), { water: { goal: "manual", unit: "ml" } }],
    ["a first rule, with no diet saved", null, () => setFlags(["no_eggs"]), { flags: ["no_peanuts", "halal", "no_eggs"] }],
    ["another rule", { flags: ["no_beef"] }, () => setFlags(["no_beef", "no_eggs"]), { flags: ["no_peanuts", "halal", "no_eggs"] }],
  ])("keeps rules the other phone saved while this one was offline and changed %s", async (_name, read, edit, added) => {
    const server = casServer(withDiet(read));
    await sync(server, 1);
    await edit();
    server.moveTo(withDiet(SAVED, 5));
    await sync(server);
    expect(diet(server)).toEqual({ ...SAVED, ...added });
  });

  it("keeps the other phone's rules when this phone's first save is refused", async () => {
    const server = casServer(null);
    await setWater({ goal: "manual" });
    await firstPull(server);
    server.moveTo(withDiet(SAVED, 1));
    await sync(server);
    expect(diet(server)).toEqual({ ...SAVED, water: { goal: "manual" } });
  });

  it.each([["the water goal", []], ["a rule both phones picked", ["no_peanuts"]]])(
    "keeps them when they arrive while %s is being sent", async (_name, flags) => {
      const server = casServer(null);
      await setFlags(flags);
      await setWater({ goal: "manual" });
      await firstPull(server);
      server.moveTo(withDiet(SAVED, 1));
      const gate = gatedServerFetch(server);
      const sending = pushOutbox(h, { fetchFn: gate.fetchFn });
      await gate.reached;
      await pullChanges(h, 0, { fetchFn: serverFetch(server) });
      expect(await mirrored()).toEqual({ ...SAVED, water: { goal: "manual" } });
      gate.release();
      await sending;
      await sync(server);
      expect(diet(server)).toEqual({ ...SAVED, water: { goal: "manual" } });
    });

  it.each([["other rules", { flags: ["no_peanuts"] }], ["no rules", { flags: [] }], ["no diet", null]])(
    "leaves out a rule taken off again after a failed first save, with %s saved elsewhere", async (_name, saved) => {
      const server = casServer(null);
      await setFlags(["halal"]);
      await firstPull(server);
      await pushOutbox(h, { fetchFn: offline });
      await setFlags([]);
      server.moveTo(withDiet(saved, 1));
      await pullChanges(h, 0, { fetchFn: serverFetch(server) });
      await later(() => sync(server));
      expect(diet(server)).toEqual(saved ?? { flags: [] });
    });

  it.each([["none", [], ["italian", "thai"]], ["another one", ["greek"], ["greek", "italian", "thai"]]])(
    "keeps cuisines picked before the first save arrived, with %s saved elsewhere", async (_name, saved, cuisines) => {
      const server = casServer(null);
      await editSettings(h, () => ({ cuisines: ["italian"] }));
      await firstPull(server);
      await pushOutbox(h, { fetchFn: offline });
      await editSettings(h, () => ({ cuisines: ["italian", "thai"] }));
      server.moveTo({ ...FRESH_SETTINGS, rev: 1, cuisines: saved });
      await pullChanges(h, 0, { fetchFn: serverFetch(server) });
      await later(() => sync(server));
      expect(server.row()?.cuisines).toEqual(cuisines);
    });

  it("keeps every rule edit made on this phone while it was offline", async () => {
    const server = casServer(withDiet({ flags: ["no_beef", "halal"] }));
    await sync(server, 1);
    await setFlags(["no_beef", "halal", "no_eggs"]);
    await setFlags(["halal", "no_eggs"]);
    await setGoal(10, "training-10");
    server.moveTo(withDiet({ flags: ["no_beef", "halal", "no_peanuts"] }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal", "no_peanuts", "no_eggs"], water: { goal: "manual" } });
  });

  it("starts the rule list with the first diet preference, so an older app version cannot read it as missing", async () => {
    const server = casServer(withDiet(null));
    await sync(server, 1);
    await setGoal(10, "training-10");
    await sync(server);
    expect(diet(server)).toEqual({ flags: [], water: { goal: "manual" } });
  });

  it("still clears a rule this phone saved itself when the answer to that save was lost", async () => {
    const server = casServer(null);
    await setFlags(["halal"]);
    await firstPull(server);
    const lost = (async (url: string, init?: RequestInit) => {
      await serverFetch(server)(url, init);
      throw new TypeError("offline");
    }) as unknown as typeof fetch;
    await pushOutbox(h, { fetchFn: lost });
    expect(diet(server)).toEqual({ flags: ["halal"] });
    await setFlags([]);
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await later(() => sync(server));
    expect(diet(server)).toEqual({ flags: [] });
  });
});
