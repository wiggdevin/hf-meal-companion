// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import PreferredList, { FAVORITES_TITLE, PREFERRED_TITLE, sortStarredFirst } from "@/components/foods/PreferredList";
import type { Food } from "@/lib/foods";
import { makeFood, NOOP } from "./_ui_fixtures";
import { btn, draw } from "./_ui_helpers";

afterEach(cleanup);
const food = (name: string, role: Food["role"] = "protein") =>
  makeFood({ id: name.toLowerCase(), name, role, perUnit: { protein: 0.2, carbs: 0, fat: 0.1 } });
const mount = (foods: Food[], over: Partial<Parameters<typeof PreferredList>[0]> = {}) =>
  draw(<PreferredList foods={foods} pilot isStarred={() => false}
    renderRow={(f) => <div data-testid="row">{f.name}</div>} onAdd={NOOP} {...over} />);

describe("PreferredList", () => {
  it("grouped by aisle in fixed order, puts starred first, switches pilot title, and handles empty state", () => {
    const { container } = mount([food("White rice, cooked", "carb"), food("Chicken breast"), food("Acorn squash, baked")]);
    expect([...container.querySelectorAll("[data-aisle]")].map((n) => n.getAttribute("data-aisle")))
      .toEqual(["produce", "protein", "grains"]);
    expect(screen.getByRole("heading", { name: "Produce" })).toBeTruthy();
    const meats = [food("Chicken breast"), food("Beef"), food("Salmon")], isSalmon = (f: Food) => f.name === "Salmon";
    expect(sortStarredFirst(meats, isSalmon).map((f) => f.name)).toEqual(["Salmon", "Beef", "Chicken breast"]);
    const second = mount(meats, { isStarred: isSalmon }).container;
    expect(within(second.querySelector("[data-aisle='protein']") as HTMLElement).getAllByTestId("row")[0].textContent).toBe("Salmon");
    mount([food("Beef")]); expect(screen.getByRole("heading", { name: PREFERRED_TITLE })).toBeTruthy();
    mount([food("Beef")], { pilot: false });
    expect([screen.getByRole("heading", { name: FAVORITES_TITLE }) !== null, screen.queryByText(/Your usual foods/)]).toEqual([true, null]);
    const onAdd = vi.fn(); mount([], { onAdd });
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
    fireEvent.click(btn("Add a favorite food")); expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
