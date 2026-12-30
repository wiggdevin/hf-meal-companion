// @vitest-environment jsdom
/** What the phone says about halal and kosher, where they are chosen and where the effect shows. Display only. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OTHER_ACCOUNT } from "@/tests/today/_fixtures";
import { resetTestAccount } from "@/tests/helpers/account";

const requestPlanIdeas = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plan/ideas-client", async (o) => ({ ...(await o<typeof import("@/lib/plan/ideas-client")>()), requestPlanIdeas }));
const saveDiet = vi.hoisted(() => vi.fn());
vi.mock("@/lib/foods/diet-client", async (o) => ({ ...(await o<typeof import("@/lib/foods/diet-client")>()), saveDiet }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { DietStyleCard } from "@/components/AvoidsView";
import Transcript from "@/components/coach/Transcript";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import { DietaryProfilePickerView } from "@/components/Onboarding/DietaryProfilePicker";
import HalalKosherNote, { holdingProfileIds } from "@/components/HalalKosherNote";
import PlanSheet from "@/components/PlanSheet";
import RecipeResults from "@/components/RecipeResults";
import type { CoachAction } from "@/lib/coach/actions";
import { favorUncheckedLine } from "@/lib/coach/eats-clearance";
import { markLoggedActions } from "@/lib/coach/log-policy";
import { refusePlanUnverified } from "@/lib/coach/plan-item-policy";
import { filterRecipeActions } from "@/lib/coach/recipe-policy";
import { shoppingReport } from "@/lib/coach/shopping-report";
import { OUT_OF_TIME_GROUNDING } from "@/lib/coach/turn";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { bindAccount, currentAccountOrNull, markAccountReady } from "@/lib/device/account";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { activeConfirmedHardMarks } from "@/lib/policy/profiles/hard-rules";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";
import { LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE, NO_SNACK_FIT_MESSAGE } from "@/lib/coach/suggest-messages";
import { reaskMessage } from "@/lib/coach/reask";
import { createOnboardingState, type PreferenceFlag } from "@/lib/profile/onboarding-state";
import { defaultSettings, loadStore, saveStore } from "@/lib/store";

const NOTE = /can’t confirm halal or kosher for most foods yet/i;
const settings = (flags: PreferenceFlag[]) => ({ ...defaultSettings(), dietPrefs: { flags } });
const remember = (flags: PreferenceFlag[]) => saveStore({ ...loadStore(), settings: settings(flags) });
const step = (flags: PreferenceFlag[]) => <PreferencesStep state={createOnboardingState(settings(flags))} dispatch={() => {}} onBlur={() => {}} classifying={false} />;
const said = (content: string) => <Transcript contentVersion={1} messages={[{ id: "a", seq: 1, role: "assistant" as const, content }]} />;

beforeEach(async () => {
  await resetTestAccount(); markAccountReady(currentAccountOrNull()!);
  requestPlanIdeas.mockReset().mockResolvedValue({ cards: [], chip: "choose", serverMs: 1, message: NO_MEAL_FIT_MESSAGE,
    provenance: { ai: false, source: "app" } });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 503 })));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

// The picker adds these one rule at a time; this builds what the save route stores for each.
it.each([["halal", "blood_product"], ["kosher", "fish_without_fins_scales"], ["kosher", "mixes_meat_and_dairy"]])(
  "a picker-added %s profile with %s on holds a plain food and gets the note", (id, facet) => {
    const built = buildProfileInstance(profileDefinition(id)!, {
      source: "user_stated", confirmedAt: new Date().toISOString(), confirmations: [{ facet, confirmed: true }],
    });
    expect(holdingProfileIds([built])).toEqual([id]);
    const marks = activeConfirmedHardMarks({ asOf: new Date(), items: built.rules }, { foodName: "cooked white rice" });
    expect(marks.map((m) => m.outcome)).toEqual(["unknown"]);
  });

describe.each(["halal", "kosher"] as const)("%s", (flag) => {
  it("is explained at the choice, in setup and Edit profile and in Foods", async () => {
    render(step([flag]));
    expect(screen.getByText(NOTE).textContent).toContain("You can still log anything you eat.");
    cleanup();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ dietPrefs: { flags: [flag] }, rev: 1 })));
    render(<DietStyleCard />);
    expect((await screen.findByText(NOTE)).textContent).toContain("You can still log anything you eat.");
  });
  it("is explained when plan ideas come back empty", async () => {
    remember([flag]);
    render(<PlanSheet date="2026-10-12" slot={{ slot: "meal-2", label: "Meal 2", time: "12:30", meal: null, components: [],
      macros: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, eaten: false }}
      target={{ kcal: 620, protein: 45, carbs: 70, fat: 18 }} onClose={() => {}} onPlaced={() => {}} />);
    screen.getByRole("button", { name: "Choose for me" }).click();
    expect((await screen.findByText(NOTE)).textContent).toContain("You can still log anything you eat.");
  });
  it("is explained at the setup food picks", () => {
    render(<OnboardingFlow initial={4} initialSettings={settings([flag])} />);
    expect(screen.getByText(NOTE)).toBeTruthy();
  });
  it("is explained under a coach answer that holds food back", () => {
    remember([flag]);
    for (const content of [LABELS_HIDDEN_MESSAGE, NO_MEAL_FIT_MESSAGE, NO_SNACK_FIT_MESSAGE, reaskMessage([{ name: "soup", reason: null }])]) {
      render(said(content));
      expect(screen.getByText(NOTE)).toBeTruthy();
      cleanup();
    }
  });
});

it("says nothing without halal or kosher", () => {
  remember(["vegan"]);
  for (const view of [step(["vegan"]), said(NO_MEAL_FIT_MESSAGE), <OnboardingFlow key="f" initial={4} initialSettings={settings(["vegan"])} />]) {
    render(view);
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
  }
});

it("says nothing under a coach answer that holds no food back", () => {
  remember(["halal"]);
  for (const content of ["Here are some options.", "Your food rules are saved in Settings."]) {
    render(said(content));
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
  }
});

/** A profile added under "More dietary profiles" is on the server only, so the phone asks for it. */
const profiles = (instances: unknown[], legacyProfileIds: string[] = []) =>
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => url === "/api/profile/instances"
    ? Response.json({ instances, legacyProfileIds, catalog: [] }) : new Response(null, { status: 503 })));
/** The rule in each profile that no food name can clear. "pork" is one that a name can. */
const HOLDS = { halal: "blood_product", kosher: "mixes_meat_and_dairy", vegan: "animal_product" } as const;
const instance = (profileId: keyof typeof HOLDS, confirmation: "confirmed" | "unconfirmed" = "confirmed", facet: string = HOLDS[profileId]) =>
  ({ profileId, source: "user_stated", confirmedAt: "2026-10-01T00:00:00Z", rules: [{ facet, confirmation }], options: {} });
const answered = () => waitFor(() => expect(fetch).toHaveBeenCalled()).then(() => new Promise((r) => setTimeout(r, 20)));

// The picker adds these one rule at a time; this builds what the save route stores for each.
it.each([["halal", "blood_product"], ["kosher", "fish_without_fins_scales"], ["kosher", "mixes_meat_and_dairy"]])(
  "a picker-added %s profile with %s on holds a plain food and gets the note", (id, facet) => {
    const built = buildProfileInstance(profileDefinition(id)!, {
      source: "user_stated", confirmedAt: new Date().toISOString(), confirmations: [{ facet, confirmed: true }],
    });
    expect(holdingProfileIds([built])).toEqual([id]);
    const marks = activeConfirmedHardMarks({ asOf: new Date(), items: built.rules }, { foodName: "cooked white rice" });
    expect(marks.map((m) => m.outcome)).toEqual(["unknown"]);
  });

describe.each(["halal", "kosher"] as const)("the %s profile, with no diet flag", (id) => {
  it("is explained under a held coach answer and under empty recipe results", async () => {
    profiles([instance(id)]);
    for (const view of [said(NO_MEAL_FIT_MESSAGE), <RecipeResults key="r" recipes={[]} />]) {
      render(view);
      expect(await screen.findByText(NOTE)).toBeTruthy();
      cleanup();
    }
  });
  it("is explained at the picker where it is added", () => {
    render(<DietaryProfilePickerView catalog={[]} instances={[instance(id) as never]} query="" busyId={null}
      onQueryChange={() => {}} onConfirm={() => {}} onRemove={() => {}} />);
    expect(screen.getByText(NOTE)).toBeTruthy();
  });
});

it("says nothing for a profile with no confirmed rule, only rules a food name can clear, or another profile", async () => {
  for (const one of [instance("halal", "unconfirmed"), instance("halal", "confirmed", "pork"), instance("vegan")]) {
    profiles([one]);
    render(said(NO_MEAL_FIT_MESSAGE));
    await answered();
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
  }
});

it("takes the server's word for a diet flag this phone has not saved, unless the choices are on the screen", async () => {
  profiles([instance("halal")], ["halal"]);
  render(said(NO_MEAL_FIT_MESSAGE));
  expect(await screen.findByText(NOTE)).toBeTruthy();
  cleanup();
  profiles([instance("halal")], ["halal"]);
  render(<HalalKosherNote flags={[]} />);
  await answered();
  expect(screen.queryByText(NOTE)).toBeNull();
});

it("comes back after the diet flag is unticked and saved while a separate halal profile still holds foods", async () => {
  let flags = ["halal"], rev = 1;
  saveDiet.mockImplementation(async (next: string[]) => { flags = next; rev += 1; return { dietPrefs: { flags }, rev }; });
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => url === "/api/profile/instances"
    ? Response.json({ instances: [instance("halal")], legacyProfileIds: flags, catalog: [] })
    : Response.json({ dietPrefs: { flags }, rev })));
  render(<DietStyleCard />);
  fireEvent.click(await screen.findByRole("button", { name: "Edit diet style and exclusions" }));
  fireEvent.click(screen.getByRole("button", { name: "Halal" }));
  fireEvent.click(screen.getByRole("button", { name: "Review change" }));
  await answered();
  fireEvent.click(screen.getByRole("button", { name: "Confirm change" }));
  expect(await screen.findByText(NOTE)).toBeTruthy();
  expect(rev).toBe(2);
});

it("asks once, and forgets a profile that a later answer no longer has", async () => {
  profiles([instance("halal")]);
  const view = render(<HalalKosherNote flags={[]} />);
  await screen.findByText(NOTE);
  expect(fetch).toHaveBeenCalledTimes(1);
  profiles([]);
  view.rerender(<HalalKosherNote flags={["halal"]} />);
  view.rerender(<HalalKosherNote flags={[]} />);
  await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
});

it("drops one account's halal profile, and shows nothing for the next account without one", async () => {
  profiles([instance("halal")]);
  render(said(NO_MEAL_FIT_MESSAGE));
  await screen.findByText(NOTE);
  profiles([]);
  markAccountReady(bindAccount(OTHER_ACCOUNT));
  await answered();
  expect(screen.queryByText(NOTE)).toBeNull();
  expect(new Headers(vi.mocked(fetch).mock.calls[0]?.[1]?.headers).get("x-smc-account")).toBe(OTHER_ACCOUNT);
});

/** Each coach refusal, built by the code that writes it, so new wording fails here. */
it("is explained under every coach refusal of a food that could not be checked", async () => {
  remember(["halal"]);
  const evidence: SuggestionEvidence = { status: "unavailable", preferenceFlags: ["halal"], byIdentity: {} };
  const food = { name: "soup", grams: 100, foodRefId: "f1", catalogFoodRevisionId: 1, kcalPer100g: 100, proteinPer100g: 5,
    carbsPer100g: 10, fatPer100g: 2, verdict: "unverified" };
  const meal = { date: "2026-10-12", slot: "meal-2", title: "Lunch", items: [food] };
  const plans = [{ kind: "plan_meals", actionId: "a1", flagged: [], meals: [meal] },
    { kind: "set_slot_meal", actionId: "a2", flagged: [], ...meal }] as unknown as CoachAction[];
  const recipe = await filterRecipeActions("u1", [{ kind: "save_recipe", actionId: "a3", name: "Stew", items: [food], flagged: [] } as unknown as CoachAction],
    EMPTY_PROFILE, { evidence });
  const logged = await markLoggedActions("u1", [{ kind: "log_meal", actionId: "a4", items: [food], flagged: [] } as unknown as CoachAction],
    EMPTY_PROFILE, { evidence });
  const list = shoppingReport({ list: { to_buy: [{ item: "Soup" }] } }, "what do I need to buy", [{ name: "Soup", reason: null }]);
  const refusals = [...refusePlanUnverified(plans).refusals, ...recipe.refusals, ...logged.notices, favorUncheckedLine("soup"), list!];
  expect(refusals).toHaveLength(6);
  for (const content of refusals) {
    render(said(content));
    expect(screen.queryByText(NOTE), content).toBeTruthy();
    cleanup();
  }
});

it("is explained under empty recipe results for the diet flag", () => {
  remember(["kosher"]);
  render(<RecipeResults recipes={[]} />);
  expect(screen.getByText(NOTE)).toBeTruthy();
});

it("is explained under the other refusals: a dropped list item, a long list, a marked item and a check that ran out of time", () => {
  remember(["halal"]);
  const names = Array.from({ length: 30 }, (_, i) => ({ name: `Vegetable soup number ${i}`, reason: null }));
  const long = shoppingReport({ list: { to_buy: [{ item: "Soup" }] } }, "what do I need to buy", names)!;
  for (const content of [long, "I did not add soup to your shopping list: I could not confirm it fits your food rules.",
    "Soup cannot be checked against your current food rules.", "Soup has not been verified against your current food rules.", OUT_OF_TIME_GROUNDING]) {
    render(said(content));
    expect(screen.queryByText(NOTE), content).toBeTruthy();
    cleanup();
  }
});

it("says nothing under a block, or under other uses of the words not verified", () => {
  remember(["halal"]);
  for (const content of [reaskMessage([{ name: "bacon", verdict: "blocked", reason: "facet:pork" } as never]), "Skipped Treats: not verified as human food.",
    "That study is not verified yet."]) {
    render(said(content));
    expect(screen.queryByText(NOTE), content).toBeNull();
    cleanup();
  }
});
