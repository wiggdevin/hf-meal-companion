// @vitest-environment jsdom
/** In Shop mode a screen reader hears what the row shows: the amount, the meals and the note, not only the name. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShoppingLine } from "@/lib/shopping/types";
import { mkPlanLine, namedLine, ShopHarness, shopRow, tap } from "./_s3_ui";

afterEach(cleanup);
const REASON = "Beans has soy, which your rules exclude.";
const meal = (localDate: string) => ({ ...mkPlanLine().sources[0], localDate });
const LINES: ShoppingLine[] = [
  mkPlanLine({ id: "l-rice", name: "Rice", note: "the brown one", sources: [meal("2026-12-10"), meal("2026-12-11")] }),
  mkPlanLine({ id: "l-beans", name: "Beans", needGrams: null, buyGrams: null, ruleMark: { verdict: "blocked", reason: REASON } }),
  namedLine("Soap"), namedLine("Foil", { ruleMark: { verdict: "blocked", reason: REASON } }), namedLine("Candles", { note: "10 small ones" }),
];
const label = (name: string) => shopRow(name).getAttribute("aria-label");

describe("Shop mode checkbox label", () => {
  it("says the amount, the meals and the note after the name, the state and any food rule", () => {
    render(<ShopHarness lines={LINES} aisles={{}} prices={{ status: "off", quotes: [] }} onExit={vi.fn()} />);
    expect(["Rice", "Beans", "Soap", "Foil", "Candles"].map(label)).toEqual([
      "Rice, to buy. 500 g · for 2 meals · the brown one",
      `Beans, to buy. Off your rules: ${REASON} for 1 meal`,
      "Soap, to buy", `Foil, to buy. Off your rules: ${REASON}`, "Candles, to buy. 10 small ones",
    ]);
    tap(shopRow("Rice")); expect(label("Rice")).toBe("Rice, in cart. 500 g · for 2 meals · the brown one");
  });
});
