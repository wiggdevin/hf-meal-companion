// @vitest-environment jsdom
/** The way from the Shop page to the chefs is there only while chefs are switched on. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import ShopPage from "@/app/shop/page";

vi.mock("@/app/shop/ShopView", () => ({ default: () => <p>The shop</p> }));
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

it.each([["1", "/chefs"], ["", null], ["0", null], ["true", null]])("with the switch at %j the link goes to %j", (value, href) => {
  vi.stubEnv("CHEF_PARTNERS_ENABLED", value);
  render(<ShopPage />);
  expect(screen.getByText("The shop")).toBeTruthy();
  expect(screen.queryByRole("link", { name: "Have a chef cook for you" })?.getAttribute("href") ?? null).toBe(href);
});
