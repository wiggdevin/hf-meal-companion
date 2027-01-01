// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT } from "@/lib/foods/rules-epoch";
import Pantry from "@/components/health-week/Pantry";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/shopping/week/load", () => ({ readWeek: read }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => ({ enabled: true }) }));
vi.mock("@/lib/recipes/recipe-freshness", () => ({ useRecipeRuleInputs: () => "key" }));
vi.mock("@/components/recipes-hub/RecipeCarousel", () => ({ default: ({ date, quick }: { date: string; quick: boolean }) =>
  <div>{quick ? "Quick" : "All"} for {date}</div> }));
const scope = (name: string, holds = true) => ({
  metric: true, avoid: [], pantry: [], sure: true, holds: async () => holds,
  parts: vi.fn(async () => [{ name, mealKey: "one", role: null, mark: null, qty: 1000, unit: "g" }]),
});
beforeEach(() => { vi.spyOn(window, "scrollTo").mockImplementation(() => {}); });
afterEach(() => { cleanup(); unbindAccount(); read.mockReset(); vi.restoreAllMocks(); });
it("reads one account's next seven days, rotates recipes over New Year and drops ingredients on a failed rule check", async () => {
  const account = bindAccount("one");
  markAccountReady(account);
  const week = scope("Chicken breast");
  read.mockResolvedValue(week);
  render(<Pantry today="2026-12-31" />);
  expect(await screen.findByText("1 to buy · 0 at home")).toBeTruthy();
  expect(week.parts).toHaveBeenCalledWith(7);
  expect(read).toHaveBeenCalledWith(account, "2026-12-31");
  fireEvent.click(screen.getByRole("button", { name: /Ingredients and quantities/ }));
  expect(await screen.findByText("Chicken breast")).toBeTruthy();
  expect(screen.getByText("About 1 kg")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Recipes in 20 minutes/ }));
  expect(await screen.findByText("Quick for 2026-12-31")).toBeTruthy();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "2027-01-01" } });
  expect(screen.getByText("Quick for 2027-01-01")).toBeTruthy();
  read.mockResolvedValue(scope("Chicken breast", false));
  act(() => { window.dispatchEvent(new Event(RECIPE_SELECTIONS_EVENT)); });
  expect(await screen.findByText(/Check your targets/)).toBeTruthy();
  expect(screen.queryByText("Chicken breast")).toBeNull();
});
it("rejects a previous account's late reply", async () => {
  markAccountReady(bindAccount("one"));
  const first = Promise.withResolvers<ReturnType<typeof scope>>();
  read.mockReturnValueOnce(first.promise).mockResolvedValue(scope("Broccoli"));
  render(<Pantry today="2026-12-31" />);
  act(() => { markAccountReady(bindAccount("two")); });
  expect(await screen.findByText("1 to buy · 0 at home")).toBeTruthy();
  await act(async () => { first.resolve(scope("Chicken breast")); await first.promise; });
  fireEvent.click(screen.getByRole("button", { name: /Ingredients and quantities/ }));
  expect(await screen.findByText("Broccoli")).toBeTruthy();
  expect(screen.queryByText("Chicken breast")).toBeNull();
});
