// @vitest-environment jsdom
/** What the phone says about halal and kosher, where they are chosen and where the effect shows. Display only. */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OTHER_ACCOUNT } from "@/tests/today/_fixtures";
import { resetTestAccount } from "@/tests/helpers/account";

const requestPlanIdeas = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plan/ideas-client", async (o) => ({ ...(await o<typeof import("@/lib/plan/ideas-client")>()), requestPlanIdeas }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { DietStyleCard } from "@/components/AvoidsView";
import Transcript from "@/components/coach/Transcript";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import { DietaryProfilePickerView } from "@/components/Onboarding/DietaryProfilePicker";
import PlanSheet from "@/components/PlanSheet";
import RecipeResults from "@/components/RecipeResults";
import type { CoachAction } from "@/lib/coach/actions";
import { favorUncheckedLine } from "@/lib/coach/eats-clearance";
import { markLoggedActions } from "@/lib/coach/log-policy";
import { refusePlanUnverified } from "@/lib/coach/plan-item-policy";
import { filterRecipeActions } from "@/lib/coach/recipe-policy";
import { shoppingReport } from "@/lib/coach/shopping-report";
import type { SuggestionEvidence } from "@/lib/coach/suggest-policy";
import { bindAccount } from "@/lib/device/account";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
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
  await resetTestAccount();
  requestPlanIdeas.mockReset().mockResolvedValue({ cards: [], chip: "choose", serverMs: 1, message: NO_MEAL_FIT_MESSAGE,
    provenance: { ai: false, source: "app" } });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 503 })));
});
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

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
const rules = (confirmation: "confirmed" | "unconfirmed") => [{ facet: "pork", confirmation }];
const profiles = (instances: unknown[], legacyProfileIds: string[] = []) =>
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ instances, legacyProfileIds, catalog: [] })));
const instance = (profileId: string, confirmation: "confirmed" | "unconfirmed" = "confirmed") =>
  ({ profileId, source: "user_stated", confirmedAt: "2026-10-01T00:00:00Z", rules: rules(confirmation), options: {} });
const answered = () => waitFor(() => expect(fetch).toHaveBeenCalled()).then(() => new Promise((r) => setTimeout(r, 20)));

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

it("says nothing for a profile with no confirmed rule, one that is a diet flag only, or another profile", async () => {
  for (const [instances, legacy] of [[[instance("halal", "unconfirmed")], []], [[instance("halal")], ["halal"]], [[instance("vegan")], []]] as const) {
    profiles([...instances], [...legacy]);
    render(said(NO_MEAL_FIT_MESSAGE));
    await answered();
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
  }
});

it("drops one account's halal profile as soon as another account is on the screen", async () => {
  profiles([instance("halal")]);
  render(said(NO_MEAL_FIT_MESSAGE));
  await screen.findByText(NOTE);
  profiles([]);
  bindAccount(OTHER_ACCOUNT);
  await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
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
