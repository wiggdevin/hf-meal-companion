// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { FoodComponent, Macros, RuleMark } from "@/lib/types";
import { btn, tap } from "@/tests/helpers/coloc/components/_helpers-a";
import EditSlotSheet from "./EditSlotSheet";

const line = (name: string): FoodComponent => ({
  name, qty: 1, unit: "whole", role: "free", macros: { kcal: 100, protein: 5, carbs: 10, fat: 3 },
});
const planned = [line("Toast"), line("Peanut butter"), line("Mystery bar")];
const PEANUT: RuleMark = { verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." };
const UNCHECKED: RuleMark = {
  verdict: "unknown", reason: "Mystery bar is not in your foods, so it cannot be checked against your rules.",
};
const sheet = (ruleMarks?: (RuleMark | null)[], replaced?: Macros) => render(
  <EditSlotSheet open label="Meal 1" planned={planned} override={undefined} target={undefined}
    foods={{}} ruleMarks={ruleMarks} replaced={replaced} onSave={vi.fn()} onClose={vi.fn()} />);

afterEach(cleanup);

it("EditSlotSheet marks each line, keeps marks by name after removal, and stays silent without marks or when eaten", () => {
  sheet([null, PEANUT, UNCHECKED]);
  const peanut = btn("Change Peanut butter");
  expect(peanut.querySelector("[data-rule-mark]")?.getAttribute("data-rule-mark")).toBe("blocked");
  expect(document.getElementById(peanut.getAttribute("aria-describedby")!)?.textContent).toContain(PEANUT.reason);
  expect(btn("Change Mystery bar").querySelector("[data-rule-mark]")?.textContent).toContain("Check");
  const toast = btn("Change Toast");
  expect([toast.querySelector("[data-rule-mark]"), toast.hasAttribute("aria-describedby")]).toEqual([null, false]);
  tap("Take Toast off");
  expect(screen.queryByRole("button", { name: "Change Toast" })).toBeNull();
  expect(btn("Change Peanut butter").querySelector("[data-rule-mark]")?.getAttribute("data-rule-mark")).toBe("blocked");

  cleanup(); sheet(undefined); expect(document.querySelector("[data-rule-mark]")).toBeNull();
  cleanup(); sheet([null, PEANUT, UNCHECKED], { kcal: 300, protein: 15, carbs: 30, fat: 9 });
  expect(document.querySelector("[data-rule-mark]")).toBeNull();
});
