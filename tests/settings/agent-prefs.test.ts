// @vitest-environment jsdom
/** How the agent talks and what it pushes on: read safely, saved without touching the settings next to it, the same on every device. */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentPrefsOf, dietPrefsWithAgent, toggleFocus } from "@/lib/agent-prefs";
import { readAgentPrefs, saveAgentPrefs } from "@/lib/agent-prefs-client";
import type { AccountHandle } from "@/lib/device/account";
import { loadStore, saveStoreFor } from "@/lib/store";
import { syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import { setWaterPrefs } from "@/lib/water-client";
import { FakeSyncServer } from "@/tests/helpers/fake-sync-server";
import { applyElsewhere, freshSync } from "@/tests/sync/_harness";

const START = { agentStyle: "calm", agentFocus: [] };
const DIET = { flags: ["no_eggs"], text: "Soft food", taste: { dislikes: ["t:soft"] }, water: { unit: "ml", goal: "auto" }, lifestyle: { cookingEffort: "minimal" } };

describe("The choice as it is stored", () => {
  it.each<[string, unknown, unknown]>([
    ["no settings yet", null, START], ["settings without a choice", DIET, START],
    ["a style of a newer app", { agentStyle: "pirate", agentFocus: ["protein", "sleep"] }, { agentStyle: "calm", agentFocus: ["protein"] }],
    ["damaged values", { agentStyle: ["direct"], agentFocus: "protein" }, START],
    ["the same focus twice, and more than fit", { agentFocus: ["cook", "cook", "spend", "quick"] }, { agentStyle: "calm", agentFocus: ["cook", "spend"] }],
  ])("reads %s", (_name, stored, want) => { expect(agentPrefsOf(stored)).toEqual(want); });

  it("keeps the diet settings, and holds a key only while it differs from the start", () => {
    const set = dietPrefsWithAgent(DIET, { agentStyle: "direct", agentFocus: ["spend"] });
    expect(set).toEqual({ ...DIET, agentStyle: "direct", agentFocus: ["spend"] });
    expect(dietPrefsWithAgent(set, { agentStyle: "calm" })).toEqual({ ...DIET, agentFocus: ["spend"] });
    expect([dietPrefsWithAgent(set, { agentStyle: "calm", agentFocus: [] }), dietPrefsWithAgent(null, {})]).toEqual([DIET, { flags: [] }]);
  });

  it("leaves a style of a newer app and a diet list that cannot be read as they are", () => {
    const odd = { ...DIET, flags: "no_eggs", agentStyle: "pirate" };
    expect(dietPrefsWithAgent(odd, { agentFocus: ["cook"] })).toEqual({ ...odd, agentFocus: ["cook"] });
  });

  it("takes a focus off at the second tap, and lets a third choice replace the oldest", () => {
    expect([toggleFocus([], "cook"), toggleFocus(["cook"], "cook"), toggleFocus(["cook", "spend"], "quick")])
      .toEqual([["cook"], [], ["spend", "quick"]]);
  });
});

describe("Saving the choice", () => {
  let h: AccountHandle, server: FakeSyncServer;
  const saved = async () => { await syncOnce(h); return server.row("user_settings", "settings")?.diet_prefs; };
  beforeEach(async () => {
    h = await freshSync({ store: true, clearStorage: true });
    server = new FakeSyncServer(); server.seed("user_settings", "settings", { training_kcal: 2400, diet_prefs: DIET });
    vi.stubGlobal("fetch", server.fetch);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("sends the choice, asks for a send at once, and shows it on this device", async () => {
    const queued = vi.fn(); globalThis.addEventListener(OUTBOX_QUEUED_EVENT, queued, { once: true });
    const store = await saveAgentPrefs({ agentStyle: "cheerful" });
    expect([agentPrefsOf(store.settings.dietPrefs), queued.mock.calls.length]).toEqual([{ ...START, agentStyle: "cheerful" }, 1]);
    expect(loadStore().settings.dietPrefs).toEqual(store.settings.dietPrefs);
    expect(await saved()).toEqual({ ...DIET, agentStyle: "cheerful" });
    await saveAgentPrefs({ agentStyle: "calm" });
    expect(await saved()).toEqual(DIET);
  });

  it("keeps a focus and a diet rule that another device saved in the meantime", async () => {
    await syncOnce(h);
    applyElsewhere(server, "user_settings", "settings", { diet_prefs: { ...DIET, flags: ["no_eggs", "vegetarian"], agentFocus: ["cook"] } });
    await saveAgentPrefs({ agentStyle: "teacher" });
    await syncOnce(h);
    expect(await saved()).toEqual({ ...DIET, flags: ["no_eggs", "vegetarian"], agentFocus: ["cook"], agentStyle: "teacher" });
    expect(agentPrefsOf(loadStore().settings.dietPrefs)).toEqual({ agentStyle: "teacher", agentFocus: ["cook"] });
  });

  it("shows a choice that this phone synced with an app from before there was one", async () => {
    applyElsewhere(server, "user_settings", "settings", { diet_prefs: { ...DIET, agentStyle: "direct", agentFocus: ["cook"] } });
    await syncOnce(h); const old = { ...loadStore().settings.dietPrefs!, agentStyle: undefined, agentFocus: undefined };
    saveStoreFor(h, { ...loadStore(), settings: { ...loadStore().settings, dietPrefs: old } }, { silent: true });
    const store = await readAgentPrefs();
    expect([agentPrefsOf(store?.settings.dietPrefs), loadStore().settings.dietPrefs]).toEqual([{ agentStyle: "direct", agentFocus: ["cook"] }, store?.settings.dietPrefs]);
    expect(store?.settings.dietPrefs).toMatchObject({ flags: DIET.flags, taste: DIET.taste });
    expect([await readAgentPrefs(), await allOps(h)]).toEqual([null, []]);
  });

  it("stays when the water unit changes after it", async () => {
    await saveAgentPrefs({ agentFocus: ["protein", "quick"] }); await setWaterPrefs({ unit: "oz" });
    expect(await saved()).toEqual({ ...DIET, water: { unit: "oz", goal: "auto" }, agentFocus: ["protein", "quick"] });
  });

  it("saves nothing and says so on a phone that has not read the settings and is offline", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("offline"); });
    await expect(saveAgentPrefs({ agentStyle: "direct" })).rejects.toThrow("The saved settings are not on this device yet.");
    expect([await allOps(h), agentPrefsOf(loadStore().settings.dietPrefs)]).toEqual([[], START]);
  });
});
