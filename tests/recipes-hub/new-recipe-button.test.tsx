// @vitest-environment jsdom
/** The Recipes card on Foods opens straight into the recipe widget with no dialog or morph. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { click, qBtn, region } from "./_fixtures";

vi.mock("@/lib/recipes-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/recipes-client")>()), listRecipes: vi.fn(async () => []) }));
vi.mock("@/lib/favorites-client", async (orig) => ({
  ...(await orig<typeof import("@/lib/favorites-client")>()), listFavorites: vi.fn(async () => []) }));
vi.mock("@/components/recipes-hub/RecipeHub", async (orig) => ({
  ...(await orig<typeof import("@/components/recipes-hub/RecipeHub")>()),
  default: ({ onClose }: { onClose: () => void }) =>
    <section aria-label="New recipe"><button type="button" onClick={onClose}>Close</button></section> }));
import RecipesSection from "@/components/RecipesSection";

beforeEach(async () => { await resetTestAccount(); });
afterEach(cleanup);
const mountCard = async () => {
  const view = render(<RecipesSection />); await act(async () => {});
  return { ...view, header: screen.getByRole("button", { name: /^Recipes/ }) };
};
describe("the Recipes card", () => {
  it("opens straight into the recipe widget inside the card, with no button or dialog between", async () => {
    const { container, header } = await mountCard();
    expect([screen.queryByRole("region", { name: "New recipe" }), Boolean(header.closest("h2"))]).toEqual([null, true]);
    click(header); expect([container.querySelector("#recipes")!.contains(region("New recipe")),
      qBtn("New recipe"), screen.queryByRole("dialog"), header.getAttribute("aria-expanded")]).toEqual([true, null, null, "true"]);
  });
  it("folds from its header and keeps the widget mounted, and never morphs", async () => {
    const { container, header } = await mountCard(); click(header); click(header);
    expect([header.getAttribute("aria-expanded"), Boolean(container.querySelector('[aria-label="New recipe"]'))])
      .toEqual(["false", true]);
    expect(container.innerHTML).not.toMatch(/layoutid|new-recipe-hub/i);
  });
  it("opens for a shared-recipe favorite and for a discovery link", async () => {
    const { header } = await mountCard();
    act(() => { window.dispatchEvent(new CustomEvent("catalog-recipe-open", { detail: "r1" })); });
    expect(header.getAttribute("aria-expanded")).toBe("true"); click(header);
    act(() => { window.location.hash = "#discover-recipes"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
    expect(header.getAttribute("aria-expanded")).toBe("true"); window.location.hash = "";
  });
});
