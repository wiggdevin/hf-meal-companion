// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STARTERS } from "@/lib/foods/starter";
import FoodsTopPickChips, { topPickChoices } from "./FoodsTopPickChips";

afterEach(cleanup);

describe("FoodsTopPickChips", () => {
  it("groups picks under Protein, Carb and Fat headings with short names", () => {
    render(<FoodsTopPickChips choices={STARTERS} marks={{}} onMark={vi.fn()} />);
    for (const name of ["Protein", "Carb", "Fat"]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    const protein = screen.getByRole("region", { name: "Protein" });
    const chicken = within(protein).getByRole("button", { name: /Love Chicken breast, roasted/i });
    expect(chicken.textContent).toBe("Chicken");
  });

  it("Browse more toggles a grid of the remaining choices and marks from it", () => {
    const onMark = vi.fn();
    render(<FoodsTopPickChips choices={STARTERS} marks={{}} onMark={onMark} />);
    const toggle = screen.getByRole("button", { name: "Browse more" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("food-top-pick-more")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const grid = screen.getByTestId("food-top-pick-more");
    const topIds = new Set(topPickChoices(STARTERS).map((item) => item.id));
    const extra = STARTERS.find((item) => !topIds.has(item.id))!;
    const tiles = within(grid).getAllByRole("button");
    expect(tiles.length).toBe(STARTERS.length - topIds.size);
    fireEvent.click(tiles[0]);
    expect(onMark).toHaveBeenCalledTimes(1);
    expect(topIds.has(onMark.mock.calls[0][0])).toBe(false);
    expect(onMark.mock.calls[0][1]).toBe("eats");
    expect(extra).toBeTruthy();
  });

  it("unmarks a loved tile from the grid", () => {
    const onMark = vi.fn();
    const topIds = new Set(topPickChoices(STARTERS).map((item) => item.id));
    const extra = STARTERS.find((item) => !topIds.has(item.id))!;
    render(<FoodsTopPickChips choices={STARTERS} marks={{ [extra.id]: "eats" }} onMark={onMark} />);
    fireEvent.click(screen.getByRole("button", { name: "Browse more" }));
    const pressed = within(screen.getByTestId("food-top-pick-more"))
      .getAllByRole("button").find((b) => b.getAttribute("aria-pressed") === "true")!;
    fireEvent.click(pressed);
    expect(onMark).toHaveBeenCalledWith(extra.id, "neutral");
  });
});
