// @vitest-environment jsdom
/** What the phone says about halal and kosher, where they are chosen and where the effect shows. Display only. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";

const requestPlanIdeas = vi.hoisted(() => vi.fn());
vi.mock("@/lib/plan/ideas-client", async (o) => ({ ...(await o<typeof import("@/lib/plan/ideas-client")>()), requestPlanIdeas }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { DietStyleCard } from "@/components/AvoidsView";
import Transcript from "@/components/coach/Transcript";
import OnboardingFlow from "@/components/Onboarding/OnboardingFlow";
import { PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import PlanSheet from "@/components/PlanSheet";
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
