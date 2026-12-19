// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { CLEAR_AT, DELETE_AT } from "@/lib/today/swipe-detents";
import { btn, tap } from "@/tests/helpers/coloc/components/_helpers-a";
import MealCardActions, { SWIPE_SETTLE } from "./MealCardActions";

const node = (revealed: number) => (
  <MealCardActions label="Meal 1" onClear={() => {}} onDelete={() => {}} onToggle={() => {}} revealed={revealed}>
    <div>Meal</div>
  </MealCardActions>
);
afterEach(cleanup);

it("tracks rail width, tab thresholds, tab order, reduced motion, and More utilities", () => {
  const { rerender } = render(node(0));
  const clear = screen.getByRole("button", { name: "Clear Meal 1", hidden: true });
  const remove = screen.getByRole("button", { name: "Delete Meal 1", hidden: true });
  const more = btn("More for Meal 1");
  const rail = clear.parentElement as HTMLElement;
  expect([rail.style.width, rail.getAttribute("aria-hidden"), clear.tabIndex, remove.tabIndex,
    more.getAttribute("aria-expanded")]).toEqual(["0px", "true", -1, -1, "false"]);
  for (const util of ["absolute", "left-3", "top-3", "z-20", "rounded-full", "bg-primary",
    "px-4", "py-2", "text-caption", "text-on-primary"]) {
    expect(more.className).toMatch(new RegExp(`focus-visible:!${util}(?:\\s|$)`));
  }
  rerender(node(CLEAR_AT - 1));
  expect([rail.style.width, rail.getAttribute("aria-hidden"), clear.tabIndex]).toEqual([`${CLEAR_AT - 1}px`, "true", -1]);
  rerender(node(CLEAR_AT));
  expect([rail.getAttribute("aria-hidden"), clear.tabIndex, remove.tabIndex, remove.getAttribute("aria-hidden"),
    more.getAttribute("aria-expanded")]).toEqual(["false", 0, -1, "true", "true"]);
  rerender(node(DELETE_AT));
  expect([rail.style.width, remove.tabIndex, remove.hasAttribute("aria-hidden")]).toEqual([`${DELETE_AT}px`, 0, false]);
  expect(clear.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  expect(SWIPE_SETTLE).toMatch(/cubic-bezier/);
  const css = readFileSync(`${process.cwd()}/app/globals.css`, "utf8");
  const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
  expect(reduce).toMatch(/\*,\s*\*::before,\s*\*::after\s*\{[^}]*transition-duration:\s*0\.01ms\s*!important/);
});

it.each(["Clear", "Delete"])("returns focus to More after %s closes tray, and restores Clear on reopen", (name) => {
  const { rerender } = render(node(DELETE_AT));
  const action = btn(`${name} Meal 1`);
  act(() => action.focus()); expect(document.activeElement).toBe(action);
  rerender(node(0));
  expect(document.activeElement).toBe(btn("More for Meal 1"));
  if (name === "Clear") {
    tap("More for Meal 1"); rerender(node(DELETE_AT));
    expect(document.activeElement).toBe(btn("Clear Meal 1"));
  }
});
