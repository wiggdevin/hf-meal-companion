// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PostMediaCard from "@/components/social/PostMediaCard";
import { creditSite, servingsOf, stepsFromText } from "@/lib/social/recipe";
import type { SocialPostView } from "@/lib/social/types";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();

const RECIPE = { title: "Rice pot", kcal: 420, proteinG: 12, ingredients: [{ name: "Rice", grams: 400 }] };
const show = (recipePayload: SocialPostView["recipePayload"]) => {
  const never = () => {};
  render(<PostMediaCard post={makePost({ kind: "recipe", recipePayload })} active={false} viewerProfileId={null} onLike={never} onSaveRecipe={never}
    onToggleFollow={never} onBlock={never} onReport={never} onWithdraw={never} />);
};

describe("the recipe under a post", () => {
  it("says how many it feeds, that the numbers are for one, how to make it and whose it is", () => {
    show({ ...RECIPE, servings: 4, steps: ["Rinse the rice", "Simmer for 12 minutes"], credit: { name: "Grandma's notebook", url: "https://www.recipes.example/rice?id=1" } });
    expect(screen.getByText("Makes 4 servings:")).toBeTruthy();
    expect(screen.getByText(/12 g protein a serving/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /How to make it · 2 steps/ }));
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Rinse the rice", "Simmer for 12 minutes"]);
    expect(screen.getByText(/Recipe from Grandma's notebook/)).toBeTruthy();
    const link = screen.getByRole("link", { name: "recipes.example" });
    expect(link.getAttribute("href")).toBe("https://www.recipes.example/rice?id=1");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow ugc");
  });

  it("shows an older recipe as before, and never links to anything but an https page", () => {
    show({ ...RECIPE, credit: { name: "A friend", url: "javascript:alert(1)" } });
    expect(screen.queryByText(/servings|a serving/)).toBeNull();
    expect(screen.queryByRole("button", { name: /How to make it/ })).toBeNull();
    expect(screen.getByText(/Recipe from A friend/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("the parts of a recipe", () => {
  it.each([[undefined, 1], [null, 1], [0, 1], [-2, 1], [2.5, 1], [51, 1], [4, 4]])("reads servings %s as %s", (servings, want) => {
    expect(servingsOf({ servings })).toBe(want);
  });

  it.each([
    ["https://www.recipes.example/a", "recipes.example"], ["https://xn--bcher-kva.example", "xn--bcher-kva.example"],
    ["http://recipes.example", null], ["https://user@recipes.example", null], ["https://localhost", null], ["https://10.0.0.1/x", null],
    ["data:text/html,x", null], ["recipes.example", null], ["", null], [null, null],
  ])("reads the site of %s as %s", (url, site) => { expect(creditSite(url)).toBe(site); });

  it("takes the number off a step, and keeps an amount that starts one", () => {
    expect(stepsFromText("1. Rinse\n2) Boil\r\nStep 3: Drain\n• Serve\n\n2 cups of rice go in\n350 g is enough")).toEqual([
      "Rinse", "Boil", "Drain", "Serve", "2 cups of rice go in", "350 g is enough",
    ]);
  });
});
