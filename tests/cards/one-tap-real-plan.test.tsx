// @vitest-environment jsdom
/**
 * The freshness check behind every log on Today, with the real resolver and real generated meals
 * (tests/cards/today-one-surface.test.tsx pins the plan and covers the cases one by one): the plan resolved
 * at the tap equals the one on screen until something moves it, so an ordinary tap always logs.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import Today from "@/app/page";
import { SETTLE_MS } from "@/components/today/overview/NextMealRow";
import { closeAccount } from "@/lib/device/account";
import { starterChoices, starterDefaultIds, starterFood } from "@/lib/foods/starter";
import { defaultStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const saveEaten = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({})));
const held = vi.hoisted(() => ({ store: null as unknown as Store }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
// A fresh copy on every read, as the real store parses one.
vi.mock("@/lib/store", async (original) => ({ ...(await original<object>()),
  loadStore: () => structuredClone(held.store), saveStore: () => {}, getDay: () => null }));
vi.mock("@/lib/plan-day-client", async (original) => ({ ...(await original<object>()), saveEatenSlot: saveEaten }));
vi.mock("@/lib/foods/eligible-client", async (original) => ({ ...(await original<object>()),
  loadEligibleLocalFoodIds: async (_account: unknown, foods: Store["foods"]) =>
    new Set(Object.values(foods).filter((food) => food.status === "eats").map((food) => food.id)) }));
vi.mock("@/lib/foods/today-starter", () => ({ refreshStarterGate: async () => "ready" }));
vi.mock("@/lib/log/today-state", async (original) => ({ ...(await original<object>()), savingElsewhere: async () => null }));
vi.mock("@/lib/log-commit-client", async (original) => ({ ...(await original<object>()), logEntryStates: async () => ({
  pending: new Set<string>(), stale: new Set<string>(), unsaved: new Set<string>(), lost: new Set<string>() }) }));
vi.mock("@/lib/estimator-client", async (original) => ({ ...(await original<object>()), fetchProposals: async () => null }));
vi.mock("@/lib/profile/onboarding-state", async (original) => ({ ...(await original<object>()),
  readAccountOnboardingRow: async () => undefined }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({}) }));
vi.mock("@/lib/health/capability-client", () => ({ useBodyCapability: () => "enabled" }));

/** An account with the starter foods and a 2,100 kcal day: every meal on its Today is generated. */
function generatedDays(): Store {
  const store = defaultStore();
  const rules = { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null };
  store.foods = Object.fromEntries(starterDefaultIds(starterChoices([], rules)).map((id) => {
    const food = starterFood(id, "eats"); return [food.id, food];
  }));
  const macros = { kcal: 2100, protein: 140, carbs: 223, fat: 72 };
  store.settings = { ...store.settings, onboardedAt: "2026-09-26T12:00:00Z", trainingWeekdays: [],
    ruleReviewReady: true, activeTargetProfile: { revision: 1, training: macros, rest: macros,
      pins: { trainingKcal: null, restKcal: null, proteinG: null } } } as Store["settings"];
  return store;
}

beforeEach(async () => {
  HTMLElement.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  saveEaten.mockClear();
  window.history.replaceState(null, "", "/");
  await resetTestAccount();
  held.store = generatedDays();
  await act(async () => { render(<Today />); });
  // A meal that has just come on screen takes no tap yet (useSettledMeal).
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, SETTLE_MS)); });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); closeAccount(); });

const click = (button: HTMLElement) => act(async () => { fireEvent.click(button); });
type Content = { title: string; components: { name: string }[] };
const logged = (call: number) => saveEaten.mock.calls[call][4] as Content;
const primary = () => screen.getByRole("button", { name: /^Log (?!what you ate)/ });

it("logs the generated meal in one tap, and every meal from its own card", async () => {
  const name = primary().textContent!;
  await click(primary());
  await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
  expect(name).toContain(logged(0).title);
  const cards = screen.getAllByRole("button", { name: /^Mark eaten, / });
  expect(cards.length).toBeGreaterThan(2);
  for (const [index, card] of cards.entries()) {
    await click(card);
    await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(index + 2));
    expect(logged(index + 1).components.length).toBeGreaterThan(0);
  }
});

it("writes nothing once one of the meal's foods has gone to Avoid", async () => {
  await click(primary());
  await waitFor(() => expect(saveEaten).toHaveBeenCalledTimes(1));
  const inMeal = new Set(logged(0).components.map((part) => part.name));
  const food = Object.values(held.store.foods).find((candidate) => inMeal.has(candidate.name))!;
  held.store.foods[food.id] = { ...food, status: "avoid" };
  await click(primary());
  expect(saveEaten).toHaveBeenCalledTimes(1);
  expect(screen.getByText("This meal changed. Look at it again before you log it.")).toBeTruthy();
});
