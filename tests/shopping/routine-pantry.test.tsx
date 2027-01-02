// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindAccount, markAccountReady, unbindAccount } from "@/lib/device/account";
import { RECIPE_SELECTIONS_EVENT } from "@/lib/foods/rules-epoch";
import { emptySnapshot } from "@/lib/health-week/schema";
import { readQuotes, pricedBasket, inputCents } from "@/lib/shopping/week/personal-prices";
import Regimen from "@/components/health-week/Regimen";
import ShopRoutine from "@/components/health-week/ShopRoutine";
import Pantry from "@/components/health-week/Pantry";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/shopping/week/load", () => ({ readWeek: read }));
const access = vi.hoisted(() => ({ enabled: true }));
vi.mock("@/lib/recipe-access-client", () => ({ useRecipeAccess: () => access }));
vi.mock("@/lib/recipes/recipe-freshness", () => ({ useRecipeRuleInputs: () => "key" }));
vi.mock("@/components/recipes-hub/RecipeCarousel", () => ({ default: ({ date, quick }: { date: string; quick: boolean }) =>
  <div>{quick ? "Quick" : "All"} for {date}</div> }));
const scope = (name: string, holds = true) => ({
  metric: true, avoid: [], pantry: [], sure: true, holds: async () => holds,
  parts: vi.fn(async () => [{ name, mealKey: "one", role: null, mark: null, qty: 1000, unit: "g" }]),
});
beforeEach(() => { vi.spyOn(window, "scrollTo").mockImplementation(() => {}); });
afterEach(() => { cleanup(); localStorage.clear(); access.enabled = true; unbindAccount(); read.mockReset(); vi.restoreAllMocks(); });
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

it("prices missing groceries on this device and isolates changed quantities, stale quotes and other accounts", async () => {
  access.enabled = false;
  const account = bindAccount("one");
  markAccountReady(account);
  read.mockResolvedValue(scope("Unlisted food"));
  render(<Pantry today="2027-01-01" />);
  expect(await screen.findByText("Add prices for an estimate")).toBeTruthy();
  expect(read).toHaveBeenCalledWith(account, "2027-01-01", "today-only");
  expect(screen.queryByText("Review in Shop")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Add or edit prices/ }));
  const input = await screen.findByPlaceholderText("Total in USD");
  const save = (value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.submit(input.closest("form")!);
  };
  save("4.567");
  expect(readQuotes(account)).toEqual([]);
  save("4.56");
  expect(await screen.findByText("Estimated groceries · $4.56")).toBeTruthy();
  const quotes = readQuotes(account);
  expect(quotes).toHaveLength(1);
  expect(readQuotes(account, quotes[0].at + 30 * 86_400_000)).toEqual([]);
  const [key, name] = JSON.parse(quotes[0].key);
  expect(pricedBasket([{ key, name, amount: "About 2 kg", inKitchen: false, meals: 1, sources: [] }], quotes).missing).toBe(1);
  act(() => { markAccountReady(bindAccount("two")); });
  expect(await screen.findByText("Add prices for an estimate")).toBeTruthy();
  expect(screen.queryByText("Estimated groceries · $4.56")).toBeNull();
});
it("compares delivered totals for different quantities of the same product", () => {
  const today = "2027-01-01", s = emptySnapshot(today);
  s.items.push({ kind: "supplement", name: "Example", date: today, status: "planned", note: "Label", pickup: false });
  render(<Regimen s={s} today={today} save={vi.fn()} />);
  const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  change("Store total (USD)", "6"); change("Store unit count", "10");
  change("Online total (USD)", "9"); change("Online unit count", "30");
  expect(screen.getByText(/60.00¢ vs. online 30.00¢ per unit. Lower online/)).toBeTruthy();
  change("Online unit count", "0");
  expect(screen.queryByText(/Lower online/)).toBeNull();
  expect(["-1", "1e1", "NaN", "10.001"].map(inputCents)).toEqual([null, null, null, null]);
});
it("gives daily instructions and a private pickup list without catalog or GPS access", async () => {
  access.enabled = false;
  markAccountReady(bindAccount("one"));
  const dates = ["2027-01-01", "2027-01-02"];
  read.mockResolvedValue({ ...scope(""), parts: async () => dates.flatMap((date) =>
    ["Rice, white, cooked", "Chicken breast, roasted"].map((name, i) => ({
      name, qty: i ? 150 : 180, unit: "g", mealKey: date + ":meal-1", mark: null,
      of: { localDate: date, slotId: "meal-1", recipeId: null, recipeRevisionId: null, ingredientSeq: i + 1 },
    }))) });
  render(<Pantry today={dates[0]} pendingSupplements={["Example pickup"]} />);
  fireEvent.click(await screen.findByRole("button", { name: /Quick ways to cook/ }));
  expect(await screen.findByText("150 g · Chicken breast, roasted")).toBeTruthy();
  const date = screen.getByRole("combobox");
  fireEvent.change(date, { target: { value: dates[1] } });
  expect(screen.getByText("See that day’s plan").getAttribute("href")).toBe("/?d=2027-01-02");
  expect(screen.queryByText("Use location for this trip")).toBeNull();
  expect(screen.getByText(/Example pickup/)).toBeTruthy();
  expect(screen.getByText("Schedule a shopping reminder")).toBeTruthy();
});

it("uses an exact package quote on the personal basket without reusing it for a different pickup",()=>{
  const first=pricedBasket([],[],["Item A"]);
  expect(first).toMatchObject({missing:1,subtotal:0});
  const {key,name,amount}=first.lines[0].food;
  const quotes=[{key:JSON.stringify([key,name,amount]),cents:1299,at:Date.now()}];
  expect(pricedBasket([],quotes,["Item A","Item B"])).toMatchObject({missing:1,myCount:1,subtotal:1299});
  expect(pricedBasket([],quotes,["Item B"])).toMatchObject({missing:1,subtotal:0});
  expect(pricedBasket([],quotes,[]).lines).toHaveLength(0);
});

it("shows the estimate, private pickup actions and store reminder on arrival in Shop", async () => {
  const today = "2027-01-01";
  markAccountReady(bindAccount(crypto.randomUUID()));
  const snapshot = { ...emptySnapshot(today), items: [
    { name: "Example supplement", date: today, kind: "supplement", status: "planned", note: "Example", pickup: true },
  ] };
  let row = { snapshot, rev: 1 };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/health/routine" && init?.method === "POST") {
      row = { snapshot: JSON.parse(String(init.body)).snapshot, rev: row.rev + 1 };
    }
    return Response.json(row);
  }));
  try {
    read.mockResolvedValue(scope("Chicken breast"));
    render(<ShopRoutine today={today} />);
    const button = await screen.findByRole("button", { name: "Picked up Example supplement" });
    expect(button.closest("details")?.open).toBe(true);
    expect(screen.getByText("1 private pickup")).toBeTruthy();
    const total = await screen.findByText(/Priced subtotal/);
    expect(total.closest("details")?.open).toBe(true);
    expect(await screen.findByRole("heading", { name: "Store reminder" })).toBeTruthy();
    fireEvent.click(button);
    await screen.findByText(/Estimated groceries/);
    expect(screen.queryByText("Picked up")).toBeNull();
  } finally { vi.unstubAllGlobals(); }
});
