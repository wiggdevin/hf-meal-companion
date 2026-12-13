// @vitest-environment jsdom
/** JADOS 05a, JE-018: after a session that ended today Train names the next meal, as Today would. Synthetic data only. */
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { account, saved } from "@/lib/rebalance/__fixtures__/days";
import { loadStore, saveStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { clock } from "@/tests/fixtures/jados-health/training-devices";
import { button, confirm, figures, lift, openTrain, reopen, setUpScreen, tap, type } from "@/tests/fixtures/jados-health/training-screen";

const reads = vi.hoisted(() => ({
  eligible: vi.fn(async (): Promise<ReadonlySet<string>> => new Set()),
  accepted: vi.fn(async (): Promise<unknown[]> => []),
  access: { enabled: false, loading: false, unavailable: false, retry: () => undefined },
}));
vi.mock("@/lib/foods/eligible-client", async (original) => ({
  ...await original<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: reads.eligible }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: reads.accepted }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => reads.access }));

// T0 is 2027-03-10 13:00 in New York; the meals are at 08:00, 12:30 and 18:30.
const TODAY = "2027-03-10";
const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = "America/New_York"; });
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
setUpScreen();
/** The server cleared the dinner's one food. */
const CLEARED = new Set(["bean-stew"]);
beforeEach(() => {
  reads.eligible.mockReset().mockResolvedValue(CLEARED);
  reads.accepted.mockReset().mockResolvedValue([]);
  Object.assign(reads.access, { enabled: false, loading: false, unavailable: false });
});

const EATEN = `${TODAY}T13:00:00.000Z`;
/** Breakfast and lunch are eaten; dinner is ahead. */
function plan(over: { eaten?: string[]; store?: Partial<Store["settings"]>; kcal?: number | null } = {}): void {
  const store = account(over.kcal === undefined ? 2000 : over.kcal);
  store.settings = { ...store.settings, ...over.store };
  store.foods = { "bean-stew": { id: "bean-stew", name: "Bean stew", role: "free", unit: "whole",
    perUnit: { protein: 35, carbs: 88, fat: 16 }, status: "eats", updatedAt: EATEN } } as unknown as Store["foods"];
  store.days[TODAY] = {
    eaten: Object.fromEntries((over.eaten ?? ["meal-1", "meal-2"]).map((id) => [id, EATEN])),
    itemOverrides: { "meal-1": saved(500, "Oat bowl"), "meal-2": saved(600, "Rice bowl"),
      "meal-3": saved(700, "Bean stew") },
  } as unknown as Store["days"][string];
  saveStore(store);
}
async function finish(): Promise<void> {
  await lift();
  await figures("60", "5");
  await tap("Complete set 1");
  await button("Complete set 2");
  clock(45);
  await tap("Finish lift");
  await confirm("Finish");
  await button("Correct details");
}
const row = () => screen.findByRole("region", { name: "Next meal" });
const settled = async () => { await screen.findByRole("link", { name: "Open Today" }); return row(); };

describe("the next meal after a session", () => {
  it("names the next planned meal with its time and points to Today; nothing of it shows during the lift", async () => {
    plan();
    await lift();
    expect(screen.queryByRole("region", { name: "Next meal" })).toBeNull();
    await reopen();
    plan();
    clock(45);
    await tap("Finish lift");
    await confirm("Finish");
    const card = await settled();
    expect(card.textContent).toContain("Next meal, 6:30 pm");
    expect(card.textContent).toContain("Bean stew");
    expect(within(card).getByRole("link", { name: "Open Today" }).getAttribute("href")).toBe("/");
    expect(card.querySelector("[data-rule-mark]")).toBeNull();
  });

  it("a meal the rules have not cleared carries its mark", async () => {
    plan();
    reads.eligible.mockResolvedValue(new Set());
    await finish();
    const card = await settled();
    expect(card.textContent).toContain("Bean stew");
    expect(card.querySelector("[data-rule-mark]")).not.toBeNull();
  });

  it("the rules could not be read: no meal looks checked, at first or after a later read failed", async () => {
    plan();
    reads.eligible.mockRejectedValueOnce(new Error("503"));
    await finish();
    expect((await settled()).querySelector('[data-rule-mark="unknown"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(document.querySelector("[data-rule-mark]")).toBeNull());
    reads.eligible.mockRejectedValueOnce(new Error("503"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("Your food rules could not be checked just now.");
  });

  it("the rules wait for a review: the meal says so", async () => {
    plan({ store: { ruleReviewReady: false } });
    await finish();
    expect((await settled()).textContent).toContain("Your food rules need a review first.");
  });

  it("the planned recipes could not be read: the meal says the plan may be another one", async () => {
    plan();
    reads.access.enabled = true;
    reads.accepted.mockRejectedValue(new Error("offline"));
    await finish();
    expect((await settled()).textContent).toContain("Your planned recipes could not be checked just now.");
  });

  it("no meal is named before the reads are in", async () => {
    plan();
    let answer: (ids: ReadonlySet<string>) => void = () => undefined;
    reads.eligible.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await finish();
    expect((await row()).textContent).toContain("Checking your plan");
    expect(screen.queryByText("Bean stew")).toBeNull();
    await act(async () => { answer(CLEARED); });
    expect((await settled()).textContent).toContain("Bean stew");
  });

  it("a meal logged meanwhile gives way; with none left it says so", async () => {
    plan();
    await finish();
    await settled();
    const store = loadStore();
    saveStore({ ...store, days: { ...store.days, [TODAY]: { ...store.days[TODAY],
      eaten: { ...store.days[TODAY].eaten, "meal-3": EATEN } } } } as Store);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("Every planned meal is logged");
    expect(screen.queryByText("Bean stew")).toBeNull();
  });

  it("the clock alone moves the row on, asks the server nothing, and ends the row at midnight", async () => {
    const timers = vi.spyOn(window, "setInterval");
    const minute = async () => { await act(async () => {
      timers.mock.calls.filter(([, every]) => every === 60_000).forEach(([run]) => (run as () => void)()); }); };
    plan({ eaten: ["meal-1"] });
    await finish();
    expect((await settled()).textContent).toContain("Rice bowl");
    const asked = reads.eligible.mock.calls.length;
    clock(3 * 60);
    await minute();
    expect((await row()).textContent).toContain("Bean stew");
    expect(reads.eligible.mock.calls.length).toBe(asked);
    clock(12 * 60);
    await minute();
    expect(screen.queryByRole("region", { name: "Next meal" })).toBeNull();
    timers.mockRestore();
  });

  it("coming back into view reads the day and the rules again", async () => {
    plan();
    await finish();
    await settled();
    const asked = reads.eligible.mock.calls.length;
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(reads.eligible.mock.calls.length).toBe(asked + 1));
  });

  it("an account with no target asks for nothing and shows nothing", async () => {
    plan({ kcal: null });
    await finish();
    expect(screen.queryByRole("region", { name: "Next meal" })).toBeNull();
    expect(reads.eligible).not.toHaveBeenCalled();
  });

  it("a session of another day shows no meal", async () => {
    plan();
    await openTrain();
    await tap("Log run");
    type("Minutes", "30");
    await tap("Yesterday");
    type("Ended at", "19:00");
    await tap("Save run");
    await tap(/Run.*Mar 9/);
    await button("Correct details");
    expect(screen.queryByRole("region", { name: "Next meal" })).toBeNull();
    expect(reads.eligible).not.toHaveBeenCalled();
  });
});
