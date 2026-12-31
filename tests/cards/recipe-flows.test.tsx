// @vitest-environment jsdom
/** Recipe access hook, non-pilot coming-soon states, PlanSheet opening, client bridges, and Today accepted overlay. */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { getCatalogFavorite, searchCatalogRecipes, setCatalogFavorite } from "@/lib/recipe-catalog-client";
import { acceptRecipePlan, previewRecipePlan } from "@/lib/recipe-plan-client";
import { SHOPPING_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping";
import { SHOPPING_FOCUS_UNAVAILABLE_REASON } from "@/lib/coach/apply-shopping-focus";
import { RECIPES_AND_SHOPPING_COMING_SOON, RECIPES_COMING_SOON, SHOPPING_COMING_SOON } from "@/lib/recipe-pilot-copy";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { defaultStore } from "@/lib/store";
import { clearMeal } from "@/lib/today/meal-actions";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { Store } from "@/lib/types";
import { TEST_USER, resetTestAccount } from "@/tests/helpers/account";
import EatsView from "@/components/EatsView";
import PlanSheet from "@/components/PlanSheet";
import RecipeResultsBlock from "@/components/coach/blocks/recipe_results";
import { clickBtn, noop, qBtn, remount } from "./_kit";

const hooks = vi.hoisted(() => ({
  access: null as null | { enabled: boolean; loading: boolean; unavailable?: boolean; retry?: () => void },
  postTurn: vi.fn(), search: null as null | ((...args: unknown[]) => unknown),
}));

vi.mock("@/components/FavoritesStrip", () => ({ default: () => null }));
vi.mock("@/components/CatalogFavorites", () => ({ default: () => null }));
vi.mock("@/components/RecipeDiscovery", () => ({ default: () => null }));
vi.mock("@/components/MyFoods", () => ({ default: () => null }));
vi.mock("@/lib/recipe-access-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipe-access-client")>();
  return { ...actual, useRecipeAccess: () => { const real = actual.useRecipeAccess(); return hooks.access ?? real; } };
});
vi.mock("@/lib/plan/ideas-client", async (orig) => ({ ...(await orig<typeof import("@/lib/plan/ideas-client")>()),
  requestPlanIdeas: async (...args: [unknown, { chip: string }]) => (await import("@/tests/helpers/plan-ideas")).ideasFromTurn(hooks.postTurn)(...args) }));
vi.mock("@/lib/coach-client", () => ({ postTurn: hooks.postTurn }));
vi.mock("@/lib/recipe-catalog-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/recipe-catalog-client")>();
  return {
    ...actual,
    searchCatalogRecipes: (...args: Parameters<typeof actual.searchCatalogRecipes>) =>
      hooks.search ? hooks.search(...args) : actual.searchCatalogRecipes(...args),
  };
});
vi.mock("@/components/CatalogRecipeResults", () => ({
  default: (p: { initialDate: string; initialSlotId: string; recipes: { name: string }[] }) => (
    <div data-testid="catalog-plan">{p.initialDate}:{p.initialSlotId}:{p.recipes.length}</div>
  ),
}));

const [A1, A2] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
const RAW = /not available|unavailable|isn[’']t on/i;
function Probe() {
  const access = useRecipeAccess();
  const [draft, setDraft] = useState("");
  return <>
    <p data-testid="before">{String(access.before)}</p>
    <p role="status">{access.loading ? "checking" : access.enabled ? "enabled" : access.unavailable ? "unavailable" : "disabled"}</p>
    {access.unavailable && <button type="button" onClick={access.retry}>Retry</button>}
    {access.enabled && <input aria-label="Recipe draft" value={draft} onChange={(e) => setDraft(e.target.value)} />}
  </>;
}
const deferFetch = () => {
  const pending: ((r: Response) => void)[] = [];
  const send = vi.fn(() => new Promise<Response>((r) => { pending.push(r); }));
  vi.stubGlobal("fetch", send); return { pending, send };
};
const draftInput = () => screen.queryByRole("textbox", { name: "Recipe draft" });
afterEach(() => { hooks.access = hooks.search = null; hooks.postTurn.mockReset(); cleanup(); vi.unstubAllGlobals(); unbindAccount(); });

describe("recipe access", () => {
  it("remembers the last answer on this phone for its own account, and still says when it could not ask", async () => {
    const says = () => [screen.getByRole("status").textContent, screen.getByTestId("before").textContent], sign = (who: string) => act(() => { markAccountReady(bindAccount(who)); });
    const answer = vi.fn(async (): Promise<Response> => Response.json({ enabled: true })); vi.stubGlobal("fetch", answer);
    sign(A1); render(<Probe />); await waitFor(() => expect(says()).toEqual(["enabled", "true"])); cleanup();
    answer.mockRejectedValue(new TypeError("Failed to fetch")); render(<Probe />); expect(says()).toEqual(["checking", "true"]); await waitFor(() => expect(says()).toEqual(["unavailable", "true"]));
    sign(A2); await waitFor(() => expect(says()).toEqual(["unavailable", "false"])); cleanup();
    sign(A1); answer.mockResolvedValue(Response.json({ enabled: false })); render(<Probe />); await waitFor(() => expect(says()).toEqual(["disabled", "false"])); cleanup();
    answer.mockRejectedValue(new TypeError("Failed to fetch")); render(<Probe />); await waitFor(() => expect(says()).toEqual(["unavailable", "false"]));
  });
  it("offers retry on Eats, keeps draft across same-account recheck, and clears on denial", async () => {
    const retry = vi.fn();
    render(<EatsView recipeAccess={{ enabled: false, loading: false, unavailable: true, retry }} />);
    clickBtn(/^Recipes/); expect(screen.getByText("Recipe access could not be checked. Try again.")).toBeTruthy();
    clickBtn("Retry"); expect(retry).toHaveBeenCalledTimes(1);
    cleanup();
    const { pending, send } = deferFetch();
    markAccountReady(bindAccount(A1)); render(<Probe />);
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    await act(async () => pending[0](Response.json({ enabled: true })));
    const input = draftInput() as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Dinner idea in progress" } });
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(draftInput()).toBe(input);
    await act(async () => pending[1](Response.json({ enabled: true })));
    expect(input.value).toBe("Dinner idea in progress");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    await act(async () => pending[2](Response.json({ error: "not_found" }, { status: 404 })));
    expect(draftInput()).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("unavailable");
  });
  it("distinguishes transient unavailable from denial, ignores stale responses, and clears on switch", async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error("network offline")).mockResolvedValueOnce(Response.json({ enabled: true }));
    vi.stubGlobal("fetch", send); markAccountReady(bindAccount(A1)); render(<Probe />);
    expect(await screen.findByText("unavailable")).toBeTruthy();
    clickBtn("Retry"); expect(await screen.findByText("enabled")).toBeTruthy();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ enabled: false })));
    remount(<Probe />); expect(await screen.findByText("disabled")).toBeTruthy(); expect(qBtn("Retry")).toBeNull();
    const s1 = deferFetch(); markAccountReady(bindAccount(A1)); remount(<Probe />);
    await waitFor(() => expect(s1.send).toHaveBeenCalledTimes(1));
    act(() => { unbindAccount(); markAccountReady(bindAccount(A2)); });
    await waitFor(() => expect(s1.send).toHaveBeenCalledTimes(2));
    await act(async () => { s1.pending[0](Response.json({ enabled: true })); s1.pending[1](Response.json({ enabled: false })); });
    expect(await screen.findByText("disabled")).toBeTruthy(); expect(draftInput()).toBeNull();
    const s2 = deferFetch(); markAccountReady(bindAccount(A1)); remount(<Probe />);
    await waitFor(() => expect(s2.send).toHaveBeenCalledTimes(1));
    await act(async () => s2.pending[0](Response.json({ enabled: true })));
    expect(draftInput()).toBeTruthy();
    act(() => { unbindAccount(); }); expect(draftInput()).toBeNull();
    act(() => { markAccountReady(bindAccount(A2)); });
    await waitFor(() => expect(s2.send).toHaveBeenCalledTimes(2)); expect(draftInput()).toBeNull();
  });
});

it("renders neutral coming-soon copy for non-pilot accounts across Eats, coach, and Shopping", () => {
  hooks.access = { enabled: false, loading: false, unavailable: false, retry: noop };
  render(<EatsView recipeAccess={hooks.access} />); clickBtn(/^Recipes/);
  expect(screen.getByText(RECIPES_AND_SHOPPING_COMING_SOON).closest("[data-tone]")?.getAttribute("data-tone")).toBe("neutral");
  expect(document.body.textContent).not.toMatch(RAW);
  remount(<RecipeResultsBlock blockId="b1" recipes={[]} />);
  expect(screen.getByRole("status").textContent).toBe(RECIPES_COMING_SOON);
  expect([SHOPPING_UNAVAILABLE_REASON, SHOPPING_FOCUS_UNAVAILABLE_REASON]).toEqual([SHOPPING_COMING_SOON, SHOPPING_COMING_SOON]);
  for (const copy of [RECIPES_COMING_SOON, RECIPES_AND_SHOPPING_COMING_SOON, SHOPPING_COMING_SOON]) {
    expect(copy).toMatch(/coming soon/); expect(copy).not.toMatch(RAW);
  }
});

it("opens PlanSheet for a dated meal with ideas and full recipes already showing", async () => {
  await resetTestAccount();
  hooks.access = { enabled: true, loading: false };
  hooks.postTurn.mockResolvedValue({ threadId: "t", messages: [], composed: [], suggestions: [], actions: [], draft: null });
  hooks.search = vi.fn().mockResolvedValue({ recipes: [{ name: "Bowl" }], limitations: [] });
  render(<PlanSheet date="2026-10-08" slot={{ slot: "meal-3", label: "Meal 3", time: "18:00" } as never}
    target={{ kcal: 600, protein: 30, carbs: 70, fat: 18 }} onClose={noop} onPlaced={noop} />);
  expect((await screen.findByTestId("catalog-plan")).textContent).toBe("2026-10-08:meal-3:1");
  await waitFor(() => expect(hooks.postTurn).toHaveBeenCalledTimes(1));
  expect(hooks.postTurn.mock.calls[0][0]).toMatchObject({ chip: { chip: "choose", slot: "meal-3", date: "2026-10-08" } });
  expect((hooks.search as ReturnType<typeof vi.fn>).mock.calls[0][0]).toMatchObject({ query: "", limit: 3 });
});

it("calls recipe client bridges and keeps clear/swap/eaten ahead of accepted overlay on Today", async () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  bindAccount(TEST_USER);
  const send = vi.fn().mockResolvedValueOnce(json({ recipes: [], count: 0, limitations: [] }))
    .mockResolvedValueOnce(json({ favorite: false, revision: 2 })).mockResolvedValueOnce(json({ favorite: true, revision: 3 }))
    .mockResolvedValueOnce(json({ favorite: true, revision: 1 })).mockResolvedValueOnce(json({ previewId: "proof-1" }))
    .mockResolvedValueOnce(json({ selection: { id: "selection-1" } }));
  vi.stubGlobal("fetch", send);
  await searchCatalogRecipes({ query: "stew", cuisine: "French", maxMinutes: 50, limit: 3 }, new AbortController().signal);
  expect(send.mock.calls[0][0]).toContain("/api/recipes?q=stew");
  expect(send.mock.calls[0][0]).toContain("cuisine=French");
  expect((send.mock.calls[0][1] as RequestInit).method).toBeUndefined();
  expect(((send.mock.calls[0][1] as RequestInit).headers as Headers).get("x-smc-account")).toBe(TEST_USER);
  expect(await getCatalogFavorite("r1")).toEqual({ favorite: false, revision: 2 });
  expect(await setCatalogFavorite("r1", true, 2)).toEqual({ favorite: true, revision: 3 });
  expect(send.mock.calls[2][0]).toBe("/api/recipes/r1/favorite");
  expect((send.mock.calls[2][1] as RequestInit).method).toBe("PUT");
  expect(JSON.parse(String((send.mock.calls[2][1] as RequestInit).body))).toMatchObject({ favorite: true, expectedRevision: 2 });
  await setCatalogFavorite("r1", true, 0);
  expect(JSON.parse(String((send.mock.calls[3][1] as RequestInit).body)).expectedRevision).toBeNull();
  await previewRecipePlan("r1", "2026-09-27", "meal-2", 0.5);
  await acceptRecipePlan("r1", "proof-1", "request-1", true);
  expect(JSON.parse(String((send.mock.calls[4][1] as RequestInit).body))).toEqual({ date: "2026-09-27", slotId: "meal-2", servingFraction: 0.5 });
  expect(JSON.parse(String((send.mock.calls[5][1] as RequestInit).body))).toEqual({ previewId: "proof-1", requestId: "request-1", acceptApproximate: true });

  const date = "2026-10-08";
  const selection = { id: "accepted", localDate: date, slotId: "meal-3", recipeId: "recipe", recipeRevisionId: "recipe-v1",
    recipeName: "Stew", servingFraction: 1, nutritionSnapshot: Object.fromEntries(Object.entries({ kcal: 300, protein: 20, carbs: 40, fat: 8 })
      .map(([k, value]) => [k, { value, status: "estimated", sourceRevisionId: null }])),
    ingredientSnapshot: [], exactFitAvailable: false, approximateFitAvailable: true, evidenceIssues: [], planRevision: 1 } as AcceptedRecipeSelection;
  const shown = (store: Store) => resolveDay(withAcceptedRecipeSelections(store, [selection]), date).slots.find((s) => s.slot === "meal-3")?.meal?.name;
  const store = defaultStore();
  expect(shown(store)).toBe("Stew");
  const cleared = { ...store, days: { ...store.days, [date]: { date, itemOverrides: { "meal-3": clearMeal(undefined, "recipe:recipe-v1") } } } } as Store;
  expect(shown(cleared)).not.toBe("Stew");
  expect(shown({ ...cleared, days: { ...cleared.days, [date]: { date } } } as Store)).toBe("Stew");
  expect(shown({ ...store, days: { ...store.days, [date]: { date, swaps: { "meal-3": "another-meal" } } } } as Store)).not.toBe("Stew");
  expect(shown({ ...store, days: { ...store.days, [date]: { date, eaten: { "meal-3": "2026-10-08T18:00:00Z" },
    itemOverrides: { "meal-3": { baseMealId: "recipe:recipe-v1", title: "Stew",
      components: [{ name: "Stew", qty: 1, unit: "whole", role: "free", macros: { kcal: 300, protein: 20, carbs: 40, fat: 8 } }] } } } } } as Store)).toBe("Stew");
});
