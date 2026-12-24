// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import Discover from "@/components/jados/Discover";
import { makePost, setupSocialUi } from "./_ui-harness";

setupSocialUi();

it("a typed price takes the place of $8 in the Under filter, and an invalid one does not", () => {
  render(<Discover posts={[
    makePost({ id: "a", caption: "Six", mealCostCents: 600 }), makePost({ id: "b", caption: "Ten", mealCostCents: 1000 }),
    makePost({ id: "c", caption: "Fifteen", mealCostCents: 1500 }), makePost({ id: "d", caption: "Unpriced", mealCostCents: null }),
  ]} />);
  const shown = () => screen.getAllByRole("button", { name: /^(Six|Ten|Fifteen|Unpriced),/ }).map((b) => b.getAttribute("aria-label")!.split(",")[0]);
  const price = screen.getByLabelText("Max $");

  fireEvent.click(screen.getByRole("button", { name: "Under $8" }));
  expect(shown()).toEqual(["Six"]);
  fireEvent.change(price, { target: { value: "12" } });
  expect(screen.getByRole("button", { name: "Under $12" }).getAttribute("aria-pressed")).toBe("true");
  expect(shown().sort()).toEqual(["Six", "Ten"]);
  fireEvent.change(price, { target: { value: "-1" } });
  expect(screen.getByRole("button", { name: "Under $8" })).toBeTruthy();
  expect(shown()).toEqual(["Six"]);

  fireEvent.click(screen.getByRole("button", { name: "Under $8" }));
  fireEvent.change(price, { target: { value: "-1" } });
  expect(screen.getByRole("button", { name: "Under $8" }).getAttribute("aria-pressed")).toBe("false");
  expect(shown()).toHaveLength(4);
});
