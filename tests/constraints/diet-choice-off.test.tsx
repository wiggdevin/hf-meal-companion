// @vitest-environment jsdom
// Turning a diet choice off takes off the rule it added. A rule nobody can place stays, and one tap answers for it.
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHandle } from "@/lib/device/account";
import { applyFlagConstraints } from "@/lib/profile/choice-rules-client";
import { persistCompletedOnboarding, savedAsOff, saveOnboardingSettings, type OnboardingPersistence } from "@/lib/profile/onboarding-client";
import { createOnboardingState, onboardingReducer, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { putRow } from "@/lib/sync/idb";
import { resetTestAccount } from "@/tests/helpers/account";
import { answeredProfile, makePersistence } from "@/tests/onboarding/_helpers";
import { rulesAccount } from "./_rules-account";

const m = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), dLoad: vi.fn(), dSave: vi.fn() }));
vi.mock("@/lib/constraints-client", () => ({ loadConstraints: m.load, saveConstraints: m.save }));
vi.mock("@/lib/foods/diet-client", () => ({ loadDiet: m.dLoad, saveDiet: m.dSave }));
import { DietStyleCard } from "@/components/AvoidsView";

type Account = ReturnType<typeof rulesAccount>;
const serve = (a: Account) => { m.load.mockReset().mockImplementation(a.load); m.save.mockReset().mockImplementation(a.save); return a; };
/** An account whose "No peanuts" put the rule there. */
const chosen = async () => { const a = serve(rulesAccount()); await a.put({ avoidAllergens: ["peanut"] }, { on: ["no_peanuts"] }); return a; };
const SAYS = "Your allergy list still blocks peanuts.";
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(async () => { await resetTestAccount(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Edit profile", () => {
  const opened = { ...answeredProfile(), dietPrefs: { text: "", flags: ["no_peanuts"] as PreferenceFlag[] } };
  const off = onboardingReducer(createOnboardingState(opened), { type: "toggle_flag", flag: "no_peanuts" });
  const save = (a: Account, over: Partial<OnboardingPersistence> = {}, state = off) => persistCompletedOnboarding(opened, state, undefined,
    makePersistence({ loadConstraints: a.load, saveConstraints: a.save as never, hasWeighIn: () => true, ...over }));

  it("takes the rule off after the choice is saved as off, and not when that save fails", async () => {
    const a = await chosen(); let during: string[] = [];
    await expect(save(a, { saveSynced: async () => { throw new Error("target refused"); } })).rejects.toThrow("target refused");
    expect(a.rules()).toEqual(["peanut"]);
    const saved = await save(a, { saveSynced: async () => { await new Promise((done) => setTimeout(done, 5)); during = a.rules(); } });
    expect([saved.constraintsSaved, saved.left, during, a.rules()]).toEqual([true, undefined, ["peanut"], []]);
  });
  it("keeps a rule nobody can place, and says so", async () => {
    const a = serve(rulesAccount({ avoid_allergens: ["peanut", "egg"] }));
    expect((await save(a)).left).toMatchObject({ rules: ["peanut"], rev: a.at.row.rev });
    expect(a.rules()).toEqual(["peanut", "egg"]);
  });
  it("keeps the rule of a choice that went away without a tap", async () => {
    const a = await chosen();
    expect((await save(a, {}, { ...off, userOverrides: {} })).left).toMatchObject({ rules: ["peanut"] });
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("only asks when another phone wrote the rules at that moment, and on a later try", async () => {
    const a = await chosen(), stale = { ...await a.load() };
    await a.put({}, { off: ["no_peanuts"] }); await a.put({ avoidAllergens: ["peanut"] }, { on: ["no_peanuts"] });
    expect((await save(a, { loadConstraints: async () => stale })).left).toMatchObject({ rules: ["peanut"] });
    const b = await chosen();
    expect(await save(b, { loadConstraints: async () => null })).toMatchObject({ constraintsSaved: false, choicesOff: ["no_peanuts"] });
    expect(await applyFlagConstraints(accountHandle(), [], { loadConstraints: b.load, saveConstraints: b.save as never }, { off: ["no_peanuts"], ask: true }))
      .toMatchObject({ constraintsSaved: true, left: { rules: ["peanut"] } });
    expect([a.rules(), b.rules()]).toEqual([["peanut"], ["peanut"]]);
  });
  it("only asks when another phone turned the choice on while this one saved it as off", async () => {
    const a = await chosen();
    expect((await save(a, { saveSynced: async () => { await a.put({}, { on: ["no_peanuts"] }); } })).left).toMatchObject({ rules: ["peanut"] });
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("takes nothing off while the choice only waits on this phone", async () => {
    const a = await chosen(); vi.stubGlobal("fetch", async () => { throw new TypeError("no connection"); });
    const queued = await save(a, { saveSynced: (settings, mode, pins, id, stamp, diet) =>
      saveOnboardingSettings(settings, mode, pins, async () => undefined as never, undefined, id, stamp, diet), savedAsOff });
    expect([queued.constraintsSaved, queued.left?.rules, a.rules()]).toEqual([true, ["peanut"], ["peanut"]]);
  });
  it("counts a choice as off only when the saved row says so", async () => {
    const h = await resetTestAccount("22222222-2222-4222-8222-222222222222"), row = (flags: string[]) => putRow(h, "user_settings", "settings", { rev: 3, diet_prefs: { text: "", flags } });
    expect(await savedAsOff(["no_peanuts"])).toBe(false);
    await row(["no_nuts", "vegan"]); expect(await savedAsOff(["no_peanuts"])).toBe(false);
    await row(["vegan"]); expect(await savedAsOff(["no_peanuts"])).toBe(true);
  });
});

describe("Diet style in Foods", () => {
  const open = async (flags: PreferenceFlag[] = ["no_peanuts"]) => {
    const changed = vi.fn(); let rev = 1;
    m.dLoad.mockReset().mockResolvedValue({ dietPrefs: { text: "", flags }, rev });
    m.dSave.mockReset().mockImplementation(async (next: PreferenceFlag[]) => ({ dietPrefs: { text: "", flags: next }, rev: ++rev }));
    render(<DietStyleCard onRulesChanged={changed} />);
    await screen.findByRole("button", { name: "Edit diet style and exclusions" });
    return changed;
  };
  const toggle = async (name: string) => {
    tap("Edit diet style and exclusions"); tap(name); tap("Review change"); await act(async () => tap("Confirm change"));
    await screen.findByText("Diet style changed.");
  };

  it("takes the rule off with the choice, and Undo brings both back", async () => {
    const a = await chosen(), changed = await open();
    await toggle("No peanuts");
    expect([a.rules(), screen.queryByText(SAYS), changed.mock.calls.length]).toEqual([[], null, 1]);
    await act(async () => tap("Undo")); await screen.findByText("Diet style restored.");
    expect(a.rules()).toEqual(["peanut"]);
    await toggle("No peanuts"); expect(a.rules()).toEqual([]);
  });
  it("asks about a rule it cannot place: one tap keeps it, one takes it off", async () => {
    const a = serve(rulesAccount({ avoid_allergens: ["peanut", "egg"] })); await open();
    await toggle("No peanuts");
    expect(screen.getByText(SAYS)).toBeTruthy(); expect(a.rules()).toEqual(["peanut", "egg"]);
    tap("Keep it: peanuts");
    expect([screen.queryByText(SAYS), a.rules()]).toEqual([null, ["peanut", "egg"]]);
    cleanup(); const changed = await open(); await toggle("No peanuts");
    await act(async () => tap("Take it off: peanuts"));
    await waitFor(() => expect(screen.queryByText(SAYS)).toBeNull());
    expect([a.rules(), changed.mock.calls.length]).toEqual([["egg"], 2]);
  });
  it("asks for each rule of a choice, and again when the rules moved under the tap", async () => {
    const a = serve(rulesAccount({ banned_categories: ["onion_garlic", "beans"] })); await open(["low_fodmap"]);
    await toggle("Low FODMAP");
    expect(screen.getByText("Your food rules still block beans and pulses.")).toBeTruthy();
    await a.put({ avoidAllergens: ["sesame"] }, {});
    await act(async () => tap("Take it off: onion and garlic")); await screen.findByText(/Your rules changed elsewhere/);
    expect(a.rules()).toEqual(["sesame", "onion_garlic", "beans"]);
    await act(async () => tap("Take it off: onion and garlic"));
    await waitFor(() => expect(screen.queryByText("Your food rules still block onion and garlic.")).toBeNull());
    expect(a.rules()).toEqual(["sesame", "beans"]); expect(screen.getByText("Your food rules still block beans and pulses.")).toBeTruthy();
  });
  it("says when the rules did not follow, and then only asks", async () => {
    const a = await chosen(); m.load.mockResolvedValueOnce(null); await open();
    await toggle("No peanuts");
    await screen.findByText("Your allergy rules didn’t save. Try again.");
    await act(async () => tap("Try again")); await screen.findByText(SAYS);
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("only asks when another phone turned the choice on while this one saved it as off", async () => {
    const a = await chosen(); await open();
    m.dSave.mockImplementationOnce(async (flags: PreferenceFlag[]) => { await a.put({}, { on: ["no_peanuts"] }); return { dietPrefs: { text: "", flags }, rev: 9 }; });
    await toggle("No peanuts"); await screen.findByText(SAYS);
    expect(a.rules()).toEqual(["peanut"]);
  });
  it("keeps the question on screen through a change that has nothing to do with rules", async () => {
    serve(rulesAccount({ avoid_allergens: ["peanut"] })); await open();
    await toggle("No peanuts"); await toggle("Vegan");
    expect(screen.getByText(SAYS)).toBeTruthy();
  });
  it("still adds a rule that did not save when the next choice is saved", async () => {
    const a = serve(rulesAccount()); await open([]); m.load.mockResolvedValueOnce(null);
    await toggle("No peanuts"); await toggle("Vegan"); screen.getByText("Your allergy rules didn’t save. Try again.");
    await toggle("No eggs");
    expect([a.rules(), screen.queryByText("Your allergy rules didn’t save. Try again.")]).toEqual([["peanut", "egg"], null]);
  });
  it("puts back no rule that the person took off by hand under a choice that stays on", async () => {
    const a = await chosen(); await open(["no_peanuts", "no_soy", "low_fodmap"]);
    await a.put({ avoidAllergens: ["peanut"], bannedCategories: ["onion_garlic"] }, { on: ["low_fodmap"] });
    await toggle("No peanuts"); expect(a.rules()).toEqual(["onion_garlic"]);
    await toggle("No eggs"); expect(a.rules()).toEqual(["egg", "onion_garlic"]);
  });
  it("leaves the rules alone when no choice with a rule changed", async () => {
    const a = await chosen(); await open(); await toggle("Vegan");
    expect([m.load.mock.calls.length, m.save.mock.calls.length, a.rules()]).toEqual([0, 0, ["peanut"]]);
  });
});
