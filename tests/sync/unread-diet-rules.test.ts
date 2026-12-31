// A diet rule goes away only when a phone that showed it takes it off.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { saveBodyProfile } from "@/lib/body-profile-client";
import { pullChanges, pushOutbox } from "@/lib/sync/client";
import { allOps, getMeta, getRow, putMeta, putOp, putRow, setCursor } from "@/lib/sync/idb";
import { USER_SETTINGS_KEY } from "@/lib/sync/outbox";
import { BASELINE_KEY, payloadOf, settingsMirror, type SettingsBaseline, type SettingsIntent, type SettingsOp } from "@/lib/sync/settings-intents";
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

  it("reads two changes in a row that waited without it as two edits", async () => {
    const server = casServer(withDiet({ flags: ["no_peanuts"] }, 5));
    await setCursor(h, 1);
    await enqueueLegacy(h, withDiet({ flags: ["no_beef", "halal"] }), { base_rev: 4 });
    await enqueueLegacy(h, withDiet({ flags: ["no_beef"] }), { base_rev: 4 });
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["no_peanuts", "no_beef"] });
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

  it.each([["none", [], ["italian", "southeast_asian"]], ["another one", ["mediterranean"], ["mediterranean", "italian", "southeast_asian"]]])(
    "keeps cuisines picked before the first save arrived, with %s saved elsewhere", async (_name, saved, cuisines) => {
      const server = casServer(null);
      await editSettings(h, () => ({ cuisines: ["italian"] }));
      await firstPull(server);
      await pushOutbox(h, { fetchFn: offline });
      await editSettings(h, () => ({ cuisines: ["italian", "southeast_asian"] }));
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

describe("a change that the app version before left unsent", () => {
  type Stored = { intents?: SettingsIntent[] };
  /** As that version stored it: the whole rule list, without which rules were added and taken off. The oldest one kept only the values. */
  const inOldForm = async (oldest = false) => {
    const bare = <T extends Stored>(x: T): T => ({ ...x, intents: x.intents?.map((i) => (oldest ? { key: i.key, value: i.value } : { ...i, flags: undefined })) });
    const base = bare((await getMeta<SettingsBaseline>(h, BASELINE_KEY))!), ops = (await allOps(h)).map((op) => bare(op as SettingsOp));
    const sent = ops.find((op) => op.op_id === base.sent) ?? null;
    await putMeta(h, BASELINE_KEY, base);
    for (const op of ops) await putOp(h, op === sent ? op : { ...op, payload: payloadOf(base.row, sent?.intents ?? [], base.intents) });
    await putRow(h, "user_settings", USER_SETTINGS_KEY, settingsMirror(base, sent));
  };
  const read = async (flags: string[]) => { const server = casServer(withDiet({ flags })); await sync(server, 1); return server; };

  it.each([["is sent first", false], ["reads the saved settings first", true]])(
    "adds and takes off only its own rules when the phone %s", async (_name, pullFirst) => {
      const server = await read(["no_beef", "halal"]);
      await setFlags(["no_beef", "no_eggs"]);
      await inOldForm();
      server.moveTo(withDiet({ flags: ["no_beef", "halal", "no_peanuts"] }, 5));
      if (pullFirst) await pullChanges(h, 0, { fetchFn: serverFetch(server) });
      await sync(server);
      expect(diet(server)).toEqual({ flags: ["no_beef", "no_peanuts", "no_eggs"] });
    });

  it("takes a rule off again that is in the change still on its way", async () => {
    const server = await read(["no_beef"]);
    await setFlags(["no_beef", "no_eggs"]);
    await pushOutbox(h, { fetchFn: offline });
    await setFlags(["no_beef"]);
    await inOldForm();
    server.moveTo(withDiet({ flags: ["no_beef", "no_peanuts"] }, 5));
    await later(() => sync(server));
    expect(diet(server)).toEqual({ flags: ["no_beef", "no_peanuts"] });
  });

  it("takes off no rule when the settings it was made on are gone", async () => {
    const server = await read(["no_beef"]);
    await setFlags(["no_beef", "no_eggs"]);
    await pushOutbox(h, { fetchFn: offline });
    server.moveTo(withDiet({ flags: ["no_beef", "no_peanuts"] }, 5));
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await inOldForm();
    await later(() => sync(server));
    expect(diet(server)).toEqual({ flags: ["no_beef", "no_peanuts", "no_eggs"] });
  });

  it("takes off no rule for a change that waits behind one still on its way", async () => {
    const server = await read(["no_beef"]);
    await setFlags(["no_beef", "no_eggs"]);
    await pushOutbox(h, { fetchFn: offline });
    await setFlags(["no_beef", "no_eggs", "halal"]);
    server.moveTo(withDiet({ flags: ["no_beef", "no_peanuts"] }, 5));
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await inOldForm();
    await later(() => sync(server));
    expect(diet(server)).toEqual({ flags: ["no_beef", "no_peanuts", "no_eggs", "halal"] });
  });

  it.each([["rules", { diet_prefs: { flags: ["no_beef", "no_eggs", "halal"] } }, ["no_beef", "no_peanuts", "no_eggs", "halal"]], ["the weight unit", { weight_unit: "kg" }, ["no_beef", "no_peanuts", "no_eggs"]]])(
    "takes off no rule when they change something else before it is sent again, with %s waiting", async (_name, waits, flags) => {
      const server = await read(["no_beef"]);
      await setFlags(["no_beef", "no_eggs"]);
      await pushOutbox(h, { fetchFn: offline });
      await editSettings(h, () => waits);
      server.moveTo(withDiet({ flags: ["no_beef", "no_peanuts"] }, 5));
      await pullChanges(h, 0, { fetchFn: serverFetch(server) });
      await inOldForm();
      await editSettings(h, () => ({ height_cm: 165 }));
      await later(() => sync(server));
      expect(diet(server)).toEqual({ flags });
    });

  it.each<[string, string[], string[], string[]]>([
    ["is taken off, also when another phone saved it under the new name", ["halal"], ["no_peanuts", "halal"], ["halal"]],
    ["stays off when another phone took it off, whatever else was changed", ["no_peanuts", "halal", "no_eggs"], ["halal"], ["halal", "no_eggs"]],
  ])("a rule read under its old name %s", async (_name, waiting, elsewhere, flags) => {
    const server = await read(["no_nuts", "halal"]);
    await setFlags(waiting);
    await inOldForm();
    server.moveTo(withDiet({ flags: elsewhere }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags });
  });

  it("takes off a cuisine that they took off behind a change of the oldest form", async () => {
    const saved = { ...withDiet({ flags: ["no_beef"] }), cuisines: ["italian", "korean"] }, server = casServer(saved);
    await sync(server, 1);
    await editSettings(h, () => ({ cuisines: ["italian", "korean", "thai"], diet_prefs: { flags: ["no_beef", "no_eggs"] } }));
    await pushOutbox(h, { fetchFn: offline });
    await editSettings(h, () => ({ cuisines: ["italian"] }));
    server.moveTo({ ...saved, rev: 5, height_cm: 170 });
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await inOldForm(true);
    await later(() => sync(server));
    expect(server.row()).toMatchObject({ cuisines: ["italian"], diet_prefs: { flags: ["no_beef", "no_eggs"] } });
  });

  it("takes off a cuisine that they took off behind a rule change still on its way", async () => {
    const saved = { ...withDiet({ flags: ["no_beef"] }), cuisines: ["italian"] }, server = casServer(saved);
    await sync(server, 1);
    await setFlags(["no_beef", "no_eggs"]);
    await pushOutbox(h, { fetchFn: offline });
    server.moveTo({ ...saved, cuisines: ["italian", "thai"], rev: 5 });
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await editSettings(h, () => ({ cuisines: ["italian"] }));
    await inOldForm(true);
    await later(() => sync(server));
    expect(server.row()).toMatchObject({ cuisines: ["italian"], diet_prefs: { flags: ["no_beef", "no_eggs"] } });
  });

  it("takes a rule off that was read while another change was on its way", async () => {
    const server = await read(["no_beef"]);
    await setWater({ goal: "manual" } as WaterPrefs);
    await pushOutbox(h, { fetchFn: offline });
    server.moveTo(withDiet({ flags: ["no_beef", "no_peanuts"] }, 5));
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await setFlags(["no_beef"]);
    await inOldForm();
    await later(() => sync(server));
    expect(server.row()?.diet_prefs).toMatchObject({ flags: ["no_beef"] });
  });
});

describe("a diet list that cannot be read", () => {
  const damaged = { flags: "vegan", text: "No animal foods" };

  it.each<[string, () => Promise<unknown>, Record<string, unknown>]>([
    ["the water unit", () => setWater({ unit: "ml" }), { diet_prefs: { water: { unit: "ml" } } }],
    ["the body profile", () => saveBodyProfile({ height_cm: 165 }), { height_cm: 165 }],
    ["a save that lists no rules", () => setFlags([]), {}],
  ])("stays as it is after %s, sent when the phone is back online, for each account", async (_name, edit, saved) => {
    const [a, b] = [casServer(withDiet(damaged)), casServer(withDiet(SAVED))];
    h = await resetTestAccount(USER_A);
    await sync(a, 1);
    await edit();
    await pushOutbox(h, { fetchFn: offline });
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(diet(b)).toEqual(SAVED);
    h = await resetTestAccount(USER_A);
    await later(() => sync(a));
    expect(diet(a)).toMatchObject(damaged);
    expect(a.row()).toMatchObject(saved);
  });

  it("is replaced when the person picks a rule", async () => {
    const server = casServer(withDiet(damaged));
    await sync(server, 1);
    await setFlags(["vegetarian"]);
    await sync(server);
    expect(diet(server)).toEqual({ ...damaged, flags: ["vegetarian"] });
  });
});

describe("a diet list with a choice that this app does not know", () => {
  const unknown = { flags: ["no_beef", "future_rule"], text: "x" };

  it.each<[string, () => Promise<unknown>]>([
    ["a save with no rules", () => setFlags([])],
    ["a clear of every diet preference", () => editSettings(h, () => ({ diet_prefs: null }))],
  ])("keeps that choice and takes off the known one after %s, also offline and after a switch", async (_name, edit) => {
    const [a, b] = [casServer(withDiet(unknown)), casServer(withDiet(SAVED))];
    h = await resetTestAccount(USER_A);
    await sync(a, 1);
    await edit();
    await pushOutbox(h, { fetchFn: offline });
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(diet(b)).toEqual(SAVED);
    h = await resetTestAccount(USER_A);
    await later(() => sync(a));
    expect((diet(a) as { flags: unknown }).flags).toEqual(["future_rule"]);
  });

  const mixed = { flags: ["no_beef", 7], text: "x" };

  it.each<[string, () => Promise<unknown>]>([
    ["only the text", () => editSettings(h, () => ({ diet_prefs: { flags: ["no_beef"], text: "y" } }))],
    ["no rules", () => setFlags([])],
  ])("leaves a list mixed with other values as stored after a save of %s, also offline and after a switch", async (_name, edit) => {
    const [a, b] = [casServer(withDiet(mixed)), casServer(withDiet(SAVED))];
    h = await resetTestAccount(USER_A);
    await sync(a, 1);
    await edit();
    await pushOutbox(h, { fetchFn: offline });
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(diet(b)).toEqual(SAVED);
    h = await resetTestAccount(USER_A);
    await later(() => sync(a));
    expect((diet(a) as { flags: unknown }).flags).toEqual(mixed.flags);
  });

  it("keeps the names in a mixed list when a rule is added", async () => {
    const server = casServer(withDiet(mixed));
    await sync(server, 1);
    await setFlags(["no_beef", "no_eggs"]);
    await sync(server);
    expect((diet(server) as { flags: unknown }).flags).toEqual(["no_beef", "no_eggs"]);
  });
});

describe("clearing every diet preference", () => {
  const clear = () => editSettings(h, () => ({ diet_prefs: null }));

  it("removes nothing when it was made before any settings existed, also offline and after a switch", async () => {
    const [a, b] = [casServer(null), casServer(withDiet(SAVED))];
    h = await resetTestAccount(USER_A);
    await clear();
    await pullChanges(h, undefined, { fetchFn: serverFetch(a) });
    await pushOutbox(h, { fetchFn: offline });
    a.moveTo(withDiet(SAVED, 1));
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(diet(b)).toEqual(SAVED);
    h = await resetTestAccount(USER_A);
    await later(() => sync(a));
    expect(diet(a)).toEqual(SAVED);
  });

  it.each([["no rules", [] as string[]], ["another rule", ["no_beef"]]])(
    "takes off only the rules this phone showed, with %s on it, also offline and after a switch", async (_name, shown) => {
      const [a, b] = [casServer(withDiet({ flags: shown, text: "x" })), casServer(withDiet(SAVED))];
      h = await resetTestAccount(USER_A);
      await sync(a, 1);
      await clear();
      await pushOutbox(h, { fetchFn: offline });
      a.moveTo(withDiet({ flags: [...shown, "no_eggs"], text: "x" }, 5));
      h = await resetTestAccount(USER_B);
      await sync(b, 1);
      expect(diet(b)).toEqual(SAVED);
      h = await resetTestAccount(USER_A);
      await later(() => sync(a));
      expect(diet(a)).toEqual({ flags: ["no_eggs"] });
    });

  it("takes off the foods to skip that this phone showed, and no others", async () => {
    const server = casServer(withDiet({ flags: ["no_beef"], taste: { dislikes: ["f:olives"] } }));
    await sync(server, 1);
    await clear();
    server.moveTo(withDiet({ flags: ["no_beef"], taste: { dislikes: ["f:olives", "f:beets"] } }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: [], taste: { dislikes: ["f:beets"] } });
  });
});

describe("a list changed before the saved settings were read", () => {
  const stored = { ...withDiet(SAVED), cuisines: ["italian"], companions_hidden: ["blueberry"] };

  it.each<[string, Record<string, string[]>[], string[], string[]]>([
    ["adds a pick", [{ cuisines: ["southeast_asian"], companions_hidden: ["sprout"] }], ["italian", "southeast_asian"], ["blueberry", "sprout"]],
    ["keeps the saved picks for an empty list", [{ cuisines: [], companions_hidden: [] }], ["italian"], ["blueberry"]],
    ["takes back its own pick", [{ cuisines: ["southeast_asian", "mediterranean"] }, { cuisines: ["mediterranean"] }], ["italian", "mediterranean"], ["blueberry"]],
  ])("%s, sent when the phone is back online, for each account", async (_name, edits, cuisines, hidden) => {
    const [a, b] = [casServer(stored), casServer(stored)];
    h = await resetTestAccount(USER_A);
    for (const edit of edits) await editSettings(h, () => edit);
    await expect(pullChanges(h, undefined, { fetchFn: offline })).rejects.toThrow();
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(b.row()).toMatchObject({ cuisines: ["italian"], companions_hidden: ["blueberry"] });
    h = await resetTestAccount(USER_A);
    await sync(a);
    expect(a.row()).toMatchObject({ cuisines, companions_hidden: hidden });
  });

  it.each<[string, number, string[], string[], string[]]>([
    ["keeps the saved pick when a pick is added and then every one is cleared", 4, ["italian", "korean"], [], ["italian"]],
    ["takes back a pick that was added and taken off again", 4, ["southeast_asian", "mediterranean"], ["mediterranean"], ["italian", "mediterranean"]],
    ["takes back a pick made on the row this phone had read", 5, ["italian", "korean"], ["italian"], ["italian"]],
  ])("with two changes waiting, %s", async (_name, rev, first, second, cuisines) => {
    const [a, b] = [casServer({ ...stored, rev: 5 }), casServer(stored)];
    h = await resetTestAccount(USER_A);
    await setCursor(h, 1);
    for (const picks of [first, second]) await enqueueLegacy(h, { ...stored, cuisines: picks }, { base_rev: rev });
    await expect(pullChanges(h, undefined, { fetchFn: offline })).rejects.toThrow();
    h = await resetTestAccount(USER_B);
    await sync(b, 1);
    expect(b.row()?.cuisines).toEqual(["italian"]);
    h = await resetTestAccount(USER_A);
    await sync(a);
    expect(a.row()?.cuisines).toEqual(cuisines);
  });
});

// Both names are one rule. Only a rule that someone else just added under the other name stays on.
describe("the old and the new name of the peanut rule", () => {
  /** The waiting change as the app version before stored it, with each name as a rule of its own. */
  const asBefore = async (flags: SettingsIntent["flags"]) => {
    const stored = <T extends { intents?: SettingsIntent[] }>(x: T): T => ({ ...x, intents: x.intents?.map((i) => ({ ...i, flags })) });
    await putMeta(h, BASELINE_KEY, stored((await getMeta<SettingsBaseline>(h, BASELINE_KEY))!));
    for (const op of await allOps(h)) await putOp(h, stored(op as SettingsOp));
  };

  it("keeps the saved rule when two waiting writes switch the old name on and off before the settings were read", async () => {
    const server = casServer(withDiet({ flags: ["no_peanuts"] }, 5));
    await enqueueLegacy(h, withDiet({ flags: ["no_nuts"] }), { base_rev: 4 });
    await enqueueLegacy(h, withDiet({ flags: [] }), { base_rev: 4 });
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["no_peanuts"] });
  });

  it.each([["no_nuts", "no_peanuts"], ["no_peanuts", "no_nuts"]])(
    "takes off %s when another phone saved it as %s, also offline and after a switch", async (shown, elsewhere) => {
      const [a, b] = [casServer(withDiet({ flags: [shown, "halal"] })), casServer(withDiet({ flags: [elsewhere] }))];
      h = await resetTestAccount(USER_A);
      await sync(a, 1);
      await setFlags(["halal"]);
      await pushOutbox(h, { fetchFn: offline });
      a.moveTo(withDiet({ flags: [elsewhere, "halal", "no_eggs"] }, 5));
      h = await resetTestAccount(USER_B);
      await sync(b, 1);
      expect(diet(b)).toEqual({ flags: [elsewhere] });
      h = await resetTestAccount(USER_A);
      await later(() => sync(a));
      expect(diet(a)).toEqual({ flags: ["halal", "no_eggs"] });
    });

  it("takes it off for a change that the app version before stored under the old name only", async () => {
    const server = casServer(withDiet({ flags: ["no_nuts", "halal"] }));
    await sync(server, 1);
    await setFlags(["halal"]);
    await asBefore({ add: [], remove: ["no_nuts"] });
    server.moveTo(withDiet({ flags: ["no_peanuts", "halal"] }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal"] });
  });

  it.each([["both names", ["no_nuts", "no_peanuts"]], ["the old name", ["no_nuts"]]])(
    "stays on when the app version before only dropped the old one of two names, with %s saved now", async (_name, flags) => {
      const server = casServer(withDiet({ flags: ["no_nuts", "no_peanuts"] }));
      await sync(server, 1);
      await setFlags(["no_peanuts", "no_eggs"]);
      await asBefore({ add: ["no_eggs"], remove: ["no_nuts"] });
      await setWater({ unit: "ml" });
      server.moveTo(withDiet({ flags }, 5));
      await sync(server);
      expect([...(diet(server) as { flags: string[] }).flags].sort()).toEqual(["no_eggs", "no_peanuts"]);
    });

  it("stays on when a damaged list kept it after a take-off here and the next change still has it", async () => {
    const server = casServer(withDiet({ flags: ["no_nuts", 3, "halal"] }));
    await sync(server, 1);
    await setFlags(["halal"]);
    expect(await mirrored()).toEqual({ flags: ["no_nuts", 3, "halal"] });
    await setFlags(["no_peanuts", "halal", "no_eggs"]);
    await sync(server);
    expect([...(diet(server) as { flags: string[] }).flags].sort()).toEqual(["halal", "no_eggs", "no_peanuts"]);
  });

  it("does not bring it back with another change when another phone took it off", async () => {
    const server = casServer(withDiet({ flags: ["no_nuts", "halal"] }));
    await sync(server, 1);
    await setFlags(["no_peanuts", "halal", "no_eggs"]);
    server.moveTo(withDiet({ flags: ["halal"] }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal", "no_eggs"] });
  });

  it("stays on when it is taken off and put back here", async () => {
    const server = casServer(withDiet({ flags: ["no_nuts"] }));
    await sync(server, 1);
    await setFlags([]);
    await setFlags(["no_peanuts"]);
    server.moveTo(withDiet({ flags: ["no_nuts", "halal"] }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal", "no_peanuts"] });
  });

  it("keeps the one another phone just added when this phone takes back its own, until it is taken off here too", async () => {
    const server = casServer(withDiet({ flags: ["halal"] }));
    await sync(server, 1);
    await setFlags(["halal", "no_peanuts"]);
    await setFlags(["halal"]);
    server.moveTo(withDiet({ flags: ["halal", "no_nuts"] }, 5));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal", "no_nuts"] });
    await setFlags(["halal"]);
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["halal"] });
  });

  it("keeps it when this phone took back its own, then read and kept the one that another phone added", async () => {
    const server = casServer(withDiet({ flags: [] }));
    await sync(server, 1);
    await setFlags(["no_peanuts"]);
    await setFlags([]);
    server.moveTo(withDiet({ flags: ["no_nuts"] }, 5));
    await pullChanges(h, 0, { fetchFn: serverFetch(server) });
    await setFlags(["no_peanuts"]);
    server.moveTo(withDiet({ flags: ["no_peanuts", "halal"] }, 6));
    await sync(server);
    expect(diet(server)).toEqual({ flags: ["no_peanuts", "halal"] });
  });
});
