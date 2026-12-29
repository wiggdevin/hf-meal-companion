// @vitest-environment jsdom
/** What the phone says about food rules it cannot fully apply. Display only: no verdict is tested here. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DietStyleCard } from "@/components/AvoidsView";
import { PreferencesStep } from "@/components/Onboarding/OnboardingSteps";
import { loadDiet } from "@/lib/foods/diet-client";
import { createOnboardingState } from "@/lib/profile/onboarding-state";
import { defaultSettings } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";

const OTHER_USER = "22222222-2222-4222-8222-222222222222";
const UNREAD = /saved food rule can’t be read/i;
const serve = (dietPrefs: unknown) => vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) =>
  String(url).includes("/api/foods/diet") ? Response.json({ dietPrefs, rev: 1 }) : Response.json({}, { status: 503 })));
const step = () => <PreferencesStep state={createOnboardingState(defaultSettings())} dispatch={() => {}} onBlur={() => {}} classifying={false} />;
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });

it.each([
  ["a name this version does not know", { flags: ["no_sesame_v9"] }],
  ["a damaged list", { flags: "no_sesame_v9" }],
])("says a saved rule cannot be read, for %s, without printing it", async (_name, dietPrefs) => {
  await resetTestAccount();
  for (const view of [<DietStyleCard key="foods" />, step()]) {
    serve(dietPrefs);
    const { container } = render(view);
    expect(await screen.findByText(UNREAD)).toBeTruthy();
    expect(container.textContent).toContain("stay “not verified” for now. Updating the app may fix it.");
    expect(container.textContent).not.toContain("no_sesame_v9");
    expect(screen.queryByText("No diet style selected.")).toBeNull();
    expect(screen.queryByRole("button", { name: /remove|dismiss/i })).toBeNull();
    cleanup();
  }
});

it("does not carry one account's notice to the next", async () => {
  await resetTestAccount();
  serve({ flags: ["no_sesame_v9"] });
  render(<DietStyleCard />);
  await screen.findByText(UNREAD);
  cleanup();
  await resetTestAccount(OTHER_USER);
  serve({ flags: ["vegan"] });
  render(<DietStyleCard />);
  await screen.findByText("Vegan");
  expect(screen.queryByText(UNREAD)).toBeNull();
});

it("keeps the old no_nuts name as no peanuts, so saving the card again cannot drop it", async () => {
  await resetTestAccount();
  serve({ flags: ["no_nuts"] });
  const state = await loadDiet();
  expect(state.dietPrefs?.flags).toEqual(["no_peanuts"]);
  expect(state.unreadable).toBeUndefined();
});
