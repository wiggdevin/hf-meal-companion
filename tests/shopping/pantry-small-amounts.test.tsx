// @vitest-environment jsdom
/** An amount under half a gram (saffron, yeast) is still an amount: it is never saved or shown as nothing. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import PantryLevelChips from "@/components/shopping/PantryLevelChips";
import PantryPanel from "@/components/shopping/PantryPanel";
import { bindAccount, currentAccountOrNull, markAccountReady } from "@/lib/device/account";
import { formatLevelSummary, gramsForLevel, nearestLevel, setFullGrams } from "@/lib/shopping/pantry-levels";
import type { PantryItem } from "@/lib/shopping/types";

afterEach(cleanup);
const chips = (over: Partial<Parameters<typeof PantryLevelChips>[0]> = {}) => {
  const onSelectLevel = vi.fn(), onCustomGrams = vi.fn();
  render(<PantryLevelChips itemName="Saffron" grams={null} fullGrams={null} onSelectLevel={onSelectLevel}
    onCustomGrams={onCustomGrams} {...over} />);
  return { onSelectLevel, onCustomGrams };
};
const tap = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const custom = () => screen.getByLabelText("Custom grams for Saffron") as HTMLInputElement;

describe("tiny pantry amounts", () => {
  it.each([["0.4", 0.4], ["0.04", 0.1], ["2.5", 2.5], ["0", 0]])("saves a typed %s g as %s", (typed, saved) => {
    const { onCustomGrams } = chips();
    tap("Custom g"); expect(custom().inputMode).toBe("decimal");
    fireEvent.change(custom(), { target: { value: typed } }); tap("Save");
    expect(onCustomGrams).toHaveBeenLastCalledWith(saved);
  });
  it("shows a saved tiny amount as it is in the box and the summary", () => {
    chips({ grams: 0.4 });
    tap("Custom g");
    expect([custom().value, formatLevelSummary(0.4, null)]).toEqual(["0.4", "0.4 g"]);
  });
  // A tenth of a gram is too coarse for a part of such a pack: 0.1 g of 0.2 g reads as Half.
  it("keeps the levels of a pack under 1 g above zero, and none reads as a fuller one", () => {
    const cases = [[0.2, "almost_out"], [0.2, "quarter"], [0.4, "half"], [0.5, "quarter"]] as const;
    expect(cases.map(([full, level]) => gramsForLevel(full, level))).toEqual([0.016, 0.05, 0.2, 0.125]);
    expect(cases.map(([full, level]) => nearestLevel(gramsForLevel(full, level), full))).toEqual(cases.map(([, level]) => level));
    expect(gramsForLevel(0.001, "almost_out")).toBe(0.001);
    expect(gramsForLevel(1.2, "quarter")).toBe(0.3);
  });
});

describe("a part of a pack under 1 g", () => {
  it("is shown, offered and saved unchanged as it is, not rounded up to 0.1 g", () => {
    const grams = gramsForLevel(0.2, "almost_out");
    expect(formatLevelSummary(grams, 0.2)).toBe("Almost out · 0.016 g");
    const { onCustomGrams } = chips({ grams, fullGrams: 0.2 });
    tap("Custom g"); expect(custom().value).toBe("0.016");
    tap("Save"); expect(onCustomGrams).toHaveBeenLastCalledWith(0.016);
  });
});

describe("a pack size with a decimal", () => {
  it("keeps its level after Full saved the next whole gram", () => {
    markAccountReady(bindAccount("synthetic-pantry"));
    setFullGrams(currentAccountOrNull()!, "saffron", 2.5);
    render(<PantryPanel pantry={[{ id: "saffron", name: "Saffron", confirmedGrams: gramsForLevel(2.5, "full"), ruleMark: null } as PantryItem]}
      removing={new Set()} onUpdateGrams={async () => {}} error={null} />);
    expect(screen.getByRole("button", { name: "Saffron · Full · 3 g. Change amount left" })).toBeTruthy();
  });
  const panel = (pack: number, confirmedGrams: number) => {
    markAccountReady(bindAccount("synthetic-pantry"));
    setFullGrams(currentAccountOrNull()!, "saffron", pack);
    render(<PantryPanel pantry={[{ id: "saffron", name: "Saffron", confirmedGrams, ruleMark: null } as PantryItem]}
      removing={new Set()} onUpdateGrams={async () => {}} error={null} />);
    return screen.getByRole("button", { name: /Change amount left/ }).getAttribute("aria-label");
  };
  it("is still Full after Full, also when whole grams would read as three quarters", () => {
    expect(panel(1.2, gramsForLevel(1.2, "full"))).toBe("Saffron · Full · 1 g. Change amount left");
  });
  it("is asked for again when more is in stock than it holds", () => {
    expect(panel(0.4, 0.8)).toBe("Saffron · 1 g. Change amount left");
  });
});
