// @vitest-environment jsdom
/** The card at the top of Shop: one big button for what comes next, and pictures of foods. */
import { existsSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import WeekCard, { weekArt, type WeekCardProps } from "@/components/shopping/WeekCard";
import type { Food } from "@/lib/foods";
import { foodArt } from "@/lib/foods/food-art";

afterEach(cleanup);
const card = (over: Partial<WeekCardProps>) => {
  const on = { onStart: vi.fn(), onStore: vi.fn(), onAddFoods: vi.fn() };
  render(<WeekCard total={0} left={0} storeName={null} art={[]} {...on} {...over} />);
  const buttons = screen.getAllByRole("button");
  for (const b of buttons) fireEvent.click(b);
  return { title: screen.getByRole("heading", { level: 2 }).textContent, buttons: buttons.map((b) => b.textContent),
    main: buttons.filter((b) => b.classList.contains("btn-primary")).length, calls: Object.values(on).map((fn) => fn.mock.calls.length) };
};
const eats = (name: string): Pick<Food, "name" | "status"> => ({ name, status: "eats" });
const avoid = (name: string): Pick<Food, "name" | "status"> => ({ name, status: "avoid" });

describe("WeekCard", () => {
  it.each<[string, Partial<WeekCardProps>, string, string[], number[]]>([
    ["no list", {}, "Get this week's groceries", ["Get my groceries"], [1, 0, 0]],
    ["a finished list", { total: 5, storeName: "Alder Market" }, "All picked up.", ["Get my groceries"], [1, 0, 0]],
    ["a list with no store", { total: 5, left: 3 }, "3 left", ["Find a store near me", "Add this week's foods"], [0, 1, 1]],
    ["a list at a store", { total: 5, left: 3, storeName: "Alder Market" }, "3 left at Alder Market", ["Go or get it delivered", "Add this week's foods"], [0, 1, 1]],
  ])("shows one main button for %s", (_state, props, title, buttons, calls) => {
    expect(card(props)).toEqual({ title, buttons, main: 1, calls });
  });

  it("asks for the receipt when all is picked up, and only where one can be read", () => {
    const onReceipt = vi.fn();
    expect(card({ total: 5, onReceipt })).toMatchObject({ buttons: ["Get my groceries", "Add your receipt"], main: 1 }); expect(onReceipt).toHaveBeenCalledOnce(); cleanup();
    expect(card({ total: 5, left: 3, onReceipt }).buttons).not.toContain("Add your receipt"); cleanup();
    expect(card({ onReceipt }).buttons).toEqual(["Get my groceries"]);
  });

  it("says how much is in the cart, and hides the pictures from a screen reader", () => {
    card({ total: 5, left: 3, art: ["/food-art/broccoli-cooked.webp"] });
    const bar = screen.getByRole("progressbar", { name: "In your cart" });
    expect(["aria-valuenow", "aria-valuemax", "aria-valuetext"].map((a) => bar.getAttribute(a))).toEqual(["2", "5", "2 of 5 in your cart"]);
    expect(screen.queryByRole("img")).toBeNull();
    expect(document.querySelectorAll(".week-art[aria-hidden='true'] img").length).toBe(1);
  });

  it("shows no broken picture when one does not load", () => {
    card({ total: 2, left: 2, art: ["/a.webp", "/b.webp"] }); const pictures = [...document.querySelectorAll<HTMLImageElement>(".week-art img")];
    fireEvent.error(pictures[1]); expect(pictures.map((p) => p.hidden)).toEqual([false, true]);
  });
});

describe("weekArt", () => {
  it("shows the foods on the list first, then plants, five at most and none twice", () => {
    expect(weekArt(["Salmon fillet", "Paper towels", "Eggs", "Egg, whole"], [eats("Tofu, firm")]))
      .toEqual(["Salmon", "Egg", "Broccoli", "Sweet potato", "Blueberries"].map(foodArt));
    const shown = weekArt(["Salmon", "Eggs", "Tofu", "Butter", "Almonds", "Banana"], []);
    expect(shown.length).toBe(5);
    for (const src of [...shown, ...weekArt([], [])]) expect(existsSync(`public${src}`), src).toBe(true);
  });

  it("shows only plants without a list, also to a person with foods of their own: the page has not checked those", () => {
    for (const foods of [[], [eats("Salmon"), eats("Almonds")]]) {
      expect(weekArt([], foods)).toEqual(["Broccoli", "Sweet potato", "Blueberries", "Green beans", "White rice"].map(foodArt));
    }
  });

  it.each(["Broccoli", "Broccoli florets", "Sweet potatoes", "Blueberry", "Avocado, Hass, raw", "Bananas"])(
    "never shows %s when it is on Avoid, also when it is on the list", (name) => {
      expect(foodArt(name)).not.toBeNull();
      expect(weekArt([name], [avoid(name), eats("Tofu")])).not.toContain(foodArt(name));
    });
});
