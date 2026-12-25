// @vitest-environment jsdom
/** JADOS 05a, JE-018: after a session that ended today Train names the next meal. Synthetic data only. */
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { account, saved } from "@/lib/rebalance/__fixtures__/days";
import { loadStore, saveStore } from "@/lib/store";
import type { Store } from "@/lib/types";
import { button, clock, confirm, finishedLift, lift, noText, openTrain, reopen, setUp, tap, tapSession, type } from "./_harness";

const reads = vi.hoisted(() => ({
  eligible: vi.fn(async (): Promise<ReadonlySet<string>> => new Set()),
  accepted: vi.fn(async (): Promise<unknown[]> => []),
  access: { enabled: false, loading: false, unavailable: false, retry: () => undefined },
}));
vi.mock("@/lib/foods/eligible-client", async (original) => ({
  ...await original<typeof import("@/lib/foods/eligible-client")>(), loadEligibleLocalFoodIds: reads.eligible }));
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: reads.accepted }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => reads.access }));

const TODAY = "2027-03-10"; // T0 is 13:00 NY; meals at 08:00, 12:30, 18:30.
const EATEN = `${TODAY}T13:00:00.000Z`;
const CLEARED = new Set(["bean-stew"]);
setUp({ ny: true });
beforeEach(() => {
  reads.eligible.mockReset().mockResolvedValue(CLEARED); reads.accepted.mockReset().mockResolvedValue([]);
  Object.assign(reads.access, { enabled: false, loading: false, unavailable: false });
});

function plan(over: { eaten?: string[]; store?: Partial<Store["settings"]>; kcal?: number | null } = {}): void {
  const store = account(over.kcal === undefined ? 2000 : over.kcal);
  store.settings = { ...store.settings, ...over.store };
  store.foods = { "bean-stew": { id: "bean-stew", name: "Bean stew", role: "free", unit: "whole",
    perUnit: { protein: 35, carbs: 88, fat: 16 }, status: "eats", updatedAt: EATEN } } as unknown as Store["foods"];
  store.days[TODAY] = {
    eaten: Object.fromEntries((over.eaten ?? ["meal-1", "meal-2"]).map((id) => [id, EATEN])),
    itemOverrides: { "meal-1": saved(500, "Oat bowl"), "meal-2": saved(600, "Rice bowl"), "meal-3": saved(700, "Bean stew") },
  } as unknown as Store["days"][string];
  saveStore(store);
}
const row = () => screen.findByRole("region", { name: "Next meal" });
const noRow = () => expect(screen.queryByRole("region", { name: "Next meal" })).toBeNull();
const settled = async () => { await screen.findByRole("link", { name: "Open Today" }); return row(); };
const runFinished = async (over = {}) => { plan(over); await finishedLift(); return settled(); };

describe("the next meal after a session", () => {
  it("names the next planned meal with its time and points to Today; nothing of it shows during the lift", async () => {
    plan(); await lift(); noRow(); await reopen(); plan(); clock(45); await tap("Finish lift"); await confirm("Finish");
    const card = await settled();
    expect(card.textContent).toContain("Next meal, 6:30 pm"); expect(card.textContent).toContain("Bean stew");
    expect(within(card).getByRole("link", { name: "Open Today" }).getAttribute("href")).toBe("/");
    expect(card.querySelector("[data-rule-mark]")).toBeNull();
  });
  it.each<[string, { store?: Partial<Store["settings"]> }, () => void, (c: HTMLElement) => void]>([
    ["a meal the rules have not cleared carries its mark and no name", {}, () => { reads.eligible.mockResolvedValue(new Set()); },
      (c) => { expect(!!c.querySelector("[data-rule-mark]")).toBe(true); expect(c.textContent).toContain("Check this meal before you eat it"); }],
    ["the rules wait for a review: the meal says so", { store: { ruleReviewReady: false } }, () => undefined,
      (c) => { expect(c.textContent).toContain("Your food rules need a review first."); }],
    ["the planned recipes could not be read: the meal says the plan may be another one", {},
      () => { reads.access.enabled = true; reads.accepted.mockRejectedValue(new Error("offline")); },
      (c) => { expect(c.textContent).toContain("Your planned recipes could not be checked just now."); }],
  ])("%s", async (_, over, setup, check) => { setup(); const c = await runFinished(over); check(c);
    expect(within(c).queryByText("Bean stew")).toBeNull(); }); // Only the warning itself may name the food.
  it("the rules could not be read: no meal looks checked, at first or after a later read failed", async () => {
    reads.eligible.mockRejectedValue(new Error("503"));
    expect((await runFinished()).querySelector('[data-rule-mark="unknown"]')).not.toBeNull();
    reads.eligible.mockResolvedValue(CLEARED);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("Bean stew"); expect(document.querySelector("[data-rule-mark]")).toBeNull(); // Read, not only being read.
    reads.eligible.mockRejectedValue(new Error("503"));
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("Your food rules could not be checked just now.");
  });
  it("no meal is named before the reads are in", async () => {
    let answer: (ids: ReadonlySet<string>) => void = () => undefined;
    reads.eligible.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    plan(); await finishedLift(); expect((await row()).textContent).toContain("Checking your plan"); noText("Bean stew");
    await act(async () => { answer(CLEARED); }); expect((await settled()).textContent).toContain("Bean stew");
  });
  it("a meal logged meanwhile gives way; with none left it says so", async () => {
    await runFinished(); const store = loadStore();
    saveStore({ ...store, days: { ...store.days, [TODAY]: { ...store.days[TODAY],
      eaten: { ...store.days[TODAY].eaten, "meal-3": EATEN } } } } as Store);
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await screen.findByText("Every planned meal is logged"); noText("Bean stew");
  });
  it("the clock alone moves the row on, asks the server nothing, and ends the row at midnight", async () => {
    const timers = vi.spyOn(window, "setInterval");
    const minute = () => act(async () => {
      timers.mock.calls.filter(([, every]) => every === 60_000).forEach(([run]) => (run as () => void)());
    });
    expect((await runFinished({ eaten: ["meal-1"] })).textContent).toContain("Rice bowl");
    const asked = reads.eligible.mock.calls.length;
    clock(3 * 60); await minute(); expect((await row()).textContent).toContain("Bean stew");
    expect(reads.eligible.mock.calls.length).toBe(asked);
    clock(12 * 60); await minute(); noRow(); timers.mockRestore();
  });
  it("coming back into view reads the day and the rules again", async () => {
    await runFinished(); const asked = reads.eligible.mock.calls.length;
    let answer: (ids: ReadonlySet<string>) => void = () => undefined;
    reads.eligible.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(reads.eligible.mock.calls.length).toBe(asked + 1));
    expect((await row()).textContent).toContain("Checking your plan"); noText("Bean stew"); // The old verdict is not good enough to eat by.
    await act(async () => { answer(CLEARED); }); await screen.findByText("Bean stew"); expect(reads.eligible.mock.calls.length).toBe(asked + 1);
  });
  it("an account with no target asks for nothing and shows nothing", async () => {
    plan({ kcal: null }); await finishedLift(); noRow(); expect(reads.eligible).not.toHaveBeenCalled();
  });
  it("a session of another day shows no meal", async () => {
    plan(); await openTrain(); await tap("Log run"); type("Minutes", "30"); await tap("Yesterday"); type("Ended at", "19:00");
    await tap("Save run"); await tapSession(/Run.*Mar 9/); await button("Correct details");
    noRow(); expect(screen.queryByRole("region", { name: "Session finished" })).toBeNull();
  });
});
