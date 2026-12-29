// @vitest-environment jsdom
// Phase 13 slice 4 DietaryProfilePickerView + UI audit 2026-10-18 §10 (errors, lanes, reward card, draft clamp).
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import DietaryProfilePicker, { DietaryProfilePickerView } from "@/components/Onboarding/DietaryProfilePicker";
import { laneCount, pickLane } from "@/components/Onboarding/FallingFoodPile";
import RewardPlateCard from "@/components/Onboarding/reward/RewardPlateCard";
import type { ProfileSummary } from "@/lib/policy/profiles/catalog-summary";
import type { ProfileInstance } from "@/lib/policy/profiles/types";
import { resetTestAccount } from "@/tests/helpers/account";

const api = vi.hoisted(() => ({ fetch: vi.fn(), confirm: vi.fn(), remove: vi.fn(), load: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/profile/instances-client", () => ({
  fetchProfileInstances: api.fetch, confirmProfileInstance: api.confirm, removeProfileInstance: api.remove }));
vi.mock("@/lib/constraints-client", async (orig) => ({ ...(await orig<typeof import("@/lib/constraints-client")>()),
  loadConstraints: api.load, saveConstraints: api.save }));

afterEach(cleanup);

const CATALOG: ProfileSummary[] = [
  { id: "vegan", label: "Vegan", category: "ethical_lifestyle", synonyms: ["vegan", "plant-based (strict)"],
    do: ["Offer plant-based proteins."], dont: ["Treat honey as vegan."], hardBasis: "user_rule",
    requiresUserConfirmation: false, options: [],
    items: [{ facet: "contains_animal_product", strength: "never", hardBasis: "user_rule" }] },
  { id: "g6pd_deficiency", label: "G6PD deficiency", category: "medical_condition",
    synonyms: ["G6PD deficiency", "favism"], do: ["Ask before adding fava beans."], dont: ["Assume fava is safe."],
    hardBasis: "user_confirmed_safety", requiresUserConfirmation: true, options: [],
    items: [{ facet: "fava_bean", strength: "never", hardBasis: "user_confirmed_safety" },
      { facet: "protein_dense", strength: "prefer", hardBasis: null }] },
  { id: "halal", label: "Halal", category: "religious_cultural", synonyms: ["halal"], do: [], dont: [],
    hardBasis: "religious", requiresUserConfirmation: true,
    options: [{ id: "zabiha_meat_only", label: "Meat must be halal-slaughtered", default: true },
      { id: "no_carmine", label: "Avoid carmine and insect ingredients", default: false }],
    items: [{ facet: "pork", strength: "never", hardBasis: "religious" },
      { facet: "alcohol", strength: "never", hardBasis: "religious" },
      { facet: "blood_product", strength: "never", hardBasis: "religious" }] },
  { id: "pescatarian", label: "Pescatarian", category: "ethical_lifestyle", synonyms: ["pescatarian"], do: [], dont: [],
    hardBasis: "user_rule", requiresUserConfirmation: true, options: [],
    items: [{ facet: "meat", strength: "never", hardBasis: "user_rule" },
      { facet: "fish_seafood", strength: "prefer", hardBasis: "user_rule" }] },
];
const inst = (profileId: string, options: Record<string, boolean> = {}): ProfileInstance =>
  ({ profileId, source: "user_stated", confirmedAt: "2026-09-24T00:00:00Z", rules: [], options });
const view = (props: Partial<React.ComponentProps<typeof DietaryProfilePickerView>> = {}) =>
  render(<DietaryProfilePickerView catalog={CATALOG} instances={[]} query="" busyId={null}
    onQueryChange={() => {}} onConfirm={() => {}} onRemove={() => {}} {...props} />);
const ruleInput = () => screen.getByLabelText("Custom food rule") as HTMLInputElement;
const clickBtn = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("DietaryProfilePickerView", () => {
  it("hides results under 2 chars, matches label/synonym, and shows plain-language do/dont copy", () => {
    let r = view({ query: "v" }); expect(screen.queryByText("Vegan")).toBeNull(); r.unmount();
    r = view({ query: "vegan" });
    expect(screen.getByText("Vegan")).toBeTruthy();
    expect(screen.getByText("Do: Offer plant-based proteins.")).toBeTruthy();
    expect(screen.getByText(/Treat honey as vegan\./)).toBeTruthy(); r.unmount();
    view({ query: "favism" }); expect(screen.getByText("G6PD deficiency")).toBeTruthy();
  });

  it("bundles only non-medical/soft items in blanket add and isolates medical/hard item confirmations", () => {
    const onConfirm = vi.fn();
    let r = view({ query: "vegan", onConfirm });
    fireEvent.click(screen.getByText("Add to my profile"));
    expect(onConfirm).toHaveBeenCalledWith("vegan", [{ facet: "contains_animal_product", confirmed: true }]); r.unmount();

    onConfirm.mockClear(); r = view({ query: "g6pd", onConfirm });
    expect(screen.getByText(/Your clinician.s advice comes first/)).toBeTruthy();
    fireEvent.click(screen.getByText("Confirm"));
    expect(onConfirm).toHaveBeenCalledWith("g6pd_deficiency", [{ facet: "fava_bean", confirmed: true }]);
    fireEvent.click(screen.getByText("Add to my profile"));
    expect(onConfirm).toHaveBeenLastCalledWith("g6pd_deficiency", [{ facet: "protein_dense", confirmed: true }]); r.unmount();

    onConfirm.mockClear(); r = view({ query: "halal", onConfirm });
    expect(screen.queryByText("Add to my profile")).toBeNull();
    for (const label of ["pork", "alcohol", "blood product"]) expect(screen.getByText(label)).toBeTruthy();
    clickBtn("Confirm alcohol");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith("halal", [{ facet: "alcohol", confirmed: true }]); r.unmount();

    onConfirm.mockClear(); view({ query: "pescatarian", onConfirm });
    fireEvent.click(screen.getByText("Add to my profile"));
    expect(onConfirm).toHaveBeenCalledWith("pescatarian", [{ facet: "fish_seafood", confirmed: true }]);
    clickBtn("Confirm meat");
    expect(onConfirm).toHaveBeenLastCalledWith("pescatarian", [{ facet: "meat", confirmed: true }]);
  });

  it("toggles variants, shows Added/legacy/remove states, surfaces errors, and labels rule kinds in words", () => {
    const onConfirm = vi.fn(); const onRemove = vi.fn(); const retry = vi.fn();
    let r = view({ query: "halal", instances: [inst("halal", { zabiha_meat_only: true })], onConfirm });
    expect(screen.getByRole("button", { name: "Meat must be halal-slaughtered", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Avoid carmine and insect ingredients", pressed: false }));
    expect(onConfirm).toHaveBeenCalledWith("halal", [], { no_carmine: true }); r.unmount();

    r = view({ query: "vegan", instances: [inst("vegan")], onRemove });
    expect(screen.getByText("Added")).toBeTruthy(); expect(screen.queryByText("Add to my profile")).toBeNull();
    fireEvent.click(screen.getByText("Remove")); expect(onRemove).toHaveBeenCalledWith("vegan"); r.unmount();

    r = view({ query: "vegan", instances: [inst("vegan")], legacyProfileIds: ["vegan"] });
    expect(screen.queryByText("Remove")).toBeNull(); expect(screen.getByText("Set in your preferences")).toBeTruthy(); r.unmount();

    const msg = "Couldn’t save this rule. Check your connection and try again.";
    r = view({ query: "vegan", rowError: { profileId: "vegan", message: msg } });
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t save this rule"); r.unmount();

    r = view({ catalog: [], catalogReady: false, catalogError: true, onRetryCatalog: retry });
    expect(screen.getByRole("alert").textContent).toContain("Couldn’t load the dietary profiles.");
    clickBtn("Try again"); expect(retry).toHaveBeenCalledTimes(1); r.unmount();

    view({
      query: "vegan", onAddCustomRule: async () => true,
      customRules: [{ id: "r1", kind: "ingredient", text: "garlic" }, { id: "r2", kind: "cuisine", text: "Thai" }],
    });
    expect(screen.queryByText(/Jev/)).toBeNull();
    expect(screen.getByRole("radio", { name: "Ingredient" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Cuisine" })).toBeTruthy();
    expect(screen.getByText("garlic · Avoid this ingredient")).toBeTruthy();
    expect(screen.getByText("Thai · Avoid this cuisine")).toBeTruthy();
  });
});

describe("the number of search results", () => {
  it("is read out from a region that stays on the page", () => {
    const at = (query: string, catalogReady = true) => <DietaryProfilePickerView catalog={CATALOG} instances={[]} query={query}
      catalogReady={catalogReady} busyId={null} onQueryChange={() => {}} onConfirm={() => {}} onRemove={() => {}} />;
    const { rerender, container } = render(at(""));
    const region = container.querySelector("[aria-live=polite]:not([role])")!;
    const said = (query: string, ready?: boolean) => { rerender(at(query, ready)); return region.textContent; };
    expect([said(""), said("vegan"), said("an"), said("zzz"), said("z"), said("vegan", false)])
      .toEqual(["", "1 result", "2 results", "No results", "", ""]);
    expect(region.isConnected).toBe(true);
  });
});

describe("a rule that needs an end date", () => {
  const catalog: ProfileSummary[] = [{ id: "disulfiram", label: "Disulfiram", category: "medication_interaction",
    synonyms: ["disulfiram"], do: [], dont: [], hardBasis: "user_confirmed_safety", requiresUserConfirmation: true, options: [],
    items: [{ facet: "alcohol", strength: "never", hardBasis: "user_confirmed_safety" }] }];
  const rule = (expiresAt: string) => ({ ...inst("disulfiram"),
    rules: [{ facet: "alcohol", confirmation: "confirmed", expiresAt } as never] });

  it("asks until when, takes no past day, and sends the end of that day", () => {
    const confirm = vi.fn();
    view({ catalog, query: "disulfiram", onConfirm: confirm });
    const button = screen.getByRole("button", { name: "Confirm alcohol" }) as HTMLButtonElement;
    const field = screen.getByLabelText("Until when? alcohol");
    expect(button.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "2000-01-01" } });
    expect(button.disabled).toBe(true);
    fireEvent.change(field, { target: { value: "2999-03-04" } });
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith("disulfiram",
      [{ facet: "alcohol", confirmed: true, expiresAt: new Date(2999, 2, 4, 23, 59, 59, 999).toISOString() }]);
  });

  it("asks again once the date has passed, and not before", () => {
    const r = view({ catalog, query: "disulfiram", instances: [rule("2999-01-01T00:00:00.000Z")] });
    expect(screen.queryByLabelText("Until when? alcohol")).toBeNull(); r.unmount();
    view({ catalog, query: "disulfiram", instances: [rule("2000-01-01T00:00:00.000Z")] });
    expect(screen.getByLabelText("Until when? alcohol")).toBeTruthy();
    expect(screen.queryByText("Confirmed")).toBeNull();
  });
});

describe("DietaryProfilePicker after a save", () => {
  it("says what was saved and keeps focus in the group whose button went away", async () => {
    await resetTestAccount();
    let halal = inst("halal");
    api.fetch.mockResolvedValue({ catalog: CATALOG, instances: [], legacyProfileIds: [] });
    api.confirm.mockImplementation(async (_h: unknown, id: string, c: { facet: string }[]) => (id === "halal"
      ? (halal = { ...halal, rules: [...halal.rules, ...c.map((f) => ({ facet: f.facet, confirmation: "confirmed" }) as never)] }) : inst(id)));
    api.remove.mockResolvedValue(undefined);
    api.load.mockResolvedValue({ profile: { custom_rules: [] }, rev: 1 });
    api.save.mockImplementation(async (p: { customRules: unknown }) => ({ status: "ok", rev: 2, profile: { custom_rules: p.customRules } }));
    render(<DietaryProfilePicker />);
    const status = await screen.findByRole("status"); await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    const search = (value: string) => fireEvent.change(screen.getByLabelText("Search dietary profiles"), { target: { value } });
    const press = async (name: string, said: string, heading: string) => {
      const button = await screen.findByRole("button", { name });
      button.focus(); fireEvent.click(button); expect(status.textContent).toBe("");
      await waitFor(() => expect(status.textContent).toBe(said));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: heading })));
    };
    search("halal");
    await press("Confirm pork", "Halal: pork rule confirmed.", "Halal");
    await press("Confirm alcohol", "Halal: alcohol rule confirmed.", "Halal");
    // The server keeps a rule that still needs a date unconfirmed: it must not be called confirmed.
    api.confirm.mockImplementationOnce(async () => ({ ...halal, rules: [...halal.rules, { facet: "blood_product", confirmation: "unconfirmed" } as never] }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm blood product" }));
    await waitFor(() => expect(status.textContent).toBe("Halal: blood product rule saved, but not active yet."));
    search("vegan");
    await press("Add to my profile", "Vegan: added to your profile.", "Vegan");
    await press("Remove", "Vegan: removed.", "Vegan");
    search("garlic");
    await press("Add rule", "garlic added.", "Add your own food rule");
    // A person who has moved on is not pulled back, and a failed save claims nothing.
    search("halal"); fireEvent.click(await screen.findByRole("button", { name: "Confirm blood product" }));
    const box = screen.getByLabelText("Search dietary profiles"); box.focus();
    await waitFor(() => expect(status.textContent).toBe("Halal: blood product rule confirmed."));
    expect(document.activeElement).toBe(box);
    api.remove.mockRejectedValueOnce(new Error("offline")); clickBtn("Remove");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn’t remove this rule"));
    expect(status.textContent).toBe("");
  });
});

describe("two rules saving at once", () => {
  it("keeps each row, and the whole picker, pending until its own save is done", async () => {
    await resetTestAccount();
    api.fetch.mockResolvedValue({ catalog: CATALOG, instances: [], legacyProfileIds: [] });
    api.load.mockResolvedValue({ profile: { custom_rules: [] }, rev: 1 });
    const done: Record<string, () => void> = {};
    api.confirm.mockImplementation((_h: unknown, id: string) => new Promise((r) => { done[id] = () => r(inst(id)); }));
    const writes = vi.fn();
    render(<DietaryProfilePicker onWriteState={writes} />);
    fireEvent.change(screen.getByLabelText("Search dietary profiles"), { target: { value: "an" } });
    const [vegan, pescatarian] = await screen.findAllByRole("button", { name: "Add to my profile" }) as HTMLButtonElement[];
    fireEvent.click(vegan); fireEvent.click(pescatarian);
    expect([vegan.disabled, pescatarian.disabled]).toEqual([true, true]);
    await act(async () => done.vegan());
    expect([pescatarian.disabled, writes.mock.lastCall?.[0].pending]).toEqual([true, true]);
    await act(async () => done.pescatarian());
    expect(writes.mock.lastCall?.[0].pending).toBe(false);
  });
});

describe("DietaryProfilePickerView custom rule fallback", () => {
  it("handles miss copy, ingredient/guidance saves, failure retention, absence, unloaded catalog, cap, and length", async () => {
    const ok = vi.fn(async () => true);
    let r = view({ query: "garlic", onAddCustomRule: ok });
    expect(screen.getByText(/No profile matches “garlic”/)).toBeTruthy();
    expect([ruleInput().value, (screen.getByRole("radio", { name: "Ingredient" }) as HTMLInputElement).type])
      .toEqual(["garlic", "radio"]);
    clickBtn("Add rule"); expect(ok).toHaveBeenCalledWith({ kind: "ingredient", text: "garlic" });
    await waitFor(() => expect(ruleInput().value).toBe("")); r.unmount();

    r = view({ query: "vegan", onAddCustomRule: ok });
    expect(screen.queryByText(/No profile matches/)).toBeNull(); r.unmount();

    r = view({ query: "garlic", onAddCustomRule: ok });
    expect(screen.getByText(/Guidance only does not block foods/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Guidance only" })); clickBtn("Add rule");
    expect(ok).toHaveBeenLastCalledWith({ kind: "guidance", text: "garlic" }); r.unmount();

    r = view({ query: "garlic", onAddCustomRule: async () => false }); clickBtn("Add rule");
    await waitFor(() => expect(screen.getByText(/did not save/)).toBeTruthy());
    expect(ruleInput().value).toBe("garlic"); r.unmount();

    r = view({ query: "garlic", customRules: [{ id: "a", kind: "ingredient", text: "onion" }], onAddCustomRule: ok });
    expect(screen.getByText(/onion/)).toBeTruthy(); r.unmount();
    r = view({ query: "garlic" }); expect(screen.queryByLabelText("Custom food rule")).toBeNull(); r.unmount();

    r = view({ catalog: [], catalogReady: false, query: "peanut allergy", onAddCustomRule: ok });
    expect(screen.queryByText(/No profile matches/)).toBeNull(); expect(ruleInput().value).toBe(""); r.unmount();

    const rules = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, kind: "ingredient" as const, text: `food ${i}` }));
    r = view({ query: "garlic", customRules: rules, onAddCustomRule: ok });
    expect((screen.getByRole("button", { name: "Add rule" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/30 custom rules/)).toBeTruthy(); r.unmount();

    r = view({ query: "x".repeat(120), onAddCustomRule: ok }); expect(ruleInput().value).toHaveLength(80); r.unmount();
    ok.mockClear(); view({ query: "extra virgin olive oil", onAddCustomRule: ok }); clickBtn("Add rule");
    expect(ok).toHaveBeenCalledWith({ kind: "ingredient", text: "extra virgin olive oil" });
  });

  it.each([["avoid garlic", true], ["allergic to garlic", true], ["garlic, onion", false]])(
    "refuses non-literal blocking rule %j", (query, expectsHint) => {
      const onAddCustomRule = vi.fn(async () => true);
      view({ query, onAddCustomRule }); clickBtn("Add rule");
      expect(onAddCustomRule).not.toHaveBeenCalled();
      if (expectsHint) expect(screen.getByText(/literal ingredient or cuisine name/)).toBeTruthy();
    });
});

describe("falling food lanes, reward card times, and legacy draft clamp", () => {
  it("uses three lanes below 420 px, 12-hour reward times, and clamps restored draft to step 2", async () => {
    expect([laneCount(320), laneCount(390), laneCount(430)]).toEqual([3, 3, 4]);
    expect((320 - 108) / 2).toBeGreaterThanOrEqual(104);
    for (let issued = 0; issued < 12; issued += 1) {
      for (const rand of [0, 0.3, 0.6, 0.99]) {
        expect(pickLane({ issued, laneUsedAt: [-3, -3, -3, -3], lastLane: -2 }, rand, 3)).not.toBe(3);
      }
    }
    const day = { kcal: 2000, protein: 150, carbs: 200, fat: 70 };
    render(<RewardPlateCard targets={{ training: day, rest: day }} lovedFoods={[]} showNumbers={false} onToggleNumbers={vi.fn()}
      meals={[{ label: "Meal 1", time: "08:00", name: "Oats", kcal: 400 },
        { label: "Meal 3", time: "18:30", name: "Rice bowl", kcal: 600 }] as never} />);
    expect(screen.getByText("Meal 1 · 8:00 AM")).toBeTruthy();
    expect(screen.getByText("Meal 3 · 6:30 PM")).toBeTruthy();
    expect(screen.queryByText(/18:30/)).toBeNull();

    const { readLegacyDraft } = await import("@/components/Onboarding/OnboardingFlow");
    const { accountKey } = await import("@/lib/device/account");
    const { createOnboardingState } = await import("@/lib/profile/onboarding-state");
    const { defaultSettings } = await import("@/lib/store");
    const handle = { userId: "u-draft", epoch: 1 };
    const fresh = createOnboardingState(defaultSettings());
    window.localStorage.setItem(accountKey(handle, "onboarding-legacy-draft"), JSON.stringify({
      savedAt: Date.now(), state: { ...fresh, step: 4, prefsText: "no mushrooms", body: { heightCm: "170" } },
    }));
    const draft = readLegacyDraft(handle, fresh)!;
    expect(draft).toMatchObject({ step: 2, prefsText: "no mushrooms" });
    expect([draft.body.heightCm, draft.body.birthYear]).toEqual(["170", fresh.body.birthYear]);
    expect(readLegacyDraft({ userId: "someone-else", epoch: 1 }, fresh)).toBeNull();
    // The rules saved now win over the ones a draft remembers as saved.
    const now = createOnboardingState({ ...defaultSettings(), dietPrefs: { flags: ["halal"] } });
    window.localStorage.setItem(accountKey(handle, "onboarding-legacy-draft"), JSON.stringify({
      savedAt: Date.now(), state: { ...now, savedFlags: ["vegan"] },
    }));
    expect(readLegacyDraft(handle, now)?.savedFlags).toEqual(["halal"]);

    const restore = (state: Record<string, unknown>, flags: string[]) => {
      window.localStorage.setItem(accountKey(handle, "onboarding-legacy-draft"), JSON.stringify({ savedAt: Date.now(), state: { ...fresh, ...state } }));
      const back = readLegacyDraft(handle, createOnboardingState({ ...defaultSettings(), dietPrefs: { flags } as never }))!;
      return [back.flags, back.userOverrides];
    };
    // Saved after the draft, with nothing about it in the draft, or with a tap from before it was saved.
    expect(restore({}, ["halal", "no_peanuts"])).toEqual([["no_peanuts", "halal"], {}]);
    expect(restore({ userOverrides: { halal: false } }, ["halal"])).toEqual([["halal"], {}]);
    // Shown by the draft: a tap there takes it off, and one that Settings took off since does not come back.
    expect(restore({ savedFlags: ["halal", "kosher"], flags: ["kosher"], userOverrides: { halal: false } }, ["halal", "kosher"]))
      .toEqual([["kosher"], { halal: false }]);
    expect(restore({ savedFlags: ["halal"], flags: ["halal", "no_eggs"] }, [])).toEqual([["no_eggs"], {}]);
    // Picked in the draft, also under the old name for peanuts.
    expect(restore({ flags: ["no_nuts", "vegan"], userOverrides: { no_nuts: true } }, ["halal"]))
      .toEqual([["vegan", "no_peanuts", "halal"], { no_peanuts: true }]);

    // Text that was not typed in the draft gives way to text saved since; text typed or cleared there stays.
    const withText = (text: string) => createOnboardingState({ ...defaultSettings(), dietPrefs: { flags: [], text } as never });
    const textAfter = (drafted: object, saved: string) => {
      window.localStorage.setItem(accountKey(handle, "onboarding-legacy-draft"), JSON.stringify({ savedAt: Date.now(), state: drafted }));
      return readLegacyDraft(handle, withText(saved))!.prefsText;
    };
    expect(textAfter(fresh, "I love fish")).toBe("I love fish");
    expect(textAfter(withText("no olives"), "I love fish")).toBe("I love fish");
    expect(textAfter({ ...withText("no olives"), prefsText: "" }, "no olives")).toBe("");
    expect(textAfter({ ...fresh, prefsText: "no mushrooms" }, "I love fish")).toBe("no mushrooms");
  });
});
