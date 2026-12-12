// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import SummaryRow from "@/components/today/overview/SummaryRow";

const targets = { kcal: 2000, protein: 140, carbs: 200, fat: 70 };
const consumed = { kcal: 760, protein: 62, carbs: 80, fat: 30 };

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(() => { cleanup(); document.getElementById("day-nutrients")?.remove(); });

it("is a button that scrolls when the nutrients are on the page", () => {
  const target = document.createElement("section");
  target.id = "day-nutrients";
  document.body.append(target);
  render(<SummaryRow targets={targets} consumed={consumed} partial={false} />);
  expect(screen.queryByRole("link", { name: "See week" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /kcal left/ }));
  expect(target.scrollIntoView).toHaveBeenCalled();
});

it("is a link to /week when the nutrients are not on the page, never a dead button", () => {
  render(<SummaryRow targets={targets} consumed={consumed} partial={false} />);
  const link = screen.getByRole("link", { name: /Open week/ });
  expect(link.getAttribute("href")).toBe("/week");
  expect(link.getAttribute("aria-label")).not.toContain("Show nutrients");
  expect(screen.queryByRole("button")).toBeNull();
});

it("renders without an app router (the server-rendered design gallery)", async () => {
  const { renderToString } = await import("react-dom/server");
  expect(() => renderToString(<SummaryRow targets={targets} consumed={consumed} partial={false} />)).not.toThrow();
});
