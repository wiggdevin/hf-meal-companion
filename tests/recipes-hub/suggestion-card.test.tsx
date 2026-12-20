// @vitest-environment jsdom
/** U7: shared SuggestionCard and U26 SuggestionCarousel expand-in-place behavior. */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SuggestionCard, { ingredientLine, portionLine } from "@/components/recipes-hub/SuggestionCard";
import SuggestionCarousel from "@/components/recipes-hub/SuggestionCarousel";
import { btn, btnIn, click, re } from "./_fixtures";

afterEach(cleanup);
const values = { kcal: 522, protein: 56, carbs: 34, fat: 18 };
const items = ["Bowl one", "Bowl two", "Bowl three"].map((name, i) => ({
  id: `i${i}`, name, image: null, values, description: `${name} line`, detail: <button type="button">Use {name}</button>,
}));
const mountList = (onOpenChange?: (id: string | null) => void) => {
  const view = render(<SuggestionCarousel label="Ideas" items={items} onOpenChange={onOpenChange} />);
  return { ...view, list: screen.getByRole("list", { name: "Ideas" }) };
};
const openAt = (list: HTMLElement, idx: number) => click(within(list).getAllByRole("button", { expanded: false })[idx]);

describe("SuggestionCard", () => {
  it("shows olive art when there is no photo, keeping geometry", () => {
    render(<SuggestionCard name="Mystery bowl" image={null} values={values} onOpen={() => {}} />);
    const card = btn(/Mystery bowl/).closest("[data-recipe-card]")!;
    expect([card.querySelector("img"), card.querySelector('[data-suggestion-photo="art"]')?.className])
      .toEqual([null, re(/\bh-24\b/)]);
  });
  it("shows kcal over macros and swaps shadow for inset hairline inside a card", () => {
    render(<SuggestionCard name="Albacore bowl" image="/meal-art/chicken.webp" values={values} nested onOpen={() => {}} />);
    const button = btn(/Albacore bowl/), card = button.closest("[data-recipe-card]")!;
    expect([button.getAttribute("aria-expanded"), card.textContent, card.className])
      .toEqual(["false", re(/56g\s*P/), re(/--grad-card-inset/)]);
    expect(card.textContent).toContain("522"); expect(card.className).not.toMatch(/\bshell\b/);
  });
  it("describes meals by portions and recipes by ingredients", () => {
    expect([
      portionLine([{ name: "Canned albacore, drained", qty: 120, unit: "g" },
        { name: "Banana, medium", qty: 1, unit: "whole" }, { name: "Olive oil", qty: 0.5, unit: "tbsp" }]),
      ingredientLine([{ name: "Carrots" }, { name: "Olive oil" }, { name: "Chicken" }, { name: "Quinoa" }]),
      ingredientLine([{ name: "Beef" }, { name: "Basil" }]),
    ]).toEqual(["120 g Canned albacore · 1 Banana · 0.5 tbsp Olive oil",
      "Carrots, Olive oil, Chicken and 1 more", "Beef and Basil"]);
  });
});
describe("SuggestionCarousel (U26: a card grows in place and shrinks back)", () => {
  it("grows the tapped card into the row width with detail and close, pushing others aside", async () => {
    const { list } = mountList(); expect(list.className).toMatch(/\boverflow-x-auto\b/);
    openAt(list, 1); const open = within(list).getByRole("group", { name: "Bowl two" });
    expect([open.closest("li")?.className, document.activeElement, list.className])
      .toEqual([re(/\bw-full\b/), open, re(/\boverflow-x-hidden\b/)]);
    expect(await within(open).findByRole("button", { name: "Use Bowl two" })).toBeTruthy();
    for (const li of Array.from(list.children).filter((el) => el !== open.closest("li")))
      expect(li.getAttribute("aria-hidden")).toBe("true");
    expect(btnIn(open, "Close Bowl two")).toBeTruthy();
  });
  it("restores the row when the open card's option leaves the list", async () => {
    const onOpenChange = vi.fn(), { list, rerender } = mountList(onOpenChange);
    openAt(list, 1); await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith("i1"));
    rerender(<SuggestionCarousel label="Ideas" onOpenChange={onOpenChange}
      items={[items[0], items[2], { ...items[0], id: "i9", name: "Saved bowl" }]} />);
    expect(within(list).queryByRole("group")).toBeNull();
    for (const li of Array.from(list.children))
      expect([li.getAttribute("aria-hidden"), li.hasAttribute("inert")]).toEqual([null, false]);
    expect([list.className, within(list).getAllByRole("button", { expanded: false }).length]).toEqual([re(/\boverflow-x-auto\b/), 3]);
    await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith(null));
  });
  it("closes on × or Escape, content first, and hands focus back to the card", async () => {
    const { list } = mountList(); openAt(list, 0); click(btnIn(list, "Close Bowl one"));
    await waitFor(() => expect(within(list).queryByRole("group", { name: "Bowl one" })).toBeNull());
    const back = within(list).getAllByRole("button", { expanded: false })[0]; expect(document.activeElement).toBe(back);
    click(back); fireEvent.keyDown(within(list).getByRole("group", { name: "Bowl one" }), { key: "Escape" });
    await waitFor(() => expect(within(list).queryByRole("group", { name: "Bowl one" })).toBeNull());
  });
});
