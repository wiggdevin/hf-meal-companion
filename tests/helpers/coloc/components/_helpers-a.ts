import { act, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";
import type { Food } from "@/lib/foods";
import type { LoggedFood, LoggedItem } from "@/lib/types";

export const makeFood = (over: Partial<Food> = {}): Food => ({
  id: "oats", name: "Oats", role: "carb", unit: "g",
  perUnit: { protein: 0.1, carbs: 0.6, fat: 0.07 }, status: "eats",
  updatedAt: "2026-09-20T00:00:00.000Z", ...over,
}) as Food;

export const makeLoggedItem = (over: Partial<LoggedItem> = {}): LoggedItem => ({
  id: "i1", seq: 0, food_ref_id: "r1", grams: 100, qty: 1, unit: "portion", snapshot: {},
  foodId: "f1", name: "Item", portionLabel: "1 portion",
  macros: { kcal: 100, protein: 5, carbs: 10, fat: 3 }, ...over,
});

export const makeLoggedFood = (over: Partial<LoggedFood> = {}): LoggedFood => ({
  id: "logged-entry", foodId: "food", name: "Chicken and rice", portionLabel: "plate",
  qty: 1, grams: 300, macros: { kcal: 500, protein: 40, carbs: 50, fat: 10 },
  at: "2026-09-20T18:00:00.000Z", ...over,
});

export const setProp = (obj: object, key: string, value: unknown) =>
  Object.defineProperty(obj, key, { configurable: true, value });

export const stubVibrate = () => {
  const vibrate = vi.fn(() => true);
  setProp(window.navigator, "vibrate", vibrate);
  return vibrate;
};

export const btn = (name: string | RegExp) => screen.getByRole("button", { name });
export const tap = (name: string | RegExp) => fireEvent.click(btn(name));
export const fill = (el: Element, value: string) => fireEvent.change(el, { target: { value } });

export function swipeTouch(el: Element, dx: number, dy = 0, start = { x: 300, y: 100 }) {
  const base = { pointerType: "touch", pointerId: 1 };
  fireEvent.pointerDown(el, { ...base, clientX: start.x, clientY: start.y });
  fireEvent.pointerMove(el, { ...base, clientX: start.x + dx, clientY: start.y + dy });
  fireEvent.pointerUp(el, { ...base, clientX: start.x + dx, clientY: start.y + dy });
}

export function mountRoot() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return {
    container,
    render: (node: ReactNode) => act(async () => { root.render(node); }),
    unmount: async () => { await act(async () => { root.unmount(); }); container.remove(); },
  };
}
