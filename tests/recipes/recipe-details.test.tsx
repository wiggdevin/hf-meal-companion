// @vitest-environment jsdom
/** RecipeDetails ingredient behaviors: Avoid account binding/offline queueing (b4b #7, W13-F5) and checklist (U5). */
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount } from "@/lib/device/account";
import { resetTestAccount, TEST_USER } from "@/tests/helpers/account";
import { btn, fBtn, ing, tap } from "./_dom";
import { cand, known, macroLine } from "./_support";

const override = vi.hoisted(() => ({ fn: null as null | ((...a: unknown[]) => Promise<unknown>) }));
vi.mock("@/lib/foods/prefs-client", async (orig) => {
  const actual = await orig<typeof import("@/lib/foods/prefs-client")>();
  type F = Parameters<typeof actual.setFoodMembership>;
  return { ...actual, setFoodMembership: (...a: unknown[]) => (override.fn ? override.fn(...a) : actual.setFoodMembership(...(a as F))) };
});
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ rpc: async () => { throw new TypeError("offline"); } }) }));
const { default: RecipeDetails } = await import("@/components/RecipeDetails");

const lasagna = cand({ recipeId: "r1", revisionId: "v1", name: "Beef lasagna", cuisine: "Italian", dishTags: [],
  activeMinutes: 20, totalMinutes: 35, servings: 4, yieldGrams: null, yieldStatus: "unknown",
  ingredients: [macroLine(1, "Beef", 500, [100, 0, 60], { foodRefId: "f1", catalogFoodRevisionId: 1 })],
  steps: [{ seq: 1, text: "Bake." }], nutritionPerServing: { kcal: known(520), protein: known(38), carbs: known(40), fat: known(20) } });
const skillet = (revisionId: string) => cand({ recipeId: "r1", revisionId, name: "Chicken skillet", cuisine: "American",
  dishTags: [], ingredients: ["Carrots", "Olive oil", "Chicken", "Quinoa", "Water"].map((n, i) =>
    macroLine(i + 1, n, 100, [10, 5, 3], { foodRefId: `f${i + 1}`, catalogFoodRevisionId: i + 1 })),
  steps: [{ seq: 1, text: "Cook." }], nutritionPerServing: { kcal: known(508), protein: known(51), carbs: known(44), fat: known(13) } });
const tapAvoid = async () => { tap("More for Beef"); fireEvent.click(await fBtn("Avoid Beef")); };
const boxes = () => ing().getAllByRole("checkbox") as HTMLInputElement[];
beforeEach(async () => { sessionStorage.clear(); override.fn = null; await resetTestAccount(); });
afterEach(cleanup);

it("binds Avoid to tapped account, queues offline Avoids, ignores stale replies, and persists checklist ticks", async () => {
  const changed = vi.fn(); window.addEventListener("recipe-avoid-changed", changed);
  const mock = vi.fn().mockResolvedValue(null); override.fn = mock;
  render(<RecipeDetails recipe={lasagna} />); await act(async () => { await tapAvoid(); });
  expect(mock.mock.calls[0][2]).toMatchObject({ acknowledge: true, account: expect.objectContaining({ userId: TEST_USER }) });
  expect((await screen.findByRole("status")).textContent).toContain("Beef added to your Avoid rules.");
  expect(changed).toHaveBeenCalledTimes(1); cleanup();

  override.fn = null; render(<RecipeDetails recipe={lasagna} />);
  tap("More for Beef"); await act(async () => { fireEvent.click(await fBtn("Avoid Beef")); });
  await waitFor(() => expect(screen.getByRole("status").textContent)
    .toBe("Beef is on Avoid on this phone and will sync. Then search again for updated results."));
  cleanup();

  for (const [ok, next] of [[true, "22222222-2222-4222-8222-222222222222"],
    [false, "33333333-3333-4333-8333-333333333333"]] as const) {
    changed.mockClear(); let settle!: () => void;
    override.fn = () => new Promise<null>((res, rej) => {
      settle = () => (ok ? res(null) : rej(new Error("account changed")));
    });
    render(<RecipeDetails recipe={lasagna} />); await tapAvoid();
    act(() => { bindAccount(next); });
    await act(async () => { settle(); });
    expect([screen.queryByRole("status"), changed.mock.calls.length, btn("Avoid Beef").disabled]).toEqual([null, 0, false]);
    cleanup();
  }
  window.removeEventListener("recipe-avoid-changed", changed);

  const first = render(<RecipeDetails recipe={skillet("v1")} />);
  const rowsBefore = Array.from(document.querySelectorAll("[data-ingredient]"), (r) => r.outerHTML.length);
  for (const box of boxes()) { expect(box.closest("label")?.className).toMatch(/\brelative\b/); fireEvent.click(box); }
  expect([boxes().map((b) => b.checked), Array.from(document.querySelectorAll("[data-ingredient]"), (r) => r.outerHTML.length)])
    .toEqual([[true, true, true, true, true], rowsBefore]);
  first.unmount(); render(<RecipeDetails recipe={skillet("v1")} />);
  for (const idx of [1, 2, 4]) fireEvent.click(boxes()[idx]);
  cleanup(); render(<RecipeDetails recipe={skillet("v1")} />);
  expect(boxes().map((b) => b.checked)).toEqual([true, false, false, true, false]);
  cleanup(); render(<RecipeDetails recipe={skillet("v2")} />);
  expect(boxes().every((b) => !b.checked)).toBe(true);
});
